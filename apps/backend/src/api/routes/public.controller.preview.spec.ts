jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/track/track.service', () => ({
  TrackService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/agent/agent.graph.insert.service', () => ({
  AgentGraphInsertService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/review-links/review-links.service',
  () => ({ ReviewLinksService: class {} })
);

import { PublicController } from './public.controller';

describe('Public post preview privacy', () => {
  it('blocks legacy reads and anonymous writes after a move, but accepts a destination review link', async () => {
    const posts = {
      getLegacyPreviewOrganizationId: jest.fn().mockResolvedValue(null),
      getPostsRecursively: jest.fn().mockResolvedValue([{ id: 'post' }]),
      getComments: jest.fn(),
      createPublicComment: jest.fn(),
    };
    const reviews = { resolveToken: jest.fn().mockResolvedValue(null) };
    const controller = new PublicController(
      null as any,
      null as any,
      posts as any,
      null as any,
      reviews as any
    );

    expect(await controller.getPreview('post')).toEqual([]);
    expect(await controller.getPreview('post', 'revoked')).toEqual([]);
    expect(await controller.getComments('post')).toEqual({ comments: [] });
    await expect(
      controller.createComment('post', { content: 'x' }, 'ip')
    ).rejects.toMatchObject({ status: 404 });
    expect(posts.getPostsRecursively).not.toHaveBeenCalled();
    expect(posts.getComments).not.toHaveBeenCalled();
    expect(posts.createPublicComment).not.toHaveBeenCalled();

    reviews.resolveToken.mockResolvedValue({ organizationId: 'destination' });
    expect(await controller.getPreview('post', 'active')).toEqual([
      { id: 'post' },
    ]);
    expect(reviews.resolveToken).toHaveBeenCalledWith('post', 'active');
    expect(posts.getPostsRecursively).toHaveBeenCalledWith(
      'post',
      true,
      'destination'
    );
  });

  it('reads guest comments only for the organization of the validated review link', async () => {
    const posts = { getGuestComments: jest.fn().mockResolvedValue([]) };
    const reviews = {
      resolveToken: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ organizationId: 'destination' }),
    };
    const controller = new PublicController(
      null as any,
      null as any,
      posts as any,
      null as any,
      reviews as any
    );
    expect(await controller.getGuestReviewComments('post', 'old')).toEqual({
      comments: [],
    });
    expect(posts.getGuestComments).not.toHaveBeenCalled();
    await controller.getGuestReviewComments('post', 'current');
    expect(posts.getGuestComments).toHaveBeenCalledWith('post', 'destination');
  });

  it('preserves token-based review permissions without exposing link internals', async () => {
    const reviews = {
      resolveToken: jest.fn().mockResolvedValue({
        allowComment: true,
        allowApprove: false,
        expiresAt: '2026-12-01T00:00:00Z',
        tokenHash: 'private-hash',
        organizationId: 'private-org',
      }),
    };
    const controller = new PublicController(
      null as any,
      null as any,
      null as any,
      null as any,
      reviews as any
    );
    expect(await controller.getReviewLinkInfo('post', 'review-token')).toEqual({
      valid: true,
      allowComment: true,
      allowApprove: false,
      expiresAt: '2026-12-01T00:00:00Z',
    });
    expect(reviews.resolveToken).toHaveBeenCalledWith('post', 'review-token');
    reviews.resolveToken.mockResolvedValue(null);
    expect(await controller.getReviewLinkInfo('post', 'invalid')).toEqual({
      valid: false,
    });
  });

  it('omits persisted recipients from every post and keeps integration credentials private', async () => {
    const settings = JSON.stringify({ targets: ['contact:1', 'group:2'] });
    const posts = {
      getLegacyPreviewOrganizationId: jest.fn().mockResolvedValue('org'),
      getPostsRecursively: jest.fn().mockResolvedValue([
        {
          id: 'post',
          content: 'hello',
          settings,
          batchId: 'batch',
          childrenPost: [{ settings }],
          integration: {
            id: 'channel',
            name: 'Inbox',
            providerIdentifier: 'neuraltalk',
            profile: 'Inbox',
            picture: 'image',
            token: 'secret',
            customInstanceDetails: 'secret',
          },
        },
        { id: 'child', content: 'reply', settings, childrenPost: [] },
      ]),
    };
    const controller = new PublicController(
      null as any,
      null as any,
      posts as any,
      null as any,
      null as any
    );
    const result = await controller.getPreview('post');
    expect(posts.getPostsRecursively).toHaveBeenCalledWith('post', true, 'org');
    expect(result).toEqual([
      {
        id: 'post',
        content: 'hello',
        integration: {
          id: 'channel',
          name: 'Inbox',
          providerIdentifier: 'neuraltalk',
          profile: 'Inbox',
          picture: 'image',
        },
      },
      { id: 'child', content: 'reply' },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/contact:1|group:2|secret/);
  });
});
