import { Injectable } from '@nestjs/common';
import { advanceReview, type ApprovalInput } from './brand-review';
import { isUUID } from 'class-validator';
import { Prisma } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { PrismaRepository, PrismaTransaction } from '../prisma.service';
import type { BrandScope } from '../studio/studio.repository';
import { localFile, localReviewMedia } from '../review-links/review-media';

// The original pilot keeps its batch. Each additional brand has a separate
// offline channel because internalId is unique within an organization.
export function pilotBatch(profileId: string) {
  const batch = process.env.MALI_PILOT_BATCH;
  const original = process.env.MALI_PILOT_PROFILE;
  if (!batch?.startsWith('hml-') || !original || !profileId) return null;
  return profileId === original ? batch : batch + '-' + profileId;
}

export function pilotAsset(path: string, profileId: string) {
  if (!pilotBatch(profileId) || !/^\/uploads\/pilot\/[a-z0-9-]+\.(jpg|mp4|png)$/.test(path)) {
    return false;
  }
  const scoped = '/uploads/pilot/brand-';
  if (profileId === process.env.MALI_PILOT_PROFILE) return !path.startsWith(scoped);
  // The asset UUID after the brand must be complete, even for IDs with a shared prefix.
  const prefix = scoped + profileId + '-';
  return path.startsWith(prefix) && isUUID(path.slice(prefix.length, -4));
}

type MediaReader = Pick<Prisma.TransactionClient, 'media'>;
export type ReviewMedia = Map<string, string | null>;

// The review URL and the storage key can differ for the same local upload.
export async function reviewMediaByPath(
  db: MediaReader,
  s: BrandScope,
  requested: string[],
  includeUnassigned = false,
): Promise<ReviewMedia> {
  if (!s.organizationId || !s.profileId)
    throw new Error('Missing review scope');
  const paths = [...new Set(requested)].filter(
    (path) =>
      !path.startsWith('/uploads/pilot/') || pilotAsset(path, s.profileId),
  );
  if (!paths.length) return new Map<string, string | null>();
  const origin = process.env.FRONTEND_URL || '';
  const variants = paths.map((path) => [
    path,
    origin + path,
    path.slice('/uploads/'.length),
  ]);
  const allowed = await db.media.findMany({
    where: {
      organizationId: s.organizationId,
      deletedAt: null,
      status: 'ready',
      OR: [
        { profileId: s.profileId },
        ...(includeUnassigned ? [{ profileId: null }] : []),
      ],
      path: { in: variants.flat() },
    },
    select: { path: true, thumbnail: true },
  });
  const rows = new Map(allowed.map((row) => [row.path, row.thumbnail]));
  const result: ReviewMedia = new Map();
  paths.forEach((path, index) => {
    const key = variants[index].find((v) => rows.has(v));
    if (key) result.set(path, rows.get(key) ?? null);
  });
  return result;
}

function productionReviews() {
  return (
    process.env.MALI_PRODUCTION === 'true' && process.env.MALI_PILOT === 'false'
  );
}

async function draftMedia(db: MediaReader, s: BrandScope, posts: PilotDraft[]) {
  if (!productionReviews()) return undefined;
  const paths = posts
    .flatMap(localReviewMedia)
    .flatMap((f) => (f.path ? [f.path] : []));
  const media = await reviewMediaByPath(db, s, paths);
  const covers: string[] = [];
  for (const [path, raw] of media) {
    const cover = localFile(raw);
    if (
      !path.endsWith('.mp4') ||
      !cover ||
      !/\.(?:jpe?g|png|webp)$/i.test(cover)
    ) {
      media.set(path, null);
      continue;
    }
    media.set(path, cover);
    if (!cover.startsWith('/uploads/pilot/')) covers.push(cover);
  }
  // Native covers are independent uploads. Migrated posters only exist on
  // the video record, under the same read-only, brand-bound pilot directory.
  const registered = await reviewMediaByPath(db, s, covers);
  for (const [path, cover] of media) {
    if (
      cover &&
      !registered.has(cover) &&
      !(pilotAsset(path, s.profileId) && pilotAsset(cover, s.profileId))
    ) {
      media.set(path, null);
    }
  }
  return media;
}

function scope(organizationId: string, profileId: string) {
  const batchId = pilotBatch(profileId);
  const production = productionReviews();
  if (!organizationId || !profileId || (!production && !batchId))
    throw new Error('Missing review scope');
  return {
    organizationId,
    profileId,
    ...(production
      ? { publishClaim: null, remoteDeletedAt: null }
      : { batchId }),
    deletedAt: null,
    parentPostId: null,
    state: 'DRAFT',
    releaseId: null,
    releaseURL: null,
    publishedAt: null,
    profile: { organizationId, deletedAt: null },
    integration: {
      organizationId,
      profileId,
      deletedAt: null,
      ...(production
        ? {
            NOT: { internalId: { startsWith: 'hml-' } },
            token: { not: 'pilot-offline' },
          }
        : { internalId: batchId, token: 'pilot-offline' }),
      disabled: false,
    },
  } satisfies Prisma.PostWhereInput;
}

export const reviewFields = (organizationId: string) =>
  ({
    id: true,
    group: true,
    title: true,
    content: true,
    settings: true,
    image: true,
    integrationId: true,
    publishDate: true,
    updatedAt: true,
    brandReviewPlan: true,
    integration: { select: {
      profile: true, name: true, providerIdentifier: true,
      clientProfile: { select: { id: true, organizationId: true, brandReviewPolicy: true } },
    } },
    comments: {
      where: { organizationId, deletedAt: null, reviewSequence: { not: null } },
      select: {
        content: true,
        kind: true,
        userId: true,
        guestName: true,
        reviewLinkId: true,
        reviewLink: {select: {studioVersion:true}},
        user: { select: { name: true } },
        createdAt: true,
        reviewVersion: true,
        reviewSequence: true,
        reviewEdition: true,
        reviewTarget: true,
        simulatedFor: true,
      },
      orderBy: { reviewSequence: 'desc' },
    },
  }) satisfies Prisma.PostSelect;
export type PilotDraft = Prisma.PostGetPayload<{
  select: ReturnType<typeof reviewFields>;
}>;
// Match the sender's approval gate without returning invitation codes.
const internalReviewFields = (organizationId: string) =>
  ({
    ...reviewFields(organizationId),
    reviewLinks: {
      where: { organizationId, revokedAt: null, allowApprove: true },
      select: { id: true },
    },
  }) satisfies Prisma.PostSelect;

export type InternalDraft = Prisma.PostGetPayload<{
  select: ReturnType<typeof internalReviewFields>;
}>;
export type ReviewWrite = Pick<
  Prisma.CommentsUncheckedCreateInput,
  | 'kind'
  | 'content'
  | 'reviewVersion'
  | 'reviewEdition'
  | 'reviewTarget'
  | 'simulatedFor'
> & { caption?: string };

@Injectable()
export class PilotReviewsRepository {
  constructor(
    private readonly posts: PrismaRepository<'post' | 'media'>,
    private readonly session: PrismaTransaction,
  ) {}

  async list(organizationId: string, profileId: string) {
    const posts = await this.posts.model.post.findMany({
      where: scope(organizationId, profileId),
      select: internalReviewFields(organizationId),
      orderBy: [{ publishDate: 'asc' }, { id: 'asc' }],
    });
    const media = await draftMedia(
      this.posts.model,
      { organizationId, profileId },
      posts,
    );
    return { posts, media };
  }

  record(
    organizationId: string,
    profileId: string,
    postId: string,
    userId: string,
    prepare: (
      post: InternalDraft | null,
      media?: ReviewMedia,
    ) => Promise<ReviewWrite | null>,
    approval?: ApprovalInput,
  ) {
    return this.session.model.$transaction(
      async (tx) => {
        const where = { ...scope(organizationId, profileId), id: postId };
        const post = await tx.post.findFirst({
          where,
          select: internalReviewFields(organizationId),
        });
        // Recheck ownership in the same snapshot as the comment or caption edit.
        const media = await draftMedia(
          tx,
          { organizationId, profileId },
          post ? [post] : [],
        );
        const change = await prepare(post, media);
        if (!change || !post) return { saved: true, alreadyRecorded: true };
        const sequence = (post.comments[0]?.reviewSequence ?? 0) + 1;
        const transition = await advanceReview(tx, { organizationId, profileId }, post, {
          ...approval, userId, sequence, kind: change.caption !== undefined ? 'REVISE' : change.kind,
          hasClientLink: post.reviewLinks.length > 0,
        });
        const { caption, ...comment } = change;
        if (transition?.internal) {
          comment.kind = 'COMMENT';
          comment.content = transition.internal + (comment.content ? ' ' + comment.content : '');
        }
        if (caption !== undefined) {
          await tx.post.update({
            where: { ...where, updatedAt: post.updatedAt },
            data: { content: caption },
            select: { id: true },
          });
        }
        await tx.comments.create({
          data: {
            organizationId,
            postId,
            userId,
            ...comment,
            reviewSequence: sequence,
          },
          select: { id: true },
        });
        return { saved: true, alreadyRecorded: false, ...transition?.receipt };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
