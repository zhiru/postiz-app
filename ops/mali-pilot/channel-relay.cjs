'use strict';

// No TCP listener, database or arbitrary upstream URLs. The API and workflow
// worker mount different sockets. Only the worker may deliver a reply/message.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createServer } = require('node:http');
const { unseal } = require('./reader.cjs');
const graph = 'https://graph.facebook.com/v25.0/';
const inboxOrigin = 'https://chat.neuraltalk.com.br';
const numeric = (v) => /^[1-9][0-9]{0,29}$/.test(String(v));
const maxJSON = 4 * 1024 * 1024;
const maxUpload = 51 * 1024 * 1024;

function check(ok) {
  if (!ok)
    throw Object.assign(Error('Unexpected channel request'), { status: 403 });
}

async function bytes(stream, limit) {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    check(size <= limit);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function json(body) {
  check(body.headers['content-type'] === 'application/json');
  const value = JSON.parse((await bytes(body, 65536)).toString('utf8'));
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}

function client(call) {
  return async (url, headers, body, type = 'application/json') => {
    const response = await call(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(body ? 115000 : 22000),
      method: body ? 'POST' : 'GET',
      headers: body ? { ...headers, 'content-type': type } : headers,
      ...(body && { body, duplex: 'half' }),
    });
    // Do not forward upstream diagnostics, credentials, pagination URLs or cookies.
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw Object.assign(Error('Upstream unavailable'), {
        status: response.status >= 400 ? response.status : 502,
      });
    }
    const data = JSON.parse(
      (await bytes(response.body, maxJSON)).toString('utf8'),
    );
    if (!data || data.error) throw Error('Unavailable');
    return data;
  };
}

const mediaFields =
  'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp';
const select = (obj, fields) =>
  Object.fromEntries(fields.map((key) => [key, obj[key]]));

async function instagram(a, req, url, call, signing) {
  const route = /^\/ig\/(me|[1-9][0-9]{0,29})\/([a-z]+)$/.exec(url.pathname);
  check(route && a.provider === 'instagram');
  const [, id, action] = route;
  const read = req.method === 'GET';
  const page = (path, body) =>
    call(graph + path, { authorization: 'Bearer ' + a.page }, body);
  const user = (path) =>
    call(graph + path, { authorization: 'Bearer ' + a.token });
  if (read && id === a.subject && action === 'subscription') {
    // Facebook Login installs messaging on the Page, but subscribes to
    // Instagram comments at the app level. Check the same app in both places.
    const result = await page('me/subscribed_apps?fields=id,subscribed_fields');
    const installed = result.data?.some(
      (app) => app.id === a.app && app.subscribed_fields?.includes('messages'),
    );
    if (!installed)
      return { subscribed: false, comments: false, messages: false };
    const apps = await call(graph + a.app + '/subscriptions', {
      authorization: 'Bearer ' + a.app + '|' + signing(),
    });
    const current = apps.data?.find(
      (s) => s.object === 'instagram' && s.active === true,
    );
    const fields = new Set(current?.fields?.map((f) => f.name));
    return {
      subscribed: fields.has('messages'),
      messages: fields.has('messages'),
      comments: fields.has('comments'),
    };
  }
  if (read && id === a.subject && ['stories', 'media'].includes(action)) {
    const limit = url.searchParams.get('limit') || '25';
    const after = url.searchParams.get('after');
    check(
      numeric(limit) &&
        Number(limit) <= 100 &&
        (!after || after.length <= 2048),
    );
    const q = new URLSearchParams({
      limit,
      fields: mediaFields,
      ...(after && { after }),
    });
    const list = await user(id + '/' + action + '?' + q);
    if (!Array.isArray(list.data)) throw Error('Unavailable');
    return {
      data: list.data.map((m) => select(m, mediaFields.split(','))),
      paging: {
        next: !!list.paging?.next,
        cursors: { after: list.paging?.cursors?.after },
      },
    };
  }
  if (read && numeric(id) && action === 'metadata') {
    const m = await user(id + '?fields=' + mediaFields + ',owner');
    check(m.id === id && m.owner?.id === a.subject);
    return select(m, mediaFields.split(','));
  }
  if (read && numeric(id) && action === 'following') {
    const result = await page(id + '?fields=is_user_follow_business');
    return { is_user_follow_business: result.is_user_follow_business };
  }
  check(!read && !url.search);
  const body = await json(req);
  if (action === 'replies') {
    check(
      numeric(id) &&
        typeof body.message === 'string' &&
        body.message.length <= 2200,
    );
    // A Facebook user can manage more than one page. Prove comment ownership.
    const comment = await page(id + '?fields=media{owner}');
    check(comment.media?.owner?.id === a.subject);
    const result = await page(
      id + '/replies',
      JSON.stringify({ message: body.message }),
    );
    return { id: result.id };
  }
  check(action === 'messages' && [a.subject, a.pageId, 'me'].includes(id));
  const recipient = body.recipient;
  check(
    recipient &&
      Object.keys(recipient).length === 1 &&
      (numeric(recipient.id) || numeric(recipient.comment_id)),
  );
  check(
    body.message &&
      typeof body.message === 'object' &&
      !Array.isArray(body.message),
  );
  if (recipient.comment_id) {
    const comment = await page(recipient.comment_id + '?fields=media{owner}');
    check(comment.media?.owner?.id === a.subject);
  }
  const result = await page(
    (id === 'me' ? a.pageId : id) + '/messages',
    JSON.stringify({ recipient, message: body.message }),
  );
  return select(result, ['recipient_id', 'message_id']);
}

function contact(item, inbox) {
  const link = item?.contact_inboxes?.find(
    (l) => String(l?.inbox?.id) === inbox,
  );
  if (!link || !numeric(item.id) || item.blocked) return undefined;
  return {
    id: item.id,
    name: item.name,
    identifier: item.identifier,
    custom_attributes: { quepasa: item.custom_attributes?.quepasa },
    contact_inboxes: [{ inbox: { id: inbox }, source_id: link.source_id }],
  };
}

async function neural(a, req, url, call) {
  const prefix = '/api/v1/accounts/' + a.accountId;
  check(a.provider === 'neuraltalk' && url.pathname.startsWith(prefix + '/'));
  const route = url.pathname.slice(prefix.length);
  const read = req.method === 'GET';
  const talk = (path, body, type) =>
    call(
      inboxOrigin + prefix + path,
      { api_access_token: a.token },
      body,
      type,
    );
  if (read && route === '/inboxes') {
    const result = await talk(route);
    const fields = [
      'id',
      'name',
      'channel_type',
      'provider',
      'channel_capabilities',
      'outbound_message_available',
    ];
    return {
      payload: result.payload
        .filter((i) => String(i.id) === a.inboxId)
        .map((i) => select(i, fields)),
    };
  }
  if (read && ['/contacts', '/contacts/search'].includes(route)) {
    const page = url.searchParams.get('page');
    const q = url.searchParams.get('q') || '';
    check(numeric(page) && +page <= 10000 && q.length <= 200);
    check(url.searchParams.get('capabilities_inbox_id') === a.inboxId);
    const query = new URLSearchParams({
      page,
      include_contact_inboxes: 'true',
      capabilities_inbox_id: a.inboxId,
      ...(q && { q }),
    });
    const result = await talk(route + '?' + query);
    return {
      payload: result.payload.map((x) => contact(x, a.inboxId)).filter(Boolean),
      meta: {
        has_more:
          result.meta?.has_more ?? +page * 15 < Number(result.meta?.count || 0),
      },
    };
  }
  const single = /^\/contacts\/([1-9][0-9]*)$/.exec(route);
  const lookup = async (id) => {
    check(numeric(id));
    const data = await talk(
      '/contacts/' + id + '?include_contact_inboxes=true',
    );
    const match = contact(data.payload, a.inboxId);
    check(match && String(match.id) === String(id));
    return match;
  };
  if (read && single) return { payload: await lookup(single[1]) };
  if (!read && route === '/conversations') {
    const body = await json(req);
    check(
      String(body.inbox_id) === a.inboxId &&
        Number.isSafeInteger(body.contact_id),
    );
    const match = await lookup(body.contact_id);
    check(
      body.source_id && body.source_id === match.contact_inboxes[0].source_id,
    );
    const data = await talk(
      route,
      JSON.stringify(select(body, ['inbox_id', 'contact_id', 'source_id'])),
    );
    return {
      id: data.id,
      inbox_id: data.inbox_id,
      meta: { sender: { id: data.meta?.sender?.id } },
    };
  }
  const match = /^\/conversations\/([1-9][0-9]*)\/messages$/.exec(route);
  check(match);
  const conversation = match[1];
  if (read) {
    const around = url.searchParams.get('around');
    check(numeric(around));
    const data = await talk(route + '?around=' + around);
    return {
      payload: data.payload
        .filter(
          (m) =>
            String(m.id) === around &&
            String(m.inbox_id) === a.inboxId &&
            String(m.conversation_id) === conversation,
        )
        .map((m) => ({
          ...select(m, ['id', 'inbox_id', 'conversation_id', 'status']),
          source_id: !!m.source_id,
        })),
    };
  }
  const record = await talk('/conversations/' + conversation);
  check(
    String(record.inbox_id) === a.inboxId && String(record.id) === conversation,
  );
  const type = req.headers['content-type'];
  let body;
  if (type === 'application/json') {
    const message = await json(req);
    check(
      message.message_type === 'outgoing' &&
        message.private === false &&
        typeof message.content === 'string' &&
        message.content.length <= 4096 &&
        /^[a-f0-9]{64}$/.test(
          message.content_attributes?.mali_post_delivery_id,
        ),
    );
    body = JSON.stringify(
      select(message, [
        'message_type',
        'private',
        'content',
        'content_attributes',
      ]),
    );
  } else {
    check(
      /^multipart\/form-data; boundary=MaliPosts-[a-f0-9-]{36}$/.test(type),
    );
    async function* limited() {
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxUpload * 10) throw Error('Attachment limit');
        yield chunk;
      }
    }
    body = limited();
  }
  const data = await talk(route, body, type);
  return { id: data.id };
}

function serve(
  accounts,
  deliver,
  call = fetch,
  signing = () => fs.readFileSync('/run/instagram-webhook-key', 'utf8').trim(),
) {
  const registry = new Map(accounts.map((a) => [a.reference, a]));
  assert(registry.size === accounts.length && registry.size > 0);
  const invoke = client(call);
  return createServer(async (req, res) => {
    const respond = (code, payload) =>
      res
        .writeHead(code, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
        .end(JSON.stringify(payload));
    try {
      if (req.method === 'GET' && req.url === '/ready')
        return respond(200, { deliver });
      check(req.method === 'GET' || (deliver && req.method === 'POST'));
      const account = registry.get(req.headers['x-channel']);
      check(account && req.url.startsWith('/') && !req.url.startsWith('//'));
      const url = new URL(req.url, 'http://unix');
      check(url.origin === 'http://unix' && !url.hash);
      const run = url.pathname.startsWith('/ig/') ? instagram : neural;
      respond(200, await run(account, req, url, invoke, signing));
    } catch (e) {
      respond(e.status || 502, { error: true });
    }
  });
}

if (require.main === module) {
  process.umask(0o077);
  try {
    const accounts = unseal(
      fs.readFileSync('/run/channels-key'),
      fs.readFileSync('/run/channels-vault'),
      'studio/channels/v1',
    );
    for (const a of accounts) {
      assert(
        /^studio-[0-9a-f]{64}$/.test(a.reference) &&
          a.org &&
          a.channel &&
          a.profile &&
          a.token,
      );
      if (a.provider === 'instagram')
        assert(
          a.page && numeric(a.app) && numeric(a.subject) && numeric(a.pageId),
        );
      else
        assert(
          a.provider === 'neuraltalk' &&
            /^[a-zA-Z0-9_-]+$/.test(a.accountId) &&
            numeric(a.inboxId),
        );
    }
    if (process.env.MALI_STUDIO_MCP === 'true') {
      const { listen } = require('./studio-outlet.cjs');
      const { social } = require('./studio-social.cjs');
      listen('/run/read/mcp.sock', social(accounts, graph));
      if (process.env.MALI_MAINTENANCE_READ === 'true')
        listen('/run/maintenance/read.sock', social(accounts, graph, fetch, true));
    }
    for (const deliver of [false, true]) {
      const path = '/run/' + (deliver ? 'deliver' : 'read') + '/relay.sock';
      const previous = fs.lstatSync(path, { throwIfNoEntry: false });
      if (previous) {
        assert(previous.isSocket() && previous.uid === process.getuid());
        fs.unlinkSync(path);
      }
      const server = serve(accounts, deliver);
      server.on('error', () => process.exit(1));
      server.listen(path);
    }
  } catch {
    process.exit(1);
  }
}
module.exports = { serve };
