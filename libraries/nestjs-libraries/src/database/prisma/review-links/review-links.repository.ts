import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/client';
import { pilotAsset, reviewFields } from '../posts/pilot-reviews.repository';
import {
  brand,
  BrandScope,
  StudioRepository,
} from '../studio/studio.repository';

export function scopedReviewWhere(organizationId: string, profileId: string) {
  return {
    organizationId,
    deletedAt: null,
    parentPostId: null,
    OR: [{ profileId }, { profileId: null }],
    state: { in: ['DRAFT', 'QUEUE'] },
    publishedAt: null,
    releaseId: null,
    integration: { organizationId, profileId, deletedAt: null },
  } satisfies Prisma.PostWhereInput;
}

@Injectable()
export class ReviewLinksRepository {
  constructor(private readonly store: StudioRepository) {}
  async checkMedia(
    s: BrandScope,
    paths: string[],
    tx?: Prisma.TransactionClient,
  ) {
    const valid = await this.mediaPaths(s, paths, tx);
    if (paths.some((path) => !valid.has(path)))
      throw new NotFoundException('Mídia indisponível para este perfil.');
  }
  async mediaPaths(
    s: BrandScope,
    requested: string[],
    tx?: Prisma.TransactionClient,
  ) {
    const isPilot = s.profileId === process.env.MALI_PILOT_PROFILE;
    const paths = [...new Set(requested)].filter(
      (path) => !path.startsWith('/uploads/pilot/') || pilotAsset(path, s.profileId),
    );
    if (!paths.length) return new Set<string>();
    const origin = process.env.FRONTEND_URL || '';
    const variants = paths.map((path) => [
      path,
      origin + path,
      path.slice('/uploads/'.length),
    ]);
    const allowed = await (tx ?? this.store.read).media.findMany({
      where: {
        organizationId: s.organizationId,
        deletedAt: null,
        status: 'ready',
        OR: [
          { profileId: s.profileId },
          ...(isPilot ? [{ profileId: null }] : []),
        ],
        path: { in: variants.flat() },
      },
      select: { path: true },
    });
    const known = new Set(allowed.map((row) => row.path));
    return new Set(
      paths.filter((_, i) => variants[i].some((path) => known.has(path))),
    );
  }
  shared(s: BrandScope, id: string) {
    return this.store.read.post.findFirst({
      where: {
        id,
        organizationId: s.organizationId,
        profileId: s.profileId,
        profile: { organizationId: s.organizationId, deletedAt: null },
        integration: { organizationId: s.organizationId, profileId: s.profileId, deletedAt: null },
        deletedAt: null,
        remoteDeletedAt: null,
        parentPostId: null,
        state: { in: ['PUBLISHED', 'DRAFT', 'QUEUE', 'ERROR'] },
      },
      select: {
        id: true, title: true, content: true, image: true, state: true,
        integration: { select: { id: true, name: true } },
      },
    });
  }
  async load(s: BrandScope, postId?: string) {
    return this.store.read.post.findMany({
      where: {
        ...scopedReviewWhere(s.organizationId, s.profileId),
        ...(postId ? { id: postId } : {}),
      },
      select: {
        ...reviewFields(s.organizationId),
        state: true,
        batchId: true,
        reviewLinks: {
          where: {
            organizationId: s.organizationId,
            studioProfileId: s.profileId,
          },
          select: {
            id: true,
            studioVersion: true,
            createdAt: true,
            expiresAt: true,
            revokedAt: true,
            allowApprove: true,
            allowComment: true,
            lastUsedAt: true,
            _count: { select: { comments: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { publishDate: 'asc' },
    });
  }
  createReviewLink(data: Prisma.ReviewLinkUncheckedCreateInput) {
    return this.store.read.reviewLink.create({
      data,
      select: {
        id: true,
        expiresAt: true,
        allowApprove: true,
        allowComment: true,
      },
    });
  }
  async revoke(s: BrandScope, postId: string, id: string) {
    const changed = await this.store.read.reviewLink.updateMany({
      where: {
        id,
        postId,
        organizationId: s.organizationId,
        studioProfileId: s.profileId,
        revokedAt: null,
        post: {
          organizationId: s.organizationId,
          integration: { ...brand(s), deletedAt: null },
        },
      },
      data: { revokedAt: new Date() },
    });
    if (!changed.count)
      throw new NotFoundException('Este link não está mais disponível.');
    return { revoked: true };
  }
  withActiveLink<T>(
    id: string,
    tokenHash: string,
    callback: (
      tx: Prisma.TransactionClient,
      link: ActiveReview,
      draft: ReviewDraft,
    ) => Promise<T>,
  ) {
    return this.store.atomic(async (tx) => {
      const link = await tx.reviewLink.findFirst({
        where: {
          id,
          tokenHash,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          organizationId: true,
          studioProfileId: true,
          studioVersion: true,
          postId: true,
          allowApprove: true,
          allowComment: true,
          expiresAt: true,
        },
      });
      const missing = () =>
        new NotFoundException(
          'Acesso indisponível. Confira o código ou solicite outro link.',
        );
      if (!link?.studioVersion || !link.studioProfileId) throw missing();
      const draft = await tx.post.findFirst({
        where: {
          id: link.postId,
          ...scopedReviewWhere(link.organizationId, link.studioProfileId),
          integration: {
            ...scopedReviewWhere(link.organizationId, link.studioProfileId)
              .integration,
            clientProfile: {
              organizationId: link.organizationId,
              deletedAt: null,
            },
          },
        },
        select: reviewFields(link.organizationId),
      });
      if (!draft) throw missing();
      return callback(tx, link, draft);
    });
  }
}
type ReviewDraft = Prisma.PostGetPayload<{
  select: ReturnType<typeof reviewFields>;
}>;
type ActiveReview = Pick<
  Prisma.ReviewLinkGetPayload<{}>,
  | 'id'
  | 'organizationId'
  | 'studioProfileId'
  | 'studioVersion'
  | 'postId'
  | 'allowApprove'
  | 'allowComment'
  | 'expiresAt'
>;
