'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { challenges, exchange, origin, endpoint, callback } = require('./sso.cjs');
const { serve } = require('./reader.cjs');

const issuer = endpoint + '/';
const audience = 'mali-posts';
const code = 'a'.repeat(48);
const nonce = 'n'.repeat(43);
const verifier = 'v'.repeat(43);
const sub = 'example-user';
const email = 'member@example.test';
const proof = { code, nonce, verifier };
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = 'fixture-key';
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' };

test('the browser owns a short-lived one-use PKCE challenge, independent of the return destination', () => {
  let clock = 10;
  const start = challenges(() => clock);
  const target = '/piloto?marca=example-studio';
  const first = start.begin(null, target, '?ir=piloto&marca=example-studio');
  const url = new URL(first.location);
  assert.equal(url.origin, endpoint);
  assert.equal(url.pathname, '/connect/authorize');
  const p = url.searchParams;
  assert.equal(p.get('redirect_uri'), origin + callback);
  assert.equal(p.get('response_mode'), 'form_post');
  assert.equal(p.get('scope'), 'openid email');
  assert.equal(p.get('code_challenge_method'), 'S256');
  const params = new URLSearchParams({ state: p.get('state'), code, iss: issuer, ir: 'https://example.test/' });
  assert.equal(start.consume('different', params), null);
  const login = start.consume(first.browser, params);
  assert.equal(login.target, target);
  assert.equal(login.proof.nonce, p.get('nonce'));
  assert.equal(createHash('sha256').update(login.proof.verifier).digest('base64url'), p.get('code_challenge'));
  assert.equal(start.consume(first.browser, params), null);
  for (const param of ['code=x','iss=https://example.test','error=access_denied','state=b','iss='+issuer,'expired']) {
    const next = start.begin(first.browser, target, '');
    const state = new URL(next.location).searchParams.get('state');
    const form = new URLSearchParams('code=' + code + '&state=' + state + '&' + param);
    if (param === 'expired') clock += 300000;
    if (param === 'iss='+issuer) form.append('iss', issuer);
    assert.equal(start.consume(first.browser, form), null);
  }
});

function simulate({claims, info, header, publicKeys, token, fail, noToken} = {}) {
  const seen = [];
  const id = token || jwt.sign({ sub, nonce, iss: issuer, aud: audience,
    exp: Math.floor(Date.now() / 1000) + 120, ...claims }, keys.privateKey,
    { algorithm: 'RS256', keyid: kid, ...header });
  const call = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(new URL(url).origin, endpoint);
    seen.push(url);
    if (url === issuer + 'connect/token') {
      assert.equal(options.method, 'POST');
      assert.deepEqual(Object.fromEntries(options.body), {
        code, client_id: audience, code_verifier: verifier,
        redirect_uri: origin + callback, grant_type: 'authorization_code',
      });
      if (fail) return Response.json({ error: 'invalid_grant' }, {status: 400});
      return Response.json({ id_token: id, access_token: noToken ? '' : 'temporary', token_type: 'Bearer' });
    }
    if (url === issuer + '.well-known/openid-configuration/jwks')
      return Response.json({keys: publicKeys || [jwk]});
    assert.equal(url, issuer + 'connect/userinfo');
    assert.equal(options.headers.Authorization, 'Bearer temporary');
    return Response.json({ sub, email, email_verified: true, name: 'do not pass along', ...info });
  };
  return { call, seen };
}
test('verify the ID signature before using a matching verified UserInfo response, return no tokens', async () => {
  const { call, seen } = simulate();
  assert.deepEqual(await exchange(proof, call), { sub, email });
  assert.equal(seen.length, 3);
});
test('wrong user, authority, client, key, proof, verification or time cannot open a session', async () => {
  const now = Math.floor(Date.now()/1000);
  for (const change of [
    {claims:{iss:'https://example.test/'}}, {claims:{aud:'another'}}, {claims:{azp:'another'}},
    {claims:{nonce:'other'}}, {claims:{exp:now-1}}, {claims:{iat:now+120}},
    {claims:{iat:now-350}}, {claims:{sub:''}}, {claims:{email:'someone@example.test'}},
    {info:{sub:'different'}}, {info:{email_verified:'true'}}, {info:{email_verified:false}},
    {info:{email:''}}, {publicKeys:[]}, {publicKeys:[jwk,jwk]}, {header:{keyid:'unknown'}},
    {fail:true}, {noToken:true}, {token:'unreadable'},
  ]) {
    const {call} = simulate(change);
    const result = await exchange(proof, call).catch((e) => {
      if (!(e instanceof jwt.JsonWebTokenError)) throw e;
      return null;
    });
    assert.equal(result, null);
  }
  const {call,seen} = simulate();
  for (const malformed of [{}, {...proof, code:'x'}, {...proof, verifier:'?'}, {...proof, nonce:3}])
    assert.equal(await exchange(malformed, call), null);
  assert.equal(seen.length, 0);
});
test('the identity exchange is optional and confined to its exact route', async () => {
  for (const enabled of [false, true]) {
    let calls = 0;
    const server = serve(() => null, undefined, enabled ? async () => {
      calls++;
      return { sub, email, access_token: 'never' };
    } : undefined);
    await new Promise((ok) => server.listen(0,'127.0.0.1',ok));
    try {
      const post = (path) => fetch('http://127.0.0.1:'+server.address().port+path, {
        method:'POST',body: JSON.stringify(proof),headers:{'content-type':'application/json'},
      });
      for (const other of ['/identity/exchange?to=other','/v1/a/b/c','/public/google-certs','/ready'])
        assert.equal((await post(other)).status,405);
      const result = await post('/identity/exchange');
      assert.equal(result.status, enabled ? 200 : 405);
      if (enabled) assert.deepEqual(await result.json(), {sub,email});
      assert.equal(calls, enabled ? 1 : 0);
    } finally { server.close(); }
  }
});
