import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import { Integration, Prisma } from '@prisma/client';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { encryptIntegrationToken } from '@gitroom/nestjs-libraries/crypto/integration-token.helper';
import { createHash } from 'crypto';
import type {
  PostOperationTransfer,
  PostOperationTransfers,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { copyChannelMedia } from './integration.transfer-media';

@Injectable()
export class IntegrationRepository {
  private storage = UploadFactory.createStorage();

  constructor(
    private _integration: PrismaRepository<'integration'>,
    private _posts: PrismaRepository<'post'>,
    private _plugs: PrismaRepository<'plugs'>,
    private _exisingPlugData: PrismaRepository<'exisingPlugData'>,
    private _customers: PrismaRepository<'customer'>,
    private _mentions: PrismaRepository<'mentions'>,
    private _encryption: EncryptionService,
    private _transaction: PrismaTransaction
  ) {}

  private get shouldEncryptTokens(): boolean {
    return process.env.DISABLE_INTEGRATION_TOKEN_ENCRYPTION !== 'true';
  }

  transferDestinations(userId: string) {
    return this._transaction.model.$transaction((tx) =>
      tx.organization.findMany({
        where: {
          deletedAt: null,
          users: {
            some: {
              userId,
              disabled: false,
              role: { in: ['ADMIN', 'SUPERADMIN'] },
              user: { deletedAt: null, activated: true },
            },
          },
        },
        select: {
          id: true,
          name: true,
          profiles: {
            where: { deletedAt: null },
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      })
    );
  }

  // Only for existing Temporal executions. Never use this as an authorization
  // fallback on HTTP, public API, webhook or MCP requests.
  async resolveTransferredChannel(
    sourceOrganizationId: string,
    integrationId?: string,
    postId?: string
  ) {
    if (!sourceOrganizationId || (!integrationId && !postId)) return null;
    const channel = await this._integration.model.integration.findFirst({
      where: {
        ...(integrationId ? { id: integrationId } : {}),
        organizationId: { not: sourceOrganizationId },
        transferHistory: { some: { sourceOrganizationId } },
        ...(postId
          ? { posts: { some: { id: postId, parentPostId: null } } }
          : {}),
      },
      select: {
        id: true,
        organizationId: true,
        profileId: true,
        deletedAt: true,
        organization: { select: { deletedAt: true } },
        clientProfile: { select: { deletedAt: true } },
        transferHistory: {
          where: { sourceOrganizationId },
          select: { createdAt: true },
        },
        ...(postId
          ? {
              posts: {
                where: { id: postId, parentPostId: null },
                select: { organizationId: true, createdAt: true },
              },
            }
          : {}),
      },
    });
    if (!channel || !channel.transferHistory.length) return null;
    if (postId) {
      const post = channel.posts?.[0];
      if (
        !post ||
        post.organizationId !== channel.organizationId ||
        post.createdAt > channel.transferHistory[0].createdAt
      )
        return null;
    }
    const { id, organizationId, profileId } = channel;
    const inactive = !!(
      channel.deletedAt ||
      channel.organization.deletedAt ||
      channel.clientProfile?.deletedAt
    );
    return { id, organizationId, profileId, inactive };
  }

  // A refresh can finish after ownership changed. An upsert keyed by the
  // previous organization would recreate the channel there with live tokens.
  async saveRefreshedTokens(
    channel: Integration,
    oneTimeToken: boolean,
    credentials: {
      accessToken: string;
      refreshToken?: string;
      expiresIn?: number;
    }
  ) {
    // Match the existing connection default for providers without a TTL.
    const { accessToken, refreshToken, expiresIn = 999999999 } = credentials;
    const store = (value: string) =>
      this.shouldEncryptTokens
        ? encryptIntegrationToken(this._encryption, value)
        : value;
    const data: Prisma.IntegrationUpdateManyMutationInput = {
      token: store(accessToken),
      ...(refreshToken ? { refreshToken: store(refreshToken) } : {}),
      ...(expiresIn
        ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
        : {}),
      tokenEncrypted: this.shouldEncryptTokens,
      refreshNeeded: false,
      refreshError: null,
      refreshErrorAt: null,
    };
    try {
      return await this._transaction.model.$transaction(async (tx) => {
        const saved = await tx.integration.update({
          where: {
            id: channel.id,
            internalId: channel.internalId,
            providerIdentifier: channel.providerIdentifier,
            refreshToken: channel.refreshToken,
            deletedAt: null,
            OR: [
              { organizationId: channel.organizationId },
              {
                transferHistory: {
                  some: { sourceOrganizationId: channel.organizationId },
                },
              },
            ],
          },
          select: {
            organizationId: true,
            profileId: true,
            rootInternalId: true,
          },
          data,
        });
        // Neither return the new token to a stale request nor propagate it to
        // sibling accounts in the old organization.
        if (
          saved.organizationId !== channel.organizationId ||
          saved.profileId !== channel.profileId
        )
          return false;
        if (oneTimeToken && saved.rootInternalId) {
          await tx.integration.updateMany({
            where: {
              id: { not: channel.id },
              organizationId: saved.organizationId,
              profileId: saved.profileId,
              rootInternalId: saved.rootInternalId,
              deletedAt: null,
            },
            data,
          });
        }
        return true;
      });
    } catch (err) {
      // The channel was removed or a newer refresh won the race.
      if ((err as { code?: string }).code === 'P2025') return false;
      throw err;
    }
  }

  getMentions(platform: string, q: string) {
    return this._mentions.model.mentions.findMany({
      where: {
        platform,
        OR: [
          {
            name: {
              contains: q,
              mode: 'insensitive',
            },
          },
          {
            username: {
              contains: q,
              mode: 'insensitive',
            },
          },
        ],
      },
      orderBy: {
        name: 'asc',
      },
      take: 100,
      select: {
        name: true,
        username: true,
        image: true,
      },
    });
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    if (mentions.length === 0) {
      return [] as any[];
    }
    return this._mentions.model.mentions.createMany({
      data: mentions.map((mention) => ({
        platform,
        name: mention.name,
        username: mention.username,
        image: mention.image,
      })),
      skipDuplicates: true,
    });
  }

  // A transferred channel may publish and renew its own token. The original
  // owner's grant must not be used to discover or connect additional accounts.
  private reusableProfileConnection(
    org: string,
    profileId: string,
    provider: string
  ) {
    return {
      where: {
        organizationId: org,
        profileId,
        providerIdentifier: provider,
        clientProfile: { organizationId: org, deletedAt: null as Date | null },
        transferHistory: { none: {} },
        disabled: false,
        deletedAt: null as Date | null,
      },
      select: {
        id: true,
        name: true,
        organizationId: true,
        profileId: true,
        providerIdentifier: true,
        disabled: true,
        deletedAt: true,
      } as const,
    };
  }

  getReusableConnections(org: string, profileId: string, provider: string) {
    return this._integration.model.integration.findMany(
      this.reusableProfileConnection(org, profileId, provider)
    );
  }

  getReusableConnection(
    org: string,
    profileId: string,
    provider: string,
    id: string
  ) {
    const query = this.reusableProfileConnection(org, profileId, provider);
    return this._integration.model.integration.findFirst({
      where: { ...query.where, id },
      select: { ...query.select, token: true },
    });
  }

  getAccountAuthorizations(
    org: string,
    provider: string,
    profileId: string | null
  ) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        providerIdentifier: provider,
        profileId,
        deletedAt: null,
        disabled: false,
        transferHistory: { none: {} },
        OR: [{ inBetweenSteps: true }, { refreshToken: { not: '' } }],
      },
      orderBy: [
        { inBetweenSteps: 'desc' },
        { tokenExpiration: 'desc' },
        { updatedAt: 'desc' },
      ],
      select: { id: true, name: true, picture: true },
    });
  }

  getAccountAuthorization(org: string, id: string, profileId: string | null) {
    return this._integration.model.integration.findFirst({
      where: {
        organizationId: org,
        id,
        profileId,
        deletedAt: null,
        disabled: false,
        transferHistory: { none: {} },
      },
      select: {
        id: true,
        organizationId: true,
        profileId: true,
        providerIdentifier: true,
        rootInternalId: true,
        token: true,
        refreshToken: true,
        inBetweenSteps: true,
        tokenExpiration: true,
        postingTimes: true,
      },
    });
  }

  getConnectedAccount(
    org: string,
    internalId: string,
    profileId: string | null
  ) {
    return this._integration.model.integration.findFirst({
      where: {
        organizationId: org,
        internalId,
        profileId,
        deletedAt: null,
        disabled: false,
        refreshNeeded: false,
        inBetweenSteps: false,
      },
      select: { id: true },
    });
  }

  async connectAuthorizedAccount(
    source: Awaited<
      ReturnType<IntegrationRepository['getAccountAuthorization']>
    > & {},
    account: {
      id: string;
      name: string;
      picture?: string;
      username: string;
      access_token: string;
    },
    authorizationToken: string
  ) {
    // Insert-only: the unique org/account identity prevents concurrent retries from modifying active channels.
    const { count } = await this._integration.model.integration.createMany({
      skipDuplicates: true,
      data: [
        {
          organizationId: source.organizationId,
          profileId: source.profileId,
          internalId: account.id,
          rootInternalId: source.rootInternalId,
          name: account.name,
          picture: account.picture,
          profile: account.username,
          type: 'social',
          providerIdentifier: source.providerIdentifier,
          token: this.shouldEncryptTokens
            ? encryptIntegrationToken(this._encryption, account.access_token)
            : account.access_token,
          refreshToken: this.shouldEncryptTokens
            ? encryptIntegrationToken(this._encryption, authorizationToken)
            : authorizationToken,
          tokenEncrypted: this.shouldEncryptTokens,
          tokenExpiration: source.tokenExpiration,
          postingTimes: source.postingTimes,
          inBetweenSteps: false,
        },
      ],
    });
    const saved = await this.getConnectedAccount(
      source.organizationId,
      account.id,
      source.profileId
    );
    return saved ? { id: saved.id, created: count === 1 } : null;
  }

  finishAccountSelection(org: string, id: string, profileId: string | null) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        id,
        profileId,
        inBetweenSteps: true,
        deletedAt: null,
        posts: { none: {} },
      },
      data: { deletedAt: new Date() },
    });
  }

  async checkPreviousConnections(org: string, id: string) {
    const findIt = await this._integration.model.integration.findMany({
      where: {
        rootInternalId: id.split('_').pop(),
      },
      select: {
        organizationId: true,
        id: true,
      },
    });

    if (findIt.some((f) => f.organizationId === org)) {
      return false;
    }

    return findIt.length > 0;
  }

  updateProviderSettings(org: string, id: string, settings: string) {
    return this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        additionalSettings: settings,
      },
    });
  }

  async setTimes(org: string, id: string, times: IntegrationTimeDto) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        postingTimes: JSON.stringify(times.time),
      },
    });
  }

  getPlug(plugId: string) {
    return this._plugs.model.plugs.findFirst({
      where: {
        id: plugId,
      },
      include: {
        integration: true,
      },
    });
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        integrationId,
        organizationId: orgId,
        activated: true,
      },
      include: {
        integration: {
          select: {
            id: true,
            providerIdentifier: true,
          },
        },
      },
    });
  }

  async updateIntegration(id: string, params: Partial<Integration>) {
    if (
      params.picture &&
      (params.picture.indexOf(process.env.CLOUDFLARE_BUCKET_URL!) === -1 ||
        params.picture.indexOf(process.env.FRONTEND_URL!) === -1)
    ) {
      try {
        params.picture = await this.storage.uploadSimple(params.picture);
      } catch (err) {
        // Avatar e cosmetico: uma falha de storage (ex.: credencial R2 errada)
        // NAO pode derrubar a selecao de pagina / conexao do canal. Mantem a
        // URL original do provider (publica e utilizavel).
        console.error(
          `[integration] falha ao subir avatar na selecao de pagina (mantendo original): ${
            (err as Error)?.name || 'Error'
          }: ${(err as Error)?.message || 'sem detalhe'}`
        );
      }
    }

    const existing = await this._integration.model.integration.findUnique({
      where: {
        organizationId_internalId: {
          organizationId: params.organizationId!,
          internalId: params.internalId,
        },
      },
    });

    const fresh = existing
      ? await this._integration.model.integration.findFirst({
          where: {
            id,
            organizationId: params.organizationId,
            profileId: params.profileId,
          },
          select: {
            rootInternalId: true,
            refreshToken: true,
            tokenExpiration: true,
          },
        })
      : null;
    params = {
      ...params,
      ...(fresh?.rootInternalId
        ? { rootInternalId: fresh.rootInternalId }
        : {}),
      ...(fresh?.refreshToken ? { refreshToken: fresh.refreshToken } : {}),
      ...(fresh?.tokenExpiration
        ? { tokenExpiration: fresh.tokenExpiration }
        : {}),
    };

    if (existing) {
      await this._posts.model.post.updateMany({
        where: {
          integrationId: id,
          organizationId: params.organizationId,
        },
        data: {
          deletedAt: new Date(),
        },
      });

      await this._integration.model.integration.update({
        where: {
          id,
          organizationId: params.organizationId,
        },
        select: { id: true },
        data: {
          internalId: `deleted_${params.internalId}_${makeId(10)}`,
          deletedAt: new Date(),
        },
      });
    }

    // Só cifra valores realmente presentes (string nao-vazia). null/''/undefined
    // passam por `...params` inalterados — evita divergencia on/off (cifrar so
    // faz sentido para um token real; nao marcar tokenEncrypted sem ter cifrado).
    const encryptedTokenFields = this.shouldEncryptTokens
      ? {
          ...(params.token
            ? { token: encryptIntegrationToken(this._encryption, params.token) }
            : {}),
          ...(params.refreshToken
            ? {
                refreshToken: encryptIntegrationToken(
                  this._encryption,
                  params.refreshToken
                ),
              }
            : {}),
          ...(params.token || params.refreshToken
            ? { tokenEncrypted: true }
            : {}),
        }
      : {};

    return this._integration.model.integration.update({
      where: {
        ...(existing ? { id: existing.id } : { id }),
        organizationId: params.organizationId,
      },
      select: { id: true },
      data: {
        ...params,
        ...encryptedTokenFields,
        refreshNeeded: false,
        refreshError: null,
        refreshErrorAt: null,
        disabled: false,
        deletedAt: null,
      },
    });
  }

  setIntegrationProfile(id: string, profileId: string) {
    return this._integration.model.integration.update({
      where: { id },
      data: { profileId },
    });
  }

  private transferPosts(
    tx: Prisma.TransactionClient,
    where: { organizationId: string; integrationId: string }
  ) {
    return tx.post.findMany({
      where,
      select: {
        id: true,
        profileId: true,
        image: true,
        settings: true,
        state: true,
        releaseId: true,
        intervalInDays: true,
        publishDate: true,
        deletedAt: true,
        importedFromPlatform: true,
        recurringSourceId: true,
        submittedForOrderId: true,
        submittedForOrganizationId: true,
        lastMessageId: true,
      },
    });
  }

  // Legacy receipt IDs are opaque and settings can change after a send.
  // Attribute the remaining IDs to sibling channels without reading their
  // results. Never strand a reservation for a recipient removed by an edit.
  private async hasUnmatchedReceipts(
    tx: Prisma.TransactionClient,
    source: Pick<Integration, 'organizationId' | 'profileId'>,
    integrationId: string,
    provider: string,
    resolver: PostOperationTransfers,
    receipts: Map<string, PostOperationTransfer>
  ) {
    const scoped = await tx.postOperation.findMany({
      where: { ...source, id: { startsWith: resolver.prefix } },
      select: { id: true },
    });
    const unmatched = new Set(
      scoped.map(({ id }) => id).filter((id) => !receipts.has(id))
    );
    if (!unmatched.size) return false;

    const siblings = await tx.post.findMany({
      where: {
        ...source,
        integrationId: { not: integrationId },
        integration: { ...source, providerIdentifier: provider },
      },
      select: {
        id: true,
        integrationId: true,
        state: true,
        releaseId: true,
        settings: true,
      },
    });
    for (const sibling of siblings) {
      const keys = resolver.forPost(sibling, source, source);
      for (const key of keys || []) unmatched.delete(key.id);
      if (!unmatched.size) return false;
    }
    return true;
  }

  async transferChannel(input: {
    integrationId: string;
    sourceOrgId: string;
    sourceProfileId: string | null;
    targetOrgId: string;
    targetProfileId: string;
    userId: string;
    sourceProvider: string;
    sourceInternalId?: string;
    targetInternalId?: string;
    postOperationTransfers?: PostOperationTransfers;
    oneTimeToken?: boolean;
    channelLimit?: number;
  }) {
    const { integrationId, sourceOrgId, targetOrgId, userId, channelLimit } =
      input;
    const source = {
      organizationId: sourceOrgId,
      profileId: input.sourceProfileId,
    };
    const target = {
      organizationId: targetOrgId,
      profileId: input.targetProfileId,
    };
    const where = { organizationId: sourceOrgId, integrationId };
    const organization = { organizationId: targetOrgId };
    const changingOwner = sourceOrgId !== targetOrgId;
    const owners = changingOwner ? [sourceOrgId, targetOrgId] : [sourceOrgId];
    const movedScope = changingOwner ? target : { profileId: target.profileId };
    // Organization-wide subscriptions and tags remain valid for a profile move.
    const leaving = changingOwner ? {} : { profileId: { not: null } };
    try {
      return await this._transaction.model.$transaction(
        async (tx) => {
          // UserOrganization has a unique (userId, organizationId) key.
          if (
            !userId ||
            (await tx.userOrganization.count({
              where: {
                userId,
                organizationId: { in: owners },
                disabled: false,
                role: { in: ['ADMIN', 'SUPERADMIN'] },
                organization: { deletedAt: null },
                user: { activated: true, deletedAt: null },
              },
            })) !== owners.length
          )
            return { blocked: 'forbidden' as const };

          const channel = await tx.integration.findFirst({
            where: {
              ...source,
              id: integrationId,
              deletedAt: null,
              providerIdentifier: input.sourceProvider,
              internalId: input.sourceInternalId,
              ...(source.profileId
                ? {
                    clientProfile: {
                      organizationId: sourceOrgId,
                      deletedAt: null,
                    },
                  }
                : {}),
            },
            select: {
              internalId: true,
              rootInternalId: true,
              inBetweenSteps: true,
              refreshNeeded: true,
              postsSyncRunningSince: true,
              orderItems: { take: 1, select: { id: true } },
            },
          });
          if (!channel) return { blocked: 'integration_not_found' as const };
          if (
            !(await tx.profile.findFirst({
              where: {
                id: target.profileId,
                organizationId: targetOrgId,
                deletedAt: null,
              },
              select: { id: true },
            }))
          )
            return { blocked: 'profile_not_found' as const };
          const internalId = input.targetInternalId ?? channel.internalId;
          const changingKey = internalId !== channel.internalId;
          if (
            (changingOwner || changingKey) &&
            (await tx.integration.findUnique({
              where: {
                organizationId_internalId: {
                  ...organization,
                  internalId,
                },
              },
              select: { id: true },
            }))
          )
            return { blocked: 'duplicate' as const };
          if (
            changingOwner &&
            channelLimit !== undefined &&
            (await tx.integration.count({
              where: {
                ...organization,
                refreshNeeded: false,
                deletedAt: null,
                OR: [
                  { profileId: null },
                  { clientProfile: { deletedAt: null } },
                ],
              },
            })) >= channelLimit
          )
            return { blocked: 'channel_limit' as const };

          if (
            channel.inBetweenSteps ||
            channel.refreshNeeded ||
            channel.postsSyncRunningSince
          )
            return { blocked: 'transfer_busy' as const };
          if (
            input.oneTimeToken &&
            (await tx.integration.count({
              where: {
                id: { not: integrationId },
                organizationId: { in: owners },
                deletedAt: null,
                rootInternalId:
                  channel.rootInternalId || channel.internalId.split('_').pop(),
              },
            }))
          )
            return { blocked: 'shared_dependencies' as const };
          if (
            await tx.repostRule.count({
              where: {
                organizationId: sourceOrgId,
                deletedAt: null,
                OR: [
                  { sourceIntegrationId: integrationId },
                  { destinations: { some: { integrationId } } },
                  { destinationIntegrationIds: { has: integrationId } },
                ],
              },
            })
          )
            return { blocked: 'repost_rules' as const };

          // An empty integration list subscribes a webhook to every channel.
          // Do not silently broaden an existing subscription.
          if (
            await tx.webhooks.count({
              where: {
                organizationId: sourceOrgId,
                ...leaving,
                deletedAt: null,
                integrations: {
                  some: { integrationId },
                  every: { integrationId },
                },
              },
            })
          )
            return { blocked: 'shared_dependencies' as const };

          // An RSS feed, order or active sequence may be shared by channels
          // that stay behind. Never reassign another channel's work.
          if (
            (changingOwner && channel.orderItems.length) ||
            (await tx.autoPost.count({
              where: {
                organizationId: sourceOrgId,
                ...leaving,
                deletedAt: null,
                active: true,
                integrations: { contains: JSON.stringify(integrationId) },
              },
            }))
          )
            return { blocked: 'shared_dependencies' as const };
          if (
            await tx.flowExecution.count({
              where: {
                flow: where,
                status: { in: ['RUNNING', 'WAITING_POSTBACK'] },
              },
            })
          )
            return { blocked: 'transfer_busy' as const };

          const posts = await this.transferPosts(tx, where);
          if (
            posts.some(
              (post) =>
                (changingOwner &&
                  (post.submittedForOrderId ||
                    post.submittedForOrganizationId ||
                    post.lastMessageId)) ||
                (post.profileId && post.profileId !== source.profileId)
            )
          )
            return { blocked: 'shared_dependencies' as const };

          // Keep existing workflow handles. A post close to its scheduled or
          // recurring slot may already have been handed to the provider.
          const now = Date.now();
          const margin = 120_000;
          const busy = posts.some((post) => {
            if (post.deletedAt) return false;
            if (post.releaseId === 'missing') return true;
            const until = post.publishDate.getTime() - now;
            if (post.state === 'QUEUE') return until <= margin;
            if (post.state !== 'PUBLISHED' || !post.intervalInDays)
              return false;
            if (until > 0) return until <= margin;
            const period = post.intervalInDays * 86400000;
            const elapsed = -until % period;
            return Math.min(elapsed, period - elapsed) <= margin;
          });
          if (busy) return { blocked: 'transfer_busy' as const };
          // Queue locks never move. Only completed operations can follow
          // the post, using exactly the same keys as a retry at the destination.
          const receipts = new Map<string, PostOperationTransfer>();
          const deleted = (result: string) => {
            try {
              return JSON.parse(result)?.status === 'deleted';
            } catch {
              return false;
            }
          };
          for (const post of posts) {
            if (input.postOperationTransfers) {
              const operations = input.postOperationTransfers.forPost(
                { ...post, integrationId },
                source,
                target
              );
              if (!operations)
                return { blocked: 'shared_dependencies' as const };
              for (const operation of operations)
                receipts.set(operation.id, operation);
            }
            if (!post.releaseId) continue;
            const suffix = `:${post.id}:${post.releaseId}`;
            const id = `remote-delete:${sourceOrgId}:${
              post.profileId || ''
            }${suffix}`;
            receipts.set(id, {
              id,
              destinationId: `remote-delete:${targetOrgId}:${target.profileId}${suffix}`,
              isComplete: deleted,
            });
          }
          if (
            input.postOperationTransfers &&
            (await this.hasUnmatchedReceipts(
              tx,
              source,
              integrationId,
              input.sourceProvider,
              input.postOperationTransfers,
              receipts
            ))
          )
            return { blocked: 'transfer_busy' as const };
          const operations = [
            ...posts.map((post) => `queue:${post.id}`),
            ...receipts.keys(),
          ];
          const pending = await tx.postOperation.findMany({
            where: { organizationId: sourceOrgId, id: { in: operations } },
            select: { id: true, result: true },
          });
          for (const { id, result } of pending) {
            if (!result || !receipts.get(id)?.isComplete(result))
              return { blocked: 'transfer_busy' as const };
          }

          if (
            !(await copyChannelMedia(tx, integrationId, source, target, posts))
          )
            return { blocked: 'shared_dependencies' as const };

          for (const { id } of pending) {
            await tx.postOperation.update({
              where: { id, organizationId: sourceOrgId },
              data: { ...target, id: receipts.get(id)!.destinationId },
            });
          }

          await tx.tagsPosts.deleteMany({
            where: { post: where, tag: { orgId: sourceOrgId, ...leaving } },
          });
          await tx.integrationsWebhooks.deleteMany({
            where: {
              integrationId,
              integration: source,
              webhook: { organizationId: sourceOrgId, ...leaving },
            },
          });
          if (changingOwner) {
            // Revoke public access before changing ownership. Keep the original
            // audit records and webhook delivery history with their owner.
            const postScope = { organizationId: sourceOrgId, post: where };
            await tx.reviewLink.updateMany({
              where: { ...postScope, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            await tx.comments.updateMany({
              where: postScope,
              data: {
                ...organization,
                reviewLinkId: null,
                userId: null,
                displayName: null,
                guestName: null,
                guestEmail: null,
                guestIp: null,
                guestUserAgent: null,
              },
            });
            await tx.errors.updateMany({
              where: postScope,
              data: organization,
            });
            await tx.integrationAnalytics.updateMany({
              where,
              data: organization,
            });
            await tx.socialComments.updateMany({ where, data: organization });
            await tx.unmatchedComment.updateMany({ where, data: organization });
            await tx.ignoredMedia.updateMany({ where, data: organization });
            await tx.pendingPostback.updateMany({ where, data: organization });
            await tx.plugs.updateMany({ where, data: organization });

            const departure = {
              integrationId,
              sourceOrganizationId: sourceOrgId,
            };
            await tx.integrationTransfer.upsert({
              where: { integrationId_sourceOrganizationId: departure },
              create: departure,
              update: { createdAt: new Date() },
            });
          }
          await tx.post.updateMany({ where, data: movedScope });
          await tx.postMetricSnapshot.updateMany({
            where,
            data: {
              ...movedScope,
              scopeKey: JSON.stringify([targetOrgId, target.profileId]),
            },
          });
          await tx.statusEvent.updateMany({ where, data: movedScope });
          await tx.flow.updateMany({ where, data: movedScope });
          return tx.integration.update({
            where: { ...source, id: integrationId, deletedAt: null },
            data: {
              ...movedScope,
              ...(changingOwner ? { customerId: null } : {}),
              ...(changingKey
                ? { internalId, rootInternalId: internalId.split('_').pop() }
                : {}),
            },
            select: { id: true },
          });
        },
        { isolationLevel: 'Serializable', timeout: 30_000 }
      );
    } catch (error) {
      if (
        ['P2002', 'P2025', 'P2034'].includes((error as { code?: string }).code)
      )
        return { blocked: 'transfer_conflict' as const };
      throw error;
    }
  }

  async markRefreshNeeded(
    org: string,
    id: string,
    reason?: string
  ): Promise<boolean> {
    const { count } = await this._integration.model.integration.updateMany({
      where: {
        id,
        organizationId: org,
        refreshNeeded: false,
      },
      data: {
        refreshNeeded: true,
        refreshError: reason ?? null,
        refreshErrorAt: new Date(),
      },
    });
    return count > 0;
  }

  async createOrUpdateIntegration(
    additionalSettings:
      | {
          title: string;
          description: string;
          type: 'checkbox' | 'text' | 'textarea';
          value: any;
          regex?: string;
        }[]
      | undefined,
    oneTimeToken: boolean,
    org: string,
    name: string,
    picture: string | undefined,
    type: 'article' | 'social',
    providerAccountId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn = 999999999,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string,
    profileId?: string
  ) {
    const encToken = this.shouldEncryptTokens
      ? encryptIntegrationToken(this._encryption, token)
      : token;
    const encRefreshToken = this.shouldEncryptTokens
      ? encryptIntegrationToken(this._encryption, refreshToken)
      : refreshToken;
    const tokenEncrypted = this.shouldEncryptTokens;

    const postTimes = timezone
      ? {
          postingTimes: JSON.stringify([
            { time: 560 - timezone },
            { time: 850 - timezone },
            { time: 1140 - timezone },
          ]),
        }
      : {};
    // Facebook returns the same user ID across profiles until an Instagram account is selected.
    const pendingInstagram =
      provider === 'instagram' &&
      isBetweenSteps &&
      /^\d+$/.test(providerAccountId);
    const internalId = pendingInstagram
      ? `pending_instagram_${profileId || 'none'}_${providerAccountId}`
      : providerAccountId;
    const upsert = await this._integration.model.integration.upsert({
      where: {
        organizationId_internalId: {
          internalId,
          organizationId: org,
        },
      },
      create: {
        type: type as any,
        name,
        providerIdentifier: provider,
        token: encToken,
        profile: username,
        ...(picture ? { picture } : {}),
        inBetweenSteps: isBetweenSteps,
        refreshToken: encRefreshToken,
        tokenEncrypted,
        ...(expiresIn
          ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
          : {}),
        internalId,
        ...postTimes,
        organizationId: org,
        refreshNeeded: false,
        refreshError: null,
        refreshErrorAt: null,
        rootInternalId: internalId.split('_').pop(),
        ...(customInstanceDetails ? { customInstanceDetails } : {}),
        ...(profileId ? { profileId } : {}),
        additionalSettings: additionalSettings
          ? JSON.stringify(additionalSettings)
          : '[]',
      },
      update: {
        ...(additionalSettings
          ? { additionalSettings: JSON.stringify(additionalSettings) }
          : {}),
        ...(customInstanceDetails ? { customInstanceDetails } : {}),
        type: type as any,
        ...(!refresh || pendingInstagram
          ? {
              inBetweenSteps: isBetweenSteps,
            }
          : {}),
        ...(picture ? { picture } : {}),
        profile: username,
        providerIdentifier: provider,
        token: encToken,
        ...(refreshToken ? { refreshToken: encRefreshToken } : {}),
        tokenEncrypted,
        ...(expiresIn
          ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
          : {}),
        internalId,
        organizationId: org,
        deletedAt: null,
        refreshNeeded: false,
        refreshError: null,
        refreshErrorAt: null,
      },
    });

    if (oneTimeToken) {
      const rootId =
        (
          await this._integration.model.integration.findFirst({
            where: {
              organizationId: org,
              internalId: internalId,
            },
          })
        )?.rootInternalId || internalId.split('_').pop()!;

      await this._integration.model.integration.updateMany({
        where: {
          id: {
            not: upsert.id,
          },
          rootInternalId: rootId,
          organizationId: org,
          ...(profileId ? { profileId } : {}),
        },
        data: {
          token: encToken,
          ...(refreshToken ? { refreshToken: encRefreshToken } : {}),
          tokenEncrypted,
          refreshNeeded: false,
          refreshError: null,
          refreshErrorAt: null,
          ...(expiresIn
            ? { tokenExpiration: new Date(Date.now() + expiresIn * 1000) }
            : {}),
        },
      });
    }

    return upsert;
  }

  needsToBeRefreshed() {
    return this._integration.model.integration.findMany({
      where: {
        tokenExpiration: {
          lte: dayjs().add(1, 'day').toDate(),
        },
        inBetweenSteps: false,
        deletedAt: null,
        refreshNeeded: false,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
    });
  }

  async setBetweenRefreshSteps(id: string) {
    return this._integration.model.integration.update({
      where: {
        id,
      },
      data: {
        inBetweenSteps: true,
      },
    });
  }
  // Only the attempt that flips the flag reports it, so parallel failed
  // refreshes of an already flagged channel do not notify again
  async refreshNeeded(org: string, id: string) {
    const { count } = await this._integration.model.integration.updateMany({
      where: {
        id,
        organizationId: org,
        refreshNeeded: false,
      },
      data: {
        refreshNeeded: true,
      },
    });

    return count === 1;
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
      },
      data: {
        ...(name ? { name } : {}),
        ...(url ? { picture: url } : {}),
      },
    });
  }

  getIntegrationById(org: string, id: string, profileId?: string) {
    return this._integration.model.integration.findFirst({
      where: {
        organizationId: org,
        id,
        deletedAt: null,
        AND: [
          { OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }] },
          ...(profileId ? [{ OR: [{ profileId }, { profileId: null }] }] : []),
        ],
      },
    });
  }

  getIntegrationsByInternalId(internalId: string) {
    return this._integration.model.integration.findMany({
      where: {
        internalId,
        deletedAt: null,
        disabled: false,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
    });
  }

  findActiveByOrgAndInternalIdWithProfile(org: string, internalId: string) {
    return this._integration.model.integration.findFirst({
      where: {
        organizationId: org,
        internalId,
        deletedAt: null,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
      include: {
        clientProfile: {
          select: { id: true, name: true },
        },
      },
    });
  }

  async getIntegrationForOrder(
    id: string,
    order: string,
    user: string,
    org: string
  ) {
    const integration = await this._posts.model.post.findFirst({
      where: {
        integrationId: id,
        submittedForOrder: {
          id: order,
          messageGroup: {
            OR: [
              { sellerId: user },
              { buyerId: user },
              { buyerOrganizationId: org },
            ],
          },
        },
      },
      select: {
        integration: {
          select: {
            id: true,
            name: true,
            picture: true,
            inBetweenSteps: true,
            providerIdentifier: true,
          },
        },
      },
    });

    return integration?.integration;
  }

  async updateOnCustomerName(org: string, id: string, name: string) {
    const customer = !name
      ? undefined
      : (await this._customers.model.customer.findFirst({
          where: {
            orgId: org,
            name,
            deletedAt: null,
          },
        })) ||
        (await this._customers.model.customer.create({
          data: {
            name,
            orgId: org,
          },
        }));

    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customer: !customer
          ? { disconnect: true }
          : {
              connect: {
                id: customer.id,
              },
            },
      },
    });
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: !group
        ? {
            customer: {
              disconnect: true,
            },
          }
        : {
            customer: {
              connect: {
                id: group,
                orgId: org,
                deletedAt: null,
              },
            },
          },
    });
  }

  customers(orgId: string) {
    return this._customers.model.customer.findMany({
      where: {
        orgId,
        deletedAt: null,
      },
    });
  }

  getIntegrationsList(org: string, profileId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        AND: [
          { OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }] },
          ...(profileId ? [{ OR: [{ profileId }, { profileId: null }] }] : []),
        ],
      },
      include: {
        customer: true,
      },
    });
  }

  getProblemChannels(org: string, profileId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        OR: [{ refreshNeeded: true }, { disabled: true }],
        AND: [
          { OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }] },
        ],
        ...(profileId ? { profileId } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        providerIdentifier: true,
        internalId: true,
        picture: true,
        refreshNeeded: true,
        disabled: true,
        refreshError: true,
        refreshErrorAt: true,
        clientProfile: { select: { id: true, name: true } },
      },
    });
  }

  async disableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: true,
      },
    });
  }

  async enableChannel(org: string, id: string) {
    await this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        disabled: false,
      },
    });
  }

  getPostsForChannel(org: string, id: string) {
    return this._posts.model.post.groupBy({
      by: ['group'],
      where: {
        organizationId: org,
        integrationId: id,
        deletedAt: null,
      },
    });
  }

  deleteChannel(org: string, id: string) {
    return this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  async checkForDeletedOnceAndUpdate(org: string, page: string) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        internalId: page,
        OR: [
          { deletedAt: { not: null } },
          { clientProfile: { deletedAt: { not: null } } },
        ],
      },
      data: {
        internalId: makeId(10),
      },
    });
  }

  async disableIntegrations(org: string, totalChannels: number) {
    const getChannels = await this._integration.model.integration.findMany({
      where: {
        organizationId: org,
        disabled: false,
        deletedAt: null,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
      take: totalChannels,
      select: {
        id: true,
      },
    });

    for (const channel of getChannels) {
      await this._integration.model.integration.update({
        where: {
          id: channel.id,
        },
        data: {
          disabled: true,
        },
      });
    }
  }

  getPlugsByIntegrationId(org: string, id: string) {
    return this._plugs.model.plugs.findMany({
      where: {
        organizationId: org,
        integrationId: id,
      },
    });
  }

  createOrUpdatePlug(org: string, integrationId: string, body: PlugDto) {
    return this._plugs.model.plugs.upsert({
      where: {
        organizationId: org,
        plugFunction_integrationId: {
          integrationId,
          plugFunction: body.func,
        },
      },
      create: {
        integrationId,
        organizationId: org,
        plugFunction: body.func,
        data: JSON.stringify(body.fields),
        activated: true,
      },
      update: {
        data: JSON.stringify(body.fields),
      },
      select: {
        activated: true,
      },
    });
  }

  changePlugActivation(orgId: string, plugId: string, status: boolean) {
    return this._plugs.model.plugs.update({
      where: {
        organizationId: orgId,
        id: plugId,
      },
      data: {
        activated: !!status,
      },
    });
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.findMany({
      where: {
        integrationId,
        methodName,
        value: {
          in: id,
        },
      },
    });
  }

  async saveExisingData(
    methodName: string,
    integrationId: string,
    value: string[]
  ) {
    return this._exisingPlugData.model.exisingPlugData.createMany({
      data: value.map((p) => ({
        integrationId,
        methodName,
        value: p,
      })),
    });
  }

  async getPostingTimes(orgId: string, integrationsId?: string) {
    return this._integration.model.integration.findMany({
      where: {
        ...(integrationsId ? { id: integrationsId } : {}),
        organizationId: orgId,
        disabled: false,
        deletedAt: null,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
      select: {
        postingTimes: true,
      },
    });
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integration.model.integration.update({
      select: {
        id: true,
      },
      where: {
        id,
        organizationId: org,
      },
      data: {
        customName: name.trim() || null,
      },
    });
  }

  disconnectChannel(org: string, id: string) {
    return this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        refreshNeeded: true,
      },
    });
  }

  getIntegrationByInternalId(org: string, internalId: string) {
    return this._integration.model.integration.findFirst({
      where: {
        organizationId: org,
        internalId,
        deletedAt: null,
      },
    });
  }

  async migrateIntegration(
    org: string,
    id: string,
    internalId: string,
    providerIdentifier: string,
    rootInternalId: string
  ) {
    // A soft-deleted channel can still hold the target internalId
    // (deleteChannel keeps it): rename it out of the way like updateIntegration
    // does, otherwise the organizationId_internalId unique constraint rejects
    // the migration. Live channels are rejected by the service before this.
    const existing = await this._integration.model.integration.findUnique({
      where: {
        organizationId_internalId: {
          organizationId: org,
          internalId,
        },
      },
    });

    if (existing && existing.deletedAt) {
      await this._integration.model.integration.update({
        where: {
          id: existing.id,
        },
        data: {
          internalId: `deleted_${internalId}_${makeId(10)}`,
        },
      });
    }

    return this._integration.model.integration.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        internalId,
        providerIdentifier,
        rootInternalId,
      },
    });
  }

  getCustomerByName(orgId: string, name: string) {
    return this._customers.model.customer.findFirst({
      where: {
        orgId,
        name,
        deletedAt: null,
      },
    });
  }

  updateCustomerName(orgId: string, id: string, name: string) {
    return this._customers.model.customer.update({
      where: {
        id,
        orgId,
      },
      data: {
        name,
      },
    });
  }

  private async latestPostsFor(
    org: string,
    state: 'PUBLISHED' | 'ERROR',
    field: 'publishDate' | 'updatedAt',
    options: { topLevelOnly: boolean; includeDeleted: boolean },
    groups: { integrationId: string; date: Date | null }[]
  ) {
    const matches = groups.filter((group) => group.date);

    if (!matches.length) {
      return [];
    }

    return this._posts.model.post.findMany({
      where: {
        organizationId: org,
        state,
        ...(options.includeDeleted ? {} : { deletedAt: null }),
        ...(options.topLevelOnly ? { parentPostId: null } : {}),
        OR: matches.map(
          (group) =>
            ({
              integrationId: group.integrationId,
              [field]: group.date,
            } as Prisma.PostWhereInput)
        ),
      },
      orderBy: {
        id: 'asc',
      },
      select: {
        id: true,
        integrationId: true,
        publishDate: true,
        updatedAt: true,
        releaseURL: true,
        error: true,
      },
    });
  }

  private firstPerIntegration<T extends { integrationId: string }>(posts: T[]) {
    const byIntegration = new Map<string, T>();

    for (const post of posts) {
      if (!byIntegration.has(post.integrationId)) {
        byIntegration.set(post.integrationId, post);
      }
    }

    return byIntegration;
  }

  async getChannelHealth(org: string, includeDeleted = false) {
    const [integrations, lastPublished, lastErrored] = await Promise.all([
      this._integration.model.integration.findMany({
        where: {
          organizationId: org,
        },
        orderBy: {
          createdAt: 'asc',
        },
        select: {
          id: true,
          internalId: true,
          name: true,
          providerIdentifier: true,
          type: true,
          disabled: true,
          refreshNeeded: true,
          inBetweenSteps: true,
          tokenExpiration: true,
          deletedAt: true,
          createdAt: true,
          updatedAt: true,
          customer: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'PUBLISHED',
          ...(includeDeleted ? {} : { deletedAt: null }),
          parentPostId: null,
        },
        _max: { publishDate: true },
      }),
      this._posts.model.post.groupBy({
        by: ['integrationId'],
        where: {
          organizationId: org,
          state: 'ERROR',
          ...(includeDeleted ? {} : { deletedAt: null }),
        },
        _max: { updatedAt: true },
      }),
    ]);

    const [publishedPosts, erroredPosts] = await Promise.all([
      this.latestPostsFor(
        org,
        'PUBLISHED',
        'publishDate',
        { topLevelOnly: true, includeDeleted },
        lastPublished.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.publishDate,
        }))
      ),
      this.latestPostsFor(
        org,
        'ERROR',
        'updatedAt',
        { topLevelOnly: false, includeDeleted },
        lastErrored.map((group) => ({
          integrationId: group.integrationId,
          date: group._max.updatedAt,
        }))
      ),
    ]);

    const publishedByIntegration = this.firstPerIntegration(publishedPosts);
    const erroredByIntegration = this.firstPerIntegration(erroredPosts);

    return integrations.map((integration) => {
      const published = publishedByIntegration.get(integration.id);
      const errored = erroredByIntegration.get(integration.id);

      return {
        ...integration,
        lastPublishedAt: published?.publishDate || null,
        lastPublishedPostId: published?.id || null,
        lastPublishedUrl: published?.releaseURL || null,
        lastErrorAt: errored?.updatedAt || null,
        lastErrorPostId: errored?.id || null,
        lastError: errored?.error || null,
      };
    });
  }

  async deleteIntegrationsForAccount(org: string) {
    const hash = (value: string) =>
      createHash('md5').update(value).digest('hex');

    await this._posts.model.post.updateMany({
      where: {
        organizationId: org,
        deletedAt: null,
      },
      data: {
        deletedAt: new Date(),
      },
    });

    const integrations = await this._integration.model.integration.findMany({
      where: {
        organizationId: org,
      },
    });

    // md5 is deterministic, so a hashed rootInternalId can still be matched
    // by checkPreviousConnections when the same channel is connected again
    // from a new account.
    for (const integration of integrations) {
      await this._integration.model.integration.update({
        where: {
          id: integration.id,
        },
        data: {
          name: hash(integration.name),
          internalId: hash(integration.internalId),
          rootInternalId: integration.rootInternalId
            ? hash(integration.rootInternalId)
            : null,
          token: hash(integration.token),
          refreshToken: integration.refreshToken
            ? hash(integration.refreshToken)
            : null,
          profile: integration.profile ? hash(integration.profile) : null,
          customInstanceDetails: integration.customInstanceDetails
            ? hash(integration.customInstanceDetails)
            : null,
          picture: null,
          deletedAt: integration.deletedAt || new Date(),
        },
      });
    }
  }

  enableAllIntegrations(org: string) {
    return this._integration.model.integration.updateMany({
      where: {
        organizationId: org,
        disabled: true,
        deletedAt: null,
      },
      data: {
        disabled: false,
      },
    });
  }
}
