import { createTool } from '@mastra/core/tools';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Request, Response } from 'express';
import multer from 'multer';
import z from 'zod';
import { PrismaService } from '../database/prisma/prisma.service';
import { LocalStorage } from '../upload/local.storage';
import {
  detectUploadType,
  discardTempFile,
  uploadTempDir,
} from '../upload/uploaded.file';
import { getMaxSize } from '../upload/custom.upload.validation';
import { getAuth } from './async.storage';
import { OAuthService } from '../database/prisma/oauth/oauth.service';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { isBillingEnabled } from '@gitroom/helpers/utils/billing.enabled';
import { importedGrantId, studioGrant } from './studio.grant';

const manifest = z
  .object({
    filename: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[^\\/\x00-\x1f\x7f]+$/),
    mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(100 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    adjust: z.literal(false).optional(),
    profileId: z
      .string()
      .regex(/^[\w-]{1,90}$/)
      .optional(),
    idempotencyKey: z.string().min(8).max(200),
  })
  .strict();
const inline = manifest.omit({ sizeBytes: true, sha256: true }).extend({
  base64: z
    .string()
    .min(4)
    .max(6 * 1024 * 1024),
});
type Manifest = z.infer<typeof manifest>;
const ticketId = z.string().regex(/^mu_[a-f0-9]{64}$/);
const outputSchema = z.object({
  status: z.string().optional(),
  id: z.string().optional(),
  path: z.string().optional(),
  originalPath: z.string().optional(),
  uploadId: z.string().optional(),
  uploadUrl: z.string().optional(),
  method: z.literal('POST').optional(),
  uploadHeaders: z.object({ 'X-Postiz-Upload-Ticket': z.string() }).optional(),
  expiresAt: z.string().optional(),
  progress: z.number().nullable().optional(),
  error: z.object({ code: z.string(), message: z.string() }).optional(),
});
const denied = {
  error: {
    code: 'UPLOAD_REJECTED',
    message: 'Confira o arquivo, a marca e a chave de repetição.',
  },
};
const digest = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');
const hash = (data: unknown) => digest(JSON.stringify(data));
function identity() {
  const auth = getAuth<{
    id: string;
    studioUserId: string;
    studioGrantId: string;
    studioGrantVersion: string;
  }>();
  if (
    !auth?.studioUserId ||
    !auth.id ||
    !auth.studioGrantId ||
    !auth.studioGrantVersion
  )
    throw Error('Workspace required');
  return {
    organizationId: auth.id,
    userId: auth.studioUserId,
    grantId: auth.studioGrantId,
    grantVersion: auth.studioGrantVersion,
  };
}

// Older clients upload before choosing a channel. Only their own pending
// files can be assigned, once, inside the transaction that saves the draft.
export const stagedBy = (org: string, user: string) => hash(['mcp', org, user]);

type Claim = {
  id: string;
  organizationId: string;
  profileId: string | null;
  requestHash: string;
  result: string | null;
};
type Transfer = Omit<Manifest, 'idempotencyKey'> & {
  userId: string;
  grantId: string;
  grantVersion: string;
  ticket: string;
  expires: number;
  saved?: { id: string; path: string };
};

async function allowed(
  db: PrismaService,
  org: string,
  user: string,
  profileId: string | null,
) {
  const profiles = await db.profile.findMany({
    where: {
      organizationId: org,
      deletedAt: null,
      ...(profileId ? { id: profileId } : {}),
    },
    select: {
      members: {
        where: {
          userId: user,
          role: { in: ['OWNER', 'MANAGER'] },
          user: { activated: true, deletedAt: null },
        },
        select: { userId: true },
      },
    },
  });
  if (!profiles.length || profiles.some((p) => !p.members.length))
    throw Error('Permission required');
}

async function status(db: PrismaService, record: Claim) {
  const state: Transfer = JSON.parse(record.result!);
  if (state.userId !== identity().userId) throw Error('Invalid user');
  if (state.saved) {
    // A replay must not return stale paths after deletion, archival or a move.
    await db.media.findFirstOrThrow({
      where: {
        ...mediaScope(record.profileId ?? undefined),
        ...state.saved,
        status: 'ready',
      },
      select: { id: true },
    });
  }
  return state.saved
    ? {
        ...state.saved,
        uploadId: record.id,
        originalPath: state.saved.path,
        status: 'ready',
        progress: 100,
      }
    : { uploadId: record.id, status: 'awaiting_upload', progress: 0 };
}

async function reserve(db: PrismaService, dto: Manifest) {
  if (dto.sizeBytes > getMaxSize(dto.mimeType)) throw Error('Too large');
  const { idempotencyKey, ...file } = dto;
  const { organizationId, userId, grantId, grantVersion } = identity();
  const profileId = file.profileId || null;
  await allowed(db, organizationId, userId, profileId);
  const id = 'mu_' + hash([organizationId, userId, idempotencyKey]);
  const requestHash = hash(file);
  const ticket = randomBytes(32).toString('hex');
  const expires = Date.now() + 600000;
  const result = JSON.stringify({
    ...file,
    userId,
    grantId,
    grantVersion,
    ticket: digest(ticket),
    expires,
  });
  const record = { id, organizationId, profileId, requestHash, result };
  const inserted = await db.postOperation.createMany({
    data: [record],
    skipDuplicates: true,
  });
  if (inserted.count === 0) {
    const prior = await db.postOperation.findFirstOrThrow({
      where: { id, organizationId, profileId, requestHash },
    });
    if (JSON.parse(prior.result!).saved) return { record: prior };
    const rotated = await db.postOperation.updateMany({
      where: prior,
      data: { result },
    });
    if (!rotated.count) throw Error('Concurrent transfer');
  }
  return { record, ticket, expires };
}

// A multipart ticket outlives the MCP request. Revalidate the exact grant
// after reading the file, including membership and any legacy revocation.
async function activeTransfer(
  db: PrismaService,
  oauth: OAuthService,
  record: Claim,
  state: Transfer,
) {
  const { grantId, grantVersion, userId } = state;
  if (!grantId || !grantVersion || state.expires <= Date.now())
    throw Error('Expired ticket');
  const saved = await db.oAuthAuthorization.findFirstOrThrow({
    where: {
      id: grantId,
      organizationId: record.organizationId,
      userId,
      revokedAt: null,
    },
    select: { accessToken: true },
  });
  if (!saved.accessToken || importedGrantId(saved.accessToken) !== grantVersion)
    throw Error('Grant changed');
  const token = AuthService.fixedDecryption(saved.accessToken);
  const grant = await oauth.getOrgByOAuthToken(token);
  if (
    !grant ||
    grant.id !== grantId ||
    (isBillingEnabled() && !grant.organization.subscription) ||
    !(await studioGrant(db, grant, token))
  )
    throw Error('Grant unavailable');
}

async function storeFile(
  db: PrismaService,
  record: Claim,
  file: Express.Multer.File,
  oauth?: OAuthService,
) {
  const state: Transfer = JSON.parse(record.result!);
  if (
    file.size !== state.sizeBytes ||
    (await detectUploadType(file))?.mime !== state.mimeType
  )
    throw Error('Invalid media');
  const sum = createHash('sha256');
  if (file.buffer) sum.update(file.buffer);
  else for await (const part of createReadStream(file.path)) sum.update(part);
  if (sum.digest('hex') !== state.sha256.toLowerCase())
    throw Error('Wrong digest');
  const { organizationId, profileId } = record;
  if (oauth) await activeTransfer(db, oauth, record, state);
  await allowed(db, organizationId, state.userId, profileId);
  if (!process.env.UPLOAD_DIRECTORY || process.env.STORAGE_PROVIDER !== 'local')
    throw Error('Local storage required');
  const storage = new LocalStorage(process.env.UPLOAD_DIRECTORY);
  const uploaded = await storage.uploadFile(file);
  const saved = { id: randomUUID(), path: String(uploaded.path) };
  const result = JSON.stringify({ ...state, ticket: null, saved });
  // The compare-and-swap also protects a repeated, overlapping multipart POST.
  try {
    await db.$transaction(async (tx) => {
      const grant = await tx.oAuthAuthorization.findFirstOrThrow({
        where: {
          id: state.grantId,
          organizationId,
          userId: state.userId,
          revokedAt: null,
          oauthApp: { deletedAt: null, dynamic: true },
          user: { activated: true, deletedAt: null },
          organization: {
            deletedAt: null,
            users: {
              some: {
                userId: state.userId,
                disabled: false,
                role: { in: ['ADMIN', 'SUPERADMIN'] },
              },
            },
          },
        },
        select: { accessToken: true },
      });
      if (
        !grant.accessToken ||
        importedGrantId(grant.accessToken) !== state.grantVersion ||
        state.expires <= Date.now()
      )
        throw Error('Upload expired');
      const claimed = await tx.postOperation.updateMany({
        where: record,
        data: { result },
      });
      if (claimed.count !== 1) throw Error('Ticket already spent');
      await tx.media.create({
        data: {
          ...saved,
          organizationId,
          profileId,
          originalPath: saved.path,
          originalName: state.filename,
          name: uploaded.filename,
          fileSize: file.size,
          type: state.mimeType === 'video/mp4' ? 'video' : 'image',
          ...(profileId
            ? {}
            : {
                metadata: { stagedBy: stagedBy(organizationId, state.userId) },
              }),
        },
      });
    });
  } catch {
    // On an ambiguous commit keep the file if the new row exists or cannot be checked.
    const exists = await db.media
      .count({ where: { id: saved.id, organizationId } })
      .catch(() => 1);
    if (!exists) await storage.removeFile(saved.path);
    throw Error('Unable to save');
  }
  return {
    ...saved,
    originalPath: saved.path,
    uploadId: record.id,
    status: 'ready',
    progress: 100,
  };
}

export function receiveStudioMedia(db: PrismaService, oauth: OAuthService) {
  return async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const id = req.path.slice(1);
      const ticket = req.get('x-postiz-upload-ticket');
      if (
        req.method !== 'POST' ||
        !ticket ||
        !ticketId.safeParse(id).success ||
        !/^[a-f0-9]{64}$/.test(ticket)
      )
        throw Error('Invalid ticket');
      const record = await db.postOperation.findUniqueOrThrow({
        where: { id },
      });
      const state: Transfer = JSON.parse(record.result!);
      if (
        state.saved ||
        state.expires <= Date.now() ||
        state.ticket !== digest(ticket)
      )
        throw Error('Expired ticket');
      const read = multer({
        dest: uploadTempDir(),
        limits: {
          files: 1,
          fields: 0,
          fileSize: state.sizeBytes,
          parts: 2,
        },
      }).single('file');
      await new Promise<void>((resolve, reject) =>
        read(req, res, (e) => (e ? reject(e) : resolve())),
      );
      if (!req.file) throw Error('Missing file');
      res.json(await storeFile(db, record, req.file, oauth));
    } catch {
      res.status(400).json(denied);
    } finally {
      if (req.file) await discardTempFile(req.file);
    }
  };
}

const read = {
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
    idempotentHint: true,
  },
};
const write = { annotations: { ...read.annotations, readOnlyHint: false } };
function mediaScope(profileId?: string) {
  const { organizationId, userId } = identity();
  const active = { profile: { organizationId, deletedAt: null } };
  return {
    organizationId,
    deletedAt: null,
    ...(profileId
      ? { profileId, ...active }
      : {
          OR: [
            active,
            {
              profileId: null,
              metadata: {
                path: ['stagedBy'],
                equals: stagedBy(organizationId, userId),
              },
            },
          ],
        }),
  };
}

export function studioUploads(db: PrismaService) {
  return {
    mediaListTool: createTool({
      id: 'mediaListTool',
      mcp: read,
      description:
        'Liste mídias das marcas ativas ou filtre por profileId. A primeira página é 1.',
      inputSchema: z.object({
        page: z.number().int().min(1).max(100000).default(1),
        search: z.string().max(200).optional(),
        profileId: manifest.shape.profileId,
      }),
      outputSchema: z.object({
        pages: z.number(),
        output: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            originalName: z.string().nullable(),
            path: z.string(),
            createdAt: z.string(),
            aiGenerated: z.boolean(),
          }),
        ),
      }),
      execute: async ({ page, search, profileId }) => {
        const contains = { contains: search, mode: 'insensitive' as const };
        const where = {
          ...mediaScope(profileId),
          status: 'ready',
          ...(search && {
            AND: [{ OR: [{ name: contains }, { originalName: contains }] }],
          }),
        };
        const [count, rows] = await db.$transaction([
          db.media.count({ where }),
          db.media.findMany({
            where,
            take: 20,
            skip: (page - 1) * 20,
            orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
            select: {
              id: true,
              name: true,
              originalName: true,
              path: true,
              createdAt: true,
              aiGenerated: true,
            },
          }),
        ]);
        return {
          pages: Math.ceil(count / 20),
          output: rows.map((r) => ({
            ...r,
            createdAt: r.createdAt.toISOString(),
            aiGenerated: !!r.aiGenerated,
          })),
        };
      },
    }),
    mediaStatusTool: createTool({
      id: 'mediaStatusTool',
      mcp: read,
      description: 'Confira o estado do arquivo pelo ID.',
      inputSchema: z.object({ id: z.string().min(1).max(128) }),
      outputSchema: z.object({
        id: z.string().optional(),
        path: z.string().optional(),
        status: z.string().optional(),
        error: z.string().optional(),
      }),
      execute: async ({ id }) =>
        (await db.media.findFirst({
          where: { ...mediaScope(), id },
          select: { id: true, path: true, status: true },
        })) ?? { error: 'Mídia indisponível.' },
    }),
    prepareMediaUpload: createTool({
      id: 'prepareMediaUpload',
      description:
        'Prepare um arquivo local JPG, PNG, WebP (10 MiB) ou MP4 (100 MiB). Envie no campo multipart file com os cabeçalhos privados. Informe profileId da marca se disponível.',
      mcp: write,
      inputSchema: manifest,
      outputSchema,
      execute: async (input) => {
        try {
          const { record, ticket, expires } = await reserve(db, input);
          if (!ticket || !expires) return await status(db, record);
          return {
            ...(await status(db, record)),
            method: 'POST' as const,
            uploadUrl: new URL(
              '/api/studio-transfer/' + record.id,
              process.env.FRONTEND_URL,
            ).href,
            uploadHeaders: { 'X-Postiz-Upload-Ticket': ticket },
            expiresAt: new Date(expires).toISOString(),
          };
        } catch {
          return denied;
        }
      },
    }),
    completeMediaUpload: createTool({
      id: 'completeMediaUpload',
      description:
        'Confira o recebimento de um arquivo privado enviado pelo ChatGPT.',
      mcp: read,
      inputSchema: z.object({ uploadId: ticketId }),
      outputSchema,
      execute: async ({ uploadId }) => {
        try {
          return await status(
            db,
            await db.postOperation.findFirstOrThrow({
              where: {
                id: uploadId,
                organizationId: identity().organizationId,
              },
            }),
          );
        } catch {
          return denied;
        }
      },
    }),
    uploadMediaTool: createTool({
      id: 'uploadMediaTool',
      description:
        'Salve uma mídia local em base64 (até 6 MiB codificados). Informe profileId da marca. Para arquivos maiores use prepareMediaUpload.',
      mcp: write,
      inputSchema: inline,
      outputSchema,
      execute: async ({ base64, ...data }) => {
        try {
          const buffer = Buffer.from(base64, 'base64');
          if (!buffer.length || buffer.toString('base64') !== base64)
            throw Error('Invalid file');
          const { record, ticket } = await reserve(db, {
            ...data,
            sizeBytes: buffer.length,
            sha256: digest(buffer),
          });
          if (!ticket) return await status(db, record);
          return await storeFile(db, record, {
            buffer,
            originalname: data.filename,
            size: buffer.length,
            mimetype: data.mimeType,
          } as Express.Multer.File);
        } catch {
          return denied;
        }
      },
    }),
  };
}
