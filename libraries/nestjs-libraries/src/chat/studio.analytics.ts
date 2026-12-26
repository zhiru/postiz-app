import { createTool } from '@mastra/core/tools';
import z from 'zod';
import { Prisma } from '../database/prisma/generated/client';
import { PrismaService } from '../database/prisma/prisma.service';
import { postFormat } from '../database/prisma/studio/studio-report.service';
import { getAuth } from './async.storage';

const read = {
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
    idempotentHint: true,
  },
};
const key = z.string().regex(/^[\w-]{1,100}$/);
const time = z
  .string()
  .max(35)
  .refine((s) => /^\d{4}-\d\d-\d\d/.test(s) && Number.isFinite(Date.parse(s)));
const filters = z.object({
  integrationId: key.optional(),
  profileId: key.optional(),
  platform: key.optional(),
  q: z.string().max(200).optional(),
  date: z.number().int().min(1).max(366).optional(),
  format: z.enum(['all', 'post', 'story', 'video', 'carousel']).optional(),
  sort: z
    .enum([
      'reactions',
      'comments',
      'views',
      'impressions',
      'reach',
      'engagement',
      'published',
    ])
    .optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.number().int().min(0).max(100000).optional(),
  limit: z.number().int().min(1).max(100).optional(),
  from: time.optional(),
  to: time.optional(),
});
const response = z.object({
  output: z.unknown().optional(),
  error: z.string().optional(),
});
const good = ['OK', 'SUCCESS', 'ok', 'success'];
const numeric = [
  'reactions',
  'comments',
  'shares',
  'saves',
  'views',
  'impressions',
  'reach',
  'replies',
];
const select = {
  id: true,
  content: true,
  publishDate: true,
  image: true,
  settings: true,
  integrationId: true,
  releaseURL: true,
  profileId: true,
  integration: {
    select: {
      name: true,
      customName: true,
      picture: true,
      providerIdentifier: true,
    },
  },
} satisfies Prisma.PostSelect;
const snapshot = {
  id: true,
  capturedAt: true,
  source: true,
  status: true,
  metrics: true,
  period: true,
  remoteId: true,
  integrationId: true,
  profileId: true,
} satisfies Prisma.MaliPostMetricSnapshotSelect;
type Item = Prisma.PostGetPayload<{ select: typeof select }>;
type Reading = Prisma.MaliPostMetricSnapshotGetPayload<{
  select: typeof snapshot;
}>;
const notes = {
  source: 'Histórico salvo no Mali Posts. Métricas ausentes permanecem nulas.',
};

export function projectedMetrics(value: Prisma.JsonValue | undefined) {
  const data = (value || {}) as Record<string, unknown>;
  const counts: Record<string, number | null> = {};
  for (const k of numeric) {
    const v =
      data[k] ??
      (k === 'reactions' ? data.likes : k === 'saves' ? data.saved : undefined);
    counts[k] =
      (typeof v === 'number' ||
        (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v))) &&
      Number.isFinite(Number(v)) &&
      Number(v) >= 0
        ? Number(v)
        : null;
  }
  const interactions = ['reactions', 'shares', 'saves', 'comments'].map(
    (k) => counts[k],
  );
  counts.engagement = interactions.every((v) => v === null)
    ? null
    : interactions.reduce<number>((a, n) => a + (n ?? 0), 0);
  return counts;
}

function reading(s?: Reading) {
  const metrics = projectedMetrics(s?.metrics);
  const known = Object.keys(metrics).filter((name) => metrics[name] != null);
  return {
    metrics,
    metricSources: Object.fromEntries(known.map((k) => [k, s?.source])),
    metricCollectedAt: Object.fromEntries(
      known.map((k) => [k, s?.capturedAt.toISOString()]),
    ),
  };
}
function display(p: Item, s?: Reading) {
  const record = reading(s);
  const { reach, engagement } = record.metrics;
  const rate =
    reach && engagement != null
      ? Math.round((10000 * engagement) / reach) / 100
      : null;
  const format = postFormat(p.settings, p.image);
  return {
    id: p.id,
    content: p.content,
    integrationId: p.integrationId,
    platform: p.integration.providerIdentifier,
    channelName: p.integration.customName || p.integration.name,
    channelPicture: p.integration.picture,
    format: format === 'reel' ? 'video' : format,
    publishDate: p.publishDate.toISOString(),
    releaseURL: p.releaseURL,
    thumbnail: null,
    reviewURL: new URL(
      '/piloto?marca=' + p.profileId + '&post=' + p.id,
      process.env.FRONTEND_URL,
    ).href,
    source: s?.source ?? null,
    remoteId: s?.remoteId ?? null,
    status: s ? 'available' : 'unavailable',
    updatedAt: s?.capturedAt.toISOString() ?? null,
    lastAttemptAt: null,
    manualRefreshAfter: null,
    nextRefreshAt: null,
    metricPeriod: s?.period ?? 'unknown',
    ...record,
    engagementRate: {
      denominator: rate === null ? null : 'reach',
      denominatorValue: reach,
      formula: rate === null ? null : '100 * engagement / reach',
      value: rate,
    },
  };
}

function summarize(rows: ReturnType<typeof display>[]) {
  const metrics: Record<string, number | null> = {};
  const coverage: Record<string, { known: number; total: number }> = {};
  for (const key of [...numeric, 'engagement']) {
    const values = rows
      .map((row) => row.metrics[key])
      .filter((v): v is number => v != null);
    coverage[key] = { known: values.length, total: rows.length };
    metrics[key] = values.length ? values.reduce((a, b) => a + b, 0) : null;
  }
  return {
    metrics,
    coverage,
    availablePosts: rows.filter((row) => row.status === 'available').length,
    posts: rows.length,
  };
}
function organization() {
  const auth = getAuth<{ id: string; studioUserId: string }>();
  if (!auth?.id || !auth.studioUserId) throw Error('Workspace required');
  return auth.id;
}

export function studioAnalytics(db: PrismaService) {
  const list = (id: 'analyticsSummaryTool' | 'analyticsPostsTool') =>
    createTool({
      id,
      mcp: read,
      description:
        id === 'analyticsSummaryTool'
          ? 'Some métricas históricas das publicações com cobertura por indicador, em UTC.'
          : 'Compare posts pelo histórico local sem chamadas às redes. Filtre por marca com profileId.',
      inputSchema: filters,
      outputSchema: response,
      execute: async (input) => {
        const organizationId = organization();
        const to = input.to
          ? new Date(
              input.to.length === 10 ? input.to + 'T23:59:59.999Z' : input.to,
            )
          : new Date();
        const from = input.from
          ? new Date(input.from)
          : new Date(to.getTime() - (input.date || 30) * 86400000);
        if (to < from || +to - +from > 367 * 86400000)
          return { error: 'Selecione até 366 dias.' };
        const rows = await db.post.findMany({
          where: {
            organizationId,
            profileId: input.profileId || { not: null },
            state: 'PUBLISHED',
            deletedAt: null,
            parentPostId: null,
            publishDate: { gte: from, lte: to },
            integrationId: input.integrationId,
            ...(input.q && {
              content: { contains: input.q, mode: 'insensitive' },
            }),
            profile: { organizationId, deletedAt: null },
            integration: {
              organizationId,
              deletedAt: null,
              profileId: input.profileId,
              providerIdentifier: input.platform,
              clientProfile: { organizationId, deletedAt: null },
            },
          },
          orderBy: [{ publishDate: 'desc' }, { id: 'desc' }],
          select: {
            ...select,
            maliMetricSnapshots: {
              select: snapshot,
              where: { organizationId, status: { in: good } },
              orderBy: [{ capturedAt: 'desc' }, { id: 'asc' }],
              take: 1,
            },
          },
        });
        const items = rows
          .map((p) =>
            display(
              p,
              p.maliMetricSnapshots.find(
                (v) =>
                  v.integrationId === p.integrationId &&
                  v.profileId === p.profileId,
              ),
            ),
          )
          .filter(
            (p) =>
              !input.format ||
              input.format === 'all' ||
              input.format === p.format,
          );
        const channels = new Map<
          string,
          { id: string; name: string; posts: number }
        >();
        const weekdays = [0, 0, 0, 0, 0, 0, 0];
        for (const p of items) {
          const channel = channels.get(p.integrationId) ?? {
            id: p.integrationId,
            name: p.channelName,
            posts: 0,
          };
          channel.posts++;
          channels.set(channel.id, channel);
          weekdays[new Date(p.publishDate).getUTCDay()]++;
        }
        const sorted = (metric: string, dir = 'desc') =>
          [...items].sort((a, b) => {
            if (metric === 'published')
              return (
                a.publishDate.localeCompare(b.publishDate) *
                (dir === 'asc' ? 1 : -1)
              );
            const x = a.metrics[metric],
              y = b.metrics[metric];
            return x == null
              ? Number(y != null)
              : y == null
                ? -1
                : (x - y) * (dir === 'asc' ? 1 : -1);
          });
        const page = input.page || 0,
          limit = input.limit || 25;
        return {
          output: {
            notes,
            page,
            limit,
            unit: 'count',
            total: items.length,
            weekdays,
            period: {
              field: 'publishDate',
              from: from.toISOString(),
              to: to.toISOString(),
            },
            channels: Array.from(channels.values()),
            summary: summarize(items),
            ...(id === 'analyticsPostsTool' && {
              posts: sorted(input.sort || 'published', input.dir).slice(
                page * limit,
                (page + 1) * limit,
              ),
              topComments: sorted('comments')
                .filter((p) => p.metrics.comments != null)
                .slice(0, 5),
              topReactions: sorted('reactions')
                .filter((p) => p.metrics.reactions != null)
                .slice(0, 5),
            }),
          },
        };
      },
    });
  return {
    analyticsPostsTool: list('analyticsPostsTool'),
    analyticsSummaryTool: list('analyticsSummaryTool'),
    analyticsPostTool: createTool({
      id: 'analyticsPostTool',
      mcp: read,
      description: 'Consulte o histórico de medições da publicação.',
      inputSchema: z.object({ id: key, cursor: key.optional() }),
      outputSchema: response,
      execute: async ({ id, cursor }) => {
        const organizationId = organization();
        const row = await db.post.findFirst({
          where: {
            organizationId,
            id,
            deletedAt: null,
            state: 'PUBLISHED',
            profile: { organizationId, deletedAt: null },
            integration: {
              organizationId,
              deletedAt: null,
              clientProfile: { organizationId, deletedAt: null },
            },
          },
          select,
        });
        if (!row) return { error: 'Publicação indisponível.' };
        const where = {
          postId: id,
          organizationId,
          integrationId: row.integrationId,
          profileId: row.profileId,
        };
        const orderBy = [
          { capturedAt: 'desc' as const },
          { id: 'asc' as const },
        ];
        if (
          cursor &&
          !(await db.maliPostMetricSnapshot.count({
            where: { ...where, id: cursor },
          }))
        )
          return { error: 'Página indisponível.' };
        const [latest, values] = await Promise.all([
          db.maliPostMetricSnapshot.findFirst({
            where: { ...where, status: { in: good } },
            orderBy,
            select: snapshot,
          }),
          db.maliPostMetricSnapshot.findMany({
            where,
            select: snapshot,
            orderBy,
            take: 51,
            ...(cursor && { cursor: { id: cursor }, skip: 1 }),
          }),
        ]);
        return {
          output: {
            post: display(row, latest ?? undefined),
            notes,
            history: values
              .slice(0, 50)
              .map((s) => ({
                capturedAt: s.capturedAt.toISOString(),
                status: s.status,
                source: s.source,
                period: s.period,
                ...reading(s),
              })),
            historyNextCursor: values.length === 51 ? values[49].id : null,
          },
        };
      },
    }),
  };
}
