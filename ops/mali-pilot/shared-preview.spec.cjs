'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { indexOfShares, preview, shareTarget } = require('./shared-preview.cjs');
const { machinePath, forwardMachine } = require('./studio-mcp.cjs');

const row = {
  from: 'old',
  to: 'new',
  org: 'team',
  brand: 'blue',
  channel: 'ig',
};
const index = indexOfShares([row]);
const session = { jwt: 'fixture' };
const item = {
  id: 'new',
  org: 'team',
  brand: 'blue',
  channel: 'ig',
  state: 'DRAFT',
  title: '<img onerror=alert(1)>',
  caption: 'A & B',
  channelName: 'Azul',
  media: [{ path: '/uploads/2026/02/03/asset.jpg', alt: '" onclick="test' }],
};
test('old links bind to one profile and never replay a review token', () => {
  const target = (s) => shareTarget(new URL(s, 'https://example.invalid'));
  assert.equal(target('/p/old?share=true'), 'old');
  assert.equal(target('/entrar?ir=previa&post=old'), 'old');
  for (const url of [
    '/p/old?share=true&token=abc',
    '/p/old?share=true&share=false',
    '/revisao/old?share=true',
    '/p/old?share=true&marca=red',
    '/p/a%2Fb?share=true',
  ])
    assert.equal(target(url), undefined);
  assert.throws(() =>
    indexOfShares([row, { ...row, from: 'new', to: 'other' }]),
  );
  assert.throws(() => indexOfShares([{ ...row, to: '../other' }]));
});
test('only an authenticated reader gets a scoped and escaped preview', async () => {
  const call = async (url, init) => {
    assert.equal(url, 'http://backend:3000/studio/shared/new');
    assert.equal(init.headers.showprofile, 'blue');
    assert.equal(init.headers.cookie, 'auth=fixture; showprofile=blue');
    assert.equal(init.redirect, 'error');
    return Response.json(item);
  };
  assert.equal(
    await preview('old', index, null, 'red', assert.fail),
    undefined,
  );
  for (const key of ['old', 'new']) {
    const page = await preview(key, index, session, 'red', call);
    assert.ok(page.includes('A &amp; B'));
    assert.doesNotMatch(page, /<form|<script|<img onerror|onclick="test/);
  }
  for (const field of ['id', 'channel', 'brand', 'org'])
    assert.equal(
      await preview('old', index, session, 'red', async () =>
        Response.json({ ...item, [field]: 'other' }),
      ),
      undefined,
    );
  for (const status of [401, 403, 404])
    assert.equal(
      await preview(
        'old',
        index,
        session,
        'red',
        async () => new Response(null, { status }),
      ),
      undefined,
    );
  await assert.rejects(
    preview('old', index, session, 'red', async () =>
      Response.json({
        ...item,
        media: [{ path: 'https://example.invalid/x' }],
      }),
    ),
  );
});
test('old address survives login, stale brand and logout on the real gateway', async (t) => {
  const fs = require('node:fs'),
    http = require('node:http');
  const { once } = require('node:events');
  const { JSDOM } = require('jsdom');
  const module = require('./channel-connect.cjs');
  const { origin, connections } = module;
  const binding = {
    org: 'team',
    profile: 'blue',
    operator: 'admin',
    channel: 'ig',
    provider: 'instagram',
    revision: null,
  };
  const consent = [];
  t.mock.method(module, 'connections', () =>
    connections(async (action, input) => {
      assert.deepEqual(input.binding, binding);
      consent.push(action);
      if (action === 'begin')
        return {
          url:
            module.endpoints.instagram +
            '?' +
            new URLSearchParams({
              state: input.state,
              redirect_uri: module.redirectUri('instagram'),
            }),
          label: 'Example',
        };
      assert.equal(input.code, 'provider-code');
      return { staged: true };
    }),
  );
  Object.assign(process.env, {
    MALI_PRODUCTION: 'true',
    MALI_SHARED_LINKS: 'true',
    PILOT_DB: 'postqueen_qa',
    MALI_CHANNEL_RECONNECT: 'true',
    PILOT_PROFILE: '00000000-0000-0000-0000-000000000001',
    PILOT_ORIGIN: origin,
    PILOT_REVIEWERS: 'alice,bob',
    PILOT_EMAIL_MAP: '',
    PILOT_MALI_SSO: 'false',
  });
  const read = fs.readFileSync,
    listen = http.Server.prototype.listen;
  const call = global.fetch;
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    file === '/run/mali-links/index.json'
      ? JSON.stringify([row])
      : read(file, ...args),
  );
  let server,
    previews = 0;
  t.mock.method(http.Server.prototype, 'listen', function () {
    server = this;
    return listen.call(this, 0, '127.0.0.1');
  });
  t.mock.method(global, 'fetch', async (url, init) => {
    if (url === 'http://backend:3000/auth/login') {
      assert.equal(init.method, 'POST');
      return new Response(null, {
        status: 204,
        headers: { 'set-cookie': 'auth=fixture; HttpOnly; Secure' },
      });
    }
    if (url === 'http://backend:3000/studio/connection/ig') {
      assert.equal(init.headers.cookie, 'auth=fixture; showprofile=blue');
      return Response.json(binding);
    }
    assert.equal(url, 'http://backend:3000/studio/shared/new');
    assert.equal(init.headers.cookie, 'auth=fixture; showprofile=blue');
    assert.equal(init.headers.showprofile, 'blue');
    previews++;
    return Response.json(item);
  });
  require('./gateway.cjs');
  await once(server, 'listening');
  t.after(() => server.close());
  const request = (path, options = {}) =>
    call('http://127.0.0.1:' + server.address().port + path, {
      redirect: 'manual',
      ...options,
    });
  const url = '/p/old?share=true';
  const signIn = (await request(url)).headers.get('location');
  assert.equal(signIn, '/entrar?ir=previa&post=old');
  assert.match(await (await request(signIn)).text(), /ir=previa&amp;post=old/);
  assert.equal((await request(url + '&token=x')).status, 404);
  assert.equal(previews, 0);
  const accepted = await request(signIn, {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ user: 'alice', pass: 'example' }),
  });
  assert.equal(accepted.headers.get('location'), url);
  const headers = {
    cookie:
      accepted.headers.get('set-cookie').split(';')[0] + '; showprofile=red',
  };
  const response = await request(url, { headers });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const html = await response.text();
  assert.match(html, /A &amp; B/);
  const previewDoc = new JSDOM(html).window.document;
  assert.equal(
    previewDoc.querySelector('main p:last-child').textContent,
    'A & B',
  );
  assert.equal(previewDoc.querySelectorAll('img').length, 1);
  assert(!previewDoc.querySelector('script,form,[onclick],[onerror]'));
  const confirm = '/reconectar/blue/ig';
  const start = await request(confirm, {
    method: 'POST',
    headers: { ...headers, origin },
    body: new URLSearchParams(),
  });
  assert.equal(start.status, 303);
  const interstitial = await request(start.headers.get('location'), {
    headers,
  });
  assert.equal(interstitial.status, 200);
  const doc = new JSDOM(await interstitial.text()).window.document;
  assert.equal(doc.documentElement.lang, 'pt-BR');
  assert(
    doc.querySelector('meta[name=viewport]').content.includes('device-width'),
  );
  const link = doc.querySelector('a');
  assert.equal(link.tabIndex, 0);
  assert.equal(link.rel, 'noreferrer');
  const state = new URL(link.href).searchParams.get('state');
  assert.match(state, /^mali_[a-f0-9]{64}$/);
  const done =
    '/integrations/social/instagram?code=provider-code&state=' + state;
  assert.equal((await request(done, { headers })).status, 200);
  assert.equal((await request(done, { headers })).status, 410);
  assert.equal(
    (await request('/integrations/connect/previous', { headers })).status,
    410,
  );
  assert.deepEqual(consent, ['begin', 'finish']);
  assert.equal((await request('/auth/logout', { headers })).status, 303);
  assert.equal((await request(url, { headers })).status, 303);
  assert.equal(previews, 1);
});
test('the direct endpoint cannot unlock the generic MCP or forward cookies', async () => {
  assert.equal(machinePath('/api/mcp', false), undefined);
  for (const endpoint of [
    '/api/mcp/key',
    '/mcp',
    '/api/mcp?x',
    '/api/oauth/userinfo',
    '/api/sse/abc',
  ])
    assert.equal(machinePath(endpoint, true), undefined);
  const path = machinePath('/api/mcp', true);
  assert.equal(path, 'api/mcp');
  assert.equal(
    machinePath('/.well-known/oauth-protected-resource/api/mcp', true),
    '.well-known/oauth-protected-resource/api/mcp',
  );
  for (const name of [
    'oauth-authorization-server',
    'oauth-protected-resource',
    'openid-configuration',
  ])
    assert.equal(machinePath('/.well-known/' + name, true), undefined);
  const invoke = async (authorization, call, req = {}) =>
    forwardMachine(
      {
        url: '/api/mcp',
        method: 'POST',
        headers: {
          authorization,
          cookie: 'auth=no',
          showprofile: 'red',
          'content-type': 'application/json',
        },
        ...req,
      },
      {},
      path,
      { collect: async () => Buffer.from('{}'), send: (_, status) => status },
      call,
    );
  assert.equal(await invoke('a'.repeat(64), assert.fail), 401);
  assert.equal(await invoke('bad', assert.fail, { url: '/api/mcp?x' }), 403);
  const token = 'pos_' + 'X'.repeat(40);
  assert.equal(
    await invoke(token, async (url, init) => {
      assert.equal(url, 'http://backend:3000/api/mcp');
      assert.equal(init.headers.authorization, 'Bearer ' + token);
      assert.equal(init.headers.cookie, undefined);
      assert.equal(init.headers.showprofile, undefined);
      return new Response(null, { status: 503 });
    }),
    503,
  );
});
