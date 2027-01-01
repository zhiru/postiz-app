import { BadRequestException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { open, mkdir, realpath, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { publishedText } from '@gitroom/helpers/utils/strip.html.validation';
import {
  MAX_POST_CONTENT_LENGTH,
  sanitizePostContent,
} from '@gitroom/helpers/utils/sanitize.post.content';
import { ownUploadPath } from '../../../integrations/read.or.fetch';
import { brand, BrandScope, StudioRepository } from './studio.repository';
import { destination } from './studio-story.service';

export const key = z.string().regex(/^[a-zA-Z0-9_-]{1,90}$/);
const upload = z.string().max(640);
const image = z.object({
  id: key,
  path: upload,
  alt: z.string().max(1000).nullish(),
  thumbnail: upload.nullish(),
  thumbnailTimestamp: z.number().int().min(0).max(900000).nullish(),
});
const flag = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((v) => v === 'true'),
]);
const settings = z.object({
  __type: z.literal('instagram').optional(),
  post_type: z.enum(['post', 'reel']),
  collaborators: z
    .array(
      z.object({
        label: z
          .string()
          .trim()
          .regex(/^@?[a-z0-9._]{1,30}$/i),
      }),
    )
    .max(3)
    .nullish(),
  made_with_ai: flag.nullish(),
  is_trial_reel: flag.nullish(),
  graduation_strategy: z.enum(['MANUAL', 'SS_PERFORMANCE']).optional(),
  audio: z
    .object({
      id: z.string().regex(/^\d{4,32}$/),
      title: z.string().max(500).optional(),
      artist: z.string().max(500).optional(),
      audio_volume: z.number().min(0).max(100).optional(),
      video_volume: z.number().min(0).max(100).optional(),
    })
    .nullish(),
  pq_notify: z.boolean().optional(),
  pq_ai_thread: key.optional(),
});
const content = z
  .string()
  .max(MAX_POST_CONTENT_LENGTH)
  .transform(sanitizePostContent);
export const submission = z.strictObject({
  profile: key,
  channel: destination,
  request: z.uuid(),
  confirmation: z.literal('publish-instagram'),
  when: z.union([z.literal('now'), z.iso.datetime()]),
  postId: key.optional(),
  revision: z.iso.datetime().optional(),
  content,
  images: z.array(image).min(1).max(20),
  settings,
  tags: z.array(z.string().min(1).max(150)).max(100).optional(),
});
export type Submission = z.infer<typeof submission>;

// A normal publish request cannot implicitly approve a managed post.
export const editorSubmission = submission.extend({
  confirmation: z.literal('approve-and-publish-instagram'),
  policyRevision: z.uuid(),
  sequence: z.number().int().nonnegative(),
});

// From Approvals the caller can choose a time, never supply a new creative.
export const approvedSubmission = submission.pick({
  profile: true, request: true, channel: true, when: true,
}).extend({
  postId: key,
  confirmation: z.literal('release-approved-instagram'),
  version: z.string().regex(/^[0-9a-f]{64}$/),
  sequence: z.number().int().positive(),
  policyRevision: z.uuid(),
});
type MediaInput = Pick<Submission, 'content' | 'images' | 'settings'>;
const invalid = () =>
  new BadRequestException(
    'Revise a legenda, o formato e os arquivos da marca ativa.',
  );
export function sha(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
export function fromRow(p: {
  image: string | null;
  settings: string | null;
  content: string;
}): MediaInput {
  try {
    return {
      images: z
        .array(image)
        .min(1)
        .max(20)
        .parse(JSON.parse(p.image || '[]')),
      settings: settings.parse(JSON.parse(p.settings || '{}')),
      content: content.parse(p.content),
    };
  } catch {
    throw invalid();
  }
}

export function describe(input: MediaInput) {
  const { images, settings: s } = input;
  const kind =
    images.length > 1
      ? 'carousel'
      : /\.mp4$/i.test(images[0].path)
        ? 'reel'
        : 'post';
  if (
    kind !== 'reel' &&
    (s.post_type === 'reel' || s.is_trial_reel || s.audio?.id)
  )
    throw invalid();
  const caption = publishedText('normal', input.content);
  const collaborators = (s.collaborators || []).map((p) =>
    p.label.replace(/^@/, '').toLowerCase(),
  );
  if (
    new Set(collaborators).size !== collaborators.length ||
    Array.from(caption).length > 2200
  )
    throw invalid();
  return {
    kind,
    caption,
    collaborators,
    ai: !!s.made_with_ai,
    trial: s.is_trial_reel ? s.graduation_strategy || 'MANUAL' : undefined,
    audio: s.audio
      ? {
          audio_id: s.audio.id,
          audio_volume: s.audio.audio_volume,
          video_volume: s.audio.video_volume,
        }
      : undefined,
  };
}

const staging = process.env.MALI_INSTAGRAM_STAGING || '/run/instagram-send';
async function check(path: string, video: boolean, target?: string) {
  const own = ownUploadPath(path);
  if (
    !own ||
    !/\/uploads\/(?:pilot|\d{4}\/\d\d\/\d\d)\/[a-zA-Z0-9_-]+\.(?:mp4|jpg|png|jpeg|webp)$/i.test(
      path,
    ) ||
    video !== /\.mp4$/i.test(path) ||
    (await realpath(own).catch(() => null)) !== own
  )
    throw invalid();
  const handle = await open(own, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (
      !info.isFile() ||
      info.size < 32 ||
      info.size > (video ? 100 : 12) * 1024 * 1024
    )
      throw invalid();
    const hash = createHash('sha256');
    const input = handle.createReadStream({
      autoClose: false,
      end: info.size - 1,
    });
    if (target) {
      input.on('data', (part) => hash.update(part));
      await pipeline(
        input,
        createWriteStream(target, { flags: 'wx', mode: 0o600 }),
      );
    } else {
      for await (const chunk of input) hash.update(chunk);
    }
    if (input.bytesRead !== info.size) throw invalid();
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

// Bind the approved bytes, their order and the optional cover. A changed or
// deleted library entry invalidates a queued job before any outbound request.
export async function manifest(
  store: StudioRepository,
  s: BrandScope,
  input: MediaInput,
  dir?: string,
) {
  const base = describe(input);
  const { images } = input;
  const rows = await store.read.media.findMany({
    where: {
      ...brand(s),
      status: 'ready',
      deletedAt: null,
      OR: [
        { id: { in: images.map((i) => i.id) } },
        {
          path: {
            in: images.map((i) => i.thumbnail).filter((p): p is string => !!p),
          },
        },
      ],
    },
    select: {
      id: true,
      path: true,
      thumbnail: true,
      type: true,
      aiGenerated: true,
    },
  });
  const items = [];
  for (const [i, m] of images.entries()) {
    const entry = rows.find((x) => x.id === m.id && x.path === m.path);
    if (!entry || !['video', 'image'].includes(entry.type)) throw invalid();
    const video = entry.type === 'video';
    const target = dir ? staging + '/' + dir + '/' + i : undefined;
    const hash = await check(m.path, video, target);
    let cover: string | undefined;
    if (video && base.kind === 'reel' && m.thumbnail) {
      if (
        m.thumbnail !== entry.thumbnail &&
        !rows.some((x) => x.path === m.thumbnail && x.type === 'image')
      )
        throw invalid();
      cover = await check(
        m.thumbnail,
        false,
        target ? target + '-cover' : undefined,
      );
    }
    if (entry.aiGenerated && input.settings.made_with_ai == null)
      base.ai = true;
    items.push({
      hash,
      video,
      alt: m.alt || undefined,
      offset: video ? m.thumbnailTimestamp || 0 : undefined,
      cover,
    });
  }
  return { ...base, items };
}

export async function withStagedMedia<T>(work: (dir: string) => Promise<T>) {
  if ((await realpath(staging)) !== staging) throw invalid();
  const dir = randomBytes(32).toString('hex');
  const root = staging + '/' + dir;
  await mkdir(root, { mode: 0o700 });
  try {
    return await work(dir);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
