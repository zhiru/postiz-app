import { Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { Prisma } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { PrismaRepository, PrismaTransaction } from '../prisma.service';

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

function scope(organizationId: string, profileId: string) {
  const batchId = pilotBatch(profileId);
  if (!batchId || !organizationId || !profileId)
    throw new Error('Missing review scope');
  return {
    organizationId,
    profileId,
    batchId,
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
      internalId: batchId,
      token: 'pilot-offline',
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
    integration: { select: { profile: true, name: true } },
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
    private readonly posts: PrismaRepository<'post'>,
    private readonly session: PrismaTransaction,
  ) {}

  list(organizationId: string, profileId: string) {
    return this.posts.model.post.findMany({
      where: scope(organizationId, profileId),
      select: reviewFields(organizationId),
      orderBy: [{ publishDate: 'asc' }, { id: 'asc' }],
    });
  }

  record(
    organizationId: string,
    profileId: string,
    postId: string,
    userId: string,
    prepare: (post: PilotDraft | null) => ReviewWrite | null,
  ) {
    return this.session.model.$transaction(
      async (tx) => {
        const where = { ...scope(organizationId, profileId), id: postId };
        const post = await tx.post.findFirst({
          where,
          select: reviewFields(organizationId),
        });
        const change = prepare(post);
        if (!change || !post) return { saved: true, alreadyRecorded: true };
        const { caption, ...comment } = change;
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
            reviewSequence: (post.comments[0]?.reviewSequence ?? 0) + 1,
          },
          select: { id: true },
        });
        return { saved: true, alreadyRecorded: false };
      },
      { isolationLevel: 'Serializable' },
    );
  }
}
