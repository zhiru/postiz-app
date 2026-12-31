'use strict';
const assert = require('node:assert/strict');
const { server, listen, bytes } = require('./studio-outlet.cjs');
const MB = 1024 * 1024;

// This process mounts no social credentials, database or uploads directory.
// URLs supplied by users and providers are always fetched without credentials.
// The only authenticated requests go to fixed API hosts with no redirects.
function web({ safe, call, models, paid }) {
  const publicUrl = async (raw) => {
    assert(typeof raw === 'string' && raw.length <= 2048);
    const u = new URL(raw);
    assert(
      u.protocol === 'https:' &&
        !u.port &&
        !u.username &&
        !u.password &&
        !u.hash,
    );
    assert(await safe(u.href));
    return u.href;
  };
  const read = async (url, init, limit) => {
    const res = await call(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(70000),
    });
    if (!res.ok || Number(res.headers.get('content-length')) > limit) {
      await res.body?.cancel();
      throw Error('Upstream unavailable');
    }
    return bytes(res.body, limit);
  };
  const download = async (raw, limit = 100 * MB) =>
    read(await publicUrl(raw), { method: 'GET' }, limit);

  return server(async (action, data, authorization) => {
    if (action === 'brandPage') {
      assert(!authorization && Object.keys(data).length === 1);
      // No cookies, bearer, ambient proxy or provider credits. Recheck every
      // hop using both the public URL validator and the pinned DNS dispatcher.
      let raw = data.url;
      const signal = AbortSignal.timeout(14000);
      for (let hop = 0; hop < 4; hop++) {
        const url = new URL(await publicUrl(raw));
        assert(!/^(?:drive|docs|accounts)\.google\.com\.?$/.test(url.hostname));
        assert(!/[\\\x00-\x1f]/.test(raw));
        for (const key of url.searchParams.keys()) {
          assert(/^(?:p|page|id|lang|locale|category|product|utm_[a-z_]+)$/i.test(key));
        }
        const res = await call(url.href, {
          method: 'GET', redirect: 'manual', credentials: 'omit', signal,
          headers: { accept: 'text/html, text/plain, text/markdown, text/csv' },
        });
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          await res.body?.cancel();
          const location = res.headers.get('location');
          assert(location);
          raw = new URL(location, url).href;
          continue;
        }
        const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (!res.ok || !['text/html','text/plain','text/markdown','text/csv'].includes(type) ||
          Number(res.headers.get('content-length')) > 2 * MB) {
          await res.body?.cancel();
          throw Error('Unsupported page');
        }
        let content = (await bytes(res.body, 2 * MB)).toString('utf8');
        if (type === 'text/html') {
          // An inert parser. No scripts, CSS, browser or subresource requests.
          assert(content.length <= MB && (content.match(/</g) || []).length <= 18000);
          const fragment = require('jsdom').JSDOM.fragment(content);
          for (const node of fragment.querySelectorAll('script,style,template,noscript,svg,iframe,object,form,nav,[hidden],[aria-hidden="true"]')) node.remove();
          for (const node of fragment.querySelectorAll('title,p,li,h1,h2,h3,h4,br,tr,section,div')) node.after('\n');
          content = [fragment.querySelector('meta[name="description"]')?.getAttribute('content'), fragment.textContent].join('\n');
        }
        content = content.replace(/[\x00-\x09\x0b-\x1f ]+/g, ' ').split('\n').map(s => s.trim()).filter(Boolean).join('\n');
        assert(content.length >= 20);
        return { name: url.hostname, content: content.slice(0, 16000), shortened: content.length > 16000 };
      }
      throw Error('Too many redirects');
    }
    if (action === 'download') {
      assert(!authorization);
      return download(data.url);
    }
    assert(paid && /^Bearer [\x21-\x7e]{8,4096}$/.test(authorization || ''));
    const api = async (url, body, limit = 2 * MB) => {
      const multipart = body instanceof FormData;
      const headers = { authorization };
      if (body && !multipart) headers['content-type'] = 'application/json';
      const out = await read(
        url,
        {
          method: body ? 'POST' : 'GET',
          headers,
          body: multipart ? body : JSON.stringify(body),
        },
        limit,
      );
      return JSON.parse(out.toString('utf8'));
    };
    if (action === 'search') {
      const result = await api('https://api.tavily.com/search', {
        query: data.query,
        topic: data.topic,
        days: data.days,
        max_results: data.maxResults,
        include_answer: data.includeAnswer,
      });
      return {
        answer: result.answer,
        results: result.results.map((r) => ({
          title: r.title,
          url: r.url,
          content: r.content,
          score: r.score,
        })),
      };
    }
    if (action === 'extract') {
      assert(
        Array.isArray(data.urls) &&
          data.urls.length > 0 &&
          data.urls.length <= 20,
      );
      const urls = await Promise.all(data.urls.map(publicUrl));
      const out = await api('https://api.tavily.com/extract', {
        urls,
        extract_depth: data.extractDepth,
        format: 'markdown',
        query: data.query,
      });
      return {
        results: out.results.map((r) => ({
          url: r.url,
          rawContent: r.raw_content,
        })),
        failedResults: (out.failed_results || []).map((r) => ({
          url: r.url,
          error: 'Extração indisponível.',
        })),
      };
    }
    const model = data.model;
    if (action === 'image') {
      assert(models.images.includes(model));
      const sizes = {
        '1:1': '1024x1024',
        '9:16': '1024x1536',
        '16:9': '1536x1024',
      };
      assert(Object.hasOwn(sizes, data.aspectRatio));
      const fields = {
        model,
        prompt: data.style ? data.prompt + '\n' + data.style : data.prompt,
        size: sizes[data.aspectRatio],
      };
      let body = fields,
        path = 'generations';
      if (data.mode === 'I2I') {
        const picture = await download(data.referenceImageUrl, 10 * MB);
        const { fileTypeFromBuffer } = await import('file-type');
        const f = await fileTypeFromBuffer(picture.subarray(0, 65536));
        assert(f && ['image/png', 'image/jpeg', 'image/webp'].includes(f.mime));
        body = new FormData();
        for (const [k, v] of Object.entries(fields)) body.append(k, v);
        body.append(
          'image',
          new Blob([picture], { type: f.mime }),
          'image.' + f.ext,
        );
        path = 'edits';
      } else assert(data.mode === 'T2I');
      const response = await api(
        'https://api.openai.com/v1/images/' + path,
        body,
        18 * MB,
      );
      const image = response.data?.[0];
      if (image?.b64_json) return Buffer.from(image.b64_json, 'base64');
      return download(image?.url, 10 * MB);
    }
    assert(models.videos.includes(model));
    const base = 'https://api.kie.ai/api/v1/';
    const veo = model.startsWith('veo');
    if (action === 'video') {
      assert(['T2V', 'I2V'].includes(data.mode));
      const image =
        data.mode === 'I2V' ? await publicUrl(data.referenceImageUrl) : null;
      const common = { prompt: data.prompt, aspect_ratio: data.aspectRatio };
      const body = veo
        ? {
            model,
            ...common,
            generationType: image
              ? 'FIRST_AND_LAST_FRAMES_2_VIDEO'
              : 'TEXT_2_VIDEO',
            ...(image ? { imageUrls: [image] } : {}),
          }
        : {
            model,
            input: {
              ...common,
              resolution: '720p',
              duration: 5,
              generate_audio: false,
              ...(image ? { first_frame_url: image } : {}),
            },
          };
      const result = await api(
        base + (veo ? 'veo/generate' : 'jobs/createTask'),
        body,
      );
      assert(
        [200, 201].includes(result.code) &&
          /^[a-zA-Z0-9_-]{1,150}$/.test(result.data?.taskId || ''),
      );
      return { task: result.data.taskId };
    }
    assert(action === 'status' && /^[a-zA-Z0-9_-]{1,150}$/.test(data.task));
    const info = await api(
      base +
        (veo ? 'veo/record-info' : 'jobs/recordInfo') +
        '?taskId=' +
        encodeURIComponent(data.task),
    );
    assert(info.code === 200 && info.data);
    const v = info.data;
    if (v.taskId !== undefined) assert(v.taskId === data.task);
    if (
      v.state === 'fail' ||
      v.state === 'failed' ||
      [2, 3].includes(v.successFlag)
    )
      return { status: 'failed' };
    if (v.state !== 'success' && v.successFlag !== 1)
      return { status: 'pending' };
    const result =
      typeof v.resultJson === 'string' ? JSON.parse(v.resultJson) : v;
    const urls = result.resultUrls || result.response?.resultUrls;
    const value = Array.isArray(urls)
      ? urls[0]
      : typeof urls === 'string' && urls.startsWith('[')
        ? JSON.parse(urls)[0]
        : urls;
    return { status: 'completed', url: await publicUrl(value) };
  }, 1);
}

if (require.main === module) {
  process.umask(0o077);
  try {
    const root = '../../apps/backend/dist/libraries/nestjs-libraries/src/';
    const { ssrfSafeFetch } = require(
      root + 'dtos/webhooks/ssrf.safe.dispatcher.js',
    );
    const { isSafePublicHttpsUrl } = require(
      root + 'dtos/webhooks/webhook.url.validator.js',
    );
    const { getStaticCatalog } = require(root + 'ai/ai-catalog.static.js');
    assert(
      typeof ssrfSafeFetch === 'function' &&
        typeof isSafePublicHttpsUrl === 'function',
    );
    const models = {
      images: getStaticCatalog('openai', 'IMAGE').map((m) => m.id),
      videos: getStaticCatalog('kieai', 'VIDEO').map((m) => m.id),
    };
    listen(
      '/run/mcp-providers/relay.sock',
      web({
        safe: isSafePublicHttpsUrl,
        call: ssrfSafeFetch,
        models,
        paid: process.env.MALI_MCP_PAID_TOOLS === 'true',
      }),
    );
  } catch {
    process.exit(1);
  }
}
module.exports = { web };
