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
    PILOT_EMAIL_MAP:'', PILOT_GOOGLE_CLIENT_ID:'12345-fixture.apps.googleusercontent.com',
  })) process.env[name] = value;
  let server, calls = 0, googleCalls = 0, challenge, googleNonce;
  const listen = http.Server.prototype.listen;
  const originalFetch = global.fetch;
  t.mock.method(http.Server.prototype, 'listen', function() {
    server = this;
    return listen.call(this, 0, '127.0.0.1');
  });
  const forwarded = [];
  t.mock.method(global, 'fetch', async (destination, options) => {
    if (['http://frontend:4200/marca/persona','http://frontend:4200/marca/revisao'].includes(destination))
      return new Response('<html></html>',{headers:{'content-type':'text/html'}});
    if (destination === 'http://backend:3000/integrations/list') {
      forwarded.push(options.headers.showprofile);
      return Response.json({integrations:[]});
    }
    if (destination === 'http://backend:3000/auth/pilot/google') {
      const input = JSON.parse(options.body);
      assert.deepEqual(input, {nonce:googleNonce, credential:'mock-google-login'});
      googleCalls++;
      return new Response(null,{status:204,headers:{'set-cookie':'auth=fixture; HttpOnly; Secure'}});
    }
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
  const entry = await page.text();
  assert.ok(entry.includes('/entrar/mali?ir=piloto&amp;marca=flor&amp;post=card-2'));
  for (const link of ['/privacidade', '/exclusao-de-dados', '/como-entrar', 'https://grupomali.com.br/termos-de-uso/'])
    assert.ok(entry.includes('href="'+link+'"'));
  await t.test('public help is read-only and never handled as a sign-in or a review link', async () => {
    for (const [path, term] of [
      ['/privacidade', 'Mali Login'],
      ['/exclusao-de-dados', 'mailto:contato@grupomali.com.br?subject='],
      ['/como-entrar', 'Vincular Instagram'],
    ]) {
      const response = await request(path);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('set-cookie'),null);
      assert.equal(response.headers.get('location'),null);
      assert.equal(response.headers.get('referrer-policy'),'no-referrer');
      assert.match(response.headers.get('content-type'),/^text\/html; charset=utf-8/);
      assert.match(response.headers.get('content-security-policy'),/default-src 'none'/);
      const text = await response.text();
      assert.match(text,/<html lang="pt-BR">/);
      assert.ok(text.includes(term));
      assert.doesNotMatch(text,/<(?:form|script)\b|@pilot\.invalid/i);
      const other = await request(path+'/?code=not-a-login&ir=piloto&marca=flor', {
        headers: {cookie:'__Host-pq-studio=fake'},
      });
      assert.equal(await other.text(),text);
      const head = await request(path,{method:'HEAD'});
      assert.equal(head.status,200);
      assert.equal(await head.text(),'');
      assert.equal((await request(path,{method:'POST',headers:{origin}})).status,405);
      assert.equal((await request(path,{method:'POST'})).status,403);
    }
    assert.equal((await request('/privacidade/outro')).status,303);
    assert.equal((await request('/privacidade%2F')).status,400);
    assert.equal((await request('/api/privacidade')).status,401);
    assert.equal((await request('/piloto')).status,303);
    assert.equal(calls,0);
  });
  await t.test('only the Facebook validator may crawl the two public notices', async () => {
    const expected = [
      'User-agent: facebookexternalhit',
      'Allow: /privacidade$',
      'Allow: /privacidade/$',
      'Allow: /exclusao-de-dados$',
      'Allow: /exclusao-de-dados/$',
      'Disallow: /',
      '',
      'User-agent: *',
      'Disallow: /',
      '',
    ].join('\n');
    for (const agent of ['facebookexternalhit/1.1', 'OtherBot']) {
      const response = await request('/robots.txt', { headers: { 'user-agent': agent } });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /^text\/plain/);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.equal(await response.text(), expected);
    }
    const head = await request('/robots.txt', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const headers = { 'user-agent': 'facebookexternalhit/1.1', range: 'bytes=0-524288' };
    for (const path of ['/privacidade', '/exclusao-de-dados']) {
      const notice = await request(path, { headers });
      assert.equal(notice.status, 200);
      assert.equal(await notice.text(), await (await request(path)).text());
    }
    assert.equal((await request('/piloto', { headers })).status, 303);
    assert.equal((await request('/api/privacidade', { headers })).status, 401);
    assert.equal(calls, 0);
  });
  await t.test('direct Google is separate from Workspace and keeps the intended brand', async () => {
    assert.ok(entry.includes('/entrar/google?ir=piloto&amp;marca=flor&amp;post=card-2'));
    assert.ok(entry.indexOf('/entrar/google') < entry.indexOf('/entrar/mali'));
    assert.match(entry,/Gmail já cadastrado/);
    assert.match(entry,/Google da empresa/);
    const path='/entrar/google'+dest;
    const google=await request(path);
    assert.equal(google.status,200);
    assert.equal(google.headers.get('cross-origin-opener-policy'),'same-origin-allow-popups');
    const html=await google.text();
    assert.match(html,/id="google-result" method="post"/);
    assert.match(html,/mesmo Gmail/);
    assert.ok(html.includes('href="/entrar?ir=piloto&amp;marca=flor&amp;post=card-2"'));
    assert.ok(!html.includes('{{'));
    const js=html.match(/<script nonce="([^"]+)">([\s\S]+?)<\/script>/);
    assert.ok(google.headers.get('content-security-policy').includes("'nonce-"+js[1]+"'"));
    assert.doesNotThrow(()=>new (require('node:vm').Script)(js[2]));
    googleNonce=html.match(/name="nonce" value="([0-9a-f]{64})"/)[1];
    const cookie=google.headers.get('set-cookie').split(';')[0];
    const post=(headers)=>request(path,{method:'POST',headers,body:new URLSearchParams({
      nonce:googleNonce,credential:'mock-google-login',
    })});
    assert.equal((await post({origin:'https://another.test',cookie})).status,403);
    assert.equal((await post({origin})).status,401);
    assert.equal(googleCalls,0);
    const accepted=await post({origin,cookie});
    assert.equal(accepted.status,303);
    assert.equal(accepted.headers.get('location'),'/piloto?marca=flor&post=card-2');
    assert.equal((await post({origin,cookie})).status,401);
    assert.equal(googleCalls,1);
    assert.equal(calls,0);
  });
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
  await t.test('Google consent and Drive only in the authenticated document import page', async () => {
    const key = 'content-security-policy';
    const headers = {cookie:ok.headers.get('set-cookie').split(';')[0]};
    for (const page of [await request('/marca/persona'), await request('/marca/revisao', {headers})])
      assert.doesNotMatch(page.headers.get(key) || '', /www\.googleapis\.com|accounts\.google\.com/);
    const doc = await request('/marca/persona', {headers});
    assert.equal(doc.status,200);
    const policy = doc.headers.get(key);
    assert.ok(policy.includes("script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client;"));
    assert.ok(policy.includes("connect-src 'self' https://accounts.google.com/gsi/ https://www.googleapis.com/drive/v3/;"));
    assert.ok(policy.includes("frame-ancestors 'none';"));
    assert.equal(doc.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  });
  await t.test('a stale workspace never falls back to the default brand', async () => {
    const session = ok.headers.get('set-cookie').split(';')[0];
    for (const path of ['integrations/list','posts/list','posts','media','analytics/posts',
                        'sets','signatures','webhooks','autopost','notifications','notifications/list']) {
      assert.equal((await request('/api/'+path, {headers:{cookie:session}})).status,403);
    }
    for (const brand of ['alpha','beta']) {
      const reply = await request('/api/integrations/list',{headers:{cookie:session,showprofile:brand}});
      assert.equal(reply.status,200);
      assert.deepEqual(await reply.json(),{integrations:[]});
    }
    assert.deepEqual(forwarded,['alpha','beta']);
  });
  const stillPublic = await request('/exclusao-de-dados', {
    headers: {cookie:ok.headers.get('set-cookie').split(';')[0]},
  });
  assert.equal(stillPublic.status,200);
  assert.equal(stillPublic.headers.get('set-cookie'),null);
  assert.equal(await stillPublic.text(),await (await request('/exclusao-de-dados')).text());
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
