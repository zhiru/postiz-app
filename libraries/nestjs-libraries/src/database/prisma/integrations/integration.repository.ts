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
          where: { id, organizationId: params.organizationId, profileId: params.profileId },
          select: { rootInternalId: true, refreshToken: true, tokenExpiration: true },
        })
      : null;
    params = {
      ...params,
      ...(fresh?.rootInternalId ? { rootInternalId: fresh.rootInternalId } : {}),
      ...(fresh?.refreshToken ? { refreshToken: fresh.refreshToken } : {}),
      ...(fresh?.tokenExpiration ? { tokenExpiration: fresh.tokenExpiration } : {}),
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

  // Move o canal e tudo que e escopado por perfil e ligado a ele, numa unica
  // transacao. Midias, tags, webhooks e sets sao compartilhados entre canais
  // e ficam no perfil de origem.
  async transferToProfile(org: string, id: string, profileId: string) {
    return this._transaction.model.$transaction(async (tx) => {
      const profile = await tx.profile.findFirst({
        where: { id: profileId, organizationId: org, deletedAt: null },
        select: { id: true },
      });
      if (!profile) {
        return { blocked: 'profile_not_found' as const };
      }
      // Regras de repost resolvem credenciais por rule.profileId; mover so o canal as deixaria incoerentes.
      const repostRules = await tx.repostRule.count({
        where: {
          organizationId: org,
          deletedAt: null,
          OR: [
            { sourceIntegrationId: id },
            { destinations: { some: { integrationId: id } } },
          ],
        },
      });
      if (repostRules > 0) {
        return { blocked: 'repost_rules' as const };
      }
      const where = { organizationId: org, integrationId: id };
      const data = { profileId };
      await tx.post.updateMany({ where, data });
      await tx.postMetricSnapshot.updateMany({ where, data });
      await tx.statusEvent.updateMany({ where, data });
      await tx.flow.updateMany({ where, data });
      const integration = await tx.integration.update({
        select: { id: true },
        where: { id, organizationId: org },
        data,
      });
      return { id: integration.id };
    });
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
      provider === 'instagram' && isBetweenSteps && /^\d+$/.test(providerAccountId);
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
