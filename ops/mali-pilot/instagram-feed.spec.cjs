'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { makePublisher } = require('./story-publisher.cjs');
const account = {
  org: 'org',
  profile: 'brand',
  channel: 'ig',
  username: 'test.ig',
  provider: 'instagram',
  operators: ['editor'],
  subject: '50001',
  token: 'synthetic-only-value',
  feedOnly: true,
};
const scope = '/v2/org/brand/editor';
const url = scope + '/ig/test.ig';
const hash = (data) => createHash('sha256').update(data).digest('hex');
async function setup(t, kind, mode = 'ok') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-out-'));
  const dir = hash('staging');
  const place = path.join(root, dir);
  fs.mkdirSync(place);
  const origin = 'https://demo.invalid';
  const photos = [];
  const job = {
    dir,
    intent: hash('request'),
    caption: 'Primeira linha.\n\nÚltima linha. 💙',
    collaborators: ['other.demo'],
    ai: true,
    kind,
    items: [],
  };
  const requests = [];
  const items = kind === 'carousel' ? 20 : 1;
  for (let i = 0; i < items; i++) {
    const file = place + '/' + i;
    const png = await sharp({
      create: {
        width: 600,
        height: 750,
        channels: 3,
        background: i ? '#40db86' : '#321244',
      },
    })
      .png()
      .toBuffer();
    if (kind === 'reel') {
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-nostdin',
        '-threads',
        '1',
        '-f',
        'lavfi',
        '-i',
        'color=size=360x640:rate=24:color=blue',
        '-t',
        '4',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        'faststart',
        '-f',
        'mp4',
        file,
      ]);
      fs.writeFileSync(file + '-cover', png);
      job.items.push({
        hash: hash(fs.readFileSync(file)),
        video: true,
        cover: hash(png),
      });
    } else {
      fs.writeFileSync(file, png);
      job.items.push({ hash: hash(png), video: false, alt: 'Foto ' + i });
    }
  }
  let count = 0;
  const contact = async (dest, { method, body, headers }) => {
    assert.equal(headers.Authorization, 'Bearer ' + account.token);
    assert.ok(dest.startsWith('https://graph.facebook.com/v25.0/'));
    assert.ok(!dest.includes(account.token));
    const route = dest.split('/').slice(4).join('/');
    if (method === 'GET') {
      if (route === '50001?fields=id,username')
        return Response.json({
          id: '50001',
          username: mode === 'changed' ? 'swapped' : account.username,
        });
      if (route.startsWith('50001/content_publishing_limit'))
        return Response.json({
          data: [
            {
              quota_usage: mode === 'full' ? 100 : 1,
              config: { quota_total: 100 },
            },
          ],
        });
      if (route.endsWith('?fields=status_code'))
        return Response.json({
          status_code: mode === 'failed' ? 'ERROR' : 'FINISHED',
        });
      if (route.startsWith('70001?fields='))
        return Response.json({
          id: '70001',
          username: 'test.ig',
          media_type: {
            reel: 'VIDEO',
            post: 'IMAGE',
            carousel: 'CAROUSEL_ALBUM',
          }[kind],
          permalink:
            'https://www.instagram.com/' +
            (kind === 'reel' ? 'reel' : 'p') +
            '/Example1/?private',
          timestamp: new Date().toISOString(),
        });
    }
    assert.equal(method, 'POST');
    requests.push([route, Object.fromEntries(body)]);
    if (route === '50001/media') {
      for (const name of ['image_url', 'video_url', 'cover_url']) {
        if (!body.has(name)) continue;
        const asset = new URL(body.get(name));
        assert.equal(asset.origin, origin);
        assert.match(
          asset.pathname,
          /^\/story-media\/[0-9a-f]{64}\.(jpg|mp4)$/,
        );
        const local = base + asset.pathname;
        photos.push(local);
        const head = await fetch(local, { method: 'HEAD' });
        assert.equal(head.status, 200);
        const read = await fetch(local);
        assert.equal(read.status, 200);
        const bytes = Buffer.from(await read.arrayBuffer());
        if (name === 'video_url') {
          assert.equal(hash(bytes), job.items[0].hash);
          const seek = await fetch(local, {
            headers: { range: 'bytes=12-25' },
          });
          assert.equal(seek.status, 206);
          assert.equal(
            seek.headers.get('content-range'),
            'bytes 12-25/' + bytes.length,
          );
          assert.deepEqual(
            Buffer.from(await seek.arrayBuffer()),
            bytes.subarray(12, 26),
          );
          assert.equal(
            (await fetch(local, { headers: { range: 'bytes=57-20' } })).status,
            416,
          );
        } else assert.equal((await sharp(bytes).metadata()).format, 'jpeg');
      }
      return Response.json({ id: String(60000 + ++count) });
    }
    assert.equal(route, '50001/media_publish');
    if (mode === 'ambiguous') throw Error('lost response');
    return Response.json({ id: '70001' });
  };
  const options = {
    accounts: [account],
    origin,
    journal: root,
    staging: root,
    call: contact,
    wait: async () => {},
  };
  const out = makePublisher(options);
  out.media.listen(0, '127.0.0.1');
  await once(out.media, 'listening');
  const base = 'http://127.0.0.1:' + out.media.address().port;
  t.after(() => {
    out.media.closeAllConnections();
    out.media.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { out, job, requests, photos, options, place };
}
for (const kind of ['post', 'carousel', 'reel']) {
  test(
    kind + ': correct payload, ordered assets, receipt, retries and expiry',
    async (t) => {
      const { out, job, requests, photos, options } = await setup(t, kind);
      assert.equal(out.who('/v1/org/brand/editor'), null);
      assert.deepEqual(out.who(scope), { id: 'ig', handle: 'test.ig' });
      const result = await out.deliver(url, job);
      assert.equal(result.mediaId, '70001');
      assert.ok(!result.url.includes('private'));
      assert.deepEqual(await makePublisher(options).deliver(url, job), result);
      assert.equal(
        requests.filter(([r]) => r.endsWith('/media_publish')).length,
        1,
      );
      const last = requests.at(-2)[1];
      assert.equal(last.caption, job.caption);
      assert.equal(last.is_ai_generated, 'true');
      assert.equal(last.collaborators, '["other.demo"]');
      if (kind === 'post') assert.equal(last.alt_text, 'Foto 0');
      if (kind === 'carousel') {
        assert.equal(last.media_type, 'CAROUSEL');
        assert.equal(
          last.children,
          Array.from({ length: 20 }, (_, i) => i + 60001).join(','),
        );
        for (let i = 0; i < 20; i++) {
          const body = requests[i][1];
          assert.equal(body.alt_text, 'Foto ' + i);
          assert.equal(body.is_carousel_item, 'true');
          assert.equal(body.caption, undefined);
          assert.equal(body.collaborators, undefined);
        }
      }
      if (kind === 'reel') {
        assert.equal(last.media_type, 'REELS');
        assert.ok(last.video_url && last.cover_url);
      }
      assert.equal(photos.length, kind === 'reel' ? 2 : job.items.length);
      for (const photo of photos)
        assert.equal((await fetch(photo)).status, 404);
    },
  );
}
test('wrong brand, invalid media or swapped bytes never contact Meta', async (t) => {
  const { out, job, requests, place } = await setup(t, 'post');
  for (const route of [
    url.replace('brand', 'review'),
    url.replace('editor', 'guest'),
    url.replace('test.ig', 'alt.ig'),
  ])
    await assert.rejects(out.deliver(route, job), { status: 403 });
  for (const bad of [
    { dir: '../' },
    { items: [] },
    { kind: 'reel' },
    { collaborators: ['a&x=0'] },
    { items: Array(21).fill(job.items[0]) },
  ])
    await assert.rejects(out.deliver(url, { ...job, ...bad }), { status: 422 });
  fs.appendFileSync(place + '/0', 'changed');
  await assert.rejects(out.deliver(url, job), { status: 422 });
  assert.equal(requests.length, 0);
});
for (const mode of ['changed', 'full', 'failed', 'ambiguous']) {
  test(mode + ': no automatic delivery after a failure', async (t) => {
    const { out, job, requests, options } = await setup(t, 'post', mode);
    await assert.rejects(out.deliver(url, job), {
      status: mode === 'changed' ? 403 : mode === 'ambiguous' ? 503 : 424,
    });
    if (mode === 'ambiguous')
      await assert.rejects(makePublisher(options).deliver(url, job), {
        status: 503,
      });
    assert.equal(
      requests.filter(([r]) => r.endsWith('/media_publish')).length,
      mode === 'ambiguous' ? 1 : 0,
    );
  });
}
