import 'reflect-metadata';
import { validate } from 'class-validator';
import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { IntegrationProfileDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.profile.dto';
import { IntegrationsController } from './integrations.controller';
import { createMock } from '@gitroom/nestjs-libraries/test';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

jest.mock('file-type', () => ({ fileTypeFromBuffer: jest.fn() }));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {},
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
  socialIntegrationList: [],
}));

describe('IntegrationsController account selection after a transfer', () => {
  const org = { id: 'org', users: [{ role: 'USER' }] } as any;
  const profile = { id: 'active' } as any;
  const request = { id: 'source', name: 'pages', data: { profileId: 'other' } };
  const setup = () => {
    const service = createMock<IntegrationService>();
    const provider = { reusableAccountAuthorization: true, pages: jest.fn() };
    const manager = {
      getSocialIntegration: jest.fn().mockReturnValue(provider),
      isDashboardCallable: jest.fn().mockReturnValue(true),
    };
    const controller = new IntegrationsController(
      manager as any,
      service,
      null,
      null,
      null,
      null,
      null,
      null,
      null
    );
    return { controller, service, provider, manager };
  };

  it('does not call the provider for an inaccessible channel or a missing member profile', async () => {
    const { controller, service, manager } = setup();
    service.getIntegrationById.mockResolvedValue(null);
    await expect(
      controller.functionIntegration(org, profile, request)
    ).rejects.toMatchObject({ status: 404 });
    expect(service.getIntegrationById).toHaveBeenCalledWith(
      'org',
      'source',
      'active'
    );
    await expect(
      controller.functionIntegration(org, null, request)
    ).rejects.toMatchObject({ status: 403 });
    expect(service.getIntegrationById).toHaveBeenCalledTimes(1);
    expect(manager.getSocialIntegration).not.toHaveBeenCalled();
  });

  it('uses the scoped account list for reusable authorizations, including its transfer restrictions', async () => {
    const { controller, service, provider, manager } = setup();
    service.getIntegrationById.mockResolvedValue({
      providerIdentifier: 'test',
    } as any);
    const items = [{ id: 'page-1', disabledReason: 'no_instagram_linked' }];
    service.providerAccounts.mockResolvedValue(items);
    await expect(
      controller.functionIntegration(org, profile, request)
    ).resolves.toEqual(items);
    expect(manager.isDashboardCallable).toHaveBeenCalledWith(provider, 'pages');
    expect(service.providerAccounts).toHaveBeenCalledWith(
      'org',
      'source',
      'active'
    );
    expect(provider.pages).not.toHaveBeenCalled();
    manager.isDashboardCallable.mockReturnValue(false);
    await expect(
      controller.functionIntegration(org, profile, request)
    ).rejects.toThrow();
    expect(service.providerAccounts).toHaveBeenCalledTimes(1);
  });

  it('rejects members with no profile on the dedicated picker routes too', async () => {
    const { controller, service } = setup();
    expect(() => controller.accountAuthorizations(org, null, 'test')).toThrow(
      'Profile context required'
    );
    expect(() => controller.providerAccounts(org, null, 'source')).toThrow(
      'Profile context required'
    );
    await expect(
      controller.connectProviderAccounts(org, null, 'source', { accounts: [] })
    ).rejects.toMatchObject({ status: 403 });
    expect(service.accountAuthorizations).not.toHaveBeenCalled();
    expect(service.providerAccounts).not.toHaveBeenCalled();
    expect(service.connectProviderAccounts).not.toHaveBeenCalled();
  });

  it('preserves the page selection flow for providers without reusable grants', async () => {
    const { controller, provider, service } = setup();
    provider.reusableAccountAuthorization = false;
    provider.pages.mockResolvedValue([{ id: '1' }]);
    const channel = {
      providerIdentifier: 'test',
      token: 'page-token',
      internalId: 'account',
    };
    service.getIntegrationById.mockResolvedValue(channel as any);
    service.needsPageSelection.mockReturnValue(false);
    await expect(
      controller.functionIntegration(org, profile, request)
    ).resolves.toEqual([{ id: '1' }]);
    expect(provider.pages).toHaveBeenCalledWith(
      'page-token',
      request.data,
      'account',
      channel
    );
    expect(service.providerAccounts).not.toHaveBeenCalled();
  });

  it('also scopes the single-page save to the authenticated profile', async () => {
    const { controller, service } = setup();
    await controller.saveProviderPage(org, profile, 'source', request.data);
    expect(service.saveProviderPage).toHaveBeenCalledWith(
      'org',
      'source',
      request.data,
      'active'
    );
    await expect(
      controller.saveProviderPage(org, null, 'source', request.data)
    ).rejects.toMatchObject({ status: 403 });
    expect(service.saveProviderPage).toHaveBeenCalledTimes(1);
  });
});

describe('IntegrationsController channel transfer', () => {
  const org = { id: 'source' } as any;
  const admin = { id: 'admin' } as any;
  const originalStripeKey = process.env.STRIPE_PUBLISHABLE_KEY;
  const setup = () => {
    const service = {
      transferDestinations: jest.fn(),
      transferChannel: jest.fn(),
    };
    const permissions = {
      getPackageOptions: jest.fn().mockResolvedValue({
        options: { channel: -10 },
        subscription: { totalChannels: 12 },
      }),
    };
    const controller = new IntegrationsController(
      null,
      service as any,
      null,
      null,
      null,
      null,
      null,
      null,
      permissions as any
    );
    return { service, permissions, controller };
  };

  afterEach(() => {
    if (originalStripeKey === undefined)
      delete process.env.STRIPE_PUBLISHABLE_KEY;
    else process.env.STRIPE_PUBLISHABLE_KEY = originalStripeKey;
  });

  it('requires administrative access to both routes and lists only for the current user', () => {
    const { service, controller } = setup();
    expect(
      Reflect.getMetadata(CHECK_POLICIES_KEY, controller.transferDestinations)
    ).toEqual([[AuthorizationActions.Read, Sections.ADMIN]]);
    expect(
      Reflect.getMetadata(CHECK_POLICIES_KEY, controller.transferToProfile)
    ).toEqual([[AuthorizationActions.Create, Sections.ADMIN]]);
    controller.transferDestinations(org, admin, 'channel');
    expect(service.transferDestinations).toHaveBeenCalledWith(
      'source',
      'channel',
      'admin'
    );
  });

  it('derives user, source and channel from the request and uses the destination plan', async () => {
    process.env.STRIPE_PUBLISHABLE_KEY = 'test';
    const { controller, service, permissions } = setup();
    const body = {
      organizationId: 'target',
      profileId: 'other',
      userId: 'forged',
      integrationId: 'forged',
      sourceOrgId: 'forged',
      channelLimit: 5000,
    };
    await controller.transferToProfile(org, admin, 'channel', body);
    const [input, limit] = service.transferChannel.mock.calls[0];
    expect(input).toEqual({
      userId: 'admin',
      integrationId: 'channel',
      sourceOrgId: 'source',
      targetOrgId: 'target',
      targetProfileId: 'other',
    });
    expect(permissions.getPackageOptions).not.toHaveBeenCalled();
    await expect(limit(input.targetOrgId)).resolves.toBe(12);
    expect(permissions.getPackageOptions).toHaveBeenCalledWith('target');
  });

  it('preserves the existing profile-only request and the explicit current organization', async () => {
    const { controller, service } = setup();
    for (const organizationId of [undefined, 'source']) {
      await controller.transferToProfile(org, admin, 'channel', {
        profileId: 'other',
        organizationId,
      });
    }
    expect(service.transferChannel).toHaveBeenCalledTimes(2);
    expect(service.transferChannel).toHaveBeenCalledWith(
      {
        userId: 'admin',
        integrationId: 'channel',
        sourceOrgId: 'source',
        targetOrgId: 'source',
        targetProfileId: 'other',
      },
      expect.any(Function)
    );
  });

  it('rejects invalid destination IDs instead of silently falling back to a local move', async () => {
    for (const body of [
      {},
      { profileId: '' },
      { profileId: 'profile', organizationId: null },
      { profileId: 'profile', organizationId: '' },
    ]) {
      const dto = Object.assign(new IntegrationProfileDto(), body);
      expect((await validate(dto)).length).toBeGreaterThan(0);
    }
    expect(
      await validate(
        Object.assign(new IntegrationProfileDto(), { profileId: 'profile' })
      )
    ).toHaveLength(0);
  });
});
