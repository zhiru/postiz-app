import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  BrandScope,
  brand,
  channels,
  posts,
  StudioRepository,
} from './studio.repository';
import { CreateRepostRuleDto } from '../../../dtos/repost/repost.rule.dto';
import { RuleInput } from '../../../dtos/studio/studio.dto';
import { postFormat } from './studio-report.service';
import { RepostRepository } from '../repost/repost.repository';
import {
  formatsForProvider,
  isDestinationCompatible,
  sourceTypesForProvider,
} from '../repost/repost.matrix';

type Candidate = { video: boolean; duration: number; caption: string };
type Filters = {
  filterIncludeVideos: boolean;
  filterIncludeImages: boolean;
  filterMaxDurationSeconds?: number | null;
  filterHashtag?: string | null;
};
export function shouldCopy(rule: Filters, post: Candidate) {
  if (post.video ? !rule.filterIncludeVideos : !rule.filterIncludeImages)
    return false;
  if (
    post.video &&
    rule.filterMaxDurationSeconds &&
    post.duration > rule.filterMaxDurationSeconds
  )
    return false;
  const key = rule.filterHashtag?.trim().replace(/^#/, '').toLowerCase();
  return (
    !key ||
    !!post.caption
      .toLowerCase()
      .match(/#[\p{L}\d_]+/gu)
      ?.includes('#' + key)
  );
}
export function templateCaption(
  template: string | null | undefined,
  caption: string,
) {
  return (
    template?.trim() ? template.replaceAll('{caption}', () => caption) : caption
  ).slice(0, 2200);
}
@Injectable()
export class StudioRepostService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private logger = new Logger(StudioRepostService.name);
  constructor(
    private repo: RepostRepository,
    private store: StudioRepository,
  ) {}
  onModuleInit() {
    if (
      process.env.MALI_PILOT !== 'true' ||
      process.env.MALI_AUTOMATION_SIMULATION !== 'true'
    )
      return;
    this.timer = setInterval(
      () =>
        void this.check().catch(() =>
          this.logger.warn('Verificação local de regras indisponível.'),
        ),
      60000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  async check() {
    if (this.busy) return;
    this.busy = true;
    try {
      const due = await this.store.read.repostRule.findMany({
        where: { enabled: true, deletedAt: null, profile: { deletedAt: null } },
        select: {
          id: true,
          organizationId: true,
          profileId: true,
          intervalMinutes: true,
          lastRunAt: true,
        },
      });
      for (const r of due) {
        if (
          !r.lastRunAt ||
          Date.now() - r.lastRunAt.getTime() >= r.intervalMinutes * 60000
        ) {
          try {
            await this.run(brand(r), r.id, true);
          } catch {
            this.logger.warn('Não foi possível concluir um Repost local.');
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }
  async list(s: BrandScope) {
    const [list, items] = await Promise.all([
      this.repo.getRules(s.organizationId, s.profileId),
      this.store.listChannels(s),
    ]);
    const included = new Set(items.map((c) => c.id));
    return {
      rules: list.filter(
        (r) =>
          included.has(r.sourceIntegrationId) &&
          r.destinations.every((d) => included.has(d.integrationId)),
      ),
      channels: items.map((c) => ({
        ...c,
        types: sourceTypesForProvider(c.providerIdentifier),
        formats: formatsForProvider(c.providerIdentifier),
      })),
    };
  }
  async logs(s: BrandScope, id: string) {
    await this.require(s, id);
    const rows = await this.repo.getLogs(id, 1, 100);
    return rows.map(
      ({
        id,
        sourceItemId,
        mediaType,
        status,
        skippedReason,
        errorMessage,
        publishedPosts,
        discoveredAt,
      }) => ({
        id,
        sourceItemId,
        mediaType,
        status,
        skippedReason,
        errorMessage,
        discoveredAt,
        count: Array.isArray(publishedPosts) ? publishedPosts.length : 0,
      }),
    );
  }
  private async require(s: BrandScope, id: string) {
    const rule = await this.repo.getRuleById(id, s.organizationId, s.profileId);
    if (!rule) throw new NotFoundException('Regra indisponível.');
    return rule;
  }
  async save(s: BrandScope, b: CreateRepostRuleDto, id?: string) {
    const { organizationId: org, profileId: profile } = s;
    const invalid = () =>
      new BadRequestException(
        'Confira a origem, os destinos e os formatos da regra.',
      );
    if (
      !b.name.trim() ||
      b.destinations.length > 12 ||
      new Set(b.destinations.map((d) => d.integrationId)).size !==
        b.destinations.length
    )
      throw invalid();
    if (b.filterIncludeImages === false && b.filterIncludeVideos === false)
      throw invalid();
    if (b.filterHashtag && !/^#?[\p{L}\d_]+$/u.test(b.filterHashtag))
      throw new BadRequestException('Informe uma hashtag por regra.');
    const items = await this.store.listChannels(s);
    const src = items.find((c) => c.id === b.sourceIntegrationId);
    if (
      !src ||
      src.disabled ||
      !sourceTypesForProvider(src.providerIdentifier).includes(b.sourceType)
    )
      throw invalid();
    for (const d of b.destinations) {
      const target = items.find((c) => c.id === d.integrationId);
      if (
        !target ||
        target.disabled ||
        target.id === src.id ||
        !isDestinationCompatible(
          b.sourceType,
          target.providerIdentifier,
          d.format,
        )
      )
        throw invalid();
    }
    if (id) {
      const prior = await this.require(s, id);
      if (
        prior.sourceIntegrationId !== src.id ||
        prior.sourceType !== b.sourceType
      )
        throw new BadRequestException(
          'Crie outra regra para mudar a origem e manter o histórico.',
        );
      await this.repo.updateRule(org, id, b, profile);
    } else {
      const rule = await this.repo.createRule(org, profile, {
        ...b,
        enabled: b.enabled === true,
      });
      id = rule.id;
    }
    return { id };
  }
  async action(s: BrandScope, b: RuleInput) {
    const prior = await this.require(s, b.id);
    switch (b.action) {
      case 'run':
        return this.run(s, b.id, false);
      case 'toggle':
        await this.repo.toggleRule(
          s.organizationId,
          b.id,
          !prior.enabled,
          s.profileId,
        );
        return { enabled: !prior.enabled };
      case 'reset':
        await this.store.read.repostRule.updateMany({
          where: { ...brand(s), id: b.id, deletedAt: null },
          data: { lastSourceItemId: null, lastRunAt: null },
        });
        return { reset: true };
      case 'remove':
        await this.repo.softDeleteRule(s.organizationId, b.id, s.profileId);
        return { removed: true };
    }
  }
  private async run(s: BrandScope, id: string, automatic: boolean) {
    return this.store.atomic(async (tx) => {
      const r = await tx.repostRule.findFirst({
        where: {
          ...brand(s),
          id,
          deletedAt: null,
          profile: { deletedAt: null },
        },
        include: { destinations: true },
      });
      if (!r) throw new NotFoundException();
      if (
        automatic &&
        (!r.enabled ||
          (r.lastRunAt &&
            Date.now() - r.lastRunAt.getTime() < r.intervalMinutes * 60000))
      )
        return { copied: 0 };
      const ids = [
        r.sourceIntegrationId,
        ...r.destinations.map((d) => d.integrationId),
      ];
      const active = await tx.integration.findMany({
        where: {
          ...channels(s),
          id: { in: ids },
          disabled: false,
          refreshNeeded: false,
        },
        select: { id: true, providerIdentifier: true },
      });
      const now = new Date();
      if (active.length !== ids.length || !r.destinations.length) {
        await tx.repostRule.update({
          where: { id },
          data: { enabled: false, lastRunAt: now },
        });
        await tx.statusEvent.create({
          data: {
            ...brand(s),
            entityId: r.id,
            type: 'AUTOMATION_FAILED',
            severity: 'WARNING',
            message:
              'Repost pausado. Confira os canais da regra ' + r.name + '.',
          },
        });
        await tx.repostLog.create({
          data: {
            ruleId: id,
            sourceItemId: 'offline-' + randomUUID(),
            mediaType: 'regra',
            mediaUrlOriginal: '',
            status: 'FAILED',
            errorMessage: 'Canal indisponível. Regra pausada.',
            processedAt: now,
          },
        });
        return { unavailable: true, copied: 0 };
      }
      const input = await tx.post.findMany({
        where: {
          ...posts(s),
          integrationId: r.sourceIntegrationId,
          state: 'PUBLISHED',
          remoteDeletedAt: null,
          importedFromPlatform: true,
          externalId: { startsWith: 'demo-ig-' },
        },
        orderBy: { publishDate: 'asc' },
        select: {
          id: true,
          content: true,
          image: true,
          settings: true,
          externalId: true,
        },
      });
      const logs = await tx.repostLog.findMany({
        where: { ruleId: id },
        select: { sourceItemId: true, status: true },
      });
      const seen = new Set(
        logs
          .filter((row) => row.status !== 'SKIPPED' || !!r.lastSourceItemId)
          .map((row) => row.sourceItemId),
      );
      const discarded = new Set(
        logs
          .filter((row) => row.status === 'SKIPPED')
          .map((row) => row.sourceItemId),
      );
      let copied = 0,
        skipped = 0,
        last = r.lastSourceItemId;
      for (const post of input) {
        const uid = post.externalId!;
        const format = postFormat(post.settings, post.image);
        if (
          (format === 'story') !== (r.sourceType === 'INSTAGRAM_STORY') ||
          seen.has(uid)
        )
          continue;
        last = uid;
        const files = JSON.parse(post.image || '[]');
        const video = files.some((f: { path: string }) =>
          /\.(mp4|mov|webm|m4v)$/i.test(f.path),
        );
        const missing = !files.length || (format === 'reel' && !video);
        const meta = {
          ruleId: id,
          sourceItemId: uid,
          mediaType: format,
          mediaUrlOriginal: files[0]?.path || '',
          processedAt: now,
        };
        const possible = r.destinations.filter(
          (d) =>
            video ||
            !['FACEBOOK_REEL', 'TIKTOK_FEED', 'YOUTUBE_SHORT'].includes(
              d.format,
            ),
        );
        const match = shouldCopy(r, {
          video,
          caption: post.content,
          duration: files[0]?.durationSeconds ?? 0,
        });
        const key = { ruleId_sourceItemId: { ruleId: id, sourceItemId: uid } };
        if (missing || !match || !possible.length) {
          skipped++;
          if (!discarded.has(uid))
            await tx.repostLog.create({
              data: {
                ...meta,
                status: 'SKIPPED',
                skippedReason: missing
                  ? 'Este exemplo não tem mídia própria da marca.'
                  : match
                    ? 'Formato de destino exige vídeo.'
                    : 'Fora dos filtros selecionados.',
              },
            });
          continue;
        }
        const refs: {
          integrationId: string;
          postId: string;
          format: string;
        }[] = [];
        for (const dest of possible) {
          const target = active.find((i) => i.id === dest.integrationId);
          if (
            !target ||
            !isDestinationCompatible(
              r.sourceType,
              target.providerIdentifier,
              dest.format,
            )
          )
            throw new ConflictException('Revise os formatos da regra.');
          const created = await tx.post.create({
            data: {
              ...brand(s),
              state: 'DRAFT',
              group: randomUUID(),
              integrationId: dest.integrationId,
              publishDate: new Date(now.getTime() + 3600000),
              title: 'Repost · ' + r.name,
              content: templateCaption(r.captionTemplate, post.content),
              image: post.image,
              settings: JSON.stringify({
                __type: target.providerIdentifier,
                post_type: dest.format.endsWith('STORY')
                  ? 'story'
                  : video
                    ? 'reel'
                    : 'post',
              }),
            },
            select: { id: true },
          });
          refs.push({
            integrationId: dest.integrationId,
            postId: created.id,
            format: dest.format,
          });
          copied++;
        }
        const result = {
          status: 'DOWNLOADED' as const,
          publishedPosts: refs,
          skippedReason: null,
          processedAt: now,
        };
        if (discarded.has(uid))
          await tx.repostLog.update({ where: key, data: result });
        else await tx.repostLog.create({ data: { ...meta, ...result } });
      }
      await tx.repostRule.update({
        where: { id, updatedAt: r.updatedAt },
        data: { lastRunAt: now, lastSourceItemId: last },
      });
      return { copied, skipped };
    });
  }
}
