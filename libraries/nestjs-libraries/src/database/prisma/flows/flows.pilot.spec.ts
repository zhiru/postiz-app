import 'reflect-metadata';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { FlowsService } from './flows.service';

describe('PostQueen offline Instagram automation', () => {
  const keys = [
    'MALI_AUTOMATION_SIMULATION',
    'MALI_PILOT',
    'MALI_PILOT_BATCH',
    'MALI_PILOT_PROFILE',
  ];
  const previous = new Map(keys.map((k) => [k, process.env[k]]));
  afterEach(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function demo() {
    process.env.MALI_AUTOMATION_SIMULATION = 'true';
    process.env.MALI_PILOT = 'true';
    process.env.MALI_PILOT_BATCH = 'hml-fixture';
    process.env.MALI_PILOT_PROFILE = 'studio';
    const channel = {
      internalId: 'hml-fixture',
      profileId: 'studio',
      providerIdentifier: 'instagram',
      token: 'pilot-offline',
    };
    const service = Object.assign(Object.create(FlowsService.prototype), {
      _integrationService: { getIntegrationById: async () => channel },
      _integrationManager: { getSocialIntegration: () => undefined },
    }) as FlowsService;
    return { channel, service };
  }

  it('uses local fixtures for the pilot channel, including posts and stories', async () => {
    const { service } = demo();
    assert.deepEqual(await service.checkIntegrationWebhook('org', 'id'), {
      ok: true,
      subscribed: true,
    });
    const { posts } = await service.getInstagramPostsByIntegration(
      'org',
      'id',
      undefined,
      25,
      'studio',
    );
    assert.equal(posts.length, 2);
    const { stories } = await service.getInstagramStoriesByIntegration(
      'org',
      'id',
      'studio',
    );
    assert.ok(stories.length > 0);
    await service['ensureWebhookSubscription']('org', 'id');
  });

  it('requires the pilot flag, original channel, batch and profile', async () => {
    for (const key of keys) {
      const { service } = demo();
      delete process.env[key];
      assert.equal(
        (await service.checkIntegrationWebhook('org', 'id')).ok,
        false,
        key,
      );
    }
    const { service, channel } = demo();
    channel.token = 'unrelated';
    assert.equal(
      (await service.checkIntegrationWebhook('org', 'id')).ok,
      false,
    );
    channel.token = 'pilot-offline';
    channel.profileId = 'other';
    assert.equal(
      (await service.checkIntegrationWebhook('org', 'id')).ok,
      false,
    );
    await assert.rejects(
      service.getInstagramStoriesByIntegration('org', 'id', 'studio'),
    );
  });

  it('preserves the existing preview channel when simulation is enabled', async () => {
    const { service, channel } = demo();
    delete process.env.MALI_PILOT;
    channel.internalId = 'mali-postqueen-preview-ig';
    channel.token = 'fictitious-no-oauth';
    assert.equal((await service.checkIntegrationWebhook('org', 'id')).ok, true);
    delete process.env.MALI_AUTOMATION_SIMULATION;
    assert.equal(
      (await service.checkIntegrationWebhook('org', 'id')).ok,
      false,
    );
  });
});
