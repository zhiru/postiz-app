'use strict';

// The source is a point-in-time extract. Do not copy integrations, access
// tokens, send jobs, subscriptions or customer conversations into this file.
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { indexOfShares } = require('./shared-preview.cjs');

function guard(ok, code) {
  if (!ok) throw new Error(code);
}
const digest = (obj) =>
  createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const key = (x) => typeof x === 'string' && /^[\w-]{1,90}$/.test(x);
const canonical = (x) => JSON.parse(JSON.stringify(x));
const select = (str) =>
  Object.fromEntries(str.split(' ').map((k) => [k, true]));
const pick = (obj, fields) =>
  Object.fromEntries(Object.keys(fields).map((k) => [k, obj[k]]));
const postFields = select(
  'id organizationId profileId integrationId createdAt publishDate updatedAt state content releaseId externalId settings image',
);
const metrics = select(
  'remoteId capturedHour capturedAt source status period metrics retryAt failures',
);
const daily = select('date metric value createdAt updatedAt');
const comments = select(
  'providerCommentId parentCommentId content authorName authorId permalink publishedAt status suggestedReply reply repliedAt createdAt updatedAt',
);

function scope(spec, source) {
  const org = source ? spec.source : spec.target;
  guard(
    spec.version === 1 &&
      key(spec.source) &&
      key(spec.target) &&
      spec.source !== spec.target,
    'invalid-organizations',
  );
  guard(
    Number.isFinite(Date.parse(spec.since)) &&
      Number.isFinite(Date.parse(spec.until)) &&
      Date.parse(spec.since) < Date.parse(spec.until) &&
      Date.parse(spec.until) - Date.parse(spec.since) <= 31 * 86400000,
    'invalid-window',
  );
  guard(
    Number.isSafeInteger(spec.expectedPosts) &&
      spec.expectedPosts > 0 &&
      spec.expectedPosts <= 50000,
    'invalid-post-count',
  );
  const channels = spec.channels;
  guard(
    Array.isArray(channels) && channels.length && channels.length <= 500,
    'invalid-channels',
  );
  for (const { from, to, oldBrand, brand, provider } of channels) {
    guard(
      [from, to, oldBrand, brand, provider].every(key) &&
        !/^tiktok/i.test(provider),
      'channel-out-of-scope',
    );
  }
  for (const field of ['from', 'to']) {
    guard(
      new Set(channels.map((c) => c[field])).size === channels.length,
      'duplicate-channel',
    );
  }
  const mapping = new Map(channels.map((c) => [source ? c.from : c.to, c]));
  return {
    mapping,
    org,
    where: { organizationId: org, integrationId: { in: [...mapping.keys()] } },
  };
}

async function snapshot(db, spec, source) {
  const { mapping, org, where } = scope(spec, source);
  const rows = await db.integration.findMany({
    where: {
      id: where.integrationId,
      organizationId: org,
      deletedAt: null,
      organization: { deletedAt: null },
      clientProfile: { organizationId: org, deletedAt: null },
    },
    select: {
      id: true,
      profileId: true,
      providerIdentifier: true,
      internalId: true,
      profile: true,
      inBetweenSteps: true,
      createdAt: true,
    },
  });
  guard(rows.length === mapping.size, 'channel-not-found');
  for (const row of rows) {
    const c = mapping.get(row.id);
    guard(
      row.profileId === (source ? c.oldBrand : c.brand) &&
        row.providerIdentifier === c.provider,
      'wrong-channel',
    );
  }
  const window = { gte: new Date(spec.since), lte: new Date(spec.until) };
  const list = (model, fields, filter) =>
    db[model].findMany({
      where: { ...where, ...filter },
      select: { ...fields, integrationId: true },
      orderBy: { id: 'asc' },
      take: 50001,
    });
  const posts = await list('post', postFields, { deletedAt: null });
  // Match content without placing captions or other provider settings in the export.
  for (const post of posts) {
    post.content = digest(post.content);
    // Record only the count. CDN URLs can contain credentials that must
    // neither reach an export nor be followed during migration.
    const files = JSON.parse(post.image || '[]') || [];
    guard(Array.isArray(files), 'invalid-media');
    post.attachments = files.length;
    delete post.image;
    if (source) {
      const fields =
        post.state === 'DRAFT' &&
        mapping.get(post.integrationId).provider === 'instagram'
          ? parseSettings(post.settings).collaborators
          : null;
      post.settings = fields
        ? JSON.stringify({
            collaborators: fields.map(({ label }) => ({ label })),
          })
        : null;
    }
  }
  const points = await list(
    'maliPostMetricSnapshot',
    { ...metrics, postId: true, profileId: true },
    { capturedAt: window },
  );
  // Daily values are cumulative. Include older target versions to spot edits.
  const days = await list(
    'integrationAnalytics',
    daily,
    source ? { updatedAt: window } : {},
  );
  const notes = await list(
    'socialComments',
    { ...comments, postId: true },
    source ? { updatedAt: window } : {},
  );
  // Strip URL parameters before a snapshot can be persisted, including
  // on the target so the comparison is stable when a link is refreshed.
  for (const note of notes) {
    if (note.permalink) note.permalink = note.permalink.split(/[?#]/)[0];
  }
  for (const batch of [posts, points, days, notes])
    guard(batch.length <= 50000, 'split-window');
  const identities = rows
    .map((r) => ({
      id: r.id,
      pending: r.inBetweenSteps,
      subject: r.internalId
        ? digest([r.providerIdentifier, r.internalId])
        : null,
      binding: digest([
        'mali-channel-v1',
        org,
        r.profileId,
        r.id,
        r.providerIdentifier,
        r.internalId,
        r.createdAt,
      ]),
      profile: r.profile ? digest(r.profile) : null,
      createdAt: r.createdAt,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return canonical({ spec, identities, posts, points, days, notes });
}

function stamp(p, channel) {
  return digest([
    channel,
    p.createdAt,
    p.publishDate,
    p.content,
    p.state,
    p.externalId,
    p.releaseId,
  ]);
}
function parseSettings(raw) {
  const v = JSON.parse(raw || '{}');
  guard(v && typeof v === 'object' && !Array.isArray(v), 'invalid-settings');
  return v;
}
function pairPosts(original, local) {
  const { spec } = original;
  const { mapping } = scope(spec, true);
  for (const c of spec.channels) {
    const a = original.identities.find((x) => x.id === c.from);
    const b = local.identities.find((x) => x.id === c.to);
    guard(
      a &&
        b &&
        a.subject &&
        b.subject &&
        // A handle is not an identity. For a transformed identifier compare
        // both endpoints with the independently approved migration manifest.
        ((a.subject === b.subject && !c.binding) ||
          (c.binding?.source === a.binding &&
            c.binding?.target === b.binding &&
            /^[a-f0-9]{64}$/.test(a.binding) &&
            /^[a-f0-9]{64}$/.test(b.binding))) &&
        ((a.profile && a.profile === b.profile) ||
          (!a.profile &&
            a.pending &&
            a.createdAt === b.createdAt &&
            [
              original.posts,
              original.points,
              original.days,
              original.notes,
            ].every((rows) => rows.every((r) => r.integrationId !== c.from)))),
      'channel-identity-conflict',
    );
  }
  const byStamp = new Map();
  for (const p of local.posts) {
    const hash = stamp(p, p.integrationId);
    guard(!byStamp.has(hash), 'ambiguous-destination');
    byStamp.set(hash, p);
  }
  const links = [],
    drafts = [],
    gaps = [];
  for (const before of original.posts) {
    const c = mapping.get(before.integrationId);
    guard(
      c &&
        before.organizationId === spec.source &&
        (!before.profileId || before.profileId === c.oldBrand),
      'source-post-scope',
    );
    const after = byStamp.get(stamp(before, c.to));
    guard(
      after &&
        after.organizationId === spec.target &&
        after.profileId === c.brand,
      'post-missing-or-edited',
    );
    links.push({
      from: before.id,
      to: after.id,
      org: spec.target,
      brand: c.brand,
      channel: c.to,
    });
    if (before.attachments > after.attachments) {
      guard(before.state === 'PUBLISHED', 'unpublished-media-missing');
      gaps.push({
        from: before.id,
        to: after.id,
        missing: before.attachments - after.attachments,
      });
    }
    if (before.state !== 'DRAFT' || c.provider !== 'instagram') continue;
    const list = parseSettings(before.settings).collaborators;
    const now = parseSettings(after.settings);
    if (
      !Array.isArray(list) ||
      !list.length ||
      isDeepStrictEqual(list, now.collaborators)
    )
      continue;
    guard(
      !Object.hasOwn(now, 'collaborators') &&
        list.length <= 3 &&
        list.every(
          (v) =>
            v && typeof v.label === 'string' && /^@?[\w.]{1,30}$/.test(v.label),
        ),
      'draft-conflict',
    );
    guard(
      new Set(list.map((v) => v.label.replace(/^@/, '').toLowerCase())).size ===
        list.length,
      'duplicate-collaborator',
    );
    drafts.push({
      where: {
        id: after.id,
        organizationId: spec.target,
        profileId: c.brand,
        integrationId: c.to,
        updatedAt: after.updatedAt,
        deletedAt: null,
        state: 'DRAFT',
        releaseId: null,
        publishClaim: null,
        publishedAt: null,
        reviewLinks: { none: {} },
        comments: { none: {} },
        settings: after.settings,
      },
      data: {
        settings: JSON.stringify({
          ...now,
          collaborators: list.map(({ label }) => ({ label })),
        }),
      },
    });
  }
  indexOfShares(links);
  const has = new Set(local.posts.map((p) => p.id));
  guard(
    links.every((l) => l.to === l.from || !has.has(l.from)),
    'identifier-collision',
  );
  guard(
    links.length === spec.expectedPosts && links.length > 0,
    'post-count-changed',
  );
  return { links, drafts, gaps };
}

const metricId = (p) =>
  JSON.stringify([
    p.integrationId,
    p.remoteId,
    p.capturedHour,
    p.source,
    p.status,
  ]);
const dayId = (p) => JSON.stringify([p.integrationId, p.date, p.metric]);
const commentId = (p) => JSON.stringify([p.integrationId, p.providerCommentId]);

function newRows(before, current, rowId, normalize, fields) {
  const available = new Map(current.map((x) => [rowId(x), x]));
  guard(available.size === current.length, 'ambiguous-row');
  const result = [];
  for (const x of before) {
    const row = normalize(x);
    const id = rowId(row);
    const saved = available.get(id);
    if (saved) {
      guard(
        isDeepStrictEqual(pick(saved, fields), pick(row, fields)),
        'local-data-conflict',
      );
    } else {
      result.push(row);
      available.set(id, row);
    }
  }
  return result;
}

function plan(original, local) {
  guard(isDeepStrictEqual(original.spec, local.spec), 'different-manifests');
  const { links, drafts, gaps } = pairPosts(original, local);
  const { since, until } = original.spec;
  const inWindow = (value) =>
    typeof value === 'string' &&
    Date.parse(value) >= Date.parse(since) &&
    Date.parse(value) <= Date.parse(until);
  guard(
    original.points.every((x) => inWindow(x.capturedAt)) &&
      original.days.every((x) => inWindow(x.updatedAt)) &&
      original.notes.every((x) => inWindow(x.updatedAt)),
    'outside-snapshot',
  );
  guard(
    new Set(original.posts.map((p) => p.id)).size === original.posts.length &&
      original.posts.every(
        (p) =>
          Number.isInteger(p.attachments) &&
          p.attachments >= 0 &&
          ['DRAFT', 'ERROR', 'PUBLISHED'].includes(p.state),
      ),
    'invalid-post',
  );
  const { mapping, org } = scope(original.spec, true);
  const posts = new Map(links.map((p) => [p.from, p]));
  const sources = new Map(original.posts.map((p) => [p.id, p]));
  function target(x) {
    const channel = mapping.get(x.integrationId);
    const post = posts.get(x.postId);
    guard(
      channel &&
        post &&
        post.channel === channel.to &&
        post.brand === channel.brand,
      'post-and-channel-conflict',
    );
    return {
      organizationId: post.org,
      profileId: post.brand,
      integrationId: post.channel,
      postId: post.to,
    };
  }
  const points = newRows(
    original.points,
    local.points,
    metricId,
    (x) => {
      const mapped = target(x);
      const post = sources.get(x.postId);
      guard(
        post &&
          post.state === 'PUBLISHED' &&
          (post.externalId === x.remoteId || post.releaseId === x.remoteId),
        'metric-post-conflict',
      );
      guard(
        x.profileId === mapping.get(x.integrationId).oldBrand &&
          typeof x.remoteId === 'string' &&
          /^\d{5,30}$/.test(x.remoteId) &&
          x.metrics &&
          typeof x.metrics === 'object' &&
          !Array.isArray(x.metrics),
        'invalid-metric',
      );
      return {
        ...mapped,
        ...pick(x, metrics),
        scopeKey: JSON.stringify([mapped.organizationId, mapped.profileId]),
        status: x.status === 'available' ? 'OK' : x.status,
      };
    },
    { ...metrics, postId: true, profileId: true },
  );
  const days = newRows(
    original.days,
    local.days,
    dayId,
    (x) => {
      const c = mapping.get(x.integrationId);
      guard(c && Number.isFinite(x.value), 'invalid-aggregate');
      return {
        ...pick(x, daily),
        organizationId: original.spec.target,
        integrationId: c.to,
      };
    },
    { value: true },
  );
  const notes = newRows(
    original.notes,
    local.notes,
    commentId,
    (x) => {
      const { organizationId, integrationId, postId } = target(x);
      const note = pick(x, comments);
      if (note.permalink) note.permalink = note.permalink.split(/[?#]/)[0];
      return { ...note, organizationId, integrationId, postId };
    },
    { ...comments, postId: true },
  );
  const stats = {
    matched: links.length,
    extra: local.posts.length - links.length,
    missingAttachments: gaps.length,
    drafts: drafts.length,
    snapshots: points.length,
    available: points.filter((p) => p.status === 'OK').length,
    daily: days.length,
    comments: notes.length,
  };
  // Destination-only links have no source identity. Resolve them with the
  // same ACL as migrated aliases, but never accept them as an import target.
  const owned = new Set(links.map((p) => p.to));
  const destination = scope(original.spec, false).mapping;
  for (const p of local.posts) {
    if (owned.has(p.id)) continue;
    const c = destination.get(p.integrationId);
    guard(
      c && p.organizationId === original.spec.target && p.profileId === c.brand,
      'destination-post-scope',
    );
    links.push({
      from: p.id,
      to: p.id,
      org: p.organizationId,
      brand: c.brand,
      channel: c.to,
    });
  }
  indexOfShares(links);
  return {
    stats,
    links,
    gaps,
    drafts,
    points,
    days,
    notes,
    fingerprint: digest([org, original, local]),
  };
}

async function quiet(db, spec, source = false) {
  const organizationId = source ? spec.source : spec.target;
  const scope = { organizationId, deletedAt: null };
  const queued = await db.post.count({
    where: {
      ...scope,
      OR: [
        { state: 'QUEUE' },
        { intervalInDays: { gt: 0 } },
        ...(source ? [] : [{ publishClaim: { not: null } }]),
      ],
    },
  });
  const active = await db.flow.count({ where: { ...scope, status: 'ACTIVE' } });
  guard(!queued && !active, 'active-work');
}
function capture(client, spec) {
  return client.$transaction(
    async (db) => {
      await quiet(db, spec, true);
      return snapshot(db, spec, true);
    },
    { isolationLevel: 'RepeatableRead', timeout: 60000 },
  );
}

async function reconcile(client, data, expected) {
  return client.$transaction(
    async (db) => {
      await quiet(db, data.spec);
      const current = await snapshot(db, data.spec, false);
      const change = plan(data, current);
      const { stats, links, fingerprint, gaps } = change;
      if (expected !== undefined) {
        guard(expected === fingerprint, 'plan-changed');
        for (const draft of change.drafts) {
          const done = await db.post.updateMany(draft);
          guard(done.count === 1, 'draft-changed-or-in-review');
        }
        // Do not use skipDuplicates. An insertion racing the audit invalidates
        // the whole plan and must be reconciled before accepting it.
        for (const [model, rows] of [
          ['maliPostMetricSnapshot', change.points],
          ['integrationAnalytics', change.days],
          ['socialComments', change.notes],
        ]) {
          for (let i = 0; i < rows.length; i += 500) {
            const data = rows.slice(i, i + 500);
            const result = await db[model].createMany({ data });
            guard(result.count === data.length, 'partial-write');
          }
        }
        await quiet(db, data.spec);
        const next = plan(data, await snapshot(db, data.spec, false));
        guard(
          ['drafts', 'snapshots', 'daily', 'comments'].every(
            (k) => next.stats[k] === 0,
          ) &&
            stats.extra === next.stats.extra &&
            isDeepStrictEqual(links, next.links),
          'verification-failed',
        );
      }
      return { stats, fingerprint, links, gaps };
    },
    { isolationLevel: 'Serializable', timeout: 90000 },
  );
}

module.exports = { capture, plan, reconcile, quiet, digest, scope, guard };
