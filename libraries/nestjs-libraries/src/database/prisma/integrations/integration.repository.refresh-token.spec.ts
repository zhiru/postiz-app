jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
import { IntegrationRepository } from './integration.repository';

describe('integration refresh token preservation', () => {
  const setup = () => {
    const model = {
      upsert: jest.fn().mockResolvedValue({ id: 'channel' }),
      findFirst: jest.fn().mockResolvedValue({ rootInternalId: 'ig' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const repository = new IntegrationRepository(
      { model: { integration: model } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { encrypt: (value: string) => `cipher:${value}` } as any,
      {} as any
    );
    return { model, repository };
  };

  it('preserves the stored refresh token when reconnect returns none', async () => {
    const { model, repository } = setup();
    await repository.createOrUpdateIntegration(
      undefined,
      true,
      'org',
      'Channel',
      undefined,
      'social',
      'ig',
      'instagram',
      'new-access'
    );
    expect(model.upsert.mock.calls[0][0].update).not.toHaveProperty(
      'refreshToken'
    );
    expect(model.updateMany.mock.calls[0][0].data).not.toHaveProperty(
      'refreshToken'
    );
    expect(model.updateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
    });
  });

  it('stores a supplied replacement using the encryption boundary', async () => {
    const { model, repository } = setup();
    await repository.createOrUpdateIntegration(
      undefined,
      false,
      'org',
      'Channel',
      undefined,
      'social',
      'ig',
      'instagram',
      'new-access',
      'new-refresh'
    );
    expect(model.upsert.mock.calls[0][0].update.refreshToken).toBe(
      'enc:v1:cipher:new-refresh'
    );
  });
  it('limits shared token updates to the organization and selected profile', async () => {
    const { model, repository } = setup();
    await repository.createOrUpdateIntegration(
      undefined,
      true,
      'org',
      'Channel',
      undefined,
      'social',
      'ig',
      'instagram',
      'new-access',
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      'client-a'
    );
    expect(model.updateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org',
      profileId: 'client-a',
    });
  });
});

describe('refresh while transferring a channel', () => {
  const channel = {
    id: 'moving',
    organizationId: 'source',
    profileId: 'profile',
    internalId: 'remote',
    providerIdentifier: 'network',
    refreshToken: 'stored',
  } as any;
  const setup = (organizationId: string) => {
    const integration = {
      update: jest.fn().mockResolvedValue({
        organizationId,
        rootInternalId: 'root',
        profileId: 'profile',
      }),
      updateMany: jest.fn(),
    };
    const tx = { model: { $transaction: (cb: any) => cb({ integration }) } };
    const repo = new IntegrationRepository(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { encrypt: (v: string) => 'cipher:' + v } as any,
      tx as any
    );
    return { repo, integration };
  };

  it('persists rotated credentials by channel ID and denies the stale caller a usable token', async () => {
    const { repo, integration } = setup('destination');
    await expect(
      repo.saveRefreshedTokens(channel, true, {
        accessToken: 'access',
        refreshToken: 'rotated',
        expiresIn: 100,
      })
    ).resolves.toBe(false);
    const { where, data } = integration.update.mock.calls[0][0];
    expect(where).toMatchObject({
      id: 'moving',
      internalId: 'remote',
      providerIdentifier: 'network',
      deletedAt: null,
      refreshToken: 'stored',
      OR: [
        { organizationId: 'source' },
        { transferHistory: { some: { sourceOrganizationId: 'source' } } },
      ],
    });
    expect(data).toMatchObject({
      token: 'enc:v1:cipher:access',
      refreshToken: 'enc:v1:cipher:rotated',
    });
    expect(data).not.toHaveProperty('organizationId');
    expect(integration.updateMany).not.toHaveBeenCalled();
  });

  it('propagates one-time token refresh only to siblings in the current profile', async () => {
    const { repo, integration } = setup('source');
    await expect(
      repo.saveRefreshedTokens(channel, true, { accessToken: 'next' })
    ).resolves.toBe(true);
    expect(integration.updateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'source',
      profileId: 'profile',
      rootInternalId: 'root',
    });
    expect(integration.update.mock.calls[0][0].data).not.toHaveProperty(
      'refreshToken'
    );
  });
});
