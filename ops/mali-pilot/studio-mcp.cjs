'use strict';

const { isIP } = require('node:net');
const { createHash, randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const machine =
  /^\/(?:api\/)?(mcp-oauth(?:-dynamic|-chatgpt|-claude)?|\.well-known\/(?:oauth-protected-resource|oauth-authorization-server)\/mcp-oauth(?:-dynamic|-chatgpt|-claude)?)\/?$/;
const grant = /^\/api\/(oauth\/(?:token|register))\/?$/;

// Only this exact, cookie-free surface precedes the browser session guard.
// No arbitrary API, profile header, URL parameter, redirect or session cookie
// may travel through it, even when an old installation calls the root alias.
function machinePath(path, direct = process.env.MALI_MCP_DIRECT === 'true') {
  // Never forward a Studio caller to the upstream workspace-key server.
  if (direct) {
    if (/^\/api\/mcp\/?$/.test(path)) return 'api/mcp';
    if (/^\/(?:api\/)?\.well-known\/oauth-protected-resource\/api\/mcp\/?$/.test(path))
      return '.well-known/oauth-protected-resource/api/mcp';
  }
  return machine.exec(path)?.[1] || grant.exec(path)?.[1];
}

async function forwardMachine(
  req,
  res,
  endpoint,
  { collect, send },
  call = fetch,
) {
  const rpc = endpoint === 'api/mcp' || endpoint.startsWith('mcp-');
  const auth = endpoint.startsWith('oauth/');
  const post = req.method === 'POST';
  if (req.headers.origin || req.url.includes('?') || req.url.includes('#'))
    return send(res, 403);
  if (!(post ? rpc || auth : !auth && ['GET', 'HEAD'].includes(req.method)))
    return send(res, 405);

  const headers = {
    'x-mali-studio-mcp': '1',
    accept: rpc ? 'application/json, text/event-stream' : 'application/json',
  };
  const ip = req.headers['x-forwarded-for'];
  if (typeof ip === 'string' && isIP(ip)) headers['x-forwarded-for'] = ip;
  // Modern MCP checks the method and tool name against the request body.
  // Preserve the client's values so mismatches are rejected by the SDK.
  if (rpc) {
    for (const key of ['mcp-protocol-version', 'mcp-method', 'mcp-name']) {
      const value = req.headers[key];
      if (value !== undefined) headers[key] = value;
    }
  }
  const bearer = req.headers.authorization;
  if (rpc && bearer) {
    const token = /^(?:Bearer )?(pos_[a-z0-9]{40})$/i.exec(bearer);
    if (!token || (!/^Bearer /i.test(bearer) && !/^\/api\/mcp\/?$/.test(req.url)))
      return send(res, 401);
    headers.authorization = 'Bearer ' + token[1];
  }
  if (
    endpoint === 'oauth/token' &&
    bearer &&
    /^Basic [A-Za-z0-9+/=]{1,2048}$/.test(bearer)
  )
    headers.authorization = bearer;
  const init = {
    method: req.method,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
  };
  let widgetTicket;
  if (post) {
    const media = req.headers['content-type']
      ?.split(';')[0]
      .trim()
      .toLowerCase();
    if (
      media !== 'application/json' &&
      !(
        endpoint === 'oauth/token' &&
        media === 'application/x-www-form-urlencoded'
      )
    )
      return send(res, 415);
    headers['content-type'] = media;
    init.body = await collect(req, rpc ? 7 * 1024 * 1024 : 16384);
    // Mastra serializes the tool's output to both content and structuredContent.
    // Give it only the verifier. The secret belongs exclusively in result._meta.
    if (rpc) {
      let message;
      try {
        message = JSON.parse(init.body);
      } catch {
        /* let MCP validate */
      }
      if (
        message?.method === 'tools/call' &&
        message.params?.name === 'uploadWidgetTool'
      ) {
        widgetTicket = randomBytes(32).toString('hex');
        headers['x-mali-widget-verifier'] = createHash('sha256')
          .update(widgetTicket)
          .digest('hex');
      }
    }
  }
  const reply = await call('http://backend:3000/' + endpoint, init);
  if (reply.status >= 500) {
    await reply.body?.cancel();
    return send(
      res,
      503,
      '{"error":"temporarily_unavailable"}',
      'application/json',
    );
  }
  res.setHeader('Cache-Control', 'no-store');
  for (const k of [
    'content-type',
    'www-authenticate',
    'mcp-protocol-version',
    'retry-after',
  ]) {
    const value = reply.headers.get(k);
    if (value) res.setHeader(k, value);
  }
  if (widgetTicket && reply.status === 200 && reply.body) {
    // Only the widget setup response is small and bounded. The older SDK
    // returns one JSON object per SSE data line, the newer SDK returns JSON.
    const encode = (raw) => {
      const message = JSON.parse(raw);
      const result = message.result;
      if (
        !result?.isError &&
        /^mw_[a-f0-9]{64}$/.test(result?.structuredContent?.sessionId || '')
      ) {
        result._meta = {
          ...result._meta,
          uploadHeaders: { 'X-Postiz-Upload-Ticket': widgetTicket },
        };
      }
      return JSON.stringify(message);
    };
    const body = (await collect(reply.body, 64 * 1024)).toString('utf8');
    const sse = reply.headers
      .get('content-type')
      ?.startsWith('text/event-stream');
    const payload = sse
      ? body.replace(
          /^data: *(\{[^\r\n]*\})/gm,
          (_, line) => 'data: ' + encode(line),
        )
      : encode(body);
    res.writeHead(200);
    return res.end(payload);
  }
  res.writeHead(reply.status);
  if (reply.body) await pipeline(Readable.fromWeb(reply.body), res);
  else res.end();
}

// Round-trip only the parameters of an OAuth request. Do not accept a free
// redirect target in the existing sign-in forms. Nest validates client, PKCE
// and redirect URI again before showing consent and before issuing a code.
function consentTarget(url) {
  if (
    url.pathname !== '/oauth/authorize' &&
    (!['/entrar', '/entrar/google', '/entrar/mali'].includes(url.pathname) ||
      url.searchParams.get('ir') !== 'oauth')
  )
    return;
  const input = new URLSearchParams();
  for (const name of [
    'client_id',
    'response_type',
    'scope',
    'redirect_uri',
    'code_challenge',
    'code_challenge_method',
    'state',
    'resource',
  ]) {
    const values = url.searchParams.getAll(name);
    if (values.length > 1) return;
    if (values.length) input.set(name, values[0]);
  }
  if (!input.get('client_id') || input.get('response_type') !== 'code') return;
  return '/oauth/authorize?' + input.toString();
}

module.exports = { machinePath, forwardMachine, consentTarget };
