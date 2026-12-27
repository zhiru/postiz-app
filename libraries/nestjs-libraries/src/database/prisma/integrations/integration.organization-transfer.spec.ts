jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: jest.fn().mockReturnValue({}) },
}));

import {
  createMock,
  createPrismaRepositoryMock,
} from '@gitroom/nestjs-libraries/test';
import { IntegrationRepository } from './integration.repository';
import { PrismaTransaction } from '../prisma.service';

const transfer = {
  integrationId: 'channel',
  userId: 'admin',
  sourceOrgId: 'source',
  sourceProfileId: 'one',
  sourceProvider: 'test',
  targetOrgId: 'target',
  targetProfileId: 'two',
};

function setup() {
  const tx = {
    ...createPrismaRepositoryMock('userOrganization').model,
    ...createPrismaRepositoryMock('profile').model,
    ...createPrismaRepositoryMock('integration').model,
    ...createPrismaRepositoryMock('repostRule').model,
    ...createPrismaRepositoryMock('autoPost').model,
    ...createPrismaRepositoryMock('webhooks').model,
    ...createPrismaRepositoryMock('post').model,
    ...createPrismaRepositoryMock('flow').model,
    ...createPrismaRepositoryMock('flowNode').model,
    ...createPrismaRepositoryMock('media').model,
    ...createPrismaRepositoryMock('flowExecution').model,
    ...createPrismaRepositoryMock('postOperation').model,
    ...createPrismaRepositoryMock('integrationTransfer').model,
  };
  tx.userOrganization.count.mockResolvedValue(2);
  tx.profile.findFirst.mockResolvedValue({ id: 'two' });
  tx.integration.findFirst.mockResolvedValue({
    internalId: 'provider-account',
    orderItems: [],
  });
  tx.post.findMany.mockResolvedValue([]);
  tx.postOperation.findMany.mockResolvedValue([]);
  tx.flowNode.findMany.mockResolvedValue([]);
  const transaction = createMock<PrismaTransaction>();
  const run = jest.fn((callback) => callback(tx));
  transaction.model = { $transaction: run };
  const repository = new IntegrationRepository(
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    createMock(),
    transaction
  );
  return {
    tx,
    run,
    move: (options: { channelLimit?: number; oneTimeToken?: boolean } = {}) =>
      repository.transferChannel({ ...transfer, ...options }),
  };
}

describe('IntegrationRepository.transferChannel', () => {
  it('revalidates both administrator memberships in the serializable transaction', async () => {
    const { tx, run, move } = setup();
    tx.userOrganization.count.mockResolvedValue(1);
    await expect(move()).resolves.toEqual({ blocked: 'forbidden' });
    expect(run).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'Serializable' })
    );
    expect(tx.userOrganization.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        userId: 'admin',
        disabled: false,
        organizationId: { in: ['source', 'target'] },
        role: { in: ['ADMIN', 'SUPERADMIN'] },
        organization: { deletedAt: null },
      }),
    });
    expect(tx.integration.findFirst).not.toHaveBeenCalled();
  });

  it('does not transfer an integration moved since the credentials were checked', async () => {
    const { tx, move } = setup();
    tx.integration.findFirst.mockResolvedValue(null);
    await expect(move()).resolves.toEqual({ blocked: 'integration_not_found' });
    expect(tx.integration.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'source',
          profileId: 'one',
          id: 'channel',
          deletedAt: null,
        }),
      })
    );
  });

  it('checks the destination account identity, including soft-deleted rows', async () => {
    const { tx, move } = setup();
    tx.integration.findUnique.mockResolvedValue({ id: 'duplicate' });
    await expect(move()).resolves.toEqual({ blocked: 'duplicate' });
    expect(tx.integration.findUnique).toHaveBeenCalledWith({
      where: {
        organizationId_internalId: {
          organizationId: 'target',
          internalId: 'provider-account',
        },
      },
      select: { id: true },
    });
    expect(tx.post.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    { state: 'QUEUE', publishDate: new Date(Date.now() + 60000) },
    { state: 'QUEUE', publishDate: new Date(Date.now() - 60000) },
    { state: 'PUBLISHED', releaseId: 'missing', publishDate: new Date() },
    {
      state: 'PUBLISHED',
      intervalInDays: 3,
      publishDate: new Date(Date.now() - 3 * 86400000 + 60000),
    },
  ])('blocks pending or uncertain publications (%o)', async (post) => {
    const { tx, move } = setup();
    tx.post.findMany.mockResolvedValue([
      { ...post, id: 'post', profileId: 'one' },
    ]);
    await expect(move()).resolves.toEqual({ blocked: 'transfer_busy' });
    expect(tx.integrationTransfer.upsert).not.toHaveBeenCalled();
    expect(tx.post.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to change ownership of shared repost rules', async () => {
    const { tx, move } = setup();
    tx.repostRule.count.mockResolvedValue(1);
    await expect(move()).resolves.toEqual({ blocked: 'repost_rules' });
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it('counts disabled channels toward the destination limit, matching the billing policy', async () => {
    const { tx, move } = setup();
    tx.integration.findFirst.mockResolvedValue({
      internalId: 'provider-account',
      disabled: true,
      orderItems: [],
    });
    tx.integration.count.mockResolvedValue(2);
    await expect(move({ channelLimit: 2 })).resolves.toEqual({
      blocked: 'channel_limit',
    });
    expect(tx.integration.count).toHaveBeenCalledWith({
      where: {
        organizationId: 'target',
        refreshNeeded: false,
        deletedAt: null,
        OR: [{ profileId: null }, { clientProfile: { deletedAt: null } }],
      },
    });
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it('rejects a shared rotating authorization before changing either channel', async () => {
    const { tx, move } = setup();
    tx.integration.count.mockResolvedValue(1);
    await expect(move({ oneTimeToken: true })).resolves.toEqual({
      blocked: 'shared_dependencies',
    });
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it.each([
    { id: 'queue:a', result: null },
    { id: 'remote-delete:source:one:a:remote', result: '{"status":"unknown"}' },
  ])('keeps ambiguous operations in the source scope (%o)', async (receipt) => {
    const { tx, move } = setup();
    tx.post.findMany.mockResolvedValue([
      {
        id: 'a',
        profileId: 'one',
        releaseId: 'remote',
        state: 'PUBLISHED',
        publishDate: new Date(),
      },
    ]);
    tx.postOperation.findMany.mockResolvedValue([receipt]);
    await expect(move()).resolves.toEqual({ blocked: 'transfer_busy' });
    expect(tx.post.updateMany).not.toHaveBeenCalled();
  });

  it('leaves drafts with media outside the source profile untouched', async () => {
    const { tx, move } = setup();
    tx.post.findMany.mockResolvedValue([
      {
        id: 'a',
        profileId: 'one',
        state: 'DRAFT',
        publishDate: new Date(),
        image: JSON.stringify([{ id: 'foreign', path: '/foreign.png' }]),
      },
    ]);
    tx.media.findMany.mockResolvedValue([]);
    await expect(move()).resolves.toEqual({ blocked: 'shared_dependencies' });
    expect(tx.media.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'source',
          AND: expect.arrayContaining([
            { OR: [{ profileId: 'one' }, { profileId: null }] },
          ]),
        }),
      })
    );
    expect(tx.post.updateMany).not.toHaveBeenCalled();
    expect(tx.integration.update).not.toHaveBeenCalled();
  });

  it('rejects an unready thumbnail even when its path matches the ready video thumbnail', async () => {
    const { tx, move } = setup();
    tx.post.findMany.mockResolvedValue([
      {
        id: 'a',
        profileId: 'one',
        state: 'DRAFT',
        publishDate: new Date(),
        image: JSON.stringify([
          { id: 'video', path: '/video.mp4', thumbnail: '/cover.png' },
        ]),
      },
    ]);
    tx.media.findMany.mockResolvedValue([
      {
        id: 'video',
        path: '/video.mp4',
        thumbnail: '/cover.png',
        status: 'ready',
      },
      { id: 'cover', path: '/cover.png', status: 'processing' },
    ]);
    await expect(move()).resolves.toEqual({ blocked: 'shared_dependencies' });
    expect(tx.post.update).not.toHaveBeenCalled();
  });

  it('reports a transaction conflict and does not replay a transfer', async () => {
    const { run, move } = setup();
    run.mockRejectedValueOnce({ code: 'P2034' });
    await expect(move()).resolves.toEqual({ blocked: 'transfer_conflict' });
    expect(run).toHaveBeenCalledTimes(1);
  });
});
