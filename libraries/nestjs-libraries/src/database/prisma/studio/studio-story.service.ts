import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { request } from 'node:http';
import { z } from 'zod';
import { ownUploadPath } from '../../../integrations/read.or.fetch';
import { ActorScope, brand, StudioRepository } from './studio.repository';

const key = z.string().regex(/^[a-z0-9_-]{1,90}$/i);
const handle = z.string().regex(/^[a-z0-9._]{1,30}$/);
const selection = z.strictObject({
  profile: key,
  channel: key,
  media: key,
  handle,
  confirmation: z.literal('publish-instagram-story-now'),
});
export const destination = z.strictObject({ id: key, handle });
const receipt = z.strictObject({
  mediaId: z.string().regex(/^[0-9]{5,28}$/),
  timestamp: z.iso.datetime(),
  handle,
  url: z
    .string()
    .regex(
      /^https:\/\/www\.instagram\.com\/stories\/[a-z0-9._]{1,30}\/(?:[0-9]{5,28}\/)?$/,
    ),
});
const maxImage = 12 * 1024 * 1024;
const unavailable = () =>
  new ServiceUnavailableException(
    'Não foi possível confirmar a resposta do Instagram. Verifique o histórico antes de tentar de novo.',
  );
const invalid = () =>
  new BadRequestException(
    'Selecione uma foto vertical 9:16 em PNG ou JPEG da marca ativa.',
  );
const validPath = (value: string) => {
  const prefix = process.env.FRONTEND_URL + '/uploads/';
  return (
    value.startsWith(prefix) &&
    /^\d{4}\/\d\d\/\d\d\/[a-zA-Z0-9_-]{16,90}\.(png|jpg|jpeg)$/i.test(
      value.slice(prefix.length),
    )
  );
};
export function liveStoryAccess(actor: ActorScope) {
  return (
    process.env.MALI_PRODUCTION === 'true' &&
    process.env.MALI_PILOT === 'false' &&
    process.env.MALI_COMPATIBILITY_PORT === 'true' &&
    process.env.STORAGE_PROVIDER === 'local' &&
    ['OWNER', 'MANAGER'].includes(actor.role) &&
    ['ADMIN', 'SUPERADMIN'].includes(actor.orgRole) &&
    [actor.organizationId, actor.profileId, actor.userId].every(
      (v) => key.safeParse(v).success,
    )
  );
}

export async function publisher(
  actor: ActorScope,
  photo?: { channel: string; handle: string; bytes: Buffer },
  feed = false,
) {
  // No user-controlled URL, publish time or token crosses this socket.
  if (!liveStoryAccess(actor)) throw new ForbiddenException();
  return new Promise<unknown>((resolve, reject) => {
    const route = [actor.organizationId, actor.profileId, actor.userId];
    const req = request(
      {
        agent: false,
        socketPath: '/run/stories/publisher.sock',
        path:
          (feed ? '/v2/' : '/v1/') +
          route.join('/') +
          (photo ? '/' + photo.channel + '/' + photo.handle : ''),
        method: photo ? 'POST' : 'GET',
        signal: AbortSignal.timeout(photo ? (feed ? 350000 : 75000) : 3000),
        headers: photo
          ? {
              'content-type': feed ? 'application/json' : 'application/octet-stream',
              'content-length': photo.bytes.length,
            }
          : {},
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('error', () => reject(unavailable()));
        res.on('data', (part) => {
          data += part;
          if (data.length > 2048) {
            res.destroy();
            reject(unavailable());
          }
        });
        res.on('end', () => {
          if (feed && res.statusCode !== 200) {
            if (res.statusCode === 403) return reject(new ForbiddenException());
            if (res.statusCode === 429)
              return reject(new HttpException('Conta ocupada.', 429));
            if (res.statusCode === 422 || res.statusCode === 424)
              return reject(new BadRequestException('Confira a conexão e as mídias do Instagram.'));
            return reject(unavailable());
          }
          if (res.statusCode === 403)
            return reject(
              new ForbiddenException(
                'Esta conta não está habilitada para Stories.',
              ),
            );
          if (res.statusCode === 409)
            return reject(
              new ConflictException(
                'Já existe um envio desta foto para esta conta. Confira o histórico e os Stories ativos.',
              ),
            );
          if (res.statusCode === 422) return reject(invalid());
          if (res.statusCode === 424)
            return reject(
              new BadRequestException(
                'O Instagram recusou a preparação do Story. Confira a conexão e a foto.',
              ),
            );
          if (res.statusCode !== 200) return reject(unavailable());
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(unavailable());
          }
        });
      },
    );
    req.on('error', () => reject(unavailable()));
    req.end(photo?.bytes);
  });
}

@Injectable()
export class StudioStoryService {
  constructor(private readonly store: StudioRepository) {}

  private async account(s: ActorScope) {
    if (!liveStoryAccess(s)) throw new ForbiddenException();
    const result = destination.nullable().safeParse(await publisher(s));
    if (!result.success) throw unavailable();
    if (!result.data) return null;
    const channel = await this.store.channel(s, result.data.id);
    if (
      channel.disabled ||
      channel.refreshNeeded ||
      channel.providerIdentifier !== 'instagram' ||
      channel.profile?.toLowerCase() !== result.data.handle
    )
      return null;
    return result.data;
  }

  async options(s: ActorScope, requested?: unknown) {
    const profile = await this.store.liveBrand(s);
    const channel = await this.account(s);
    const out = { profileId: s.profileId, brand: profile.name };
    if (!channel) return { ...out, images: [] };
    if (requested !== undefined && !key.safeParse(requested).success)
      throw invalid();
    const images = await this.store.read.media.findMany({
      where: {
        ...brand(s),
        deletedAt: null,
        status: 'ready',
        type: 'image',
        ...(requested ? { id: String(requested) } : {}),
      },
      select: { id: true, path: true },
      orderBy: { createdAt: 'desc' },
      take: 24,
    });
    return {
      ...out,
      channel,
      images: images.filter((item) => validPath(item.path)).slice(0, 8),
    };
  }

  async publish(s: ActorScope, body: unknown) {
    const parsed = selection.safeParse(body);
    if (!parsed.success || parsed.data.profile !== s.profileId) throw invalid();
    const input = parsed.data;
    const channel = await this.account(s);
    if (
      !channel ||
      channel.id !== input.channel ||
      channel.handle !== input.handle
    )
      throw new ForbiddenException();
    const media = await this.store.read.media.findFirst({
      where: {
        ...brand(s),
        id: input.media,
        deletedAt: null,
        status: 'ready',
        type: 'image',
      },
      select: { id: true, path: true, fileSize: true },
    });
    if (!media || !validPath(media.path) || media.fileSize > maxImage)
      throw invalid();
    const path = ownUploadPath(media.path);
    if (!path || (await realpath(path).catch(() => null)) !== path)
      throw invalid();
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    ).catch(() => null);
    if (!file) throw invalid();
    let bytes: Buffer;
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < 32 || stat.size > maxImage)
        throw invalid();
      bytes = await file.readFile();
      if (bytes.length !== stat.size) throw invalid();
    } finally {
      await file.close();
    }
    const proof = receipt.safeParse(
      await publisher(s, {
        channel: channel.id,
        handle: channel.handle,
        bytes,
      }),
    );
    if (
      !proof.success ||
      proof.data.handle !== channel.handle ||
      !proof.data.url.startsWith(
        'https://www.instagram.com/stories/' + channel.handle + '/',
      )
    )
      throw unavailable();
    // The publisher journal survives an API crash. Reconciliation of its
    // receipt is local only. Never enqueue this post in the scheduler.
    const { mediaId, url, timestamp } = proof.data;
    const id =
      'story-' +
      createHash('sha256')
        .update(channel.id + ':' + mediaId)
        .digest('hex')
        .slice(0, 32);
    const record = await this.store.read.post.upsert({
      where: { id },
      update: {},
      create: {
        id,
        ...brand(s),
        integrationId: channel.id,
        state: 'PUBLISHED',
        group: randomUUID(),
        publishDate: new Date(timestamp),
        publishedAt: new Date(timestamp),
        content: '',
        image: JSON.stringify([{ id: media.id, path: media.path }]),
        settings: JSON.stringify({ __type: 'instagram', post_type: 'story' }),
        releaseId: mediaId,
        externalId: mediaId,
        releaseURL: url,
        creationMethod: 'WEB',
      },
      select: {
        id: true,
        releaseId: true,
        organizationId: true,
        profileId: true,
        integrationId: true,
        state: true,
        deletedAt: true,
      },
    });
    if (
      record.organizationId !== s.organizationId ||
      record.profileId !== s.profileId ||
      record.integrationId !== channel.id ||
      record.releaseId !== mediaId ||
      record.state !== 'PUBLISHED' ||
      record.deletedAt
    )
      throw unavailable();
    return { postId: id, url };
  }
}
