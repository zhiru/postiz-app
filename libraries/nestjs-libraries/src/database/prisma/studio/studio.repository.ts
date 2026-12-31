import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProfileRole } from '../generated/client';
import { PrismaRepository, PrismaTransaction } from '../prisma.service';

export type BrandScope = { organizationId: string; profileId: string };
export type ActorScope = BrandScope & {
  userId: string;
  role: ProfileRole;
  orgRole: 'USER' | 'ADMIN' | 'SUPERADMIN';
};
export function brand({ organizationId, profileId }: BrandScope): BrandScope {
  return { organizationId, profileId };
}
export function channels(s: BrandScope) {
  return {
    ...brand(s),
    deletedAt: null,
    clientProfile: { organizationId: s.organizationId, deletedAt: null },
  };
}
export function posts(s: BrandScope) {
  return {
    organizationId: s.organizationId,
    deletedAt: null,
    parentPostId: null,
    OR: [{ profileId: s.profileId }, { profileId: null }],
    integration: channels(s),
  } satisfies Prisma.PostWhereInput;
}
export const channelInfo = {
  id: true,
  name: true,
  customName: true,
  providerIdentifier: true,
  profile: true,
  disabled: true,
  refreshNeeded: true,
  postsSyncCompletedAt: true,
  postsSyncLastSuccessAt: true,
  postsSyncLastError: true,
  createdAt: true,
} satisfies Prisma.IntegrationSelect;
export const safePost = {
  id: true,
  integrationId: true,
  state: true,
  releaseId: true,
  content: true,
  image: true,
  title: true,
  settings: true,
  publishDate: true,
  publishedAt: true,
  importedFromPlatform: true,
  remoteDeletedAt: true,
  externalId: true,
  updatedAt: true,
  integration: { select: channelInfo },
} satisfies Prisma.PostSelect;

type StudioModels =
  | 'media'
  | 'organization'
  | 'profile'
  | 'integration'
  | 'post'
  | 'profileMember'
  | 'userOrganization'
  | 'profileKnowledgeDocument'
  | 'profilePersona'
  | 'brandReviewPlan'
  | 'brandReviewPolicy'
  | 'studioInvite'
  | 'aiProviderCredential'
  | 'providerCredential'
  | 'statusEvent'
  | 'repostRule'
  | 'repostLog'
  | 'reviewLink'
  | 'comments'
  | 'socialComments'
  | 'maliPostMetricSnapshot'
  | 'flowExecution';
@Injectable()
export class StudioRepository {
  constructor(
    private readonly client: PrismaRepository<StudioModels>,
    private readonly tx: PrismaTransaction,
  ) {}
  get read() {
    return this.client.model;
  }
  async atomic<T>(work: (tx: Prisma.TransactionClient) => Promise<T>) {
    try {
      return await this.tx.model.$transaction(work, {
        isolationLevel: 'Serializable',
        timeout: 12000,
      });
    } catch (e: any) {
      // PostgreSQL can report the serialization failure at COMMIT. The
      // driver adapter then surfaces it directly, without a Prisma code.
      if (['P2034', 'P2002', 'P2025'].includes(e?.code) ||
          e?.cause?.originalCode === '40001' ||
          e?.cause?.kind === 'TransactionWriteConflict')
        throw new ConflictException(
          'Os dados mudaram. Atualize a tela para conferir.',
        );
      throw e;
    }
  }
  async channel(s: BrandScope, id: string) {
    const item = await this.read.integration.findFirst({
      where: { id, ...channels(s) },
      select: { ...channelInfo, internalId: true },
    });
    if (!item) throw new NotFoundException('Canal indisponível nesta marca.');
    return item;
  }
  async post(s: BrandScope, id: string) {
    const item = await this.read.post.findFirst({
      where: { id, ...posts(s) },
      select: safePost,
    });
    if (!item)
      throw new NotFoundException('Publicação indisponível nesta marca.');
    return item;
  }
  listChannels(s: BrandScope) {
    return this.read.integration.findMany({
      where: channels(s),
      select: channelInfo,
      orderBy: { createdAt: 'asc' },
    });
  }
  async liveBrand(s: BrandScope) {
    const item = await this.read.profile.findFirst({
      where: {
        id: s.profileId,
        organizationId: s.organizationId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        isDefault: true,
        autoReplyEnabled: true,
        autoReplyTemplate: true,
      },
    });
    if (!item) throw new NotFoundException('Perfil indisponível.');
    return item;
  }
}
