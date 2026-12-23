'use strict';
// First-party, public OIDC client. The gateway owns browser challenges, the
// isolated reader does the code exchange. Neither accepts a caller-supplied URL.
const { createHash, createPublicKey, randomBytes } = require('node:crypto');
const issuer = 'https://login.grupomali.com.br/';
const client = 'mali-posts';
const origin = 'https://posts.grupomali.com.br';
const callback = '/entrar/mali/retorno';
const browserCookie = '__Host-pilot-mali';
const random = () => randomBytes(32).toString('base64url');
const proof = (v) => typeof v === 'string' && /^[\w-]{43}$/.test(v);
const validCode = (v) => typeof v === 'string' && /^[\w.~-]{20,8192}$/.test(v);
const endpoint = new URL(issuer).origin;
const redirectUri = origin + callback;
function challenges(clock = Date.now) {
  const pending = new Map();
  function begin(current, target, query) {
    const now = clock();
    for (const [state, request] of pending)
      if (request.until <= now) pending.delete(state);
    if (pending.size >= 256) return null;
    const state = random(), nonce = random(), verifier = random();
    const browser = proof(current) ? current : random();
    pending.set(state, { browser, verifier, nonce, target, query, until: now + 300000 });
    const params = new URLSearchParams({
      client_id: client, response_type: 'code', response_mode: 'form_post',
      scope: 'openid email', redirect_uri: redirectUri, state, nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    return { browser, location: issuer + 'connect/authorize?' + params };
  }
  function consume(browser, params) {
    const state = params.get('state');
    const entry = pending.get(state);
    if (params.getAll('state').length !== 1 || !entry || entry.browser !== browser) return null;
    pending.delete(state);
    const code = params.get('code');
    if (entry.until <= clock() || params.getAll('iss').length > 1 ||
        (params.has('iss') && params.get('iss') !== issuer)) return null;
    if (params.has('error') && !params.has('code')) return { query: entry.query };
    if (params.has('error') || !validCode(code) || params.getAll('code').length !== 1) return null;
    return { target: entry.target, query: entry.query,
      proof: { code, nonce: entry.nonce, verifier: entry.verifier } };
  }
  return { begin, consume };
}

async function exchange(data, call = fetch) {
  const { code, nonce, verifier } = data || {};
  if (!validCode(code) || !proof(nonce) || !proof(verifier)) return null;
  const jwt = require('jsonwebtoken');
  const signal = AbortSignal.timeout(9500);
  async function read(path, options) {
    const res = await call(issuer + path, { ...options, redirect: 'error', signal });
    if (res.status !== 200) {
      await res.body?.cancel();
      return null;
    }
    const parts = [];
    let bytes = 0;
    for await (const chunk of res.body) {
      if ((bytes += chunk.length) > 65536) return null;
      parts.push(chunk);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  }
  const tokens = await read('connect/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: client, code,
      code_verifier: verifier, redirect_uri: redirectUri,
    }),
  });
  if (typeof tokens?.id_token !== 'string' || typeof tokens?.access_token !== 'string' ||
      !tokens.access_token || tokens.token_type?.toLowerCase() !== 'bearer') return null;
  // The untrusted header only selects one public signing key from the pinned issuer.
  const header = jwt.decode(tokens.id_token, { complete: true })?.header;
  if (header?.alg !== 'RS256' || !header.kid || header.crit) return null;
  const jwks = await read('.well-known/openid-configuration/jwks');
  const keys = jwks?.keys?.filter((k) => k.kid === header.kid &&
    k.alg === 'RS256' && k.use === 'sig' && k.kty === 'RSA');
  if (keys?.length !== 1) return null;
  const key = createPublicKey({ key: keys[0], format: 'jwk' });
  const id = jwt.verify(tokens.id_token, key, {
    algorithms: ['RS256'], issuer, audience: client, maxAge: '5m',
  });
  if (id.aud !== client || (id.azp !== undefined && id.azp !== client) ||
      !Number.isInteger(id.iat) || id.iat > Math.floor(Date.now()/1000) + 30 ||
      !Number.isInteger(id.exp) || id.nonce !== nonce || typeof id.sub !== 'string' ||
      !/^[\w-]{1,128}$/.test(id.sub)) return null;
  const info = await read('connect/userinfo', {
    headers: { Authorization: 'Bearer ' + tokens.access_token },
  });
  if (info?.sub !== id.sub || info.email_verified !== true ||
      typeof info.email !== 'string' || info.email.length > 254 ||
      !/^[^\s@]+@[^\s@]+$/.test(info.email) ||
      (id.email !== undefined && id.email !== info.email)) return null;
  return { sub: id.sub, email: info.email.toLowerCase() };
}
module.exports = { challenges, exchange, browserCookie, origin, endpoint, callback };
