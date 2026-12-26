import { request } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ssrfSafeFetch } from '../dtos/webhooks/ssrf.safe.dispatcher';

export function liveChannels() {
  return (
    process.env.MALI_LIVE_CHANNELS === 'true' &&
    process.env.MALI_PRODUCTION === 'true' &&
    process.env.MALI_PILOT === 'false' &&
    process.env.MALI_COMPATIBILITY_PORT === 'true' &&
    process.env.MALI_AUTOMATION_SIMULATION === 'false' &&
    process.env.MALI_NEURALTALK_SIMULATION === 'false'
  );
}

// The API mounts the read socket, the workflow worker mounts the delivery socket.
// Send only a local reference. The relay owns the credentials and builds every URL.
export async function channelRequest(
  reference: string,
  path: string,
  init: RequestInit = {},
) {
  if (
    !liveChannels() ||
    !/^studio-[a-f0-9]{64}$/.test(reference) ||
    !/^\/[a-zA-Z0-9]/.test(path) ||
    !['GET', 'POST'].includes(init.method || 'GET')
  )
    throw new Error('Channel transport unavailable');
  const type = new Headers(init.headers).get('content-type');
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      {
        socketPath: '/run/channel-access/relay.sock',
        method: init.method || 'GET',
        path,
        agent: false,
        signal: init.signal ?? AbortSignal.timeout(30000),
        headers: {
          'x-channel': reference,
          ...(type ? { 'content-type': type } : {}),
        },
      },
      (res) => {
        // The relay returns a bounded JSON projection, never a provider redirect.
        const parts: Buffer[] = [];
        let size = 0;
        res.on('data', (part: Buffer) => {
          size += part.length;
          if (size > 4 * 1024 * 1024)
            res.destroy(new Error('Channel response too large'));
          else parts.push(part);
        });
        res.on('error', reject);
        res.on('end', () =>
          resolve(
            new Response(Buffer.concat(parts).toString('utf8'), {
              status: res.statusCode || 502,
              headers: { 'content-type': 'application/json' },
            }),
          ),
        );
      },
    );
    req.on('error', reject);
    if (init.body instanceof Readable)
      void pipeline(init.body, req).catch(reject);
    else if (typeof init.body === 'string' || !init.body)
      req.end(init.body || undefined);
    else req.destroy(new Error('Unsupported channel request'));
  });
}

export function instagramRequest(
  token: string,
  url: string,
  init: RequestInit,
) {
  if (!liveChannels() && !token.startsWith('studio-'))
    return ssrfSafeFetch(url, init);
  const target = new URL(url);
  if (
    target.origin !== 'https://graph.facebook.com' ||
    !/^\/v[0-9]+\.0\//.test(target.pathname)
  )
    throw new Error('Invalid Instagram channel');
  target.searchParams.delete('access_token');
  return channelRequest(
    token,
    target.pathname.replace(/^\/v[0-9]+\.0\//, '/ig/') + target.search,
    init,
  );
}
