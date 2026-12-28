jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/review-links/review-links.service',
  () => ({ ReviewLinksService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManagerMock {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({ RefreshIntegrationService: class RefreshIntegrationServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({ MediaService: class MediaServiceMock {} })
);
jest.mock('@gitroom/nestjs-libraries/short-linking/short.link.service', () => ({
  ShortLinkService: class ShortLinkServiceMock {},
}));
jest.mock('@gitroom/nestjs-libraries/agent/agent.graph.service', () => ({
  AgentGraphService: class AgentGraphServiceMock {},
}));

import { createMock } from '@gitroom/nestjs-libraries/test';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { ReviewLinksService } from '@gitroom/nestjs-libraries/database/prisma/review-links/review-links.service';
import { PostsController } from './posts.controller';

const buildController = () => {
  const postsService = createMock<PostsService>();
  const reviewLinks = createMock<ReviewLinksService>();
  const controller = new PostsController(
    postsService,
    null as any,
    null as any,
    reviewLinks,
    null as any
  );

  return { controller, postsService, reviewLinks };
};

describe('PostsController.changeDate - republicacao explicita', () => {
  it('repassa update como default seguro e preserva a posicao do profileId', () => {
    const { controller, postsService } = buildController();

    controller.changeDate(
      { id: 'org-1' } as any,
      { id: 'profile-1' } as any,
      'post-1',
      '2026-09-04T17:00:00.000Z',
      undefined,
      false
    );

    expect(postsService.changeDate).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      '2026-09-04T17:00:00.000Z',
      'update',
      false,
      'profile-1'
    );
  });

  it('repassa o opt-in antes do profileId conforme o service', () => {
    const { controller, postsService } = buildController();

    controller.changeDate(
      { id: 'org-1' } as any,
      { id: 'profile-1' } as any,
      'post-1',
      '2026-09-04T17:00:00.000Z',
      'schedule',
      true
    );

    expect(postsService.changeDate).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      '2026-09-04T17:00:00.000Z',
      'schedule',
      true,
      'profile-1'
    );
  });
});

describe('PostsController review access after a transfer', () => {
  it('uses the checked profile for comments and scopes link operations to the post', async () => {
    const { controller, postsService, reviewLinks } = buildController();
    const org = { id: 'org', users: [{ role: 'USER' }] } as any;
    const profile = { id: 'profile' } as any;
    postsService.getPostProfileScope.mockResolvedValue({
      id: 'post',
      profileId: profile.id,
    });
    reviewLinks.listForPost.mockResolvedValue([{ id: 'link' } as any]);
    await controller.getComments(org, profile, 'post');
    expect(postsService.getComments).toHaveBeenCalledWith(
      'post',
      'org',
      'profile'
    );
    await controller.listReviewLinks(org, profile, 'post');
    expect(reviewLinks.listForPost).toHaveBeenCalledWith(
      'post',
      'org',
      'profile'
    );
    await controller.revokeReviewLink(org, profile, 'post', 'link');
    expect(reviewLinks.revoke).toHaveBeenCalledWith(
      'link',
      'org',
      'post',
      'profile'
    );
    expect(reviewLinks.listForPost).toHaveBeenCalledTimes(1);
  });
});

describe('PostsController.getPreview', () => {
  it('requires the destination organization and an accessible profile for a private preview', async () => {
    const { controller, postsService } = buildController();
    const org = { id: 'destination', users: [{ role: 'USER' }] } as any;
    postsService.getPostsRecursively.mockResolvedValue([
      { id: 'post', profileId: 'profile', settings: 'private' } as any,
    ]);
    expect(await controller.getPreview(org, null, 'post')).toEqual([]);
    expect(
      await controller.getPreview(org, { id: 'other' } as any, 'post')
    ).toEqual([]);
    expect(
      await controller.getPreview(org, { id: 'profile' } as any, 'post')
    ).toEqual([{ id: 'post', profileId: 'profile' }]);
    expect(postsService.getPostsRecursively).toHaveBeenCalledWith(
      'post',
      true,
      'destination'
    );
  });
});

describe('PostsController.getNeuralTalkRecipients', () => {
  it('passes only the authenticated organization and resolved profile to the preview service', async () => {
    const preview = jest.fn().mockResolvedValue({ recipients: [] });
    const controller = new PostsController(
      null as any,
      null as any,
      null as any,
      null as any,
      { preview } as any
    );
    await expect(
      controller.getNeuralTalkRecipients(
        { id: 'org' } as any,
        { id: 'profile' } as any,
        'post'
      )
    ).resolves.toEqual({ recipients: [] });
    expect(preview).toHaveBeenCalledWith('org', 'profile', 'post');
  });
});
