import 'reflect-metadata';
import { createHmac, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IgWebhookController } from './ig-webhook.controller';

test('signed Instagram ingress accepts only the original bytes with either secret file ending', async (t) => {
  const saved = process.env;
  process.env = {
    ...saved,
    MALI_PRODUCTION: 'true',
    MALI_PILOT: 'false',
    MALI_COMPATIBILITY_PORT: 'true',
    MALI_LIVE_CHANNELS: 'true',
    MALI_NEURALTALK_SIMULATION: 'false',
    MALI_AUTOMATION_SIMULATION: 'false',
  };
  t.after(() => {
    process.env = saved;
  });
  const secret = randomBytes(24).toString('hex');
  const rawBody = Buffer.from('{}');
  const headers = {
    'x-hub-signature-256':
      'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'),
  };
  const controller = Object.create(IgWebhookController.prototype);
  controller._logger = { log() {}, warn() {} };
  const fs = require('node:fs');
  const read = fs.readFileSync;
  let ending = '';
  t.mock.method(fs, 'readFileSync', (file: string, ...args: unknown[]) =>
    file === '/run/instagram-webhook-key'
      ? secret + ending
      : read(file, ...args),
  );
  for (ending of ['', '\n', '\r\n']) {
    const req = { rawBody, headers, body: {} };
    assert.deepEqual(await controller.handleWebhook(req), {
      status: 'ignored',
    });
    await assert.rejects(
      controller.handleWebhook({ ...req, rawBody: Buffer.from('{ }') }),
      { name: 'ForbiddenException' },
    );
  }
});
