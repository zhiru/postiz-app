jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: jest.fn().mockReturnValue({}) },
}));

import { IntegrationRepository } from './integration.repository';

const setup = (opts: { profile?: any; repostRules?: number } = {}) => {
  const tx: any = {
    profile: {
      findFirst: jest
        .fn()
        .mockResolvedValue('profile' in opts ? opts.profile : { id: 'p-2' }),
    },
    repostRule: { count: jest.fn().mockResolvedValue(opts.repostRules ?? 0) },
    post: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    postMetricSnapshot: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    statusEvent: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    flow: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    flowNode: { findMany: jest.fn().mockResolvedValue([]) },
    integration: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ organizationId: 'org-1', profileId: 'p-1' }),
      update: jest.fn().mockResolvedValue({ id: 'int-1' }),
    },
  };
  const transaction = { model: { $transaction: (fn: any) => fn(tx) } };
  const repo = new IntegrationRepository(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    transaction as any
  );
  return { repo, tx };
};

describe('IntegrationRepository.transferToProfile', () => {
  it('moves the integration and its profile-scoped rows in one transaction', async () => {
    const { repo, tx } = setup();
    await expect(
      repo.transferToProfile('org-1', 'int-1', 'p-2')
    ).resolves.toEqual({
      id: 'int-1',
    });
    const scope = {
      where: { organizationId: 'org-1', integrationId: 'int-1' },
      data: { profileId: 'p-2' },
    };
    for (const model of ['post', 'statusEvent', 'flow']) {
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
      repo.transferToProfile('org-1', 'int-1', 'p-9')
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
    await expect(
      repo.transferToProfile('org-1', 'int-1', 'p-2')
    ).resolves.toEqual({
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
