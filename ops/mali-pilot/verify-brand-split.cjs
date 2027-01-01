'use strict';
// Run with node --import tsx in the isolated QA container. No provider, IAM
// credentials, uploads directory, worker or API listener is needed.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mock } = require('node:test');
const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { Pool } = require('pg');
const file = (name) => readFileSync(join(__dirname, name), 'utf8');

async function check() {
  const url = new URL(process.env.DATABASE_URL);
  const host = url.searchParams.get('host');
  assert.equal(host, '/run/mali-qa');
  assert.equal(url.hostname, 'localhost');
  assert.equal(url.pathname, '/mali_test_disposable');
  assert.equal(url.username, 'mali_qa');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(
    Object.keys(require('node:os').networkInterfaces()).filter(
      (n) => n !== 'lo',
    ).length,
    0,
  );
  assert(statSync(host + '/.s.PGSQL.5432').isSocket());
  const schema = 'brand_qa_' + randomUUID().replaceAll('-', '');
  const config = {
    user: url.username,
    password: decodeURIComponent(url.password),
    host,
    database: url.pathname.slice(1),
    port: 5432,
    options: '-c search_path=' + schema,
  };
  const pool = new Pool(config);
  const sql = await pool.connect();
  let prisma;
  const query = async (text) => (await sql.query(text)).rows;
  try {
    assert.deepEqual(
      (
        await query(
          'SELECT current_database() db,current_user me,inet_server_addr() ip',
        )
      )[0],
      { db: config.database, me: config.user, ip: null },
    );
    const ddl = execFileSync(
      'pnpm',
      [
        'exec',
        'prisma',
        'migrate',
        'diff',
        '--from-empty',
        '--to-schema',
        'libraries/nestjs-libraries/src/database/prisma/schema.prisma',
        '--script',
      ],
      { encoding: 'utf8' },
    );
    assert(!/\b(DROP|TRUNCATE|DELETE FROM)\b/i.test(ddl));
    await query('CREATE SCHEMA ' + schema);
    await query(ddl);
    const run = file('split-brands.sql');
    const seed = file('fixtures/brand-split.sql');
    const begin = () => query('BEGIN ISOLATION LEVEL SERIALIZABLE;\n' + seed);
    for (const invalid of [
      `INSERT INTO "Signatures"(id,"organizationId","profileId",content,"autoAdd","updatedAt") VALUES ('s','internal','one','sample',false,now())`,
      `UPDATE "PostMetricSnapshot" SET "scopeKey"='wrong' WHERE "profileId"='two'`,
      "UPDATE \"Post\" SET state='QUEUE' WHERE id='p-main'",
      'UPDATE "UserOrganization" SET disabled=true WHERE "userId"=\'reviewer\'',
      'UPDATE "Flow" SET status=\'DRAFT\'',
      'UPDATE "Post" SET "profileId"=\'main\' WHERE id=\'p-one\'',
    ]) {
      await begin();
      await query(invalid);
      await assert.rejects(query(run), /split stopped|failed final/);
      await query('ROLLBACK');
    }
    await begin();
    await query(run);
    await query(
      'ALTER TABLE pg_temp.transfer_scope RENAME TO transfer_forward; UPDATE move_plan SET undo=true',
    );
    await query(run);
    assert.equal(
      (
        await query(
          'SELECT count(*)::int n FROM "Profile" WHERE "organizationId"=\'internal\'',
        )
      )[0].n,
      5,
    );
    assert.equal(
      (await query('SELECT count(*)::int n FROM "BrandReviewPolicy"'))[0].n,
      0,
    );
    assert.equal(
      (
        await query(
          'SELECT count(*)::int n FROM "UserOrganization" WHERE disabled',
        )
      )[0].n,
      4,
    );
    await query('ROLLBACK');
    console.log('Preflight refusals and reverse migration OK');
    await begin();
    await query(run);
    await query('COMMIT');
    assert.equal((await query(`SELECT "scopeKey" FROM "PostMetricSnapshot" WHERE "profileId"='one'`))[0].scopeKey, '["client1","one"]');

    for (const [table, org] of Object.entries({
      Flow: 'client1',
      SocialComments: 'client1',
      IntegrationAnalytics: 'client2',
      UnmatchedComment: 'client2',
      StatusEvent: 'client1',
      PostOperation: 'client1',
    })) {
      assert.deepEqual(
        await query('SELECT "organizationId" FROM "' + table + '"'),
        [{ organizationId: org }],
      );
    }
    for (const table of [
      'Post',
      'Media',
      'Integration',
      'PostMetricSnapshot',
    ]) {
      const rows = await query(
        'SELECT "organizationId" org,"profileId" id FROM "' + table + '"',
      );
      assert.equal(rows.length, 5);
      for (const row of rows)
        assert.equal(
          row.org,
          { one: 'client1', two: 'client2' }[row.id] || 'internal',
        );
    }

    // Real Prisma and serializable transactions. Replace only file metadata
    // for these five synthetic paths (the container has no uploads mount).
    Object.assign(process.env, {
      MALI_PRODUCTION: 'true',
      MALI_PILOT: 'false',
      MALI_COMPATIBILITY_PORT: 'true',
      STORAGE_PROVIDER: 'local',
      MALI_APPROVAL_AUTOSCHEDULE: 'false',
      MALI_INSTAGRAM_DELIVERY: 'false',
      FRONTEND_URL: 'https://fixture.invalid',
    });
    require('reflect-metadata');
    const folder = '../../libraries/nestjs-libraries/src/database/prisma/';
    const { PrismaClient } = require(folder + 'generated/client.ts');
    const { PrismaPg } = require('@prisma/adapter-pg');
    prisma = new PrismaClient({ adapter: new PrismaPg(config, { schema }) });
    const { ProfileRepository } = require(
      folder + 'profiles/profile.repository.ts',
    );
    const { OrganizationRepository } = require(
      folder + 'organizations/organization.repository.ts',
    );
    const { StudioRepository } = require(
      folder + 'studio/studio.repository.ts',
    );
    const { PilotReviewsService } = require(
      folder + 'posts/pilot-reviews.service.ts',
    );
    const { PilotReviewsRepository } = require(
      folder + 'posts/pilot-reviews.repository.ts',
    );
    const { ReviewLinksRepository } = require(
      folder + 'review-links/review-links.repository.ts',
    );
    const { ReviewLinksService } = require(
      folder + 'review-links/review-links.service.ts',
    );
    const { analyzeBrand } = require(folder + 'studio/brand-analysis.ts');
    const { readPolicy, setPolicy } = require(folder + 'posts/brand-review.ts');
    const fs = require('node:fs/promises');
    const allowed = new Set(
      (await prisma.media.findMany()).map((m) => new URL(m.path).pathname),
    );
    assert.equal(allowed.size, 5);
    mock.method(fs, 'lstat', async (f) => ({
      isFile: () => allowed.has(f),
      size: 1000,
    }));
    mock.method(fs, 'realpath', async (f) => f);
    const model = { model: prisma };
    // Exercise the same Prisma query as /posts/list, after the split. Rows
    // with the same timestamp must not repeat or vanish at a page boundary.
    const { PostsRepository } = require(folder + 'posts/posts.repository.ts');
    const { inBrand } = require(folder + 'profiles/active-brand.ts');
    const rolledBack = new Error('End paging fixture');
    await assert.rejects(
      prisma.$transaction(async (tx) => {
        const repo = new PostsRepository({ model: tx });
        const from = '2032-01-01T03:00:00.000Z';
        const until = '2032-01-02T03:00:00.000Z';
        const make = (id, profileId = 'main', date = from) => ({
          id,
          group: id,
          content: id,
          integrationId: 'ig-' + profileId,
          publishDate: new Date(date),
          organizationId: 'internal',
          profileId,
          state: 'DRAFT',
          image: '[]',
          settings: '{}',
        });
        const ids = Array.from({ length: 13 }, (_, n) => 'row-' + (n + 10));
        await tx.post.createMany({
          data: [
            ...ids.map((id) => make(id)),
            make('outside', 'main', until),
            make('another', 'individual'),
          ],
        });
        const page = (n, overrides = {}) => inBrand('main', () =>
          repo.getPostsList('internal', {
            from, until, limit: 6, page: n, order: 'asc', state: 'draft',
            ...overrides,
          })
        );
        const seen = [];
        for (const n of [0, 1, 2]) {
          const res = await page(n);
          assert.equal(res.total, 13);
          assert.equal(res.posts.length, n === 2 ? 1 : 6);
          assert.equal(res.hasMore, n < 2);
          seen.push(...res.posts.map((r) => r.id));
        }
        assert.deepEqual(seen, ids);
        assert.equal((await page(0, { integrations: ['ig-individual'] })).total, 0);
        assert.equal((await page(0, { state: 'published' })).total, 0);
        assert.equal((await page(0, { order: 'desc' })).posts[0].id, ids.at(-1));
        throw rolledBack;
      }),
      (e) => e === rolledBack,
    );
    assert.equal(await prisma.post.count({ where: { id: 'row-10' } }), 0);
    console.log('PASS list boundaries, brand, status, order and 6+6+1 pages');
    const orgs = new OrganizationRepository(model);
    const profiles = new ProfileRepository(model, model, model, model, model);
    const store = new StudioRepository(model, model);
    const reviews = new PilotReviewsService(
      new PilotReviewsRepository(model, model),
    );
    const links = new ReviewLinksService(new ReviewLinksRepository(store));

    assert.deepEqual(
      (await profiles.workspaces('owner', 'client2'))
        .filter((r) => r.active)
        .map((r) => r.id),
      ['two'],
    );
    assert.deepEqual(
      (await profiles.workspaces('member', 'internal')).map((r) => r.id),
      ['main'],
    );
    await prisma.$transaction(async (tx) => {
      await tx.userOrganization.updateMany({ where:{ userId: 'member', organizationId:'internal' }, data:{role:'USER'} });
      await tx.userOrganization.create({
        data: { userId: 'member', organizationId: 'client1', role: 'USER' },
      });
      await tx.profileMember.updateMany({
        where: { userId: 'member', profileId: 'main' }, data: { profileId: 'one' },
      });
    });
    assert.deepEqual((await profiles.workspaces('member', 'internal')).map(({id,active}) => [id,active]), [['one',false]]);
    await prisma.profileMember.updateMany({ where: { userId: 'member', profileId: 'one' }, data: { profileId: 'main' } });
    await prisma.userOrganization.updateMany({where:{userId:'member',organizationId:'client1'},data:{disabled:true}});
    await prisma.userOrganization.updateMany({where:{userId:'member',organizationId:'internal'},data:{role:'ADMIN'}});
    assert.equal((await profiles.workspaces('unknown', 'internal')).length, 0);
    assert.equal(await profiles.getProfileById('client1', 'two'), null);
    assert.deepEqual(
      (await orgs.getOrgsByUserId('owner', 'one'))
        .filter((o) => o.profiles?.length)
        .map((o) => o.id),
      ['client1'],
    );
    assert.equal(
      (await orgs.getOrgsByUserId('member', 'one')).filter(
        (o) => o.profiles?.length,
      ).length,
      0,
    );
    const scope = (profileId) => ({
      organizationId:
        { one: 'client1', two: 'client2' }[profileId] || 'internal',
      profileId,
    });
    const owner = (id) => ({
      ...scope(id),
      role: 'OWNER',
      userId: 'owner',
      orgRole: 'ADMIN',
    });
    const doc = await prisma.profileKnowledgeDocument.create({
      data: {
        profileId: 'one',
        filename: 'mock.txt',
        mimeType: 'text/plain',
        sizeBytes: 22,
        status: 'READY',
        localText: 'Synthetic source from client one',
      },
    });
    const input = {
      action: 'analyze-brand',
      documents: [doc.id],
      sources: [],
      posts: false,
    };
    await assert.rejects(
      analyzeBrand(store, scope('two'), input, async () =>
        assert.fail('foreign source reached model'),
      ),
      { status: 400 },
    );
    await assert.rejects(
      analyzeBrand(
        store,
        scope('one'),
        { ...input, documents: [], posts: true },
        async () => assert.fail('draft reached model'),
      ),
      { status: 400 },
    );
    const seen = await analyzeBrand(
      store,
      scope('one'),
      input,
      async (body) => {
        assert.match(body, /Synthetic source/);
        const keys =
          JSON.parse(body).response_format.json_schema.schema.required;
        return Object.fromEntries(
          keys.map((k) => [k, k === 'brandDescription' ? 'Description' : '']),
        );
      },
    );
    assert.deepEqual(seen.values, { brandDescription: 'Description' });
    console.log(
      'Profile memberships, workspace selection, media, tenant-scoped analysis OK',
    );
    const draft = async (id, who = 'reviewer') => {
      const batch = await reviews.list(
        scope(id).organizationId,
        id,
        who,
        'MANAGER',
        who,
      );
      assert.deepEqual(
        batch.posts.map((p) => p.id),
        ['p-' + id],
      );
      return batch.posts[0];
    };
    const approve = async (id, who, extra = {}, item) => {
      const p = item || (await draft(id, who));
      return reviews.decide(
        scope(id).organizationId,
        id,
        who,
        'MANAGER',
        p.id,
        {
          kind: 'APPROVAL',
          version: p.version,
          sequence: p.sequence,
          policyRevision: p.workflow?.revision,
          ...extra,
        },
      );
    };
    assert.equal(
      (await reviews.list('client1', 'two', 'owner', 'OWNER', 'owner')).posts
        .length,
      0,
    );
    const main = await draft('main');
    assert.equal(main.workflow.canApprove, true);
    await assert.rejects(approve('main', 'owner'), { status: 403 });
    await assert.rejects(
      approve('main', 'reviewer', { policyRevision: randomUUID() }),
      { status: 409 },
    );
    await assert.rejects(
      approve('main', 'reviewer', { confirmSchedule: true }),
      { status: 409 },
    );
    await assert.rejects(approve('two', 'reviewer', {}, main), { status: 404 });
    assert.equal((await approve('main', 'reviewer')).event, undefined);
    assert.equal((await draft('main')).workflow.stage, 'HELD');
    await assert.rejects(approve('main', 'reviewer', {}, main), {
      status: 409,
    });
    await assert.rejects(approve('individual', 'owner'), { status: 403 });
    await approve('individual', 'reviewer');
    assert.equal((await draft('individual')).workflow.stage, 'WAITING_OWNER');
    await assert.rejects(approve('individual', 'reviewer'), { status: 403 });
    await approve('individual', 'owner');
    assert.equal((await draft('individual')).workflow.stage, 'HELD');
    const client = (await links.list(scope('one')))[0];
    const issue = {
      action: 'issue',
      version: client.version,
      postId: client.id,
      days: 1,
      approve: true,
      comment: true,
    };
    await assert.rejects(links.manage(owner('two'), issue), { status: 404 });
    const link = await links.manage(owner('one'), issue);
    const guest = { id: link.id, code: link.code };
    const open = () => links.guest({ ...guest, action: 'open' });
    const decide = (sequence) =>
      links.guest({
        ...guest,
        action: 'respond',
        kind: 'APPROVAL',
        name: 'QA',
        email: 'qa@test.invalid',
        note: '',
        sequence,
      });
    assert.equal((await open()).approve, false);
    await assert.rejects(decide(0), { status: 403 });
    await approve('one', 'reviewer');
    assert.equal((await open()).approve, true);
    await assert.rejects(approve('one', 'owner'), { status: 403 });
    await decide(1);
    assert.equal((await draft('one')).workflow.stage, 'HELD');
    assert.equal((await open()).approve, false);
    await assert.rejects(decide(1), { status: 409 });
    await approve('two', 'reviewer', { route: 'CLIENT' });
    assert.equal((await draft('two')).workflow.stage, 'WAITING_CLIENT');
    await approve('two', 'reviewer', {
      kind: 'CHANGE_REQUEST',
      comment: 'Fix a typo',
    });
    await prisma.post.update({
      where: { id: 'p-two' },
      data: { publishDate: new Date(1000) },
    });
    await approve('two', 'reviewer', { route: 'MANAGER' });
    assert.equal((await draft('two')).workflow.stage, 'EXPIRED');
    const policy = await readPolicy(store, owner('two'));
    const newPolicy = {
      action: 'review-policy',
      profileId: 'two',
      rule: 'OWNER',
      revision: policy.revision,
      reviewerId: 'reviewer',
      finalId: 'owner',
    };
    await assert.rejects(
      setPolicy(store, { ...owner('two'), userId: 'reviewer' }, newPolicy),
      { status: 403 },
    );
    await assert.rejects(
      setPolicy(store, owner('two'), { ...newPolicy, reviewerId: 'member' }),
      { status: 403 },
    );
    await setPolicy(store, owner('two'), newPolicy);
    assert.equal((await draft('two')).workflow.stage, 'INTERNAL');
    await assert.rejects(
      setPolicy(store, owner('two'), {
        ...newPolicy,
        rule: 'MANAGER',
        finalId: null,
      }),
      { status: 409 },
    );
    await prisma.userOrganization.updateMany({
      where: { userId: 'reviewer', organizationId: 'client2' },
      data: { disabled: true },
    });
    await assert.rejects(approve('two', 'reviewer'), { status: 403 });
    assert.equal(
      (await profiles.workspaces('reviewer', 'client2')).some(
        (r) => r.id === 'two',
      ),
      false,
    );
    // Positive queue path in a rollback-only transaction. Only the fixture
    // operator/target and metadata validator are replaced. No timers or relay.
    const { StudioInstagramService } = require(
      folder + 'studio/studio-instagram.service.ts',
    );
    const { mkdtemp, mkdir, writeFile, rm } = fs;
    const tmp = await mkdtemp(
      join(require('node:os').tmpdir(), 'brand-check-'),
    );
    const done = new Error('ROLLBACK ONLY');
    try {
      await mkdir(join(tmp, '2026/12/01'), { recursive: true });
      await writeFile(join(tmp, '2026/12/01/main.png'), Buffer.alloc(48, 1));
      Object.assign(process.env, {
        MALI_APPROVAL_AUTOSCHEDULE: 'true',
        MALI_STUDIO_LOCAL: 'true',
        NEXT_PUBLIC_MALI_STUDIO: 'true',
        MALI_INSTAGRAM_DELIVERY: 'true',
        UPLOAD_DIRECTORY: tmp,
      });
      await assert.rejects(
        prisma.$transaction(
          async (tx) => {
            const unit = new PilotReviewsService(
              new PilotReviewsRepository(
                { model: tx },
                { model: { $transaction: (fn) => fn(tx) } },
              ),
            );
            const queue = new StudioInstagramService({
              read: tx,
              atomic: (fn) => fn(tx),
            });
            queue.options = async () => ({
              channel: { id: 'ig-main', handle: 'brand.main' },
              revision: (
                await tx.post.findUnique({ where: { id: 'p-main' } })
              ).updatedAt.toISOString(),
            });
            const validators = {
              validatePosts: async () => [{ valid: true, errors: true }],
            };
            const list = async () =>
              (
                await unit.list(
                  'internal',
                  'main',
                  'reviewer',
                  'MANAGER',
                  'reviewer',
                )
              ).posts[0];
            assert.equal((await list()).workflow.stage, 'HELD');
            assert.equal(await tx.post.count({ where: { state: 'QUEUE' } }), 0);
            await tx.post.update({
              where: { id: 'p-main' },
              data: { content: 'Edited in test' },
            });
            await tx.media.update({
              where: { id: 'm-main' },
              data: { type: 'image' },
            });
            const item = await list();
            const confirm = (confirmSchedule) =>
              unit.decide('internal', 'main', 'reviewer', 'MANAGER', item.id, {
                kind: 'APPROVAL',
                version: item.version,
                sequence: item.sequence,
                policyRevision: item.workflow.revision,
                confirmSchedule,
              });
            await assert.rejects(confirm(false), { status: 409 });
            const result = await confirm(true);
            assert(result.event);
            const wrapped = await queue.afterReview(result, validators);
            assert.equal(wrapped.schedule, 'SCHEDULED');
            assert(!wrapped.event);
            const saved = await tx.post.findUnique({ where: { id: 'p-main' } });
            assert.equal(saved.state, 'QUEUE');
            assert.equal(+saved.publishDate, +item.date);
            await queue.afterReview(result, validators);
            assert.equal(await tx.post.count({ where: { state: 'QUEUE' } }), 1);
            assert.equal(
              (await tx.post.findUnique({ where: { id: 'p-main' } }))
                .publishClaim,
              saved.publishClaim,
            );
            throw done;
          },
          { timeout: 12000 },
        ),
        (e) => {
          if (e !== done) throw e;
          return true;
        },
      );
      console.log('Single future reservation, no replay, full rollback OK');
      process.env.MALI_APPROVAL_AUTOSCHEDULE = 'false';
      for (const when of ['now', new Date(Date.now() + 86400000).toISOString()]) {
        await assert.rejects(prisma.$transaction(async (tx) => {
          const fixture = { read: tx, atomic: (fn) => fn(tx) };
          const unit = new PilotReviewsService(
            new PilotReviewsRepository({ model: tx }, { model: { $transaction: fixture.atomic } }),
          );
          const queue = new StudioInstagramService(fixture);
          const channel = { id: 'ig-main', handle: 'brand.main' };
          const row = () => tx.post.findUnique({ where: { id: 'p-main' } });
          queue.options = async () => ({ channel, revision: (await row()).updatedAt.toISOString() });
          const action = owner('main');
          await setPolicy(fixture, action, {
            action: 'review-policy', profileId: 'main', rule: 'MANAGER',
            reviewerId: 'reviewer', additionalReviewerIds: ['owner'], finalId: null,
            revision: (await readPolicy(fixture, action)).revision,
          });
          const list = async () => (await unit.list('internal', 'main', 'owner', 'OWNER', 'owner')).posts[0];
          await tx.post.update({ where: { id:'p-main' }, data: { publishDate: new Date(1000) } });
          await tx.media.update({ where: { id:'m-main' }, data: { type:'image' } });
          const item = await list();
          assert.equal(item.workflow.canApprove, true);
          const reviewed = await unit.decide('internal', 'main', 'reviewer', 'MANAGER', item.id, {
            kind: 'APPROVAL', version: item.version, sequence: item.sequence,
            policyRevision: item.workflow.revision, confirmSchedule: false,
          });
          assert.equal(reviewed.event, undefined);
          const approved = await list();
          assert.equal(approved.workflow.stage, 'EXPIRED');
          assert(approved.workflow.canRetime && approved.workflow.canRelease);
          assert.deepEqual(approved.target, channel);
          assert.equal((await row()).state, 'DRAFT');
          const payload = {
            profile: 'main', postId: item.id, version: approved.version,
            policyRevision: approved.workflow.revision, sequence: approved.sequence, channel,
            request: randomUUID(), confirmation: 'release-approved-instagram', when,
          };
          const submit = (changes = {}, actor = action, validate = async () => {}) =>
            queue.schedule(actor, { ...payload, ...changes }, validate);
          for (const bad of [
            { profile: 'one' }, { content: 'changed' }, { sequence: item.sequence },
            { channel: { ...channel, handle: 'wrong' } }, { policyRevision: randomUUID() },
            { when: new Date(1000).toISOString() }, { version: 'a'.repeat(64) },
            { when: new Date(Date.now() + 30000).toISOString() },
          ]) await assert.rejects(submit(bad), e => [400,403,409].includes(e.status));
          await assert.rejects(submit({}, { ...action, userId:'member' }), { status:409 });
          assert.equal((await row()).publishClaim, null);
          const before = Date.now();
          const receipt = await submit();
          const held = await row();
          assert.equal(receipt.state, 'QUEUE');
          assert.equal(held.state, 'QUEUE');
          assert(held.publishClaim.startsWith('ig1:pending:owner:'));
          assert(when === 'now' ? +held.publishDate >= before && +held.publishDate <= Date.now()
            : +held.publishDate === Date.parse(when));
          assert.equal(+(await tx.brandReviewPlan.findUnique({where:{postId:item.id}})).slot, +held.publishDate);
          await assert.rejects(submit(), { status:409 });
          assert.equal(await tx.post.count({ where: { state: 'QUEUE' } }), 1);
          throw done;
        }, { timeout: 12000 }), e => {
          if (e !== done) throw e;
          return true;
        });
      }
      console.log('Explicit release, past slot, other assigned operator, tampering and replay rollback OK');
      // The editor's separate confirmation approves exactly the submitted
      // version. No delivery service or outside account is involved.
      for (const create of [false, true]) {
        await assert.rejects(prisma.$transaction(async (tx) => {
          const fixture = { read: tx, atomic: (fn) => fn(tx) };
          const queue = new StudioInstagramService(fixture);
          const { fromRow } = require(folder + 'studio/studio-instagram.media.ts');
          const { version } = require(folder + 'posts/review-version.ts');
          const { reviewFields } = require(folder + 'posts/pilot-reviews.repository.ts');
          const action = owner('main');
          const channel = { id: 'ig-main', handle: 'brand.main' };
          const read = async (id) => tx.post.findFirst({
            where: { id }, select: { ...reviewFields('internal'), state: true, publishClaim: true },
          });
          await tx.media.update({ where: { id:'m-main' }, data: { type:'image' } });
          await setPolicy(fixture, action, {
            action: 'review-policy', profileId: 'main', rule: 'MANAGER',
            reviewerId: 'reviewer', additionalReviewerIds: ['owner'], finalId: null,
            revision: (await readPolicy(fixture, action)).revision,
          });
          const original = await read('p-main');
          const hydrate = (key) => key ? read(key) : null;
          queue.options = async (actor, id) => ({
            channel, revision: (await hydrate(id))?.updatedAt.toISOString(),
          });
          const seq = create ? 0 : original.comments[0]?.reviewSequence || 0;
          const request = {
            ...fromRow(original), content: 'Latest version from editor',
            confirmation: 'approve-and-publish-instagram', profile: 'main',
            request: randomUUID(), channel,
            when: create ? new Date(Date.now() + 86400000).toISOString() : 'now',
            ...(!create ? {postId: original.id, revision: original.updatedAt.toISOString()} : {}),
            policyRevision: (await readPolicy(fixture, action)).revision,
            sequence: seq,
          };
          // Each refusal gets its own database savepoint so that even the
          // rollback-only transaction can continue to the positive case.
          const attempt = (extra, actor = action) => queue.schedule(actor, { ...request, ...extra }, async () => {});
          const reject = async (change, actor) => {
            await tx.$executeRawUnsafe('SAVEPOINT before_editor_check');
            await assert.rejects(attempt(change, actor), (e) => [400,403,409].includes(e.status));
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT before_editor_check');
            await tx.$executeRawUnsafe('RELEASE SAVEPOINT before_editor_check');
          };
          await reject({ policyRevision: randomUUID() });
          await reject({ sequence: seq + 1 });
          await reject({ channel: { ...channel, handle: 'not.this.brand' } });
          await reject({}, { ...action, userId: 'member' });
          await reject({ confirmation: 'publish-instagram', sequence: undefined, policyRevision: undefined });
          if (!create) {
            await reject({ revision: new Date(1000).toISOString() });
            await tx.post.update({
              where:{id:original.id},data:{state:'ERROR',updatedAt:original.updatedAt},
            });
            await reject({});
            await tx.post.update({
              where:{id:original.id},data:{state:'DRAFT',updatedAt:original.updatedAt},
            });
            const reserved = await tx.reviewLink.create({
              data: {
                organizationId:'internal', studioProfileId:'main', postId:'p-main', tokenHash:randomUUID(), createdById:'owner',
                allowApprove:true, expiresAt:new Date(Date.now()+86400000),
              },
            });
            await reject({});
            await tx.reviewLink.update({where:{id:reserved.id},data:{revokedAt:new Date()}});
          }
          assert.equal(await tx.post.count({where:{state:'QUEUE'}}),0);
          const sent = await attempt({});
          assert.equal(sent.state,'QUEUE');
          const row = await read(sent.id);
          assert.equal(row.state,'QUEUE');
          assert.equal(row.content,request.content);
          assert.equal(row.comments[0].kind, 'APPROVAL');
          assert.equal(row.comments[0].userId, 'owner');
          assert.equal(row.comments[0].reviewVersion, version(row));
          assert.equal(row.comments[0].reviewSequence, seq + 1);
          assert.equal(row.brandReviewPlan.stage, 'SCHEDULED');
          assert.equal(row.brandReviewPlan.sequence, seq + 1);
          assert.equal(row.brandReviewPlan.revision, request.policyRevision);
          assert.equal(row.brandReviewPlan.operatorId, 'owner');
          assert.equal(row.brandReviewPlan.binding, require(folder + 'posts/review-version.ts').binding(row));
          assert.equal(+row.brandReviewPlan.slot,+row.publishDate);
          await reject({});
          if (create) {
            // A pending reservation can move without creating a second post.
            const move = {
              postId: row.id, revision: row.updatedAt.toISOString(), request: randomUUID(),
              sequence: row.comments[0].reviewSequence, when: new Date(Date.now()+172800000).toISOString(),
            };
            const moved = await attempt(move);
            assert.equal(moved.id, row.id);
            const latest = await read(row.id);
            assert.equal(latest.publishDate.toISOString(), move.when);
            assert.equal(latest.brandReviewPlan.sequence, move.sequence + 1);
            assert.equal(latest.comments[0].reviewVersion, version(latest));
            assert.equal(latest.comments[1].reviewVersion, row.comments[0].reviewVersion);
          }
          assert.equal(await tx.post.count({where:{state:'QUEUE'}}),1);
          throw done;
        },{timeout:12000}), e => { if(e!==done) throw e;return true; });
      }
      console.log('Explicit editor approval: new and existing, tampering, client gate and duplicate refusal OK');
    } finally {
      process.env.MALI_APPROVAL_AUTOSCHEDULE = 'false';
      process.env.MALI_INSTAGRAM_DELIVERY = 'false';
      delete process.env.UPLOAD_DIRECTORY;
      await rm(tmp, { recursive: true });
    }
    assert.equal(
      await prisma.post.count({
        where: { state: 'DRAFT', publishClaim: null },
      }),
      5,
    );
    const changeRule = async (id, rule) => setPolicy(store, owner(id), {
      action: 'review-policy', profileId: id, rule, finalId: null,
      reviewerId: rule === 'MANUAL' ? null : 'reviewer',
      revision: (await readPolicy(store, owner(id))).revision,
    });
    await changeRule('main', 'MANUAL');
    assert.equal((await draft('main')).decision, 'PENDING');
    await approve('main', 'reviewer');
    assert.equal((await draft('main')).decision, 'APPROVAL');
    assert.equal(await prisma.brandReviewPlan.count({where:{postId:'p-main'}}), 0);
    await prisma.reviewLink.update({ where: { id: link.id }, data: { expiresAt: new Date(1000) } });
    await changeRule('one', 'MANAGER');
    assert.equal((await draft('one')).workflow.canApprove, false);
    assert.equal((await links.list(scope('one')))[0].links[0].status, 'expired');
    await links.manage(owner('one'), { action: 'revoke', postId:client.id, linkId:link.id });
    await approve('one', 'reviewer');
    assert.equal((await draft('one')).workflow.stage, 'HELD');
    console.log('Obsolete approval reset and expired client request revocation OK');

    const configure = async (id, options) =>
      setPolicy(store, owner(id), {
        action: 'review-policy', profileId: id, rule: 'MANAGER',
        revision: (await readPolicy(store, owner(id))).revision,
        reviewerId: 'reviewer', finalId: null,
        additionalReviewerIds: [], additionalFinalIds: [], clientFirst: false,
        ...options,
      });
    for (const bad of [
      { additionalReviewerIds: ['owner', 'owner'] },
      { additionalReviewerIds: ['reviewer'] },
      { additionalReviewerIds: ['outside'] },
      { rule: 'OWNER', finalId: 'owner', additionalReviewerIds: ['owner'] },
      { rule: 'OWNER', finalId: 'owner', clientFirst: true },
      { rule: 'MANUAL', reviewerId: null, additionalReviewerIds: ['owner'] },
      { additionalFinalIds: ['owner'] },
    ]) await assert.rejects(configure('main', bad), { status: 403 });
    await assert.rejects(configure('one', { additionalReviewerIds: ['member'] }), { status: 403 });
    await configure('main', { rule: 'OWNER', finalId: 'owner', additionalFinalIds: ['member'] });
    await approve('main', 'reviewer');
    assert((await draft('main', 'owner')).workflow.canApprove);
    assert((await draft('main', 'member')).workflow.canApprove);
    await approve('main', 'member');
    assert.equal((await draft('main', 'member')).workflow.stage, 'HELD');
    assert(!(await draft('main', 'reviewer')).workflow.canRelease);
    await configure('main', { additionalReviewerIds: ['owner'] });
    const both = await readPolicy(store, owner('main'));
    assert.deepEqual(both.additionalReviewerIds, ['owner']);
    await assert.rejects(changeRule('main', 'MANAGER'), { status: 409 });
    assert((await draft('main', 'owner')).workflow.canApprove);
    assert((await draft('main', 'reviewer')).workflow.canApprove);
    await approve('main', 'owner');
    assert.equal((await draft('main')).workflow.stage, 'HELD');
    assert((await draft('main', 'reviewer')).workflow.canRelease);
    assert(!(await draft('main', 'member')).workflow.canRelease);
    await assert.rejects(approve('main', 'reviewer'), { status: 409 });
    await approve('main', 'owner', { kind: 'CHANGE_REQUEST', comment: 'Update it' });
    await approve('main', 'reviewer');
    assert.equal((await draft('main', 'owner')).workflow.canRetime, true);
    console.log('Either assigned reviewer, stale single-select client and denied outsiders OK');

    await configure('one', { clientFirst: true });
    await assert.rejects(approve('one', 'owner'), { status: 403 });
    const feedback = await links.manage(owner('one'), { ...issue, approve: false });
    assert((await draft('one')).workflow.canApprove);
    await approve('one', 'reviewer');
    await assert.rejects(links.manage(owner('one'), issue), { status: 409 });
    await approve('one', 'reviewer', { kind: 'CHANGE_REQUEST', comment: 'Client input' });
    const invited = await links.manage(owner('one'), issue);
    const guestFirst = (who, sequence, extra = {}) => links.guest({
      id: who.id, code: who.code, action: 'respond', kind: 'APPROVAL',
      name: 'QA', email: 'qa@test.invalid', note: '', sequence, ...extra,
    });
    const waiting = await draft('one');
    assert(!waiting.workflow.canApprove);
    await assert.rejects(approve('one', 'reviewer'), { status: 409 });
    await assert.rejects(guestFirst(feedback, waiting.sequence));
    await assert.rejects(guestFirst(invited, waiting.sequence, { confirmSchedule: true }), { status: 409 });
    assert.equal((await guestFirst(invited, waiting.sequence)).event, undefined);
    const final = await draft('one');
    assert.equal(final.workflow.stage, 'WAITING_OWNER');
    assert.equal(final.decision, 'PENDING');
    assert(final.workflow.canApprove && !final.workflow.canRelease);
    assert(!(await draft('one', 'owner')).workflow.canApprove);
    await assert.rejects(approve('one', 'owner'), { status: 403 });
    await assert.rejects(guestFirst(invited, final.sequence), { status: 409 });
    await links.manage(owner('one'), { action: 'revoke', postId: client.id, linkId: invited.id });
    await assert.rejects(approve('one', 'reviewer'));
    const reissued = await links.manage(owner('one'), issue);
    await guestFirst(reissued, final.sequence);
    await approve('one', 'reviewer');
    assert.equal((await draft('one')).workflow.stage, 'HELD');
    assert((await draft('one')).workflow.canRelease);
    assert(!(await draft('one')).workflow.canRetime);
    assert(!(await draft('one', 'owner')).workflow.canRelease);
    assert.equal(await prisma.post.count({ where: { state: 'QUEUE' } }), 0);
    console.log('Optional client first, revoked consent, comments-only and required internal final OK');
    assert.equal(await prisma.flow.count({ where: { status: 'PAUSED' } }), 1);
    console.log(
      'Assigned approval, dual control, client gate, per-piece choice, stale and expired decisions OK',
    );
    console.log(
      'No queue entries, delivery claims, live channels or active flows',
    );
  } finally {
    mock.restoreAll();
    if (prisma) await prisma.$disconnect();
    sql.release();
    await pool.end();
  }
}
check().catch((err) => {
  console.error(
    err.message.slice(-600),
    err.stack
      .split('\n')
      .filter((l) => l.includes('verify-brand-split'))
      .slice(-3),
  );
  process.exitCode = 1;
});
