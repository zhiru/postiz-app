'use strict';
// Isolated account reader. No database, queues, web listener or caller-supplied URLs.
const { createDecipheriv } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const assert = require('node:assert/strict');
const { TwitterApi } = require('twitter-api-v2');
const socketPath = '/run/connection-read/reader.sock';
const component = /^[a-z0-9_-]{1,90}$/i;
const numberId = /^[0-9]{5,28}$/;
const result = (state, stats = {}) => ({ state, ...stats });
const numeric = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
const count = (n) =>
  typeof n === 'string' && /^\d+$/.test(n) ? numeric(Number(n)) : numeric(n);
const error = (status) =>
  status === 401
    ? 'reconnect'
    : status === 403
      ? 'forbidden'
      : status === 429
        ? 'wait'
        : 'unavailable';
const meta = 'https://graph.facebook.com/v25.0/';
const google = 'https://oauth2.googleapis.com/token';
const nt = 'https://chat.neuraltalk.com.br/api/v1/';
class ReadError extends Error {}
async function request(url, headers, body, classify) {
  assert(!body || url === google);
  const reply = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    method: body ? 'POST' : 'GET',
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  });
  if (
    (reply.status === 429 && !url.startsWith('https://mybusiness')) ||
    (!classify && (reply.status === 401 || reply.status === 403))
  ) {
    await reply.body?.cancel().catch(() => {});
    throw new ReadError(error(reply.status));
  }
  const parts = [];
  let size = 0;
  for await (const part of reply.body) {
    size += part.byteLength;
    if (size > 2 * 1024 * 1024) throw new ReadError('unavailable');
    parts.push(part);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new ReadError(error(reply.status));
  }

  if (!reply.ok) {
    if (reply.status === 429 && Array.isArray(data?.error?.details) &&
        data.error.details.some((d) => d?.reason === 'RATE_LIMIT_EXCEEDED' &&
          String(d.metadata?.quota_limit_value) === '0')) throw new ReadError('approval');
    if (classify)
      throw new ReadError(classify(data?.error?.code) || error(reply.status));
    if (data?.error === 'invalid_grant' || data?.error?.code === 190)
      throw new ReadError('reconnect');
    if ([4, 17, 32, 613].includes(data?.error?.code))
      throw new ReadError('wait');
    throw new ReadError(error(reply.status));
  }
  return data;
}
const bearer = (token) => ({ Authorization: 'Bearer ' + token });
async function access(a, call) {
  // Only the Google access grant is renewable. Do not replace shared grants.
  const data = await call(
    google,
    { 'Content-Type': 'application/x-www-form-urlencoded' },
    new URLSearchParams({
      client_id: a.clientId,
      client_secret: a.clientSecret,
      grant_type: 'refresh_token',
      refresh_token: a.refresh,
    }),
  );
  if (
    !data.access_token ||
    data.token_type !== 'Bearer' ||
    (data.refresh_token && data.refresh_token !== a.refresh)
  )
    throw new ReadError('reconnect');
  return bearer(data.access_token);
}
const providers = {
  async instagram(a, call) {
    assert(numberId.test(a.subject) && a.username);
    const data = await call(
      meta +
        a.subject +
        '?fields=id,username,media_count,followers_count,media.limit(1)%7Btimestamp%7D',
      bearer(a.token),
    );
    if (
      data.id !== a.subject ||
      data.username?.toLowerCase() !== a.username.toLowerCase()
    )
      return result('mismatch');
    if (!Array.isArray(data.media?.data)) return result('forbidden');
    const latest = Date.parse(data.media.data[0]?.timestamp);
    return result('ok', {
      publications: count(data.media_count),
      audience: count(data.followers_count),
      latest: Number.isFinite(latest)
        ? new Date(latest).toISOString()
        : undefined,
    });
  },
  async facebookSetup(a, call) {
    const data = await call(meta + 'me?fields=id', bearer(a.token));
    return result(data.id === a.subject ? 'setup' : 'mismatch');
  },
  async youtube(a, call) {
    const auth = await access(a, call);
    const data = await call(
      'https://youtube.googleapis.com/youtube/v3/channels?part=id,statistics&mine=true',
      auth,
    );
    const item = data.items?.find((row) => row.id === a.subject);
    if (!item) return result('mismatch');
    const stats = item.statistics || {};
    return result('ok', {
      publications: count(stats.videoCount),
      audience: stats.hiddenSubscriberCount
        ? undefined
        : count(stats.subscriberCount),
    });
  },
  async tiktok(a, call, now) {
    // Sandbox access only. Shared refresh grants must never enter this service.
    if (!a.token || !Number.isSafeInteger(a.expiresAt) || a.expiresAt <= now())
      return result('reconnect');
    assert(
      typeof a.subject === 'string' &&
        a.subject &&
        typeof a.username === 'string' &&
        a.username,
    );
    // Both invalid tokens and missing permissions use HTTP 401.
    const classify = (code) => {
      if (code === 'access_token_invalid') return 'reconnect';
      if (code === 'scope_not_authorized') return 'forbidden';
      if (code === 'rate_limit_exceeded') return 'wait';
    };
    const data = await call(
      'https://open.tiktokapis.com/v2/user/info/?fields=open_id,username,video_count,follower_count',
      bearer(a.token),
      undefined,
      classify,
    );
    if (a.expiresAt <= now()) return result('reconnect');
    const code = data.error?.code;
    if (code !== 'ok') return result(classify(code) || 'unavailable');
    const user = data.data?.user;
    if (
      user?.open_id !== a.subject ||
      user.username?.toLowerCase() !== a.username.toLowerCase()
    )
      return result('mismatch');
    const publications = numeric(user.video_count);
    const audience = numeric(user.follower_count);
    if (publications === undefined || audience === undefined)
      return result('forbidden');
    return result('ok', { publications, audience });
  },
  async googleSetup(a, call) {
    assert(
      typeof a.subject === 'string' &&
        a.subject &&
        (a.location === undefined ||
          (typeof a.location === 'string' && numberId.test(a.location))),
    );
    const auth = await access(a, call);
    const data = await call(
      'https://www.googleapis.com/oauth2/v2/userinfo?fields=id',
      auth,
    );
    if (a.subject !== data.id) return result('mismatch');
    if (a.location) {
      const name = 'locations/' + a.location;
      const location = await call(
        'https://mybusinessbusinessinformation.googleapis.com/v1/' +
          name +
          '?readMask=name',
        auth,
      );
      return result(location.name === name ? 'ok' : 'mismatch');
    }
    // A Google identity alone does not guarantee Business Profile access.
    await call(
      'https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=1&fields=accounts%28name%29',
      auth,
    );
    return result('setup');
  },
  async neuraltalk(a, call) {
    assert(component.test(a.account) && /^[1-9]\d*$/.test(a.inbox));
    const headers = { api_access_token: a.token };
    const profile = await call(nt + 'profile', headers);
    if (
      !profile.accounts?.some(
        (x) => String(x.uuid || x.id) === a.account && x.status === 'active',
      )
    )
      return result('forbidden');
    const list = await call(nt + 'accounts/' + a.account + '/inboxes', headers);
    return result(
      list.payload?.some((x) => String(x.id) === a.inbox) ? 'ok' : 'forbidden',
    );
  },
  async x(a, call) {
    if (a.authorization === 'oauth2') {
      const { data } = await call(
        'https://api.x.com/2/users/me?user.fields=public_metrics',
        bearer(a.token),
      );
      if (data?.id !== a.subject) return result('mismatch');
      return result('ok', {
        publications: count(data.public_metrics?.tweet_count),
        audience: count(data.public_metrics?.followers_count),
      });
    }
    const client = new TwitterApi({
      appKey: a.clientId,
      appSecret: a.clientSecret,
      accessToken: a.token,
      accessSecret: a.secret,
    });
    try {
      const { data } = await client.v2.get(
        'users/me',
        { 'user.fields': 'public_metrics' },
        { timeout: 8500 },
      );
      if (data?.id !== a.subject) return result('mismatch');
      return result('ok', {
        publications: count(data.public_metrics?.tweet_count),
        audience: count(data.public_metrics?.followers_count),
      });
    } catch (e) {
      return result(e?.code === 402 ? 'insufficient' : error(e?.code));
    }
  },
  async expired() {
    return result('reconnect');
  },
};
function reader(accounts, call = request, clock = Date.now) {
  const directory = new Map(),
    cache = new Map();
  for (const row of accounts) {
    assert(
      [row.org, row.profile, row.channel].every(
        (x) => typeof x === 'string' && component.test(x),
      ),
    );
    assert(Object.hasOwn(providers, row.provider));
    const path = '/v1/' + [row.org, row.profile, row.channel].join('/');
    assert(!directory.has(path));
    directory.set(path, row);
  }
  return function read(path, acceptCost) {
    const account = directory.get(path);
    if (!account) return null;
    const charged = account.provider === 'x';
    const previous = cache.get(path);
    if (previous?.until > clock()) return previous.pending;
    if (charged && !acceptCost) return Promise.resolve(result('credit'));
    const next = { until: Infinity };
    next.pending = Promise.resolve()
      .then(() => providers[account.provider](account, call, clock))
      .catch((e) => result(e instanceof ReadError ? e.message : 'unavailable'))
      .then((data) => {
        const when = clock();
        next.until =
          when + (charged ? 86400000 : data.state === 'approval' ? 3600000 : data.state === 'wait' ? 900000 : 120000);
        if (Number.isSafeInteger(account.expiresAt) && data.state === 'ok')
          next.until = Math.min(next.until, account.expiresAt);
        return { ...data, checkedAt: new Date(when).toISOString() };
      });
    cache.set(path, next);
    return next.pending;
  };
}
function unseal(key, blob, purpose = 'pilot/read/v1') {
  assert(key.length === 32 && blob.length > 28);
  const cipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  cipher.setAAD(Buffer.from(purpose));
  cipher.setAuthTag(blob.subarray(-16));
  return JSON.parse(
    Buffer.concat([cipher.update(blob.subarray(12, -16)), cipher.final()]),
  );
}
// Only the scoped reader can reach the previous OAuth authority. Validate
// revocation against its documented read endpoint, never a supplied URL.
function grantReader(origin, call = fetch) {
  if (!origin) return;
  assert(origin.startsWith('https://') && new URL(origin).origin === origin);
  return async (authorization) => {
    if (!/^Bearer pos_[a-zA-Z0-9]{40}$/.test(authorization || '')) return false;
    const reply = await call(origin + '/api/public/v1/is-connected', {
      headers: { authorization, accept: 'application/json' },
      signal: AbortSignal.timeout(7000),
      redirect: 'error',
    });
    if (reply.status !== 200 || !reply.headers.get('content-type')?.includes('application/json')) {
      await reply.body?.cancel();
      return false;
    }
    return (await reply.json()).connected === true;
  };
}

function serve(read, certificates, exchange, checkGrant) {
  return http.createServer(
    { requestTimeout: 20000, headersTimeout: 5000, maxHeaderSize: 2048 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (exchange && req.method === 'POST' && req.url === '/identity/exchange') {
        const size = Number(req.headers['content-length']);
        if (req.headers['content-type'] !== 'application/json' || req.headers['transfer-encoding'] ||
            !Number.isSafeInteger(size) || size < 1 || size > 10000) return res.writeHead(400).end();
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const info = await exchange(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          if (!info) return res.writeHead(401).end();
          return res.writeHead(200, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ sub: info.sub, email: info.email }));
        } catch {
          return res.writeHead(503).end();
        }
      }
      if (
        req.method !== 'GET' ||
        req.headers['content-length'] ||
        req.headers['transfer-encoding']
      )
        return res.writeHead(405).end();
      if (req.url === '/ready') return res.writeHead(204).end();
      if (checkGrant && req.url === '/oauth/active') {
        try {
          return res.writeHead(await checkGrant(req.headers.authorization) ? 204 : 401).end();
        } catch {
          return res.writeHead(503).end();
        }
      }
      try {
        if (certificates && req.url === '/public/google-certs') {
          const keys = await certificates();
          return res.writeHead(200, { 'Content-Type': 'application/json' })
            .end(JSON.stringify(keys));
        }
        const data = await read(req.url, req.headers['x-allow-cost'] === '1');
        if (!data) return res.writeHead(404).end();
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify(data));
      } catch {
        res.writeHead(503).end();
      }
    },
  );
}
if (require.main === module) {
  try {
    process.umask(0o077);
    const accounts = unseal(
      fs.readFileSync('/run/read-key'),
      fs.readFileSync('/run/read-accounts'),
    );
    let certificates;
    if (process.env.PILOT_GOOGLE_CERTS === 'true') {
      // The library fetches Google's fixed public endpoint and honors its cache TTL.
      const { OAuth2Client } = require('google-auth-library');
      const client = new OAuth2Client();
      certificates = async () => (await client.getFederatedSignonCertsAsync()).certs;
    }
    const exchange = process.env.PILOT_MALI_SSO === 'true' ? require('./sso.cjs').exchange : undefined;
    const server = serve(reader(accounts), certificates, exchange, grantReader(process.env.MALI_MCP_LEGACY_ORIGIN));
    const old = fs.lstatSync(socketPath, { throwIfNoEntry: false });
    if (old) {
      assert(old.isSocket() && old.uid === process.getuid());
      fs.unlinkSync(socketPath);
    }
    server.on('error', () => process.exit(1));
    server.listen(socketPath);
  } catch {
    process.exit(1);
  }
}
module.exports = { reader, serve, unseal, grantReader };
