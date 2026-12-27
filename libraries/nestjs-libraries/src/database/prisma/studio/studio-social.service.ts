import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ReviewLinksRepository } from '../review-links/review-links.repository';
import { localReviewMedia } from '../review-links/review-links.service';
import { randomUUID } from 'node:crypto';
import { SocialInput } from '../../../dtos/studio/studio.dto';
import {
  ActorScope,
  BrandScope,
  brand,
  channels,
  posts,
  safePost,
  StudioRepository,
} from './studio.repository';
import { SocialCommentsRepository } from '../social-comments/social.comments.repository';
import { GetSocialCommentsDto } from '../../../dtos/comments/get.social.comments.dto';
import { StudioReportService, postFormat } from './studio-report.service';
import { StudioStatusService } from './studio-status.service';

// Provider fixture lives at the network boundary. Imports, history, deduplication, comments and metrics use the normal database.
const feed = [
  {
    n: 1,
    days: 4,
    kind: 'post',
    text: 'A compra ficou para depois? Veja como recuperar a sacola. #Mali',
    files: ['01.jpg', '02.jpg', '03.jpg'],
  },
  {
    n: 2,
    days: 3,
    kind: 'reel',
    text: 'O cupom muda o valor final do pedido? #Mali',
    files: ['reel.mp4'],
  },
  {
    n: 3,
    days: 2,
    kind: 'story',
    text: 'Qual é a maior dúvida dos seus clientes? #Atendimento',
    files: ['04.jpg'],
  },
  {
    n: 4,
    days: 11,
    kind: 'post',
    text: 'Cada passo do pedido pode ficar mais simples. #Loja',
    files: ['05.jpg'],
  },
  {
    n: 5,
    days: 16,
    kind: 'story',
    text: 'Como está seu atendimento hoje? #Mali',
    files: ['reel.mp4'],
  },
  {
    n: 6,
    days: 23,
    kind: 'post',
    text: 'O que o cliente precisa saber antes de voltar à loja? #Mali',
    files: ['06.jpg', '07.jpg'],
  },
];
const supported = ['instagram', 'instagram-standalone'];
export const allowRemote = (p: {
  externalId: string | null;
  importedFromPlatform: boolean;
  remoteDeletedAt: Date | null;
  integration: { providerIdentifier: string; disabled: boolean };
}) =>
  !!p.externalId?.startsWith('demo-ig-') &&
  p.importedFromPlatform &&
  !p.remoteDeletedAt &&
  !p.integration.disabled &&
  supported.includes(p.integration.providerIdentifier);
@Injectable()
export class StudioSocialService {
  constructor(
    private readonly store: StudioRepository,
    private readonly repo: SocialCommentsRepository,
    private readonly report: StudioReportService,
    private readonly status: StudioStatusService,
    private readonly assets: ReviewLinksRepository,
  ) {}
  canReconnect(s: ActorScope) {
    return (
      process.env.MALI_CHANNEL_RECONNECT === 'true' &&
      process.env.MALI_PRODUCTION === 'true' &&
      process.env.MALI_PILOT === 'false' &&
      ['ADMIN', 'SUPERADMIN'].includes(s.orgRole) &&
      ['OWNER', 'MANAGER'].includes(s.role)
    );
  }

  // Bind consent twice, including after the trip through the provider.
  async connection(s: ActorScope, channel: string) {
    if (!this.canReconnect(s)) throw new ForbiddenException();
    const item = await this.store.read.integration.findFirst({
      where: {
        ...channels(s),
        id: channel,
        providerIdentifier: { in: ['instagram', 'youtube', 'gmb', 'x'] },
        dataErasedAt: null,
        organization: { deletedAt: null },
      },
      select: { id: true, providerIdentifier: true, updatedAt: true },
    });
    if (!item) throw new NotFoundException();
    return {
      org: s.organizationId,
      profile: s.profileId,
      operator: s.userId,
      channel: item.id,
      provider: item.providerIdentifier,
      revision: item.updatedAt?.toISOString() ?? null,
    };
  }

  async published(s: BrandScope) {
    const list = await this.store.read.post.findMany({
      where: { ...posts(s), state: 'PUBLISHED' },
      select: safePost,
      orderBy: { publishDate: 'desc' },
    });
    const history =
      (process.env.MALI_PILOT === 'true' || process.env.MALI_PRODUCTION === 'true') &&
      process.env.MALI_STUDIO_LOCAL === 'true'
        ? list.map(localReviewMedia)
        : undefined;
    const allowed = history
      ? await this.assets.mediaPaths(
          s,
          history.flatMap((files) =>
            files.flatMap((f) => (f.path ? [f.path] : [])),
          ),
        )
      : new Set<string>();
    return list.map((p, index) => ({
      id: p.id,
      caption: p.content,
      date: p.publishDate,
      channel: p.integration.name,
      channelId: p.integrationId,
      format: postFormat(p.settings, p.image),
      ...(history
        ? {
            media: history[index].map((file) =>
              file.path && allowed.has(file.path)
                ? file
                : { path: null, alt: '', video: false },
            ),
          }
        : {}),
      imported: p.importedFromPlatform,
      canRemove: allowRemote(p),
      removed: !!p.remoteDeletedAt,
    }));
  }
  async inbox(s: BrandScope, query: GetSocialCommentsDto) {
    if (
      query.page != null &&
      (!Number.isSafeInteger(query.page) ||
        query.page < 1 ||
        query.page > 10000)
    )
      throw new BadRequestException('Página inválida.');
    if (query.postId) await this.store.post(s, query.postId);
    if (query.integrationId) await this.store.channel(s, query.integrationId);
    const [items, total, profile] = await Promise.all([
      this.repo.getComments(s.organizationId, query, s.profileId),
      this.repo.countComments(s.organizationId, query, s.profileId),
      this.store.liveBrand(s),
    ]);
    return {
      items,
      total,
      enabled: profile.autoReplyEnabled,
      template: profile.autoReplyTemplate,
    };
  }
  private async ingest(s: BrandScope, channel: string, history = false) {
    if (process.env.MALI_PRODUCTION === 'true') throw new ForbiddenException();
    const source = await this.store.channel(s, channel);
    if (
      !supported.includes(source.providerIdentifier) ||
      source.disabled ||
      source.refreshNeeded
    )
      throw new BadRequestException('Escolha uma conexão ativa de Instagram.');
    if (
      source.internalId !== process.env.MALI_PILOT_BATCH &&
      !source.internalId.startsWith('studio-local-')
    )
      throw new ForbiddenException();
    return this.store.atomic(async (tx) => {
      const local = await tx.media.findMany({
        where: {
          ...brand(s),
          deletedAt: null,
          path: { startsWith: process.env.FRONTEND_URL + '/uploads/pilot/' },
        },
        select: { id: true, name: true, path: true },
      });
      const input = feed
        .filter((x) => history || x.days <= 7)
        .map((item) => {
          const media = item.files.flatMap((filename) => {
            const m = local.find((m) => m.name === filename);
            return m
              ? [
                  {
                    id: m.id,
                    path: m.path,
                    alt: 'Exemplo de homologação',
                    ...(filename.endsWith('.mp4')
                      ? {
                          durationSeconds: 37,
                          thumbnail:
                            process.env.FRONTEND_URL +
                            '/uploads/pilot/capa.jpg',
                        }
                      : {}),
                  },
                ]
              : [];
          });
          const original = new Date(
            source.createdAt.getTime() - item.days * 86400000,
          );
          const externalId = 'demo-ig-' + item.n;
          return {
            ...brand(s),
            integrationId: channel,
            group: randomUUID(),
            publishDate: original,
            publishedAt: original,
            state: 'PUBLISHED' as const,
            importedFromPlatform: true,
            externalId,
            releaseId: externalId + '-' + channel,
            content: '[Simulação] ' + item.text,
            image: JSON.stringify(media),
            settings: JSON.stringify({
              __type: 'instagram',
              post_type: item.kind,
            }),
          };
        });
      const result = await tx.post.createMany({
        data: input,
        skipDuplicates: true,
      });
      const now = new Date();
      await tx.integration.update({
        where: { ...brand(s), id: channel, disabled: false, deletedAt: null },
        data: {
          postsSyncLastSuccessAt: now,
          postsSyncLastError: null,
          postsSyncRunningSince: null,
          ...(history
            ? { postsSyncCompletedAt: now, postsSyncCursor: null }
            : source.postsSyncCompletedAt
              ? {}
              : { postsSyncCursor: 'historico' }),
        },
      });
      return {
        created: result.count,
        skipped: input.length - result.count,
        history,
      };
    });
  }
  private async sync(s: BrandScope, postId: string) {
    const p = await this.store.post(s, postId);
    if (!allowRemote(p))
      throw new BadRequestException(
        'Sincronize uma publicação importada e ativa.',
      );
    const profile = await this.store.liveBrand(s);
    const entries = [
      ['Cris', 'Como faço para testar?'],
      ['Dani', 'Atende a minha região?'],
    ];
    return this.store.atomic(async (tx) => {
      const ready = await tx.post.findFirst({
        where: {
          ...posts(s),
          id: postId,
          remoteDeletedAt: null,
          state: 'PUBLISHED',
        },
        select: { id: true },
      });
      if (!ready) throw new ConflictException();
      const result = await tx.socialComments.createMany({
        skipDuplicates: true,
        data: entries.map(([name, content], i) => ({
          organizationId: s.organizationId,
          postId: p.id,
          integrationId: p.integrationId,
          providerCommentId: p.id + '-demo-' + i,
          authorName: name + ' · teste',
          content,
          authorId: 'guest-' + i,
          publishedAt: new Date(p.publishDate.getTime() + (i + 1) * 3600000),
          ...(profile.autoReplyEnabled && profile.autoReplyTemplate
            ? {
                status: 'REPLIED' as const,
                reply: profile.autoReplyTemplate.replaceAll('{nome}', name),
                repliedAt: new Date(),
              }
            : {}),
        })),
      });
      return {
        created: result.count,
        automatic: profile.autoReplyEnabled ? result.count : 0,
      };
    });
  }
  async execute(s: BrandScope, b: SocialInput) {
    switch (b.action) {
      case 'import':
        return this.ingest(s, b.channel, b.history);
      case 'sync':
        return this.sync(s, b.postId);
      case 'backfill':
        return this.report.backfill(s, b.channel);
      case 'ack':
        return this.status.ack(s, b.id);
      case 'auto': {
        if (b.enabled && !b.template)
          throw new BadRequestException('Escreva uma resposta automática.');
        await this.store.read.profile.update({
          where: {
            id: s.profileId,
            organizationId: s.organizationId,
            deletedAt: null,
          },
          data: {
            autoReplyEnabled: b.enabled,
            autoReplyTemplate: b.template || null,
          },
        });
        return { saved: true };
      }
      case 'delete': {
        const p = await this.store.post(s, b.postId);
        if (
          p.state !== 'PUBLISHED' ||
          !p.importedFromPlatform ||
          !p.externalId?.startsWith('demo-ig-')
        )
          throw new ForbiddenException();
        if (b.destination === 'social' && !allowRemote(p))
          throw new BadRequestException('Remoção indisponível neste canal.');
        const changed = await this.store.read.post.updateMany({
          where: {
            ...posts(s),
            id: b.postId,
            updatedAt: p.updatedAt,
            state: 'PUBLISHED',
          },
          data:
            b.destination === 'social'
              ? { remoteDeletedAt: new Date() }
              : { deletedAt: new Date() },
        });
        if (!changed.count)
          throw new ConflictException('A publicação foi atualizada.');
        return { removed: b.destination };
      }
      default: {
        if (b.action !== 'ignore' && !b.message)
          throw new BadRequestException('Escreva a resposta.');
        const change = await this.store.read.socialComments.updateMany({
          where: {
            id: b.id,
            organizationId: s.organizationId,
            integration: { ...channels(s), disabled: false },
            post: {
              ...posts(s),
              importedFromPlatform: true,
              remoteDeletedAt: null,
              externalId: { startsWith: 'demo-ig-' },
            },
            status: { in: ['RECEIVED', 'PENDING_APPROVAL'] },
          },
          data:
            b.action === 'ignore'
              ? { status: 'IGNORED' }
              : b.action === 'suggest'
                ? { status: 'PENDING_APPROVAL', suggestedReply: b.message }
                : {
                    status: 'REPLIED',
                    reply: b.message,
                    repliedAt: new Date(),
                  },
        });
        if (!change.count)
          throw new ConflictException(
            'Este comentário não está disponível para resposta.',
          );
        return { saved: true };
      }
    }
  }
}
