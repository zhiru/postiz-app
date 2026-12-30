import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ProfileRole } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { PilotReviewDto } from '@gitroom/nestjs-libraries/dtos/comments/pilot-review.dto';
import {
  PilotDraft,
  pilotAsset,
  PilotReviewsRepository,
  ReviewWrite,
  type InternalDraft,
  type ReviewMedia,
} from './pilot-reviews.repository';
import { localFile, retainAvailableFiles } from '../review-links/review-media';

const canConfirm = (role: ProfileRole) =>
  role === 'OWNER' || role === 'MANAGER';
const edition = (p: PilotDraft) => p.comments[0]?.reviewEdition ?? 1;

export function version(p: PilotDraft, rev = edition(p)) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        p.id,
        rev,
        p.group,
        p.integrationId,
        p.integration.profile,
        p.title,
        p.content,
        p.image,
        p.publishDate,
        p.settings,
      ]),
    )
    .digest('hex');
}

// Reverting an edit should not reactivate an invitation to an older save.
export function binding(p: PilotDraft) {
  return createHash('sha256').update(version(p) + '|' + p.updatedAt.toISOString()).digest('hex');
}
export function sameEdition(p:PilotDraft,c:PilotDraft['comments'][number],current=version(p)) {
  return c.reviewVersion===current && (!c.reviewLinkId || c.reviewLink?.studioVersion===binding(p));
}

async function filterAvailableMedia(catalog: ReviewMedia | undefined) {
  if (!catalog) return;
  const paths = new Set(catalog.keys());
  for (const poster of catalog.values()) {
    if (poster) paths.add(poster);
  }
  await retainAvailableFiles(paths);
  for (const [path, poster] of catalog) {
    if (!paths.has(path)) catalog.delete(path);
    else if (poster && !paths.has(poster)) catalog.set(path, null);
  }
}

function previewTitle(p: PilotDraft) {
  return (
    p.title?.trim() ||
    p.content.trim().split('\n', 1)[0].slice(0, 90) ||
    p.integration.name
  );
}

function media(p: PilotDraft, profileId: string, catalog?: ReviewMedia) {
  let files: unknown;
  try {
    files = JSON.parse(p.image || '[]');
  } catch {
    throw new BadRequestException('Revise a mídia do rascunho.');
  }
  if (!Array.isArray(files) || files.length < 1 || files.length > 20)
    throw new BadRequestException('Revise a mídia do rascunho.');

  // The private preview renders a single MP4 or a deck of images.
  const single = files.length === 1;
  return files.map((item) => {
    const path = localFile(item?.path);
    const video = single && path?.endsWith('.mp4');
    if (
      !path ||
      !(catalog ? catalog.has(path) : pilotAsset(path, profileId)) ||
      (!video && !/\.(?:jpe?g|png|webp|gif|avif)$/i.test(path))
    ) {
      throw new BadRequestException('Revise a mídia do rascunho.');
    }
    const cover = localFile(
      item.thumbnail ??
        (path === '/uploads/pilot/reel.mp4'
          ? '/uploads/pilot/capa.jpg'
          : undefined),
    );
    const validCover =
      video &&
      cover &&
      (catalog
        ? catalog.get(path) === cover
        : /\.(jpg|png)$/.test(cover) && pilotAsset(cover, profileId));
    return {
      thumbnail: validCover ? cover : undefined,
      durationSeconds:
        typeof item.durationSeconds === 'number'
          ? item.durationSeconds
          : undefined,
      path,
      alt:
        typeof item.alt === 'string' && item.alt.trim()
          ? item.alt
          : previewTitle(p),
    };
  });
}

function preview(p: InternalDraft, profileId: string, catalog?: ReviewMedia) {
  const current = version(p);
  const choice = p.comments.find(
    (c) => sameEdition(p, c, current) && c.kind !== 'COMMENT',
  );
  const awaitingClient =
    catalog &&
    p.reviewLinks.length > 0 &&
    choice?.kind === 'APPROVAL' &&
    !p.reviewLinks.some((link) => link.id === choice.reviewLinkId);
  return {
    id: p.id,
    title: previewTitle(p),
    caption: p.content,
    date: p.publishDate,
    canSimulate:
      process.env.MALI_PRODUCTION !== 'true' &&
      p.publishDate.getTime() > Date.now() + 30000,
    channel: p.integration.profile || p.integration.name,
    media: media(p, profileId, catalog),
    version: current,
    edition: edition(p),
    sequence: p.comments[0]?.reviewSequence ?? 0,
    decision: awaitingClient ? 'PENDING' : choice?.kind || 'PENDING',
    simulatedFor: choice?.simulatedFor || null,
    history: p.comments.map((c) => ({
      by: c.user?.name || c.guestName || 'Equipe',
      at: c.createdAt,
      kind: c.kind,
      note: c.content,
      position: c.reviewTarget,
      edition: c.reviewEdition,
      sequence: c.reviewSequence,
      simulatedFor: c.simulatedFor,
    })),
  };
}

function prepare(
  p: InternalDraft | null,
  body: PilotReviewDto,
  userId: string,
  profileId: string,
  catalog?: ReviewMedia,
): ReviewWrite | null {
  if (!p) throw new NotFoundException('Rascunho indisponível.');
  const current = version(p);
  const newest = p.comments[0];
  const latest = p.comments.find(
    (c) => sameEdition(p,c,current) && c.kind !== 'COMMENT',
  );
  const text = body.comment?.trim() ?? '';
  const files = media(p, profileId, catalog);
  if (body.version !== current)
    throw new ConflictException('A versão mudou. Confira a peça atualizada.');
  if (catalog && p.reviewLinks.length && body.kind === 'APPROVAL') {
    throw new ConflictException(
      'Esta peça exige aprovação pelo link do cliente. Use os comentários para a revisão interna.',
    );
  }
  if (
    body.kind === 'APPROVAL' &&
    latest?.kind === body.kind &&
    latest.userId === userId &&
    !!latest.simulatedFor === !!body.simulate &&
    latest.content === text
  )
    return null;
  if (body.sequence !== (newest?.reviewSequence ?? 0)) {
    throw new ConflictException(
      'A revisão mudou. Confira o histórico antes de confirmar.',
    );
  }
  if (body.kind !== 'APPROVAL' && !text)
    throw new BadRequestException('Escreva sua observação.');
  if (
    body.simulate &&
    (body.kind !== 'APPROVAL' || p.publishDate.getTime() <= Date.now() + 30000)
  ) {
    throw new BadRequestException('Confira a data futura para a simulação.');
  }
  if (body.kind === 'REVISE') {
    if (text === p.content.trim())
      throw new BadRequestException('A legenda está igual.');
    if (/[<>]/.test(text))
      throw new BadRequestException('Use texto simples na legenda.');
    const rev = edition(p) + 1;
    return {
      kind: 'COMMENT',
      content: 'Legenda revisada. Aguardando novo aval.',
      caption: text,
      reviewEdition: rev,
      reviewVersion: version({ ...p, content: text }, rev),
    };
  }
  let target: string | null = null;
  if (body.kind !== 'APPROVAL' && body.position != null) {
    if (files[0].path.endsWith('.mp4')) {
      const seconds = body.position;
      if (
        files[0].durationSeconds != null &&
        seconds > files[0].durationSeconds
      )
        throw new BadRequestException(
          'O instante indicado ultrapassa a duração do vídeo.',
        );
      target =
        Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    } else {
      if (body.position >= files.length)
        throw new BadRequestException('Lâmina indisponível.');
      target = 'Lâmina ' + (body.position + 1);
    }
  }
  return {
    kind: body.kind,
    content: text,
    reviewEdition: edition(p),
    reviewVersion: current,
    reviewTarget: target,
    simulatedFor: body.simulate ? p.publishDate : null,
  };
}

@Injectable()
export class PilotReviewsService {
  constructor(private readonly repo: PilotReviewsRepository) {}

  async list(
    org: string,
    profile: string,
    name: string | null,
    role: ProfileRole,
  ) {
    const { posts, media } = await this.repo.list(org, profile);
    await filterAvailableMedia(media);
    const visible: ReturnType<typeof preview>[] = [];
    let invalid: BadRequestException | undefined;
    for (const post of posts) {
      try {
        visible.push(preview(post, profile, media));
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        invalid = error;
      }
    }
    if (invalid && !visible.length) throw invalid;
    return { name, canConfirm: canConfirm(role), posts: visible, unavailable: !!invalid };
  }

  async decide(
    org: string,
    profile: string,
    userId: string,
    role: ProfileRole,
    id: string,
    body: PilotReviewDto,
  ) {
    if (
      !['OWNER', 'MANAGER', 'EDITOR'].includes(role) ||
      (body.simulate && process.env.MALI_PRODUCTION === 'true') ||
      ((body.simulate || body.kind === 'REVISE') && !canConfirm(role))
    )
      throw new ForbiddenException();
    try {
      return await this.repo.record(
        org,
        profile,
        id,
        userId,
        async (post, media) => {
          await filterAvailableMedia(media);
          return prepare(post, body, userId, profile, media);
        },
      );
    } catch (e: any) {
      if (['P2002', 'P2025', 'P2034'].includes(e?.code)) {
        throw new ConflictException(
          'Essa versão já recebeu uma alteração. Confira o histórico.',
        );
      }
      throw e;
    }
  }
}
