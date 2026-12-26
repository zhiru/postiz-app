import { studioAnalytics } from './studio.analytics';
import { stagedBy, studioUploads } from './studio.upload';
import { createTool } from '@mastra/core/tools';
import { normalizeCaptionSpacing } from '@gitroom/helpers/utils/sanitize.post.content';
import { submission } from '../database/prisma/studio/studio-instagram.media';
import {
  actor,
  channel,
  digest,
  key,
  postFields,
  Row,
  studioTool,
  version,
} from './studio.scope';
import { studioChannels } from './studio.channels';
import { deletionState, freeDraft, studioCalendar } from './studio.calendar';
import { studioCreation } from './studio.creation';
import type { PostsService } from '../database/prisma/posts/posts.service';
import type { StudioProviders } from './studio.providers';
import type { EncryptionService } from '../crypto/encryption.service';
import type { FlowsService } from '../database/prisma/flows/flows.service';
import type { StudioInstagramService } from '../database/prisma/studio/studio-instagram.service';
import z from 'zod';
import { PrismaService } from '../database/prisma/prisma.service';
import { Prisma } from '../database/prisma/generated/client';

const read = {
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
    idempotentHint: true,
  },
};
const localWrite = {
  annotations: { ...read.annotations, readOnlyHint: false },
};
function parse(value: string | null) {
  try {
    return JSON.parse(value || 'null');
  } catch {
    return null;
  }
}

function describe(p: Row, includeMedia = true) {
  const images = parse(p.image);
  const settings = parse(p.settings);
  const media = Array.isArray(images)
    ? images.flatMap((m) =>
        typeof m?.path === 'string'
          ? [
              {
                id: typeof m.id === 'string' ? m.id : undefined,
                path: m.path,
                thumbnail: typeof m.thumbnail === 'string' ? m.thumbnail : null,
              },
            ]
          : [],
      )
    : [];
  return {
    id: p.id,
    group: p.group,
    publishDate: p.publishDate.toISOString(),
    state: p.state,
    content: p.content,
    error: p.error ? 'Confira o erro no Mali Posts.' : null,
    // Recipient lists, transport settings and remote diagnostics are private.
    settings: {
      __type: p.integration.providerIdentifier,
      ...visibleSettings(p.integration.providerIdentifier, settings),
    },
    integrationId: p.integration.id,
    integrationName: p.integration.customName || p.integration.name,
    platform: p.integration.providerIdentifier,
    ...(includeMedia ? { attachments: media } : {}),
  };
}

const utc = (v: string) =>
  new Date(v.includes('T') && !/(Z|[+-]\d\d:\d\d)$/.test(v) ? v + 'Z' : v);
const date = z
  .string()
  .regex(
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)?)?$/,
  )
  .refine((v) => Number.isFinite(utc(v).getTime()), 'Use a valid UTC date.');
const mediaInput = z.union([
  z.string().min(1).max(2048),
  z
    .object({
      path: z.string().min(1).max(2048),
      alt: z.string().max(1000).optional(),
      thumbnail: z.string().nullish(),
      thumbnailTimestamp: z.number().nonnegative().optional(),
    })
    .strict(),
]);
const draftInput = z.object({
  idempotencyKey: z.string().min(8).max(160),
  socialPost: z
    .array(
      z.object({
        type: z.literal('draft'),
        date,
        integrationId: key,
        isPremium: z.boolean().optional(),
        settings: z
          .array(z.object({ key: z.string(), value: z.string() }))
          .max(20)
          .default([]),
        shortLink: z.literal(false).optional(),
        postsAndComments: z
          .array(
            z.object({
              content: z.string().max(30000),
              attachments: z.array(mediaInput).max(20),
            }),
          )
          .length(1),
      }),
    )
    .min(1)
    .max(12),
});
const failure = {
  output: {
    errors:
      'Confira a marca, a mídia e os campos do rascunho. Nenhum envio foi iniciado.',
  },
};
// Keep transport settings out of patches, including arbitrary callback URLs.
const instagramPatch = submission.shape.settings
  .omit({ __type: true, pq_notify: true, pq_ai_thread: true })
  .partial()
  .extend({ post_type: z.enum(['post', 'reel', 'story']).optional() })
  .strict();
const settingsByChannel: Record<string, z.ZodObject> = {
  instagram: instagramPatch,
  'instagram-standalone': instagramPatch,
  youtube: z.strictObject({
    title: z.string().trim().min(1).max(100).optional(),
    type: z.enum(['private', 'public', 'unlisted']).optional(),
    selfDeclaredMadeForKids: z.enum(['yes', 'no', '']).optional(),
    tags: z
      .array(
        z.strictObject({
          value: z.string().max(100),
          label: z.string().max(100),
        }),
      )
      .max(100)
      .optional(),
  }),
  gmb: z.strictObject({
    topicType: z.enum(['STANDARD', 'EVENT', 'OFFER']).optional(),
    callToActionType: z
      .enum([
        'NONE',
        'BOOK',
        'ORDER',
        'SHOP',
        'LEARN_MORE',
        'SIGN_UP',
        'GET_OFFER',
        'CALL',
      ])
      .optional(),
    callToActionUrl: z.url({ protocol: /^https$/ }).optional(),
    offerRedeemUrl: z.url({ protocol: /^https$/ }).optional(),
    eventTitle: z.string().max(200).optional(),
    eventStartDate: z.iso.date().optional(),
    eventEndDate: z.iso.date().optional(),
    eventStartTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    eventEndTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    offerCouponCode: z.string().max(200).optional(),
    offerTerms: z.string().max(2000).optional(),
  }),
};
function visibleSettings(
  provider: string,
  settings: Record<string, unknown> | null,
) {
  const schema = Object.hasOwn(settingsByChannel, provider)
    ? settingsByChannel[provider]
    : null;
  if (!schema || !settings) return {};
  return Object.fromEntries(
    Object.keys(schema.shape).flatMap((name) => {
      const parsed = schema.shape[name].safeParse(settings[name]);
      return parsed.success && parsed.data !== undefined
        ? [[name, parsed.data]]
        : [];
    }),
  );
}
function mergedSettings(
  post: Row,
  patch: Record<string, unknown> | undefined,
  fromPairs: boolean,
) {
  if (patch === undefined) return post.settings;
  const provider = post.integration.providerIdentifier;
  if (!Object.hasOwn(settingsByChannel, provider))
    throw Error('Unsupported channel');
  const existing = post.settings ? JSON.parse(post.settings) : {};
  const schema = settingsByChannel[provider];
  // The key/value protocol sends strings. A title or coupon that happens
  // to look like JSON is still text. Decode only when the field requires it.
  const candidate = fromPairs
    ? Object.fromEntries(
        Object.entries(patch).map(([name, value]) => {
          if (
            typeof value === 'string' &&
            Object.hasOwn(schema.shape, name) &&
            !schema.shape[name].safeParse(value).success
          )
            return [name, JSON.parse(value)];
          return [name, value];
        }),
      )
    : patch;
  const updates = schema.parse(candidate);
  if (
    !Object.keys(updates).length ||
    !existing ||
    Array.isArray(existing) ||
    typeof existing !== 'object' ||
    (existing.__type && existing.__type !== provider)
  )
    throw Error('Invalid settings');
  return JSON.stringify({ ...existing, ...updates, __type: provider });
}

const editable = z
  .object({
    id: key,
    version: z.string().min(1).max(120),
    content: z.string().max(30000).optional(),
    media: z
      .array(
        z
          .object({
            id: key.optional(),
            path: z.string().max(2048).optional(),
            alt: z.string().max(1000).optional(),
            thumbnail: z.string().nullish(),
            thumbnailTimestamp: z.number().nonnegative().nullish(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    dryRun: z.boolean().optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    normalizeSpacing: z.boolean().optional(),
    previewHash: z.string().max(100).optional(),
  })
  .strict();

async function editInside(
  tx: Prisma.TransactionClient,
  data: z.infer<typeof editable>,
  mode: 'preview' | 'edit' | 'settings',
) {
  const { organizationId, userId } = actor();
  const where = {
    id: data.id,
    organizationId,
    ...freeDraft,
    integration: { organizationId, disabled: false, deletedAt: null },
  };
  const post = await tx.post.findFirstOrThrow({
    where,
    select: postFields,
  });
  const profileId = post.profileId;
  if (
    !profileId ||
    profileId !== post.integration.profileId ||
    version(post) !== data.version
  )
    throw Error('Version changed');
  await tx.profileMember.findFirstOrThrow({
    where: {
      profileId,
      userId,
      role: { in: ['OWNER', 'MANAGER'] },
      profile: { organizationId, deletedAt: null },
    },
    select: { id: true },
  });
  let image = post.image;
  if (data.media) {
    const files = [];
    for (const a of data.media) {
      if (!a.path && !a.id) throw Error('Select a file');
      const f = await tx.media.findFirstOrThrow({
        where: {
          id: a.id,
          path: a.path,
          organizationId,
          profileId,
          deletedAt: null,
          status: 'ready',
        },
        select: {
          id: true,
          path: true,
          alt: true,
          thumbnail: true,
          thumbnailTimestamp: true,
        },
      });
      if (
        (a.thumbnail && a.thumbnail !== f.thumbnail) ||
        (a.thumbnailTimestamp != null &&
          a.thumbnailTimestamp !== f.thumbnailTimestamp)
      )
        throw Error('Thumbnail');
      const existing = parse(post.image);
      const old = Array.isArray(existing)
        ? existing.find((m) => m?.id === f.id && m?.path === f.path)
        : undefined;
      files.push({ ...old, ...f, alt: a.alt ?? old?.alt ?? f.alt });
    }
    image = JSON.stringify(files);
  }
  const raw = data.content ?? post.content;
  const content = data.normalizeSpacing ? normalizeCaptionSpacing(raw) : raw;
  const settings = mergedSettings(post, data.settings, mode === 'settings');
  if (!content.trim() && !parse(image)?.length) throw Error('Empty');
  const previewHash = digest([data.id, data.version, content, image, settings]);
  const apply = mode !== 'preview' && data.dryRun === false;
  const modified =
    content !== post.content ||
    image !== post.image ||
    settings !== post.settings;
  if (apply && modified) {
    if (mode !== 'settings' && previewHash !== data.previewHash)
      throw Error('Confirm preview');
    const changed = await tx.post.updateMany({
      where: {
        ...where,
        profileId,
        updatedAt: post.updatedAt,
        content: post.content,
        image: post.image,
        settings: post.settings,
      },
      data: { content, image, settings },
    });
    if (changed.count !== 1) throw Error('Conflict');
  }
  const row = apply
    ? await tx.post.findFirstOrThrow({ where, select: postFields })
    : post;
  return {
    output: {
      ...describe({ ...row, image, content, settings }),
      modified,
      before: apply ? undefined : describe(post),
      version: version(row),
      previewHash,
      dryRun: !apply,
    },
  };
}

function draftEdit(
  db: PrismaService,
  id: 'validatePostTool' | 'updatePostTool',
) {
  const preview = id === 'validatePostTool';
  return createTool({
    id,
    description: preview
      ? 'Confira uma edição sem alterar o rascunho. Devolve previewHash.'
      : 'Edite texto e mídias de um rascunho sem aprovação iniciada. Primeiro valide e envie previewHash e version. Nunca publica.',
    inputSchema: editable.omit({ settings: true }),
    mcp: preview ? read : localWrite,
    outputSchema: z.object({
      output: z.unknown().optional(),
      error: z.string().optional(),
    }),
    execute: async (data) => {
      try {
        return await db.$transaction(
          (tx) => editInside(tx, data, preview ? 'preview' : 'edit'),
          { isolationLevel: 'Serializable' },
        );
      } catch {
        return {
          error:
            'Confira a versão, a marca e se o rascunho já está em revisão.',
        };
      }
    },
  });
}

const patches = z
  .array(
    z.strictObject({
      id: key,
      changes: editable.omit({ id: true, dryRun: true }),
    }),
  )
  .min(1)
  .max(50);
function studioPatches(db: PrismaService) {
  return {
    postSettingsTool: studioTool(
      'postSettingsTool',
      'Ajuste propriedades de um rascunho sem revisão, usando a versão atual. A legenda e a data são preservadas.',
      z.strictObject({
        id: key,
        version: key,
        settings: z
          .array(
            z.strictObject({
              key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/),
              value: z.string().max(4096),
            }),
          )
          .min(1)
          .max(20),
      }),
      'destructive',
      async ({ id, version, settings }) => {
        if (new Set(settings.map((s) => s.key)).size !== settings.length)
          throw new Error('Duplicate key');
        const changes = Object.fromEntries(
          settings.map(({ key, value }) => [key, value]),
        );
        const { output } = await db.$transaction(
          (tx) =>
            editInside(
              tx,
              { id, version, settings: changes, dryRun: false },
              'settings',
            ),
          { isolationLevel: 'Serializable' },
        );
        return {
          output: {
            postId: output.id,
            version: output.version,
            publishDate: output.publishDate,
          },
        };
      },
    ),
    bulkUpdatePostsTool: studioTool(
      'bulkUpdatePostsTool',
      'Edite até 50 rascunhos. updatesJson contém [{id,changes:{version,content?,media?,settings?,normalizeSpacing?,previewHash?}}]. Primeiro simule, depois confirme cada previewHash com dryRun=false. Repita a mesma chave em caso de falha.',
      z.strictObject({
        updatesJson: z.string().max(500000),
        idempotencyKey: z.string().min(8).max(200),
        dryRun: z.boolean().default(true),
      }),
      'destructive',
      async ({ updatesJson, idempotencyKey, dryRun }) => {
        const { organizationId, userId } = actor();
        const updates = patches.parse(JSON.parse(updatesJson));
        if (new Set(updates.map((p) => p.id)).size !== updates.length)
          throw Error('Duplicate');
        const results = [];
        for (const { id, changes } of updates) {
          try {
            const item = await db.$transaction(
              async (tx) => {
                const operation =
                  'mb_' + digest([organizationId, userId, idempotencyKey, id]);
                const requestHash = digest(changes);
                if (!dryRun) {
                  const previous = await tx.postOperation.findUnique({
                    where: { id: operation },
                  });
                  if (previous) {
                    if (
                      previous.requestHash !== requestHash ||
                      previous.organizationId !== organizationId ||
                      !previous.profileId
                    )
                      throw Error('Conflict');
                    await tx.post.findFirstOrThrow({
                      where: {
                        id,
                        organizationId,
                        profileId: previous.profileId,
                        deletedAt: null,
                        profile: {
                          organizationId,
                          deletedAt: null,
                          members: {
                            some: {
                              userId,
                              role: { in: ['OWNER', 'MANAGER'] },
                            },
                          },
                        },
                        integration: {
                          organizationId,
                          profileId: previous.profileId,
                          deletedAt: null,
                        },
                      },
                      select: { id: true },
                    });
                    return { ...JSON.parse(previous.result!), replayed: true };
                  }
                }
                const { output } = await editInside(
                  tx,
                  { ...changes, id, dryRun },
                  'edit',
                );
                if (dryRun) return { ...output, status: 'preview' };
                const result = {
                  id,
                  status: output.modified ? 'updated' : 'skipped',
                  version: output.version,
                };
                const { profileId } = await tx.post.findFirstOrThrow({
                  where: { id, organizationId },
                  select: { profileId: true },
                });
                await tx.postOperation.create({
                  data: {
                    id: operation,
                    organizationId,
                    profileId,
                    requestHash,
                    result: JSON.stringify(result),
                  },
                });
                return result;
              },
              { isolationLevel: 'Serializable' },
            );
            results.push(item);
          } catch {
            results.push({
              id,
              status: 'failed',
              error: 'Confira a versão, a prévia, a chave e a marca.',
            });
          }
        }
        return { output: { dryRun, results } };
      },
    ),
  };
}

// Draft creation never calls delivery clients. A retry must match the entire original request.
export async function saveStudioDrafts(
  db: PrismaService,
  body: z.infer<typeof draftInput>,
) {
  const { organizationId, userId } = actor();
  const batch =
    'mcp-' + digest([organizationId, userId, body.idempotencyKey]).slice(0, 40);
  const request = digest(body);
  try {
    return await db.$transaction(
      async (tx) => {
        const output: Array<{
          integration: string;
          postId: string;
          previewUrl: string;
        }> = [];
        for (const [index, item] of body.socialPost.entries()) {
          const account = await tx.integration.findFirstOrThrow({
            where: {
              id: item.integrationId,
              organizationId,
              deletedAt: null,
              disabled: false,
            },
            select: channel,
          });
          const profileId = account.profileId;
          if (!profileId) throw new Error();
          await tx.profile.findFirstOrThrow({
            where: {
              organizationId,
              id: profileId,
              deletedAt: null,
              members: { some: { userId, role: { in: ['OWNER', 'MANAGER'] } } },
            },
            select: { id: true },
          });
          const [post] = item.postsAndComments;
          if (!post.content.trim() && !post.attachments.length)
            throw new Error();
          const image = [];
          for (const attachment of post.attachments) {
            const a =
              typeof attachment === 'string'
                ? { path: attachment }
                : attachment;
            // Older connectors select the brand when saving the draft. An upload
            // with no brand belongs only to the original authenticated creator.
            await tx.media.updateMany({
              where: {
                organizationId,
                profileId: null,
                deletedAt: null,
                status: 'ready',
                path: a.path,
                metadata: {
                  path: ['stagedBy'],
                  equals: stagedBy(organizationId, userId),
                },
              },
              data: { profileId, metadata: Prisma.DbNull },
            });
            const file = await tx.media.findFirstOrThrow({
              where: {
                organizationId,
                profileId,
                path: a.path,
                deletedAt: null,
                status: 'ready',
              },
              select: {
                id: true,
                path: true,
                thumbnail: true,
                thumbnailTimestamp: true,
                alt: true,
              },
            });
            if (
              (a.thumbnail && a.thumbnail !== file.thumbnail) ||
              (a.thumbnailTimestamp != null &&
                a.thumbnailTimestamp !== file.thumbnailTimestamp)
            )
              throw new Error();
            image.push({ ...file, alt: a.alt ?? file.alt });
          }
          const settings: Record<string, string> = {
            __type: account.providerIdentifier,
          };
          for (const pair of item.settings) {
            if (pair.key === '__type' && pair.value === settings.__type)
              continue;
            if (pair.key !== 'post_type' || !/^[a-z_]{1,30}$/.test(pair.value))
              throw new Error();
            settings.post_type = pair.value;
          }
          const id = batch + '-' + index;
          const data = {
            id,
            organizationId,
            profileId,
            integrationId: account.id,
            group: id,
            creationMethod: 'MCP' as const,
            batchId: 'mcp-' + request,
            state: 'DRAFT' as const,
            publishDate: utc(item.date),
            content: post.content,
            image: JSON.stringify(image),
            settings: JSON.stringify(settings),
          };
          await tx.post.createMany({ data: [data], skipDuplicates: true });
          await tx.post.findFirstOrThrow({
            where: { ...data, deletedAt: null, publishClaim: null },
            select: { id: true },
          });
          output.push({
            integration: account.id,
            postId: id,
            previewUrl: new URL(
              '/piloto?marca=' + profileId + '&post=' + id,
              process.env.FRONTEND_URL,
            ).href,
          });
        }
        return { output };
      },
      { isolationLevel: 'Serializable' },
    );
  } catch {
    return failure;
  }
}

const postSchema = z.object({
  id: z.string(),
  group: z.string(),
  content: z.string(),
  state: z.string(),
  publishDate: z.string(),
  platform: z.string(),
  integrationName: z.string(),
  integrationId: z.string(),
  error: z.string().nullable(),
  settings: z.unknown().optional(),
  attachments: z
    .array(
      z.object({
        id: z.string().optional(),
        path: z.string(),
        thumbnail: z.string().nullable(),
      }),
    )
    .optional(),
});
const byId = z.object({
  id: key,
  commentsPage: z.number().optional(),
  timeZone: z.string().optional(),
});
const pageSize = 50;

export function studioTools(
  db: PrismaService,
  available: Record<string, any>,
  services: {
    flows: FlowsService;
    calendar: StudioInstagramService;
    posts: PostsService;
    providers: StudioProviders;
    encryption: EncryptionService;
  },
) {
  const schema = available.integrationSchema;
  const preserved = schema
    ? {
        integrationSchema: createTool({
          id: 'integrationSchema',
          description: schema.description,
          mcp: read,
          inputSchema: schema.inputSchema,
          outputSchema: schema.outputSchema,
          execute: async (input: { integrationId?: string }, context) => {
            if (input.integrationId) {
              const { organizationId } = actor();
              const channel = await db.integration.findFirst({
                where: {
                  organizationId,
                  id: input.integrationId,
                  deletedAt: null,
                  clientProfile: { organizationId, deletedAt: null },
                },
                select: { id: true },
              });
              if (!channel) throw Error('Canal indisponível.');
            }
            return schema.execute(input, context);
          },
        }),
      }
    : {};
  const detail = (id: string) =>
    createTool({
      id,
      description:
        'Confira a publicação e seu estado no Mali Posts, sem disparar um envio.',
      inputSchema: byId,
      mcp: read,
      outputSchema: z.object({
        output: z.unknown().optional(),
        error: z.string().optional(),
      }),
      execute: async ({ id }) => {
        const { organizationId } = actor();
        const row = await db.post.findFirst({
          where: {
            organizationId,
            id,
            deletedAt: null,
            profile: { organizationId, deletedAt: null },
            integration: {
              organizationId,
              deletedAt: null,
              clientProfile: { organizationId, deletedAt: null },
            },
          },
          select: postFields,
        });
        if (
          !row ||
          !row.profileId ||
          row.profileId !== row.integration.profileId
        )
          return { error: 'Publicação indisponível.' };
        const data = describe(row);
        return {
          output: {
            ...data,
            version: version(row),
            releaseURL: row.releaseURL,
            remoteId: row.externalId || row.releaseId || undefined,
            removed:
              (await deletionState(db, organizationId, row)).status ===
              'deleted',
            posts: [
              {
                id: row.id,
                content: row.content,
                attachments: data.attachments,
              },
            ],
          },
        };
      },
    });
  return {
    ...preserved,
    ...studioUploads(db, services.providers),
    ...studioPatches(db),
    ...studioChannels(db, services.flows, services.providers),
    ...studioCalendar(
      db,
      services.calendar,
      services.posts,
      services.providers,
    ),
    ...studioCreation(db, services.providers, services.encryption),
    ...studioAnalytics(db),
    validatePostTool: draftEdit(db, 'validatePostTool'),
    updatePostTool: draftEdit(db, 'updatePostTool'),
    groupList: createTool({
      id: 'groupList',
      description:
        'Liste as marcas do espaço autorizado. Use o id como group ou customer.',
      mcp: read,
      inputSchema: z.object({}),
      outputSchema: z.object({
        output: z.array(z.object({ id: key, name: z.string() })),
      }),
      execute: async () => ({
        output: await db.profile.findMany({
          where: { organizationId: actor().organizationId, deletedAt: null },
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        }),
      }),
    }),
    integrationList: createTool({
      id: 'integrationList',
      description: 'Liste os canais da marca (group) ou do espaço autorizado.',
      mcp: read,
      inputSchema: z.object({ group: key.optional() }),
      outputSchema: z.object({
        output: z.array(
          z.object({
            id: key,
            name: z.string(),
            platform: z.string(),
            picture: z.string(),
            profileId: z.string().nullable(),
            disabled: z.boolean(),
            refreshNeeded: z.boolean(),
          }),
        ),
      }),
      execute: async ({ group }) => {
        const { organizationId } = actor();
        const rows = await db.integration.findMany({
          where: {
            organizationId,
            profileId: group,
            deletedAt: null,
            clientProfile: { organizationId, deletedAt: null },
          },
          select: channel,
          orderBy: { name: 'asc' },
        });
        return {
          output: rows.map((r) => ({
            id: r.id,
            profileId: r.profileId,
            platform: r.providerIdentifier,
            name: r.customName || r.name,
            picture: r.picture || '/no-picture.jpg',
            disabled: r.disabled,
            refreshNeeded: r.refreshNeeded,
          })),
        };
      },
    }),
    postsListTool: createTool({
      id: 'postsListTool',
      description:
        'Consulte o calendário em UTC. Use customer para limitar a uma marca. 50 itens por página.',
      mcp: read,
      inputSchema: z.object({
        startDate: date,
        endDate: date,
        customer: key.optional(),
        includeAttachments: z.boolean().optional(),
        page: z.number().int().min(0).max(100000).optional(),
      }),
      outputSchema: z.object({
        output: z.object({
          posts: z.array(postSchema),
          page: z.number(),
          hasMore: z.boolean(),
          total: z.number(),
        }),
      }),
      execute: async (input) => {
        const { organizationId } = actor();
        const page = input.page ?? 0;
        const where = {
          organizationId,
          profileId: input.customer ?? { not: null },
          deletedAt: null,
          profile: { organizationId, deletedAt: null },
          integration: {
            organizationId,
            deletedAt: null,
            profileId: input.customer,
            clientProfile: { organizationId, deletedAt: null },
          },
          publishDate: { gte: utc(input.startDate), lte: utc(input.endDate) },
          parentPostId: null,
        };
        const [rows, total] = await db.$transaction([
          db.post.findMany({
            where,
            select: postFields,
            orderBy: [{ publishDate: 'asc' }, { id: 'asc' }],
            take: pageSize,
            skip: page * pageSize,
          }),
          db.post.count({ where }),
        ]);
        return {
          output: {
            posts: rows.map((p) => describe(p, !!input.includeAttachments)),
            total,
            page,
            hasMore: (page + 1) * pageSize < total,
          },
        };
      },
    }),
    getPostTool: detail('getPostTool'),
    getPostExecutionTool: detail('getPostExecutionTool'),
    listCommentAutomationsTool: createTool({
      id: 'listCommentAutomationsTool',
      description:
        'Consulte os fluxos e a situação de cada automação. Não ativa nem reenvia mensagens.',
      mcp: read,
      inputSchema: z.object({ integrationId: key.optional() }),
      outputSchema: z.object({ output: z.array(z.unknown()) }),
      execute: async ({ integrationId }) => ({
        output: await db.flow.findMany({
          where: {
            organizationId: actor().organizationId,
            integrationId,
            deletedAt: null,
            profile: {
              organizationId: actor().organizationId,
              deletedAt: null,
            },
            integration: {
              organizationId: actor().organizationId,
              deletedAt: null,
              clientProfile: {
                organizationId: actor().organizationId,
                deletedAt: null,
              },
            },
          },
          select: {
            id: true,
            name: true,
            status: true,
            integrationId: true,
            profileId: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
      }),
    }),
    integrationSchedulePostTool: createTool({
      id: 'integrationSchedulePostTool',
      description:
        'Salve somente rascunhos. Reutilize a chave ao repetir. Agendamento e envio precisam de confirmação no painel.',
      mcp: localWrite,
      inputSchema: draftInput,
      outputSchema: z.object({
        output: z.union([
          z.array(
            z.object({
              integration: z.string(),
              postId: key,
              previewUrl: z.string(),
            }),
          ),
          z.object({ errors: z.string() }),
        ]),
      }),
      execute: (body) => saveStudioDrafts(db, body),
    }),
  };
}
