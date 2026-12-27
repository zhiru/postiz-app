jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: jest.fn().mockReturnValue({}) },
}));

import { IntegrationRepository } from './integration.repository';

import {
  createMock,
  createPrismaRepositoryMock,
} from '@gitroom/nestjs-libraries/test';
import { PrismaTransaction } from '../prisma.service';

const local = {
  userId: 'admin',
  sourceOrgId: 'org-1',
  targetOrgId: 'org-1',
  integrationId: 'int-1',
  sourceProfileId: 'p-1',
  targetProfileId: 'p-2',
  sourceProvider: 'test',
};

const setup = (
  opts: { profile?: { id: string } | null; repostRules?: number } = {}
) => {
  const tx = {
    ...createPrismaRepositoryMock('profile').model,
    ...createPrismaRepositoryMock('repostRule').model,
    ...createPrismaRepositoryMock('post').model,
    ...createPrismaRepositoryMock('postMetricSnapshot').model,
    ...createPrismaRepositoryMock('statusEvent').model,
    ...createPrismaRepositoryMock('flow').model,
    ...createPrismaRepositoryMock('flowNode').model,
    ...createPrismaRepositoryMock('postOperation').model,
    ...createPrismaRepositoryMock('integration').model,
    ...createPrismaRepositoryMock('userOrganization').model,
    ...createPrismaRepositoryMock('autoPost').model,
    ...createPrismaRepositoryMock('webhooks').model,
    ...createPrismaRepositoryMock('integrationsWebhooks').model,
    ...createPrismaRepositoryMock('tagsPosts').model,
    ...createPrismaRepositoryMock('flowExecution').model,
    ...createPrismaRepositoryMock('integrationTransfer').model,
  };
  tx.userOrganization.count.mockResolvedValue(1);
  tx.profile.findFirst.mockResolvedValue(
    'profile' in opts ? opts.profile : { id: 'p-2' }
  );
  tx.repostRule.count.mockResolvedValue(opts.repostRules ?? 0);
  tx.post.findMany.mockResolvedValue([]);
  tx.postOperation.findMany.mockResolvedValue([]);
  tx.flowNode.findMany.mockResolvedValue([]);
  tx.integration.findFirst.mockResolvedValue({
    internalId: 'account',
    orderItems: [],
  });
  tx.integration.update.mockResolvedValue({ id: 'int-1' });
  const transaction = createMock<PrismaTransaction>();
  const run = jest.fn((callback) => callback(tx));
  transaction.model = { $transaction: run };
  const repo = new IntegrationRepository(
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    transaction
  );
  return { repo, tx, run };
};

describe('IntegrationRepository.transferChannel within an organization', () => {
  it('rechecks membership and the original profile in the same transaction', async () => {
    const { repo, tx, run } = setup();
    tx.userOrganization.count.mockResolvedValueOnce(0);
    await expect(repo.transferChannel(local)).resolves.toEqual({
      blocked: 'forbidden',
    });
    expect(tx.integration.findFirst).not.toHaveBeenCalled();
    tx.integration.findFirst.mockResolvedValueOnce(null);
    await expect(repo.transferChannel(local)).resolves.toEqual({
      blocked: 'integration_not_found',
    });
    expect(tx.integration.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'int-1',
          organizationId: 'org-1',
          profileId: 'p-1',
          providerIdentifier: 'test',
        }),
      })
    );
    expect(run).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' })
    );
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it('checks a profile-specific account key and changes it with the channel, never its public ID', async () => {
    const { repo, tx } = setup();
    const move = () =>
      repo.transferChannel({ ...local, targetInternalId: 'test_target' });
    tx.integration.findUnique
      .mockResolvedValueOnce({ id: 'duplicate' })
      .mockResolvedValueOnce(null);
    await expect(move()).resolves.toEqual({ blocked: 'duplicate' });
    expect(tx.integration.findUnique).toHaveBeenCalledWith({
      where: {
        organizationId_internalId: {
          organizationId: 'org-1',
          internalId: 'test_target',
        },
      },
      select: { id: true },
    });
    expect(tx.integration.update).not.toHaveBeenCalled();
    await expect(move()).resolves.toEqual({ id: 'int-1' });
    expect(tx.integration.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          profileId: 'p-2',
          internalId: 'test_target',
          rootInternalId: 'target',
        },
      })
    );
  });

  it('does not split a rotating token shared by channels in the original profile', async () => {
    const { repo, tx } = setup();
    tx.integration.count.mockResolvedValueOnce(1);
    await expect(
      repo.transferChannel({ ...local, oneTimeToken: true })
    ).resolves.toEqual({ blocked: 'shared_dependencies' });
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it('does not widen a webhook limited to the transferred channel', async () => {
    const { repo, tx } = setup();
    tx.webhooks.count.mockResolvedValueOnce(1);
    await expect(repo.transferChannel(local)).resolves.toEqual({
      blocked: 'shared_dependencies',
    });
    expect(tx.integrationsWebhooks.deleteMany).not.toHaveBeenCalled();
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it.each([
    { id: 'queue:post', result: null },
    { id: 'remote-delete:org-1:p-1:post:123', result: null },
    { id: 'remote-delete:org-1:p-1:post:123', result: '{"status":"unknown"}' },
    { id: 'remote-delete:org-1:p-1:post:123', result: 'not JSON' },
  ])(
    'leaves both profiles untouched while an operation is uncertain (%o)',
    async (receipt) => {
      const { repo, tx } = setup();
      tx.post.findMany.mockResolvedValue([
        {
          id: 'post',
          profileId: 'p-1',
          state: 'PUBLISHED',
          releaseId: '123',
          publishDate: new Date(),
        },
      ]);
      tx.postOperation.findMany.mockResolvedValue([receipt]);
      await expect(repo.transferChannel(local)).resolves.toEqual({
        blocked: 'transfer_busy',
      });
      expect(tx.postOperation.update).not.toHaveBeenCalled();
      expect(tx.post.updateMany).not.toHaveBeenCalled();
      expect(tx.integration.update).not.toHaveBeenCalled();
    }
  );

  it('moves the integration and its profile-scoped rows in one transaction', async () => {
    const { repo, tx } = setup();
    await expect(repo.transferChannel(local)).resolves.toEqual({
      id: 'int-1',
    });
    expect(tx.integration.findUnique).not.toHaveBeenCalled();
    expect(tx.integrationTransfer.upsert).not.toHaveBeenCalled();
    const scope = {
      where: { organizationId: 'org-1', integrationId: 'int-1' },
      data: { profileId: 'p-2' },
    };
    for (const model of ['post', 'statusEvent', 'flow'] as const) {
      expect(tx[model].updateMany).toHaveBeenCalledWith(scope);
    }
    expect(tx.postMetricSnapshot.updateMany).toHaveBeenCalledWith({
      ...scope,
      data: { profileId: 'p-2', scopeKey: '["org-1","p-2"]' },
    });
    expect(tx.integration.update).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: 'int-1',
        organizationId: 'org-1',
        profileId: 'p-1',
        deletedAt: null,
      },
      data: { profileId: 'p-2' },
    });
  });

  it('only accepts a non-deleted profile of the same organization', async () => {
    const { repo, tx } = setup({ profile: null });
    await expect(
      repo.transferChannel({ ...local, targetProfileId: 'p-9' })
    ).resolves.toEqual({
      blocked: 'profile_not_found',
    });
    expect(tx.profile.findFirst).toHaveBeenCalledWith({
      where: { id: 'p-9', organizationId: 'org-1', deletedAt: null },
      select: { id: true },
    });
    expect(tx.integration.update).not.toHaveBeenCalled();
    expect(tx.post.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to move a channel used by an active repost rule', async () => {
    const { repo, tx } = setup({ repostRules: 1 });
    await expect(repo.transferChannel(local)).resolves.toEqual({
      blocked: 'repost_rules',
    });
    expect(tx.integration.update).not.toHaveBeenCalled();
  });
});

describe('IntegrationRepository.resolveTransferredChannel', () => {
  const load = (row: any) => {
    const findFirst = jest.fn().mockResolvedValue(row);
    const repo = new IntegrationRepository(
      { model: { integration: { findFirst } } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    return { repo, findFirst };
  };
  const moved = {
    id: 'channel',
    organizationId: 'destination',
    profileId: 'target',
    transferHistory: [{ createdAt: new Date(20) }],
    posts: [{ organizationId: 'destination', createdAt: new Date(10) }],
    organization: { deletedAt: null as Date | null },
    clientProfile: { deletedAt: null as Date | null },
  };

  it('routes only the exact workflow parent and old owner, never exposes any credential', async () => {
    const { repo, findFirst } = load(moved);
    await expect(
      repo.resolveTransferredChannel('source', 'channel', 'root')
    ).resolves.toEqual({
      id: 'channel',
      organizationId: 'destination',
      profileId: 'target',
      inactive: false,
    });
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'channel',
      transferHistory: { some: { sourceOrganizationId: 'source' } },
      posts: { some: { id: 'root', parentPostId: null } },
    });
    expect(findFirst.mock.calls[0][0].select).not.toHaveProperty('token');
  });

  it('refuses later posts, unrelated posts and unbounded lookups', async () => {
    for (const posts of [
      [{ organizationId: 'destination', createdAt: new Date(21) }],
      [{ organizationId: 'unrelated', createdAt: new Date(10) }],
      [],
    ]) {
      const { repo, findFirst } = load({ ...moved, posts });
      expect(await repo.resolveTransferredChannel('source')).toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
      expect(
        await repo.resolveTransferredChannel('source', undefined, 'root')
      ).toBeNull();
    }
  });

  it('identifies deletion after transfer so cached tasks cannot publish', async () => {
    const { repo } = load({ ...moved, deletedAt: new Date() });
    expect(
      await repo.resolveTransferredChannel('source', 'channel')
    ).toMatchObject({ inactive: true });
  });
});
