import type { TransferDestination } from '@gitroom/nestjs-libraries/dtos/integrations/integration.profile.dto';
import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { IntegrationRepository } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import {
  AnalyticsData,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { Integration, Organization } from '@prisma/client';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import dayjs from 'dayjs';
import { createHash } from 'crypto';
import { ProviderAccountDto } from '@gitroom/nestjs-libraries/dtos/integrations/connect.accounts.dto';
import { timer } from '@gitroom/helpers/utils/timer';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  RefreshToken,
  NotEnoughScopes,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import { difference, uniq, uniqBy } from 'lodash';
import utc from 'dayjs/plugin/utc';
import { AutopostRepository } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { TemporalService } from 'nestjs-temporal-core';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { decryptIntegrationToken } from '@gitroom/nestjs-libraries/crypto/integration-token.helper';
import { StatusEventService } from '@gitroom/nestjs-libraries/database/prisma/status/status-event.service';
import { MetaSystemUserService } from '@gitroom/nestjs-libraries/integrations/meta-system-user.service';

dayjs.extend(utc);

@Injectable()
export class IntegrationService {
  private storage = UploadFactory.createStorage();

  constructor(
    private _integrationRepository: IntegrationRepository,
    private _autopostsRepository: AutopostRepository,
    private _integrationManager: IntegrationManager,
    private _notificationService: NotificationService,
    @Inject(forwardRef(() => RefreshIntegrationService))
    private _refreshIntegrationService: RefreshIntegrationService,
    private _temporalService: TemporalService,
    private _encryption: EncryptionService,
    private _statusEventService: StatusEventService,
    private _metaSystemUser: MetaSystemUserService
  ) {}

  async changeActiveCron(orgId: string) {
    const data = await this._autopostsRepository.getAutoposts(orgId);

    for (const item of data.filter((f) => f.active)) {
      try {
        await this._temporalService.terminateWorkflow(`autopost-${item.id}`);
      } catch (err) {}
    }

    return true;
  }

  getMentions(platform: string, q: string) {
    return this._integrationRepository.getMentions(platform, q);
  }

  insertMentions(
    platform: string,
    mentions: { name: string; username: string; image: string }[]
  ) {
    return this._integrationRepository.insertMentions(platform, mentions);
  }

  async setTimes(
    orgId: string,
    integrationId: string,
    times: IntegrationTimeDto
  ) {
    return this._integrationRepository.setTimes(orgId, integrationId, times);
  }

  updateProviderSettings(org: string, id: string, additionalSettings: string) {
    return this._integrationRepository.updateProviderSettings(
      org,
      id,
      additionalSettings
    );
  }

  checkPreviousConnections(org: string, id: string) {
    return this._integrationRepository.checkPreviousConnections(org, id);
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
    internalId: string,
    provider: string,
    token: string,
    refreshToken = '',
    expiresIn?: number,
    username?: string,
    isBetweenSteps = false,
    refresh?: string,
    timezone?: number,
    customInstanceDetails?: string,
    profileId?: string
  ) {
    let uploadedPicture: string | undefined;
    if (picture) {
      if (
        picture.indexOf('imagedelivery.net') > -1 ||
        picture.startsWith('/icons/')
      ) {
        uploadedPicture = picture;
      } else {
        try {
          uploadedPicture = await this.storage.uploadSimple(picture);
        } catch (err) {
          // Avatar e cosmetico: uma falha de storage (ex.: credencial R2 errada)
          // NAO pode derrubar a conexao do canal — o OAuth ja deu certo. Mantem a
          // URL original do provider (publica e utilizavel).
          console.error(
            `[integration] falha ao subir avatar na conexao (mantendo original): ${
              (err as Error)?.name || 'Error'
            }: ${(err as Error)?.message || 'sem detalhe'}`
          );
          uploadedPicture = picture;
        }
      }
    }

    return this._integrationRepository.createOrUpdateIntegration(
      additionalSettings,
      oneTimeToken,
      org,
      name,
      uploadedPicture,
      type,
      internalId,
      provider,
      token,
      refreshToken,
      expiresIn,
      username,
      isBetweenSteps,
      refresh,
      timezone,
      customInstanceDetails,
      profileId
    );
  }

  setIntegrationProfile(id: string, profileId: string) {
    return this._integrationRepository.setIntegrationProfile(id, profileId);
  }

  updateIntegrationGroup(org: string, id: string, group: string) {
    return this._integrationRepository.updateIntegrationGroup(org, id, group);
  }

  updateOnCustomerName(org: string, id: string, name: string) {
    return this._integrationRepository.updateOnCustomerName(org, id, name);
  }

  getIntegrationsList(org: string, profileId?: string) {
    return this._integrationRepository.getIntegrationsList(org, profileId);
  }

  needsPageSelection(
    integration: Pick<
      Integration,
      'inBetweenSteps' | 'internalId' | 'rootInternalId'
    >,
    provider: SocialProvider
  ) {
    return (
      !!provider?.pageRequiredToPost &&
      (integration.inBetweenSteps ||
        (!!integration.rootInternalId &&
          integration.internalId === integration.rootInternalId &&
          !provider.isPageId?.(integration.internalId)))
    );
  }

  getIntegrationForOrder(id: string, order: string, user: string, org: string) {
    return this._integrationRepository.getIntegrationForOrder(
      id,
      order,
      user,
      org
    );
  }

  updateNameAndUrl(id: string, name: string, url: string) {
    return this._integrationRepository.updateNameAndUrl(id, name, url);
  }

  getIntegrationById(org: string, id: string, profileId?: string) {
    return this._integrationRepository.getIntegrationById(org, id, profileId);
  }

  getIntegrationsByInternalId(internalId: string) {
    return this._integrationRepository.getIntegrationsByInternalId(internalId);
  }

  async refreshToken(
    provider: SocialProvider,
    refresh: string,
    organizationId?: string,
    profileId?: string | null
  ) {
    try {
      // Resolve credenciais por workspace antes do refresh — refresh_token
      // foi emitido pelo client do workspace e tem que ser refrescado com o
      // mesmo client_id/secret. Sem isso o Google rejeita com invalid_grant
      // e a integracao entra em loop de "precisa reconectar".
      let clientInformation;
      if (organizationId) {
        const dbCredentials =
          await this._integrationManager.getProviderCredentials(
            provider.identifier,
            organizationId,
            profileId || undefined
          );
        if (dbCredentials) {
          clientInformation = {
            client_id: dbCredentials.clientId || '',
            client_secret: dbCredentials.clientSecret || '',
            instanceUrl: dbCredentials.instanceUrl || '',
          };
        }
      }

      const { refreshToken, accessToken, expiresIn } =
        await provider.refreshToken(refresh, clientInformation);

      if (!refreshToken || !accessToken || !expiresIn) {
        return false;
      }

      return { refreshToken, accessToken, expiresIn };
    } catch (e) {
      return false;
    }
  }

  async disconnectChannel(
    orgId: string,
    integration: Integration,
    reason?: string
  ) {
    const transitioned = await this._integrationRepository.markRefreshNeeded(
      orgId,
      integration.id,
      reason
    );
    if (transitioned) {
      await this.informAboutRefreshError(orgId, integration);
      // Histórico (fail-soft): registra a queda no log só na transição real
      // (o gate `transitioned` evita duplicar quando vários call-sites atingem
      // a mesma integration). `reason` já vem sanitizado (name+message).
      await this._statusEventService.record({
        organizationId: orgId,
        type: 'CHANNEL_DISCONNECT',
        severity: 'CRITICAL',
        message: reason ?? null,
        profileId: integration.profileId ?? null,
        integrationId: integration.id,
        channelName: integration.name,
        channelPicture: integration.picture ?? null,
        providerIdentifier: integration.providerIdentifier,
      });
    }
  }

  async informAboutRefreshError(
    orgId: string,
    integration: Integration,
    cause?: string
  ) {
    await this._notificationService.inAppNotification(
      orgId,
      {
        subjectKey: 'notif_channel_refresh_failed_subject',
        messageKey: 'notif_channel_refresh_failed',
        dedupeKey: `refresh:${integration.id}:${new Date()
          .toISOString()
          .slice(0, 10)}`,
        params: {
          name: integration.name,
          provider: integration.providerIdentifier,
          url: `${process.env.FRONTEND_URL}/launches`,
        },
        profileId: integration.profileId ?? null,
      },
      true,
      false,
      'info'
    );
  }

  async refreshNeeded(org: string, id: string) {
    return this._integrationRepository.refreshNeeded(org, id);
  }

  async setBetweenRefreshSteps(id: string) {
    return this._integrationRepository.setBetweenRefreshSteps(id);
  }

  saveRefreshedTokens(
    integration: Integration,
    oneTimeToken: boolean,
    credentials: {
      accessToken: string;
      refreshToken?: string;
      expiresIn?: number;
    }
  ) {
    return this._integrationRepository.saveRefreshedTokens(
      integration,
      oneTimeToken,
      credentials
    );
  }

  async refreshTokens() {
    const integrations = await this._integrationRepository.needsToBeRefreshed();
    for (const integration of integrations) {
      try {
        const provider = this._integrationManager.getSocialIntegration(
          integration.providerIdentifier
        );

        const data = await this.refreshToken(
          provider,
          decryptIntegrationToken(this._encryption, integration.refreshToken),
          integration.organizationId,
          integration.profileId
        );

        if (!data) {
          // Self-heal Meta: com token de Usuario do Sistema configurado,
          // re-deriva o Page Access Token (FB/IG via Facebook Login) e
          // persiste sem desconectar.
          const healed = await this._metaSystemUser.resolveHealedToken(
            integration,
            provider
          );
          if (healed) {
            await this.saveRefreshedTokens(
              integration,
              !!provider.oneTimeToken,
              healed
            );
            continue;
          }

          if (provider.noNativeRefresh) {
            // FB/IG (Facebook Login) nao tem refresh nativo: o stub retorna
            // vazio SEMPRE. Sem System User token nao ha como renovar em
            // lote — mas o Page Access Token pode continuar valido (a
            // expiracao registrada e sintetica). Desconectar aqui era falso
            // positivo que derrubava canal saudavel na janela de expiracao.
            // A morte real do token e detectada e tratada no post-time
            // (RefreshIntegrationService.refreshProcess).
            continue;
          }

          // Nao conseguiu renovar: marca desconectado + notifica uma vez.
          // `continue` (NAO `return`) para nao abortar o lote inteiro por causa
          // de um unico canal quebrado.
          await this.disconnectChannel(
            integration.organizationId,
            integration,
            'Automatic token refresh failed'
          );
          continue;
        }

        await this.saveRefreshedTokens(
          integration,
          !!provider.oneTimeToken,
          data
        );
      } catch (err) {
        // Erro inesperado (ex.: provider desconhecido, decrypt falhou) nao pode
        // derrubar o refresh dos demais canais. Loga SOMENTE name+message, nunca
        // o objeto cru (pode carregar corpo de requisicao com refresh_token).
        console.error(
          `[refresh-tokens] integration=${integration.id} org=${
            integration.organizationId
          } falhou: ${(err as Error)?.name || 'Error'}: ${
            (err as Error)?.message || 'sem detalhe'
          }`
        );
      }
    }
  }

  async validateIntegrationProfile(
    orgId: string,
    integrationId: string,
    profileId?: string,
    opts?: { requireProfile?: boolean }
  ) {
    if (!profileId) {
      // Org USER sempre opera com perfil resolvido; sem ele, negar em vez de
      // degradar para escopo org-wide. Admins e chaves de org passam.
      if (opts?.requireProfile) {
        throw new Error('Profile context required for this operation');
      }
      return;
    }
    const integration = await this._integrationRepository.getIntegrationById(
      orgId,
      integrationId
    );
    if (!integration) {
      throw new Error('Integration not found');
    }
    if (integration.profileId && integration.profileId !== profileId) {
      throw new Error('Integration does not belong to this profile');
    }
  }

  resolveTransferredChannel(
    sourceOrganizationId: string,
    integrationId?: string,
    postId?: string
  ) {
    return this._integrationRepository.resolveTransferredChannel(
      sourceOrganizationId,
      integrationId,
      postId
    );
  }

  private async transferSource(org: string, id: string) {
    const channel = await this._integrationRepository.getIntegrationById(
      org,
      id
    );
    if (!channel) {
      throw new HttpException('integration_not_found', HttpStatus.NOT_FOUND);
    }
    return channel;
  }

  private async manageableDestinations(org: string, userId: string) {
    if (!userId) throw new HttpException('forbidden', HttpStatus.FORBIDDEN);
    const destinations = await this._integrationRepository.transferDestinations(
      userId
    );
    if (!destinations.some((d) => d.id === org)) {
      throw new HttpException('forbidden', HttpStatus.FORBIDDEN);
    }
    return destinations;
  }

  async transferDestinations(
    org: string,
    id: string,
    userId: string
  ): Promise<TransferDestination[]> {
    const destinations = await this.manageableDestinations(org, userId);
    await this.transferSource(org, id);
    return destinations.filter((d) => d.profiles.length > 0);
  }

  private async checkTransferCredentials(
    integration: Integration,
    sourceOrgId: string,
    targetOrgId: string,
    targetProfileId: string
  ) {
    // Use exactly the credential resolution used by refresh. A refresh token
    // cannot be safely moved to another OAuth client or provider instance.
    const [source, target] = await Promise.all([
      this._integrationManager.getProviderCredentials(
        integration.providerIdentifier,
        sourceOrgId,
        integration.profileId || undefined
      ),
      this._integrationManager.getProviderCredentials(
        integration.providerIdentifier,
        targetOrgId,
        targetProfileId
      ),
    ]);
    if (
      ['clientId', 'clientSecret', 'instanceUrl'].some(
        (key) => (source?.[key] || '') !== (target?.[key] || '')
      )
    ) {
      throw new HttpException('incompatible_credentials', HttpStatus.CONFLICT);
    }
  }

  async transferChannel(
    input: {
      userId: string;
      integrationId: string;
      sourceOrgId: string;
      targetOrgId: string;
      targetProfileId: string;
    },
    getChannelLimit: (orgId: string) => Promise<number | undefined>
  ) {
    const { sourceOrgId, targetOrgId, targetProfileId, integrationId, userId } =
      input;
    const destinations = await this.manageableDestinations(sourceOrgId, userId);
    const changingOwner = sourceOrgId !== targetOrgId;
    const destination = destinations.find((d) => d.id === targetOrgId);
    if (!destination?.profiles.some((p) => p.id === targetProfileId)) {
      if (!changingOwner) {
        throw new HttpException('profile_not_found', HttpStatus.NOT_FOUND);
      }
      throw new HttpException('forbidden', HttpStatus.FORBIDDEN);
    }

    const integration = await this.transferSource(sourceOrgId, integrationId);
    if (!changingOwner && integration.profileId === targetProfileId) {
      throw new HttpException(
        'Channel already belongs to this profile',
        HttpStatus.BAD_REQUEST
      );
    }
    await this.checkTransferCredentials(
      integration,
      sourceOrgId,
      targetOrgId,
      targetProfileId
    );
    const provider = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    let targetInternalId: string | undefined;
    if (provider?.getTransferInternalId) {
      try {
        targetInternalId = provider.getTransferInternalId(
          decryptIntegrationToken(this._encryption, integration.token),
          targetProfileId
        );
      } catch {
        throw new HttpException(
          'incompatible_credentials',
          HttpStatus.CONFLICT
        );
      }
    }
    const result = await this._integrationRepository.transferChannel({
      ...input,
      sourceProfileId: integration.profileId,
      sourceProvider: integration.providerIdentifier,
      sourceInternalId: integration.internalId,
      targetInternalId,
      postOperationTransfers: provider?.postOperationTransfers,
      oneTimeToken: !!provider?.oneTimeToken,
      channelLimit: changingOwner
        ? await getChannelLimit(targetOrgId)
        : undefined,
    });
    if ('blocked' in result) {
      const { blocked } = result;
      const status =
        blocked === 'forbidden'
          ? HttpStatus.FORBIDDEN
          : blocked === 'integration_not_found' ||
            blocked === 'profile_not_found'
          ? HttpStatus.NOT_FOUND
          : HttpStatus.CONFLICT;
      throw new HttpException(blocked, status);
    }
    return result;
  }

  async disableChannel(org: string, id: string) {
    return this._integrationRepository.disableChannel(org, id);
  }

  async enableChannel(
    org: string,
    totalChannels: number,
    id: string,
    profileId?: string
  ) {
    const integrations = (
      await this._integrationRepository.getIntegrationsList(org, profileId)
    ).filter((f) => !f.disabled);
    if (
      !!process.env.STRIPE_PUBLISHABLE_KEY &&
      integrations.length >= totalChannels
    ) {
      throw new Error('You have reached the maximum number of channels');
    }

    return this._integrationRepository.enableChannel(org, id);
  }

  async getPostsForChannel(org: string, id: string) {
    return this._integrationRepository.getPostsForChannel(org, id);
  }

  async deleteChannel(org: string, id: string) {
    return this._integrationRepository.deleteChannel(org, id);
  }

  async disableIntegrations(org: string, totalChannels: number) {
    return this._integrationRepository.disableIntegrations(org, totalChannels);
  }

  async checkForDeletedOnceAndUpdate(org: string, page: string) {
    return this._integrationRepository.checkForDeletedOnceAndUpdate(org, page);
  }

  getReusableConnections(org: string, profileId: string, provider: string) {
    return this._integrationRepository.getReusableConnections(
      org,
      profileId,
      provider
    );
  }

  getReusableConnection(
    org: string,
    profileId: string,
    provider: string,
    id: string
  ) {
    return this._integrationRepository.getReusableConnection(
      org,
      profileId,
      provider,
      id
    );
  }

  async accountAuthorizations(
    org: string,
    providerId: string,
    profileId: string | null
  ) {
    const provider = this._integrationManager.getSocialIntegration(providerId);
    if (!provider?.reusableAccountAuthorization) return [];
    const sources = await this._integrationRepository.getAccountAuthorizations(
      org,
      providerId,
      profileId
    );
    return sources.map(({ id, name, picture }) => ({ id, name, picture }));
  }

  private async accountAuthorization(
    org: string,
    id: string,
    profileId: string | null
  ) {
    const source = await this._integrationRepository.getAccountAuthorization(
      org,
      id,
      profileId
    );
    if (!source) throw new HttpException('Authorization not found', 404);
    const provider = this._integrationManager.getSocialIntegration(
      source.providerIdentifier
    );
    if (
      !provider?.reusableAccountAuthorization ||
      !provider.pages ||
      !provider.fetchPageInformation
    ) {
      throw new HttpException(
        'Provider does not support reusable account selection',
        400
      );
    }
    const token = decryptIntegrationToken(
      this._encryption,
      source.inBetweenSteps ? source.token : source.refreshToken
    );
    if (!token) throw new HttpException({ code: 'AUTHORIZATION_EXPIRED' }, 412);
    return { source, provider, token };
  }

  async providerAccounts(org: string, id: string, profileId: string | null) {
    const { source, provider, token } = await this.accountAuthorization(
      org,
      id,
      profileId
    );
    const key = `provider-accounts:${org}:${profileId || 'none'}:${
      source.providerIdentifier
    }:${source.rootInternalId}:${createHash('sha256')
      .update(token)
      .digest('hex')}`;
    const cached = await ioRedis.get(key);
    if (cached) return JSON.parse(cached);
    const pages = await provider.pages!(token);
    // Explicit projection: never cache or return provider access tokens.
    const safe = pages.map((p) => ({
      id: p.id,
      pageId: p.pageId,
      name: p.name,
      username: p.username,
      picture: p.picture,
      disabledReason: p.disabledReason,
    }));
    await ioRedis.set(key, JSON.stringify(safe), 'EX', 600);
    return safe;
  }

  async connectProviderAccounts(
    org: string,
    id: string,
    profileId: string | null,
    accounts: ProviderAccountDto[],
    channelLimit?: number
  ) {
    const { source, provider, token } = await this.accountAuthorization(
      org,
      id,
      profileId
    );
    const results: Array<{
      id: string;
      status:
        | 'connected'
        | 'already_connected'
        | 'unavailable'
        | 'failed'
        | 'rate_limited'
        | 'reauthorize'
        | 'limit_reached';
    }> = [];
    const deadline = Date.now() + 40_000;
    let blocked: 'rate_limited' | 'reauthorize' | undefined;
    for (const account of uniqBy(accounts, 'id')) {
      if (blocked || Date.now() >= deadline) {
        results.push({ id: account.id, status: blocked || 'failed' });
        continue;
      }
      try {
        if (
          await this._integrationRepository.getConnectedAccount(
            org,
            account.id,
            profileId
          )
        ) {
          results.push({ id: account.id, status: 'already_connected' });
          continue;
        }
        if (channelLimit !== undefined) {
          const channels =
            await this._integrationRepository.getIntegrationsList(org);
          if (
            channels.filter(
              (channel) => !channel.refreshNeeded && !channel.inBetweenSteps
            ).length >= channelLimit
          ) {
            results.push({ id: account.id, status: 'limit_reached' });
            continue;
          }
        }
        const information = await provider.fetchPageInformation!(
          token,
          account
        );
        const saved =
          await this._integrationRepository.connectAuthorizedAccount(
            source,
            information,
            token
          );
        results.push({
          id: account.id,
          status: saved
            ? saved.created
              ? 'connected'
              : 'already_connected'
            : 'unavailable',
        });
        if (saved?.created) {
          await this._refreshIntegrationService
            .startRefreshWorkflow(org, saved.id, provider)
            .catch(() => undefined);
        }
      } catch (error) {
        const status =
          error instanceof HttpException
            ? error.getStatus()
            : (error as any)?.status;
        if (status === 429) blocked = 'rate_limited';
        if (status === 412) blocked = 'reauthorize';
        results.push({ id: account.id, status: blocked || 'failed' });
      }
    }
    if (
      source.inBetweenSteps &&
      results.some((result) => result.status === 'connected') &&
      results.every((r) =>
        ['connected', 'already_connected'].includes(r.status)
      )
    ) {
      await this._integrationRepository.finishAccountSelection(
        org,
        id,
        profileId
      );
    }
    return { results };
  }

  async saveProviderPage(
    org: string,
    id: string,
    data: any,
    profileId?: string | null
  ) {
    const channel = await this._integrationRepository.getIntegrationById(
      org,
      id,
      profileId ?? undefined
    );
    if (!channel) {
      throw new HttpException('Integration not found', HttpStatus.NOT_FOUND);
    }

    const provider = this._integrationManager.getSocialIntegration(
      channel.providerIdentifier
    );

    if (!provider.fetchPageInformation) {
      throw new HttpException(
        'Provider does not support page selection',
        HttpStatus.BAD_REQUEST
      );
    }

    // Dashboard selections use the same grant as the picker. Only public
    // connections validated by their OAuth state omit the profile argument.
    const getIntegration =
      profileId !== undefined && provider.reusableAccountAuthorization
        ? await this._integrationRepository.getAccountAuthorization(
            org,
            id,
            profileId
          )
        : channel;
    if (!getIntegration) {
      throw new HttpException('Authorization not found', HttpStatus.NOT_FOUND);
    }
    if (!getIntegration.inBetweenSteps) {
      throw new HttpException('Invalid request', HttpStatus.BAD_REQUEST);
    }
    const getIntegrationInformation = await provider.fetchPageInformation(
      decryptIntegrationToken(this._encryption, getIntegration.token),
      data
    );

    // Antes de salvar, verifica se o canal ja existe em outro perfil da mesma
    // org. Sem essa checagem, o updateIntegration faria upsert silencioso na
    // integracao existente, mantendo o profileId antigo e deixando o user
    // achando que adicionou no perfil X quando na verdade ficou no perfil Y.
    const conflicting =
      await this._integrationRepository.findActiveByOrgAndInternalIdWithProfile(
        org,
        String(getIntegrationInformation.id)
      );
    if (
      conflicting &&
      conflicting.id !== id &&
      conflicting.profileId !== getIntegration.profileId
    ) {
      const profileName =
        (conflicting as any).clientProfile?.name || 'outro perfil';
      throw new HttpException(
        `Canal ja conectado no perfil "${profileName}". Remova de la antes de conectar aqui.`,
        HttpStatus.CONFLICT
      );
    }

    await this.checkForDeletedOnceAndUpdate(
      org,
      String(getIntegrationInformation.id)
    );
    await this._integrationRepository.updateIntegration(id, {
      profileId: getIntegration.profileId,
      picture: getIntegrationInformation.picture,
      internalId: String(getIntegrationInformation.id),
      organizationId: org,
      name: getIntegrationInformation.name,
      inBetweenSteps: false,
      token: getIntegrationInformation.access_token,
      profile: getIntegrationInformation.username,
    });

    return { success: true };
  }

  async checkAnalytics(
    org: Organization,
    integration: string,
    date: string,
    forceRefresh = false,
    profileId?: string
  ): Promise<AnalyticsData[]> {
    const getIntegration = await this.getIntegrationById(org.id, integration);

    if (!getIntegration) {
      throw new Error('Invalid integration');
    }

    if (
      profileId &&
      getIntegration.profileId &&
      getIntegration.profileId !== profileId
    ) {
      throw new Error('Integration does not belong to this profile');
    }

    if (getIntegration.type !== 'social') {
      return [];
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    if (
      dayjs(getIntegration?.tokenExpiration).isBefore(dayjs()) ||
      forceRefresh
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );
      if (!data) {
        return [];
      }

      const { accessToken } = data;

      if (accessToken) {
        getIntegration.token = accessToken;

        if (integrationProvider.refreshWait) {
          await timer(10000);
        }
      } else {
        await this.disconnectChannel(org.id, getIntegration);
        return [];
      }
    }

    const getIntegrationData = await ioRedis.get(
      `integration:${org.id}:${integration}:${date}`
    );
    if (getIntegrationData) {
      return JSON.parse(getIntegrationData);
    }

    if (integrationProvider.analytics) {
      try {
        // Decifra in-place: analytics recebe o objeto getIntegration e pode ler
        // .token internamente. No-op se :457 ja reatribuiu um accessToken puro.
        getIntegration.token = decryptIntegrationToken(
          this._encryption,
          getIntegration.token
        );
        const loadAnalytics = await integrationProvider.analytics(
          getIntegration.internalId,
          getIntegration.token,
          +date,
          getIntegration
        );
        await ioRedis.set(
          `integration:${org.id}:${integration}:${date}`,
          JSON.stringify(loadAnalytics),
          'EX',
          !process.env.NODE_ENV || process.env.NODE_ENV === 'development'
            ? 1
            : 3600
        );
        return loadAnalytics;
      } catch (e) {
        if (e instanceof RefreshToken) {
          return this.checkAnalytics(org, integration, date, true);
        }
      }
    }

    return [];
  }

  customers(orgId: string) {
    return this._integrationRepository.customers(orgId);
  }

  getPlugsByIntegrationId(org: string, integrationId: string) {
    return this._integrationRepository.getPlugsByIntegrationId(
      org,
      integrationId
    );
  }

  async processInternalPlug(
    data: {
      post: string;
      originalIntegration: string;
      integration: string;
      plugName: string;
      orgId: string;
      delay: number;
      information: any;
    },
    forceRefresh = false
  ): Promise<any> {
    const originalIntegration =
      await this._integrationRepository.getIntegrationById(
        data.orgId,
        data.originalIntegration
      );

    const getIntegration = await this._integrationRepository.getIntegrationById(
      data.orgId,
      data.integration
    );

    if (!getIntegration || !originalIntegration) {
      return;
    }
    // Plug methods leem .token de AMBAS as integracoes internamente.
    getIntegration.token = decryptIntegrationToken(
      this._encryption,
      getIntegration.token
    );
    originalIntegration.token = decryptIntegrationToken(
      this._encryption,
      originalIntegration.token
    );

    const getAllInternalPlugs = this._integrationManager
      .getInternalPlugs(getIntegration.providerIdentifier)
      .internalPlugs.find((p: any) => p.identifier === data.plugName);

    if (!getAllInternalPlugs) {
      return;
    }

    const getSocialIntegration = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );

    // @ts-ignore
    await getSocialIntegration?.[getAllInternalPlugs.methodName]?.(
      getIntegration,
      originalIntegration,
      data.post,
      data.information
    );

    return;
  }

  async processPlugs(data: {
    plugId: string;
    postId: string;
    delay: number;
    totalRuns: number;
    currentRun: number;
  }) {
    const getPlugById = await this._integrationRepository.getPlug(data.plugId);
    if (!getPlugById) {
      return true;
    }
    // Plug method le getPlugById.integration.token internamente.
    getPlugById.integration.token = decryptIntegrationToken(
      this._encryption,
      getPlugById.integration.token
    );

    const integration = this._integrationManager.getSocialIntegration(
      getPlugById.integration.providerIdentifier
    );

    // @ts-ignore
    const process = await integration[getPlugById.plugFunction](
      getPlugById.integration,
      data.postId,
      JSON.parse(getPlugById.data).reduce((all: any, current: any) => {
        all[current.name] = current.value;
        return all;
      }, {})
    );

    if (process) {
      return true;
    }

    if (data.totalRuns === data.currentRun) {
      return true;
    }

    return false;
  }

  async createOrUpdatePlug(
    orgId: string,
    integrationId: string,
    body: PlugDto
  ) {
    const { activated } = await this._integrationRepository.createOrUpdatePlug(
      orgId,
      integrationId,
      body
    );

    return {
      activated,
    };
  }

  async changePlugActivation(orgId: string, plugId: string, status: boolean) {
    const { id, integrationId, plugFunction } =
      await this._integrationRepository.changePlugActivation(
        orgId,
        plugId,
        status
      );

    return { id };
  }

  async getPlugs(orgId: string, integrationId: string) {
    return this._integrationRepository.getPlugs(orgId, integrationId);
  }

  async loadExisingData(
    methodName: string,
    integrationId: string,
    id: string[]
  ) {
    const exisingData = await this._integrationRepository.loadExisingData(
      methodName,
      integrationId,
      id
    );
    const loadOnlyIds = exisingData.map((p) => p.value);
    return difference(id, loadOnlyIds);
  }

  async findFreeDateTime(
    orgId: string,
    integrationsId?: string
  ): Promise<number[]> {
    const findTimes = await this._integrationRepository.getPostingTimes(
      orgId,
      integrationsId
    );
    return uniq(
      findTimes.reduce((all: any, current: any) => {
        return [
          ...all,
          ...JSON.parse(current.postingTimes).map(
            (p: { time: number }) => p.time
          ),
        ];
      }, [] as number[])
    );
  }

  getChannelHealth(org: string, includeDeleted = false) {
    return this._integrationRepository.getChannelHealth(org, includeDeleted);
  }

  updateCustomName(org: string, id: string, name: string) {
    return this._integrationRepository.updateCustomName(org, id, name);
  }

  getIntegrationByInternalId(org: string, internalId: string) {
    return this._integrationRepository.getIntegrationByInternalId(
      org,
      internalId
    );
  }

  async migrateIntegration(
    org: string,
    oldInternalId: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const existing =
      await this._integrationRepository.getIntegrationByInternalId(
        org,
        oldInternalId
      );

    if (
      !existing ||
      this._integrationManager.getMigrationTarget(
        existing.providerIdentifier
      ) !== newProvider
    ) {
      throw new NotEnoughScopes(
        'Please refresh the channel that needs to be refreshed'
      );
    }

    const oldProvider = this._integrationManager.getSocialIntegration(
      existing.providerIdentifier
    );

    if (!oldProvider.migrationMatch(auth, existing)) {
      throw new NotEnoughScopes(
        `Please connect the same account (@${existing.profile}) that needs to be refreshed`
      );
    }

    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      throw new NotEnoughScopes(
        'This account is already connected as another channel, please delete one of them first'
      );
    }

    return this._integrationRepository.migrateIntegration(
      org,
      existing.id,
      auth.id,
      newProvider,
      existing.rootInternalId === existing.internalId
        ? auth.id
        : existing.rootInternalId
    );
  }

  async migrateIntegrationOnConnect(
    org: string,
    newProvider: string,
    auth: { id: string; username: string }
  ) {
    const sources = this._integrationManager.getMigrationSources(newProvider);
    if (
      !sources.length ||
      this._integrationManager.getSocialIntegration(newProvider).isBetweenSteps
    ) {
      return undefined;
    }

    // the account already exists on the new provider: the normal upsert
    // updates it, nothing to adopt
    if (
      await this._integrationRepository.getIntegrationByInternalId(org, auth.id)
    ) {
      return undefined;
    }

    const existing = (
      await this._integrationRepository.getIntegrationsList(org)
    ).find(
      (p) =>
        sources.includes(p.providerIdentifier) &&
        this._integrationManager
          .getSocialIntegration(p.providerIdentifier)
          .migrationMatch(auth, p)
    );

    if (!existing) {
      return undefined;
    }

    return this._integrationRepository.migrateIntegration(
      org,
      existing.id,
      auth.id,
      newProvider,
      existing.rootInternalId === existing.internalId
        ? auth.id
        : existing.rootInternalId
    );
  }

  async enableAllIntegrations(org: string) {
    return this._integrationRepository.enableAllIntegrations(org);
  }

  async updateCustomerName(orgId: string, id: string, name: string) {
    const exists = await this._integrationRepository.getCustomerByName(
      orgId,
      name
    );
    if (exists && exists.id !== id) {
      throw new HttpException(
        'A group with this name already exists',
        HttpStatus.BAD_REQUEST
      );
    }
    return this._integrationRepository.updateCustomerName(orgId, id, name);
  }
}
