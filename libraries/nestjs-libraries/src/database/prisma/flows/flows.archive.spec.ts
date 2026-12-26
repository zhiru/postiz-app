import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FlowsService, verifyLiveSubscription } from './flows.service';

describe('Live Instagram subscriptions', () => {
  it('separates story messages from comments and rejects partial evidence', () => {
    const page = { subscribed: true, messages: true };
    assert.equal(verifyLiveSubscription(page, 'story_reply').ok, true);
    assert.equal(verifyLiveSubscription(page, 'comment_on_post').ok, false);
    assert.equal(
      verifyLiveSubscription({ ...page, comments: true }, 'comment_on_post').ok,
      true,
    );
    assert.equal(
      verifyLiveSubscription(
        { subscribed: true, comments: true },
        'story_reply',
      ).ok,
      false,
    );
    assert.equal(verifyLiveSubscription(null).ok, false);
  });
});

describe('Imported automation history', () => {
  for (const story of [false, true]) {
    for (const race of [false, true]) {
      it(`does not replay a failed ${story ? 'story' : 'comment'} even when the import wins the ${race ? 'upsert' : 'lookup'}`, async () => {
        const archived = {
          temporalWorkflowId: 'archived-test',
          status: 'FAILED',
        };
        let created = 0,
          lookedUp = 0;
        const previous = async () => {
          lookedUp++;
          return race ? null : archived;
        };
        const service: FlowsService = Object.assign(
          Object.create(FlowsService.prototype),
          {
            _flowsRepository: {
              getActiveFlowsForIntegration: async () => [
                {
                  id: 'flow',
                  nodes: [
                    {
                      type: 'TRIGGER',
                      label: story ? 'story_reply' : 'comment_on_post',
                    },
                  ],
                },
              ],
              findAliasesByIntegrationAndMedia: async () => [],
              findExistingExecution: previous,
              findExistingExecutionByMessage: previous,
              createExecution: async () => {
                created++;
                return archived;
              },
            },
            _temporalService: {
              client: {
                getRawClient: () => assert.fail('No workflow can start'),
              },
            },
          },
        );
        const scope = { organizationId: 'org', integrationId: 'ig' };
        const result = story
          ? await service.handleIncomingStoryReply({
              ...scope,
              igMessageId: '1',
              igSenderId: '2',
              igStoryId: '3',
              messageText: 'example',
            })
          : await service.handleIncomingComment({
              ...scope,
              igCommentId: '1',
              igCommenterId: '2',
              igMediaId: '3',
              commentText: 'example',
            });
        assert.deepEqual(result, { executions: [], retry: false });
        assert.equal(lookedUp, 1);
        assert.equal(created, Number(race));
      });
    }
  }
});
