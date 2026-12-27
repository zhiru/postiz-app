'use strict';
// One local, interactive authorization. No access to another service's config.
// Both state and verifier die with this process. The final token never goes
// through a URL, browser storage, stdout or the command line.
const { createServer } = require('node:http');
const { once } = require('node:events');
const { randomBytes, createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { privateFiles } = require('./transfer.cjs');
const origin = 'https://posts.grupomali.com.br';
const issuer = origin + '/mcp-oauth-dynamic';
const secret = () => randomBytes(32).toString('base64url');

async function exchange(call, path, input, access) {
  const response = await call(origin + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      'content-type': 'application/json',
      ...(access && {
        authorization: 'Bearer ' + access,
        accept: 'application/json, text/event-stream',
      }),
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('request-denied');
  }
  let raw = await response.text();
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const messages = raw.split(/\r?\n/).filter((s) => s.startsWith('data:'));
    assert(messages.length === 1);
    raw = messages[0].slice(5);
  }
  return JSON.parse(raw);
}

async function checkAccess(call, path, token, brands) {
  assert(['/api/mcp', '/mcp-oauth-dynamic'].includes(path));
  const reply = await exchange(
    call,
    path,
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'groupList', arguments: {} },
    },
    token,
  );
  assert(
    reply.id === 1 && !reply.error && reply.result && !reply.result.isError,
  );
  const result =
    reply.result.structuredContent || JSON.parse(reply.result.content[0].text);
  assert(Array.isArray(result.output));
  assert.deepEqual(result.output.map((x) => x.id).sort(), [...brands].sort());
}

function expectedBrands(io) {
  const { brands } = io.read('allowed.json');
  assert(
    Array.isArray(brands) &&
      brands.length &&
      brands.length <= 500 &&
      new Set(brands).size === brands.length &&
      brands.every((b) => typeof b === 'string' && /^[\w-]{1,90}$/.test(b)),
  );
  return brands;
}

async function connect(io, notify, call = fetch) {
  const brands = expectedBrands(io);
  const verifier = secret(),
    state = secret();
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = '127.0.0.1:' + server.address().port;
  const redirect_uri = 'http://' + host + '/mali';
  let timer;
  try {
    const registration = await exchange(call, '/api/oauth/register', {
      client_name: 'Mali · Hermes',
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
    });
    const { client_id } = registration;
    assert(/^pcd_[\w-]{32}$/.test(client_id) && !registration.client_secret);
    assert.deepEqual(registration.redirect_uris, [redirect_uri]);
    const url =
      origin +
      '/oauth/authorize?' +
      new URLSearchParams({
        client_id,
        redirect_uri,
        state,
        response_type: 'code',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
      });
    await new Promise((resolve, reject) => {
      let used = false;
      timer = setTimeout(() => {
        used = true;
        reject(Error('expired'));
      }, 300000);
      server.on('request', async (req, res) => {
        const end = (status, text) =>
          res
            .writeHead(status, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy':
                "default-src 'none'; frame-ancestors 'none'",
              'Referrer-Policy': 'no-referrer',
              Connection: 'close',
            })
            .end(text);
        const deny = () => end(400, 'Retorno indisponível.');
        if (
          used ||
          req.method !== 'GET' ||
          req.headers.host !== host ||
          !req.url.startsWith('/mali?') ||
          req.url.length > 4096
        )
          return deny();
        const q = new URLSearchParams(req.url.slice(6));
        if (
          q.getAll('state').length !== 1 ||
          q.get('state') !== state ||
          q.getAll('iss').length !== 1 ||
          q.get('iss') !== issuer
        )
          return deny();
        used = true;
        clearTimeout(timer);
        try {
          const code = q.get('code');
          assert(
            q.getAll('code').length === 1 &&
              /^[\w-]{32}$/.test(code) &&
              !q.has('error'),
          );
          const { access_token } = await exchange(call, '/api/oauth/token', {
            client_id,
            redirect_uri,
            grant_type: 'authorization_code',
            code,
            code_verifier: verifier,
          });
          assert(/^pos_[a-z0-9]{40}$/i.test(access_token));
          await checkAccess(call, '/mcp-oauth-dynamic', access_token, brands);
          io.write('agent.json', { client_id, access_token });
          end(200, 'Acesso conferido. Pode fechar esta janela.');
          resolve();
        } catch {
          end(403, 'Não foi possível confirmar o acesso às marcas.');
          reject(Error('authorization-denied'));
        }
      });
      Promise.resolve(notify(url)).catch(reject);
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeIdleConnections();
  }
}

if (require.main === module) {
  process.umask(0o077);
  (async () => {
    assert.equal(process.argv.length, 4);
    const [mode, dir] = process.argv.slice(2);
    const io = privateFiles(dir);
    if (mode === 'connect') {
      await connect(io, (url) => {
        io.write('consent.json', { url });
        console.log(
          'Abra o endereço do arquivo privado consent.json no Chrome deste computador.',
        );
      });
    } else {
      assert(mode === 'verify');
      const { access_token } = io.read('agent.json');
      assert(/^pos_[a-z0-9]{40}$/i.test(access_token));
      await checkAccess(fetch, '/api/mcp', access_token, expectedBrands(io));
    }
    console.log('OK');
  })().catch(() => {
    console.error('Acesso não confirmado.');
    process.exitCode = 1;
  });
}
module.exports = { connect, checkAccess };
