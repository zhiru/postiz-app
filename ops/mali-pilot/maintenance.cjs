'use strict';

// One bounded run. No timer, Temporal client, publishing socket, SMTP transport
// or token refresh. The legacy workers stay in charge during rehearsal.
const { request } = require('node:http');
const { bytes } = require('./studio-outlet.cjs');
const { digest, quiet, scope, guard } = require('./transition-data.cjs');
const { privateFiles, database } = require('./transfer.cjs');
const number = (id) => typeof id === 'string' && /^[1-9]\d{4,29}$/.test(id);
const hour = 3600000;
const eligible = (c) =>
  c.providerIdentifier === 'instagram' &&
  !c.disabled &&
  !c.inBetweenSteps &&
  !c.refreshNeeded &&
  !c.disconnectedAt &&
  !c.dataErasedAt;
const reads = [
  'recentMedia',
  'recentComments',
  'accountInsights',
  'mediaInsights',
];

async function read(action, data) {
  guard(reads.includes(action), 'unsupported-read');
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: '/run/maintenance/read.sock',
        path: '/' + action,
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(55000),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          return reject(Error('provider-unavailable'));
        }
        bytes(response, 2 * 1024 * 1024)
          .then((raw) => JSON.parse(raw.toString()))
          .then(resolve, reject);
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(data));
  });
}

async function inventory(db, spec, now) {
  const { mapping, org, where } = scope(spec, false);
  const channels = await db.integration.findMany({
    where: {
      id: { in: [...mapping.keys()] },
      organizationId: org,
      deletedAt: null,
      organization: { deletedAt: null },
      clientProfile: { organizationId: org, deletedAt: null },
    },
    select: {
      id: true,
      profileId: true,
      internalId: true,
      providerIdentifier: true,
      disabled: true,
      refreshNeeded: true,
      tokenExpiration: true,
      inBetweenSteps: true,
      disconnectedAt: true,
      dataErasedAt: true,
      updatedAt: true,
    },
    orderBy: { id: 'asc' },
  });
  guard(channels.length === mapping.size, 'missing-channel');
  for (const row of channels) {
    const binding = mapping.get(row.id);
    guard(
      binding.brand === row.profileId &&
        binding.provider === row.providerIdentifier,
      'wrong-channel',
    );
    if (eligible(row)) guard(number(row.internalId), 'invalid-account');
  }
  const window = { gte: new Date(now - 24 * hour), lt: new Date(now) };
  const count = (filter) =>
    db.post.count({ where: { ...where, deletedAt: null, ...filter } });
  const failures = await count({ state: 'ERROR', updatedAt: window });
  const published = await count({ state: 'PUBLISHED', publishedAt: window });
  const overdue = await count({
    state: 'QUEUE',
    publishDate: { lt: new Date(now) },
  });
  const claimed = await count({ publishClaim: { not: null } });
  const flags = {
    eligible: channels.filter(eligible).length,
    disabled: channels.filter((c) => c.disabled).length,
    otherProviders: channels.filter(
      (c) => !c.disabled && c.providerIdentifier !== 'instagram',
    ).length,
    reconnect: channels.filter(
      (c) =>
        !c.disabled &&
        (c.refreshNeeded ||
          c.inBetweenSteps ||
          c.disconnectedAt ||
          (c.tokenExpiration &&
            c.tokenExpiration.getTime() <= now + 24 * hour)),
    ).length,
    unknownExpiry: channels.filter((c) => !c.disabled && !c.tokenExpiration)
      .length,
  };
  // A single local summary replaces two historical digest formats for review.
  // It is not an email job. No recipient, HTML, mail queue or customer data.
  const summary = { published, failures, overdue };
  return {
    channels,
    flags,
    workflows: {
      commentsPollWorkflowV100: 'observe',
      scheduleExternalPostsSyncV1: 'observe',
      collectAnalyticsWorkflowV1_0_0: 'observe',
      missingPostWorkflow: { overdue, claimed, retried: 0 },
      refreshTokensCronWorkflow: { reconnect: flags.reconnect, refreshed: 0 },
      digestEmailWorkflow: 'superseded',
      digestEmailWorkflowV2: summary,
      sendEmailWorkflow: { sent: 0, enqueued: 0 },
    },
  };
}

const totals = (points, allowed) => {
  const metrics = {};
  for (const { label, value } of points) {
    guard(
      Object.hasOwn(allowed, label) &&
        Number.isSafeInteger(value) &&
        value >= 0,
      'invalid-insights',
    );
    const field = allowed[label];
    guard(!Object.hasOwn(metrics, field), 'duplicate-metric');
    metrics[field] = value;
  }
  guard(Object.keys(metrics).length, 'empty-insights');
  return metrics;
};

function canonicalUrl(input) {
  if (!input) return null;
  const url = new URL(input);
  guard(
    ['www.instagram.com', 'instagram.com'].includes(url.hostname) &&
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      /^\/(?:p|reel|tv)\/[\w-]+\/?$/.test(url.pathname),
    'invalid-permalink',
  );
  return url.origin + url.pathname;
}

async function collect(db, spec, now = Date.now(), call = read) {
  const { channels, flags } = await inventory(db, spec, now);
  guard(flags.eligible > 0, 'no-eligible-channels');
  const collected = [];
  const since = now - 7 * 24 * hour;
  for (const c of channels.filter(eligible)) {
    const binding = {
      organizationId: spec.target,
      profileId: c.profileId,
      integrationId: c.id,
      account: c.internalId,
    };
    const ask = (action, fields = {}) =>
      call(action, { ...binding, ...fields });
    async function pages(action, fields = {}) {
      let after;
      const cursors = new Set(),
        rows = [];
      for (let n = 0; n < 5; n++) {
        const page = await ask(action, { ...fields, ...(after && { after }) });
        guard(
          Array.isArray(page.items) && page.items.length <= 50,
          'invalid-page',
        );
        for (const item of page.items) {
          const date = Date.parse(item.timestamp);
          guard(
            number(item.id) && Number.isFinite(date) && date <= now + 300000,
            'invalid-item',
          );
          // Timestamps are not assumed to be sorted for the comment endpoint.
          if (date >= since) rows.push(item);
        }
        if (
          !page.next ||
          (action === 'recentMedia' &&
            page.items.length &&
            page.items.every((i) => Date.parse(i.timestamp) < since))
        )
          return rows;
        after = page.next;
        guard(
          typeof after === 'string' &&
            after.length <= 2048 &&
            !cursors.has(after),
          'cursor-loop',
        );
        cursors.add(after);
      }
      throw Error('split-provider-window');
    }
    const media = [];
    const feed = await pages('recentMedia');
    guard(feed.length <= 50, 'too-many-media');
    for (const m of feed) {
      const comments = await pages('recentComments', { mediaId: m.id });
      const values = await ask('mediaInsights', { mediaId: m.id });
      const metrics = totals(values, {
        reach: 'reach',
        views: 'views',
        likes: 'reactions',
        comments: 'comments',
        saved: 'saves',
        shares: 'shares',
      });
      const type =
        m.media_product_type === 'REELS'
          ? 'reel'
          : m.media_type === 'CAROUSEL_ALBUM'
            ? 'carousel'
            : 'post';
      media.push({
        id: m.id,
        caption: m.caption || '',
        type,
        link: canonicalUrl(m.permalink),
        publishedAt: new Date(m.timestamp).toISOString(),
        metrics,
        comments: comments.map((x) => ({
          id: x.id,
          parent: x.parent_id || null,
          text: x.text,
          name: x.username || null,
          publishedAt: new Date(x.timestamp).toISOString(),
        })),
      });
    }
    // Only completed dates. Do not infer an audience total from follower_count.
    const days = (await ask('accountInsights', { days: 7 })).filter(
      (x) =>
        /^\d{4}-\d{2}-\d{2}$/.test(x.date) &&
        x.date < new Date(now).toISOString().slice(0, 10),
    );
    collected.push({ binding, media, days });
  }
  return {
    at: now,
    scope: digest(spec),
    channels: digest(channels),
    collected,
  };
}

async function review(client, spec, evidence, approval, now = Date.now()) {
  return client.$transaction(
    async (db) => {
      const { channels, workflows, flags } = await inventory(db, spec, now);
      if (evidence == null && approval == null)
        return { mode: 'audit', workflows, flags };
      guard(
        evidence && Array.isArray(evidence.collected),
        'invalid-observation',
      );
      const { at, collected } = evidence;
      guard(
        evidence.scope === digest(spec) &&
          evidence.channels === digest(channels) &&
          Number.isSafeInteger(at) &&
          at <= now &&
          now - at < 2 * hour,
        'stale-collection',
      );
      const pending = new Map(channels.filter(eligible).map((c) => [c.id, c]));
      const groups = {
        post: [],
        socialComments: [],
        maliPostMetricSnapshot: [],
        integrationAnalytics: [],
      };
      const date = (timestamp) => {
        const t = Date.parse(timestamp);
        guard(
          Number.isFinite(t) && t >= at - 8 * 24 * hour && t <= at + 300000,
          'invalid-time',
        );
        return new Date(t);
      };
      const seen = new Set();
      const distinct = (...values) => {
        const key = JSON.stringify(values);
        guard(!seen.has(key), 'duplicate-entry');
        seen.add(key);
      };
      for (const { binding, media, days } of collected) {
        const { integrationId, profileId, organizationId, account } = binding;
        const c = pending.get(integrationId);
        guard(
          c &&
            organizationId === spec.target &&
            c.profileId === profileId &&
            c.internalId === account &&
            media.length <= 50,
          'binding-changed',
        );
        pending.delete(integrationId);
        const channel = { organizationId, integrationId };
        const brand = { ...channel, profileId };
        for (const m of media) {
          guard(
            number(m.id) &&
              ['reel', 'carousel', 'post'].includes(m.type) &&
              typeof m.caption === 'string' &&
              m.caption.length <= 10000 &&
              m.comments.length <= 250,
            'invalid-post',
          );
          distinct('post', integrationId, m.id);
          const matches = await db.post.findMany({
            where: {
              integrationId,
              OR: [{ externalId: m.id }, { releaseId: m.id }],
            },
            select: {
              id: true,
              profileId: true,
              organizationId: true,
              deletedAt: true,
              remoteDeletedAt: true,
              state: true,
              publishClaim: true,
            },
            take: 2,
          });
          const post = matches[0];
          const postId =
            post?.id || 'sync-' + digest([integrationId, m.id]).slice(0, 36);
          if (post) {
            guard(
              matches.length === 1 &&
                post.organizationId === organizationId &&
                post.profileId === profileId &&
                post.state === 'PUBLISHED' &&
                !post.publishClaim &&
                !post.deletedAt &&
                !post.remoteDeletedAt,
              'post-conflict',
            );
          } else {
            // Metadata only for something already on the platform. No upload, queue,
            // intervals, automation or delivery hook. Don't persist signed media URLs.
            const publishedAt = date(m.publishedAt);
            groups.post.push({
              ...brand,
              id: postId,
              state: 'PUBLISHED',
              group: postId,
              content: m.caption,
              publishDate: publishedAt,
              publishedAt,
              externalId: m.id,
              releaseId: m.id,
              releaseURL: canonicalUrl(m.link),
              importedFromPlatform: true,
              image: '[]',
              settings: JSON.stringify({ post_type: m.type }),
            });
          }
          const comments = await db.socialComments.findMany({
            where: {
              integrationId,
              providerCommentId: { in: m.comments.map((x) => x.id) },
            },
            select: {
              providerCommentId: true,
              organizationId: true,
              postId: true,
            },
          });
          for (const note of m.comments) {
            guard(
              number(note.id) &&
                (note.parent === null || number(note.parent)) &&
                typeof note.text === 'string' &&
                note.text.length <= 10000 &&
                (note.name === null ||
                  (typeof note.name === 'string' && note.name.length <= 128)),
              'invalid-comment',
            );
            distinct('comment', integrationId, note.id);
            const saved = comments.find((x) => x.providerCommentId === note.id);
            if (saved) {
              guard(
                saved.organizationId === organizationId &&
                  saved.postId === postId,
                'comment-conflict',
              );
              continue;
            }
            groups.socialComments.push({
              ...channel,
              postId,
              providerCommentId: note.id,
              parentCommentId: note.parent,
              content: note.text,
              authorName: note.name,
              publishedAt: date(note.publishedAt),
              status: 'RECEIVED',
            });
          }
          const metrics = totals(
            Object.entries(m.metrics).map(([label, value]) => ({
              label,
              value,
            })),
            {
              reach: 'reach',
              views: 'views',
              reactions: 'reactions',
              comments: 'comments',
              saves: 'saves',
              shares: 'shares',
            },
          );
          const key = {
            ...brand,
            remoteId: m.id,
            source: 'provider',
            status: 'OK',
            capturedHour: new Date(at - (at % hour)),
          };
          const existing = await db.maliPostMetricSnapshot.findFirst({
            where: key,
            select: { postId: true },
          });
          if (existing) guard(existing.postId === postId, 'metric-conflict');
          else
            groups.maliPostMetricSnapshot.push({
              ...key,
              postId,
              period: 'lifetime',
              metrics,
              capturedAt: new Date(at),
              scopeKey: JSON.stringify([organizationId, profileId]),
            });
        }
        for (const item of days) {
          guard(
            ['reach', 'follower_count'].includes(item.label) &&
              Number.isSafeInteger(item.value) &&
              item.value >= 0 &&
              /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
              item.date < new Date(at).toISOString().slice(0, 10),
            'invalid-day',
          );
          distinct('daily', integrationId, item.label, item.date);
          const key = {
            integrationId,
            date: date(item.date),
            metric: item.label,
          };
          const prior = await db.integrationAnalytics.findUnique({
            where: { integrationId_date_metric: key },
            select: { organizationId: true },
          });
          if (prior)
            guard(prior.organizationId === organizationId, 'day-conflict');
          else
            groups.integrationAnalytics.push({
              ...key,
              organizationId,
              value: item.value,
            });
        }
      }
      guard(!pending.size, 'incomplete-collection');
      const counts = Object.fromEntries(
        Object.entries(groups).map(([k, rows]) => [k, rows.length]),
      );
      const fingerprint = digest([evidence, groups]);
      if (approval) {
        guard(
          approval.fingerprint === fingerprint &&
            approval.owner === 'destination' &&
            approval.legacyCollectors === 0 &&
            Number.isSafeInteger(approval.checkedAt) &&
            now >= approval.checkedAt &&
            now - approval.checkedAt <= 300000,
          'handoff-required',
        );
        await quiet(db, spec);
        for (const [model, rows] of Object.entries(groups)) {
          for (let i = 0; i < rows.length; i += 250) {
            const data = rows.slice(i, i + 250);
            const made = await db[model].createMany({ data });
            guard(made.count === data.length, 'collection-failed');
          }
        }
        await quiet(db, spec);
      }
      return {
        mode: approval ? 'applied' : 'plan',
        counts,
        fingerprint,
        workflows,
        flags,
      };
    },
    { isolationLevel: 'Serializable', timeout: 90000 },
  );
}

async function run([mode, dir, ...more], db) {
  guard(
    !more.length && ['audit', 'collect', 'plan', 'apply'].includes(mode),
    'invalid-command',
  );
  const io = privateFiles(dir);
  const spec = io.read('scope.json');
  if (mode === 'audit') return review(db, spec);
  if (mode === 'collect') {
    const data = await collect(db, spec);
    io.write('observed.json', data);
    return { mode: 'collected', observed: data.collected.length };
  }
  const observation = io.read('observed.json');
  guard(
    observation && Array.isArray(observation.collected),
    'invalid-observation',
  );
  const approval = mode === 'apply' ? io.read('handoff.json') : null;
  if (mode === 'apply') {
    guard(
      approval &&
        approval.owner === 'destination' &&
        approval.legacyCollectors === 0 &&
        Number.isSafeInteger(approval.checkedAt) &&
        typeof approval.fingerprint === 'string' &&
        /^[a-f0-9]{64}$/.test(approval.fingerprint) &&
        process.env.MALI_MAINTENANCE_OWNER === 'destination' &&
        !process.env.RUN_CRON,
      'handoff-required',
    );
    io.write('attempt.json', { at: Date.now() });
  }
  return review(db, spec, observation, approval);
}

if (require.main === module) {
  process.umask(0o077);
  const args = process.argv.slice(2);
  const db = database(args[0] !== 'apply');
  run(args, db)
    .then((summary) => console.log(JSON.stringify(summary)))
    .catch((e) => {
      console.error(
        /^[a-z-]{4,45}$/.test(e.message) ? e.message : 'maintenance-refused',
      );
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
module.exports = { inventory, collect, review, run };
