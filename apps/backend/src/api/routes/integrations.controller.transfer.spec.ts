import 'reflect-metadata';
import { validate } from 'class-validator';
import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { IntegrationProfileDto } from '@gitroom/nestjs-libraries/dtos/integrations/integration.profile.dto';
import { IntegrationsController } from './integrations.controller';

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
