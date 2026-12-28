jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
// integration.manager puxa todos os providers sociais (nostr-tools e ESM e
// quebra o ts-jest); redis abre conexao no load do modulo. Mocks seguem o
// padrao dos demais specs do repo.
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
import { SYSTEM_USER_PAGE_TOKEN_TTL } from '@gitroom/nestjs-libraries/integrations/meta-system-user.service';

const makeService = (repo: any) =>
  new IntegrationService(
    repo,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );

describe('IntegrationService', () => {
  it('uses the dashboard profile when loading and saving a page selection', async () => {
    const repo = { getIntegrationById: jest.fn().mockResolvedValue(null) };
    const service = makeService(repo);
    await service.getIntegrationById('org', 'authorization', 'active');
    await expect(
      service.saveProviderPage('org', 'authorization', { page: '123' }, 'active')
    ).rejects.toMatchObject({ status: 404 });
    expect(repo.getIntegrationById.mock.calls).toEqual([
      ['org', 'authorization', 'active'],
      ['org', 'authorization', 'active'],
    ]);
  });

  describe('validateIntegrationProfile', () => {
    it('retorna sem validar quando profileId ausente e perfil nao obrigatorio', async () => {
      const repo = { getIntegrationById: jest.fn() };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', undefined)
      ).resolves.toBeUndefined();
      expect(repo.getIntegrationById).not.toHaveBeenCalled();
    });

    it('lanca quando profileId ausente e requireProfile e true', async () => {
      const repo = { getIntegrationById: jest.fn() };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', undefined, {
          requireProfile: true,
        })
      ).rejects.toThrow();
      expect(repo.getIntegrationById).not.toHaveBeenCalled();
    });

    it('lanca quando integration nao encontrada', async () => {
      const repo = { getIntegrationById: jest.fn().mockResolvedValue(null) };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', 'prof-1')
      ).rejects.toThrow('Integration not found');
    });

    it('lanca quando integration pertence a outro perfil', async () => {
      const repo = {
        getIntegrationById: jest
          .fn()
          .mockResolvedValue({ id: 'int-1', profileId: 'prof-2' }),
      };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', 'prof-1')
      ).rejects.toThrow('Integration does not belong to this profile');
    });

    it('passa quando integration pertence ao perfil', async () => {
      const repo = {
        getIntegrationById: jest
          .fn()
          .mockResolvedValue({ id: 'int-1', profileId: 'prof-1' }),
      };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', 'prof-1')
      ).resolves.toBeUndefined();
    });

    it('passa quando integration legada sem perfil', async () => {
      const repo = {
        getIntegrationById: jest
          .fn()
          .mockResolvedValue({ id: 'int-1', profileId: null }),
      };
      const service = makeService(repo);

      await expect(
        service.validateIntegrationProfile('org-1', 'int-1', 'prof-1')
      ).resolves.toBeUndefined();
    });
  });

  describe('disconnectChannel', () => {
    const buildService = (
      repo: any,
      notification: any,
      statusEvent: any = {}
    ) =>
      new IntegrationService(
        repo,
        {} as any,
        {} as any,
        notification,
        {} as any,
        {} as any,
        {} as any,
        statusEvent,
        {} as any
      );

    const integration = {
      id: 'int-1',
      name: 'Canal X',
      picture: 'https://cdn/x.jpg',
      providerIdentifier: 'linkedin',
      profileId: 'prof-9',
    } as any;

    it('notifica, registra no historico e repassa o motivo (reason) ao marcar desconectado', async () => {
      const repo = { markRefreshNeeded: jest.fn().mockResolvedValue(true) };
      const statusEvent = { record: jest.fn().mockResolvedValue(undefined) };
      const service = buildService(repo, {}, statusEvent);
      const notify = jest
        .spyOn(service, 'informAboutRefreshError')
        .mockResolvedValue(undefined as any);

      await service.disconnectChannel(
        'org-1',
        integration,
        'ApplicationFailure: expired'
      );

      expect(repo.markRefreshNeeded).toHaveBeenCalledWith(
        'org-1',
        'int-1',
        'ApplicationFailure: expired'
      );
      expect(notify).toHaveBeenCalledTimes(1);
      // Evento CHANNEL_DISCONNECT com snapshot do canal + perfil de origem.
      expect(statusEvent.record).toHaveBeenCalledTimes(1);
      expect(statusEvent.record).toHaveBeenCalledWith({
        organizationId: 'org-1',
        type: 'CHANNEL_DISCONNECT',
        severity: 'CRITICAL',
        message: 'ApplicationFailure: expired',
        profileId: 'prof-9',
        integrationId: 'int-1',
        channelName: 'Canal X',
        channelPicture: 'https://cdn/x.jpg',
        providerIdentifier: 'linkedin',
      });
    });

    it('nao notifica nem registra quando o canal ja estava desconectado (sem transicao)', async () => {
      const repo = { markRefreshNeeded: jest.fn().mockResolvedValue(false) };
      const statusEvent = { record: jest.fn().mockResolvedValue(undefined) };
      const service = buildService(repo, {}, statusEvent);
      const notify = jest
        .spyOn(service, 'informAboutRefreshError')
        .mockResolvedValue(undefined as any);

      await service.disconnectChannel('org-1', integration);

      expect(notify).not.toHaveBeenCalled();
      expect(statusEvent.record).not.toHaveBeenCalled();
    });
  });

  describe('createOrUpdateIntegration (fail-soft do avatar)', () => {
    it('persiste a integracao com a picture original quando o upload do avatar falha', async () => {
      const repo = {
        createOrUpdateIntegration: jest.fn().mockResolvedValue({ id: 'int-1' }),
      };
      const service = new IntegrationService(
        repo as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any
      );
      (service as any).storage = {
        uploadSimple: jest.fn().mockRejectedValue(new Error('R2 403')),
      };
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await service.createOrUpdateIntegration(
        undefined,
        false,
        'org-1',
        'Canal X',
        'https://provider.example/avatar.jpg',
        'social',
        'internal-1',
        'linkedin',
        'tok'
      );

      // 5o arg posicional (indice 4) do repo = a picture; deve ser a original.
      expect(repo.createOrUpdateIntegration).toHaveBeenCalledTimes(1);
      expect(repo.createOrUpdateIntegration.mock.calls[0][4]).toBe(
        'https://provider.example/avatar.jpg'
      );
    });
  });

  describe('refreshTokens', () => {
    // Sem system user token por padrao — preserva o comportamento legado
    // (desconectar quando o refresh falha) nos testes existentes.
    const buildService = (
      repo: any,
      manager: any,
      metaSystemUser: any = {
        resolveHealedToken: jest.fn().mockResolvedValue(null),
      }
    ) =>
      new IntegrationService(
        repo,
        {} as any,
        manager,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        metaSystemUser
      );

    it('nao aborta o lote quando um canal falha o refresh (continue, nao return)', async () => {
      const integrations: any[] = [
        {
          id: 'int-1',
          name: 'A',
          providerIdentifier: 'linkedin',
          organizationId: 'org-1',
          refreshToken: 'r1',
          profileId: null,
        },
        {
          id: 'int-2',
          name: 'B',
          providerIdentifier: 'linkedin',
          organizationId: 'org-1',
          refreshToken: 'r2',
          profileId: null,
        },
      ];
      const repo = {
        needsToBeRefreshed: jest.fn().mockResolvedValue(integrations),
      };
      const manager = {
        getSocialIntegration: jest
          .fn()
          .mockReturnValue({ oneTimeToken: false }),
      };
      const service = buildService(repo, manager);

      // 1o canal falha o refresh, 2o renova com sucesso.
      jest
        .spyOn(service, 'refreshToken')
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce({
          refreshToken: 'nr',
          accessToken: 'na',
          expiresIn: 100,
        } as any);
      const disconnect = jest
        .spyOn(service, 'disconnectChannel')
        .mockResolvedValue(undefined as any);
      const saveTokens = jest
        .spyOn(service, 'saveRefreshedTokens')
        .mockResolvedValue(undefined as any);

      await service.refreshTokens();

      // canal 1 desconectado, canal 2 renovado — prova que o loop nao abortou.
      expect(disconnect).toHaveBeenCalledTimes(1);
      expect(disconnect).toHaveBeenCalledWith(
        'org-1',
        integrations[0],
        'Automatic token refresh failed'
      );
      expect(saveTokens).toHaveBeenCalledTimes(1);
    });

    it('cura canal facebook via system user no lote sem desconectar', async () => {
      const fbIntegration: any = {
        id: 'int-fb',
        name: 'Pagina X',
        providerIdentifier: 'facebook',
        organizationId: 'org-1',
        internalId: '755639424460731',
        refreshToken: 'r1',
        profileId: 'prof-1',
      };
      const repo = {
        needsToBeRefreshed: jest.fn().mockResolvedValue([fbIntegration]),
      };
      const provider = {
        identifier: 'facebook',
        oneTimeToken: false,
        noNativeRefresh: true,
      };
      const manager = {
        getSocialIntegration: jest.fn().mockReturnValue(provider),
      };
      const healed = {
        id: '755639424460731',
        name: 'Pagina X',
        accessToken: 'EAA-healed',
        refreshToken: 'EAA-healed',
        expiresIn: SYSTEM_USER_PAGE_TOKEN_TTL,
        picture: '',
        username: '',
      };
      const metaSystemUser = {
        resolveHealedToken: jest.fn().mockResolvedValue(healed),
      };
      const service = buildService(repo, manager, metaSystemUser);

      // Stub sem refresh nativo: o refresh interno falha.
      jest.spyOn(service, 'refreshToken').mockResolvedValue(false);
      const disconnect = jest
        .spyOn(service, 'disconnectChannel')
        .mockResolvedValue(undefined as any);
      const saveTokens = jest
        .spyOn(service, 'saveRefreshedTokens')
        .mockResolvedValue(undefined as any);

      await service.refreshTokens();

      expect(metaSystemUser.resolveHealedToken).toHaveBeenCalledWith(
        fbIntegration,
        provider
      );
      // Curou: persiste o token novo com a expiracao longa e NAO desconecta.
      expect(saveTokens).toHaveBeenCalledTimes(1);
      expect(saveTokens).toHaveBeenCalledWith(fbIntegration, false, healed);
      expect(disconnect).not.toHaveBeenCalled();
    });

    it('pula canal sem refresh nativo e sem system user (nao desconecta — falso positivo)', async () => {
      const fbIntegration: any = {
        id: 'int-fb',
        name: 'Pagina X',
        providerIdentifier: 'facebook',
        organizationId: 'org-1',
        internalId: '755639424460731',
        refreshToken: 'r1',
        profileId: null,
      };
      const repo = {
        needsToBeRefreshed: jest.fn().mockResolvedValue([fbIntegration]),
      };
      const manager = {
        getSocialIntegration: jest.fn().mockReturnValue({
          identifier: 'facebook',
          oneTimeToken: false,
          noNativeRefresh: true,
        }),
      };
      const service = buildService(repo, manager);

      jest.spyOn(service, 'refreshToken').mockResolvedValue(false);
      const disconnect = jest
        .spyOn(service, 'disconnectChannel')
        .mockResolvedValue(undefined as any);
      const saveTokens = jest
        .spyOn(service, 'saveRefreshedTokens')
        .mockResolvedValue(undefined as any);

      await service.refreshTokens();

      // O token de Pagina pode continuar valido (a expiracao registrada e
      // sintetica); desconectar aqui era o falso positivo que derrubava
      // canal saudavel. A morte real do token e tratada no post-time.
      expect(disconnect).not.toHaveBeenCalled();
      expect(saveTokens).not.toHaveBeenCalled();
    });

    it('nao derruba o lote quando o processamento de um canal lanca', async () => {
      const integrations: any[] = [
        {
          id: 'int-1',
          name: 'A',
          providerIdentifier: 'linkedin',
          organizationId: 'org-1',
          refreshToken: 'r1',
          profileId: null,
        },
        {
          id: 'int-2',
          name: 'B',
          providerIdentifier: 'linkedin',
          organizationId: 'org-1',
          refreshToken: 'r2',
          profileId: null,
        },
      ];
      const repo = {
        needsToBeRefreshed: jest.fn().mockResolvedValue(integrations),
      };
      const manager = {
        getSocialIntegration: jest
          .fn()
          .mockReturnValue({ oneTimeToken: false }),
      };
      const service = buildService(repo, manager);

      jest
        .spyOn(service, 'refreshToken')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({
          refreshToken: 'nr',
          accessToken: 'na',
          expiresIn: 100,
        } as any);
      const saveTokens = jest
        .spyOn(service, 'saveRefreshedTokens')
        .mockResolvedValue(undefined as any);
      jest.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(service.refreshTokens()).resolves.toBeUndefined();
      expect(saveTokens).toHaveBeenCalledTimes(1);
    });
  });
});

describe('IntegrationService reusable account authorization', () => {
  const source = {
    id: 'source',
    organizationId: 'org',
    profileId: 'profile',
    providerIdentifier: 'instagram',
    rootInternalId: 'fb-user',
    token: 'page-token',
    refreshToken: 'user-token',
    inBetweenSteps: false,
  };
  const account = { id: '123', pageId: '456' };
  const setup = () => {
    const repo = {
      getIntegrationById: jest.fn().mockResolvedValue({
        ...source,
        inBetweenSteps: true,
      }),
      getAccountAuthorization: jest.fn().mockResolvedValue(source),
      connectAuthorizedAccount: jest
        .fn()
        .mockResolvedValue({ id: 'created', created: true }),
      finishAccountSelection: jest.fn(),
      getConnectedAccount: jest.fn().mockResolvedValue(null),
    };
    const provider = {
      reusableAccountAuthorization: true,
      pages: jest.fn(),
      fetchPageInformation: jest
        .fn()
        .mockResolvedValue({
          id: '123',
          name: 'Account',
          access_token: 'new-page-token',
          username: 'account',
        }),
    };
    const refresh = {
      startRefreshWorkflow: jest.fn().mockResolvedValue(false),
    };
    const service = new IntegrationService(
      repo as any,
      {} as any,
      { getSocialIntegration: () => provider } as any,
      {} as any,
      refresh as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    return { repo, provider, refresh, service };
  };

  it('requires the same authorization for a dashboard single-page save as for listing', async () => {
    const { repo, provider, service } = setup();
    repo.getAccountAuthorization.mockResolvedValue(null);
    await expect(
      service.saveProviderPage('org', 'source', account, 'profile')
    ).rejects.toMatchObject({ status: 404 });
    expect(repo.getAccountAuthorization).toHaveBeenCalledWith(
      'org',
      'source',
      'profile'
    );
    expect(provider.fetchPageInformation).not.toHaveBeenCalled();
  });

  it('keeps the public selection scoped by the previously validated OAuth state', async () => {
    const { repo, provider, service } = setup();
    provider.fetchPageInformation.mockRejectedValue(new Error('selection'));
    await expect(
      service.saveProviderPage('org', 'source', account)
    ).rejects.toThrow('selection');
    expect(repo.getAccountAuthorization).not.toHaveBeenCalled();
    expect(provider.fetchPageInformation).toHaveBeenCalledWith(
      'page-token',
      account
    );
  });

  it('keeps the disabled reason but excludes provider secrets from page results', async () => {
    const { repo, provider, service } = setup();
    const item = {
      id: 'page-456',
      pageId: '456',
      name: 'Example',
      disabledReason: 'no_instagram_linked',
    };
    provider.pages.mockResolvedValue([{ ...item, access_token: 'private' }]);
    const result = await service.providerAccounts('org', 'source', 'profile');
    expect(repo.getAccountAuthorization).toHaveBeenCalledWith(
      'org',
      'source',
      'profile'
    );
    expect(result).toEqual([item]);
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('scopes the source to organization and profile, reuses the user token, and creates once per account', async () => {
    const { repo, provider, service, refresh } = setup();
    const result = await service.connectProviderAccounts(
      'org',
      'source',
      'profile',
      [account, account]
    );
    expect(repo.getAccountAuthorization).toHaveBeenCalledWith(
      'org',
      'source',
      'profile'
    );
    expect(provider.fetchPageInformation).toHaveBeenCalledWith(
      'user-token',
      account
    );
    expect(repo.connectAuthorizedAccount).toHaveBeenCalledTimes(1);
    expect(refresh.startRefreshWorkflow).toHaveBeenCalledWith(
      'org',
      'created',
      provider
    );
    expect(result.results).toEqual([{ id: '123', status: 'connected' }]);
    expect(JSON.stringify(result)).not.toContain('token');
  });
  it('rejects an inaccessible source before making a provider request', async () => {
    const { repo, provider, service } = setup();
    repo.getAccountAuthorization.mockResolvedValue(null);
    await expect(
      service.connectProviderAccounts('org', 'source', 'other-profile', [
        account,
      ])
    ).rejects.toMatchObject({ status: 404 });
    expect(provider.fetchPageInformation).not.toHaveBeenCalled();
  });
  it('never updates an already connected account or its refresh workflow', async () => {
    const { repo, provider, refresh, service } = setup();
    repo.getConnectedAccount.mockResolvedValue({ id: 'active' });
    expect(
      (
        await service.connectProviderAccounts('org', 'source', 'profile', [
          account,
        ])
      ).results[0].status
    ).toBe('already_connected');
    expect(repo.connectAuthorizedAccount).not.toHaveBeenCalled();
    expect(provider.fetchPageInformation).not.toHaveBeenCalled();
    expect(refresh.startRefreshWorkflow).not.toHaveBeenCalled();
  });
  it('reports partial failure without discarding successful connections or leaking provider details', async () => {
    const { repo, provider, service } = setup();
    provider.fetchPageInformation.mockRejectedValueOnce(
      new Error('secret=user-token')
    );
    const result = await service.connectProviderAccounts(
      'org',
      'source',
      'profile',
      [account, { id: '789', pageId: '987' }]
    );
    expect(result.results.map((x) => x.status)).toEqual([
      'failed',
      'connected',
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(repo.finishAccountSelection).not.toHaveBeenCalled();
  });
  it('stops provider reads after rate limiting, preserving existing channels', async () => {
    const { repo, provider, service } = setup();
    provider.fetchPageInformation.mockRejectedValueOnce({ status: 429 });
    const result = await service.connectProviderAccounts(
      'org',
      'source',
      'profile',
      [account, { id: '789', pageId: '987' }]
    );
    expect(result.results.map((x) => x.status)).toEqual([
      'rate_limited',
      'rate_limited',
    ]);
    expect(provider.fetchPageInformation).toHaveBeenCalledTimes(1);
    expect(repo.connectAuthorizedAccount).not.toHaveBeenCalled();
  });
  it('uses the pending token without changing the source until all selections succeed', async () => {
    const { repo, provider, service } = setup();
    repo.getAccountAuthorization.mockResolvedValue({
      ...source,
      inBetweenSteps: true,
      token: 'pending-user-token',
    });
    await service.connectProviderAccounts('org', 'source', 'profile', [
      account,
    ]);
    expect(provider.fetchPageInformation).toHaveBeenCalledWith(
      'pending-user-token',
      account
    );
    expect(repo.finishAccountSelection).toHaveBeenCalledWith(
      'org',
      'source',
      'profile'
    );
  });
  it('enforces the remaining plan capacity for each newly connected account', async () => {
    const { repo, provider, service } = setup();
    (repo as any).getIntegrationsList = jest
      .fn()
      .mockResolvedValue([{ refreshNeeded: false, inBetweenSteps: false }]);
    expect(
      (
        await service.connectProviderAccounts(
          'org',
          'source',
          'profile',
          [account],
          1
        )
      ).results[0].status
    ).toBe('limit_reached');
    expect(provider.fetchPageInformation).not.toHaveBeenCalled();
    expect(repo.connectAuthorizedAccount).not.toHaveBeenCalled();
  });
  it('keeps a fresh pending authorization when every selected channel was already connected', async () => {
    const { repo, service } = setup();
    repo.getAccountAuthorization.mockResolvedValue({ ...source, inBetweenSteps: true });
    repo.getConnectedAccount.mockResolvedValue({ id: 'active' });
    expect((await service.connectProviderAccounts('org', 'source', 'profile', [account])).results).toEqual([{ id: '123', status: 'already_connected' }]);
    expect(repo.finishAccountSelection).not.toHaveBeenCalled();
  });

});
