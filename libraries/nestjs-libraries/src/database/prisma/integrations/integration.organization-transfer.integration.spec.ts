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
import { PostsRepository } from '../posts/posts.repository';
import { ReviewLinksRepository } from '../review-links/review-links.repository';
import { NeuralTalkDeliveryService } from '../../../integrations/neuraltalk.delivery.service';
import { NeuralTalkProvider } from '../../../integrations/social/neuraltalk.provider';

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

  const postRepository = () =>
    new PostsRepository(
      new PrismaRepository<'post'>(db),
      createMock(),
      new PrismaRepository<'comments'>(db),
      createMock(),
      createMock(),
      createMock(),
      new PrismaTransaction(db)
    );

  const createChannels = (ids: string[]) =>
    db.integration.createMany({
      data: ids.map((id) => ({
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
    await createChannels([integrationId, other]);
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
    await expect(repo.transferChannel(input)).resolves.toEqual({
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
      repository(failing as unknown as PrismaService).transferChannel(input)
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

    await expect(repo.transferChannel(input)).resolves.toEqual({
      id: integrationId,
    });
    await expect(repo.transferChannel(input)).resolves.toEqual({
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

  it('rejects stale review reads and writes and permits only the current owner', async () => {
    const channel = await db.integration.create({
      data: {
        ...source,
        type: 'social',
        name: 'Review',
        providerIdentifier: 'test',
        internalId: randomUUID(),
        token: encryptIntegrationToken(encryption, randomUUID()),
        tokenEncrypted: true,
      },
      select: { id: true },
    });
    const post = await db.post.create({
      data: {
        ...source,
        integrationId: channel.id,
        content: 'Review',
        group: randomUUID(),
        state: 'DRAFT',
        publishDate: new Date(),
      },
    });
    const reviews = new ReviewLinksRepository(
      new PrismaRepository<'reviewLink'>(db),
      new PrismaTransaction(db)
    );
    const link = {
      postId: post.id,
      organizationId: source.organizationId,
      createdById: userId,
      tokenHash: randomUUID(),
      expiresAt: null as Date | null,
      allowComment: true,
      allowApprove: true,
    };
    const before = await reviews.createReviewLink(link);
    await expect(
      repository(db).transferChannel({ ...input, integrationId: channel.id })
    ).resolves.toEqual({ id: channel.id });
    const comment = {
      organizationId: source.organizationId,
      postId: post.id,
      reviewLinkId: before.id,
      content: 'Late comment',
      guestName: 'Guest',
      guestEmail: 'guest@example.test',
      guestIp: null as string | null,
      guestUserAgent: null as string | null,
      kind: 'COMMENT' as const,
    };
    // An old server may have created an unrevoked link after the transfer.
    const stale = await db.reviewLink.create({
      data: { ...link, tokenHash: randomUUID() },
    });
    await expect(
      reviews.findActiveByHashAndPost(stale.tokenHash, post.id)
    ).resolves.toBeNull();
    await expect(
      reviews.listForPost(post.id, source.organizationId, source.profileId)
    ).resolves.toEqual([]);
    await expect(
      reviews.createReviewLink({ ...link, tokenHash: randomUUID() })
    ).rejects.toMatchObject({ status: 404 });
    await expect(reviews.createGuestComment(comment)).rejects.toMatchObject({
      status: 404,
    });
    const tokenHash = randomUUID();
    const active = await reviews.createReviewLink({
      ...link,
      tokenHash,
      organizationId: target.organizationId,
    });
    await expect(
      reviews.findActiveByHashAndPost(tokenHash, post.id)
    ).resolves.toMatchObject({
      id: active.id,
      organizationId: target.organizationId,
    });
    await reviews.createGuestComment({
      ...comment,
      organizationId: target.organizationId,
      reviewLinkId: active.id,
    });
    const posts = postRepository();
    await expect(
      posts.createComment(
        source.organizationId,
        null,
        post.id,
        'Late preview comment'
      )
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      posts.getComments(post.id, source.organizationId)
    ).resolves.toEqual([]);
    await posts.createComment(target.organizationId, userId, post.id, 'Team');
    const visible = await posts.getComments(post.id, target.organizationId, {
      guest: true,
    });
    expect(visible).toHaveLength(2);
    for (const row of visible) expect(row).not.toHaveProperty('user');
    await expect(
      reviews.createReviewLink({
        ...link,
        organizationId: target.organizationId,
        profileId: source.profileId,
        tokenHash: randomUUID(),
      })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('keeps per-recipient delivery receipts and refuses partial confirmations across owners', async () => {
    const posts = postRepository();
    const store = new NeuralTalkDeliveryService(posts);
    const provider = new NeuralTalkProvider(store);
    const createInbox = (name: string) =>
      db.integration.create({
        data: {
          ...source,
          type: 'social',
          name,
          providerIdentifier: provider.identifier,
          internalId: randomUUID(),
          token: encryptIntegrationToken(encryption, randomUUID()),
          tokenEncrypted: true,
        },
        select: { id: true },
      });
    const channel = await createInbox('Messages');
    const sibling = await createInbox('Other inbox');
    const otherPost = await db.post.create({
      data: {
        ...source,
        integrationId: sibling.id,
        group: randomUUID(),
        content: 'Other',
        settings: JSON.stringify({ targets: ['contact:3'] }),
        state: 'ERROR',
        publishDate: new Date(Date.now() - 86400000),
      },
    });
    await expect(
      store.execute(
        {
          ...source,
          postId: otherPost.id,
          integrationId: sibling.id,
          target: 'contact:3',
          payloadHash: 'other',
        },
        async () => {
          throw new Error('Unconfirmed');
        }
      )
    ).rejects.toThrow();
    const targets = ['contact:1', 'group:2'];
    const post = await db.post.create({
      data: {
        ...source,
        integrationId: channel.id,
        group: randomUUID(),
        content: 'Message',
        settings: JSON.stringify({ targets }),
        state: 'PUBLISHED',
        releaseId: '10',
        publishDate: new Date(Date.now() - 86400000),
      },
    });
    const send = jest
      .fn()
      .mockResolvedValueOnce({ conversationId: '1', messageId: '10' })
      .mockResolvedValueOnce({ conversationId: '2', messageId: '20' });
    const deliver = (scope: typeof source, recipient: string) =>
      store.execute(
        {
          ...scope,
          postId: post.id,
          integrationId: channel.id,
          target: recipient,
          payloadHash: recipient,
        },
        send
      );
    for (const recipient of targets) await deliver(source, recipient);
    const move = () =>
      repository(db).transferChannel({
        ...input,
        integrationId: channel.id,
        sourceProvider: provider.identifier,
        postOperationTransfers: provider.postOperationTransfers,
      });
    // Editing the target list must not hide an incomplete delivery.
    await db.post.update({
      where: { id: post.id },
      data: { settings: JSON.stringify({ targets: [targets[0]] }) },
    });
    await expect(move()).resolves.toEqual({ blocked: 'transfer_busy' });
    await db.post.update({
      where: { id: post.id },
      data: { settings: JSON.stringify({ targets }) },
    });
    await expect(move()).resolves.toEqual({ blocked: 'transfer_busy' });
    await db.post.update({
      where: { id: post.id },
      data: { releaseId: '10,20' },
    });
    await expect(move()).resolves.toEqual({ id: channel.id });
    const repo = repository(db);
    await expect(
      repo.getReusableConnections(
        target.organizationId,
        target.profileId,
        provider.identifier
      )
    ).resolves.toEqual([]);
    await expect(
      repo.getReusableConnection(
        target.organizationId,
        target.profileId,
        provider.identifier,
        channel.id
      )
    ).resolves.toBeNull();
    await expect(
      repo.getReusableConnections(
        source.organizationId,
        source.profileId,
        provider.identifier
      )
    ).resolves.toEqual([expect.objectContaining({ id: sibling.id })]);
    await expect(
      repo.getReusableConnection(
        source.organizationId,
        target.profileId,
        provider.identifier,
        sibling.id
      )
    ).resolves.toBeNull();
    await expect(
      store.preview(source.organizationId, source.profileId, post.id)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      store.preview(target.organizationId, target.profileId, post.id)
    ).resolves.toEqual({
      integrationId: channel.id,
      recipients: targets.map((recipient) => ({
        target: recipient,
        status: 'confirmed',
      })),
    });
    for (const recipient of targets) await deliver(target, recipient);
    await expect(deliver(source, targets[0])).rejects.toThrow();
    await expect(
      store.preview(source.organizationId, source.profileId, otherPost.id)
    ).resolves.toMatchObject({
      recipients: [{ target: 'contact:3', status: 'unknown' }],
    });
    await db.post.update({
      where: { id: otherPost.id },
      data: { settings: JSON.stringify({ targets: ['contact:4'] }) },
    });
    await expect(
      repository(db).transferChannel({
        ...input,
        integrationId: sibling.id,
        sourceProvider: provider.identifier,
        postOperationTransfers: provider.postOperationTransfers,
      })
    ).resolves.toEqual({ blocked: 'transfer_busy' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('serializes a queue claim with a transfer and rejects stale operations after a retry', async () => {
    const channel = await db.integration.create({
      data: {
        ...source,
        type: 'social',
        name: 'Concurrent',
        providerIdentifier: 'test',
        internalId: randomUUID(),
        token: encryptIntegrationToken(encryption, randomUUID()),
        tokenEncrypted: true,
      },
      select: { id: true },
    });
    const post = await db.post.create({
      data: {
        ...source,
        integrationId: channel.id,
        group: randomUUID(),
        content: 'Concurrent',
        state: 'PUBLISHED',
        releaseId: '321',
        publishDate: new Date(Date.now() - 86400000),
      },
    });
    const move = { ...input, integrationId: channel.id };
    const { organizationId, profileId } = source;
    const posts = postRepository();
    const expected = { id: post.id, profileId, updatedAt: post.updatedAt };
    const lock = 'queue:' + post.id;
    const owner = randomUUID();
    // Commit a claim from a second client after the transfer has read the
    // receipts, before it writes the new scope. Both must never succeed.
    const concurrent = db.$extends({
      query: {
        postOperation: {
          async findMany({ args, query }) {
            const receipts = await query(args);
            const claim = await posts.reservePostOperation(
              lock,
              organizationId,
              profileId,
              owner,
              expected
            );
            expect(claim.claimed).toBe(true);
            return receipts;
          },
        },
      },
    });
    await expect(
      repository(concurrent as unknown as PrismaService).transferChannel(move)
    ).resolves.toEqual({ blocked: 'transfer_conflict' });
    expect(await db.post.count({ where: { ...source, id: post.id } })).toBe(1);
    await expect(repository(db).transferChannel(move)).resolves.toEqual({
      blocked: 'transfer_busy',
    });
    await posts.releasePostQueueLock(post.id, owner);
    await expect(repository(db).transferChannel(move)).resolves.toEqual({
      id: channel.id,
    });
    const previous = `remote-delete:${organizationId}:${profileId}:${post.id}:321`;
    await expect(
      posts.reservePostOperation(
        previous,
        organizationId,
        profileId,
        '321',
        expected
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.postOperation.count({ where: { id: previous } })).toBe(0);
    expect(await db.post.count({ where: { ...target, id: post.id } })).toBe(1);
  }, 30000);

  it('moves media and confirmed receipts between profiles without redirecting workflows', async () => {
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
    const published = await db.post.create({
      data: {
        ...source,
        integrationId: channel.id,
        group: randomUUID(),
        content: 'Published',
        state: 'PUBLISHED',
        releaseId: '123',
        publishDate: new Date(Date.now() - 86400000),
      },
    });
    const receipt = (profileId: string) =>
      `remote-delete:${organizationId}:${profileId}:${published.id}:123`;
    const result = JSON.stringify({ status: 'deleted', remoteId: '123' });
    const posts = postRepository();
    await db.postOperation.create({
      data: {
        ...source,
        id: receipt(source.profileId),
        requestHash: '123',
        result,
      },
    });
    const move = () =>
      repo.transferChannel({
        ...input,
        integrationId: channel.id,
        targetOrgId: organizationId,
        targetProfileId: profile.id,
      });
    const globalTag = await db.tags.create({
      data: {
        orgId: organizationId,
        name: 'Global',
        color: '#fff',
        posts: { create: { postId: post.id } },
      },
    });
    const localTag = await db.tags.create({
      data: {
        orgId: organizationId,
        profileId: source.profileId,
        name: 'Profile',
        color: '#fff',
        posts: { create: { postId: post.id } },
      },
    });
    const globalHook = await db.webhooks.create({
      data: {
        organizationId,
        name: 'Global',
        url: 'https://example.test',
        integrations: { create: { integrationId: channel.id } },
      },
    });
    const comment = await posts.createComment(
      organizationId,
      userId,
      post.id,
      'Review before transfer'
    );
    const reviews = new ReviewLinksRepository(
      new PrismaRepository<'reviewLink'>(db),
      new PrismaTransaction(db)
    );
    const link = await reviews.createReviewLink({
      postId: post.id,
      organizationId,
      profileId: source.profileId,
      createdById: userId,
      tokenHash: randomUUID(),
      expiresAt: null,
      allowComment: true,
      allowApprove: true,
    });
    await expect(move()).resolves.toEqual({ id: channel.id });
    await expect(
      reviews.listForPost(post.id, organizationId, source.profileId)
    ).resolves.toEqual([]);
    await expect(
      reviews.revoke(link.id, organizationId, post.id, source.profileId)
    ).resolves.toEqual({ count: 0 });
    await expect(
      reviews.revoke(link.id, organizationId, published.id, profile.id)
    ).resolves.toEqual({ count: 0 });
    await expect(
      reviews.listForPost(post.id, organizationId, profile.id)
    ).resolves.toMatchObject([{ id: link.id, revokedAt: null }]);
    await expect(
      reviews.revoke(link.id, organizationId, post.id, profile.id)
    ).resolves.toEqual({ count: 1 });
    await expect(
      posts.getComments(post.id, organizationId, {
        profileId: source.profileId,
      })
    ).resolves.toEqual([]);
    await expect(
      posts.getCommentsForPosts([post.id], organizationId, source.profileId)
    ).resolves.toEqual([]);
    await expect(
      posts.createComment(
        organizationId,
        userId,
        post.id,
        'Stale',
        'COMMENT',
        source.profileId
      )
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      posts.setCommentResolved(
        comment.id,
        new Date(),
        organizationId,
        source.profileId
      )
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      posts.getComments(post.id, organizationId, { profileId: profile.id })
    ).resolves.toMatchObject([
      { id: comment.id, content: 'Review before transfer' },
    ]);
    await expect(
      posts.setCommentResolved(
        comment.id,
        new Date(),
        organizationId,
        profile.id
      )
    ).resolves.toMatchObject({ id: comment.id, resolvedAt: expect.any(Date) });

    expect(
      await db.tagsPosts.count({
        where: { postId: post.id, tagId: localTag.id },
      })
    ).toBe(0);
    expect(
      await db.tagsPosts.count({
        where: { postId: post.id, tagId: globalTag.id },
      })
    ).toBe(1);
    expect(
      await db.tags.count({
        where: { id: localTag.id, profileId: source.profileId },
      })
    ).toBe(1);
    expect(
      await db.integrationsWebhooks.count({
        where: { webhookId: globalHook.id, integrationId: channel.id },
      })
    ).toBe(1);
    await expect(
      posts.getRemoteDeletionReceipt(
        receipt(profile.id),
        organizationId,
        profile.id
      )
    ).resolves.toEqual({ result });
    await expect(
      posts.getRemoteDeletionReceipt(
        receipt(source.profileId),
        organizationId,
        source.profileId
      )
    ).resolves.toBeNull();
    await expect(
      posts.remoteDeletedPostIds(organizationId, profile.id, [published])
    ).resolves.toEqual(new Set([published.id]));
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

  it('allows only one move into the last free slot and keeps the other schedule intact', async () => {
    const ids = [randomUUID(), randomUUID()];
    await createChannels(ids);
    const publishDate = new Date(Date.now() + 86_400_000);
    await db.post.createMany({
      data: ids.map((integrationId) => ({
        ...source,
        integrationId,
        group: randomUUID(),
        content: 'Scheduled',
        state: 'QUEUE' as const,
        publishDate,
      })),
    });
    const occupied = await db.integration.count({
      where: {
        organizationId: target.organizationId,
        deletedAt: null,
        refreshNeeded: false,
      },
    });
    const move = (integrationId: string, channelLimit: number) =>
      repository(db).transferChannel({ ...input, integrationId, channelLimit });
    const results = await Promise.all(ids.map((id) => move(id, occupied + 1)));
    expect(results.filter((result) => 'id' in result)).toHaveLength(1);
    const remaining = ids[results.findIndex((result) => 'blocked' in result)];
    expect(results).toContainEqual({
      blocked: expect.stringMatching(/^(channel_limit|transfer_conflict)$/),
    });
    const scheduled = { state: 'QUEUE' as const, publishDate };
    expect(
      await db.post.count({
        where: { ...source, ...scheduled, integrationId: remaining },
      })
    ).toBe(1);
    expect(
      await db.integrationTransfer.count({
        where: { integrationId: { in: ids } },
      })
    ).toBe(1);
    await expect(move(remaining, occupied + 1)).resolves.toEqual({
      blocked: 'channel_limit',
    });
    await expect(move(remaining, occupied + 2)).resolves.toEqual({
      id: remaining,
    });
    expect(
      await db.post.count({
        where: { ...target, ...scheduled, integrationId: { in: ids } },
      })
    ).toBe(2);
  }, 30000);
});
