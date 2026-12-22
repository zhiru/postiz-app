import { Injectable } from '@nestjs/common';
import { Prisma } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { PrismaRepository, PrismaTransaction } from '../prisma.service';

function scope(organizationId: string, profileId: string) {
  const batchId = process.env.MALI_PILOT_BATCH;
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
