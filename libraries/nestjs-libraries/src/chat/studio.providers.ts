import { Injectable } from '@nestjs/common';
import { request } from 'node:http';
import { StudioRefusal } from './studio.scope';

// The backend has no Internet access. Do not turn a tool argument into a
// destination, an HTTP method, a file name or headers on the public network.
type Action =
  | 'search'
  | 'extract'
  | 'brandPage'
  | 'image'
  | 'video'
  | 'status'
  | 'download'
  | 'audioSearch'
  | 'deleteMedia'
  | 'accountInsights'
  | 'mediaInsights';
@Injectable()
export class StudioProviders {
  protected readonly socialSocket: string = '/run/channel-access/mcp.sock';
  protected readonly mediaSocket: string = '/run/mcp-providers/relay.sock';

  async call(action: Action, payload: object, secret?: string) {
    const binary = action === 'download' || action === 'image';
    const limit = (binary ? 100 : 2) * 1024 * 1024;
    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body) > 128 * 1024)
      throw new StudioRefusal('Reduza o tamanho da solicitação.');
    return new Promise<Buffer>((resolve, reject) => {
      const req = request(
        {
          socketPath: [
            'accountInsights',
            'mediaInsights',
            'deleteMedia',
            'audioSearch',
          ].includes(action)
            ? this.socialSocket
            : this.mediaSocket,
          path: '/' + action,
          method: 'POST',
          agent: false,
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            ...(secret ? { authorization: 'Bearer ' + secret } : {}),
          },
          signal: AbortSignal.timeout(79000),
        },
        (res) => {
          const fail = () =>
            reject(new StudioRefusal('O provedor não confirmou a operação.'));
          if (
            res.statusCode !== 200 ||
            !res.headers['content-type']?.startsWith(
              binary ? 'application/octet-stream' : 'application/json',
            )
          ) {
            res.destroy();
            return fail();
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('error', fail);
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > limit) {
              fail();
              res.destroy();
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            res.complete ? resolve(Buffer.concat(chunks)) : fail(),
          );
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }

  async json(
    action: Exclude<Action, 'image' | 'download'>,
    payload: object,
    secret?: string,
  ): Promise<unknown> {
    const bytes = await this.call(action, payload, secret);
    return JSON.parse(bytes.toString('utf8'));
  }
}
