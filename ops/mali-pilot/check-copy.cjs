'use strict';

// Verify counts and relationships without printing identifiers or credentials.
// This reads a copy. It does not change an OAuth grant, invoke a tool,
// retry a workflow or submit a request to either origin.
const { database, privateFiles } = require('./transfer.cjs');
const { scope, guard, digest } = require('./transition-data.cjs');
const { importedGrantId } = require(
  process.cwd() +
    '/apps/backend/dist/libraries/nestjs-libraries/src/chat/studio.grant',
);

async function verifyAccess(db, org) {
  const membership = await db.userOrganization.findMany({
    where: {
      organizationId: org,
      disabled: false,
      role: { in: ['ADMIN', 'SUPERADMIN'] },
      user: { activated: true },
    },
    select: { userId: true, role: true },
    orderBy: { userId: 'asc' },
  });
  const brands = await db.profile.findMany({
    where: { organizationId: org, deletedAt: null },
    select: {
      id: true,
      members: {
        where: { role: { in: ['OWNER', 'MANAGER'] } },
        select: { userId: true, role: true },
        orderBy: { userId: 'asc' },
      },
    },
    orderBy: { id: 'asc' },
  });
  const grants = await db.oAuthAuthorization.findMany({
    where: { organizationId: org },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      accessToken: true,
      revokedAt: true,
      oauthAppId: true,
      userId: true,
      oauthApp: { select: { dynamic: true, deletedAt: true } },
    },
  });
  const eligible = new Set(
    membership
      .filter(
        (m) =>
          brands.length &&
          brands.every((b) =>
            b.members.some((owner) => owner.userId === m.userId),
          ),
      )
      .map((m) => m.userId),
  );
  const owners = new Set();
  const stats = {
    imported: 0,
    native: 0,
    other: 0,
    ineligible: 0,
    revoked: 0,
    withoutToken: 0,
  };
  for (const item of grants) {
    if (item.revokedAt) {
      stats.revoked++;
      continue;
    }
    if (!item.accessToken) {
      stats.withoutToken++;
      continue;
    }
    if (!item.oauthApp.dynamic) {
      stats.other++;
      continue;
    }
    owners.add(item.userId);
    if (item.id === importedGrantId(item.accessToken)) stats.imported++;
    else stats.native++;
    if (item.oauthApp.deletedAt || !eligible.has(item.userId))
      stats.ineligible++;
  }
  return {
    eligibleAdministrators: eligible.size,
    dynamicHolders: owners.size,
    comparison: digest([membership, brands, grants]),
    brands: brands.length,
    ...stats,
  };
}

// Hash the actual row values in PostgreSQL, in a stable order. A changed
// metric or body must invalidate the proof without exporting sensitive rows.
// Only fixed table names and bound scope parameters are used.
async function contentStamp(db, org, channels) {
  const [row] = await db.$queryRaw`
    WITH items AS (
      SELECT 'point' AS kind, p.id, sha256(convert_to(to_jsonb(p)::text, 'UTF8')) AS hash
        FROM "PostMetricSnapshot" p
        WHERE p."organizationId"=${org} AND p."integrationId"=ANY(${channels}::text[])
      UNION ALL
      SELECT 'day', d.id, sha256(convert_to(to_jsonb(d)::text, 'UTF8'))
        FROM "IntegrationAnalytics" d
        WHERE d."organizationId"=${org} AND d."integrationId"=ANY(${channels}::text[])
      UNION ALL
      SELECT 'note', n.id, sha256(convert_to(to_jsonb(n)::text, 'UTF8'))
        FROM "SocialComments" n
        WHERE n."organizationId"=${org} AND n."integrationId"=ANY(${channels}::text[])
      UNION ALL
      SELECT 'post', q.id, sha256(convert_to(to_jsonb(q)::text, 'UTF8'))
        FROM "Post" q
        WHERE q."organizationId"=${org} AND q."integrationId"=ANY(${channels}::text[])
    )
    SELECT encode(sha256(COALESCE(string_agg(hash,''::bytea ORDER BY kind COLLATE "C",id COLLATE "C"),''::bytea)), 'hex') AS value
      FROM items`;
  guard(/^[a-f0-9]{64}$/.test(row.value), 'invalid-copy');
  return row.value;
}

async function verifyCopy(client, spec) {
  return client.$transaction(
    async (db) => {
      const { org, where, mapping } = scope(spec, false);
      const grants = await verifyAccess(db, org);
      const channels = await db.integration.findMany({
        where: {
          organizationId: org,
          id: { in: [...mapping.keys()] },
          deletedAt: null,
          organization: { deletedAt: null },
          clientProfile: { organizationId: org, deletedAt: null },
        },
        select: {
          id: true,
          providerIdentifier: true,
          profileId: true,
          internalId: true,
        },
        orderBy: { id: 'asc' },
      });
      guard(
        channels.length === mapping.size &&
          channels.every(
            (c) =>
              mapping.get(c.id).brand === c.profileId &&
              mapping.get(c.id).provider === c.providerIdentifier,
          ),
        'wrong-channel',
      );
      const posts = await db.post.findMany({
        where: { ...where, deletedAt: null },
        select: {
          id: true,
          profileId: true,
          integrationId: true,
          state: true,
          updatedAt: true,
          releaseId: true,
          externalId: true,
          publishClaim: true,
          intervalInDays: true,
        },
        orderBy: { id: 'asc' },
        take: 50001,
      });
      guard(
        posts.length >= spec.expectedPosts &&
          posts.length <= 50000 &&
          posts.every(
            (p) => mapping.get(p.integrationId).brand === p.profileId,
          ),
        'post-scope',
      );
      const queue = posts.filter(
        (p) => p.publishClaim || p.state === 'QUEUE' || p.intervalInDays > 0,
      ).length;
      const flows = await db.flow.findMany({
        where: { organizationId: org, deletedAt: null },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          status: true,
          profileId: true,
          integrationId: true,
        },
      });
      const waiting = await db.flowExecution.count({
        where: {
          flowId: { in: flows.map((f) => f.id) },
          status: 'WAITING_POSTBACK',
        },
      });
      const reviews = await db.reviewLink.count({
        where: {
          organizationId: org,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      });
      const byId = new Map(posts.map((p) => [p.id, p]));
      const linked = await db.socialComments.findMany({
        where: { ...where, postId: { in: [...byId.keys()] } },
        select: {
          postId: true,
          integrationId: true,
          providerCommentId: true,
          status: true,
        },
        orderBy: { id: 'asc' },
      });
      guard(
        linked.every(
          (c) => byId.get(c.postId)?.integrationId === c.integrationId,
        ),
        'comment-scope',
      );
      const samples = await db.maliPostMetricSnapshot.count({ where });
      const daily = await db.integrationAnalytics.count({ where });
      const counts = {
        grants,
        channels: channels.length,
        posts: posts.length,
        linkedComments: linked.length,
        samples,
        daily,
        queue,
        activeFlows: flows.filter((f) => f.status === 'ACTIVE').length,
        waiting,
        reviews,
      };
      const contents = await contentStamp(db, org, [...mapping.keys()]);
      return {
        counts,
        comparison: digest([counts, channels, flows, posts, linked, contents]),
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: 60000 },
  );
}

if (require.main === module) {
  const db = database(true);
  verifyCopy(db, privateFiles(process.argv[2]).read('scope.json'))
    .then((report) => console.log(JSON.stringify(report)))
    .catch(() => {
      console.error('copy-check-failed');
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
module.exports = { verifyCopy, verifyAccess };
