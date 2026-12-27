'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { web } = require('./studio-web.cjs');
const { social } = require('./studio-social.cjs');
const { bytes } = require('./studio-outlet.cjs');

async function fixture(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/ready')).status, 204);
  return async (action, data, credential) => {
    const r = await fetch(base + '/' + action, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: {
        'content-type': 'application/json',
        ...(credential ? { authorization: 'Bearer ' + credential } : {}),
      },
    });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    if (r.status !== 200) assert.equal(await r.text(), '');
    return r;
  };
}

const target = { organizationId: 'a', profileId: 'b', integrationId: 'c' };
const account = {
  org: 'a',
  profile: 'b',
  channel: 'c',
  subject: '123',
  token: 'only-the-channel',
  provider: 'instagram',
};
const graph = 'https://example.invalid/';
const file = 'https://files.example.invalid/asset.png';
const safe = async (url) => url === file;
const models = { images: ['test'], videos: ['veo3'] };

test('the dedicated reader pins account ownership, filters secrets and cannot write', async t => {
  let count=0;
  const call = async (url,init) => {
    count++;
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.authorization,'Bearer '+account.token);
    const path = new URL(url).pathname;
    if (path==='/400' || path==='/500') return Response.json({
      id:path.slice(1),owner:{id:path==='/400'? account.subject:'other'},
    });
    assert(['/123/media','/400/comments'].includes(path));
    return Response.json({data:[{id:'12345',token:'private',media_url:'private'}],
      paging:{next:'https://example.invalid/private',cursors:{after:'cursor'}}});
  };
  const send = await fixture(t, social([account],graph,call,true));
  const ordinary = await fixture(t, social([account],graph,call));
  const input = {...target,account:account.subject,mediaId:'400'};
  for (const action of ['deleteMedia','audioSearch','send','replies','publish']) {
    assert.equal((await send(action,input)).status,502);
  }
  assert.equal((await ordinary('recentMedia',input)).status,502);
  assert.equal((await send('recentMedia',{...input,account:'999'})).status,502);
  assert.equal((await send('recentMedia',{...input,profileId:'other'})).status,502);
  assert.equal((await send('recentMedia',input,'bad')).status,502);
  assert.equal(count,0);
  for (const action of ['recentComments','recentMedia']) {
    assert.deepEqual(await (await send(action,input)).json(),{items:[{id:'12345'}],next:'cursor'});
  }
  assert.equal((await send('recentComments',{...input,mediaId:'500'})).status,502);
  assert.equal(count,4);
});

test('the channel socket never delegates an unknown, disabled or cross-brand request', async (t) => {
  const previous = process.env.MALI_MCP_REMOTE_DELETE;
  process.env.MALI_MCP_REMOTE_DELETE = 'false';
  t.after(() => {
    if (previous === undefined) delete process.env.MALI_MCP_REMOTE_DELETE;
    else process.env.MALI_MCP_REMOTE_DELETE = previous;
  });
  let sent = 0;
  const request = await fixture(
    t,
    social([account], graph, async () => {
      sent++;
      throw Error('fixture private');
    }),
  );
  for (const patch of [
    { profileId: 'wrong' },
    { integrationId: 'wrong' },
    { organizationId: 'wrong' },
  ]) {
    assert.equal(
      (await request('accountInsights', { ...target, ...patch, days: 1 }))
        .status,
      502,
    );
  }
  for (const action of [
    'download',
    'messages',
    'deleteMedia',
    'publish',
    'search',
  ]) {
    assert.equal(
      (await request(action, { ...target, mediaId: '123456' })).status,
      502,
    );
  }
  assert.equal(
    (await request('accountInsights', { ...target, days: 5 }, 'never-use-this'))
      .status,
    502,
  );
  assert.equal(
    (await request('accountInsights', { ...target, days: 91 })).status,
    502,
  );
  assert.equal(sent, 0);
  assert.equal(
    (await request('accountInsights', { ...target, days: 1 })).status,
    502,
  );
  assert.equal(sent, 1);
});

test('read-only account insights split periods and do not follow paging URLs', async (t) => {
  const calls = [];
  const request = await fixture(
    t,
    social([account], graph, async (url, init) => {
      calls.push({ url, init });
      return Response.json({
        data: [{ name: 'reach', values: [{ value: 1 }] }],
        paging: { next: file },
      });
    }),
  );
  const r = await request('accountInsights', { ...target, days: 61 });
  assert.equal((await r.json()).length, 3);
  assert.equal(calls.length, 3);
  for (const { url, init } of calls) {
    assert(url.startsWith(graph + '123/insights?'));
    assert(!url.includes(account.token));
    assert.equal(init.headers.authorization, 'Bearer ' + account.token);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
  }
});

test('no credentials or unverified destinations for downloads, no paid calls by default', async (t) => {
  const calls = [];
  const request = await fixture(
    t,
    web({
      safe,
      models,
      call: async (url, init) => {
        calls.push({ url, init });
        return new Response('fixture');
      },
    }),
  );
  for (const url of [
    'http://files.example.invalid/asset.png',
    'https://127.0.0.1/private',
    'https://files.example.invalid:4000/asset.png',
    file + '#test',
  ]) {
    assert.equal((await request('download', { url })).status, 502);
  }
  assert.equal(
    (await request('search', { query: 'fixture' }, 'stub-credential')).status,
    502,
  );
  assert.equal(
    (await request('download', { url: file }, 'stub-credential')).status,
    502,
  );
  assert.equal(calls.length, 0);
  const result = await request('download', { url: file });
  assert.equal(await result.text(), 'fixture');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, file);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers, undefined);
  assert.equal(calls[0].init.redirect, 'error');
});

test('a response beyond the limit and redirects fail closed', async (t) => {
  await assert.rejects(bytes([Buffer.alloc(2), Buffer.alloc(3)], 4));
  let sent = 0;
  const request = await fixture(
    t,
    web({
      safe,
      models,
      call: async () =>
        ++sent === 1
          ? new Response(null, {
              headers: { 'content-length': String(101 * 1024 * 1024) },
            })
          : Response.redirect('https://example.invalid/other'),
    }),
  );
  for (let n = 0; n < 2; n++)
    assert.equal((await request('download', { url: file })).status, 502);
  assert.equal(sent, 2);
});

test('video uses the configured provider, verifies task ownership and refuses private results', async (t) => {
  const calls = [];
  const request = await fixture(
    t,
    web({
      safe,
      models,
      paid: true,
      call: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith('/generate'))
          return Response.json({ code: 200, data: { taskId: 'fixture' } });
        const n = calls.length;
        return Response.json({
          code: 200,
          data: {
            taskId: n === 2 ? 'other' : 'fixture',
            successFlag: n === 4 ? 2 : 1,
            response: {
              resultUrls: [n === 3 ? 'https://127.0.0.1/internal' : file],
            },
          },
        });
      },
    }),
  );
  const args = {
    model: 'veo3',
    prompt: 'example',
    mode: 'I2V',
    referenceImageUrl: file,
    aspectRatio: '9:16',
  };
  const auth = 'fixture-only';
  assert.equal(
    (await request('video', { ...args, model: 'other' }, auth)).status,
    502,
  );
  assert.deepEqual(await (await request('video', args, auth)).json(), {
    task: 'fixture',
  });
  assert.equal(calls[0].url, 'https://api.kie.ai/api/v1/veo/generate');
  assert.deepEqual(JSON.parse(calls[0].init.body).imageUrls, [file]);
  const check = () =>
    request('status', { model: args.model, task: 'fixture' }, auth);
  assert.equal((await check()).status, 502);
  assert.equal((await check()).status, 502);
  assert.deepEqual(await (await check()).json(), { status: 'failed' });
  assert.deepEqual(await (await check()).json(), {
    status: 'completed',
    url: file,
  });
  for (const { url, init } of calls) {
    assert.equal(new URL(url).hostname, 'api.kie.ai');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, 'Bearer ' + auth);
  }
});
