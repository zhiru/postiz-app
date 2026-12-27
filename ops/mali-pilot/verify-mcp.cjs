'use strict';
const assert = require('node:assert/strict'),
  crypto = require('node:crypto');
const { randomUUID } = crypto,
  requestid = randomUUID();
// Run from the repository root in a disposable database after building the backend.
const fs = require('node:fs'),
  tmp = require('node:os').tmpdir();
const dbUrl = new URL(process.env.DATABASE_URL);
assert.equal(process.env.MALI_FIXTURE_ONLY, 'true');
assert.equal(dbUrl.protocol, 'postgresql:');
assert.equal(dbUrl.hostname, 'localhost');
assert.match(dbUrl.pathname, /^\/[a-z0-9_]+_test$/);
assert(
  [...dbUrl.searchParams.keys()].every(
    (k) => k === 'host' && dbUrl.searchParams.get(k).startsWith('/'),
  ),
);
const out = fs.mkdtempSync(tmp + '/studio-mcp-');
Object.assign(process.env, {
  STORAGE_PROVIDER: 'local',
  UPLOAD_DIRECTORY: out,
  UPLOAD_TMP_DIR: out,
});
const origin = 'https://example.invalid',
  callback = origin + '/callback';
Object.assign(process.env, {
  MALI_STUDIO_LOCAL: 'true',
  MALI_PRODUCTION: 'true',
  MALI_PILOT: 'false',
  MALI_STUDIO_MCP: 'true',
  MALI_MCP_DIRECT: 'true',
  PILOT_DB: 'postqueen_qa',
  PILOT_ORIGIN: origin,
  PILOT_PROFILE: randomUUID(),
  PILOT_REVIEWERS: 'alice,bob',
  FRONTEND_URL: origin,
  NEXT_PUBLIC_BACKEND_URL: origin + '/api',
  JWT_SECRET: randomUUID() + randomUUID(),
  ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
});
require('reflect-metadata');
const base = process.cwd() + '/apps/backend/dist/',
  n = base + 'libraries/nestjs-libraries/src/',
  dir = n + 'database/prisma/';
const { PrismaService } = require(dir + 'prisma.service.js');
const db = new PrismaService(),
  wrapper = { model: db };
const load = (file, name) =>
  new (require(dir + file + '.repository')[name + 'Repository'])(
    ...Array(14).fill(wrapper),
  );
const oauth = new (require(dir + 'oauth/oauth.service').OAuthService)(
  load('oauth/oauth', 'OAuth'),
  {},
  load('organizations/organization', 'Organization'),
);
const { startMcp } = require(n + 'chat/start.mcp');
const { studioGrant, importedGrantId } = require(n + 'chat/studio.grant');
const app = require('express')();
const { createTool } = require('@mastra/core/tools');
const { z } = require('zod');
const unsafe = createTool({
  id: 'deletePostTool',
  description: 'Must never reach the studio',
  inputSchema: z.object({}),
  execute: async () => assert.fail('unexpected tool'),
});
const schema = createTool({
  id: 'integrationSchema',
  description: 'Channel fixture',
  inputSchema: z.object({ integrationId: z.string() }),
  outputSchema: z.object({ output: z.string() }),
  execute: async () => ({ output: 'scoped' }),
});
const overrides = {
  PrismaService: db,
  OAuthService: oauth,
  MastraService: {
    mastra: async () => ({
      getAgent: () => ({
        getDescription: () => 'test',
        listTools: async () => ({
          deletePostTool: unsafe,
          integrationSchema: schema,
        }),
      }),
    }),
  },
  LoadToolsService: { loadTools: async () => ({}) },
};
const http = require('http'),
  { once } = require('events');
async function run() {
  const org = await db.organization.create({ data: { name: 'Testing' } }),
    oid = org.id;
  const other = await db.organization.create({
    data: { name: 'Testing Other' },
  });
  const b = await db.profile.create({
    data: { organizationId: oid, name: 'Scope', slug: 'scope' },
  });
  const otherb = await db.profile.create({
    data: { organizationId: other.id, name: 'Other', slug: 'elsewhere' },
  });
  const u = await db.user.create({
    data: {
      providerName: 'LOCAL',
      activated: true,
      timezone: 0,
      email: requestid + '@example.invalid',
    },
  });
  const uo = await db.userOrganization.create({
    data: { userId: u.id, organizationId: oid, role: 'ADMIN' },
  });
  const membership = await db.profileMember.create({
    data: { profileId: b.id, userId: u.id, role: 'OWNER' },
  });
  const mk = (profile) =>
    db.integration.create({
      data: {
        organizationId: profile.organizationId,
        profileId: profile.id,
        name: 'ig channel',
        providerIdentifier: 'instagram',
        internalId: randomUUID(),
        type: 'social',
        postingTimes: '[]',
        token: 'not-for-export',
      },
    });
  const ca = await mk(b),
    cb = await mk(otherb);
  const reg = await oauth.registerDynamicClient({
    client_name: 'Fixture',
    redirect_uris: [callback],
    token_endpoint_auth_method: 'none',
  });
  const appId = reg.client_id,
    verifier = 'X'.repeat(48),
    challenge = crypto
      .createHash('sha256')
      .update(verifier)
      .digest('base64url');
  const pkce = {
    codeChallenge: challenge,
    codeChallengeMethod: 'S256',
    redirectUri: callback,
  };
  const client = await oauth.validateAuthorizationRequest(appId, pkce);
  const code = await oauth.createAuthorizationCode(client.id, u.id, oid, pkce);
  const token = (
    await oauth.exchangeCodeForToken(code, appId, undefined, verifier, callback)
  ).access_token;
  assert.ok(token.startsWith('pos_'));
  await assert.rejects(
    oauth.exchangeCodeForToken(code, appId, undefined, verifier, callback),
  );
  const grant = await oauth.getOrgByOAuthToken(token);
  assert.ok(grant);
  let checks = 0;
  const migrated = { ...grant, id: importedGrantId(grant.accessToken) };
  assert.equal(
    await studioGrant(db, migrated, token, async () => {
      checks++;
      return false;
    }),
    false,
  );
  assert.equal(
    await studioGrant(db, migrated, token, async () => {
      checks++;
      return true;
    }),
    true,
  );
  assert.equal(
    await studioGrant(db, grant, token, async () => {
      checks++;
      return false;
    }),
    true,
  );
  assert.equal(checks, 2);
  process.env.MALI_MCP_RETIRED_SOURCE = 'true';
  try {
    const offline = () => assert.fail('unexpected legacy request');
    assert.equal(await studioGrant(db, migrated, token, offline), false);
    assert.equal(await studioGrant(db, grant, token, offline), true);
  } finally {
    delete process.env.MALI_MCP_RETIRED_SOURCE;
  }
  console.log('PKCE, single use and legacy revocations OK');
  const extra = require('./verify-studio-tools.cjs');
  const services = await extra.init({
    db,
    n,
    load,
    out,
    oid,
    b,
    ca,
    overrides,
  });
  const host = {
    get: (t) => overrides[t.name] || {},
    use: (...args) => app.use(...args),
  };
  for (const name of ['MALI_PILOT', 'MALI_PRODUCTION', 'MALI_STUDIO_LOCAL']) {
    const before = process.env[name];
    delete process.env[name];
    await assert.rejects(startMcp(host), /Incomplete studio MCP configuration/);
    process.env[name] = before;
  }
  await startMcp(host);
  const target = app.listen(0, '127.0.0.1');
  await once(target, 'listening');
  let gateway;
  const realFetch = global.fetch,
    listen = http.Server.prototype.listen;
  try {
    const back = 'http://127.0.0.1:' + target.address().port;
    global.fetch = async (url, init) => {
      assert.ok(String(url).startsWith('http://backend:3000/'));
      assert(!init.headers.cookie);
      return realFetch(
        back + String(url).slice('http://backend:3000'.length),
        init,
      );
    };
    http.Server.prototype.listen = function () {
      gateway = this;
      return listen.call(this, 0, '127.0.0.1');
    };
    require(process.cwd() + '/ops/mali-pilot/gateway.cjs');
    await once(gateway, 'listening');
    http.Server.prototype.listen = listen;
    const root = 'http://127.0.0.1:' + gateway.address().port;
    const path = '/mcp-oauth-dynamic';
    const meta = await realFetch(
      root + '/.well-known/oauth-authorization-server' + path,
    );
    assert.equal(meta.status, 200);
    const { issuer, token_endpoint } = await meta.json();
    assert.equal(issuer, origin + path);
    assert.equal(token_endpoint, origin + '/api/oauth/token');
    const no = await realFetch(root + path);
    assert.equal(no.status, 401);
    assert.ok(
      no.headers
        .get('www-authenticate')
        .includes(origin + '/.well-known/oauth-protected-resource' + path),
    );
    const consent = await realFetch(
      root +
        '/oauth/authorize?client_id=' +
        appId +
        '&response_type=code&state=one',
      { redirect: 'manual' },
    );
    assert.equal(consent.status, 303);
    assert.ok(consent.headers.get('location').includes('ir=oauth&'));
    const call = async (method, params = {}, status = 200, endpoint = path, access = token) => {
      const reply = await realFetch(root + endpoint, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + access,
          'content-type': 'application/json',
          cookie: 'nothing=private',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const data = await reply.text();
      assert.equal(
        reply.status,
        status,
        'response ' + reply.status + ' ' + data.slice(0, 112),
      );
      if (status !== 200) return;
      const rpc = JSON.parse(
        data.startsWith('{')
          ? data
          : data
              .split('\n')
              .find((x) => x.startsWith('data:'))
              .slice(5),
      );
      if (rpc.error)
        throw Error('RPC refused ' + JSON.stringify(rpc.error).slice(0, 270));
      assert(!JSON.stringify(rpc.result).includes('not-for-export'));
      return rpc.result;
    };
    const use = async (name, args = {}) => {
      const r = await call('tools/call', { name, arguments: args });
      if (r.isError)
        throw Error(name + ' ' + JSON.stringify(r.content).slice(0, 280));
      return r.structuredContent || JSON.parse(r.content[0].text);
    };
    await call('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'fixture', version: '1.0' },
    });
    const discovered = (await call('tools/list')).tools;
    const alias = '/api/mcp';
    for (const path of ['/api/oauth/userinfo','/api/mcp/key','/api/mcp?token=fake',
      '/.well-known/oauth-authorization-server','/.well-known/openid-configuration'])
      assert.equal((await realFetch(root+path)).status,404);
    const direct = await call('tools/list', {}, 200, alias);
    assert.deepEqual(direct.tools.map(t => t.name), discovered.map(t => t.name));
    const anonymous = await realFetch(root + alias);
    assert.equal(anonymous.status, 401);
    const discovery = '/.well-known/oauth-protected-resource' + alias;
    assert.ok(anonymous.headers.get('www-authenticate').includes(origin + discovery));
    const resource = await (await realFetch(root + discovery)).json();
    assert.equal(resource.resource, origin + alias);
    assert.deepEqual(resource.authorization_servers, [issuer]);
    assert.equal((await realFetch(root + alias, {
      headers: { authorization: 'Bearer ' + 'a'.repeat(64) },
    })).status, 401);
    // Exercise the actual loopback and issuer checks with disposable clients.
    const agent = require('./connect-agent.cjs');
    const agentOrigin = 'https://posts.grupomali.com.br';
    const agentIssuer = agentOrigin + path;
    const clientCall = async (url, init) => {
      assert.equal(new URL(url).origin, agentOrigin);
      assert.equal(init.redirect, 'error');
      const payload = JSON.parse(init.body);
      switch (new URL(url).pathname) {
        case '/api/oauth/register':
          return Response.json(await oauth.registerDynamicClient(payload));
        case '/api/oauth/token':
          return Response.json(await oauth.exchangeCodeForToken(payload.code,
            payload.client_id, undefined, payload.code_verifier, payload.redirect_uri));
        case alias:
        case path:
          return realFetch(root+new URL(url).pathname,init);
        default: assert.fail('unexpected destination');
      }
    };
    for (const allowed of [true,false]) {
      let persisted, issued;
      const approve = async (link) => {
        const params = Object.fromEntries(new URL(link).searchParams);
        assert.equal(new URL(link).origin, agentOrigin);
        assert.equal(new URL(params.redirect_uri).hostname, '127.0.0.1');
        const pkce = { codeChallenge:params.code_challenge, codeChallengeMethod:params.code_challenge_method,redirectUri:params.redirect_uri };
        const registered = await oauth.validateAuthorizationRequest(params.client_id, pkce);
        issued = registered.id;
        const code = await oauth.createAuthorizationCode(issued,u.id,oid,pkce);
        const input = { state:params.state, iss:agentIssuer, code };
        const hit = async (data) =>
          (await realFetch(params.redirect_uri+'?'+new URLSearchParams({...input,...data}))).status;
        assert.equal(await hit({state:'other'}),400);
        assert.equal(await hit({iss:agentOrigin}),400);
        assert.equal(await hit({}),allowed ? 200 : 403);
      };
      let done;
      const linked = agent.connect({
        read: () => ({brands:[allowed ? b.id : otherb.id]}),
        write: (file, value) => { assert.equal(file,'agent.json'); persisted=value; },
      }, (url) => (done=approve(url)), clientCall);
      if (allowed) {
        await linked;
        await agent.checkAccess(clientCall, alias, persisted.access_token, [b.id]);
      } else {
        await assert.rejects(linked,/authorization-denied/);
        assert(!persisted);
      }
      await done;
      const grant = await db.oAuthAuthorization.findFirstOrThrow({where:{oauthAppId:issued}});
      const { verifyAccess } = require('./check-copy.cjs');
      const beforeRevoke = await verifyAccess(db,oid);
      assert.equal(beforeRevoke.native,2);
      assert.equal(beforeRevoke.dynamicHolders,1);
      await oauth.revokeApp(u.id,grant.id);
      const afterRevoke = await verifyAccess(db,oid);
      assert.equal(afterRevoke.revoked, beforeRevoke.revoked+1);
      assert.equal(afterRevoke.native,1);
      assert.equal(afterRevoke.dynamicHolders,1);
      if (persisted) await assert.rejects(agent.checkAccess(clientCall,alias,persisted.access_token,[b.id]));
    }
    console.log('OK agent PKCE, loopback, expected brands and revocation');
    const names = discovered.map((x) => x.name);
    const descriptor = (name) => discovered.find((t) => t.name === name);
    assert.equal(
      descriptor('deletePostTool').annotations.destructiveHint,
      true,
    );
    assert.equal(descriptor('webSearchTool').annotations.openWorldHint, true);
    assert.equal(
      descriptor('uploadWidgetTool')._meta?.ui?.resourceUri,
      'ui://postqueen/upload',
    );
    assert.equal(
      descriptor('knowledgeBaseQuery').annotations.readOnlyHint,
      true,
    );
    console.log('Tools', names);
    const expected = [
      'analyticsPostTool',
      'analyticsPostsTool',
      'analyticsSummaryTool',
      'bulkUpdatePostsTool',
      'changePostDateTool',
      'changePostStatusTool',
      'completeMediaUpload',
      'createCommentAutomationTool',
      'deletePostTool',
      'deleteRemotePostTool',
      'extractUrlsTool',
      'generateImageTool',
      'generateVideoOptions',
      'generateVideoTool',
      'getPostExecutionTool',
      'getPostTool',
      'getRemoteDeletionTool',
      'groupList',
      'integrationAnalyticsTool',
      'integrationList',
      'integrationSchedulePostTool',
      'integrationSchema',
      'knowledgeBaseQuery',
      'listCommentAutomationsTool',
      'mediaListTool',
      'mediaStatusTool',
      'postAnalyticsTool',
      'postSettingsTool',
      'postsListTool',
      'prepareMediaUpload',
      'setCommentAutomationStatusTool',
      'triggerTool',
      'updatePostTool',
      'uploadFileTool',
      'uploadFromUrlTool',
      'uploadLinkTool',
      'uploadMediaTool',
      'uploadWidgetStatusTool',
      'uploadWidgetTool',
      'validatePostTool',
      'videoFunctionTool',
      'videoStatusTool',
      'webSearchTool',
    ];
    assert.deepEqual(names.slice().sort(), expected);
    assert.equal((await use('integrationList')).output.length, 1);
    assert.equal(
      (await use('integrationList', { group: otherb.id })).output.length,
      0,
    );
    assert.equal((await use('groupList')).output[0].id, b.id);
    assert.equal(
      (await use('integrationSchema', { integrationId: ca.id })).output,
      'scoped',
    );
    // The current ChatGPT client sends per-request metadata instead of
    // relying on the older initialize handshake. The SDK checks both headers.
    const modern = async (
      method,
      name,
      tool = 'integrationList',
      args = { group: b.id },
    ) => {
      const version = '2026-07-28';
      const params = {
        name: tool,
        arguments: args,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientCapabilities': {},
          'io.modelcontextprotocol/clientInfo': {
            name: 'fixture',
            version: '2.0',
          },
        },
      };
      const reply = await realFetch(root + path, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': version,
          'Mcp-Method': method,
          'Mcp-Name': name,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params,
        }),
      });
      const raw = await reply.text();
      const message = JSON.parse(
        raw.startsWith('{')
          ? raw
          : raw
              .split('\n')
              .find((line) => line.startsWith('data:'))
              .slice(5),
      );
      return { code: reply.status, ...message };
    };
    const readModern = await modern('tools/call', 'integrationList');
    assert.equal(readModern.code, 200, readModern.error?.message);
    assert.equal(readModern.result.structuredContent.output[0].id, ca.id);
    const modernQuery = await modern(
      'tools/call',
      'knowledgeBaseQuery',
      'knowledgeBaseQuery',
      { profileId: b.id, query: 'Test' },
    );
    assert.deepEqual(modernQuery.result.structuredContent.results, []);
    const modernWidget = (
      await modern('tools/call', 'uploadWidgetTool', 'uploadWidgetTool', {
        profileId: b.id,
      })
    ).result;
    assert.match(
      modernWidget._meta.uploadHeaders['X-Postiz-Upload-Ticket'],
      /^[a-f0-9]{64}$/,
    );
    assert(!JSON.stringify(modernWidget.content).includes('uploadHeaders'));
    assert(!modernWidget.structuredContent.uploadHeaders);
    assert.equal((await modern('tools/list', 'integrationList')).code, 400);
    assert.equal((await modern('tools/call', 'groupList')).code, 400);
    const item = {
      integrationId: ca.id,
      type: 'draft',
      date: '2026-12-25T12:00:00Z',
      postsAndComments: [{ content: 'Fixture only', attachments: [] }],
      settings: [],
      shortLink: false,
    };
    const body = { idempotencyKey: requestid, socialPost: [item] };
    const create = async (body) => use('integrationSchedulePostTool', body);
    const base64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=';
    const file = Buffer.from(base64, 'base64');
    const upload = {
      filename: 'fixture.png',
      mimeType: 'image/png',
      idempotencyKey: randomUUID(),
    };
    assert(
      (
        await use('uploadMediaTool', {
          ...upload,
          profileId: otherb.id,
          base64,
        })
      ).error,
    );
    const inline = await use('uploadMediaTool', { ...upload, base64 });
    assert.equal(inline.status, 'ready');
    assert.equal(
      (await use('uploadMediaTool', { ...upload, base64 })).id,
      inline.id,
    );
    const ticket = await use('prepareMediaUpload', {
      ...upload,
      profileId: b.id,
      idempotencyKey: randomUUID(),
      sizeBytes: file.length,
      sha256: crypto.createHash('sha256').update(file).digest('hex'),
    });
    assert.equal(ticket.method, 'POST');
    const push = (headers, upload = ticket) => {
      const form = new FormData();
      form.set('file', new Blob([file], { type: 'image/png' }), 'fixture.png');
      return realFetch(root + new URL(upload.uploadUrl).pathname, {
        method: 'POST',
        headers,
        body: form,
      });
    };
    assert.equal((await push({})).status, 400);
    assert.equal((await push(ticket.uploadHeaders)).status, 200);
    assert.equal((await push(ticket.uploadHeaders)).status, 400);
    const sent = await use('completeMediaUpload', {
      uploadId: ticket.uploadId,
    });
    assert.equal(sent.status, 'ready');
    item.postsAndComments[0].attachments = [inline.path, sent.path];
    const saved = (await create(body)).output;
    assert.ok(Array.isArray(saved), JSON.stringify(saved));
    assert.deepEqual((await create(body)).output, saved);
    assert.equal(
      await db.media.count({ where: { organizationId: oid, profileId: b.id } }),
      2,
    );
    const otherInput = { ...item, integrationId: cb.id };
    assert.ok(
      (
        await create({
          ...body,
          idempotencyKey: randomUUID(),
          socialPost: [item, otherInput],
        })
      ).output.errors,
    );
    assert.ok(
      (await create({ ...body, socialPost: [{ ...item, date: '2026-12-24' }] }))
        .output.errors,
    );
    const immediate = await call('tools/call', {
      name: 'integrationSchedulePostTool',
      arguments: { ...body, socialPost: [{ ...item, type: 'now' }] },
    });
    assert.ok(immediate.isError || immediate.structuredContent?.output?.errors);
    assert.equal(
      (await use('getPostTool', { id: saved[0].postId })).output.state,
      'DRAFT',
    );
    const search = {
      startDate: '2026-12-01T00:00:00',
      endDate: '2026-12-31T23:59:59',
    };
    assert.equal((await use('postsListTool', search)).output.total, 1);
    assert.equal(
      (await use('postsListTool', { ...search, customer: otherb.id })).output
        .total,
      0,
    );
    assert.equal(
      await db.post.count({
        where: { organizationId: oid, state: { not: 'DRAFT' } },
      }),
      0,
    );
    const current = (await use('getPostTool', { id: saved[0].postId })).output;
    const change = {
      id: current.id,
      version: current.version,
      content: 'Changed',
    };
    const view = await use('validatePostTool', change);
    assert(view.output.dryRun);
    assert((await use('updatePostTool', { ...change, dryRun: false })).error);
    const edit = {
      ...change,
      dryRun: false,
      previewHash: view.output.previewHash,
    };
    assert.equal(
      (await use('updatePostTool', edit)).output.content,
      change.content,
    );
    assert((await use('updatePostTool', edit)).error);
    assert.equal((await use('analyticsSummaryTool', {})).output.total, 0);
    const history = await db.post.create({
      data: {
        content: 'Historical fixture',
        publishDate: new Date(),
        state: 'PUBLISHED',
        group: randomUUID(),
        organizationId: oid,
        profileId: b.id,
        integrationId: ca.id,
      },
    });
    await db.maliPostMetricSnapshot.create({
      data: {
        organizationId: oid,
        profileId: b.id,
        postId: history.id,
        integrationId: ca.id,
        remoteId: 'mock',
        scopeKey: b.id,
        capturedHour: new Date(),
        source: 'fixture',
        status: 'OK',
        metrics: {
          reactions: 10,
          comments: 2,
          reach: 80,
          unrelated: 'not-for-export',
        },
      },
    });
    const summary = (await use('analyticsSummaryTool', {})).output;
    assert.equal(summary.summary.metrics.engagement, 12);
    assert.equal(summary.summary.metrics.impressions, null);
    assert.equal(
      (await use('analyticsPostsTool', { profileId: otherb.id })).output.total,
      0,
    );
    assert.equal(
      (await use('analyticsPostTool', { id: history.id })).output.history
        .length,
      1,
    );
    assert.equal(
      await db.post.count({ where: { organizationId: oid, state: 'QUEUE' } }),
      0,
    );
    const archived = await db.profile.create({
      data: {
        organizationId: oid,
        name: 'Archive',
        slug: 'archived',
        deletedAt: new Date(),
      },
    });
    const disabled = await mk(archived);
    const archivedScope = { organizationId: oid, profileId: archived.id };
    const oldPost = await db.post.create({
      data: {
        ...archivedScope,
        integrationId: disabled.id,
        state: 'PUBLISHED',
        publishDate: new Date(),
        content: 'not-for-export',
        group: randomUUID(),
      },
    });
    const oldFile = await db.media.create({
      data: {
        ...archivedScope,
        name: 'not-for-export',
        path: '/uploads/example.png',
      },
    });
    await db.flow.create({
      data: {
        ...archivedScope,
        integrationId: disabled.id,
        name: 'not-for-export',
        status: 'PAUSED',
      },
    });
    assert.equal((await use('integrationList')).output.length, 1);
    assert.equal(
      (await use('integrationList', { group: archived.id })).output.length,
      0,
    );
    const refused = await call('tools/call', {
      name: 'integrationSchema',
      arguments: { integrationId: disabled.id },
    });
    assert(refused.isError || refused.structuredContent?.error);
    assert.equal(
      (await use('postsListTool', { ...search, customer: archived.id })).output
        .total,
      0,
    );
    assert((await use('getPostTool', { id: oldPost.id })).error);
    assert.equal(
      (await use('listCommentAutomationsTool', {})).output.length,
      0,
    );
    assert.equal((await use('analyticsPostsTool', {})).output.total, 1);
    assert((await use('analyticsPostTool', { id: oldPost.id })).error);
    assert.equal((await use('mediaListTool', {})).output.length, 2);
    assert((await use('mediaStatusTool', { id: oldFile.id })).error);
    assert.equal(
      (await use('mediaStatusTool', { id: sent.id })).status,
      'ready',
    );
    await db.media.update({
      where: { id: inline.id },
      data: { deletedAt: new Date() },
    });
    assert((await use('uploadMediaTool', { ...upload, base64 })).error);
    assert(
      (await use('completeMediaUpload', { uploadId: inline.uploadId })).error,
    );
    assert(
      (
        await use('prepareMediaUpload', {
          ...upload,
          sizeBytes: file.length,
          sha256: crypto.createHash('sha256').update(file).digest('hex'),
        })
      ).error,
    );
    const pending = await use('prepareMediaUpload', {
      ...upload,
      profileId: b.id,
      idempotencyKey: randomUUID(),
      sizeBytes: file.length,
      sha256: crypto.createHash('sha256').update(file).digest('hex'),
    });
    assert(pending.uploadHeaders);
    let expectedMedia = 2;
    const deniedTransfer = async () => {
      assert.equal((await push(pending.uploadHeaders, pending)).status, 400);
      assert.equal(
        await db.media.count({
          where: { organizationId: oid, profileId: b.id },
        }),
        expectedMedia,
      );
    };
    await db.profileMember.update({
      where: { id: membership.id },
      data: { role: 'VIEWER' },
    });
    await call('tools/list', {}, 401);
    await deniedTransfer();
    await db.profileMember.update({
      where: { id: membership.id },
      data: { role: 'OWNER' },
    });
    await db.userOrganization.update({
      where: { id: uo.id },
      data: { disabled: true },
    });
    await call('tools/list', {}, 401);
    await deniedTransfer();
    await db.userOrganization.update({
      where: { id: uo.id },
      data: { disabled: false },
    });
    const widget = await extra.verify({
      db,
      oid,
      b,
      otherb,
      ca,
      cb,
      call,
      use,
      root,
      realFetch,
      push,
      history,
      id: saved[0].postId,
      services,
    });
    expectedMedia = await db.media.count({
      where: { organizationId: oid, profileId: b.id },
    });
    await db.oAuthAuthorization.update({
      where: { id: grant.id },
      data: { revokedAt: new Date() },
    });
    await call('tools/list', {}, 401);
    await call('tools/list', {}, 401, alias);
    await deniedTransfer();
    assert.equal((await push(widget.uploadHeaders, widget)).status, 400);

    // Re-consent updates the same imported row, including a new encrypted
    // token. A failed or expired exchange must not revive its previous token.
    await db.oAuthAuthorization.update({
      where: { id: grant.id }, data: { id: migrated.id, revokedAt: null },
    });
    process.env.MALI_MCP_RETIRED_SOURCE = 'true';
    try {
      const { verifyAccess } = require('./check-copy.cjs');
      assert.equal((await verifyAccess(db,oid)).imported,1);
      await call('tools/list', {}, 401, alias);
      const next = await oauth.createAuthorizationCode(client.id, u.id, oid, pkce);
      await call('tools/list', {}, 401);
      const fresh = (await oauth.exchangeCodeForToken(
        next, appId, undefined, verifier, callback,
      )).access_token;
      assert.notEqual(fresh, token);
      const audit=await verifyAccess(db,oid);
      assert.equal(audit.imported,0);
      assert.equal(audit.native,1);
      assert.equal(audit.ineligible,0);
      await call('tools/list', {}, 401, alias);
      await call('tools/list', {}, 200, alias, fresh);
      await call('tools/list', {}, 200, path, fresh);
      await oauth.revokeApp(u.id, migrated.id);
      await call('tools/list', {}, 401, alias, fresh);
      await call('tools/list', {}, 401, path, fresh);
      // Beginning another consent and leaving it unfinished must not
      // restore a revoked native grant.
      await oauth.createAuthorizationCode(client.id, u.id, oid, pkce);
      await call('tools/list', {}, 401, alias, fresh);
      const pending=await verifyAccess(db,oid);
      assert.equal(pending.withoutToken,1);
      assert.equal(pending.dynamicHolders,0);
      await deniedTransfer();
    } finally {
      delete process.env.MALI_MCP_RETIRED_SOURCE;
    }
    console.log('OK re-consent, retired source, native token, direct route and revocation');
    console.log(
      'OK HTTP discovery, MCP initialize, tools, read, draft retry, forbidden send, brand, tenant, role, revocation',
    );
  } finally {
    services.close();
    global.fetch = realFetch;
    http.Server.prototype.listen = listen;
    gateway?.closeAllConnections();
    gateway?.close();
    target.closeAllConnections();
    target.close();
  }
}
run()
  .finally(() => fs.rmSync(out, { recursive: true, force: false }))
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
