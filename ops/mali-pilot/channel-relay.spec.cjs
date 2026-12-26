'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { serve } = require('./channel-relay.cjs');

const ig = {
  provider: 'instagram',
  reference: 'one',
  subject: '100',
  app: '45',
  token: 'sample user',
  page: 'sample page',
  pageId: '234',
};
const nt = {
  provider: 'neuraltalk',
  reference: 'two',
  accountId: 'account',
  inboxId: '3',
  token: 'sample inbox',
};
const accounts = [ig, nt];
const inbox = '/api/v1/accounts/account';

async function fixture(t, deliver, route) {
  const calls = [];
  const server = serve(
    accounts,
    deliver,
    async (target, init) => {
      const url = new URL(target);
      assert.equal(url.protocol, 'https:');
      assert.equal(init.redirect, 'error');
      assert.ok(!url.searchParams.has('access_token'));
      assert.ok(
        ['graph.facebook.com', 'chat.neuraltalk.com.br'].includes(url.hostname),
      );
      calls.push({ url, ...init });
      return route(url, init);
    },
    () => 'fixture',
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const send = async (reference, path, body) => {
    const reply = await fetch(
      'http://127.0.0.1:' + server.address().port + path,
      {
        headers: { 'x-channel': reference, 'content-type': 'application/json' },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      },
    );
    return { code: reply.status, data: await reply.json() };
  };
  return { calls, send };
}

test('API socket denies every write, unrelated channel, recipient and publication URL', async (t) => {
  const { send, calls } = await fixture(t, false, () =>
    assert.fail('unexpected egress'),
  );
  for (const [ref, path, body] of [
    ['one', '/ig/100/media', {}],
    ['one', '/ig/100/messages', {}],
    ['two', inbox + '/conversations', {}],
    ['two', inbox + '/conversations/1/messages', {}],
    ['wrong', '/ig/100/stories'],
    ['one', '/ig/200/stories'],
    ['two', '/ig/100/media'],
    ['one', inbox + '/inboxes'],
    ['two', '/api/v1/accounts/other/inboxes'],
    ['one', '/ig/100/publish'],
    ['two', inbox + '/contacts?page=1&capabilities_inbox_id=999'],
  ])
    assert.equal((await send(ref, path, body)).code, 403);
  assert.equal(calls.length, 0);
});

test('only the selected page and app, no upstream tokens in cursors, redirects or errors', async (t) => {
  const { send, calls } = await fixture(t, false, ({ pathname }) => {
    if (pathname.endsWith('/subscribed_apps'))
      return Response.json({
        data: [{ id: '45', subscribed_fields: ['messages'] }],
      });
    if (pathname.endsWith('/subscriptions')) {
      assert.equal(pathname, '/v25.0/45/subscriptions');
      return Response.json({
        data: [
          { object: 'instagram', active: true, fields: [{ name: 'messages' }] },
        ],
      });
    }
    if (pathname.endsWith('/stories'))
      return Response.json({ error: 'private' }, { status: 401 });
    return Response.json({
      data: [{ id: '456', media_type: 'IMAGE', extra: 'private' }],
      paging: { next: 'private', cursors: { after: 'opaque' } },
    });
  });
  assert.deepEqual((await send('one', '/ig/100/subscription')).data, {
    subscribed: true,
    comments: false,
    messages: true,
  });
  const list = await send(
    'one',
    '/ig/100/media?fields=private&limit=12&access_token=private',
  );
  assert.equal(list.data.paging.next, true);
  assert.equal(list.data.paging.cursors.after, 'opaque');
  assert.ok(!JSON.stringify(list).includes('private'));
  assert.ok(!String(calls[2].url).includes('private'));
  assert.equal(calls[0].headers.authorization, 'Bearer sample page');
  assert.equal(calls[1].headers.authorization, 'Bearer 45|fixture');
  assert.equal(calls[2].headers.authorization, 'Bearer sample user');
  assert.deepEqual(await send('one', '/ig/100/stories'), {
    code: 401,
    data: { error: true },
  });
});

test('an inbox cannot see the other inbox, a blocked contact, or private message content', async (t) => {
  const { send } = await fixture(t, false, ({ pathname }) => {
    if (pathname.endsWith('inboxes'))
      return Response.json({
        payload: [{ id: 3, private: 'secret' }, { id: 4 }],
      });
    const user = (id, box) => ({
      id,
      email: 'secret',
      contact_inboxes: [{ inbox: { id: box } }],
    });
    return Response.json({
      payload: [user(1, 3), user(2, 4), { ...user(3, 3), blocked: true }],
    });
  });
  const boxes = await send('two', inbox + '/inboxes');
  assert.deepEqual(boxes.data.payload, [{ id: 3 }]);
  const users = await send(
    'two',
    inbox + '/contacts?page=1&capabilities_inbox_id=3',
  );
  assert.deepEqual(
    users.data.payload.map((item) => item.id),
    [1],
  );
  assert.ok(!JSON.stringify(users.data).includes('secret'));
});

test('worker refuses foreign threads, non-owned media and arbitrary publishing endpoints', async (t) => {
  const { send, calls } = await fixture(t, true, () =>
    Response.json({ id: 22, inbox_id: 4, media: { owner: { id: '200' } } }),
  );
  for (const [ref, path, body] of [
    ['two', inbox + '/conversations/22/messages', {}],
    ['one', '/ig/92/replies', { message: 'test' }],
    ['one', '/ig/100/media', { caption: 'test' }],
    ['one', '/ig/100/stories', {}],
    [
      'one',
      '/ig/200/messages',
      { recipient: { id: '13' }, message: { text: 'test' } },
    ],
  ])
    assert.equal((await send(ref, path, body)).code, 403);
  assert.ok(calls.every((c) => c.method === 'GET'));
});

test('delivery performs one attempt and projects the receipt; never retries an uncertain write', async (t) => {
  const { send, calls } = await fixture(t, true, (url) => {
    if (url.pathname.endsWith('/messages')) throw Error('ambiguous');
    if (url.pathname.endsWith('/replies'))
      return Response.json({ id: '92', private: 'secret' });
    return Response.json({ media: { owner: { id: '100' } } });
  });
  const reply = await send('one', '/ig/91/replies', { message: 'sample' });
  assert.deepEqual(reply.data, { id: '92' });
  assert.equal(
    (
      await send('one', '/ig/me/messages', {
        recipient: { id: '13' },
        message: { text: 'sample' },
      })
    ).code,
    502,
  );
  assert.equal(calls.filter((c) => c.method === 'POST').length, 2);
});

test('NeuralTalk delivery is bound to the selected inbox and stable recipient', async (t) => {
  const { send, calls } = await fixture(t, true, (url, init) => {
    assert.equal(init.headers.api_access_token, nt.token);
    if (url.pathname.endsWith('/contacts/7'))
      return Response.json({
        payload: {
          id: 7,
          contact_inboxes: [{ inbox: { id: 3 }, source_id: 'fixed' }],
        },
      });
    if (url.pathname.endsWith('/messages') && init.method === 'POST')
      return Response.json({ id: 88 });
    if (url.pathname.endsWith('/messages'))
      return Response.json({
        payload: [
          {
            id: 88,
            inbox_id: 3,
            conversation_id: 22,
            status: 'delivered',
            content: 'secret',
          },
        ],
      });
    return Response.json({ id: 22, inbox_id: 3, meta: { sender: { id: 7 } } });
  });
  const dest = { inbox_id: 3, contact_id: 7, source_id: 'fixed' };
  const url = inbox + '/conversations';
  assert.equal(
    (await send('two', url, { ...dest, source_id: 'other' })).code,
    403,
  );
  assert.equal((await send('two', url, dest)).data.id, 22);
  const message = {
    content: 'fixture',
    message_type: 'outgoing',
    private: false,
    content_attributes: { mali_post_delivery_id: 'a'.repeat(64) },
  };
  assert.equal((await send('two', url + '/22/messages', message)).data.id, 88);
  const status = await send('two', url + '/22/messages?around=88');
  assert.equal(status.data.payload[0].status, 'delivered');
  assert.ok(!JSON.stringify(status).includes('secret'));
  assert.equal(calls.filter((x) => x.method === 'POST').length, 2);
});
