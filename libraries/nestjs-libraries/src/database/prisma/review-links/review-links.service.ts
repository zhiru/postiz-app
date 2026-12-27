import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { ClientInput, LinkInput } from '../../../dtos/studio/studio.dto';
import { ActorScope, BrandScope } from '../studio/studio.repository';
import { lstat, realpath } from 'node:fs/promises';
import {
  version as reviewVersion,
  binding,
  sameEdition,
} from '../posts/pilot-reviews.service';
import { ReviewLinksRepository } from './review-links.repository';
import { pilotBatch, type PilotDraft } from '../posts/pilot-reviews.repository';

export { reviewVersion };
export const reviewCode = () => randomBytes(12).toString('base64url');
export const tokenDigest = (v: string) =>
  createHash('sha256').update(v).digest('hex');
export function guardReview(
  kind: string,
  link: { allowComment: boolean; allowApprove: boolean },
) {
  if (!(kind === 'COMMENT' ? link.allowComment : link.allowApprove))
    throw new ForbiddenException('Esta ação não foi autorizada no convite.');
}
export function localFile(raw: unknown, origin = process.env.FRONTEND_URL) {
  if (typeof raw !== 'string') return null;
  const path =
    origin && raw.startsWith(origin + '/') ? raw.slice(origin.length) : raw;
  return /^\/uploads\/(?:pilot|\d{4}\/\d{2}\/\d{2})\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|gif|avif|mp4|mov|webm|m4v)$/i.test(
    path,
  )
    ? path
    : null;
}
export type Asset = {
  path: string | null;
  alt: string;
  video: boolean;
  duration?: number;
};
export function localReviewMedia(p: Pick<PilotDraft, 'image'>): Asset[] {
  try {
    if (!p.image) return [];
    const media = JSON.parse(p.image);
    if (!Array.isArray(media) || media.length > 20) throw new Error();
    return media.map((file) => {
      const path = localFile(file?.path);
      return {
        path,
        alt: typeof file?.alt === 'string' ? file.alt.slice(0, 250) : 'Mídia',
        video: /\.(mp4|mov|webm|m4v)$/i.test(path || ''),
        duration:
          typeof file?.durationSeconds === 'number'
            ? file.durationSeconds
            : undefined,
      };
    });
  } catch {
    return [{ path: null, alt: '', video: false }];
  }
}
const clean = (v: string) => v.replace(/<[^>]*>/g, '').trim();
export function reviewPosition(
  media: Asset[],
  position: number,
  mediaIndex?: number,
) {
  const i = mediaIndex ?? (media.length === 1 && media[0].video ? 0 : position),
    asset = media[i];
  if (!asset || (!asset.video && position !== i))
    throw new BadRequestException('Lâmina inválida.');
  const slide = 'Lâmina ' + (i + 1);
  if (!asset.video) return slide;
  if (position > (asset.duration ?? 43200))
    throw new BadRequestException('Tempo inválido.');
  return (
    (media.length > 1 ? slide + ' · ' : '') +
    Math.floor(position / 60) +
    ':' +
    String(position % 60).padStart(2, '0')
  );
}
async function onDisk(path: string) {
  try {
    const file = await lstat(path);
    return file.isFile() && !!file.size && (await realpath(path)) === path;
  } catch {
    return false;
  }
}
async function ensureFiles(files: Asset[]) {
  const results = await Promise.all(
    files.map(({ path }) => path && onDisk(path)),
  );
  if (!results.every(Boolean))
    throw new NotFoundException(
      'Mídia indisponível. Confira os arquivos do rascunho.',
    );
}
@Injectable()
export class ReviewLinksService {
  constructor(private readonly repository: ReviewLinksRepository) {}
  async shared(s: BrandScope, id: string) {
    if (!/^[\w-]{1,90}$/.test(id)) throw new NotFoundException();
    const post = await this.repository.shared(s, id);
    if (!post) throw new NotFoundException();
    const files = localReviewMedia(post);
    const allowed = await this.repository.mediaPaths(s, files.flatMap(f => f.path ? [f.path] : []));
    const present = await Promise.all(files.map(f =>
      f.path && allowed.has(f.path) ? onDisk(f.path) : false,
    ));
    const unavailable = !present.every(Boolean);
    return {
      id: post.id,
      org: s.organizationId,
      brand: s.profileId,
      channel: post.integration.id,
      channelName: post.integration.name,
      title: post.title,
      state: post.state,
      caption: post.content,
      media: unavailable ? [] : files,
      unavailable,
    };
  }
  async list(s: BrandScope) {
    const posts = (await this.repository.load(s)).map((p) => ({
      p,
      files: localReviewMedia(p),
    }));
    const allowed = await this.repository.mediaPaths(
      s,
      posts.flatMap(({ files }) =>
        files.flatMap((f) => (f.path ? [f.path] : [])),
      ),
    );
    const unique = Array.from(allowed);
    for (let i = 0; i < unique.length; i += 20) {
      await Promise.all(
        unique.slice(i, i + 20).map(async (path) => {
          if (!(await onDisk(path))) allowed.delete(path);
        }),
      );
    }
    return posts.map(({ p, files }) => {
      const available = files.every((f) => f.path && allowed.has(f.path));
      const version = reviewVersion(p);
      return {
        id: p.id,
        version: binding(p),
        title: p.title,
        caption: p.content,
        date: p.publishDate,
        state: p.state,
        channel: p.integration.name,
        count: files.length,
        media: available
          ? files.map(({ path, video, alt }) => ({ path, video, alt }))
          : [],
        pilot: !!p.batchId && p.batchId === pilotBatch(s.profileId),
        cover: available ? files[0]?.path : null,
        video: files[0]?.video,
        available,
        links: p.reviewLinks.map(({ studioVersion, ...l }) => ({
          ...l,
          status: l.revokedAt
            ? 'revoked'
            : l.expiresAt && l.expiresAt <= new Date()
              ? 'expired'
              : studioVersion !== binding(p)
                ? 'changed'
                : 'active',
        })),
        feedback: p.comments
          .filter((c) => c.reviewLinkId)
          .map((c) => ({
            by: c.guestName,
            note: c.content,
            kind: c.kind,
            at: c.createdAt,
            position: c.reviewTarget,
            current: sameEdition(p, c, version),
          })),
      };
    });
  }
  async manage(s: ActorScope, b: LinkInput) {
    if (b.action === 'revoke')
      return this.repository.revoke(s, b.postId, b.linkId);
    const [draft] = await this.repository.load(s, b.postId);
    if (!draft)
      throw new NotFoundException(
        'Escolha um rascunho ou item em fila deste perfil.',
      );
    if (process.env.MALI_INSTAGRAM_DELIVERY === 'true' && draft.state === 'QUEUE')
      throw new ConflictException('Volte a publicação para rascunho antes de solicitar uma nova aprovação.');
    if (b.version !== binding(draft))
      throw new ConflictException(
        'A publicação mudou. Atualize e confira a nova versão antes de compartilhar.',
      );
    const files = localReviewMedia(draft);
    if (files.some((f) => !f.path))
      throw new BadRequestException(
        'Para a revisão, use mídias locais da marca.',
      );
    await this.repository.checkMedia(
      s,
      files.map((x) => x.path!),
    );
    await ensureFiles(files);
    const code = reviewCode();
    const result = await this.repository.createReviewLink({
      postId: draft.id,
      organizationId: s.organizationId,
      createdById: s.userId,
      tokenHash: tokenDigest(code),
      allowComment: b.comment,
      allowApprove: b.approve,
      expiresAt: new Date(Date.now() + b.days * 86400000),
      studioProfileId: s.profileId,
      studioVersion: binding(draft),
    });
    return { ...result, code, path: '/revisao/' + result.id };
  }
  guest(b: ClientInput) {
    return this.repository.withActiveLink(
      b.id,
      tokenDigest(b.code),
      async (tx, link, p) => {
        if (link.studioVersion !== binding(p))
          throw new ConflictException(
            'A publicação mudou. Peça um novo link para ver a versão atual.',
          );
        const media = localReviewMedia(p);
        const edition = p.comments[0]?.reviewEdition ?? 1;
        const sequence = p.comments[0]?.reviewSequence ?? 0;
        if (!link.studioProfileId || media.some((m) => !m.path))
          throw new NotFoundException();
        const files = b.action === 'media' ? [media[b.index]] : media;
        if (files.some((item) => !item)) throw new NotFoundException();
        await this.repository.checkMedia(
          {
            organizationId: link.organizationId,
            profileId: link.studioProfileId,
          },
          files.map((f) => f.path!),
          tx,
        );
        await ensureFiles(files);
        if (b.action === 'media') return { path: files[0].path };
        if (b.action === 'respond') {
          guardReview(b.kind, link);
          if (b.sequence !== sequence)
            throw new ConflictException(
              'A revisão mudou. Abra a peça novamente antes de confirmar.',
            );
          const guestName = clean(b.name);
          const content = clean(b.note);
          if (!guestName || (!content && b.kind !== 'APPROVAL'))
            throw new BadRequestException(
              'Informe seu nome e um comentário válido.',
            );
          const reviewTarget =
            b.position != null && b.kind !== 'APPROVAL'
              ? reviewPosition(media, b.position, b.mediaIndex)
              : null;
          await tx.comments.create({
            data: {
              postId: p.id,
              organizationId: link.organizationId,
              reviewLinkId: link.id,
              guestName,
              guestEmail: b.email,
              displayName: guestName,
              content,
              kind: b.kind,
              reviewSequence: sequence + 1,
              reviewVersion: reviewVersion(p),
              reviewEdition: edition,
              reviewTarget,
            },
            select: { id: true },
          });
        } else if (b.action !== 'open') throw new ForbiddenException();
        await tx.reviewLink.update({
          where: {
            id: link.id,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { lastUsedAt: new Date() },
          select: { id: true },
        });
        if (b.action === 'respond')
          return { saved: true, sequence: sequence + 1 };
        return {
          kind: 'review',
          title: p.title,
          caption: p.content,
          channel: p.integration.name,
          date: p.publishDate,
          edition,
          sequence,
          media: media.map(({ alt, video }) => ({ alt, video })),
          comment: link.allowComment,
          approve: link.allowApprove,
          expiresAt: link.expiresAt,
          history: p.comments
            .filter((c) => c.reviewLinkId === link.id)
            .map((c) => ({
              by: c.guestName,
              note: c.content,
              kind: c.kind,
              at: c.createdAt,
              position: c.reviewTarget,
            })),
        };
      },
    );
  }
}
