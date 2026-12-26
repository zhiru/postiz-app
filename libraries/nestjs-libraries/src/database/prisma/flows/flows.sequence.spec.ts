// Mocks topo-de-modulo: FlowsService importa IntegrationManager (nostr.provider
// ESM-only que quebra ts-jest) e serviços que o puxam transitivamente. Nada
// disso é usado pelo caminho de configuração de DM.
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class IntegrationManagerMock {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class IntegrationServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/integrations/social/instagram-messaging.service',
  () => ({ InstagramMessagingService: class InstagramMessagingServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credentials/credential.service',
  () => ({ CredentialService: class CredentialServiceMock {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service',
  () => ({ ProfileService: class ProfileServiceMock {} })
);

import { FlowsService, validateFlowSequence } from './flows.service';

const n = (id: string, type: string, data = {}) => ({
  id,
  type,
  data: JSON.stringify(data),
  positionX: 0,
  positionY: 0,
});
const graph = (nodes: any[]) => ({
  nodes,
  edges: nodes
    .slice(1)
    .map((v, i) => ({ sourceNodeId: nodes[i].id, targetNodeId: v.id })),
});
const trigger = (type = 'comment_on_post') =>
  n('t', 'TRIGGER', { executionVersion: 2, triggerType: type });
const dm = (id: string) => n(id, 'SEND_DM', { message: 'Hello' });
const wait = () => n('w', 'DELAY', { mode: 'reply', timeoutHours: 24 });

describe('validateFlowSequence', () => {
  it('allows one private reply followed by a reply wait and separate messages', () => {
    expect(() =>
      validateFlowSequence(
        graph([trigger(), dm('a'), wait(), dm('b'), dm('c')]) as any
      )
    ).not.toThrow();
  });
  it('does not treat a timer as permission to send another DM', () => {
    expect(() =>
      validateFlowSequence(
        graph([
          trigger(),
          dm('a'),
          n('d', 'DELAY', { duration: 5, unit: 'minutes' }),
          dm('b'),
        ]) as any
      )
    ).toThrow(/reply/i);
  });
  it('allows sequential text and media in an open Story conversation', () => {
    expect(() =>
      validateFlowSequence(
        graph([
          trigger('story_reply'),
          dm('a'),
          n('m', 'SEND_DM', { media: { id: 'media', type: 'video' } }),
        ]) as any
      )
    ).not.toThrow();
  });
  it('rejects media as a first comment reply', () => {
    expect(() =>
      validateFlowSequence(
        graph([
          trigger(),
          n('m', 'SEND_DM', { media: { id: 'media', type: 'image' } }),
        ]) as any
      )
    ).toThrow(/reply/i);
  });
  it('rejects cycles and dangling edges', () => {
    const body = graph([trigger(), dm('a')]);
    body.edges.push({ sourceNodeId: 'a', targetNodeId: 't' });
    expect(() => validateFlowSequence(body as any)).toThrow(/cycle/i);
    expect(() =>
      validateFlowSequence({
        ...body,
        edges: [{ sourceNodeId: 't', targetNodeId: 'missing' }],
      } as any)
    ).toThrow(/edge/i);
  });
  it('checks every branch instead of only adjacent DM nodes', () => {
    const body = graph([trigger(), dm('a'), wait(), dm('b')]);
    body.edges.push({ sourceNodeId: 'a', targetNodeId: 'b' });
    expect(() => validateFlowSequence(body as any)).toThrow();
  });
  it.each([
    {},
    { message: '' },
    { media: { id: 'm', type: 'html' } },
    { message: 'x', buttonText: 'Go', buttonUrl: 'http://localhost' },
  ])('rejects invalid message configuration %j', (data) => {
    expect(() =>
      validateFlowSequence(
        graph([trigger('story_reply'), n('m', 'SEND_DM', data)]) as any
      )
    ).toThrow();
  });
  it('rejects unsupported combinations with the existing comment follow gate', () => {
    expect(() =>
      validateFlowSequence(
        graph([
          n('t', 'TRIGGER', { executionVersion: 2, requireFollow: true }),
          dm('a'),
        ]) as any
      )
    ).toThrow(/follow/i);
  });
});

describe('Sequence opt-in and response delivery', () => {
  const setup = () => {
    const repo = {
      getFlow: jest.fn().mockResolvedValue({ status: 'PAUSED' }),
      saveCanvas: jest.fn(),
      findReplyWaits: jest.fn().mockResolvedValue([]),
    };
    const signal = jest.fn();
    const client = { workflow: { getHandle: jest.fn(() => ({ signal })) } };
    const service = new FlowsService(
      repo as any,
      { client: { getRawClient: () => client } } as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      {} as any,
      {} as any
    );
    return { repo, signal, client, service };
  };
  it('does not change an active automation when enabling the new engine', async () => {
    const { repo, service } = setup();
    repo.getFlow.mockResolvedValue({ status: 'ACTIVE' });
    await expect(
      service.saveCanvas(
        'org',
        'f',
        { ...graph([trigger(), dm('a')]), executionVersion: 2 } as any,
        'p'
      )
    ).rejects.toThrow(/Pause/i);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });
  it('cannot downgrade an active V2 flow by omitting the version in the body', async () => {
    const { repo, service } = setup();
    repo.getFlow.mockResolvedValue({
      status: 'ACTIVE',
      nodes: [trigger()],
    } as any);
    await expect(
      service.saveCanvas(
        'org',
        'f',
        graph([n('t', 'TRIGGER'), dm('a')]) as any,
        'p'
      )
    ).rejects.toThrow(/Pause/i);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });
  it('keeps legacy saves on the original engine', async () => {
    const { repo, service } = setup();
    const body = graph([n('t', 'TRIGGER'), dm('a')]);
    await service.saveCanvas('org', 'f', body as any, 'p');
    expect(repo.saveCanvas.mock.calls[0][2][0].data).toBe('{}');
  });
  it('resumes only a matching V2 wait returned by the scoped repository', async () => {
    const { repo, service, signal } = setup();
    repo.findReplyWaits.mockResolvedValue([
      {
        temporalWorkflowId: 'wf',
        currentNodeId: 'w',
        flow: { nodes: [trigger(), wait()] },
      },
    ] as any);
    const at = Date.now();
    await service.handleIncomingFlowReply({
      organizationId: 'org',
      integrationId: 'i',
      senderId: 'u',
      eventId: 'mid',
      at,
      text: 'yes',
    });
    expect(repo.findReplyWaits).toHaveBeenCalledWith('org', 'i', 'u');
    expect(signal).toHaveBeenCalledWith('flow-message-reply-v2', {
      nodeId: 'w',
      eventId: 'mid',
      at,
      text: 'yes',
    });
  });
  it('ignores stale messages and legacy executions', async () => {
    const { repo, service, signal } = setup();
    const event = {
      organizationId: 'org',
      integrationId: 'i',
      senderId: 'u',
      eventId: 'mid',
      at: Date.now() - 24 * 3600_000,
      text: 'yes',
    };
    await service.handleIncomingFlowReply(event);
    expect(repo.findReplyWaits).not.toHaveBeenCalled();
    repo.findReplyWaits.mockResolvedValue([
      {
        temporalWorkflowId: 'wf',
        currentNodeId: 'w',
        flow: { nodes: [n('t', 'TRIGGER'), wait()] },
      },
    ] as any);
    await service.handleIncomingFlowReply({ ...event, at: Date.now() });
    expect(signal).not.toHaveBeenCalled();
  });
});

describe('New follower preparation remains non-executable', () => {
  const body = () => graph([trigger('new_follower'), dm('a'), wait(), dm('b')]);
  const setup = (status = 'PAUSED') => {
    const repo = {
      getFlow: jest.fn().mockResolvedValue({
        status,
        nodes: body().nodes,
        edges: body().edges,
        integrationId: 'ig',
      }),
      saveCanvas: jest.fn(),
      updateFlowStatus: jest.fn(),
      createExecution: jest.fn(),
      findAliasesByIntegrationAndMedia: jest.fn().mockResolvedValue([]),
      getActiveFlowsForIntegration: jest
        .fn()
        .mockResolvedValue([
          { id: 'f', status: 'ACTIVE', nodes: body().nodes },
        ]),
    };
    const service = new FlowsService(
      repo as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      {} as any,
      {} as any
    );
    jest
      .spyOn(service as any, 'persistUnmatchedComment')
      .mockResolvedValue(undefined);
    const subscribe = jest
      .spyOn(service as any, 'ensureWebhookSubscription')
      .mockResolvedValue(undefined);
    return { repo, service, subscribe };
  };
  const unversioned = () =>
    graph([n('t', 'TRIGGER', { triggerType: 'new_follower' }), dm('a')]);

  it.each(['PAUSED', 'DRAFT'])(
    'saves a %s preparation as V2 when neither the client nor stored flow has a version',
    async (status) => {
      const { repo, service } = setup();
      repo.getFlow.mockResolvedValue({ status, nodes: [], edges: [] });
      await service.saveCanvas('org', 'f', unversioned() as any, 'profile');
      expect(repo.getFlow).toHaveBeenCalledWith('org', 'f', 'profile');
      expect(
        JSON.parse(repo.saveCanvas.mock.calls[0][2][0].data)
      ).toMatchObject({
        triggerType: 'new_follower',
        executionVersion: 2,
      });
    }
  );

  it.each(['ARCHIVED', 'ACTIVE'])(
    'does not convert a legacy flow with status %s into a follower preparation',
    async (status) => {
      const { repo, service, subscribe } = setup();
      repo.getFlow.mockResolvedValue({ status, nodes: [n('t', 'TRIGGER')] });
      await expect(
        service.saveCanvas('org', 'f', unversioned() as any, 'profile')
      ).rejects.toMatchObject({ status: 400 });
      expect(repo.saveCanvas).not.toHaveBeenCalled();
      expect(subscribe).not.toHaveBeenCalled();
    }
  );

  it('cannot activate preparation or change webhook subscriptions', async () => {
    const { repo, service, subscribe } = setup();
    await expect(
      service.updateFlowStatus('org', 'f', 'ACTIVE', 'profile')
    ).rejects.toThrow(/Meta/);
    expect(repo.updateFlowStatus).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });
  it('rejects editing an active flow into a follower draft', async () => {
    const { repo, service } = setup('ACTIVE');
    await expect(
      service.saveCanvas('org', 'f', body() as any, 'profile')
    ).rejects.toThrow(/Pause/);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });
  it('never treats a follower trigger as a comment trigger', async () => {
    const { repo, service } = setup();
    const result = await service.handleIncomingComment({
      organizationId: 'org',
      integrationId: 'ig',
      igCommentId: 'c',
      igCommenterId: 'u',
      igMediaId: 'm',
      commentText: 'hello',
    });
    expect(result).toEqual({ executions: [], retry: false });
    expect(repo.createExecution).not.toHaveBeenCalled();
  });
  it('does not start follower preparation for a Story reply', async () => {
    const { repo, service } = setup();
    await service.handleIncomingStoryReply({
      organizationId: 'org',
      integrationId: 'ig',
      igMessageId: 'mid',
      igSenderId: 'u',
      igStoryId: 's',
      messageText: 'hello',
    });
    expect(repo.createExecution).not.toHaveBeenCalled();
  });
  it('rejects unsupported follower execution validation by default', () => {
    expect(() => validateFlowSequence(body() as any)).toThrow(/Meta/);
  });
  it.each([
    { ...trigger('new_follower'), label: 'story_reply' },
    { ...trigger('story_reply'), label: 'new_follower' },
  ])('blocks conflicting legacy trigger labels on activation', async (node) => {
    const { repo, service, subscribe } = setup();
    repo.getFlow.mockResolvedValue({
      status: 'PAUSED',
      nodes: [node, dm('a')],
      edges: [],
      integrationId: 'ig',
    });
    await expect(
      service.updateFlowStatus('org', 'f', 'ACTIVE', 'profile')
    ).rejects.toThrow(/Meta/);
    expect(repo.updateFlowStatus).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });
  it('does not treat an old follower label as an open Story conversation', async () => {
    const { repo, service } = setup();
    const node = { ...trigger('story_reply'), label: 'new_follower' };
    const canvas = graph([node, dm('a'), dm('b')]);
    expect(() => validateFlowSequence(canvas as any)).toThrow(/Meta/);
    await expect(
      service.saveCanvas('org', 'f', canvas as any, 'profile')
    ).rejects.toThrow(/reply/i);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });

  it('requires an opening message before a follower reply wait on every branch', async () => {
    const { repo, service } = setup();
    const canvas = {
      nodes: [
        trigger('new_follower'),
        n('c', 'CONDITION'),
        dm('a'),
        wait(),
        dm('b'),
      ],
      edges: [
        { sourceNodeId: 't', targetNodeId: 'c' },
        { sourceNodeId: 'c', targetNodeId: 'a', sourceHandle: 'match' },
        { sourceNodeId: 'c', targetNodeId: 'w', sourceHandle: 'no_match' },
        { sourceNodeId: 'a', targetNodeId: 'w' },
        { sourceNodeId: 'w', targetNodeId: 'b' },
      ],
    };
    await expect(
      service.saveCanvas('org', 'f', canvas as any, 'profile')
    ).rejects.toThrow(/opening message/i);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });

  it('permits follower media only after an opening text and a reply wait', async () => {
    const { service, repo } = setup();
    const media = n('m', 'SEND_DM', { media: { id: 'photo', type: 'image' } });
    const follower = trigger('new_follower');
    for (const nodes of [
      [follower, media],
      [follower, dm('a'), media],
    ]) {
      await expect(
        service.saveCanvas('org', 'f', graph(nodes) as any, 'profile')
      ).rejects.toThrow(/reply/i);
    }
    expect(repo.saveCanvas).not.toHaveBeenCalled();
    await service.saveCanvas(
      'org',
      'f',
      graph([follower, dm('a'), wait(), media]) as any,
      'profile'
    );
    expect(repo.saveCanvas).toHaveBeenCalledTimes(1);
  });

  it('preserves a legacy follower label when the editor derives labels from the returned JSON', async () => {
    const { repo, service } = setup();
    const node = { ...trigger('story_reply'), label: 'new_follower' };
    const stored = { id: 'f', status: 'PAUSED', nodes: [node] };
    repo.getFlow.mockResolvedValue(stored);
    const getFlows = jest.fn().mockResolvedValue([stored]);
    Object.assign(repo, { getFlows });
    const [summary] = await service.getFlowsForEditor('org', 'profile');
    expect(getFlows).toHaveBeenCalledWith('org', 'profile', true);
    expect(summary.nodes[0]).not.toHaveProperty('label');
    expect(JSON.parse(summary.nodes[0].data).triggerType).toBe('new_follower');
    const detail = await service.getFlowForEditor('org', 'f', 'profile');
    expect(repo.getFlow).toHaveBeenCalledWith('org', 'f', 'profile');
    const loaded = detail.nodes[0];
    const label = JSON.parse(loaded.data).triggerType;
    await service.saveCanvas(
      'org',
      'f',
      graph([{ ...loaded, label }, dm('a')]) as any,
      'profile'
    );
    const saved = repo.saveCanvas.mock.calls[0][2][0];
    expect(saved.label).toBe('new_follower');
    expect(JSON.parse(saved.data)).toMatchObject({
      executionVersion: 2,
      triggerType: 'new_follower',
    });
    expect(JSON.parse(node.data).triggerType).toBe('story_reply');
  });

  it('only repairs follower triggers in the dashboard projection, leaving other nodes unchanged', async () => {
    const { repo, service } = setup();
    const unreadable = {
      ...trigger(),
      label: 'new_follower',
      data: 'invalid',
    };
    const ordinary = [trigger('story_reply'), dm('a')];
    const stored = { nodes: [unreadable, ...ordinary] };
    repo.getFlow.mockResolvedValue(stored);
    const detail = await service.getFlowForEditor('org', 'f', 'profile');
    expect(JSON.parse(detail.nodes[0].data)).toEqual({
      triggerType: 'new_follower',
      executionVersion: 2,
    });
    expect(detail.nodes.slice(1)).toEqual(ordinary);
    expect(await service.getFlow('org', 'f', 'profile')).toBe(stored);
    expect(unreadable.data).toBe('invalid');
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });

  it('refuses quick edits of legacy follower preparations even without a version', async () => {
    const { repo, service, subscribe } = setup();
    repo.getFlow.mockResolvedValue({
      status: 'PAUSED',
      nodes: [{ ...n('t', 'TRIGGER'), label: 'new_follower' }],
      integrationId: 'ig',
    });
    await expect(
      service.quickUpdateFlow('org', 'f', { activate: true } as any, 'profile')
    ).rejects.toThrow(/visual builder/);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
    expect(repo.updateFlowStatus).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('forces preparation validation for a conflicting follower canvas without version', async () => {
    const { repo, service } = setup();
    const node = {
      ...n('t', 'TRIGGER', { triggerType: 'new_follower' }),
      label: 'story_reply',
    };
    await service.saveCanvas(
      'org',
      'f',
      graph([node, dm('a')]) as any,
      'profile'
    );
    const saved = repo.saveCanvas.mock.calls[0][2][0];
    expect(saved.label).toBe('new_follower');
    expect(JSON.parse(saved.data)).toMatchObject({
      executionVersion: 2,
      triggerType: 'new_follower',
    });
  });
  it('rejects a hidden second follower trigger instead of falling back to legacy', async () => {
    const { repo, service } = setup();
    repo.getFlow.mockResolvedValue({
      status: 'PAUSED',
      nodes: [],
      edges: [],
    } as any);
    await expect(
      service.saveCanvas(
        'org',
        'f',
        graph([
          n('t', 'TRIGGER', { triggerType: 'story_reply' }),
          n('t2', 'TRIGGER', { triggerType: 'new_follower' }),
          dm('a'),
        ]) as any,
        'profile'
      )
    ).rejects.toThrow(/one trigger/);
    expect(repo.saveCanvas).not.toHaveBeenCalled();
  });
  it('does not resume a wait with conflicting follower labels', async () => {
    const { service } = setup();
    const signal = jest.fn();
    (service as any)._temporalService = {
      client: {
        getRawClient: () => ({ workflow: { getHandle: () => ({ signal }) } }),
      },
    };
    (service as any)._flowsRepository.findReplyWaits = jest
      .fn()
      .mockResolvedValue([
        {
          temporalWorkflowId: 'wf',
          currentNodeId: 'w',
          flow: {
            nodes: [
              { ...trigger('story_reply'), label: 'new_follower' },
              wait(),
            ],
          },
        },
      ]);
    await service.handleIncomingFlowReply({
      organizationId: 'org',
      integrationId: 'ig',
      senderId: 'u',
      eventId: 'mid',
      at: Date.now(),
      text: 'yes',
    });
    expect(signal).not.toHaveBeenCalled();
  });
});
