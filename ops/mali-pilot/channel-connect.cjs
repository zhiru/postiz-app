'use strict';
// The gateway sees the browser session, never a provider secret or token.
const { request } = require('node:http');
const { randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { bytes } = require('./studio-outlet.cjs');
const origin = 'https://posts.grupomali.com.br';
const endpoints = {
  instagram: 'https://www.facebook.com/v25.0/dialog/oauth',
  youtube: 'https://accounts.google.com/o/oauth2/v2/auth',
  gmb: 'https://accounts.google.com/o/oauth2/v2/auth',
  x: 'https://x.com/i/oauth2/authorize',
};
const names = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  gmb: 'Perfil da Empresa no Google',
  x: 'X',
};
const opaque = () => randomBytes(32).toString('hex');
const redirectUri = (provider) => origin + '/integrations/social/' + provider;
const key = (s) => typeof s === 'string' && /^[\w-]{1,90}$/.test(s);
const escape = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

function ask(action, input) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: '/run/reconnect/oauth.sock',
        path: '/' + action,
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(45000),
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume();
          return reject(Error('reconnect-denied'));
        }
        bytes(response, 16384)
          .then((data) => JSON.parse(data.toString()))
          .then(resolve, reject);
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(input));
  });
}

async function authority(session, profile, channel) {
  const response = await fetch(
    'http://backend:3000/studio/connection/' + channel,
    {
      headers: {
        cookie: 'auth=' + session.jwt + '; showprofile=' + profile,
        showprofile: profile,
      },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    return;
  }
  const a = await response.json();
  if (
    a.profile === profile &&
    a.channel === channel &&
    key(a.org) &&
    key(a.operator) &&
    Object.hasOwn(endpoints, a.provider)
  )
    return a;
}

function page(
  title,
  message,
  href = '/marca/canais',
  action = 'Voltar aos canais',
) {
  return (
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Conexões · Mali Posts</title>' +
    '<link rel="stylesheet" href="/visita/guest.css"><style>' +
    'main{width:min(100% - 2rem,32rem);margin:8vh auto;padding:1.5rem;background:var(--inner);border-radius:16px}' +
    'h1{font-size:1.4rem}p{overflow-wrap:anywhere;line-height:1.5}a{display:inline-flex;align-items:center;min-height:44px;padding:.7rem 1rem;background:var(--brand);color:var(--onBrand);border-radius:12px;gap:.5rem;text-decoration:none}' +
    'a:focus-visible{outline:3px solid var(--brand);outline-offset:4px}</style></head><body>' +
    '<main><small>Mali Posts · Conexões</small><h1>' +
    escape(title) +
    '</h1><p>' +
    escape(message) +
    '</p>' +
    '<a rel="noreferrer" href="' +
    escape(href) +
    '"><svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2"/></svg>' +
    escape(action) +
    '</a></main></body></html>'
  );
}

function connections(remote = ask, verify = authority, clock = Date.now) {
  const pending = new Map();
  return async (req, res, url, session, { send, redirect }) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'",
    );
    const show = (status, ...args) =>
      send(res, status, page(...args), 'text/html; charset=utf-8');
    const deny = () =>
      show(
        410,
        'Reconexão indisponível',
        'Volte à marca e inicie uma nova solicitação com um administrador.',
      );
    const now = clock();
    for (const [k, item] of pending) if (item.until <= now) pending.delete(k);
    if (
      !session ||
      url.origin !== origin ||
      req.url !== url.pathname + url.search
    )
      return deny();
    try {
      const start = /^\/reconectar\/([\w-]{1,90})\/([\w-]{1,90})$/.exec(
        url.pathname,
      );
      if (start) {
        if (
          req.method !== 'POST' ||
          req.headers.origin !== origin ||
          url.search ||
          pending.size >= 128 ||
          req.headers['transfer-encoding'] ||
          Number(req.headers['content-length'] || 0) !== 0
        )
          return deny();
        const binding = await verify(session, start[1], start[2]);
        if (!binding) return deny();
        const id = opaque(),
          until = now + 300000;
        pending.set(id, { binding, session, until, step: 'offer' });
        return redirect(res, '/integrations/connect/mali_' + id);
      }
      if (req.method !== 'GET') return deny();
      const ticket = /^\/integrations\/connect\/mali_([a-f0-9]{64})$/.exec(
        url.pathname,
      );
      const finish = /^\/integrations\/social\/(instagram|youtube|gmb|x)$/.exec(
        url.pathname,
      );
      const q = url.searchParams;
      if (
        !(ticket && !url.search) &&
        !(finish && q.getAll('state').length === 1)
      )
        return deny();
      const state = ticket?.[1] || q.get('state');
      const entry = pending.get(state);
      if (
        !entry ||
        session !== entry.session ||
        entry.step !== (ticket ? 'offer' : 'callback')
      )
        return deny();
      pending.delete(state);
      const { binding, until } = entry;
      if (
        finish &&
        (binding.provider !== finish[1] ||
          q.has('error') ||
          q.has('access_token') ||
          q.getAll('code').length !== 1 ||
          !/^[\x21-\x7e]{1,4096}$/.test(q.get('code')) ||
          (q.has('iss') &&
            (!['youtube', 'gmb'].includes(binding.provider) ||
              q.getAll('iss').length !== 1 ||
              q.get('iss') !== 'https://accounts.google.com')))
      )
        return deny();
      const current = await verify(session, binding.profile, binding.channel);
      if (!isDeepStrictEqual(current, binding) || clock() >= until)
        return deny();
      if (ticket) {
        const challenge = 'mali_' + opaque();
        const reply = await remote('begin', { binding, state: challenge });
        const url = new URL(reply.url);
        if (
          url.origin + url.pathname !== endpoints[binding.provider] ||
          url.username ||
          url.password ||
          url.hash ||
          url.searchParams.get('state') !== challenge ||
          url.searchParams.get('redirect_uri') !== redirectUri(binding.provider)
        )
          return deny();
        pending.set(challenge, { binding, session, until, step: 'callback' });
        return show(
          200,
          'Reconectar ' + names[binding.provider],
          'Confira a conta ' +
            reply.label +
            ' no provedor. O acesso atual continua igual até a conferência da equipe.',
          url.href,
          'Continuar no provedor',
        );
      }
      const result = await remote('finish', {
        state,
        binding,
        code: q.get('code'),
      });
      if (result?.staged !== true) return deny();
      return show(
        200,
        'Conta conferida',
        'A nova autorização aguarda revisão. O acesso atual foi preservado.',
      );
    } catch {
      return show(
        503,
        'Conferência pendente',
        'Não foi possível confirmar a nova autorização. Consulte a equipe antes de repetir.',
      );
    }
  };
}
module.exports = { connections, origin, endpoints, redirectUri, key };
