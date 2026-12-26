jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class PostsServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class NotificationServiceMock {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManagerMock {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class IntegrationServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/analytics/analytics.report.service',
  () => ({ AnalyticsReportService: class AnalyticsReportServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({ RefreshIntegrationService: class RefreshIntegrationServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service',
  () => ({ WebhooksService: class WebhooksServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class SubscriptionServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/flows/flows.service',
  () => ({ FlowsService: class FlowsServiceMock {} })
);
jest.mock('@gitroom/helpers/utils/strip.html.validation', () => ({
  stripHtmlValidation: jest.fn((_editor: unknown, content: string) => content),
}));
jest.mock(
  '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher',
  () => ({
    ssrfSafeFetch: jest.fn(),
  })
);

import { createMock } from '@gitroom/nestjs-libraries/test';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { RefreshIntegrationService } from '@gitroom/nestjs-libraries/integrations/refresh.integration.service';
import { WebhooksService } from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';
import { TemporalService } from 'nestjs-temporal-core';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { FlowsService } from '@gitroom/nestjs-libraries/database/prisma/flows/flows.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { PostActivity } from './post.activity';
import { IntegrationsActivity } from './integrations.activity';
import { Context } from '@temporalio/activity';

const integration = {
  id: 'integration-1',
  internalId: 'ig-1',
  organizationId: 'org-1',
  profileId: 'profile-1',
  providerIdentifier: 'instagram',
  token: 'enc:v1:ciphertext',
  refreshToken: 'enc:v1:refresh-ciphertext',
  customInstanceDetails: '{"password":"must-not-enter-history"}',
};

const post = {
  id: 'post-1',
  content: '<p>Teste</p>',
  settings: '{}',
  image: '[]',
};

const buildActivity = () => {
  const postService = createMock<PostsService>();
  const notificationService = createMock<NotificationService>();
  const integrationManager = createMock<IntegrationManager>();
  const integrationService = createMock<IntegrationService>();
  const refreshIntegrationService = createMock<RefreshIntegrationService>();
  const webhooksService = createMock<WebhooksService>();
  const start = jest.fn().mockResolvedValue(undefined);
  const signalWithStart = jest.fn().mockResolvedValue(undefined);
  const temporalService = {
    client: {
      getRawClient: jest.fn().mockReturnValue({
        workflow: { start, signalWithStart },
      }),
    },
  } as unknown as TemporalService;
  const subscriptionService = createMock<SubscriptionService>();
  const flowsService = createMock<FlowsService>();
  const encryption = createMock<EncryptionService>();
  const provider = {
    editor: 'normal',
    convertToJPEG: false,
    post: jest.fn(),
    postPending: jest.fn(),
    checkPostStatus: jest.fn(),
    finalizePost: jest.fn(),
  };

  integrationManager.getSocialIntegration.mockReturnValue(provider as any);
  integrationService.getIntegrationById.mockResolvedValue(integration as any);
  postService.updateTags.mockResolvedValue([post] as any);
  postService.updateMedia.mockResolvedValue([] as any);
  postService.getPostByForWebhookId.mockResolvedValue([]);
  encryption.decrypt.mockReturnValue('plain-token');
  const activity = new PostActivity(
    postService,
    notificationService,
    integrationManager,
    integrationService,
    refreshIntegrationService,
    webhooksService,
    temporalService,
    subscriptionService,
    flowsService,
    encryption
  );

  return {
    activity,
    postService,
    integrationService,
    notificationService,
    webhooksService,
    refreshIntegrationService,
    subscriptionService,
    provider,
    encryption,
    start,
    signalWithStart,
  };
};

describe('PostActivity V114', () => {
  const stripeSecret = process.env.STRIPE_SECRET_KEY;

  beforeEach(() => {
    delete process.env.STRIPE_SECRET_KEY;
  });

  afterAll(() => {
    if (stripeSecret === undefined) {
      delete process.env.STRIPE_SECRET_KEY;
    } else {
      process.env.STRIPE_SECRET_KEY = stripeSecret;
    }
  });

  it('publica pelo contrato pending sem expor o token cifrado ao provider', async () => {
    const { activity, provider, encryption } = buildActivity();
    provider.postPending.mockResolvedValue([
      {
        id: 'post-1',
        postId: '',
        releaseURL: '',
        status: 'pending',
        pendingData: { containerId: 'container-1' },
      },
    ]);

    await expect(
      activity.postSocialPendingForkV114('org-1', 'integration-1', [
        post as any,
      ])
    ).resolves.toEqual([
      expect.objectContaining({
        status: 'pending',
        pendingData: { containerId: 'container-1' },
      }),
    ]);

    expect(encryption.decrypt).toHaveBeenCalledWith('ciphertext');
    expect(provider.postPending).toHaveBeenCalledWith(
      'ig-1',
      'plain-token',
      expect.any(Array),
      expect.objectContaining({ token: 'plain-token' })
    );
  });

  it('usa o post legado quando o provider ainda nao implementou pending', async () => {
    const { activity, provider } = buildActivity();
    provider.postPending = undefined as any;
    provider.post.mockResolvedValue([
      {
        id: 'post-1',
        postId: 'remote-1',
        releaseURL: 'https://example.com/post',
        status: 'success',
      },
    ]);

    await activity.postSocialPendingForkV114('org-1', 'integration-1', [
      post as any,
    ]);

    expect(provider.post).toHaveBeenCalledWith(
      'ig-1',
      'plain-token',
      expect.any(Array),
      expect.objectContaining({ token: 'plain-token' })
    );
  });

  it('descriptografa novamente antes de consultar ou finalizar', async () => {
    const { activity, provider } = buildActivity();
    provider.checkPostStatus.mockResolvedValue({
      status: 'ready',
      pendingData: { containerId: 'container-1' },
    });
    provider.finalizePost.mockResolvedValue({
      status: 'completed',
      postId: 'remote-1',
      releaseURL: 'https://example.com/post',
    });

    await activity.checkPostStatusForkV114('org-1', 'integration-1', {
      containerId: 'container-1',
    });
    await activity.finalizePostForkV114('org-1', 'integration-1', {
      containerId: 'container-1',
    });

    expect(provider.checkPostStatus).toHaveBeenCalledWith(
      'plain-token',
      { containerId: 'container-1' },
      expect.objectContaining({ token: 'plain-token' })
    );
    expect(provider.finalizePost).toHaveBeenCalledWith(
      'plain-token',
      { containerId: 'container-1' },
      expect.objectContaining({ token: 'plain-token' })
    );
  });

  it('retorna somente sucesso sanitizado ao workflow depois do refresh', async () => {
    const { activity } = buildActivity();
    const refresh = (activity as any)._refreshIntegrationService;
    refresh.refresh.mockResolvedValue({
      accessToken: 'plain-token-that-must-not-enter-history',
    });

    await expect(
      activity.refreshTokenForWorkflowForkV114(
        'org-1',
        'integration-1',
        'expired'
      )
    ).resolves.toBe(true);
  });

  it('recusa pendingData com credencial antes de persistir no historico', async () => {
    const { activity, provider } = buildActivity();
    provider.postPending.mockResolvedValue([
      {
        id: 'post-1',
        postId: '',
        releaseURL: '',
        status: 'pending',
        pendingData: { accessToken: 'must-not-reach-temporal' },
      },
    ]);

    await expect(
      activity.postSocialPendingForkV114('org-1', 'integration-1', [
        post as any,
      ])
    ).rejects.toThrow(
      'Pending post state contains a forbidden credential field'
    );
  });

  it('nao retorna post excluido ou de perfil cancelado ao workflow', async () => {
    const { activity, postService } = buildActivity();
    postService.getPostsRecursively.mockResolvedValue([]);

    await expect(activity.getPostV114('org-1', 'post-1')).resolves.toBe(false);
    expect(postService.getPostsRecursively).toHaveBeenCalledWith(
      'post-1',
      true,
      'org-1',
      true
    );
  });

  it('devolve ao workflow apenas metadados seguros da integracao', async () => {
    const { activity, postService } = buildActivity();
    postService.getPostsRecursively.mockResolvedValue([
      {
        ...post,
        error: 'request body access_token=must-not-enter-history',
        childrenPost: [{ error: 'nested-secret' }],
        integration,
      },
    ] as any);

    const result = await activity.getPostV114('org-1', 'post-1');

    expect((result as any).integration).toEqual({
      id: 'integration-1',
      organizationId: 'org-1',
      profileId: 'profile-1',
      providerIdentifier: 'instagram',
      name: undefined,
      disabled: undefined,
      refreshNeeded: undefined,
    });
    expect(result).not.toHaveProperty('error');
    expect(result).not.toHaveProperty('childrenPost');
  });

  it('respeita o canario V114 ao recuperar posts ausentes', async () => {
    const previous = process.env.POST_WORKFLOW_V112_INTEGRATION_IDS;
    process.env.POST_WORKFLOW_V112_INTEGRATION_IDS = 'integration-1';
    const { activity, postService, signalWithStart } = buildActivity();
    postService.searchForMissingThreeHoursPosts.mockResolvedValue([
      {
        id: 'post-1',
        organizationId: 'org-1',
        integration: {
          id: 'integration-1',
          providerIdentifier: 'instagram',
        },
      },
    ] as any);

    try {
      await activity.searchForMissingThreeHoursPostsForkV114();
    } finally {
      if (previous === undefined) {
        delete process.env.POST_WORKFLOW_V112_INTEGRATION_IDS;
      } else {
        process.env.POST_WORKFLOW_V112_INTEGRATION_IDS = previous;
      }
    }

    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV114',
      expect.objectContaining({ workflowId: 'post_post-1' })
    );
  });
  it('recovers credential-free providers through V114 without rollout flags', async () => {
    const { activity, postService, provider, signalWithStart } =
      buildActivity();
    Object.assign(provider, { requiresCredentialFreeWorkflow: true });
    postService.searchForMissingThreeHoursPosts.mockResolvedValue([
      {
        id: 'post-message',
        organizationId: 'org-1',
        integration: {
          id: 'messaging-channel',
          providerIdentifier: 'neuraltalk',
        },
      },
    ] as any);
    await activity.searchForMissingThreeHoursPosts();
    expect(signalWithStart).toHaveBeenCalledWith(
      'postWorkflowV114',
      expect.objectContaining({ workflowId: 'post_post-message' })
    );
  });
});

describe('Publication schedules across a channel transfer', () => {
  const destination = {
    id: integration.id,
    organizationId: 'org-2',
    profileId: 'profile-2',
    inactive: false,
  };
  const current = { ...integration, ...destination };
  const transferredPost = {
    ...post,
    organizationId: current.organizationId,
    integrationId: current.id,
    integration: current,
    state: 'QUEUE',
    publishDate: new Date('2050-01-02T12:00:00Z'),
  };
  const workflow = (workflowType: string, workflowId: string) => {
    jest.spyOn(Context, 'current').mockReturnValue({
      info: { workflowType, workflowExecution: { workflowId } },
    } as Context);
  };
  const originalStripeKey = process.env.STRIPE_SECRET_KEY;
  beforeEach(() => {
    delete process.env.STRIPE_SECRET_KEY;
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (originalStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalStripeKey;
  });

  it('publishes once per slot when a transfer commits during the original V114 sleep', async () => {
    const {
      activity,
      postService,
      integrationService,
      provider,
      start,
      signalWithStart,
    } = buildActivity();
    let moved = false;
    const sleep = jest.fn(async () => {
      moved = true;
    });
    const startChild = jest.fn();
    // Exercise the registered workflow and its real activity methods,
    // advancing to the next slot without a live Temporal server.
    jest.doMock('@temporalio/workflow', () => ({
      defineSignal: jest.fn(),
      setHandler: jest.fn(),
      sleep,
      startChild,
      proxyActivities: () =>
        new Proxy(activity, {
          get: (target, key) => Reflect.get(target, key).bind(target),
        }),
    }));
    const { postWorkflowV114 } = await import(
      '../workflows/post-workflows/post.workflow.v1.1.4'
    );
    integrationService.resolveTransferredChannel.mockImplementation(
      async (org) => (moved && org === 'org-1' ? destination : null)
    );
    integrationService.getIntegrationById.mockResolvedValue(current as any);
    postService.getPostsRecursively.mockImplementation(
      async (_id, _include, org) => {
        expect(org).toBe(moved ? 'org-2' : 'org-1');
        return [
          {
            ...transferredPost,
            integration: moved ? current : integration,
            organizationId: org,
            state: provider.postPending.mock.calls.length
              ? 'PUBLISHED'
              : 'QUEUE',
            intervalInDays: 7,
          },
        ] as any;
      }
    );
    postService.checkPlugs.mockResolvedValue([]);
    postService.checkInternalPlug.mockResolvedValue([]);
    provider.postPending.mockResolvedValue([
      { status: 'success', postId: 'result' },
    ]);
    workflow('postWorkflowV114', 'post_post-1');
    const input = {
      taskQueue: 'instagram',
      postId: post.id,
      organizationId: 'org-1',
    };
    await postWorkflowV114(input);
    expect(provider.postPending).toHaveBeenCalledTimes(1);
    expect(startChild).toHaveBeenCalledTimes(1);
    const [, child] = startChild.mock.calls[0];
    expect(child.args).toEqual([{ ...input, postNow: true }]);
    workflow('postWorkflowV114', child.workflowId);
    await postWorkflowV114(child.args[0]);
    expect(integrationService.resolveTransferredChannel).toHaveBeenCalledWith(
      'org-1',
      integration.id,
      post.id
    );
    expect(integrationService.getIntegrationById).toHaveBeenCalledWith(
      'org-2',
      integration.id
    );
    expect(provider.postPending).toHaveBeenCalledTimes(2);
    expect(postService.updatePost).toHaveBeenCalledTimes(2);
    expect(startChild).toHaveBeenCalledTimes(2);
    expect(provider.post).not.toHaveBeenCalled();
    expect(start.mock.calls.map(([name]) => name)).toEqual([
      'streakWorkflowV3',
      'streakWorkflowV3',
    ]);
    expect(signalWithStart).not.toHaveBeenCalled();
  });

  it('continues in the old scope on rollback and retries a read straddling a commit', async () => {
    workflow('postWorkflowV113', 'post_post-1');
    const {
      activity,
      integrationService,
      postService,
      start,
      signalWithStart,
    } = buildActivity();
    integrationService.resolveTransferredChannel
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(destination);
    postService.getPostById.mockResolvedValue({ ...post, integration } as any);
    postService.getPostsRecursively
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([transferredPost] as any);

    expect((await activity.getPost('org-1', post.id)).integration).toEqual(
      integration
    );
    expect(postService.getPostById).toHaveBeenCalledWith(post.id, 'org-1');
    const list = await activity.getPostsList('org-1', post.id);
    expect(list[0].organizationId).toBe('org-2');
    expect(postService.getPostsRecursively.mock.calls).toEqual([
      [post.id, true, 'org-1'],
      [post.id, true, 'org-2'],
    ]);
    expect(start).not.toHaveBeenCalled();
    expect(signalWithStart).not.toHaveBeenCalled();
  });

  it('reloads stale pre-sleep V102 channel and media before the only send', async () => {
    workflow('postWorkflowV102', 'post_post-1');
    const { activity, integrationService, postService, provider } =
      buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(destination);
    integrationService.getIntegrationById.mockResolvedValue(current as any);
    postService.getPostById.mockResolvedValue(transferredPost as any);
    provider.post.mockResolvedValue([{ postId: 'sent' }]);
    await activity.postSocial(integration as any, [post as any]);
    expect(postService.getPostById).toHaveBeenCalledWith(post.id, 'org-2');
    expect(postService.updateTags).toHaveBeenCalledWith('org-2', [
      transferredPost,
    ]);
    expect(provider.post).toHaveBeenCalledTimes(1);
    expect(provider.post.mock.calls[0][3]).toMatchObject({
      organizationId: 'org-2',
      profileId: 'profile-2',
    });
  });

  it('scopes notifications and both webhook paths to the destination', async () => {
    workflow('postWorkflowV114', 'post_post-1_ABCDef1234');
    const {
      activity,
      integrationService,
      notificationService,
      webhooksService,
      postService,
    } = buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(destination);
    integrationService.getIntegrationById.mockResolvedValue(current as any);
    postService.getPostByForWebhookId.mockResolvedValue([
      transferredPost,
    ] as any);
    await activity.inAppNotification('org-1', 'subject', 'message');
    await activity.inAppNotificationForkV114('org-1', {
      subjectKey: 'subject',
      messageKey: 'message',
      profileId: 'profile-1',
    });
    await activity.sendWebhooks(post.id, 'org-1', integration.id);
    await activity.sendWebhooksForkV114('remote-id', 'org-1', integration.id);
    expect(
      notificationService.inAppNotification.mock.calls.map(([org]) => org)
    ).toEqual(['org-2', 'org-2']);
    expect(
      notificationService.inAppNotification.mock.calls[1][1]
    ).toMatchObject({ profileId: 'profile-2' });
    expect(webhooksService.sendEvent.mock.calls).toEqual([
      ['org-2', 'post.published', integration.id, [transferredPost]],
      ['org-2', 'post.published', integration.id, [transferredPost]],
    ]);
    expect(webhooksService.getWebhooks).not.toHaveBeenCalled();
  });

  it('never dispatches a V114 payload from a different channel', async () => {
    workflow('postWorkflowV114', 'post_post-1');
    const { activity, integrationService, postService, webhooksService } =
      buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(destination);
    integrationService.getIntegrationById.mockResolvedValue(current as any);
    postService.getPostByForWebhookId.mockResolvedValue([
      { ...transferredPost, integration: { id: 'another-channel' } },
    ] as any);
    await activity.sendWebhooksForkV114('remote-id', 'org-1', integration.id);
    expect(webhooksService.sendEvent).not.toHaveBeenCalled();
    expect(webhooksService.getWebhooks).not.toHaveBeenCalled();
  });

  it('checks subscription in the destination before returning a queued publication', async () => {
    workflow('postWorkflowV114', 'post_post-1');
    process.env.STRIPE_SECRET_KEY = 'test';
    const { activity, integrationService, postService, subscriptionService } =
      buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(destination);
    await expect(activity.getPostV114('org-1', post.id)).resolves.toBe(false);
    expect(subscriptionService.getSubscription).toHaveBeenCalledWith('org-2');
    expect(postService.getPostsRecursively).not.toHaveBeenCalled();
  });

  it('does not fall back to cached credentials or the old owner without membership', async () => {
    workflow('postWorkflowV102', 'post_post-1');
    const { activity, integrationService, provider, webhooksService } =
      buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(null);
    integrationService.getIntegrationById.mockResolvedValue(null);
    await expect(
      activity.postSocial(integration as any, [post as any])
    ).rejects.toThrow('unavailable');
    await activity.sendWebhooks(post.id, 'org-1', integration.id);
    expect(provider.post).not.toHaveBeenCalled();
    expect(webhooksService.sendEvent).not.toHaveBeenCalled();
  });

  it('does not use a cached token or notify the old owner after deletion', async () => {
    workflow('postWorkflowV102', 'post_post-1');
    const {
      activity,
      integrationService,
      provider,
      webhooksService,
      notificationService,
    } = buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue({
      ...destination,
      inactive: true,
    });
    await expect(
      activity.postSocial(integration as any, [post as any])
    ).rejects.toThrow('unavailable');
    await activity.sendWebhooks(post.id, 'org-1', integration.id);
    await activity.inAppNotification('org-1', 'subject', 'message');
    expect(provider.post).not.toHaveBeenCalled();
    expect(webhooksService.sendEvent).not.toHaveBeenCalled();
    expect(notificationService.inAppNotification).not.toHaveBeenCalled();
  });

  it('only follows a refresh for the channel named by its workflow', async () => {
    workflow('refreshTokenWorkflow', 'refresh_integration-1');
    const { integrationService, refreshIntegrationService } = buildActivity();
    integrationService.resolveTransferredChannel.mockResolvedValue(destination);
    const refresh = new IntegrationsActivity(
      integrationService,
      refreshIntegrationService,
      {} as any
    );
    await refresh.getIntegrationsById(integration.id, 'org-1');
    await refresh.getIntegrationsById('another', 'org-1');
    expect(integrationService.resolveTransferredChannel).toHaveBeenCalledTimes(
      1
    );
    expect(integrationService.getIntegrationById.mock.calls).toEqual([
      ['org-2', integration.id],
      ['org-1', 'another'],
    ]);
  });

  it('keeps a refresh alive across a commit without retrying its mutation', async () => {
    workflow('refreshTokenWorkflow', 'refresh_integration-1');
    const { activity, integrationService, refreshIntegrationService } =
      buildActivity();
    const refresh = new IntegrationsActivity(
      integrationService,
      refreshIntegrationService,
      {} as any
    );
    integrationService.resolveTransferredChannel
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(destination)
      .mockResolvedValue(null);
    integrationService.getIntegrationById
      .mockResolvedValueOnce(null)
      .mockResolvedValue(current as any);
    const channel = await refresh.getIntegrationsById(integration.id, 'org-1');
    expect(channel?.organizationId).toBe('org-2');
    await activity.refreshToken(channel!);
    expect(refreshIntegrationService.refresh).toHaveBeenCalledTimes(1);
    expect(refreshIntegrationService.refresh).toHaveBeenCalledWith(current);
  });

  it('never expands scope outside the matching post execution', async () => {
    const { activity, integrationService, postService } = buildActivity();
    postService.getPostsRecursively.mockResolvedValue([]);
    await activity.getPostV114('org-1', post.id);
    workflow('postWorkflowV114', 'post_other-post');
    await activity.getPostV114('org-1', post.id);
    workflow('anotherWorkflow', 'post_post-1');
    await activity.getPostV114('org-1', post.id);
    expect(integrationService.resolveTransferredChannel).not.toHaveBeenCalled();
    expect(
      postService.getPostsRecursively.mock.calls.map((call) => call[2])
    ).toEqual(['org-1', 'org-1', 'org-1']);
  });
});
