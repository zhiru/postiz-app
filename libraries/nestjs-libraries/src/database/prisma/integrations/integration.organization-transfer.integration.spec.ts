// Opt-in PostgreSQL acceptance test. Use a local postiz_test_93 database
// initialized with the current Prisma schema, and RUN_CHANNEL_TRANSFER_TEST=1.
// No worker or real account is involved.
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: jest.fn().mockReturnValue({}) },
}));

import { randomUUID } from 'crypto';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import {
  decryptIntegrationToken,
  encryptIntegrationToken,
} from '@gitroom/nestjs-libraries/crypto/integration-token.helper';
import { createMock } from '@gitroom/nestjs-libraries/test';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '../prisma.service';
import { IntegrationRepository } from './integration.repository';

const suite =
  process.env.RUN_CHANNEL_TRANSFER_TEST === '1' ? describe : describe.skip;

suite('Channel transfer in PostgreSQL', () => {
  let db: PrismaService;
  const encryption = new EncryptionService();
  const userId = randomUUID();
  const source = { organizationId: randomUUID(), profileId: randomUUID() };
  const target = { organizationId: randomUUID(), profileId: randomUUID() };
  const integrationId = randomUUID();
  const input = {
    integrationId,
    sourceOrgId: source.organizationId,
    sourceProfileId: source.profileId,
    targetOrgId: target.organizationId,
    targetProfileId: target.profileId,
    userId,
    sourceProvider: 'test',
  };
  const inSource = { ...source, integrationId };
  const inTarget = { ...target, integrationId };
  const orgs = { in: [source.organizationId, target.organizationId] };
  const owned = { organizationId: orgs };
  const repository = (client: PrismaService) =>
    new IntegrationRepository(
      new PrismaRepository<'integration'>(client),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      createMock(),
      encryption,
      new PrismaTransaction(client)
    );

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL);
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/postiz_test_93'
    )
      throw new Error('Use a dedicated local postiz_test_93 database.');
    db = new PrismaService();
    await db.user.create({
      data: {
        id: userId,
        email: userId + '@example.test',
        providerName: 'LOCAL',
        timezone: 0,
      },
      select: { id: true },
    });
    for (const scope of [source, target]) {
      await db.organization.create({
        data: {
          id: scope.organizationId,
          name: scope.organizationId,
          users: { create: { userId, role: 'ADMIN' } },
          profiles: {
            create: { id: scope.profileId, name: 'Profile', slug: 'profile' },
          },
        },
        select: { id: true },
      });
    }
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.$transaction([
        db.flow.deleteMany({ where: owned }),
        db.socialComments.deleteMany({ where: owned }),
        db.comments.deleteMany({ where: owned }),
        db.reviewLink.deleteMany({ where: owned }),
        db.postOperation.deleteMany({ where: owned }),
        db.postMetricSnapshot.deleteMany({ where: owned }),
        db.tagsPosts.deleteMany({ where: { post: owned } }),
        db.tags.deleteMany({ where: { orgId: orgs } }),
        db.integrationsWebhooks.deleteMany({ where: { webhook: owned } }),
        db.webhooks.deleteMany({ where: owned }),
        db.post.deleteMany({ where: owned }),
        db.integration.deleteMany({ where: owned }),
        db.media.deleteMany({ where: owned }),
        db.profile.deleteMany({ where: owned }),
        db.userOrganization.deleteMany({ where: owned }),
        db.organization.deleteMany({ where: { id: orgs } }),
        db.user.delete({ where: { id: userId } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  });

  it('rolls back a late failure, then transfers exactly the selected channel and its references', async () => {
    const other = randomUUID();
    await db.integration.createMany({
      data: [integrationId, other].map((id) => ({
        id,
        ...source,
        name: id,
        type: 'social',
        internalId: id,
        providerIdentifier: 'test',
        token: encryptIntegrationToken(encryption, randomUUID()),
        refreshToken: encryptIntegrationToken(encryption, randomUUID()),
        tokenEncrypted: true,
      })),
    });
    const shared = await db.media.create({
      data: { ...source, name: 'shared.png', path: '/shared.png' },
    });
    const image = JSON.stringify([
      { id: shared.id, path: shared.path, alt: 'Caption' },
    ]);
    const cover = await db.media.create({
      data: { ...source, name: 'cover.png', path: '/cover.png' },
    });
    const settings = JSON.stringify({
      cover: { id: cover.id, path: cover.path },
      original: true,
    });
    const scheduled = {
      ...inSource,
      image,
      settings,
      group: randomUUID(),
      content: 'Test',
      intervalInDays: 7,
      publishDate: new Date(Date.now() + 86400000),
    };
    const post = await db.post.create({ data: scheduled });
    const released = await db.post.create({
      data: {
        ...scheduled,
        state: 'PUBLISHED',
        publishDate: new Date(Date.now() - 86400000),
        intervalInDays: null,
        group: randomUUID(),
        releaseId: 'remote',
        externalId: 'remote',
      },
    });
    const receipt = (scope: typeof source) =>
      `remote-delete:${scope.organizationId}:${scope.profileId}:${released.id}:remote`;
    await db.postOperation.create({
      data: {
        ...source,
        id: receipt(source),
        requestHash: 'remote',
        result: JSON.stringify({ status: 'deleted' }),
      },
    });
    const sibling = await db.post.create({
      data: { ...scheduled, integrationId: other, group: randomUUID() },
    });
    const tag = await db.tags.create({
      data: {
        orgId: source.organizationId,
        profileId: source.profileId,
        name: 'Tag',
        color: '#ccc',
        posts: { create: [{ postId: post.id }, { postId: sibling.id }] },
      },
    });
    const webhook = await db.webhooks.create({
      data: {
        ...source,
        name: 'Test',
        url: 'https://example.test',
        integrations: { create: [{ integrationId }] },
      },
    });
    const link = await db.reviewLink.create({
      data: {
        postId: post.id,
        organizationId: source.organizationId,
        tokenHash: randomUUID(),
        createdById: userId,
      },
    });
    await db.comments.create({
      data: {
        postId: post.id,
        organizationId: source.organizationId,
        content: 'Review',
        reviewLinkId: link.id,
        userId,
        displayName: 'Internal display name',
        guestName: 'Reviewer',
        guestEmail: 'guest@example.test',
        guestIp: '192.0.2.1',
        guestUserAgent: 'test',
      },
    });
    await db.socialComments.create({
      data: {
        postId: post.id,
        integrationId,
        organizationId: source.organizationId,
        providerCommentId: randomUUID(),
        content: 'Comment',
        publishedAt: new Date(),
      },
    });
    await db.postMetricSnapshot.create({
      data: {
        ...inSource,
        postId: post.id,
        remoteId: randomUUID(),
        scopeKey: JSON.stringify([source.organizationId, source.profileId]),
        capturedAt: new Date(),
        capturedHour: new Date(),
        source: 'test',
        status: 'ok',
        metrics: {},
      },
    });
    const flow = await db.flow.create({
      data: {
        ...inSource,
        name: 'Automation',
        status: 'ACTIVE',
        nodes: {
          create: {
            type: 'SEND_DM',
            data: JSON.stringify({ media: { id: shared.id, type: 'image' } }),
            positionX: 0,
            positionY: 0,
          },
        },
      },
    });

    const repo = repository(db);
    const before = await repo.getIntegrationById(
      source.organizationId,
      integrationId
    );
    await expect(repo.transferToOrganization(input)).resolves.toEqual({
      blocked: 'shared_dependencies',
    });
    expect(
      await db.integrationsWebhooks.count({
        where: { webhookId: webhook.id, integrationId },
      })
    ).toBe(1);
    await db.integrationsWebhooks.create({
      data: { webhookId: webhook.id, integrationId: other },
    });
    const failing = db.$extends({
      query: {
        integration: {
          update() {
            throw new Error('Interrupted transfer');
          },
        },
      },
    });
    await expect(
      repository(failing as unknown as PrismaService).transferToOrganization(
        input
      )
    ).rejects.toThrow('Interrupted transfer');
    expect(
      await db.integrationTransfer.count({ where: { integrationId } })
    ).toBe(0);
    expect(await db.media.count({ where: target })).toBe(0);
    expect(await db.post.count({ where: { ...inSource, image } })).toBe(2);
    expect(
      await db.postOperation.count({
        where: { ...source, id: receipt(source) },
      })
    ).toBe(1);
    expect(
      await db.reviewLink.count({ where: { id: link.id, revokedAt: null } })
    ).toBe(1);

    await expect(repo.transferToOrganization(input)).resolves.toEqual({
      id: integrationId,
    });
    await expect(repo.transferToOrganization(input)).resolves.toEqual({
      blocked: 'integration_not_found',
    });
    await expect(
      repo.getIntegrationById(source.organizationId, integrationId)
    ).resolves.toBeNull();
    await expect(
      repo.resolveTransferredChannel(
        source.organizationId,
        integrationId,
        post.id
      )
    ).resolves.toEqual({ ...target, id: integrationId, inactive: false });
    await expect(
      repo.resolveTransferredChannel(
        source.organizationId,
        integrationId,
        sibling.id
      )
    ).resolves.toBeNull();
    expect(
      await db.integrationTransfer.count({ where: { integrationId } })
    ).toBe(1);
    expect(
      await db.postOperation.count({
        where: { ...target, id: receipt(target) },
      })
    ).toBe(1);
    const moved = await db.post.findUniqueOrThrow({
      where: { id: post.id },
      include: {
        socialComments: true,
        comments: true,
        metricSnapshots: true,
        tags: true,
      },
    });
    expect(moved).toMatchObject({
      ...inTarget,
      publishDate: post.publishDate,
      intervalInDays: 7,
      state: 'QUEUE',
      tags: [],
      comments: [
        {
          organizationId: target.organizationId,
          content: 'Review',
          reviewLinkId: null,
          userId: null,
          displayName: null,
          guestName: null,
          guestEmail: null,
          guestIp: null,
          guestUserAgent: null,
        },
      ],
      socialComments: [{ organizationId: target.organizationId }],
      metricSnapshots: [
        {
          ...inTarget,
          scopeKey: JSON.stringify([target.organizationId, target.profileId]),
        },
      ],
    });
    expect(
      await db.reviewLink.count({ where: { id: link.id, revokedAt: null } })
    ).toBe(0);
    expect(
      await db.tagsPosts.findMany({ where: { tagId: tag.id } })
    ).toMatchObject([{ postId: sibling.id }]);
    expect(
      await db.integrationsWebhooks.findMany({
        where: { webhookId: webhook.id },
      })
    ).toEqual([{ integrationId: other, webhookId: webhook.id }]);
    const media = await db.media.findMany({ where: target });
    expect(media).toHaveLength(2);
    const copied = media.find((row) => row.path === shared.path);
    const copiedCover = media.find((row) => row.path === cover.path);
    expect(copied.id).not.toEqual(shared.id);
    expect(copiedCover.id).not.toEqual(cover.id);
    expect(JSON.parse(moved.image)).toEqual([
      { id: copied.id, path: shared.path, alt: 'Caption' },
    ]);
    expect(JSON.parse(moved.settings)).toEqual({
      cover: { id: copiedCover.id, path: cover.path },
      original: true,
    });
    const automation = await db.flow.findUniqueOrThrow({
      where: { id: flow.id },
      include: { nodes: true },
    });
    expect(automation).toMatchObject({ ...inTarget, status: 'ACTIVE' });
    expect(JSON.parse(automation.nodes[0].data).media.id).toBe(copied.id);
    expect(
      await db.post.findUnique({ where: { id: sibling.id } })
    ).toMatchObject({ ...source, image, settings });
    expect(await db.media.count({ where: { ...source, id: shared.id } })).toBe(
      1
    );

    // A token rotation issued before the transfer may finish afterwards. Only
    // the destination may consume the result and rotate the new token again.
    const current = () =>
      repo.getIntegrationById(target.organizationId, integrationId);
    expect((await current()).token === before.token).toBe(true);
    const rotation = {
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresIn: 3600,
    };
    await expect(
      repo.saveRefreshedTokens(before, true, rotation)
    ).resolves.toBe(false);
    const after = await current();
    expect(
      decryptIntegrationToken(encryption, after.refreshToken) ===
        rotation.refreshToken
    ).toBe(true);
    const next = {
      accessToken: randomUUID(),
      refreshToken: randomUUID(),
      expiresIn: 3600,
    };
    await expect(repo.saveRefreshedTokens(after, true, next)).resolves.toBe(
      true
    );
    await expect(
      repo.saveRefreshedTokens(before, true, rotation)
    ).resolves.toBe(false);
    // The original grant must never appear as a reusable account picker
    // in the destination, even when the active channel has a refresh token.
    await expect(
      repo.getAccountAuthorizations(
        target.organizationId,
        'test',
        target.profileId
      )
    ).resolves.toEqual([]);
    await expect(
      repo.getAccountAuthorization(
        target.organizationId,
        integrationId,
        target.profileId
      )
    ).resolves.toBeNull();
    const latest = await current();
    expect(
      decryptIntegrationToken(encryption, latest.token) === next.accessToken
    ).toBe(true);
    expect(
      decryptIntegrationToken(encryption, latest.refreshToken) ===
        next.refreshToken
    ).toBe(true);
    expect(
      await db.integration.count({
        where: { ...source, internalId: integrationId },
      })
    ).toBe(0);
  }, 30000);

  it('keeps same-organization profile moves out of the transfer history and remaps media', async () => {
    const repo = repository(db);
    const { organizationId } = source;
    const profile = await db.profile.create({
      data: { organizationId, slug: 'second', name: 'Other profile' },
    });
    const channel = await db.integration.create({
      data: {
        ...source,
        type: 'social',
        name: 'Local',
        providerIdentifier: 'test',
        internalId: randomUUID(),
        token: encryptIntegrationToken(encryption, randomUUID()),
        tokenEncrypted: true,
      },
      select: { id: true },
    });
    const image = await db.media.create({
      data: { ...source, name: 'local.png', path: '/local.png' },
    });
    const post = await db.post.create({
      data: {
        ...source,
        integrationId: channel.id,
        group: randomUUID(),
        content: 'Local move',
        state: 'QUEUE',
        publishDate: new Date(Date.now() + 86400000),
        image: JSON.stringify([{ id: image.id, path: image.path }]),
      },
    });
    await expect(
      repo.transferToProfile(organizationId, channel.id, profile.id)
    ).resolves.toEqual({ id: channel.id });
    expect(
      await db.integrationTransfer.count({
        where: { integrationId: channel.id },
      })
    ).toBe(0);
    const moved = await db.post.findUniqueOrThrow({ where: { id: post.id } });
    expect(moved).toMatchObject({
      organizationId,
      profileId: profile.id,
      publishDate: post.publishDate,
      state: 'QUEUE',
    });
    const [copy] = JSON.parse(moved.image);
    expect(copy.id).not.toBe(image.id);
    expect(
      await db.media.count({
        where: {
          organizationId,
          profileId: profile.id,
          id: copy.id,
          path: image.path,
        },
      })
    ).toBe(1);
    expect(await db.media.count({ where: { ...source, id: image.id } })).toBe(
      1
    );
  });
});
