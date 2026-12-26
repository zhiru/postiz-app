import { studioAnalytics } from './studio.analytics';
import { stagedBy, studioUploads } from './studio.upload';
import { createTool } from '@mastra/core/tools';
import { createHash } from 'node:crypto';
import z from 'zod';
import { getAuth } from './async.storage';
import { PrismaService } from '../database/prisma/prisma.service';
import { Prisma } from '../database/prisma/generated/client';

const key = z.string().regex(/^[\w-]{1,100}$/);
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
const channel = {
  id: true,
  profileId: true,
  name: true,
  customName: true,
  picture: true,
  providerIdentifier: true,
  disabled: true,
  refreshNeeded: true,
};
const postFields = {
  id: true,
  group: true,
  content: true,
  publishDate: true,
  updatedAt: true,
  state: true,
  error: true,
  image: true,
  settings: true,
  releaseURL: true,
  integration: { select: channel },
} satisfies Prisma.PostSelect;
type Row = Prisma.PostGetPayload<{ select: typeof postFields }>;

function actor() {
  const auth = getAuth<{ id: string; studioUserId: string }>();
  if (!auth?.id || !auth.studioUserId)
    throw new Error('Workspace authorization required');
  return { organizationId: auth.id, userId: auth.studioUserId };
}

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
      post_type: settings?.post_type,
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
const digest = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');
const version = (row: Row) =>
  digest([
    row.id,
    row.updatedAt,
    row.state,
    row.content,
    row.image,
    row.settings,
  ]);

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
    normalizeSpacing: z.literal(false).optional(),
    previewHash: z.string().max(100).optional(),
  })
  .strict();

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
    inputSchema: editable,
    mcp: preview ? read : localWrite,
    outputSchema: z.object({
      output: z.unknown().optional(),
      error: z.string().optional(),
    }),
    execute: async (data) => {
      const { organizationId, userId } = actor();
      try {
        return await db.$transaction(
          async (tx) => {
            const where = {
              id: data.id,
              organizationId,
              state: 'DRAFT' as const,
              parentPostId: null,
              deletedAt: null,
              publishClaim: null,
              reviewLinks: { none: {} },
              comments: { none: {} },
              integration: { organizationId, disabled: false, deletedAt: null },
            };
            const post = await tx.post.findFirstOrThrow({
              where,
              select: { ...postFields, profileId: true },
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
                files.push({ ...f, alt: a.alt ?? f.alt });
              }
              image = JSON.stringify(files);
            }
            const content = data.content ?? post.content;
            if (!content.trim() && !parse(image)?.length) throw Error('Empty');
            const previewHash = digest([data.id, data.version, content, image]);
            const apply = !preview && data.dryRun === false;
            if (apply) {
              if (previewHash !== data.previewHash)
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
                data: { content, image },
              });
              if (changed.count !== 1) throw Error('Conflict');
            }
            const row = apply
              ? await tx.post.findFirstOrThrow({ where, select: postFields })
              : post;
            return {
              output: {
                ...describe({ ...row, image, content }),
                version: version(row),
                previewHash,
                dryRun: !apply,
              },
            };
          },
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

// Only this entry point writes. Neither scheduler nor delivery clients are in
// scope. An existing draft must match the entire original request on retry.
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

export function studioTools(db: PrismaService, available: Record<string, any>) {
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
        if (!row) return { error: 'Publicação indisponível.' };
        const data = describe(row);
        return {
          output: {
            ...data,
            version: version(row),
            releaseURL: row.releaseURL,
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
    ...studioUploads(db),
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
