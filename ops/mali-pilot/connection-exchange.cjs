'use strict';

// New authorizations are candidates. This process cannot read or update the
// production channel vaults, run workers, post, send messages or renew a grant.
const fs = require('node:fs');
const { createHash, randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const assert = require('node:assert/strict');
const { endpoints, redirectUri, key } = require('./channel-connect.cjs');
const { bytes, server, listen } = require('./studio-outlet.cjs');
const { seal } = require('./provision-stories.cjs');
const graph = 'https://graph.facebook.com/v25.0/';
const google = 'https://www.googleapis.com/auth/';
const scopes = {
  instagram: [
    'instagram_basic',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
    'instagram_manage_insights',
    'instagram_manage_comments',
    'instagram_content_publish',
    'pages_manage_metadata',
    'instagram_manage_messages',
  ],
  youtube: [google + 'youtube.readonly'],
  gmb: [google + 'userinfo.profile', google + 'business.manage'],
  x: ['users.read', 'tweet.read', 'offline.access'],
};
const numeric = (s) => typeof s === 'string' && /^[1-9]\d{4,29}$/.test(s);
const opaque = (s) => typeof s === 'string' && /^mali_[a-f0-9]{64}$/.test(s);
const secret = (s) => typeof s === 'string' && /^[\x21-\x7e]{8,16384}$/.test(s);

function client(call) {
  return async (url, auth, form) => {
    const reply = await call(url, {
      method: form ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        accept: 'application/json',
        ...(auth && { authorization: auth }),
        ...(form && { 'content-type': 'application/x-www-form-urlencoded' }),
      },
      ...(form && { body: new URLSearchParams(form) }),
    });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw Error('external-refusal');
    }
    const value = JSON.parse(
      (await bytes(reply.body, 2 * 1024 * 1024)).toString(),
    );
    assert(value && !value.error);
    return value;
  };
}

function eligible(policy, b) {
  assert(
    b &&
      [b.org, b.profile, b.channel, b.operator].every(key) &&
      Object.hasOwn(scopes, b.provider),
  );
  const candidates = policy.accounts.filter(
    (a) =>
      a.org === b.org &&
      a.profile === b.profile &&
      a.channel === b.channel &&
      a.provider === b.provider,
  );
  const [a] = candidates;
  assert(
    candidates.length === 1 &&
      Array.isArray(a.operators) &&
      a.operators.includes(b.operator),
  );
  assert(
    policy.accounts.filter(
      (x) => x.provider === a.provider && x.subject === a.subject,
    ).length === 1,
  );
  assert(
    typeof a.label === 'string' && a.label.length > 0 && a.label.length <= 120,
  );
  assert(
    key(a.subject) &&
      (a.provider !== 'instagram' || (numeric(a.pageId) && numeric(a.subject))),
  );
  assert(a.provider !== 'x' || a.allowMeteredRead === true);
  assert(a.provider !== 'gmb' || numeric(a.location));
  const config = policy.clients[b.provider];
  assert(
    secret(config.clientSecret) &&
      typeof config.clientId === 'string' &&
      /^[\w.-]{4,256}$/.test(config.clientId),
  );
  return { a, config };
}

async function identify(ask, a, token) {
  const auth = 'Bearer ' + token;
  if (a.provider === 'instagram') {
    const permissions = await ask(graph + 'me/permissions', auth);
    assert(
      scopes.instagram.every((name) =>
        permissions.data.some(
          (p) => p.permission === name && p.status === 'granted',
        ),
      ),
    );
    // Only the preapproved Page/IG pair. Don't export a list of a user's Pages.
    const page = await ask(
      graph +
        a.pageId +
        '?fields=id,access_token,instagram_business_account{id,username}',
      auth,
    );
    assert(
      page.id === a.pageId &&
        secret(page.access_token) &&
        page.instagram_business_account?.id === a.subject &&
        typeof a.username === 'string' &&
        page.instagram_business_account.username?.toLowerCase() ===
          a.username.toLowerCase(),
    );
    return { page: page.access_token, pageId: a.pageId };
  }
  if (a.provider === 'youtube') {
    const rows = await ask(
      'https://youtube.googleapis.com/youtube/v3/channels?part=id&mine=true',
      auth,
    );
    assert(rows.items?.length === 1 && rows.items[0].id === a.subject);
  } else if (a.provider === 'gmb') {
    const user = await ask(
      'https://www.googleapis.com/oauth2/v2/userinfo?fields=id',
      auth,
    );
    assert(user.id === a.subject);
    const name = 'locations/' + a.location;
    const location = await ask(
      'https://mybusinessbusinessinformation.googleapis.com/v1/' +
        name +
        '?readMask=name',
      auth,
    );
    assert(location.name === name);
    return { location: a.location };
  } else {
    assert(a.provider === 'x' && a.allowMeteredRead === true);
    const user = await ask('https://api.x.com/2/users/me', auth);
    assert(user.data?.id === a.subject);
  }
  return {};
}

function handler(policy, save, call = fetch, clock = Date.now) {
  const pending = new Map(),
    ask = client(call);
  return async (action, { binding, state, code }, credential) => {
    assert(!credential && opaque(state));
    const { a, config } = eligible(policy, binding);
    const p = a.provider,
      now = clock(),
      meta = p === 'instagram',
      x = p === 'x';
    const google = p === 'youtube' || p === 'gmb';
    for (const [k, record] of pending)
      if (record.until <= now) pending.delete(k);
    const redirect_uri = redirectUri(p);
    const client_id = config.clientId;
    if (action === 'begin') {
      assert(pending.size < 128 && !pending.has(state) && !code);
      const verifier = randomBytes(48).toString('base64url');
      const url =
        endpoints[p] +
        '?' +
        new URLSearchParams({
          state,
          client_id,
          redirect_uri,
          response_type: 'code',
          scope: scopes[p].join(meta ? ',' : ' '),
          ...(google && { access_type: 'offline', prompt: 'consent' }),
          ...(!meta && {
            code_challenge_method: 'S256',
            code_challenge: createHash('sha256')
              .update(verifier)
              .digest('base64url'),
          }),
        });
      pending.set(state, {
        binding: structuredClone(binding),
        verifier,
        until: now + 300000,
      });
      return { url, label: a.label };
    }
    assert(action === 'finish');
    const entry = pending.get(state);
    assert(entry && isDeepStrictEqual(entry.binding, binding));
    pending.delete(state);
    assert(typeof code === 'string' && /^[\x21-\x7e]{1,4096}$/.test(code));
    const uri = meta
      ? graph + 'oauth/access_token'
      : x
        ? 'https://api.x.com/2/oauth2/token'
        : 'https://oauth2.googleapis.com/token';
    const auth = x
      ? 'Basic ' +
        Buffer.from(client_id + ':' + config.clientSecret).toString('base64')
      : undefined;
    let grant = await ask(uri, auth, {
      code,
      redirect_uri,
      client_id,
      grant_type: 'authorization_code',
      ...(!x && { client_secret: config.clientSecret }),
      ...(!meta && { code_verifier: entry.verifier }),
    });
    // Use only the newly approved short-lived code result. This process has
    // no access to any existing channel token or refresh grant.
    if (meta) {
      assert(secret(grant.access_token));
      grant = await ask(uri, undefined, {
        grant_type: 'fb_exchange_token',
        client_id,
        client_secret: config.clientSecret,
        fb_exchange_token: grant.access_token,
      });
    }
    assert(
      secret(grant.access_token) &&
        grant.token_type?.toLowerCase() === 'bearer' &&
        Number.isSafeInteger(grant.expires_in) &&
        grant.expires_in > 60 &&
        grant.expires_in < 31536000,
    );
    if (!meta) {
      const approved = new Set(grant.scope?.split(' '));
      assert(
        secret(grant.refresh_token) && scopes[p].every((s) => approved.has(s)),
      );
    }
    const info = await identify(ask, a, grant.access_token);
    const candidate = {
      binding,
      subject: a.subject,
      app: client_id,
      issuedAt: now,
      expiresAt: now + grant.expires_in * 1000,
      token: grant.access_token,
      ...(!meta && { refresh: grant.refresh_token }),
      ...info,
    };
    await save(candidate);
    return { staged: true };
  };
}

if (require.main === module) {
  process.umask(0o077);
  try {
    assert(process.env.MALI_CHANNEL_RECONNECT === 'true');
    const key = fs.readFileSync('/run/private/candidate-key');
    const policy = JSON.parse(
      fs.readFileSync('/run/private/providers.json', 'utf8'),
    );
    assert(key.length === 32);
    const save = (candidate) => {
      const [, bytes] = seal(candidate, key, 'studio/reconnect/v1');
      const id = createHash('sha256').update(bytes).digest('hex');
      fs.writeFileSync('/run/candidates/' + id + '.bin', bytes, {
        mode: 0o600,
        flag: 'wx',
        flush: true,
      });
    };
    listen('/run/reconnect/oauth.sock', server(handler(policy, save), 2));
  } catch {
    process.exitCode = 1;
  }
}
module.exports = { handler, scopes, eligible };
