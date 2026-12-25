'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const { makePublisher, prepare } = require('./story-publisher.cjs');
const one = {
  org: 'team',
  profile: 'flowers',
  username: 'account.demo',
  channel: 'X1',
  subject: '92803104',
  provider: 'instagram',
  operators: ['owner'],
  token: 'synthetic-value',
};
const target = '/v1/team/flowers/owner/X1/account.demo';
const image = () =>
  sharp({
    create: { width: 540, height: 960, channels: 3, background: '#045612' },
  })
    .png()
    .toBuffer();
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const origin = 'https://example.invalid';
const options = (t, call) => ({
  accounts: [one],
  origin,
  call,
  journal: temp(t),
  wait: async () => {},
});
const mockProvider = (method, url, body) => {
  const item = {
    'GET 92803104?fields=id,username': {
      id: one.subject,
      username: one.username,
    },
    'GET 92803104/content_publishing_limit?fields=quota_usage,config': {
      data: [{ quota_usage: 0, config: { quota_total: 100 } }],
    },
    'POST 92803104/media': { id: '654323' },
    'GET 654323?fields=status_code': { status_code: 'FINISHED' },
    'POST 92803104/media_publish': { id: '654324' },
    'GET 92803104/stories?fields=id,media_type,permalink,timestamp&limit=50': {
      data: [
        {
          id: '654324',
          media_type: 'IMAGE',
          timestamp: '2026-12-24T22:01:00Z',
          permalink:
            'https://www.instagram.com/stories/account.demo/98765432/?igsh=private',
        },
      ],
    },
  }[method + ' ' + url.split('/v25.0/')[1]];
  assert.ok(item);
  return Response.json(item);
};
test('no network for a reviewer, different brand, wrong channel or malformed media', async (t) => {
  let calls = 0;
  const p = makePublisher(
    options(t, async () => {
      calls++;
      throw Error();
    }),
  );
  assert.equal(p.who('/v1/team/flowers/reviewer'), null);
  assert.deepEqual(p.who('/v1/team/flowers/owner'), {
    id: one.channel,
    handle: one.username,
  });
  for (const x of ['flowers', 'team', 'owner', 'X1', 'account.demo'])
    await assert.rejects(
      p.deliver(target.replace(x, 'review'), await image()),
      { status: 403 },
    );
  await assert.rejects(p.deliver(target, Buffer.from('not an image')), {
    status: 422,
  });
  await assert.rejects(
    prepare(
      await sharp(await image())
        .resize(500, 500)
        .png()
        .toBuffer(),
    ),
    { status: 422 },
  );
  assert.equal(calls, 0);
});
test('a single Story, no caption; temporary JPEG expires; concurrent and sequential duplicates are safe', async (t) => {
  let writes = 0,
    photoPath,
    local;
  const bytes = await image();
  const config = options(
    t,
    async (url, { method, body, headers, redirect }) => {
      assert.equal(redirect, 'error');
      assert.equal(headers.Authorization, 'Bearer ' + one.token);
      assert.ok(!url.includes(one.token));
      if (method === 'POST' && url.endsWith('/media')) {
        assert.deepEqual([...body.keys()], ['media_type', 'image_url']);
        assert.equal(body.get('media_type'), 'STORIES');
        const photo = new URL(body.get('image_url'));
        assert.equal(photo.origin, origin);
        assert.match(photo.pathname, /^\/story-media\/[a-f0-9]{64}\.jpg$/);
        photoPath = local + photo.pathname;
        const res = await fetch(photoPath);
        assert.equal(res.headers.get('content-type'), 'image/jpeg');
        const meta = await sharp(
          Buffer.from(await res.arrayBuffer()),
        ).metadata();
        assert.deepEqual(
          [meta.format, meta.width, meta.height],
          ['jpeg', 540, 960],
        );
        assert.equal((await fetch(photoPath + '?a')).status, 404);
      }
      if (method === 'POST' && url.endsWith('/media_publish')) {
        writes++;
        assert.equal(String(body), 'creation_id=654323');
      }
      return mockProvider(method, url, body);
    },
  );
  const p = makePublisher(config);
  p.media.listen(0, '127.0.0.1');
  await once(p.media, 'listening');
  t.after(() => p.media.close());
  local = 'http://127.0.0.1:' + p.media.address().port;
  const sent = p.deliver(target, bytes);
  await assert.rejects(p.deliver(target, bytes), { status: 409 });
  const receipt = await sent;
  assert.equal(
    receipt.url,
    'https://www.instagram.com/stories/account.demo/98765432/',
  );
  assert.equal((await fetch(photoPath)).status, 404);
  assert.deepEqual(await makePublisher(config).deliver(target, bytes), receipt);
  assert.equal(writes, 1);
});
test('uncertain Instagram response never repeats media_publish even after restart', async (t) => {
  let writes = 0;
  const config = options(t, async (url, { method, body }) => {
    if (url.endsWith('/media_publish')) {
      writes++;
      throw Error('interrupted');
    }
    return mockProvider(method, url, body);
  });
  const bytes = await image();
  await assert.rejects(makePublisher(config).deliver(target, bytes), {
    status: 503,
  });
  await assert.rejects(makePublisher(config).deliver(target, bytes), {
    status: 409,
  });
  assert.equal(writes, 1);
});
test('remote account mismatch, quota exhaustion and unprocessed media cannot publish', async (t) => {
  for (const [part, result, code] of [
    ['?fields=id,username', { id: one.subject, username: 'elsewhere' }, 403],
    [
      '/content_publishing_limit',
      { data: [{ quota_usage: 100, config: { quota_total: 100 } }] },
      424,
    ],
    ['status_code', { status_code: 'ERROR' }, 424],
  ]) {
    let publication = false;
    const p = makePublisher(
      options(t, async (url, { method, body }) => {
        if (url.endsWith('media_publish')) publication = true;
        if (url.includes(part)) return Response.json(result);
        return mockProvider(method, url, body);
      }),
    );
    await assert.rejects(p.deliver(target, await image()), { status: code });
    assert.equal(publication, false);
  }
});
test('a review credential cannot be enrolled for production', () => {
  const { splitAccounts, seal } = require('./provision-stories.cjs');
  const { unseal } = require('./reader.cjs');
  const review = { ...one, username: 'review.demo', channel: 'review', subject: '78610000' };
  const policy = { live: [one], review: [review] };
  const [send, view] = splitAccounts([one,review],policy);
  assert.deepEqual(send,[one]);
  assert.deepEqual(view,[one]);
  assert.throws(() => splitAccounts([one,review],{live:[review],review:[review]}));
  assert.throws(() => splitAccounts([one,review],{live:[{...one,profile:'unrelated'}],review:[review]}));
  const first = seal(send), second = seal(view);
  assert.notDeepEqual(first[0],second[0]);
  assert.deepEqual(unseal(...first),send);
  assert.throws(() => unseal(second[0],first[1]));
});

test('an active Story without a permalink is linked to its verified account', async (t) => {
  const config = options(t, async (url, {method, body}) => {
    if (url.includes('/stories?')) return Response.json({
      data: [{id: '654324', media_type: 'IMAGE', timestamp: '2026-12-24T22:01:00Z'}],
    });
    return mockProvider(method, url, body);
  });
  const outcome = await makePublisher(config).deliver(target, await image());
  assert.equal(outcome.url, 'https://www.instagram.com/stories/account.demo/');
});
