'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createServer } = require('node:http');

async function bytes(stream, limit) {
  const parts = [];
  let n = 0;
  for await (const part of stream) {
    n += part.length;
    assert(n <= limit);
    parts.push(part);
  }
  return Buffer.concat(parts, n);
}

// Two separate processes, both reached only via dedicated Unix sockets.
// The media process can fetch public files but has no channel credentials.
function server(run, maximum = 4) {
  let active = 0;
  return createServer(
    { requestTimeout: 15000, headersTimeout: 12000 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET' && req.url === '/ready')
        return res.writeHead(204).end();
      if (active >= maximum) return res.writeHead(429).end();
      active++;
      try {
        assert(req.method === 'POST' && /^\/[A-Za-z]+$/.test(req.url));
        assert(req.headers['content-type'] === 'application/json');
        const raw = await bytes(req, 128 * 1024);
        const data = JSON.parse(raw.toString());
        assert(data && typeof data === 'object' && !Array.isArray(data));
        const reply = await run(
          req.url.slice(1),
          data,
          req.headers.authorization,
        );
        if (!res.destroyed) {
          const binary = Buffer.isBuffer(reply);
          const body = binary ? reply : Buffer.from(JSON.stringify(reply));
          assert(body.length <= (binary ? 100 : 2) * 1024 * 1024);
          res.writeHead(200, {
            'content-type': binary
              ? 'application/octet-stream'
              : 'application/json',
            'content-length': body.length,
          });
          await new Promise((resolve) => {
            res.once('close', resolve);
            res.end(body, resolve);
          });
        }
      } catch {
        if (!res.headersSent) res.writeHead(502).end();
        else res.destroy();
      } finally {
        active--;
      }
    },
  );
}

function listen(path, app) {
  const old = fs.lstatSync(path, { throwIfNoEntry: false });
  if (old) {
    assert(old.isSocket() && old.uid === process.getuid());
    fs.unlinkSync(path);
  }
  app.on('error', () => process.exit(1));
  app.listen(path);
}
module.exports = { bytes, server, listen };
