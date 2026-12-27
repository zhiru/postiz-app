'use strict';

const assert = require('node:assert/strict');
const valid = (s) => typeof s === 'string' && /^[\w-]{1,90}$/.test(s);

// A reference is a lookup hint, never a capability. Both identifiers must
// resolve to exactly one target, even if the two installations reused IDs.
function indexOfShares(entries) {
  assert(Array.isArray(entries) && entries.length <= 100000);
  const index = new Map();
  for (const { from, to, org, brand, channel } of entries) {
    assert([from, to, org, brand, channel].every(valid));
    for (const key of new Set([from, to])) {
      assert(!index.has(key), 'Ambiguous post reference');
      index.set(key, { to, org, brand, channel });
    }
  }
  return index;
}

function shareTarget(url) {
  const key = /^\/p\/([\w-]{1,90})$/.exec(url.pathname)?.[1];
  if (key && url.search === '?share=true') return key;
  if (
    /^\/entrar(?:\/mali|\/google)?$/.test(url.pathname) &&
    url.searchParams.get('ir') === 'previa' &&
    url.searchParams.getAll('post').length === 1 &&
    valid(url.searchParams.get('post'))
  )
    return url.searchParams.get('post');
}

const escape = (value) =>
  String(value || '').replace(
    /[&<>"']/g,
    (ch) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        ch
      ],
  );

function page(item) {
  const status = {
    PUBLISHED: 'Publicado',
    DRAFT: 'Rascunho',
    QUEUE: 'Agendado',
    ERROR: 'Com erro',
  }[item.state];
  const files = item.media
    .map(({ path, alt, video }, i) => {
      assert(
        /^\/uploads\/(?:pilot|\d{4}\/\d{2}\/\d{2})\/[\w-]+\.(?:jpe?g|webp|gif|avif|png|mp4|mov|webm|m4v)$/i.test(
          path,
        ),
      );
      const description = escape(alt || 'Mídia ' + (i + 1));
      return (
        '<figure>' +
        (video
          ? '<video aria-label="' +
            description +
            '" controls playsinline preload="metadata" src="' +
            path +
            '"></video>'
          : '<img loading="lazy" src="' +
            path +
            '" alt="' +
            description +
            '">') +
        (item.media.length > 1
          ? '<figcaption>' +
            (i + 1) +
            ' de ' +
            item.media.length +
            '</figcaption>'
          : '') +
        '</figure>'
      );
    })
    .join('');
  return (
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Prévia · Mali Posts</title>' +
    '<link rel="stylesheet" href="/visita/guest.css"><style>' +
    'main{width:min(100% - 2rem,40rem);margin:1.5rem auto;padding:1rem;background:var(--inner);border:1px solid var(--border);border-radius:16px}' +
    'figure{margin:1rem 0}img,video{display:block;width:100%;max-height:76vh;object-fit:contain}p,h1{overflow-wrap:anywhere;white-space:pre-wrap}h1{font-size:1.25rem}small,figcaption{color:var(--muted)}' +
    '</style></head><body><main><small>Mali Posts · Prévia para leitura</small>' +
    '<h1>' +
    escape(item.title || item.channelName) +
    '</h1><p>' +
    escape(item.channelName) +
    ' · ' +
    escape(status) +
    '</p>' +
    files +
    (item.unavailable || !item.media.length
      ? '<p>Não há mídia local disponível para esta prévia.</p>'
      : '') +
    '<p>' +
    escape(item.caption) +
    '</p></main></body></html>'
  );
}

async function preview(key, index, session, active, call = fetch) {
  if (!valid(key) || !session?.jwt) return;
  const ref = index.get(key);
  const brand = ref?.brand || active;
  if (!valid(brand)) return;
  const response = await call(
    'http://backend:3000/studio/shared/' + (ref?.to || key),
    {
      headers: {
        cookie: 'auth=' + session.jwt + '; showprofile=' + brand,
        showprofile: brand,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    },
  );
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status >= 500) throw Error('Preview unavailable');
    return;
  }
  const p = await response.json();
  if (
    p.id !== (ref?.to || key) ||
    p.brand !== brand ||
    (ref && (p.org !== ref.org || p.channel !== ref.channel))
  )
    return;
  return page(p);
}

module.exports = { indexOfShares, preview, shareTarget };
