'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { capture, reconcile } = require('./transition-data.cjs');

async function fixtures(db) {
  const stamp = new Date('2026-02-12T18:00:00.000Z');
  const makeOrg = () => db.organization.create({ data: { name: 'Fixture' } });
  const src = await makeOrg(),
    dest = await makeOrg();
  async function channel(org, name, internalId = randomUUID()) {
    const profile = await db.profile.create({
      data: { organizationId: org.id, name, slug: randomUUID() },
    });
    return db.integration.create({
      data: {
        organizationId: org.id,
        profileId: profile.id,
        profile: name,
        name,
        providerIdentifier: 'instagram',
        type: 'social',
        token: 'fixture-only',
        internalId,
        createdAt: stamp,
      },
    });
  }
  const old = await channel(src, 'blue');
  const blue = await channel(dest, 'blue', old.internalId);
  const red = await channel(dest, 'red');
  const post = (c, state, content, settings = {}) =>
    db.post.create({
      data: {
        organizationId: c.organizationId,
        profileId: c.profileId,
        integrationId: c.id,
        state,
        content,
        settings: JSON.stringify(settings),
        group: randomUUID(),
        createdAt: stamp,
        publishDate: stamp,
        ...(state === 'PUBLISHED'
          ? { externalId: '1234500', releaseId: '1234500' }
          : {}),
      },
    });
  const sourcePost = await post(old, 'PUBLISHED', 'Sample');
  await post(old, 'DRAFT', 'Review', { collaborators: [{ label: 'reader' }] });
  const pub = await post(blue, 'PUBLISHED', 'Sample');
  const draft = await post(blue, 'DRAFT', 'Review', { post_type: 'carousel' });
  const extra = await post(blue, 'DRAFT', 'Keep me');
  const other = await post(red, 'DRAFT', 'Review');
  const flow = await db.flow.create({
    data: {
      organizationId: dest.id,
      profileId: blue.profileId,
      name: 'Paused',
      integrationId: blue.id,
      status: 'PAUSED',
    },
  });
  const at = {
    organizationId: src.id,
    integrationId: old.id,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const point = {
    organizationId: src.id,
    integrationId: old.id,
    postId: sourcePost.id,
    profileId: old.profileId,
    scopeKey: JSON.stringify([src.id, old.profileId]),
    remoteId: sourcePost.externalId,
    capturedAt: stamp,
    capturedHour: stamp,
    source: 'instagram',
    status: 'available',
    metrics: { reach: 42 },
  };
  await db.maliPostMetricSnapshot.createMany({
    data: [point, { ...point, status: 'permission_required', metrics: {} }],
  });
  await db.integrationAnalytics.create({
    data: { ...at, date: stamp, metric: 'reach', value: 42 },
  });
  await db.socialComments.create({
    data: {
      ...at,
      postId: sourcePost.id,
      providerCommentId: '10001',
      content: 'Sample',
      publishedAt: stamp,
      permalink: 'https://example.invalid/p?private',
    },
  });
  const spec = {
    version: 1,
    source: src.id,
    target: dest.id,
    since: '2026-02-11T00:00:00Z',
    until: '2026-02-13T00:00:00Z',
    expectedPosts: 2,
    channels: [
      {
        from: old.id,
        to: blue.id,
        oldBrand: old.profileId,
        brand: blue.profileId,
        provider: 'instagram',
      },
    ],
  };
  return {
    spec,
    flow,
    src,
    dest,
    blue,
    red,
    extra,
    draft,
    other,
    pub,
    old,
    post,
  };
}

async function maintenance(db, fx) {
  const { collect, review } = require('./maintenance.cjs');
  const { spec, blue, pub, draft, red, flow } = fx;
  const now = Date.parse('2026-02-13T18:05:00Z');
  const channel = await db.integration.update({
    where: { id: blue.id },
    data: { internalId: '123456789' },
  });
  const date = '2026-02-12T19:00:00Z';
  const read = async (action, args) => {
    assert.equal(args.account, channel.internalId);
    assert.equal(args.organizationId, spec.target);
    assert.equal(args.profileId, blue.profileId);
    assert.equal(args.integrationId, blue.id);
    switch (action) {
      case 'recentMedia':
        return !args.after
          ? { items: [{ id: pub.releaseId, timestamp: date }], next: 'more' }
          : {
              items: [
                {
                  id: '1234599',
                  timestamp: date,
                  caption: 'External',
                  media_type: 'CAROUSEL_ALBUM',
                  permalink: 'https://www.instagram.com/p/example/?secret',
                },
              ],
              next: null,
            };
      case 'recentComments':
        return {
          items: [
            { id: args.mediaId + '22', timestamp: date, text: 'Read only' },
          ],
        };
      case 'mediaInsights':
        return [
          { label: 'likes', value: 4 },
          { label: 'views', value: 0 },
        ];
      case 'accountInsights':
        return [{ label: 'follower_count', value: 2, date: '2026-02-12' }];
      default:
        assert.fail('unexpected call');
    }
  };
  const audit = await review(db, spec, null, null, now);
  assert.equal(Object.keys(audit.workflows).length, 8);
  assert.equal(audit.workflows.sendEmailWorkflow.sent, 0);
  assert.equal(audit.workflows.refreshTokensCronWorkflow.refreshed, 0);
  const evidence = await collect(db, spec, now, read);
  const plan = await review(db, spec, evidence, null, now);
  assert.equal(plan.mode, 'plan');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync('/tmp/mali-guard-');
  const put = (key, value) =>
    fs.writeFileSync(dir + '/' + key + '.json', JSON.stringify(value), {
      mode: 0o600,
    });
  put('scope', spec);
  for (const invalid of [null, false]) {
    for (const key of ['observed', 'handoff']) {
      put('observed', key === 'observed' ? invalid : evidence);
      put('handoff', key === 'handoff' ? invalid : {});
      const cli = require('node:child_process').spawnSync(
        process.execPath,
        [require.resolve('./maintenance.cjs'), 'apply', dir],
        {
          env: {
            ...process.env,
            RUN_CRON: '',
            MALI_MAINTENANCE_OWNER: 'destination',
          },
          encoding: 'utf8',
        },
      );
      assert.equal(cli.status, 1);
      assert.match(
        cli.stderr,
        key === 'observed' ? /invalid-observation/ : /handoff-required/,
      );
      assert.equal(cli.stdout, '');
      assert(!fs.existsSync(dir + '/attempt.json'));
    }
  }
  for (const name of ['scope', 'observed', 'handoff'])
    fs.unlinkSync(dir + '/' + name + '.json');
  fs.rmdirSync(dir);
  assert.deepEqual(plan.counts, {
    post: 1,
    socialComments: 2,
    maliPostMetricSnapshot: 2,
    integrationAnalytics: 1,
  });
  assert.equal(await db.post.count({ where: { integrationId: blue.id } }), 3);
  const approved = {
    checkedAt: now,
    owner: 'destination',
    legacyCollectors: 0,
    fingerprint: plan.fingerprint,
  };
  for (const change of [
    { owner: 'legacy' },
    { checkedAt: now - 301000 },
    { legacyCollectors: 1 },
    { fingerprint: 'bad' },
  ])
    await assert.rejects(
      review(db, spec, evidence, { ...approved, ...change }, now),
      /handoff-required/,
    );
  const edited = structuredClone(evidence);
  edited.collected[0].binding.profileId = red.profileId;
  await assert.rejects(review(db, spec, edited, null, now), /binding-changed/);
  await assert.rejects(
    collect(db, spec, now, async () => ({ items: [], next: 'repeated' })),
    /cursor-loop/,
  );
  await assert.rejects(
    review(db, spec, evidence, null, now + 7200000),
    /stale-collection/,
  );
  await db.flow.update({ where: { id: flow.id }, data: { status: 'ACTIVE' } });
  await assert.rejects(
    review(db, spec, evidence, approved, now),
    /active-work/,
  );
  await db.flow.update({ where: { id: flow.id }, data: { status: 'PAUSED' } });
  assert.equal(
    (await review(db, spec, evidence, approved, now)).mode,
    'applied',
  );
  const next = await review(db, spec, evidence, null, now);
  assert.deepEqual(Object.values(next.counts), [0, 0, 0, 0]);
  const imported = await db.post.findFirstOrThrow({
    where: { integrationId: blue.id, externalId: '1234599' },
  });
  assert(
    imported.importedFromPlatform &&
      imported.state === 'PUBLISHED' &&
      !imported.publishClaim,
  );
  assert.equal(imported.releaseURL, 'https://www.instagram.com/p/example/');
  assert.equal(
    await db.post.count({
      where: { organizationId: spec.target, state: 'QUEUE' },
    }),
    0,
  );
  assert.equal(
    await db.flow.count({ where: { id: flow.id, status: 'PAUSED' } }),
    1,
  );
  assert.equal(
    (await db.post.findUnique({ where: { id: draft.id } })).content,
    draft.content,
  );
  console.log(
    'OK 8 checks, read-only relay, scoped metadata and comments, exclusive handoff, no mail or queue',
  );
}

async function verify(db, n) {
  const fx = await fixtures(db);
  const { spec, flow, dest, blue, red, extra, draft, other, pub } = fx;
  const data = await capture(db, spec);
  const get = (id) => db.post.findUnique({ where: { id } });
  const action = await reconcile(db, data);
  assert(!JSON.stringify(data).includes('Review'));
  const dir = require('node:fs').mkdtempSync('/tmp/mali-transition-');
  const fs = require('node:fs');
  fs.writeFileSync(dir + '/scope.json', JSON.stringify(spec), { mode: 0o600 });
  const cmd = (role, ...args) =>
    JSON.parse(
      require('node:child_process').execFileSync(
        process.execPath,
        [require.resolve('./transfer.cjs'), args[0], dir, ...args.slice(1)],
        {
          env: { ...process.env, MALI_TRANSFER_ROLE: role },
          encoding: 'utf8',
        },
      ),
    );
  assert.equal(cmd('source', 'capture').captured, 2);
  const saved = fs.readFileSync(dir + '/snapshot.json', 'utf8');
  assert(!saved.includes('?private') && !saved.includes(fx.old.internalId));
  // Same handle and org, different provider identity. Block absent or stale
  // attestations even when every post would otherwise match.
  const alternate = randomUUID();
  await db.integration.update({
    where: { id: blue.id },
    data: { internalId: alternate },
  });
  await assert.rejects(reconcile(db, data), /channel-identity-conflict/);
  const remapped = structuredClone(data);
  const { digest } = require('./transition-data.cjs');
  remapped.spec.channels[0].binding = {
    source: digest([
      'mali-channel-v1',
      fx.src.id,
      fx.old.profileId,
      fx.old.id,
      'instagram',
      fx.old.internalId,
      fx.old.createdAt,
    ]),
    target: digest([
      'mali-channel-v1',
      dest.id,
      blue.profileId,
      blue.id,
      'instagram',
      alternate,
      blue.createdAt,
    ]),
  };
  assert.equal((await reconcile(db, remapped)).stats.matched, 2);
  remapped.spec.channels[0].binding.source = 'f'.repeat(64);
  await assert.rejects(reconcile(db, remapped), /channel-identity-conflict/);
  await db.integration.update({
    where: { id: blue.id },
    data: { internalId: blue.internalId },
  });
  assert.equal(cmd('target', 'plan').fingerprint, action.fingerprint);
  assert.deepEqual(action.stats, {
    matched: 2,
    extra: 1,
    missingAttachments: 0,
    drafts: 1,
    snapshots: 2,
    available: 1,
    daily: 1,
    comments: 1,
  });
  assert.deepEqual(await get(draft.id), draft);
  assert.equal(JSON.stringify(data).includes('fixture-only'), false);
  for (const [field, value] of [
    ['brand', red.profileId],
    ['to', red.id],
    ['provider', 'tiktok'],
  ]) {
    const bad = structuredClone(data);
    bad.spec.channels[0][field] = value;
    await assert.rejects(
      reconcile(db, bad),
      /wrong-channel|channel-out-of-scope/,
    );
  }
  await assert.rejects(reconcile(db, data, 'wrong'), /plan-changed/);
  await db.flow.update({ where: { id: flow.id }, data: { status: 'ACTIVE' } });
  await assert.rejects(reconcile(db, data, action.fingerprint), /active-work/);
  await db.flow.update({ where: { id: flow.id }, data: { status: 'PAUSED' } });
  const bad = structuredClone(data);
  bad.points[0].postId = extra.id;
  await assert.rejects(reconcile(db, bad), /post-and-channel-conflict/);
  const wrongMedia = structuredClone(data);
  wrongMedia.points[0].remoteId = '67890123';
  await assert.rejects(reconcile(db, wrongMedia), /metric-post-conflict/);
  const outside = structuredClone(data);
  outside.days[0].updatedAt = '2025-01-01T00:00:00.000Z';
  await assert.rejects(reconcile(db, outside), /outside-snapshot/);
  const gap = structuredClone(data);
  gap.posts.find((p) => p.state === 'PUBLISHED').attachments = 1;
  assert.equal((await reconcile(db, gap)).stats.missingAttachments, 1);
  gap.posts.find((p) => p.state === 'DRAFT').attachments = 1;
  await assert.rejects(reconcile(db, gap), /unpublished-media-missing/);
  const changed = structuredClone(data);
  changed.posts[0].content = 'changed';
  await assert.rejects(reconcile(db, changed), /post-missing-or-edited/);
  cmd('target', 'apply', action.fingerprint);
  const ok = {
    links: JSON.parse(fs.readFileSync(dir + '/index.json', 'utf8')),
  };
  assert.equal(fs.statSync(dir + '/index.json').mode & 0o077, 0);
  for (const f of ['scope.json', 'snapshot.json', 'index.json'])
    fs.unlinkSync(dir + '/' + f);
  fs.rmdirSync(dir);
  const second = await reconcile(db, data);
  assert.deepEqual(await get(extra.id), extra);
  assert.deepEqual(await get(other.id), other);
  assert.deepEqual(await get(pub.id), pub);
  assert.deepEqual(JSON.parse((await get(draft.id)).settings), {
    post_type: 'carousel',
    collaborators: [{ label: 'reader' }],
  });
  assert.deepEqual(second.stats, {
    matched: 2,
    extra: 1,
    missingAttachments: 0,
    drafts: 0,
    snapshots: 0,
    available: 0,
    daily: 0,
    comments: 0,
  });
  assert.deepEqual(ok.links, second.links);
  assert.equal(ok.links.length, 3);
  assert.deepEqual(
    ok.links.find((item) => item.from === extra.id),
    {
      from: extra.id,
      to: extra.id,
      org: extra.organizationId,
      brand: extra.profileId,
      channel: extra.integrationId,
    },
  );
  await assert.rejects(reconcile(db, data, action.fingerprint), /plan-changed/);
  await reconcile(db, data, second.fingerprint);
  assert.equal(
    await db.maliPostMetricSnapshot.count({ where: { postId: pub.id } }),
    2,
  );
  assert.equal(
    (await db.socialComments.findFirst({ where: { postId: pub.id } }))
      .permalink,
    'https://example.invalid/p',
  );
  assert.equal(
    (await db.flow.findUnique({ where: { id: flow.id } })).status,
    'PAUSED',
  );
  const scope = { organizationId: dest.id, profileId: blue.profileId };
  const R = require(
    n + 'database/prisma/review-links/review-links.repository',
  ).ReviewLinksRepository;
  const S = require(
    n + 'database/prisma/review-links/review-links.service',
  ).ReviewLinksService;
  const srv = new S(new R({ read: db }));
  assert.equal((await srv.shared(scope, draft.id)).caption, 'Review');
  assert.equal((await srv.shared(scope, pub.id)).state, 'PUBLISHED');
  await assert.rejects(srv.shared(scope, other.id));
  await assert.rejects(
    srv.shared({ ...scope, organizationId: fx.src.id }, pub.id),
  );
  const receipt = await db.integrationAnalytics.findFirst({
    where: { integrationId: blue.id },
  });
  await db.integrationAnalytics.update({
    where: { id: receipt.id },
    data: { value: 43 },
  });
  await assert.rejects(reconcile(db, data), /local-data-conflict/);
  assert.equal(
    await db.post.count({ where: { organizationId: dest.id, state: 'QUEUE' } }),
    0,
  );
  const Service = require(
    n + 'database/prisma/studio/studio-social.service',
  ).StudioSocialService;
  const channels = new Service({ read: db });
  const admin = { ...scope, userId: 'test', orgRole: 'ADMIN', role: 'MANAGER' };
  assert(!channels.canReconnect(admin));
  Object.assign(process.env, {
    MALI_PRODUCTION: 'true',
    MALI_PILOT: 'false',
    MALI_CHANNEL_RECONNECT: 'true',
  });
  const okChannel = await channels.connection(admin, blue.id);
  assert.equal(okChannel.channel, blue.id);
  assert.equal(okChannel.org, admin.organizationId);
  assert.equal(okChannel.operator, admin.userId);
  assert.deepEqual(Object.keys(okChannel).sort(), [
    'channel',
    'operator',
    'org',
    'profile',
    'provider',
    'revision',
  ]);
  await assert.rejects(
    channels.connection({ ...admin, orgRole: 'USER' }, blue.id),
  );
  await assert.rejects(
    channels.connection({ ...admin, role: 'VIEWER' }, blue.id),
  );
  await assert.rejects(channels.connection(admin, red.id));
  await assert.rejects(channels.connection(admin, fx.old.id));
  delete process.env.MALI_CHANNEL_RECONNECT;
  console.log(
    'OK channel reconnection boundary, role, brand, organization and projection',
  );
  await maintenance(db, fx);
  const { verifyCopy } = require('./check-copy.cjs');
  const copy = await verifyCopy(db, spec);
  const metric = await db.maliPostMetricSnapshot.findFirstOrThrow({
    where: { integrationId: blue.id },
  });
  const patchMetric = (metrics) =>
    db.maliPostMetricSnapshot.update({
      where: { id: metric.id },
      data: { metrics },
    });
  await patchMetric({ changed: 9 });
  const changedCopy = await verifyCopy(db, spec);
  assert.deepEqual(changedCopy.counts, copy.counts);
  assert.notEqual(changedCopy.comparison, copy.comparison);
  await patchMetric(metric.metrics);
  assert.deepEqual(await verifyCopy(db, spec), copy);
  assert.equal(copy.counts.linkedComments, 3);
  assert.equal(copy.counts.posts, 4);
  assert.equal(copy.counts.queue, 0);
  assert.equal(copy.counts.activeFlows, 0);
  await assert.rejects(
    verifyCopy(db, {
      ...spec,
      channels: [{ ...spec.channels[0], brand: red.profileId }],
    }),
    /wrong-channel/,
  );
  if (process.env.MALI_FIXTURE_RESTORE) {
    const { privateFiles } = require('./transfer.cjs');
    const files = privateFiles(process.env.MALI_FIXTURE_RESTORE);
    files.write('scope.json', spec);
    files.write('before.json', copy);
  }
  console.log('OK read-only recovery checks on the scoped fixture');
  console.log(
    'OK delta, destination-only drafts, alias mapping, cross-brand refusals, revoked writes, replay and paused automation',
  );
}

if (require.main === module) {
  const u = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.MALI_FIXTURE_ONLY, 'true');
  assert.equal(u.protocol, 'postgresql:');
  assert.equal(u.hostname, 'localhost');
  assert.match(u.pathname, /^\/[a-z0-9_]+_test$/);
  assert.deepEqual([...u.searchParams], [['host', '/run/mali-qa']]);
  const n =
    process.cwd() + '/apps/backend/dist/libraries/nestjs-libraries/src/';
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.ENCRYPTION_KEY = require('node:crypto')
    .randomBytes(32)
    .toString('hex');
  require('reflect-metadata');
  const db = new (require(
    n + 'database/prisma/prisma.service.js',
  ).PrismaService)();
  verify(db, n)
    .catch((e) => {
      console.error(
        e.name,
        String(e.message)
          .replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]')
          .slice(-750),
      );
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
