import { Injectable, BadRequestException } from '@nestjs/common';
import { ReportInput } from '../../../dtos/studio/studio.dto';
import {
  BrandScope,
  StudioRepository,
  posts,
  safePost,
  brand,
} from './studio.repository';
import { normalize } from './studio-brand.service';

export function rowsToCsv(rows: (string | number)[][]) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const s = String(cell);
            const escaped =
              typeof cell === 'string' && /^(?:[\r\t\n]|\s*[=+\-@])/.test(s)
                ? "'" + s
                : s;
            return '"' + escaped.replace(/"/g, '""') + '"';
          })
          .join(';'),
      )
      .join('\r\n')
  );
}
export function postFormat(settings: string | null, image: string | null) {
  try {
    const type = JSON.parse(settings || '{}')?.post_type;
    if (type === 'story' || type === 'stories') return 'story';
    if (type === 'reel' || type === 'reels') return 'reel';
    if (JSON.parse(image || '[]')?.length > 1) return 'carousel';
  } catch {}
  return 'post';
}
export function countMetrics(row: unknown) {
  const values = (row && typeof row === 'object' ? row : {}) as Record<
    string,
    unknown
  >;
  const val = (name: string) => {
    const n = Number(values[name]);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const likes = values.likes == null ? val('reactions') : val('likes'),
    comments = val('comments'),
    saves = val('saves') || val('saved'),
    shares = val('shares');
  return {
    likes,
    comments,
    saves,
    shares,
    reach: val('reach'),
    views: val('views') || val('impressions'),
    engagement: likes + comments + saves + shares,
  };
}
const dateFmt = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function dayInBrazil(d: Date) {
  return dateFmt.format(d);
}
@Injectable()
export class StudioReportService {
  constructor(private readonly repo: StudioRepository) {}
  async list(s: BrandScope, filters: ReportInput) {
    if (filters.channel) await this.repo.channel(s, filters.channel);
    const found = await this.repo.read.post.findMany({
      where: {
        ...posts(s),
        state: 'PUBLISHED',
        ...(filters.channel ? { integrationId: filters.channel } : {}),
        publishDate: {
          gte: new Date(filters.from + 'T00:00:00-03:00'),
          lte: new Date(filters.to + 'T23:59:59.999-03:00'),
        },
      },
      orderBy: [{ publishDate: 'desc' }, { id: 'desc' }],
      select: {
        ...safePost,
        maliMetricSnapshots: {
          where: {
            ...brand(s),
            status: { in: ['OK', 'SUCCESS', 'ok', 'success'] },
          },
          orderBy: { capturedAt: 'desc' },
          take: 1,
          select: { metrics: true, capturedAt: true, source: true },
        },
      },
    });
    const rows = found
      .map((p) => {
        const item = p.maliMetricSnapshots[0];
        const counts = countMetrics(item?.metrics);
        return {
          id: p.id,
          date: p.publishDate,
          day: dayInBrazil(p.publishDate),
          format: postFormat(p.settings, p.image),
          caption: p.content,
          channel: p.integration.customName || p.integration.name,
          network: p.integration.providerIdentifier,
          measured: !!item,
          source: item?.source,
          removed: !!p.remoteDeletedAt,
          ...counts,
          rate: counts.reach
            ? Math.round((counts.engagement * 10000) / counts.reach) / 100
            : 0,
        };
      })
      .filter(
        (p) =>
          (!filters.format || p.format === filters.format) &&
          (!filters.q || normalize(p.caption).includes(normalize(filters.q))),
      );
    const totals = {
      posts: rows.length,
      measured: 0,
      views: 0,
      reach: 0,
      engagement: 0,
      stories: 0,
    };
    const daily: Record<
      string,
      { count: number; views: number; engagement: number }
    > = {};
    for (const r of rows) {
      totals.measured += Number(r.measured);
      totals.views += r.views;
      totals.reach += r.reach;
      totals.engagement += r.engagement;
      totals.stories += Number(r.format === 'story');
      const a = (daily[r.day] ??= { count: 0, views: 0, engagement: 0 });
      a.count++;
      a.views += r.views;
      a.engagement += r.engagement;
    }
    return { rows, totals, daily };
  }
  async csv(s: BrandScope, f: ReportInput) {
    const { rows } = await this.list(s, f);
    return rowsToCsv([
      [
        'Dia (Brasília)',
        'Canal',
        'Rede',
        'Formato',
        'Legenda',
        'Visualizações',
        'Alcance',
        'Curtidas',
        'Comentários',
        'Salvamentos',
        'Compartilhamentos',
        'Interações',
        'Taxa (%)',
        'Origem',
        'Removido da rede de teste',
      ],
      ...rows.map((r) => [
        r.day,
        r.channel,
        r.network,
        r.format,
        r.caption,
        ...(r.measured
          ? [
              r.views,
              r.reach,
              r.likes,
              r.comments,
              r.saves,
              r.shares,
              r.engagement,
              String(r.rate).replace('.', ','),
            ]
          : ['', '', '', '', '', '', '', '']),
        r.source ?? 'Sem dados',
        r.removed ? 'Sim' : 'Não',
      ]),
    ]);
  }
  async backfill(s: BrandScope, channel: string) {
    const account = await this.repo.channel(s, channel);
    if (account.disabled)
      throw new BadRequestException(
        'Reconecte a conta antes de atualizar os indicadores.',
      );
    const found = await this.repo.read.post.findMany({
      where: {
        ...posts(s),
        state: 'PUBLISHED',
        integrationId: channel,
        remoteDeletedAt: null,
        externalId: { startsWith: 'demo-ig-' },
        importedFromPlatform: true,
      },
      select: {
        id: true,
        externalId: true,
        publishDate: true,
        settings: true,
        image: true,
      },
    });
    if (!found.length) return { count: 0, covered: 0 };
    return this.repo.atomic(async (tx) => {
      const updates = found.map((p, i) => {
        const num = Number(p.externalId?.split('-').pop()) || i + 1,
          story = postFormat(p.settings, p.image) === 'story';
        const capturedHour = new Date(p.publishDate.getTime() + 86400000);
        capturedHour.setUTCMinutes(0, 0, 0);
        return {
          ...brand(s),
          integrationId: channel,
          postId: p.id,
          scopeKey: s.profileId,
          remoteId: p.externalId!,
          capturedHour,
          source: 'Simulação local',
          status: 'OK',
          period: 'lifetime',
          metrics: {
            views: 196 * num,
            reach: 153 * num,
            likes: 14 * num,
            comments: story ? 0 : 2,
            saves: story ? 0 : 4 * num,
            shares: 2 * num,
          },
        };
      });
      const outcome = await tx.maliPostMetricSnapshot.createMany({
        data: updates,
        skipDuplicates: true,
      });
      await tx.post.updateMany({
        where: {
          ...posts(s),
          id: { in: found.map((p) => p.id) },
          platformHistoryCovered: false,
        },
        data: { platformHistoryCovered: true },
      });
      return { count: outcome.count, covered: found.length };
    });
  }
}
