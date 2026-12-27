'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { connections, origin, redirectUri } = require('./channel-connect.cjs');
const { handler, scopes } = require('./connection-exchange.cjs');
const { seal } = require('./provision-stories.cjs');
const { unseal } = require('./reader.cjs');

function fixture(provider = 'instagram') {
  const binding = {
    org: 'org',
    profile: 'blue',
    channel: 'one',
    operator: 'admin',
    revision: null,
    provider,
  };
  const account = {
    ...binding,
    operators: ['admin'],
    label: 'Brand <example>',
    subject: '12345678',
    pageId: '23456789',
    username: 'example',
    location: '34567890',
    allowMeteredRead: true,
  };
  const config = { clientId: '12345678', clientSecret: 'not-for-browser' };
  const policy = { clients: { [provider]: config }, accounts: [account] };
  const calls = [],
    received = [];
  let subject = account.subject,
    now = Date.now(),
    current = binding;
  const invoke = async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.redirect, 'error');
    assert(!url.includes('not-for-browser') && !url.includes('provider-token'));
    if (init.method === 'POST') {
      assert(
        [
          'https://graph.facebook.com/v25.0/oauth/access_token',
          'https://oauth2.googleapis.com/token',
          'https://api.x.com/2/oauth2/token',
        ].includes(url),
      );
      if (init.body.get('grant_type') === 'fb_exchange_token') {
        assert.equal(provider, 'instagram');
        assert.equal(init.body.get('fb_exchange_token'), 'provider-token');
        return Response.json({
          access_token: 'provider-token',
          token_type: 'bearer',
          expires_in: 5184000,
        });
      }
      assert.equal(init.body.get('redirect_uri'), redirectUri(provider));
      assert.equal(init.body.get('grant_type'), 'authorization_code');
      assert.equal(init.body.get('code'), 'provider-code');
      return Response.json({
        access_token: 'provider-token',
        refresh_token: 'provider-refresh',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: scopes[provider].join(' '),
      });
    }
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.authorization, 'Bearer provider-token');
    const path = new URL(url).pathname;
    if (path === '/v25.0/me/permissions')
      return Response.json({
        data: scopes.instagram.map((permission) => ({
          permission,
          status: 'granted',
        })),
      });
    if (path === '/v25.0/' + account.pageId)
      return Response.json({
        id: account.pageId,
        access_token: 'page-token',
        instagram_business_account: { id: subject, username: 'example' },
      });
    if (path === '/youtube/v3/channels')
      return Response.json({ items: [{ id: subject }] });
    if (path === '/2/users/me') return Response.json({ data: { id: subject } });
    if (path === '/oauth2/v2/userinfo') return Response.json({ id: subject });
    if (path === '/v1/locations/' + account.location)
      return Response.json({ name: 'locations/' + account.location });
    assert.fail('unknown provider URL');
  };
  const session = { jwt: 'example' };
  const run = handler(
    policy,
    (a) => received.push(a),
    invoke,
    () => now,
  );
  const serve = connections(
    run,
    async (browser, profile, channel) => {
      assert.equal(browser, session);
      return profile === binding.profile && channel === binding.channel
        ? current
        : undefined;
    },
    () => now,
  );
  const start = '/reconectar/blue/one';
  const hit = (url, method = 'GET', auth = session, source = origin) =>
    serve(
      {
        url,
        method,
        headers: { origin: source },
      },
      { setHeader() {} },
      new URL(url, origin),
      auth,
      {
        send: (_, status, html) => ({ status, html }),
        redirect: (_, location) => ({ status: 303, location }),
      },
    );
  const initiate = async () => {
    const { location } = await hit(start, 'POST');
    assert.match(location, /^\/integrations\/connect\/mali_[0-9a-f]{64}$/);
    assert.equal((await hit(location, 'GET', {})).status, 410);
    const result = await hit(location);
    assert.equal(result.status, 200);
    assert.doesNotMatch(
      result.html,
      /not-for-browser|<example>|provider-token/,
    );
    assert.equal((await hit(location)).status, 410);
    const href = new URL(
      result.html.match(/href="(https:[^"]+)"/)[1].replaceAll('&amp;', '&'),
    );
    const state = href.searchParams.get('state');
    assert.equal(href.searchParams.get('redirect_uri'), redirectUri(provider));
    assert.equal(
      href.searchParams.has('code_challenge'),
      provider !== 'instagram',
    );
    return {
      url:
        '/integrations/social/' +
        provider +
        '?state=' +
        state +
        '&code=provider-code',
      href,
    };
  };
  return {
    hit,
    start,
    received,
    policy,
    run,
    initiate,
    session,
    binding,
    calls,
    expire: () => (now += 301000),
    change: () => (current = { ...binding, operator: 'another' }),
    mismatch: () => (subject = '987654'),
    account,
  };
}

for (const provider of ['instagram', 'youtube', 'gmb', 'x']) {
  test(
    'stage only a verified ' +
      provider +
      ' account with an unchanged manager session',
    async () => {
      const f = fixture(provider);
      assert.equal((await f.hit(f.start, 'GET')).status, 410);
      assert.equal(
        (await f.hit(f.start, 'POST', f.session, 'https://other.invalid'))
          .status,
        410,
      );
      assert.equal((await f.hit(f.start, 'POST', null)).status, 410);
      assert.equal((await f.hit('/integrations/connect/legacy')).status, 410);
      const { url, href } = await f.initiate();
      assert.equal((await f.hit(url, 'GET', {})).status, 410);
      const response = await f.hit(url);
      assert.equal(response.status, 200);
      assert.doesNotMatch(
        response.html,
        /provider-token|not-for-browser|page-token|provider-code/,
      );
      assert.equal((await f.hit(url)).status, 410);
      assert.equal(
        f.calls.filter((x) => x.init.method === 'POST').length,
        provider === 'instagram' ? 2 : 1,
      );
      assert.equal(f.received.length, 1);
      assert.equal(f.received[0].subject, f.account.subject);
      const { rotate } = require('./prepare-connection.cjs');
      const row = {
        org: 'org',
        profile: 'blue',
        channel: 'one',
        subject: f.account.subject,
        provider: provider === 'gmb' ? 'googleSetup' : provider,
        token: 'original',
        ...(provider === 'instagram'
          ? { username: 'example' }
          : { clientId: '12345678' }),
        ...(provider === 'gmb' ? { location: f.account.location } : {}),
      };
      if (provider === 'gmb') {
        const moved = structuredClone(f.policy);
        moved.accounts[0].location = '87654321';
        assert.throws(() => rotate('reader', [row], f.received[0], moved));
      }
      const next = rotate('reader', [row], f.received[0], f.policy);
      assert.equal(row.token, 'original');
      assert.equal(next[0].subject, row.subject);
      assert.throws(() =>
        rotate(
          'reader',
          [{ ...row, subject: 'other' }],
          f.received[0],
          f.policy,
        ),
      );
      assert.throws(() =>
        rotate('reader', [row, row], f.received[0], f.policy),
      );
      assert.throws(() =>
        rotate(
          'reader',
          [row],
          f.received[0],
          f.policy,
          Date.now() + 7200000000,
        ),
      );
      if (provider === 'instagram') {
        const channels = [
          {
            ...row,
            app: f.received[0].app,
            pageId: f.account.pageId,
            reference: 'unchanged',
          },
        ];
        const copy = rotate('channels', channels, f.received[0], f.policy);
        assert.equal(copy[0].page, 'page-token');
        assert.equal(copy[0].reference, 'unchanged');
        assert.throws(() =>
          rotate(
            'channels',
            [{ ...channels[0], pageId: 'incorrect' }],
            f.received[0],
            f.policy,
          ),
        );
        assert.equal(
          rotate(
            'publisher',
            [{ ...row, operators: ['admin'] }],
            f.received[0],
            f.policy,
          )[0].token,
          'provider-token',
        );
      } else {
        assert.throws(() =>
          rotate('publisher', [row], f.received[0], f.policy),
        );
        assert.equal(next[0].refresh, 'provider-refresh');
      }
      if (provider !== 'instagram') {
        const verifier = f.calls[0].init.body.get('code_verifier');
        assert.equal(
          crypto.createHash('sha256').update(verifier).digest('base64url'),
          href.searchParams.get('code_challenge'),
        );
      }
      const [key, blob] = seal(f.received[0], undefined, 'studio/reconnect/v1');
      assert(!blob.includes(Buffer.from('provider-token')));
      assert.deepEqual(unseal(key, blob, 'studio/reconnect/v1'), f.received[0]);
      assert.throws(() => unseal(key, blob));
      const bad = fixture(provider);
      bad.mismatch();
      assert.equal((await bad.hit((await bad.initiate()).url)).status, 503);
      assert.equal(bad.received.length, 0);
    },
  );
}

test('deny wrong brand, expired links, changed permissions, callback mix-up and metered reads', async () => {
  for (const kind of [
    'expire',
    'change',
    'swap',
    'duplicate',
    'error',
    'issuer',
  ]) {
    const f = fixture();
    let { url } = await f.initiate();
    if (kind === 'expire') f.expire();
    if (kind === 'change') f.change();
    if (kind === 'swap') url = url.replace('/instagram?', '/youtube?');
    if (kind === 'duplicate') url += '&code=second';
    if (kind === 'error') url += '&error=cancelled';
    if (kind === 'issuer') url += '&iss=other';
    assert.equal((await f.hit(url)).status, 410);
    assert.equal(f.calls.length, 0);
    assert.equal(f.received.length, 0);
  }
  const f = fixture('x');
  f.account.allowMeteredRead = false;
  const state = 'mali_' + '1'.repeat(64);
  await assert.rejects(f.run('begin', { binding: f.binding, state }));
  for (const field of ['profile', 'channel', 'org', 'operator', 'provider'])
    await assert.rejects(
      f.run('begin', { binding: { ...f.binding, [field]: 'other' }, state }),
    );
  assert.equal(f.calls.length, 0);
});
