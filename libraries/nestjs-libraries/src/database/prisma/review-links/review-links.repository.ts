import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { CommentKind, Prisma } from '@prisma/client';

@Injectable()
export class ReviewLinksRepository {
  constructor(
    private _reviewLink: PrismaRepository<'reviewLink'>,
    private _transaction: PrismaTransaction
  ) {}

  // A transfer revokes the source links and moves the comments in its own
  // serializable transaction. Read the owner inside each write as well.
  private async write<T>(action: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this._transaction.model.$transaction(action, {
        isolationLevel: 'Serializable',
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2034')
        throw new ConflictException('Review changed. Reload the post.');
      throw error;
    }
  }

  async createReviewLink(params: {
    postId: string;
    organizationId: string;
    profileId?: string;
    createdById: string;
    tokenHash: string;
    expiresAt: Date | null;
    allowComment: boolean;
    allowApprove: boolean;
  }) {
    const { profileId, ...data } = params;
    return this.write(async (tx) => {
      const post = await tx.post.findFirst({
        where: {
          id: data.postId,
          organizationId: data.organizationId,
          profileId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!post) throw new NotFoundException('Post not found');
      return tx.reviewLink.create({
        data,
        select: {
          id: true,
          allowComment: true,
          allowApprove: true,
          expiresAt: true,
          createdAt: true,
        },
      });
    });
  }

  async listForPost(postId: string, orgId: string, profileId?: string) {
    return this._reviewLink.model.reviewLink.findMany({
      where: {
        postId,
        organizationId: orgId,
        post: { organizationId: orgId, profileId, deletedAt: null },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        allowComment: true,
        allowApprove: true,
        expiresAt: true,
        revokedAt: true,
        lastUsedAt: true,
        createdAt: true,
        createdBy: { select: { id: true, name: true, email: true } },
        _count: { select: { comments: true } },
        comments: {
          where: {
            kind: { in: ['APPROVAL', 'CHANGE_REQUEST'] },
            deletedAt: null,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            kind: true,
            createdAt: true,
            guestName: true,
          },
        },
      },
    });
  }

  async revoke(
    linkId: string,
    orgId: string,
    postId: string,
    profileId?: string
  ) {
    return this._reviewLink.model.reviewLink.updateMany({
      where: {
        id: linkId,
        postId,
        organizationId: orgId,
        post: { organizationId: orgId, profileId, deletedAt: null },
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  async findActiveByHashAndPost(tokenHash: string, postId: string) {
    const now = new Date();
    const record = await this._reviewLink.model.reviewLink.findFirst({
      where: {
        tokenHash,
        postId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        post: { deletedAt: null },
      },
      select: {
        id: true,
        postId: true,
        post: { select: { organizationId: true } },
        organizationId: true,
        allowComment: true,
        allowApprove: true,
        expiresAt: true,
      },
    });
    if (!record) return null;
    const { post, ...link } = record;
    return post.organizationId === link.organizationId ? link : null;
  }

  async touchLastUsed(linkId: string) {
    return this._reviewLink.model.reviewLink.update({
      where: { id: linkId },
      data: { lastUsedAt: new Date() },
      select: { id: true },
    });
  }

  async createGuestComment(params: {
    organizationId: string;
    postId: string;
    reviewLinkId: string;
    content: string;
    guestName: string;
    guestEmail: string;
    guestIp: string | null;
    guestUserAgent: string | null;
    kind: CommentKind;
  }) {
    return this.write(async (tx) => {
      const now = new Date();
      const link = await tx.reviewLink.findFirst({
        where: {
          id: params.reviewLinkId,
          postId: params.postId,
          organizationId: params.organizationId,
          post: { organizationId: params.organizationId, deletedAt: null },
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          ...(params.kind === CommentKind.COMMENT
            ? { allowComment: true }
            : { allowApprove: true }),
        },
        select: { id: true },
      });
      if (!link) throw new NotFoundException();
      return tx.comments.create({
        data: params,
        select: { id: true, kind: true, createdAt: true },
      });
    });
  }
}
