'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createCipheriv } = require('node:crypto');
const { mkdtempSync, rmdirSync } = require('node:fs');
const http = require('node:http');
const { reader, serve, unseal } = require('./reader.cjs');
const account = {
  org: 'work',
  profile: 'brand',
  channel: 'channel',
  subject: '123456789',
  provider: 'instagram',
  username: 'example',
  token: 'fixture',
};
const path = '/v1/work/brand/channel';
const meta = {
  id: account.subject,
  username: 'Example',
  followers_count: 3,
  media_count: 4,
  media: { data: [{ timestamp: '2025-01-02T00:00:00Z' }] },
};
test('a live reading requires the enrolled scope, has a fixed target and contains only metrics', async () => {
  let calls = 0,
    now = 100;
  const check = reader(
    [account],
    async (url, h, body) => {
      calls++;
      assert.equal(new URL(url).hostname, 'graph.facebook.com');
      assert.equal(new URL(url).pathname, '/v25.0/' + account.subject);
      assert.equal(body, undefined);
      assert.equal(h.Authorization, 'Bearer fixture');
      return { ...meta, token: 'never return', caption: 'private' };
    },
    () => now,
  );
  for (const other of [
    '/v1/other/brand/channel',
    '/v1/work/other/channel',
    '/v1/work/brand/other',
    path + '?method=POST',
    path + '/media',
  ])
    assert.equal(check(other), null);
  assert.equal(calls, 0);
  const pending = check(path);
  assert.equal(check(path), pending);
  const ok = await pending;
  assert.deepEqual(ok, {
    state: 'ok',
    audience: 3,
    publications: 4,
    latest: '2025-01-02T00:00:00.000Z',
    checkedAt: new Date(100).toISOString(),
  });
  await check(path);
  assert.equal(calls, 1);
  now += 121000;
  await check(path);
  assert.equal(calls, 2);
});
test('missing permissions, identity mismatch and provider failures do not report success or disclose upstream data', async () => {
  for (const [answer, expected] of [
    [{ ...meta, id: 'another' }, 'mismatch'],
    [{ ...meta, username: 'another' }, 'mismatch'],
    [{ ...meta, media: undefined }, 'forbidden'],
    [null, 'unavailable'],
  ]) {
    const read = reader([account], async () => {
      if (!answer) throw Error('sensitive');
      return answer;
    });
    const out = await read(path);
    assert.equal(out.state, expected);
    assert.deepEqual(Object.keys(out), ['state', 'checkedAt']);
  }
});
test('no external calls for expired grants or billable providers without consent', async () => {
  let calls = 0;
  const denied = async () => {
    calls++;
    throw Error('no network');
  };
  for (const [provider, state] of [
    ['expired', 'reconnect'],
    ['x', 'credit'],
  ]) {
    const read = reader([{ ...account, provider }], denied);
    assert.equal((await read(path)).state, state);
  }
  assert.equal(calls, 0);
});
test('Google can only request an access grant and read the matching channel', async () => {
  const calls = [];
  const check = reader(
    [
      {
        ...account,
        provider: 'youtube',
        clientId: 'app',
        clientSecret: 'app-test',
        refresh: 'sample',
      },
    ],
    async (url, h, body) => {
      calls.push(url);
      if (body) {
        assert.equal(body.get('grant_type'), 'refresh_token');
        assert.equal(body.get('refresh_token'), 'sample');
        return { access_token: 'issued', token_type: 'Bearer' };
      }
      assert.equal(h.Authorization, 'Bearer issued');
      return {
        items: [
          { id: 'unrelated' },
          {
            id: account.subject,
            statistics: {
              videoCount: '6',
              hiddenSubscriberCount: true,
              subscriberCount: '10',
            },
          },
        ],
      };
    },
  );
  const ok = await check(path);
  assert.deepEqual(calls, [
    'https://oauth2.googleapis.com/token',
    'https://youtube.googleapis.com/youtube/v3/channels?part=id,statistics&mine=true',
  ]);
  assert.equal(ok.publications, 6);
  assert.equal(ok.audience, undefined);
  const stop = reader([{ ...account, provider: 'youtube' }], async () => ({
    access_token: 'x',
    refresh_token: 'different',
    token_type: 'Bearer',
  }));
  assert.equal((await stop(path)).state, 'reconnect');
});
test('setup states never claim an account selection or send content', async () => {
  for (const provider of ['facebookSetup', 'googleSetup']) {
    const read = reader([{ ...account, provider }], async (url, h, b) =>
      b
        ? { access_token: 'mock', token_type: 'Bearer' }
        : { id: account.subject },
    );
    assert.equal((await read(path)).state, 'setup');
  }
});
test('only the enrolled active account and inbox are checked', async () => {
  const calls = [];
  const read = reader(
    [{ ...account, provider: 'neuraltalk', account: 'demo', inbox: '4' }],
    async (url, h, body) => {
      calls.push(new URL(url).pathname);
      assert.equal(body, undefined);
      if (calls.length === 1)
        return { accounts: [{ uuid: 'demo', status: 'active' }] };
      return { payload: [{ id: 4 }] };
    },
  );
  assert.equal((await read(path)).state, 'ok');
  assert.deepEqual(calls, ['/api/v1/profile', '/api/v1/accounts/demo/inboxes']);
});
test('separate authenticated key and read manifest', () => {
  const k = randomBytes(32),
    iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  cipher.setAAD(Buffer.from('pilot/read/v1'));
  const blob = Buffer.concat([
    iv,
    cipher.update(JSON.stringify([account])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  assert.deepEqual(unseal(k, blob), [account]);
  assert.throws(() => unseal(randomBytes(32), blob));
});
test('socket accepts exactly enrolled GET reads', async () => {
  const dir = mkdtempSync('/tmp/pilot-read-'),
    socketPath = dir + '/service';
  const server = serve(reader([{ ...account, provider: 'expired' }]));
  await new Promise((resolve) => server.listen(socketPath, resolve));
  function send(method, url) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { socketPath, method, path: url, agent: false },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      req.end();
    });
  }
  try {
    assert.equal(await send('GET', '/ready'), 204);
    assert.equal(await send('GET', path), 200);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'])
      assert.equal(await send(m, path), 405);
    assert.equal(await send('GET', path + '/publish'), 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmdirSync(dir);
  }
});

test('a rate limit without JSON waits 15 minutes before another network call', async (t) => {
  let now = 0;
  const stub = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 429 }),
  );
  const check = reader([account], undefined, () => now);
  assert.equal((await check(path)).state, 'wait');
  now = 899999;
  assert.equal((await check(path)).state, 'wait');
  assert.equal(stub.mock.callCount(), 1);
  now = 900001;
  await check(path);
  assert.equal(stub.mock.callCount(), 2);
});

test('Google identity without Business Profile permissions cannot be reported as connected', async (t) => {
  const endpoints = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    endpoints.push([new URL(url).hostname, opts.method]);
    if (endpoints.length === 1)
      return Response.json({ access_token: 'sample', token_type: 'Bearer' });
    if (endpoints.length === 2) return Response.json({ id: account.subject });
    return new Response('', { status: 403 });
  });
  const read = reader([
    {
      ...account,
      provider: 'googleSetup',
      clientId: 'app',
      clientSecret: 'sample',
      refresh: 'sample',
    },
  ]);
  assert.equal((await read(path)).state, 'forbidden');
  assert.deepEqual(endpoints, [
    ['oauth2.googleapis.com', 'POST'],
    ['www.googleapis.com', 'GET'],
    ['mybusinessaccountmanagement.googleapis.com', 'GET'],
  ]);
});

test('TikTok only reads the enrolled profile and its counters', async (t) => {
  const tt = {
    ...account,
    provider: 'tiktok',
    subject: 'fixture-id',
    username: 'example',
    expiresAt: Date.now() + 60000,
  };
  const user = {
    open_id: tt.subject,
    username: 'Example',
    follower_count: 0,
    video_count: 8,
    bio_description: 'private',
  };
  const stub = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(
      url,
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,username,video_count,follower_count',
    );
    assert.equal(opts.headers.Authorization, 'Bearer fixture');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    return Response.json({ data: { user }, error: { code: 'ok' } });
  });
  const out = await reader([tt])(path);
  assert.equal(stub.mock.callCount(), 1);
  assert.deepEqual(out, {
    state: 'ok',
    publications: 8,
    audience: 0,
    checkedAt: out.checkedAt,
  });
  for (const expiresAt of [0, undefined, 'tomorrow']) {
    const expired = reader([{ ...tt, expiresAt }]);
    assert.equal((await expired(path)).state, 'reconnect');
  }
  assert.equal(stub.mock.callCount(), 1);
});

test('a wrong TikTok user, partial scopes or failure must never look connected', async () => {
  const tt = { ...account, provider: 'tiktok', expiresAt: Date.now() + 60000 };
  const user = {
    open_id: tt.subject,
    username: tt.username,
    video_count: 1,
    follower_count: 2,
  };
  for (const [change, code, expected] of [
    [{ open_id: 'other' }, 'ok', 'mismatch'],
    [{ username: 'other' }, 'ok', 'mismatch'],
    [{ video_count: undefined }, 'ok', 'forbidden'],
    [{ follower_count: -1 }, 'ok', 'forbidden'],
    [{}, 'access_token_invalid', 'reconnect'],
    [{}, 'scope_not_authorized', 'forbidden'],
    [{}, 'unexpected', 'unavailable'],
  ]) {
    const r = reader([tt], async () => ({
      data: { user: { ...user, ...change } },
      error: { code, message: 'private' },
    }));
    const out = await r(path);
    assert.deepEqual(out, { state: expected, checkedAt: out.checkedAt });
  }
});

test('Google must verify both the signed-in user and the pinned business location', async () => {
  const g = {
    ...account,
    provider: 'googleSetup',
    location: '1234500',
    refresh: 'sample',
    clientId: 'app',
    clientSecret: 'sample',
  };
  for (const [id, name, expected] of [
    [account.subject, 'locations/1234500', 'ok'],
    [account.subject, 'locations/9999999', 'mismatch'],
    ['wrong', 'locations/1234500', 'mismatch'],
  ]) {
    const calls = [];
    const read = reader([g], async (url, h, b) => {
      calls.push(url);
      if (b) return { access_token: 'issued', token_type: 'Bearer' };
      assert.equal(h.Authorization, 'Bearer issued');
      if (calls.length === 2) return { id };
      return { name, title: 'private' };
    });
    const out = await read(path);
    assert.deepEqual(out, { state: expected, checkedAt: out.checkedAt });
    assert.equal(calls.length, id === account.subject ? 3 : 2);
    if (calls.length === 3)
      assert.equal(
        calls[2],
        'https://mybusinessbusinessinformation.googleapis.com/v1/locations/1234500?readMask=name',
      );
  }
  let calls = 0;
  const reading = reader([{ ...g, location: '../other' }], async () => {
    calls++;
  });
  assert.equal((await reading(path)).state, 'unavailable');
  assert.equal(calls, 0);
});

test('TikTok cache cannot extend the authorization window', async () => {
  let now = 100,
    calls = 0;
  const tt = { ...account, provider: 'tiktok', expiresAt: 250 };
  const read = reader(
    [tt],
    async () => {
      calls++;
      return {
        data: {
          user: {
            open_id: tt.subject,
            username: tt.username,
            video_count: 0,
            follower_count: 0,
          },
        },
        error: { code: 'ok' },
      };
    },
    () => now,
  );
  assert.equal((await read(path)).state, 'ok');
  now = 250;
  assert.equal((await read(path)).state, 'reconnect');
  assert.equal(calls, 1);
});

test('TikTok checks expiry again if authorization runs out during the request', async () => {
  let now = 100;
  const tt = { ...account, provider: 'tiktok', expiresAt: 150 };
  const read = reader(
    [tt],
    async () => {
      now = 151;
      return {
        data: {
          user: {
            open_id: tt.subject,
            username: tt.username,
            video_count: 5,
            follower_count: 2,
          },
        },
        error: { code: 'ok' },
      };
    },
    () => now,
  );
  const out = await read(path);
  assert.deepEqual(out, { state: 'reconnect', checkedAt: out.checkedAt });
});

test('TikTok 401 distinguishes missing scopes from expired credentials without leaking details', async (t) => {
  const tt = { ...account, provider: 'tiktok', expiresAt: Date.now() + 60000 };
  let code;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(
      { error: { code, message: 'private', log_id: 'private' } },
      { status: 401 },
    ),
  );
  for (const [errorCode, state] of [
    ['scope_not_authorized', 'forbidden'],
    ['access_token_invalid', 'reconnect'],
    ['unrecognized', 'reconnect'],
  ]) {
    code = errorCode;
    const out = await reader([tt])(path);
    assert.deepEqual(out, { state, checkedAt: out.checkedAt });
  }
});

test('optional Google public certificates only use the fixed private GET route', async () => {
  const dir = mkdtempSync('/tmp/pilot-keys-');
  const socketPath = dir + '/service';
  let calls = 0;
  const server = serve(reader([]), async () => {
    calls++;
    return { example: 'public certificate' };
  });
  await new Promise((resolve) => server.listen(socketPath, resolve));
  function send(method, url) {
    return new Promise((resolve, reject) => {
      const req = http.request({ socketPath, method, path: url, agent: false },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (data) => { text += data; });
          res.on('end', () => resolve([res.statusCode, text]));
        });
      req.on('error', reject);
      req.end();
    });
  }
  try {
    const path = '/public/google-certs';
    assert.deepEqual(await send('GET', path), [200, '{"example":"public certificate"}']);
    assert.deepEqual(await send('GET', path + '?other'), [404, '']);
    assert.deepEqual(await send('POST', path), [405, '']);
    assert.equal(calls, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmdirSync(dir);
  }
});

test('zero Business Profile quota requires approval, not a token change or retry', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('oauth2.googleapis.com'))
      return Response.json({ access_token: 'sample', token_type: 'Bearer' });
    if (url.includes('userinfo')) return Response.json({ id: account.subject });
    return Response.json({ error: { details: [{ reason: 'RATE_LIMIT_EXCEEDED',
      metadata: { quota_limit_value: '0' } }] } }, { status: 429 });
  });
  const read = reader([{ ...account, provider: 'googleSetup', location: '123456',
    clientId: 'sample', clientSecret: 'fixture', refresh: 'refresh' }]);
  assert.equal((await read(path)).state, 'approval');
  assert.equal((await read(path)).state, 'approval');
  assert.equal(mock.mock.callCount(), 3);
});
