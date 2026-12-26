import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

type MediaReference = { id?: string; path?: string; thumbnail?: string };
type Scope = { organizationId: string; profileId: string | null };
type TransferPost = {
  id: string;
  image: string | null;
  settings: string | null;
  state: string;
  intervalInDays: number | null;
  deletedAt: Date | null;
  importedFromPlatform: boolean;
  recurringSourceId: string | null;
};

// A file may still be needed by other channels. Keep the original library row
// and remap only references on this channel. MediaRepository.findMediaReferencingPaths
// already protects files shared by multiple rows from physical deletion.
export async function copyChannelMedia(
  tx: Prisma.TransactionClient,
  integrationId: string,
  source: Scope,
  target: Scope,
  posts: TransferPost[]
) {
  const nodes = await tx.flowNode.findMany({
    where: {
      flow: { organizationId: source.organizationId, integrationId },
      type: 'SEND_DM',
    },
    select: { id: true, data: true },
  });
  const ids = new Set<string>();
  const paths = new Set<string>();
  const images = new Map<
    string,
    { refs: MediaReference[]; settings?: { cover: MediaReference } }
  >();
  const configs = new Map<string, { media: MediaReference }>();
  try {
    for (const post of posts) {
      // Platform history uses remote IDs, except for snapshots of local templates.
      if (post.importedFromPlatform && !post.recurringSourceId) continue;
      const refs: MediaReference[] = JSON.parse(post.image || '[]') || [];
      if (!Array.isArray(refs)) return false;
      const settings = JSON.parse(post.settings || '{}');
      const hasCover = !!settings?.cover?.path;
      if (!refs.length && !hasCover) continue;
      images.set(post.id, { refs, settings: hasCover ? settings : undefined });
      for (const ref of hasCover ? [...refs, settings.cover] : refs) {
        if (
          !ref ||
          (typeof ref.id !== 'string' && typeof ref.path !== 'string')
        )
          return false;
        if (typeof ref.id === 'string') ids.add(ref.id);
        if (typeof ref.path === 'string') paths.add(ref.path);
        if (typeof ref.thumbnail === 'string') paths.add(ref.thumbnail);
      }
    }
    for (const node of nodes) {
      const config = JSON.parse(node.data || '{}');
      if (config?.media) {
        if (typeof config.media.id !== 'string') return false;
        ids.add(config.media.id);
        configs.set(node.id, config);
      }
    }
  } catch {
    // An unreadable reference must never be moved into an unresolvable scope.
    return false;
  }
  if (!ids.size && !paths.size) return true;

  const media = await tx.media.findMany({
    where: {
      organizationId: source.organizationId,
      deletedAt: null,
      AND: [
        { OR: [{ profileId: source.profileId }, { profileId: null }] },
        {
          OR: [
            { id: { in: [...ids] } },
            { path: { in: [...paths] } },
            { originalPath: { in: [...paths] } },
          ],
        },
      ],
    },
    select: {
      id: true,
      name: true,
      originalName: true,
      path: true,
      originalPath: true,
      metadata: true,
      fileSize: true,
      type: true,
      thumbnail: true,
      alt: true,
      thumbnailTimestamp: true,
      status: true,
    },
  });
  const byId = new Map(media.map((row) => [row.id, row]));
  const byPath = new Map(media.map((row) => [row.path, row]));
  for (const row of media) {
    if (row.originalPath) byPath.set(row.originalPath, row);
  }
  const copies = new Map<string, Prisma.MediaCreateManyInput>();
  const copy = (row: (typeof media)[number]) => {
    if (!copies.has(row.id)) {
      copies.set(row.id, {
        ...row,
        ...target,
        id: randomUUID(),
        metadata: row.metadata ?? Prisma.DbNull,
      });
    }
    return copies.get(row.id)!.id!;
  };
  const changed: { id: string; image?: string; settings?: string }[] = [];
  for (const post of posts) {
    const data = images.get(post.id);
    if (!data) continue;
    const { refs, settings } = data;
    // Only non-recurring published posts can safely outlive their local files.
    const required =
      !post.deletedAt && (post.state !== 'PUBLISHED' || !!post.intervalInDays);
    for (const ref of settings ? [...refs, settings.cover] : refs) {
      const row = ref.path ? byPath.get(ref.path) : byId.get(ref.id);
      if (row?.status === 'ready') ref.id = copy(row);
      else if (required) return false;
      else delete ref.id;
      if (ref.thumbnail) {
        const cover = byPath.get(ref.thumbnail);
        if (cover?.status === 'ready') copy(cover);
        else if (required) return false;
      }
    }
    changed.push({
      id: post.id,
      ...(refs.length ? { image: JSON.stringify(refs) } : {}),
      ...(settings ? { settings: JSON.stringify(settings) } : {}),
    });
  }
  for (const config of configs.values()) {
    const row = byId.get(config.media.id);
    if (row?.status !== 'ready') return false;
    config.media.id = copy(row);
  }

  if (copies.size) await tx.media.createMany({ data: [...copies.values()] });
  for (const { id, ...data } of changed) {
    await tx.post.update({
      where: { id, organizationId: source.organizationId, integrationId },
      data,
      select: { id: true },
    });
  }
  for (const [id, config] of configs) {
    await tx.flowNode.update({
      where: {
        id,
        flow: { organizationId: source.organizationId, integrationId },
      },
      data: { data: JSON.stringify(config) },
      select: { id: true },
    });
  }
  return true;
}
