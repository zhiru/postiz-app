'use strict';
// This service handles one operation only. It never polls Postiz, accepts a
// remote media URL or receives a database password. The ingress and the API
// are attached to different sockets, both outside their respective roots.
const http = require('node:http');
const fs = require('node:fs');
const { createHash, randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const id = /^[a-zA-Z0-9_-]{1,90}$/;
const username = /^[a-z0-9._]{1,30}$/;
const number = /^[0-9]{5,28}$/;
const base = 'https://graph.facebook.com/v25.0/';
const max = 12 * 1024 * 1024;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const stop = (status) => {
  throw Object.assign(new Error('Stopped'), { status });
};
const numeric = (x) => typeof x === 'string' && number.test(x);
const exclusive = (path, value) => {
  const file = fs.openSync(path, 'wx', 0o600);
  try {
    fs.writeFileSync(file, JSON.stringify(value));
    fs.fsyncSync(file);
  } finally {
    fs.closeSync(file);
  }
  const parent = fs.openSync(require('node:path').dirname(path), 'r');
  try {
    fs.fsyncSync(parent);
  } finally {
    fs.closeSync(parent);
  }
};

async function prepare(bytes) {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length > max) stop(422);
    const image = sharp(bytes, {
      limitInputPixels: 16 * 1024 * 1024,
      failOn: 'error',
    });
    const meta = await image.metadata();
    if (
      !['jpeg', 'png'].includes(meta.format) ||
      (meta.pages || 1) !== 1 ||
      meta.width < 540 ||
      meta.width * 16 !== meta.height * 9 ||
      (meta.orientation || 1) !== 1 ||
      (meta.hasAlpha && !(await image.stats()).isOpaque)
    )
      stop(422);
    // Instagram requires a JPEG. No scaling, crop, overlaid text or EXIF.
    const jpeg = await image
      .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
      .toBuffer();
    if (jpeg.length > 8 * 1024 * 1024) stop(422);
    return jpeg;
  } catch {
    stop(422);
  }
}

function makePublisher({
  accounts,
  origin,
  journal,
  call = fetch,
  wait = delay,
}) {
  assert(new URL(origin).origin === origin && origin.startsWith('https://'));
  assert(
    fs.statSync(journal).isDirectory() && fs.realpathSync(journal) === journal,
  );
  const directory = new Map(),
    files = new Map(),
    running = new Set();
  for (const a of accounts) {
    assert(
      a.provider === 'instagram' &&
        numeric(a.subject) &&
        typeof a.token === 'string' &&
        a.token.length > 12,
    );
    assert(
      username.test(a.username) &&
        [a.org, a.profile, a.channel].every(
          (k) => typeof k === 'string' && id.test(k),
        ),
    );
    assert(Array.isArray(a.operators) && a.operators.length);
    for (const user of a.operators) {
      assert(typeof user === 'string' && id.test(user));
      const path = '/v1/' + [a.org, a.profile, user].join('/');
      assert(!directory.has(path));
      directory.set(path, a);
    }
  }
  function who(path) {
    const account = directory.get(path);
    return account ? { id: account.channel, handle: account.username } : null;
  }
  async function deliver(path, bytes) {
    const at = path.lastIndexOf('/', path.lastIndexOf('/') - 1);
    const a = directory.get(path.slice(0, at));
    if (!a || path.slice(at) !== '/' + a.channel + '/' + a.username) stop(403);
    if (running.has(a.subject)) stop(409);
    running.add(a.subject);
    const asset = '/story-media/' + randomBytes(32).toString('hex') + '.jpg';
    const deadline = Date.now() + 62000;
    let submitted = false;
    let key;
    const meta = async (suffix, body) => {
      const left = deadline - Date.now();
      if (left < 500) throw Error('deadline');
      const response = await call(base + suffix, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + a.token,
          Accept: 'application/json',
        },
        body: body ? new URLSearchParams(body) : undefined,
        signal: AbortSignal.timeout(Math.min(left, 15000)),
        redirect: 'error',
      });
      const data = await response.json();
      if (!response.ok || data.error) {
        const code = Number(data?.error?.code);
        const sub = Number(data?.error?.error_subcode);
        console.warn(
          'IG Story',
          submitted ? 'confirmation' : 'preparation',
          Number(response.status),
          code || 0,
          sub || 0,
        );
        throw Error('provider');
      }
      return data;
    };
    try {
      const jpeg = await prepare(bytes);
      const digest = sha(jpeg);
      const hash = sha(a.subject + ':' + digest);
      const root = journal + '/' + hash;
      const now = Date.now();
      const day = Math.floor(now / 86400000);
      // Block simultaneous and replayed requests, including across UTC midnight.
      for (const n of [day - 1, day]) {
        const fn = root + '-' + n;
        if (!fs.existsSync(fn + '.claim')) continue;
        const claimed = JSON.parse(fs.readFileSync(fn + '.claim', 'utf8'));
        if (!Number.isSafeInteger(claimed.at)) stop(409);
        if (now - claimed.at > 86400000 && fs.existsSync(fn + '.receipt'))
          continue;
        if (fs.existsSync(fn + '.receipt')) {
          const receipt = JSON.parse(fs.readFileSync(fn + '.receipt', 'utf8'));
          if (
            receipt.handle === a.username &&
            claimed.scope === path &&
            claimed.source === sha(bytes)
          )
            return receipt;
        }
        stop(409);
      }
      key = root + '-' + day;
      const owner = await meta(a.subject + '?fields=id,username');
      if (
        owner.id !== a.subject ||
        owner.username?.toLowerCase() !== a.username
      )
        stop(403);
      const quota = (
        await meta(
          a.subject + '/content_publishing_limit?fields=quota_usage,config',
        )
      ).data?.[0];
      if (
        !Number.isInteger(quota?.quota_usage) ||
        !Number.isInteger(quota?.config?.quota_total) ||
        quota.quota_usage >= quota.config.quota_total
      )
        stop(424);
      files.set(asset, { jpeg, until: deadline });
      const container = await meta(a.subject + '/media', {
        media_type: 'STORIES',
        image_url: origin + asset,
      });
      if (!numeric(container.id)) stop(424);
      for (let i = 0; ; i++) {
        const info = await meta(container.id + '?fields=status_code');
        if (info.status_code === 'FINISHED') break;
        if (info.status_code !== 'IN_PROGRESS' || i >= 8) stop(424);
        await wait(1800);
      }
      if (Date.now() + 12000 >= deadline) stop(424);
      // Durable reservation precedes the only operation that can make it live.
      exclusive(key + '.claim', {
        at: Date.now(),
        scope: path,
        source: sha(bytes),
        container: container.id,
      });
      submitted = true;
      const posted = await meta(a.subject + '/media_publish', {
        creation_id: container.id,
      });
      if (!numeric(posted.id)) stop(503);
      exclusive(key + '.published', { id: posted.id });
      // After the POST all calls are reads. An uncertain result stays locked.
      for (let i = 0; i < 6; i++) {
        if (i) await wait(1600);
        const feed = await meta(
          a.subject +
            '/stories?fields=id,media_type,permalink,timestamp&limit=50',
        );
        const item = feed.data?.find(
          (x) => x.id === posted.id && x.media_type === 'IMAGE',
        );
        if (!item || !item.timestamp) continue;
        const timestamp = new Date(item.timestamp).toISOString();
        // The active Story and its id are authoritative. Some responses
        // omit a permalink. Only link to the verified account in that case.
        let url = 'https://www.instagram.com/stories/' + a.username + '/';
        const match = /^https:\/\/(?:www\.)?instagram\.com\/stories\/([a-z0-9._]+)\/(\d{5,28})\/?(?:\?.*)?$/i.exec(
          item.permalink || '',
        );
        if (match && match[1].toLowerCase() === a.username) url += match[2] + '/';
        const receipt = { mediaId: posted.id, timestamp, handle: a.username, url };
        exclusive(key + '.receipt', receipt);
        return receipt;
      }
      stop(503);
    } catch (e) {
      if (submitted) stop(503);
      if (e.code === 'EEXIST') stop(409);
      stop([403, 409, 422, 424].includes(e.status) ? e.status : 424);
    } finally {
      files.delete(asset);
      running.delete(a.subject);
    }
  }

  const server = http.createServer(
    { requestTimeout: 20000, headersTimeout: 5000, maxHeaderSize: 2048 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET' && req.url === '/ready')
        return res.writeHead(204).end();
      if (req.headers['transfer-encoding']) return res.writeHead(400).end();
      try {
        let value;
        if (req.method === 'GET') value = who(req.url);
        else if (req.method === 'POST') {
          const len = Number(req.headers['content-length']);
          if (
            !Number.isSafeInteger(len) ||
            len < 32 ||
            len > max ||
            req.headers['content-type'] !== 'application/octet-stream'
          )
            stop(422);
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const bytes = Buffer.concat(chunks);
          if (bytes.length !== len) stop(422);
          value = await deliver(req.url, bytes);
        } else stop(405);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(value));
      } catch (e) {
        res
          .writeHead(
            [403, 405, 409, 422, 424].includes(e.status) ? e.status : 503,
          )
          .end();
      }
    },
  );
  const media = http.createServer(
    { requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 2048 },
    (req, res) => {
      const file = files.get(req.url);
      if (
        !['GET', 'HEAD'].includes(req.method) ||
        !file ||
        file.until <= Date.now()
      )
        return res.writeHead(404).end();
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': file.jpeg.length,
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : file.jpeg);
    },
  );
  return { server, media, who, deliver };
}
if (require.main === module) {
  try {
    process.umask(0o077);
    assert(process.env.MALI_PRODUCTION === 'true');
    const accounts = require('./reader.cjs').unseal(
      fs.readFileSync('/run/delivery-key'),
      fs.readFileSync('/run/delivery-accounts'),
    );
    const { server, media } = makePublisher({
      accounts,
      origin: process.env.STORY_ORIGIN,
      journal: '/journal',
    });
    for (const [srv, socket] of [
      [server, '/run/stories/publisher.sock'],
      [media, '/run/story-assets/media.sock'],
    ]) {
      const old = fs.lstatSync(socket, { throwIfNoEntry: false });
      if (old) {
        assert(old.isSocket() && old.uid === process.getuid());
        fs.unlinkSync(socket);
      }
      srv.on('error', () => process.exit(1));
      srv.listen(socket);
    }
  } catch {
    process.exit(1);
  }
}
module.exports = { makePublisher, prepare };
