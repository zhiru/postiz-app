'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createHash } = require('node:crypto');
const { origin, endpoint, callback } = require('./sso.cjs');

test('browser round trip keeps the pilot link and refuses a forged or repeated form', async (t) => {
  for (const [name,value] of Object.entries({
    PILOT_MALI_SSO:'true', PILOT_DB:'postqueen_qa', PILOT_ORIGIN:origin,
    PILOT_REVIEWERS:'alice,bob', PILOT_PROFILE:'00000000-0000-0000-0000-000000000001',
    PILOT_EMAIL_MAP:'', PILOT_GOOGLE_CLIENT_ID:'',
  })) process.env[name] = value;
  let server, calls = 0, challenge;
  const listen = http.Server.prototype.listen;
  const originalFetch = global.fetch;
  t.mock.method(http.Server.prototype, 'listen', function() {
    server = this;
    return listen.call(this, 0, '127.0.0.1');
  });
  t.mock.method(global, 'fetch', async (destination, options) => {
    assert.equal(destination, 'http://backend:3000/auth/pilot/sso');
    const body = JSON.parse(options.body);
    assert.equal(body.nonce, challenge.get('nonce'));
    assert.equal(createHash('sha256').update(body.verifier).digest('base64url'),challenge.get('code_challenge'));
    assert.equal(body.code,'x'.repeat(43));
    calls++;
    return new Response(null,{status:204,headers:{'set-cookie':'auth=example; HttpOnly; Secure'}});
  });
  require('./gateway.cjs');
  await once(server, 'listening');
  t.after(() => server.close());
  const request = (path, options = {}) => originalFetch('http://127.0.0.1:'+server.address().port+path, {
    redirect:'manual', ...options,
  });
  const dest = '?ir=piloto&marca=flor&post=card-2';
  const page = await request('/entrar'+dest);
  assert.ok((await page.text()).includes('/entrar/mali?ir=piloto&amp;marca=flor&amp;post=card-2'));
  const start = await request('/entrar/mali'+dest);
  assert.equal(start.status,303);
  const location = new URL(start.headers.get('location'));
  assert.equal(location.origin,endpoint);
  challenge=location.searchParams;
  const cookie = start.headers.get('set-cookie').split(';')[0];
  const body = new URLSearchParams({code:'x'.repeat(43),state:challenge.get('state'),iss:endpoint+'/'});
  const finish = (headers, path = callback) => request(path,{method:'POST',headers,body});
  assert.equal((await finish({origin,cookie})).status,403);
  assert.equal((await finish({origin:endpoint})).status,401);
  assert.equal((await finish({origin:endpoint,cookie},callback+'?ir=another')).status,403);
  assert.equal(calls,0);
  const ok = await finish({origin:endpoint,cookie});
  assert.equal(ok.status,303);
  assert.equal(ok.headers.get('location'),'/piloto?marca=flor&post=card-2');
  assert.match(ok.headers.get('set-cookie'),/^__Host-pq-studio=[0-9a-f]{64}; Path=\/; Secure; HttpOnly/);
  assert.equal((await finish({origin:endpoint,cookie})).status,401);
  const again = await request('/entrar/mali'+dest);
  const retryState = new URL(again.headers.get('location')).searchParams.get('state');
  const canceled = await request(callback,{
    method:'POST', headers:{origin:endpoint,cookie:again.headers.get('set-cookie').split(';')[0]},
    body:new URLSearchParams({state:retryState,error:'access_denied'}),
  });
  assert.equal(canceled.status,401);
  assert.equal(canceled.headers.get('referrer-policy'),'same-origin');
  assert.ok((await canceled.text()).includes('action="/entrar?ir=piloto&amp;marca=flor&amp;post=card-2"'));
  assert.equal(calls,1);
});
