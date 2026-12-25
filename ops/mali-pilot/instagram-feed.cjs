'use strict';
// The worker supplies a manifest and an opaque directory already checked
// against the active brand. This process has no DB or library access.
const fs = require('node:fs');
const { createHash, randomBytes } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const run = promisify(execFile);
const hex = /^[a-f0-9]{64}$/;
const fail = (status = 422) => {
  throw Object.assign(Error('instagram'), { status });
};
const maxVideo = 100 * 1024 * 1024;
const maxPhoto = 12 * 1024 * 1024;
const sha = (v) => createHash('sha256').update(v).digest('hex');

async function file(root, index, expected, video, cover = false) {
  const path = root + '/' + index + (cover ? '-cover' : '');
  if (!hex.test(expected) || fs.realpathSync(path) !== path) fail();
  const stat = fs.lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size < 32 ||
    stat.size > (video ? maxVideo : maxPhoto)
  )
    fail();
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== expected) fail();
  if (video) {
    const { stdout } = await run(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-enable_drefs',
        '0',
        '-use_absolute_path',
        '0',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_name,width,height:format=duration',
        '-of',
        'json',
        path,
      ],
      { timeout: 12000, maxBuffer: 32768 },
    );
    const { streams, format } = JSON.parse(stdout);
    const s = streams?.[0];
    if (
      !['h264', 'hevc'].includes(s?.codec_name) ||
      !s.width ||
      !s.height ||
      !(Number(format?.duration) >= 3 && Number(format.duration) <= 900)
    )
      fail();
    return { path, size: stat.size };
  }
  const src = sharp(path, {
    limitInputPixels: 32 * 1024 * 1024,
    failOn: 'error',
  });
  const info = await src.metadata();
  if (!['jpeg', 'png', 'webp'].includes(info.format) || (info.pages || 1) !== 1)
    fail();
  const jpeg = await src
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: 1440, withoutEnlargement: true })
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
    .toBuffer();
  if (jpeg.length > 8 * 1024 * 1024) fail();
  return { jpeg };
}

// A normal GET, a HEAD and a single byte range are all Meta needs. Never
// accept a file name from the caller or a multi-range request.
function serveAsset(req, res, file) {
  const video = !!file.path;
  const size = video ? file.size : file.jpeg.length;
  let start = 0,
    end = size - 1;
  const range = video && req.headers.range;
  if (range) {
    const m = /^bytes=(\d{0,12})-(\d{0,12})$/.exec(range);
    if (!m || (!m[1] && !m[2])) return res.writeHead(416).end();
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    if (m[1] && m[2]) end = Math.min(end, Number(m[2]));
    if (start > end)
      return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  }
  if (video) res.setHeader('Accept-Ranges', 'bytes');
  res.writeHead(range ? 206 : 200, {
    'Content-Type': video ? 'video/mp4' : 'image/jpeg',
    'Content-Length': end - start + 1,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  if (!video) return res.end(file.jpeg);
  const stream = fs.createReadStream(file.path, { start, end });
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function validate(job) {
  if (
    !job ||
    !hex.test(job.dir) ||
    !hex.test(job.intent) ||
    typeof job.caption !== 'string' ||
    Array.from(job.caption).length > 2200 ||
    !Array.isArray(job.items) ||
    !job.items.length ||
    job.items.length > 20 ||
    !Array.isArray(job.collaborators) ||
    job.collaborators.length > 3 ||
    !job.collaborators.every(
      (h) => typeof h === 'string' && /^[a-z0-9._]{1,30}$/.test(h),
    ) ||
    typeof job.ai !== 'boolean'
  )
    fail();
  for (const m of job.items) {
    if (
      !m ||
      typeof m.video !== 'boolean' ||
      !hex.test(m.hash) ||
      (m.cover && (!hex.test(m.cover) || !m.video || job.items.length !== 1)) ||
      (m.alt && (typeof m.alt !== 'string' || m.alt.length > 1000)) ||
      (m.offset != null &&
        (!Number.isSafeInteger(m.offset) || m.offset < 0 || m.offset > 900000))
    )
      fail();
  }
  const reel = job.items.length === 1 && job.items[0].video;
  if (job.kind !== (reel ? 'reel' : job.items.length > 1 ? 'carousel' : 'post'))
    fail();
  if (job.trial && (!reel || !['MANUAL', 'SS_PERFORMANCE'].includes(job.trial)))
    fail();
  if (
    job.audio &&
    (!reel ||
      !/^\d{4,32}$/.test(job.audio.audio_id) ||
      !Object.keys(job.audio).every(
        (k) =>
          k === 'audio_id' ||
          (['audio_volume', 'video_volume'].includes(k) &&
            Number.isFinite(job.audio[k]) &&
            job.audio[k] >= 0 &&
            job.audio[k] <= 100),
      ))
  )
    fail();
}

async function publishFeed({
  job,
  account: a,
  path,
  files,
  origin,
  journal,
  staging,
  meta,
  owner,
  wait,
  exclusive,
  deadline,
  numeric,
}) {
  validate(job);
  const assets = [];
  const key = journal + '/feed-' + sha(a.subject + ':' + job.intent);
  const { dir, ...snapshot } = job;
  const source = sha(JSON.stringify([path, snapshot]));
  const expose = (data) => {
    const url =
      '/story-media/' +
      randomBytes(32).toString('hex') +
      (data.path ? '.mp4' : '.jpg');
    files.set(url, { ...data, until: deadline });
    assets.push(url);
    return origin + url;
  };
  let submitted = false;
  async function confirm(posted) {
    if (!numeric(posted?.id)) fail(503);
    for (let i = 0; i < 6; i++) {
      if (i) await wait(2000);
      const item = await meta(
        posted.id + '?fields=id,username,media_type,permalink,timestamp',
      );
      const link =
        /^https:\/\/(?:www\.)?instagram\.com\/(?:[a-z0-9._]+\/)?(p|reel|tv)\/([A-Za-z0-9_-]{3,64})\/?(?:\?.*)?$/i.exec(
          item.permalink || '',
        );
      if (
        item.id !== posted.id ||
        item.username?.toLowerCase() !== a.username ||
        item.media_type !==
          { post: 'IMAGE', carousel: 'CAROUSEL_ALBUM', reel: 'VIDEO' }[
            job.kind
          ] ||
        !link ||
        !item.timestamp
      )
        continue;
      const proof = {
        mediaId: posted.id,
        timestamp: new Date(item.timestamp).toISOString(),
        handle: a.username,
        url: 'https://www.instagram.com/' + link[1] + '/' + link[2] + '/',
      };
      exclusive(key + '.receipt', proof);
      return proof;
    }
    fail(503);
  }
  try {
    if (fs.existsSync(key + '.claim')) {
      submitted = true;
      const claim = JSON.parse(fs.readFileSync(key + '.claim', 'utf8'));
      if (claim.source !== source) fail(409);
      if (fs.existsSync(key + '.receipt'))
        return JSON.parse(fs.readFileSync(key + '.receipt', 'utf8'));
      if (fs.existsSync(key + '.published'))
        return await confirm(
          JSON.parse(fs.readFileSync(key + '.published', 'utf8')),
        );
      fail(503);
    }
    const root = staging + '/' + dir;
    const entries = [];
    try {
      if (fs.realpathSync(root) !== root) fail();
      for (const [index, m] of job.items.entries()) {
        const item = await file(root, index, m.hash, m.video);
        const fields = m.video
          ? {
              video_url: expose(item),
              media_type: job.kind === 'reel' ? 'REELS' : 'VIDEO',
            }
          : { image_url: expose(item) };
        if (!m.video && m.alt) fields.alt_text = m.alt;
        if (m.cover)
          fields.cover_url = expose(
            await file(root, index, m.cover, false, true),
          );
        else if (m.video) fields.thumb_offset = String(m.offset || 0);
        entries.push(fields);
      }
    } catch {
      fail();
    }
    await owner();
    const options = { caption: job.caption };
    if (job.collaborators.length)
      options.collaborators = JSON.stringify(job.collaborators);
    if (job.ai) options.is_ai_generated = 'true';
    if (job.trial)
      options.trial_params = JSON.stringify({ graduation_strategy: job.trial });
    if (job.audio) options.audio_configuration = JSON.stringify(job.audio);
    const create = async (fields) => {
      const result = await meta(a.subject + '/media', fields);
      if (!numeric(result.id)) fail(424);
      return result.id;
    };
    const ready = async (ids) => {
      const pending = new Set(ids);
      if (pending.size !== ids.length) fail(424);
      for (let i = 0; pending.size; i++) {
        if (i > 45 || Date.now() + 25000 >= deadline) fail(424);
        if (i) await wait(i < 3 ? 2000 : 6000);
        for (const id of pending) {
          const status = (await meta(id + '?fields=status_code')).status_code;
          if (status === 'FINISHED') pending.delete(id);
          else if (status !== 'IN_PROGRESS') fail(424);
        }
      }
    };
    let container;
    if (entries.length > 1) {
      const children = [];
      for (const item of entries)
        children.push(await create({ ...item, is_carousel_item: 'true' }));
      await ready(children);
      container = await create({
        ...options,
        media_type: 'CAROUSEL',
        children: children.join(','),
      });
    } else container = await create({ ...entries[0], ...options });
    await ready([container]);
    if (Date.now() + 20000 >= deadline) fail(424);
    // The durable barrier is independent of the queue, the API and its retries.
    exclusive(key + '.claim', { at: Date.now(), source, container });
    submitted = true;
    const posted = await meta(a.subject + '/media_publish', {
      creation_id: container,
    });
    if (!numeric(posted.id)) fail(503);
    exclusive(key + '.published', { id: posted.id });
    return await confirm(posted);
  } catch (e) {
    if (submitted) fail(503);
    if (e.code === 'EEXIST') fail(409);
    fail([403, 409, 422, 424].includes(e.status) ? e.status : 424);
  } finally {
    for (const url of assets) files.delete(url);
  }
}
module.exports = { publishFeed, serveAsset };
