'use strict';
// Test-only services: local Postgres, real Unix sockets, no upstream network.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { social } = require('./studio-social.cjs');
const { web } = require('./studio-web.cjs');

const flags = [
  'SCHEDULE',
  'REMOTE_DELETE',
  'LOCAL_DELETE',
  'ACTIVATE',
  'PAID_TOOLS',
].map((f) => 'MALI_MCP_' + f);
async function init({ db, n, load, out, oid, b, ca, overrides }) {
  assert.equal(process.env.MALI_FIXTURE_ONLY, 'true');
  for (const f of flags) process.env[f] = 'false';
  const { EncryptionService } = require(n + 'crypto/encryption.service');
  const { StudioProviders } = require(n + 'chat/studio.providers');
  const { FlowsService } = require(n + 'database/prisma/flows/flows.service');
  const encryption = new EncryptionService();
  const providers = new StudioProviders();
  providers.socialSocket = out + '/social.sock';
  providers.mediaSocket = out + '/media.sock';

  const picture = await require('sharp')({
    create: { width: 16, height: 20, channels: 3, background: 'red' },
  })
    .png()
    .toBuffer();
  const tinyClip = execFileSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=s=32x32:r=1',
    '-frames:v',
    '1',
    '-an',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ]);
  const counts = {
    search: 0,
    extract: 0,
    generation: 0,
    video: 0,
    poll: 0,
    downloads: 0,
    deleted: 0,
    insights: 0,
  };
  const asset = 'https://files.example.invalid/';
  const secret = 'fixture-' + randomUUID();
  const account = {
    org: oid,
    profile: b.id,
    channel: ca.id,
    provider: 'instagram',
    subject: '12345',
    token: secret,
  };
  const graph = 'https://social.example.invalid/';
  const json = Response.json.bind(Response);
  const socialServer = social([account], graph, async (url, options) => {
    assert(url.startsWith(graph));
    assert.equal(options.headers.authorization, 'Bearer ' + secret);
    const path = url.slice(graph.length).split('?')[0];
    if (path.endsWith('/insights')) {
      counts.insights++;
      return json({ data: [{ name: 'reach', values: [{ value: 34 }] }] });
    }
    if (path === 'ig_audio')
      return json({
        audio: [
          {
            audio_id: '123456',
            title: 'Fixture',
            download: 'not-for-export',
            duration_in_ms: 6,
          },
        ],
      });
    if (path === 'me/permissions')
      return json({
        data: [{ permission: 'instagram_manage_contents', status: 'granted' }],
      });
    assert(['202020', '303030', '404040'].includes(path));
    if (options.method === 'DELETE') {
      counts.deleted++;
      if (path === '303030') throw Error('Uncertain');
      return json({ success: true, deleted_id: path });
    }
    return json({
      id: path,
      owner: { id: path === '404040' ? '98765' : account.subject },
      media_product_type: 'REELS',
    });
  });
  const webServer = web({
    paid: true,
    safe: async (url) => url.startsWith(asset),
    models: {
      images: ['gpt-image-2'],
      videos: ['bytedance/seedance-2', 'veo3'],
    },
    call: async (url, options) => {
      assert.equal(options.redirect, 'error');
      if (url.startsWith(asset)) {
        assert.equal(options.method, 'GET');
        assert(!options.headers);
        counts.downloads++;
        return new Response(url.endsWith('.mp4') ? tinyClip : picture);
      }
      assert.equal(options.headers.authorization, 'Bearer ' + secret);
      const body =
        typeof options.body === 'string'
          ? JSON.parse(options.body)
          : options.body;
      switch (url) {
        case 'https://api.tavily.com/search':
          counts.search++;
          return json({
            results: [
              { title: 'Example', url: asset, content: body.query, score: 0.9 },
            ],
            private: 'not-for-export',
          });
        case 'https://api.tavily.com/extract':
          counts.extract++;
          return json({
            results: [{ url: body.urls[0], raw_content: 'Clean text' }],
            failed_results: [],
          });
        case 'https://api.openai.com/v1/images/generations':
        case 'https://api.openai.com/v1/images/edits':
          counts.generation++;
          if (body.prompt === 'timeout') throw Error('Uncertain');
          if (url.endsWith('/edits'))
            assert.equal(body.get('image').type, 'image/png');
          const size = body instanceof FormData ? body.get('size') : body.size;
          const [width, height] = size.split('x').map(Number);
          const output = await require('sharp')({
            create: { width, height, channels: 3, background: 'green' },
          })
            .png()
            .toBuffer();
          return json({ data: [{ b64_json: output.toString('base64') }] });
        case 'https://api.kie.ai/api/v1/jobs/createTask':
          counts.video++;
          assert.equal(body.input.aspect_ratio, '9:16');
          return json({ code: 200, data: { taskId: 'test123' } });
        case 'https://api.kie.ai/api/v1/jobs/recordInfo?taskId=test123':
          return json({
            code: 200,
            data:
              ++counts.poll === 1
                ? { state: 'generating' }
                : {
                    state: 'success',
                    resultJson: JSON.stringify({
                      resultUrls: [asset + 'clip.mp4'],
                    }),
                  },
          });
        default:
          throw Error('Unknown endpoint');
      }
    },
  });
  const flows = new FlowsService(
    load('flows/flows', 'Flows'),
    null,
    {
      getIntegrationById: (organizationId, id) =>
        db.integration.findFirst({ where: { organizationId, id } }),
    },
    null,
    null,
    null,
    {
      getProfileById: (organizationId, id) =>
        db.profile.findFirst({ where: { organizationId, id } }),
    },
    encryption,
  );
  flows.checkIntegrationWebhook = async (org, id, trigger) => {
    assert.equal(org, oid);
    assert.equal(id, ca.id);
    assert.equal(trigger, undefined);
    return { ok: true, subscribed: true };
  };
  Object.assign(overrides, {
    FlowsService: flows,
    StudioProviders: providers,
    EncryptionService: encryption,
  });
  await Promise.all(
    [
      [socialServer, providers.socialSocket],
      [webServer, providers.mediaSocket],
    ].map(async ([app, path]) => {
      app.listen(path);
      await once(app, 'listening');
    }),
  );
  return {
    counts,
    picture,
    asset,
    tinyClip,
    credential: (kind, provider, model, brand = b.id) =>
      db.aiProviderCredential.create({
        data: {
          organizationId: oid,
          profileId: brand,
          scope: 'PROFILE',
          kind,
          provider,
          model,
          encryptedData: encryption.encryptJson({ apiKey: secret }),
        },
      }),
    close: () => {
      for (const app of [webServer, socialServer]) {
        app.closeAllConnections();
        app.close();
      }
      for (const f of flags) process.env[f] = 'false';
    },
  };
}

async function verify({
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
  id,
  services,
}) {
  const { counts, picture, credential, asset } = services;
  const brand = { profileId: b.id };
  const scope = { organizationId: oid, ...brand };
  const keys = new Set();
  const run = async (tool, args) => {
    keys.add(tool);
    return use(tool, args);
  };
  const refused = async (name, args) =>
    assert((await run(name, args)).error, name + ' should refuse');
  const rev = async () => {
    const row = (await use('getPostTool', { id })).output;
    return { id, version: row.version };
  };
  const original = await rev();
  const draft = () => db.post.findUniqueOrThrow({ where: { id } });
  const dates = {
    ...original,
    timeZone: 'America/Sao_Paulo',
    date: '2027-08-10T10:30:00-03:00',
  };
  await refused('changePostDateTool', {
    ...dates,
    date: '2027-08-10T10:30:00+02:00',
  });
  assert.equal(
    (await run('changePostDateTool', dates)).output.publishDate,
    '2027-08-10T13:30:00.000Z',
  );
  await refused('changePostDateTool', dates);
  const moved = await rev();
  await refused('changePostStatusTool', {
    ...moved,
    status: 'schedule',
    confirmSchedule: id,
  });
  assert.equal(
    (await run('changePostStatusTool', { ...moved, status: 'draft' })).output
      .state,
    'DRAFT',
  );
  await refused('postSettingsTool', {
    ...moved,
    settings: [{ key: 'callback', value: 'https://example.invalid' }],
  });
  assert.equal(
    (
      await run('postSettingsTool', {
        ...moved,
        settings: [{ key: 'post_type', value: 'reel' }],
      })
    ).output.postId,
    id,
  );
  assert.equal(JSON.parse((await draft()).settings).post_type, 'reel');
  assert.equal((await draft()).content, 'Changed');
  for (const [providerIdentifier, key, value] of [
    ['youtube', 'title', '2026'],
    ['gmb', 'offerCouponCode', '1234'],
  ]) {
    const channel = await db.integration.create({
      data: {
        ...scope,
        providerIdentifier,
        internalId: randomUUID(),
        name: 'test',
        type: 'social',
        postingTimes: '[]',
        token: 'not-for-export',
      },
    });
    const test = await db.post.create({
      data: {
        ...scope,
        content: 'Test',
        integrationId: channel.id,
        state: 'DRAFT',
        publishDate: new Date(),
        group: randomUUID(),
      },
    });
    const read = async () => (await use('getPostTool', { id: test.id })).output;
    assert.equal(
      (
        await run('postSettingsTool', {
          id: test.id,
          version: (await read()).version,
          settings: [{ key, value }],
        })
      ).output.postId,
      test.id,
    );
    assert.equal((await read()).settings[key], value);
  }

  const update = {
    id,
    changes: {
      version: (await rev()).version,
      content: 'First\n\n\n\nSecond',
      normalizeSpacing: true,
    },
  };
  const request = {
    idempotencyKey: randomUUID(),
    updatesJson: JSON.stringify([
      update,
      { id: history.id, changes: update.changes },
    ]),
  };
  const bulk = async (args) =>
    (await run('bulkUpdatePostsTool', args)).output.results;
  const [view, locked] = await bulk(request);
  assert.equal(view.status, 'preview');
  assert.equal(locked.status, 'failed');
  assert.equal((await draft()).content, 'Changed');
  assert.equal((await bulk({ ...request, dryRun: false }))[0].status, 'failed');
  update.changes.previewHash = view.previewHash;
  const confirm = {
    ...request,
    updatesJson: JSON.stringify([update]),
    dryRun: false,
  };
  assert.equal((await bulk(confirm))[0].status, 'updated');
  assert.equal((await bulk(confirm))[0].replayed, true);
  assert.equal((await draft()).content, view.content);
  assert.notEqual(view.content, update.changes.content);
  assert.equal(
    (
      await bulk({
        ...confirm,
        updatesJson: JSON.stringify([
          { id, changes: { ...update.changes, content: 'Conflict' } },
        ]),
      })
    )[0].status,
    'failed',
  );

  const willDelete = await run('deletePostTool', { id });
  assert.equal(willDelete.output.confirmationRequired, true);
  await refused('deletePostTool', { ...(await rev()), confirmLocalId: id });
  await refused('deletePostTool', { id: history.id });
  assert.equal((await draft()).deletedAt, null);

  const stored = (await run('postAnalyticsTool', { id: history.id, days: 10 }))
    .output;
  assert.equal(stored.source, 'stored');
  assert.equal(
    stored.analytics.find((m) => m.label === 'reach').data[0].total,
    '80',
  );
  await refused('integrationAnalyticsTool', { id: cb.id });
  assert.equal(
    (await run('integrationAnalyticsTool', { id: ca.id })).output.source,
    'instagram',
  );
  await db.integrationAnalytics.create({
    data: {
      organizationId: oid,
      integrationId: ca.id,
      date: new Date(),
      metric: 'reach',
      value: 54,
    },
  });
  assert.equal(
    (await run('integrationAnalyticsTool', { id: ca.id })).output.analytics[0]
      .data[0].total,
    '54',
  );
  const publication = (releaseId) =>
    db.post.create({
      data: {
        ...scope,
        group: randomUUID(),
        publishDate: new Date(),
        state: 'PUBLISHED',
        integrationId: ca.id,
        content: 'published fixture',
        releaseId,
      },
    });
  const remote = await publication('202020');
  assert.equal(
    (await run('postAnalyticsTool', { id: remote.id })).output.analytics[0]
      .data[0].total,
    '34',
  );
  assert.equal(counts.insights, 2);
  const inspect = async (p) =>
    (await run('getRemoteDeletionTool', { id: p.id })).output;
  const removal = async (p) => ({
    id: p.id,
    version: (await inspect(p)).version,
    confirmRemoteId: p.releaseId,
  });
  const archivedDeletion = await publication('555551');
  await db.postOperation.create({
    data: {
      ...scope,
      id: [
        'remote-delete',
        oid,
        b.id,
        archivedDeletion.id,
        archivedDeletion.releaseId,
      ].join(':'),
      requestHash: randomUUID(),
      result: JSON.stringify({
        status: 'deleted',
        localDeleted: false,
        remoteId: archivedDeletion.releaseId,
      }),
    },
  });
  assert.equal((await inspect(archivedDeletion)).status, 'deleted');
  assert.equal(
    (await use('getPostTool', { id: archivedDeletion.id })).output.removed,
    true,
  );
  const remoteArgs = await removal(remote);
  assert.equal((await inspect(remote)).status, 'not_requested');
  await refused('deleteRemotePostTool', remoteArgs);
  assert.equal(counts.deleted, 0);
  process.env.MALI_MCP_REMOTE_DELETE = 'true';
  try {
    await refused('deleteRemotePostTool', {
      ...remoteArgs,
      confirmRemoteId: '9999999',
    });
    for (const [p, status] of [
      [remote, 'deleted'],
      [await publication('303030'), 'unknown'],
      [await publication('404040'), 'unknown'],
    ]) {
      const arg = await removal(p);
      const remove = async () =>
        (await run('deleteRemotePostTool', arg)).output.status;
      assert.equal(await remove(), status);
      assert.equal(await remove(), status);
      assert.equal((await inspect(p)).status, status);
    }
    assert.equal(counts.deleted, 2);
    const local = await db.post.findUniqueOrThrow({ where: { id: remote.id } });
    assert(local.remoteDeletedAt);
    assert.equal(local.deletedAt, null);
  } finally {
    process.env.MALI_MCP_REMOTE_DELETE = 'false';
  }

  const knowledge = (profileId) =>
    db.profileKnowledgeDocument.create({
      data: {
        profileId,
        status: 'READY',
        filename: 'test.txt',
        localText: 'Information about products',
        sizeBytes: 26,
        mimeType: 'text/plain',
      },
    });
  await knowledge(b.id);
  await knowledge(otherb.id);
  const query = { ...brand, query: 'products' };
  assert.equal((await run('knowledgeBaseQuery', query)).results.length, 1);
  await refused('knowledgeBaseQuery', { ...query, profileId: otherb.id });
  const lookup = {
    integrationId: ca.id,
    methodName: 'audioSearch',
    dataSchema: [{ key: 'q', value: 'test' }],
  };
  assert.equal((await run('triggerTool', lookup)).output[0].id, '123456');
  await refused('triggerTool', { ...lookup, integrationId: cb.id });
  const params = {
    integrationId: ca.id,
    name: 'Paused',
    replyMessage: 'Fixture only',
    keywords: ['test'],
  };
  await refused('createCommentAutomationTool', {
    ...params,
    integrationId: cb.id,
  });
  const flow = (await run('createCommentAutomationTool', params)).output;
  assert.equal(flow.status, 'PAUSED');
  const status = (status) =>
    run('setCommentAutomationStatusTool', { flowId: flow.id, status });
  await refused('setCommentAutomationStatusTool', {
    flowId: flow.id,
    status: 'ACTIVE',
    confirmActivation: flow.id,
  });
  assert.equal((await status('DRAFT')).output.status, 'DRAFT');
  assert.equal((await status('PAUSED')).output.status, 'PAUSED');
  assert.equal(
    await db.flow.count({ where: { ...scope, status: { not: 'PAUSED' } } }),
    0,
  );
  console.log(
    'OK Studio draft, preview, conflicts, deletion receipts, analytics, knowledge and paused canvas',
  );

  const claude = (await call('tools/list', {}, 200, '/mcp-oauth-claude')).tools;
  assert.equal(claude.length, 38);
  assert(!claude.some((t) => t.name === 'generateVideoTool'));
  const list = await call('resources/list');
  const uri = 'ui://postqueen/upload';
  assert.deepEqual(
    list.resources.map((r) => r.uri),
    [uri],
  );
  const markup = (await call('resources/read', { uri })).contents[0].text;
  assert(markup.includes('https://example.invalid/api'));
  const upload = {
    ...brand,
    fileReference: { name: 'local.png', base64: picture.toString('base64') },
    adjust: true,
  };
  await refused('uploadFileTool', { ...upload, profileId: otherb.id });
  const inline = await run('uploadFileTool', upload);
  assert.equal(inline.status, 'ready');
  assert.equal(
    (await run('uploadFromUrlTool', { ...brand, url: asset + 'sample.png' }))
      .status,
    'ready',
  );
  await refused('uploadFromUrlTool', {
    ...brand,
    url: 'https://localhost/secret',
  });
  await refused('uploadFromUrlTool', {
    ...brand,
    url: 'https://user:password@files.example.invalid/image',
  });
  assert.equal(counts.downloads, 1);
  const adjusted = await run('uploadFileTool', {
    ...brand,
    fileReference: {
      name: 'clip.mp4',
      base64: services.tinyClip.toString('base64'),
    },
    adjust: true,
  });
  assert.equal(adjusted.status, 'ready');
  assert.equal(
    (await db.media.findUniqueOrThrow({ where: { id: adjusted.id } })).type,
    'video',
  );

  await refused('uploadLinkTool', { profileId: otherb.id });
  const link = await run('uploadLinkTool', brand);
  const widgetResult = await call('tools/call', {
    name: 'uploadWidgetTool',
    arguments: brand,
  });
  keys.add('uploadWidgetTool');
  const ticket = widgetResult._meta?.uploadHeaders?.['X-Postiz-Upload-Ticket'];
  assert.match(ticket, /^[0-9a-f]{64}$/);
  for (const visible of [
    widgetResult.structuredContent,
    widgetResult.content,
  ]) {
    assert(!JSON.stringify(visible).includes(ticket));
    assert(!JSON.stringify(visible).includes('uploadHeaders'));
  }
  const widget = {
    ...widgetResult.structuredContent,
    uploadHeaders: widgetResult._meta.uploadHeaders,
  };
  const files = async ({ sessionId }) =>
    (await run('uploadWidgetStatusTool', { sessionId })).media;
  assert.equal((await files(link)).length, 0);
  const req = async (body, session = widget) =>
    realFetch(root + new URL(session.uploadUrl).pathname, body);
  const preflight = await req({
    method: 'OPTIONS',
    headers: {
      origin: 'https://sandbox.example.invalid',
      'access-control-request-method': 'POST',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert(!preflight.headers.has('access-control-allow-credentials'));
  assert.equal(
    (await push({ ...link.uploadHeaders, cookie: 'auth=fake' }, link)).status,
    403,
  );
  assert.equal((await push(link.uploadHeaders, widget)).status, 400);
  assert.equal((await push(link.uploadHeaders, link)).status, 200);
  assert.equal((await push(link.uploadHeaders, link)).status, 400);
  assert.equal((await files(link)).length, 1);
  assert.equal((await files(widget)).length, 0);
  const saved = await db.postOperation.findUniqueOrThrow({
    where: { id: link.sessionId },
  });
  assert(!saved.result.includes(link.uploadHeaders['X-Postiz-Upload-Ticket']));
  await db.postOperation.update({
    where: { id: link.sessionId },
    data: {
      result: JSON.stringify({ ...JSON.parse(saved.result), expires: 0 }),
    },
  });
  assert.equal((await push(link.uploadHeaders, link)).status, 400);
  await widgetCheck(markup, widget, req, picture, widgetResult);
  assert.equal((await files(widget)).length, 1);
  const extraForm = new FormData();
  extraForm.set(
    'file',
    new Blob([services.tinyClip], { type: 'video/mp4' }),
    'fixture.mp4',
  );
  assert.equal(
    (
      await req({
        method: 'POST',
        headers: widget.uploadHeaders,
        body: extraForm,
      })
    ).status,
    200,
  );
  assert.equal((await files(widget)).length, 2);
  console.log(
    'OK Studio inline file, URL import, multipart ticket, widget resource, status, expiry and replay',
  );

  const search = { ...brand, query: 'fixture' },
    generate = {
      ...brand,
      prompt: 'test fixture',
      mode: 'T2I',
      aspectRatio: '1:1',
      idempotencyKey: randomUUID(),
    };
  assert.equal((await run('generateVideoOptions', brand)).video.length, 0);
  await refused('webSearchTool', search);
  await credential('WEB_SEARCH', 'tavily', 'tavily-default');
  await credential('IMAGE', 'openai', 'gpt-image-2');
  const model = 'bytedance/seedance-2';
  const storedVideo = await credential('VIDEO', 'kieai', model);
  const options = await run('generateVideoOptions', brand);
  assert.equal(options.enabled, false);
  assert.equal(options.video[0].type, model);
  const schema = await run('videoFunctionTool', {
    ...brand,
    identifier: model,
    functionName: 'parameters',
  });
  assert(schema.modes.includes('I2V'));
  const extract = { ...brand, urls: [asset + 'article'] };
  const movie = {
    ...brand,
    identifier: model,
    output: 'vertical',
    customParams: [{ key: 'prompt', value: 'synthetic clip' }],
  };
  for (const [name, args] of [
    ['webSearchTool', search],
    ['extractUrlsTool', extract],
    ['generateImageTool', generate],
    ['generateVideoTool', movie],
  ])
    await refused(name, args);
  assert.equal(
    counts.search + counts.extract + counts.generation + counts.video,
    0,
  );
  process.env.MALI_MCP_PAID_TOOLS = 'true';
  try {
    await refused('webSearchTool', { ...search, profileId: otherb.id });
    assert.equal(
      (await run('webSearchTool', search)).results[0].content,
      'fixture',
    );
    await refused('extractUrlsTool', {
      ...brand,
      urls: ['https://localhost/private'],
    });
    assert.equal(
      (await run('extractUrlsTool', extract)).results[0].rawContent,
      'Clean text',
    );
    assert.equal(counts.search, 1);
    assert.equal(counts.extract, 1);
    const image = await run('generateImageTool', generate);
    assert(image.id);
    assert.equal((await run('generateImageTool', generate)).id, image.id);
    await refused('generateImageTool', { ...generate, prompt: 'mismatch' });
    assert.equal(counts.generation, 1);
    for (const [aspectRatio, w, h] of [
      ['9:16', 9, 16],
      ['16:9', 16, 9],
    ]) {
      const reference = {
        ...generate,
        mode: 'I2I',
        aspectRatio,
        referenceImageUrl: asset + 'image.png',
        idempotencyKey: randomUUID(),
      };
      const result = await run('generateImageTool', reference);
      assert(result.id);
      const path = new URL(result.path).pathname;
      assert(path.startsWith('/uploads/'));
      const meta = await require('sharp')(
        process.env.UPLOAD_DIRECTORY + path.slice('/uploads'.length),
      ).metadata();
      assert.equal(meta.width * h, meta.height * w);
    }
    const ambiguous = {
      ...generate,
      prompt: 'timeout',
      idempotencyKey: undefined,
    };
    await refused('generateImageTool', ambiguous);
    await db.profilePersona.create({
      data: { profileId: b.id, imageStyle: 'Updated fixture style' },
    });
    await refused('generateImageTool', ambiguous);
    assert.equal(counts.generation, 4);
    const video = await run('generateVideoTool', movie);
    assert.match(video.jobId, /^mv_/);
    assert.equal((await run('generateVideoTool', movie)).jobId, video.jobId);
    assert.equal(counts.video, 1);
    const check = () => run('videoStatusTool', { jobId: video.jobId });
    assert.equal((await check()).status, 'pending');
    await db.aiProviderCredential.update({
      where: { id: storedVideo.id },
      data: { model: 'veo3' },
    });
    assert((await check()).error);
    assert.equal(counts.poll, 1);
    await db.aiProviderCredential.update({
      where: { id: storedVideo.id },
      data: { model },
    });
    const finished = await check();
    assert.equal(finished.status, 'completed');
    assert.equal((await check()).id, finished.id);
    assert.equal(counts.poll, 2);
    assert.equal(
      await db.media.count({
        where: {
          ...scope,
          aiGenerated: true,
          id: { in: [image.id, finished.id] },
        },
      }),
      2,
    );
  } finally {
    process.env.MALI_MCP_PAID_TOOLS = 'false';
  }

  assert.equal(await db.post.count({ where: { ...scope, state: 'QUEUE' } }), 0);
  assert.equal(
    await db.flow.count({ where: { ...scope, status: 'ACTIVE' } }),
    0,
  );
  const second = await db.profile.create({
    data: { organizationId: oid, name: 'Two', slug: 'two' },
  });
  await call('tools/list', {}, 401);
  const member = await db.profileMember.findFirstOrThrow({
    where: { profileId: b.id },
  });
  await db.profileMember.create({
    data: { userId: member.userId, profileId: second.id, role: 'MANAGER' },
  });
  await refused('knowledgeBaseQuery', { query: 'products' });
  assert.equal(
    (
      await run('knowledgeBaseQuery', {
        query: 'products',
        profileId: second.id,
      })
    ).results.length,
    0,
  );
  assert.equal((await run('knowledgeBaseQuery', query)).results.length, 1);
  await refused('webSearchTool', { profileId: second.id, query: 'fixture' });
  await db.profile.update({
    where: { id: second.id },
    data: { deletedAt: new Date() },
  });
  assert.equal(keys.size, 25);
  console.log(
    'OK 25/25 new Studio tools over MCP including isolated search, generation, polling and credit gates',
  );
  return widget;
}

// Execute only the compiled project's own widget inside a synthetic MCP host.
// No external resources are loaded. The upload goes to the local gateway.
async function widgetCheck(html, session, req, picture, widgetResult) {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM(html, {
    url: 'https://sandbox.example.invalid/',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  const messages = [];
  const receive = (data) =>
    w.dispatchEvent(
      new w.MessageEvent('message', {
        source: w.parent,
        data: { jsonrpc: '2.0', ...data },
      }),
    );
  let notify;
  const sent = new Promise((resolve) => {
    notify = resolve;
  });
  let timer;
  try {
    w.postMessage = (data) => {
      messages.push(data);
      if (data.id) queueMicrotask(() => receive({ id: data.id, result: {} }));
      if (data.method === 'ui/update-model-context') notify(data.params);
    };
    w.FormData = FormData;
    w.fetch = async (url, init) => {
      assert.equal(url, session.uploadUrl);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      return req({
        ...init,
        headers: { ...init.headers, origin: w.location.origin },
      });
    };
    w.eval(w.document.querySelector('script').textContent);
    receive({
      method: 'ui/notifications/tool-result',
      params: widgetResult,
    });
    const input = w.document.getElementById('file');
    assert(!input.disabled);
    input.focus();
    assert.equal(w.document.activeElement, input);
    Object.defineProperty(input, 'files', {
      value: [new File([picture], 'fixture.png', { type: 'image/png' })],
    });
    input.dispatchEvent(new w.Event('change'));
    const context = await Promise.race([
      sent,
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                'Missing widget response ' +
                  w.document.querySelector('.note')?.textContent,
              ),
            ),
          4000,
        );
      }),
    ]);
    assert.equal(context.structuredContent.media.length, 1);
    assert.equal(w.document.querySelectorAll('.tile.ok').length, 1);
    assert.equal(
      messages.some(
        (m) => m.method === 'tools/call' || m.method === 'ui/message',
      ),
      false,
    );
    assert(
      !JSON.stringify(messages).includes(
        session.uploadHeaders['X-Postiz-Upload-Ticket'],
      ),
    );
  } finally {
    clearTimeout(timer);
    w.close();
  }
}
module.exports = { init, verify };
