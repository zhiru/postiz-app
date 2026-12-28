import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import { ConnectAccountsDto } from '@gitroom/nestjs-libraries/dtos/integrations/connect.accounts.dto';
import dayjs from 'dayjs';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetProfileFromRequest } from '@gitroom/nestjs-libraries/user/profile.from.request';
import { Organization, Profile, User } from '@prisma/client';
import { IntegrationFunctionDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.function.dto';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { ApiTags } from '@nestjs/swagger';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PostsSyncService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts-sync.service';
import { IntegrationTimeDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.time.dto';
import { IntegrationProfileDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.profile.dto';
import { IntegrationNameDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.name.dto';
import { CustomerNameDto } from '@gitroom/nestjs-libraries/dtos/integrations/customer.name.dto';
import { PlugDto } from '@gitroom/nestjs-libraries/dtos/plugs/plug.dto';
import {
  Disconnect,
  RefreshToken,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';

import { timer } from '@gitroom/helpers/utils/timer';
import { TelegramProvider } from '@gitroom/nestjs-libraries/integrations/social/telegram.provider';
import { MoltbookProvider } from '@gitroom/nestjs-libraries/integrations/social/moltbook.provider';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { uniqBy } from 'lodash';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { ProfileService } from '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service';
import { getOrgRole } from '@gitroom/nestjs-libraries/user/org.role';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { decryptIntegrationToken } from '@gitroom/nestjs-libraries/crypto/integration-token.helper';

@ApiTags('Integrations')
@Controller('/integrations')
export class IntegrationsController {
  constructor(
    private _integrationManager: IntegrationManager,
    private _integrationService: IntegrationService,
    private _postService: PostsService,
    private _refreshIntegrationService: RefreshIntegrationService,
    private _organizationService: OrganizationService,
    private _profileService: ProfileService,
    private _encryption: EncryptionService,
    private _postsSyncService: PostsSyncService,
    private _permissionsService: PermissionsService
  ) {}

  @Get('/:id/posts-sync')
  @CheckPolicies([AuthorizationActions.Read, Sections.CHANNEL])
  getPostsSyncStatus(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    return this._postsSyncService.status(org.id, id, profile?.id);
  }

  @Post('/:id/posts-sync')
  @CheckPolicies([AuthorizationActions.Update, Sections.CHANNEL])
  syncPosts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    return this._postsSyncService.request(org.id, id, profile?.id);
  }

  @Get('/provider/:provider/authorizations')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  accountAuthorizations(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('provider') provider: string
  ) {
    return this._integrationService.accountAuthorizations(
      org.id,
      provider,
      this.providerProfileId(org, profile) ?? null
    );
  }

  @Get('/provider/:id/accounts')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  providerAccounts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    return this._integrationService.providerAccounts(
      org.id,
      id,
      this.providerProfileId(org, profile) ?? null
    );
  }

  @Post('/provider/:id/accounts')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  async connectProviderAccounts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: ConnectAccountsDto
  ) {
    const profileId = this.providerProfileId(org, profile);
    const plan = process.env.STRIPE_PUBLISHABLE_KEY
      ? await this._permissionsService.getPackageOptions(org.id)
      : null;
    const channelLimit = plan
      ? Math.max(
          plan.options.channel || 0,
          plan.subscription?.totalChannels || 0
        )
      : undefined;
    return this._integrationService.connectProviderAccounts(
      org.id,
      id,
      profileId ?? null,
      body.accounts,
      channelLimit
    );
  }

  @Post('/provider/:id/connect')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  async saveProviderPage(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: any
  ) {
    return this._integrationService.saveProviderPage(
      org.id,
      id,
      body,
      this.providerProfileId(org, profile) ?? null
    );
  }

  private providerProfileId(org: Organization, profile: Profile | null) {
    if (!profile?.id && getOrgRole(org) === 'USER') {
      throw new ForbiddenException('Profile context required');
    }
    return profile?.id;
  }

  @Get('/:identifier/internal-plugs')
  getInternalPlugs(@Param('identifier') identifier: string) {
    return this._integrationManager.getInternalPlugs(identifier);
  }

  @Get('/customers')
  getCustomers(@GetOrgFromRequest() org: Organization) {
    return this._integrationService.customers(org.id);
  }

  @Put('/customers/:id')
  async updateCustomerName(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: CustomerNameDto
  ) {
    return this._integrationService.updateCustomerName(org.id, id, body.name);
  }

  @Put('/:id/group')
  async updateIntegrationGroup(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { group: string }
  ) {
    return this._integrationService.updateIntegrationGroup(
      org.id,
      id,
      body.group
    );
  }

  @Put('/:id/customer-name')
  async updateOnCustomerName(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { name: string }
  ) {
    return this._integrationService.updateOnCustomerName(org.id, id, body.name);
  }

  @Put('/:id/custom-name')
  async updateCustomName(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: IntegrationNameDto
  ) {
    return this._integrationService.updateCustomName(org.id, id, body.name);
  }

  @Get('/:id/transfer-destinations')
  @CheckPolicies([AuthorizationActions.Read, Sections.ADMIN])
  transferDestinations(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    return this._integrationService.transferDestinations(org.id, id, user.id);
  }

  @Put('/:id/profile')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async transferToProfile(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: IntegrationProfileDto
  ) {
    return this._integrationService.transferChannel(
      {
        integrationId: id,
        userId: user.id,
        sourceOrgId: org.id,
        targetOrgId: body.organizationId ?? org.id,
        targetProfileId: body.profileId,
      },
      async (targetOrgId) => {
        if (!process.env.STRIPE_PUBLISHABLE_KEY) return undefined;
        const plan = await this._permissionsService.getPackageOptions(
          targetOrgId
        );
        return Math.max(
          plan.options.channel || 0,
          plan.subscription?.totalChannels || 0
        );
      }
    );
  }

  @Get('/list')
  async getIntegrationList(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    return {
      integrations: await Promise.all(
        (
          await this._integrationService.getIntegrationsList(
            org.id,
            profile?.id
          )
        ).map(async (p) => {
          const findIntegration = this._integrationManager.getSocialIntegration(
            p.providerIdentifier
          );
          return {
            name: p.customName || p.name,
            originalName: p.name,
            id: p.id,
            internalId: p.internalId,
            disabled: p.disabled,
            editor: findIntegration.editor,
            stripLinks: !!findIntegration?.stripLinks?.(),
            supportsPostsSync: !!findIntegration?.listPublishedPosts,
            picture: p.picture || '/no-picture.jpg',
            identifier: p.providerIdentifier,
            inBetweenSteps: this._integrationService.needsPageSelection(
              p,
              findIntegration
            ),
            refreshNeeded: p.refreshNeeded,
            isCustomFields: !!findIntegration.customFields,
            isChromeExtension: !!findIntegration.isChromeExtension,
            ...(findIntegration.customFields
              ? { customFields: await findIntegration.customFields() }
              : {}),
            display: p.profile,
            type: p.type,
            time: JSON.parse(p.postingTimes),
            changeProfilePicture: !!findIntegration?.changeProfilePicture,
            changeNickName: !!findIntegration?.changeNickname,
            customer: p.customer,
            additionalSettings: p.additionalSettings || '[]',
          };
        })
      ),
    };
  }

  @Post('/:id/settings')
  async updateProviderSettings(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body('additionalSettings') body: string
  ) {
    if (typeof body !== 'string') {
      throw new Error('Invalid body');
    }

    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    await this._integrationService.updateProviderSettings(org.id, id, body);
  }
  @Post('/:id/nickname')
  async setNickname(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: { name: string; picture: string }
  ) {
    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    const integration = await this._integrationService.getIntegrationById(
      org.id,
      id
    );
    if (!integration) {
      throw new Error('Invalid integration');
    }
    integration.token = decryptIntegrationToken(
      this._encryption,
      integration.token
    );

    const manager = this._integrationManager.getSocialIntegration(
      integration.providerIdentifier
    );
    if (!manager.changeProfilePicture && !manager.changeNickname) {
      throw new Error('Invalid integration');
    }

    const { url } = manager.changeProfilePicture
      ? await manager.changeProfilePicture(
          integration.internalId,
          integration.token,
          body.picture
        )
      : { url: '' };

    const { name } = manager.changeNickname
      ? await manager.changeNickname(
          integration.internalId,
          integration.token,
          body.name
        )
      : { name: '' };

    return this._integrationService.updateNameAndUrl(id, name, url);
  }

  @Get('/:id')
  getSingleIntegration(
    @Param('id') id: string,
    @Query('order') order: string,
    @GetUserFromRequest() user: User,
    @GetOrgFromRequest() org: Organization
  ) {
    return this._integrationService.getIntegrationForOrder(
      id,
      order,
      user.id,
      org.id
    );
  }

  @Get('/social/:integration')
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  async getIntegrationUrl(
    @Param('integration') integration: string,
    @Query('refresh') refresh: string,
    @Query('externalUrl') externalUrl: string,
    @Query('redirectUrl') redirectUrl: string,
    @Query('onboarding') onboarding: string,
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    if (
      !this._integrationManager
        .getAllowedSocialsIntegrations()
        .includes(integration)
    ) {
      throw new Error('Integration not allowed');
    }

    // A provider migrated via MIGRATE_PROVIDERS reconnects through its target
    // provider's OAuth: the callback lands on the target and the channel is
    // migrated in place (see migrateIntegration).
    const migrateTo = refresh
      ? this._integrationManager.getMigrationTarget(integration)
      : undefined;

    const integrationProvider = this._integrationManager.getSocialIntegration(
      migrateTo || integration
    );

    const isZernioProvider = integration.startsWith('zernio-');

    if (integrationProvider.externalUrl && !externalUrl && !isZernioProvider) {
      throw new Error('Missing external url');
    }

    try {
      let getExternalUrl:
        | { client_id: string; client_secret: string; instanceUrl: string }
        | undefined;

      if (isZernioProvider) {
        let zernioApiKey: string | null = null;
        if (profile?.id) {
          zernioApiKey = await this._profileService.getDecryptedZernioApiKey(
            profile.id
          );
          // If profile has no key, check if org shares Zernio with profiles
          if (!zernioApiKey) {
            const shareSettings =
              await this._organizationService.getShareZernioWithProfiles(
                org.id
              );
            if (shareSettings?.shareZernioWithProfiles) {
              zernioApiKey =
                await this._organizationService.getDecryptedZernioApiKey(
                  org.id
                );
            }
          }
        } else {
          // No active profile — use org-level key
          zernioApiKey =
            await this._organizationService.getDecryptedZernioApiKey(org.id);
        }
        if (!zernioApiKey) {
          throw new Error(
            'Zernio API key not configured. Go to Settings > Zernio to configure it.'
          );
        }
        getExternalUrl = {
          client_id: '',
          client_secret: '',
          instanceUrl: zernioApiKey,
        };
      } else if (integrationProvider.externalUrl) {
        getExternalUrl = {
          ...(await integrationProvider.externalUrl(externalUrl)),
          instanceUrl: externalUrl,
        };
      }

      // Look up per-workspace credentials from DB (falls back to env vars inside providers)
      if (!getExternalUrl) {
        const dbCreds = await this._integrationManager.getProviderCredentials(
          integration,
          org.id,
          profile?.id
        );
        if (dbCreds) {
          // Threads uses a separate Meta app (Threads App) with its own
          // ID/Secret, stored under the Threads section of the Meta
          // credentials form. Fall back to the Facebook App pair only when
          // the workspace hasn't filled in the Threads-specific fields.
          if (integration === 'threads') {
            getExternalUrl = {
              client_id: dbCreds.threadsAppId || dbCreds.clientId || '',
              client_secret:
                dbCreds.threadsAppSecret || dbCreds.clientSecret || '',
              instanceUrl: '',
            };
          } else if (integration === 'instagram-standalone') {
            // Instagram Login API usa o App do produto "Instagram" (Instagram
            // App ID/Secret). Se o workspace nao preencheu os campos dedicados,
            // cai nos campos gerais (clientId/clientSecret do Facebook) como
            // fallback — mesmo App Meta serve se tiver os dois produtos.
            getExternalUrl = {
              client_id: dbCreds.instagramAppId || dbCreds.clientId || '',
              client_secret:
                dbCreds.instagramAppSecret || dbCreds.clientSecret || '',
              instanceUrl: '',
            };
          } else {
            getExternalUrl = {
              client_id: dbCreds.clientId || '',
              client_secret: dbCreds.clientSecret || '',
              instanceUrl: '',
            };
          }
        }
      }

      // Antes de redirecionar para o consent, revoga programaticamente o
      // token antigo se o provider suportar. Isso forca a tela de consent a
      // aparecer de novo (mesmo quando a conta ja autorizou o app), evitando
      // que o Google emita um auth code sem refresh_token associado.
      if (refresh && integrationProvider.revokeToken) {
        const matches =
          await this._integrationService.getIntegrationsByInternalId(refresh);
        const existing = matches.find((i) => i.organizationId === org.id);
        if (existing?.token) {
          await integrationProvider.revokeToken(
            decryptIntegrationToken(this._encryption, existing.token)
          );
        }
      }

      const { codeVerifier, state, url } =
        await integrationProvider.generateAuthUrl(getExternalUrl);

      if (refresh) {
        await ioRedis.set(`refresh:${state}`, refresh, 'EX', 3600);
      }

      if (onboarding === 'true') {
        await ioRedis.set(`onboarding:${state}`, 'true', 'EX', 3600);
      }

      if (redirectUrl) {
        await ioRedis.set(`redirect:${state}`, redirectUrl, 'EX', 3600);
      }

      await ioRedis.set(`organization:${state}`, org.id, 'EX', 3600);
      await ioRedis.set(`login:${state}`, codeVerifier, 'EX', 3600);
      await ioRedis.set(
        `external:${state}`,
        JSON.stringify(getExternalUrl),
        'EX',
        3600
      );

      if (profile?.id) {
        await ioRedis.set(`profile:${state}`, profile.id, 'EX', 3600);
      }

      return { url };
    } catch (err) {
      return { err: true };
    }
  }

  @Post('/:id/time')
  async setTime(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: IntegrationTimeDto
  ) {
    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    return this._integrationService.setTimes(org.id, id, body);
  }

  @Post('/mentions')
  async mentions(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: IntegrationFunctionDto
  ) {
    const getIntegration = await this._integrationService.getIntegrationById(
      org.id,
      body.id,
      this.providerProfileId(org, profile)
    );
    if (!getIntegration) {
      throw new NotFoundException('Integration not found');
    }

    let newList: any[] | { none: true } = [];
    try {
      newList =
        (await this.functionIntegration(org, profile, {
          ...body,
          name: 'mention',
        })) || [];
    } catch (err) {
      console.log(err);
    }

    if (!Array.isArray(newList) && newList?.none) {
      return newList;
    }

    const list = await this._integrationService.getMentions(
      getIntegration.providerIdentifier,
      body?.data?.query
    );

    if (Array.isArray(newList) && newList.length) {
      await this._integrationService.insertMentions(
        getIntegration.providerIdentifier,
        newList
          .map((p: any) => ({
            name: p.label || '',
            username: p.id || '',
            image: p.image || '',
            doNotCache: p.doNotCache || false,
          }))
          .filter((f: any) => f.name && !f.doNotCache)
      );
    }

    return uniqBy(
      [
        ...list.map((p) => ({
          id: p.username,
          image: p.image,
          label: p.name,
        })),
        ...(newList as any[]),
      ],
      (p) => p.id
    ).filter((f) => f.label && f.id);
  }

  @Post('/function')
  async functionIntegration(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: IntegrationFunctionDto
  ): Promise<any> {
    const profileId = this.providerProfileId(org, profile);
    const getIntegration = await this._integrationService.getIntegrationById(
      org.id,
      body.id,
      profileId
    );
    if (!getIntegration) {
      throw new NotFoundException('Integration not found');
    }

    const integrationProvider = this._integrationManager.getSocialIntegration(
      getIntegration.providerIdentifier
    );
    if (!integrationProvider) {
      throw new Error('Invalid provider');
    }
    if (
      !this._integrationManager.isDashboardCallable(
        integrationProvider,
        body.name
      )
    ) {
      throw new NotFoundException('Function not found');
    }
    // Apply the same profile and transfer restrictions as the account picker.
    if (
      body.name === 'pages' &&
      integrationProvider.reusableAccountAuthorization
    ) {
      return this._integrationService.providerAccounts(
        org.id,
        body.id,
        profileId ?? null
      );
    }
    getIntegration.token = decryptIntegrationToken(
      this._encryption,
      getIntegration.token
    );

    // Only for a channel that still has to select its page: other channels
    // post fine past the stored expiration, a failed refresh would flag them.
    if (
      this._integrationService.needsPageSelection(
        getIntegration,
        integrationProvider
      ) &&
      dayjs(getIntegration.tokenExpiration).isBefore(dayjs())
    ) {
      const data = await this._refreshIntegrationService.refresh(
        getIntegration
      );

      if (!data) {
        return false;
      }

      getIntegration.token = data.accessToken;
      getIntegration.refreshToken = data.refreshToken;

      if (integrationProvider.refreshWait) {
        await timer(10000);
      }
    }

    try {
      // @ts-ignore
      const load = await integrationProvider[body.name](
        getIntegration.token,
        body.data,
        getIntegration.internalId,
        getIntegration
      );

      return load;
    } catch (err) {
      // The platform will keep rejecting this channel until the user
      // re-connects it: mark it as needing a refresh instead of retrying.
      if (err instanceof Disconnect) {
        await this._integrationService.disconnectChannel(
          org.id,
          getIntegration
        );
        return false;
      }

      if (err instanceof RefreshToken) {
        const data = await this._refreshIntegrationService.refresh(
          getIntegration
        );

        if (!data) {
          return;
        }

        const { accessToken } = data;

        if (accessToken) {
          if (integrationProvider.refreshWait) {
            await timer(10000);
          }
          return this.functionIntegration(org, profile, body);
        }

        return false;
      }

      return false;
    }
  }

  @Post('/disable')
  async disableChannel(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body('id') id: string
  ) {
    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    return this._integrationService.disableChannel(org.id, id);
  }

  @Post('/enable')
  async enableChannel(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body('id') id: string
  ) {
    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    return this._integrationService.enableChannel(
      org.id,
      // @ts-ignore
      org?.subscription?.totalChannels || pricing.FREE.channel,
      id,
      profile?.id
    );
  }

  @Delete('/')
  async deleteChannel(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body('id') id: string
  ) {
    await this._integrationService.validateIntegrationProfile(
      org.id,
      id,
      profile?.id,
      { requireProfile: getOrgRole(org) === 'USER' }
    );
    const isTherePosts = await this._integrationService.getPostsForChannel(
      org.id,
      id
    );
    if (isTherePosts.length) {
      for (const post of isTherePosts) {
        this._postService.deletePost(org.id, post.group).catch((err) => {});
      }
    }

    return this._integrationService.deleteChannel(org.id, id);
  }

  @Get('/plug/list')
  async getPlugList() {
    return { plugs: this._integrationManager.getAllPlugs() };
  }

  @Get('/:id/plugs')
  async getPlugsByIntegrationId(
    @Param('id') id: string,
    @GetOrgFromRequest() org: Organization
  ) {
    return this._integrationService.getPlugsByIntegrationId(org.id, id);
  }

  @Post('/:id/plugs')
  async postPlugsByIntegrationId(
    @Param('id') id: string,
    @GetOrgFromRequest() org: Organization,
    @Body() body: PlugDto
  ) {
    return this._integrationService.createOrUpdatePlug(org.id, id, body);
  }

  @Put('/plugs/:id/activate')
  async changePlugActivation(
    @Param('id') id: string,
    @GetOrgFromRequest() org: Organization,
    @Body('status') status: boolean
  ) {
    return this._integrationService.changePlugActivation(org.id, id, status);
  }

  @Get('/telegram/updates')
  async getUpdates(@Query() query: { word: string; id?: number }) {
    return new TelegramProvider().getBotId(query);
  }

  @Post('/moltbook/register')
  async moltbookRegister(@Body() body: { name: string; description: string }) {
    try {
      const provider = new MoltbookProvider();
      const result = await provider.registerAgent(body.name, body.description);
      return {
        apiKey: result.api_key,
        claimUrl: result.claim_url,
        verificationCode: result.verification_code,
      };
    } catch (err: any) {
      return { error: err.message || 'Registration failed' };
    }
  }

  @Get('/moltbook/status')
  async moltbookStatus(@Query('apiKey') apiKey: string) {
    try {
      const provider = new MoltbookProvider();
      const result = await provider.checkAgentStatus(apiKey);
      return { claimed: result?.status === 'claimed' };
    } catch (err) {
      return { claimed: false };
    }
  }
}
