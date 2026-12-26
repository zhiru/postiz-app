import { createTool } from '@mastra/core/tools';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdtemp,
  readFile,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { FfmpegService } from '../media/ffmpeg.service';
import { key, studioTool } from './studio.scope';
import type { StudioProviders } from './studio.providers';
import { UPLOAD_WIDGET_URI } from './ui/upload.widget';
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
  state: Transfer | Session,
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
  aiGenerated = false,
) {
  const state: Transfer = JSON.parse(record.result!);
  const session: Session | undefined = record.id.startsWith('mw_')
    ? JSON.parse(record.result!)
    : undefined;
  if (session) {
    if (session.files.length >= 20) throw Error('Upload session full');
    state.filename = manifest.shape.filename.parse(file.originalname);
    const info = await detectUploadType(file);
    if (info?.mime === 'video/quicktime') {
      if (file.size > 100 * 1024 * 1024) throw Error('Invalid size');
      const buffer = await compatibleVideo(file.path);
      file = { ...file, buffer, size: buffer.length, mimetype: 'video/mp4' };
    }
    state.mimeType = manifest.shape.mimeType.parse(
      (await detectUploadType(file))?.mime,
    );
    if (file.size > getMaxSize(state.mimeType)) throw Error('Too large');
    state.sizeBytes = file.size;
  }
  if (
    file.size !== state.sizeBytes ||
    (await detectUploadType(file))?.mime !== state.mimeType
  )
    throw Error('Invalid media');
  const sum = createHash('sha256');
  if (file.buffer) sum.update(file.buffer);
  else for await (const part of createReadStream(file.path)) sum.update(part);
  const fingerprint = sum.digest('hex');
  if (
    session?.files.some(
      (f) => 'fingerprint' in f && f.fingerprint === fingerprint,
    )
  )
    throw Error('Repeated media');
  if (!session && fingerprint !== state.sha256.toLowerCase())
    throw Error('Wrong digest');
  const { organizationId, profileId } = record;
  if (oauth) await activeTransfer(db, oauth, record, state);
  await allowed(db, organizationId, state.userId, profileId);
  if (!process.env.UPLOAD_DIRECTORY || process.env.STORAGE_PROVIDER !== 'local')
    throw Error('Local storage required');
  const storage = new LocalStorage(process.env.UPLOAD_DIRECTORY);
  const uploaded = await storage.uploadFile(file);
  const saved = { id: randomUUID(), path: String(uploaded.path) };
  const result = JSON.stringify(
    session
      ? { ...session, files: [...session.files, { ...saved, fingerprint }] }
      : { ...state, ticket: null, saved },
  );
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
          aiGenerated,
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
      const session = sessionId.safeParse(id).success;
      const ticket = req.get('x-postiz-upload-ticket');
      if (
        req.method !== 'POST' ||
        !ticket ||
        (!session && !ticketId.safeParse(id).success) ||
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
      if (session) {
        if ((JSON.parse(record.result!) as Session).files.length >= 20)
          throw Error('Limit');
        await activeTransfer(db, oauth, record, state);
      }
      const read = multer({
        defParamCharset: 'utf8',
        dest: uploadTempDir(),
        limits: {
          files: 1,
          fields: 0,
          fileSize: session ? 100 * 1024 * 1024 : state.sizeBytes,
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

const sessionId = z.string().regex(/^mw_[a-f0-9]{64}$/);
type Saved = { id: string; path: string };
type Session = Pick<
  Transfer,
  'userId' | 'grantId' | 'grantVersion' | 'ticket' | 'expires'
> & { files: Saved[] };

async function openSession(
  db: PrismaService,
  profileId?: string,
  widget = false,
) {
  const { organizationId, userId, grantId, grantVersion } = identity();
  await allowed(db, organizationId, userId, profileId ?? null);
  const id = 'mw_' + randomBytes(32).toString('hex');
  const ticket = widget ? undefined : randomBytes(32).toString('hex');
  const verifier = ticket
    ? digest(ticket)
    : getAuth<{ studioWidgetVerifier?: string }>()?.studioWidgetVerifier;
  if (!verifier || !/^[0-9a-f]{64}$/.test(verifier))
    throw Error('Missing session verifier');
  const state: Session = {
    userId,
    grantId,
    grantVersion,
    ticket: verifier,
    expires: Date.now() + 600000,
    files: [],
  };
  await db.postOperation.create({
    data: {
      id,
      organizationId,
      profileId: profileId ?? null,
      requestHash: hash([userId, grantId, id]),
      result: JSON.stringify(state),
    },
  });
  return {
    sessionId: id,
    expiresAt: new Date(state.expires).toISOString(),
    ...(ticket ? { uploadHeaders: { 'X-Postiz-Upload-Ticket': ticket } } : {}),
    uploadUrl: new URL('/api/studio-transfer/' + id, process.env.FRONTEND_URL)
      .href,
    mediaPageUrl: new URL('/media', process.env.FRONTEND_URL).href,
  };
}

async function sessionFiles(db: PrismaService, id: string) {
  const { organizationId, userId, grantId, grantVersion } = identity();
  const row = await db.postOperation.findFirstOrThrow({
    where: { id, organizationId, requestHash: hash([userId, grantId, id]) },
  });
  const state: Session = JSON.parse(row.result!);
  if (state.userId !== userId || state.grantVersion !== grantVersion)
    throw Error('Different authorization');
  await allowed(db, organizationId, userId, row.profileId);
  const media = await db.media.findMany({
    where: {
      ...mediaScope(row.profileId ?? undefined),
      id: { in: state.files.map((x) => x.id) },
    },
    select: { id: true, path: true, status: true },
  });
  return {
    media: state.files.flatMap((m) =>
      media.filter((f) => f.id === m.id && f.path === m.path),
    ),
  };
}

const ffmpeg = new FfmpegService();
let converting = false;
async function compatibleVideo(source: Buffer | string) {
  if (converting) throw Error('Video converter busy');
  converting = true;
  try {
    const folder = await mkdtemp(join(uploadTempDir(), 'studio-'));
    // Multer already wrote the multipart file into the bounded temp area.
    // Reuse that path and let the multipart handler remove it after the CAS.
    const input =
        typeof source === 'string' ? source : join(folder, 'source.mov'),
      output = join(folder, 'ready.mp4');
    try {
      if (Buffer.isBuffer(source))
        await writeFile(input, source, { flag: 'wx', mode: 0o600 });
      const probe = await ffmpeg.probe(input);
      if (
        !probe.duration ||
        probe.duration > 900 ||
        !probe.width ||
        !probe.height ||
        probe.width * probe.height > 3840 * 2160
      )
        throw Error('Unsupported video');
      await ffmpeg.transcode(input, output, probe);
      if ((await stat(output)).size > 100 * 1024 * 1024)
        throw Error('Video too large');
      return await readFile(output);
    } finally {
      if (Buffer.isBuffer(source)) await unlink(input).catch(() => {});
      await unlink(output).catch(() => {});
      await rmdir(folder).catch(() => {});
    }
  } finally {
    converting = false;
  }
}

async function prepareBuffer(
  bytes: Buffer,
  adjust: boolean,
  expected?: 'image' | 'video',
  aspectRatio?: string,
) {
  const file = { buffer: bytes } as Express.Multer.File;
  const detected = await detectUploadType(file);
  if (
    !detected ||
    bytes.length > getMaxSize(detected.mime) ||
    bytes.length > 100 * 1024 * 1024 ||
    (expected && !detected.mime.startsWith(expected + '/'))
  )
    throw Error('Invalid media');
  if (
    detected.mime === 'video/quicktime' ||
    (adjust && detected.mime === 'video/mp4')
  )
    bytes = await compatibleVideo(bytes);
  else if (
    adjust &&
    ['image/jpeg', 'image/png', 'image/webp'].includes(detected.mime)
  )
    bytes = await sharp(bytes, { limitInputPixels: 40000000 })
      .rotate()
      .resize({
        width: 2160,
        height: 2160,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 92 })
      .toBuffer();
  if (aspectRatio && expected === 'image') {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(detected.mime))
      throw Error('Unsupported image');
    const original = sharp(bytes, { limitInputPixels: 40000000 });
    const { width, height } = await original.metadata();
    const [w, h] = aspectRatio.split(':').map(Number);
    const scale = Math.floor(Math.min(width / w, height / h));
    if (!Number.isSafeInteger(scale) || scale < 1)
      throw Error('Invalid dimensions');
    if (width * h !== height * w)
      bytes = await original
        .extract({
          left: Math.floor((width - scale * w) / 2),
          top: Math.floor((height - scale * h) / 2),
          width: scale * w,
          height: scale * h,
        })
        .toBuffer();
  }
  const output = await detectUploadType({
    buffer: bytes,
  } as Express.Multer.File);
  if (!output) throw Error('Invalid media');
  return {
    buffer: bytes,
    size: bytes.length,
    mimetype: manifest.shape.mimeType.parse(output.mime),
    ext: output.ext,
  };
}

// Inline, URL and generated media share ownership, validation and replay
// checks with the original two-step uploader.
export async function importStudioMedia(
  db: PrismaService,
  bytes: Buffer,
  args: {
    profileId?: string;
    filename?: string;
    adjust?: boolean;
    generatedKind?: 'image' | 'video';
    aspectRatio?: string;
    idempotencyKey?: string;
  },
) {
  const f = await prepareBuffer(
    bytes,
    !!args.adjust,
    args.generatedKind,
    args.aspectRatio,
  );
  const filename = args.filename || 'media.' + f.ext;
  const { record, ticket } = await reserve(
    db,
    manifest.parse({
      profileId: args.profileId,
      filename,
      sizeBytes: f.size,
      mimeType: f.mimetype,
      sha256: digest(f.buffer),
      idempotencyKey: args.idempotencyKey || randomUUID(),
    }),
  );
  if (!ticket) {
    const saved = await status(db, record);
    if (!('path' in saved) || !saved.path || !saved.id)
      throw Error('Unconfirmed transfer');
    return saved;
  }
  return storeFile(
    db,
    record,
    {
      buffer: f.buffer,
      size: f.size,
      mimetype: f.mimetype,
      originalname: filename,
    } as Express.Multer.File,
    undefined,
    !!args.generatedKind,
  );
}

function studioFileTools(db: PrismaService, provider: StudioProviders) {
  const link = z.strictObject({ profileId: key.optional() });
  return {
    uploadFileTool: studioTool(
      'uploadFileTool',
      'Importe um arquivo por nome e base64, até 4,5 MiB. Para arquivos maiores use uploadLinkTool.',
      link.extend({
        fileReference: z.strictObject({
          name: manifest.shape.filename,
          base64: inline.shape.base64,
        }),
        adjust: z.boolean().default(false),
      }),
      'local',
      async ({ profileId, fileReference, adjust }) => {
        const bytes = Buffer.from(fileReference.base64, 'base64');
        if (bytes.toString('base64') !== fileReference.base64)
          throw Error('Invalid encoding');
        await allowed(
          db,
          identity().organizationId,
          identity().userId,
          profileId ?? null,
        );
        return importStudioMedia(db, bytes, {
          profileId,
          filename: fileReference.name,
          adjust,
        });
      },
    ),
    uploadFromUrlTool: studioTool(
      'uploadFromUrlTool',
      'Importe imagem ou vídeo de uma URL HTTPS pública. Não use endereços de intranet ou com credenciais.',
      link.extend({
        url: z.url({ protocol: /^https$/ }).max(2048),
        adjust: z.boolean().default(false),
      }),
      'external',
      async ({ profileId, url, adjust }) => {
        await allowed(
          db,
          identity().organizationId,
          identity().userId,
          profileId ?? null,
        );
        const bytes = await provider.call('download', { url });
        return importStudioMedia(db, bytes, { profileId, adjust });
      },
    ),
    uploadLinkTool: studioTool(
      'uploadLinkTool',
      'Obtenha uploadUrl e uploadHeaders privados por 10 minutos. Envie até 20 arquivos em POSTs multipart sequenciais, campo file. Não publique o link ou o cabeçalho.',
      link,
      'local',
      ({ profileId }) => openSession(db, profileId),
    ),
    uploadWidgetTool: studioTool(
      'uploadWidgetTool',
      'Abra o seletor de arquivos no ChatGPT. Não exponha os dados da sessão.',
      link,
      'local',
      ({ profileId }) => openSession(db, profileId, true),
      UPLOAD_WIDGET_URI,
    ),
    uploadWidgetStatusTool: studioTool(
      'uploadWidgetStatusTool',
      'Liste as mídias recebidas na sua sessão de upload.',
      z.strictObject({ sessionId }),
      'read',
      ({ sessionId }) => sessionFiles(db, sessionId),
    ),
  };
}

export function studioUploads(db: PrismaService, provider: StudioProviders) {
  return {
    ...studioFileTools(db, provider),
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
