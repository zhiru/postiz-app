import { lstat, realpath } from 'node:fs/promises';
import type { PilotDraft } from '../posts/pilot-reviews.repository';

export function localFile(raw: unknown, origin = process.env.FRONTEND_URL) {
  if (typeof raw !== 'string') return null;
  const path =
    origin && raw.startsWith(origin + '/') ? raw.slice(origin.length) : raw;
  return /^\/uploads\/(?:pilot|\d{4}\/\d{2}\/\d{2})\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp|gif|avif|mp4|mov|webm|m4v)$/i.test(
    path,
  )
    ? path
    : null;
}
export type Asset = {
  path: string | null;
  alt: string;
  video: boolean;
  duration?: number;
};
export function localReviewMedia(p: Pick<PilotDraft, 'image'>): Asset[] {
  try {
    if (!p.image) return [];
    const media = JSON.parse(p.image);
    if (!Array.isArray(media) || media.length > 20) throw new Error();
    return media.map((file) => {
      const path = localFile(file?.path);
      return {
        path,
        alt: typeof file?.alt === 'string' ? file.alt.slice(0, 250) : 'Mídia',
        video: /\.(mp4|mov|webm|m4v)$/i.test(path || ''),
        duration:
          typeof file?.durationSeconds === 'number'
            ? file.durationSeconds
            : undefined,
      };
    });
  } catch {
    return [{ path: null, alt: '', video: false }];
  }
}

export async function onDisk(path: string) {
  try {
    const file = await lstat(path);
    return file.isFile() && !!file.size && (await realpath(path)) === path;
  } catch {
    return false;
  }
}

export async function retainAvailableFiles(allowed: Set<string>) {
  const unique = Array.from(allowed);
  for (let i = 0; i < unique.length; i += 20) {
    await Promise.all(
      unique.slice(i, i + 20).map(async (path) => {
        if (!(await onDisk(path))) allowed.delete(path);
      }),
    );
  }
}
