import 'reflect-metadata';
import { afterEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { NeuralTalkPublishService } from './neuraltalk.publish.service';
import { liveChannels } from './channel.transport';

const flags = {
  MALI_PRODUCTION: 'true',
  MALI_COMPATIBILITY_PORT: 'true',
  MALI_LIVE_CHANNELS: 'true',
  MALI_NEURALTALK_SIMULATION: 'false',
  MALI_AUTOMATION_SIMULATION: 'false',
  MALI_PILOT: 'false',
};
const original = new Map(Object.keys(flags).map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const [k, v] of original) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

it('requires all production flags and explicit confirmation before any queue write', async () => {
  Object.assign(process.env, flags);
  assert.equal(liveChannels(), true);
  for (const [key, value] of Object.entries(flags)) {
    process.env[key] = value === 'true' ? 'false' : 'true';
    assert.equal(liveChannels(), false);
    process.env[key] = value;
  }
  const service: NeuralTalkPublishService = Object.assign(
    Object.create(NeuralTalkPublishService.prototype),
    {
      integrations: {
        getIntegrationById: async () => ({
          profileId: 'brand',
          providerIdentifier: 'neuraltalk',
        }),
      },
      db: { post: { createMany: () => assert.fail('No queue writes') } },
    },
  );
  const dto = { requestId: 'sample', content: 'test', targets: ['contact:1'] };
  await assert.rejects(
    service.enqueue('org', 'brand', 'channel', dto),
    /Confirme/,
  );
  await assert.rejects(
    service.enqueue('org', 'other', 'channel', {
      ...dto,
      confirmDelivery: true,
    }),
    /not found/,
  );
  await assert.rejects(
    service.enqueue('org', 'brand', 'channel', {
      ...dto,
      confirmDelivery: true,
      publishAt: '2020-01-01T00:00:00Z',
    }),
    /futuro/,
  );
});
