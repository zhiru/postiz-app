import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { ownUploadPath } from './read.or.fetch';

const mime: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

// Only files already selected by organization, profile and ready status.
export async function localAttachment(
  url: string,
  maximum: number,
  inspectOnly = false,
) {
  const file = ownUploadPath(url);
  const type = mime[url.split('.').pop()?.toLowerCase() || ''];
  if (
    !file ||
    !type ||
    !/\/uploads\/(?:pilot|\d{4}\/\d\d\/\d\d)\/[a-zA-Z0-9_-]+\.[a-z0-9]+$/i.test(
      url,
    ) ||
    (await realpath(file)) !== file
  )
    throw Error('Attachment unavailable');
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let stream = false;
  try {
    const info = await fd.stat();
    if (!info.isFile() || !info.size || info.size > maximum)
      throw Error('Invalid attachment size');
    if (inspectOnly) return new Response(null);
    const body = Readable.toWeb(
      fd.createReadStream({ end: info.size - 1 }),
    ) as ReadableStream;
    stream = true;
    return new Response(body, {
      headers: { 'content-type': type, 'content-length': String(info.size) },
    });
  } finally {
    if (!stream) await fd.close();
  }
}
