jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn().mockResolvedValue(null), set: jest.fn() },
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: jest.fn().mockReturnValue({}) },
}));

import { IntegrationService } from './integration.service';

const setup = (opts: {
  integration?: any;
  creds?: Record<string, any>;
  transfer?: any;
}) => {
  const repo = {
    getIntegrationById: jest
      .fn()
      .mockResolvedValue(
        'integration' in opts
          ? opts.integration
          : { id: 'int-1', profileId: 'p-1', providerIdentifier: 'x' }
      ),
    transferToProfile: jest
      .fn()
      .mockResolvedValue(opts.transfer ?? { id: 'int-1' }),
  };
  const manager = {
    getSocialIntegration: jest.fn().mockReturnValue({ oneTimeToken: true }),
    getProviderCredentials: jest.fn(
      async (_p: string, _o: string, profileId?: string) =>
        opts.creds?.[profileId!]
    ),
  };
  const service = new IntegrationService(
    repo as any,
    {} as any,
    manager as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  return { repo, service, manager };
};

describe('IntegrationService.transferToProfile', () => {
  it('moves the channel when both profiles resolve the same OAuth app', async () => {
    const same = { clientId: 'a', clientSecret: 's' };
    const { repo, service } = setup({ creds: { 'p-1': same, 'p-2': same } });
    await expect(
      service.transferToProfile('org-1', 'int-1', 'p-2')
    ).resolves.toEqual({
      id: 'int-1',
    });
    expect(repo.transferToProfile).toHaveBeenCalledWith(
      'org-1',
      'int-1',
      'p-2'
    );
  });

  it('moves when neither profile has credentials', async () => {
    const { service } = setup({});
    await expect(
      service.transferToProfile('org-1', 'int-1', 'p-2')
    ).resolves.toEqual({
      id: 'int-1',
    });
  });

  it('rejects an integration outside the organization or deleted', async () => {
    const { repo, service } = setup({ integration: null });
    await expect(
      service.transferToProfile('org-2', 'int-1', 'p-2')
    ).rejects.toMatchObject({
      status: 404,
    });
    expect(repo.transferToProfile).not.toHaveBeenCalled();
  });

  it('rejects moving to the profile it already belongs to', async () => {
    const { repo, service } = setup({});
    await expect(
      service.transferToProfile('org-1', 'int-1', 'p-1')
    ).rejects.toMatchObject({
      status: 400,
    });
    expect(repo.transferToProfile).not.toHaveBeenCalled();
  });

  it('rejects when the destination uses another OAuth app, without leaking values', async () => {
    const { repo, service } = setup({
      creds: {
        'p-1': { clientId: 'client-A', clientSecret: 'secret-A' },
        'p-2': { clientId: 'client-B', clientSecret: 'secret-B' },
      },
    });
    const error: any = await service
      .transferToProfile('org-1', 'int-1', 'p-2')
      .catch((e) => e);
    expect(error.status).toBe(409);
    expect(JSON.stringify(error.message)).not.toMatch(/client-|secret-/);
    expect(repo.transferToProfile).not.toHaveBeenCalled();
  });

  it('maps a missing or deleted destination profile to 404', async () => {
    const { service } = setup({ transfer: { blocked: 'profile_not_found' } });
    await expect(
      service.transferToProfile('org-1', 'int-1', 'p-9')
    ).rejects.toMatchObject({
      status: 404,
    });
  });

  it('maps active repost rules to 409', async () => {
    const { service } = setup({ transfer: { blocked: 'repost_rules' } });
    await expect(
      service.transferToProfile('org-1', 'int-1', 'p-2')
    ).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('IntegrationService.transferToOrganization', () => {
  const target = {
    id: 'org-2',
    name: 'Other',
    profiles: [{ id: 'p-2', name: 'Team' }],
  };
  const source = {
    id: 'org-1',
    name: 'Current',
    profiles: [{ id: 'p-1', name: 'Main' }],
  };
  const input = {
    userId: 'admin',
    sourceOrgId: source.id,
    integrationId: 'int-1',
    targetOrgId: target.id,
    targetProfileId: 'p-2',
  };
  const prepare = (destinations = [source, target]) => {
    const { service, repo, manager } = setup({});
    const list = jest.fn().mockResolvedValue(destinations);
    const move = jest.fn().mockResolvedValue({ id: 'int-1' });
    Object.assign(repo, {
      transferDestinations: list,
      transferToOrganization: move,
    });
    const credentials = manager.getProviderCredentials;
    const limit = jest.fn().mockResolvedValue(5);
    return { service, list, move, credentials, limit };
  };

  it('offers only authorized destinations, without channel credentials', async () => {
    const { service, list } = prepare();
    await expect(
      service.transferDestinations('org-1', 'int-1', 'admin')
    ).resolves.toEqual([source, target]);
    expect(list).toHaveBeenCalledWith('admin');
  });

  it.each([[target], [source], [source, { ...target, profiles: [] }]])(
    'denies an unmanageable source, destination or profile before resolving secrets',
    async (...available) => {
      const { service, move, credentials, limit } = prepare(available);
      await expect(
        service.transferToOrganization(input, limit)
      ).rejects.toMatchObject({ status: 403 });
      expect(credentials).not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();
      expect(limit).not.toHaveBeenCalled();
    }
  );

  it('checks both OAuth clients and passes the destination channel limit to the transaction', async () => {
    const { service, move, credentials, limit } = prepare();
    await expect(service.transferToOrganization(input, limit)).resolves.toEqual(
      { id: 'int-1' }
    );
    expect(credentials).toHaveBeenCalledWith('x', 'org-1', 'p-1');
    expect(credentials).toHaveBeenCalledWith('x', 'org-2', 'p-2');
    expect(limit).toHaveBeenCalledWith('org-2');
    expect(move).toHaveBeenCalledWith(
      expect.objectContaining({
        ...input,
        sourceProfileId: 'p-1',
        channelLimit: 5,
      })
    );
  });

  it('refuses incompatible apps without returning either secret', async () => {
    const { service, credentials, move, limit } = prepare();
    credentials
      .mockResolvedValueOnce({ clientId: 'same', clientSecret: 'secret-A' })
      .mockResolvedValueOnce({ clientId: 'same', clientSecret: 'secret-B' });
    await expect(
      service.transferToOrganization(input, limit)
    ).rejects.toMatchObject({
      status: 409,
      message: 'incompatible_credentials',
    });
    expect(move).not.toHaveBeenCalled();
  });

  it.each([
    'duplicate',
    'shared_dependencies',
    'transfer_conflict',
    'transfer_busy',
    'channel_limit',
  ])('reports %s as a conflict', async (blocked) => {
    const { service, move, limit } = prepare();
    move.mockResolvedValue({ blocked });
    await expect(
      service.transferToOrganization(input, limit)
    ).rejects.toMatchObject({
      status: 409,
      message: blocked,
    });
  });
});
