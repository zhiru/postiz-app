import { createTool } from '@mastra/core/tools';
import { createHash } from 'node:crypto';
import z from 'zod';
import { getAuth } from './async.storage';
import type { Prisma } from '../database/prisma/generated/client';
import type { PrismaService } from '../database/prisma/prisma.service';
import type { ActorScope } from '../database/prisma/studio/studio.repository';

export const key = z.string().regex(/^[\w-]{1,100}$/);
export const digest = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');

// Only static messages authored by studio code may leave a tool. In particular,
// never put a provider response, credential, ticket or a Prisma error in MCP.
export class StudioRefusal extends Error {}
export const channel = {
  id: true,
  profileId: true,
  name: true,
  customName: true,
  picture: true,
  providerIdentifier: true,
  disabled: true,
  refreshNeeded: true,
};
export const postFields = {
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
  profileId: true,
  releaseId: true,
  remoteDeletedAt: true,
  externalId: true,
  importedFromPlatform: true,
  integration: { select: channel },
} satisfies Prisma.PostSelect;
export type Row = Prisma.PostGetPayload<{ select: typeof postFields }>;

export const version = (row: Row) =>
  digest([
    row.id,
    row.updatedAt,
    row.state,
    row.publishDate,
    row.profileId,
    row.integration.id,
    row.externalId,
    row.releaseId,
    row.remoteDeletedAt,
    row.content,
    row.image,
    row.settings,
  ]);

export function actor() {
  const auth = getAuth<{ id: string; studioUserId: string }>();
  if (!auth?.id || !auth.studioUserId)
    throw new Error('Workspace authorization required');
  return { organizationId: auth.id, userId: auth.studioUserId };
}

export async function scope(
  db: PrismaService,
  profileId?: string | null,
): Promise<ActorScope> {
  const { organizationId, userId } = actor();
  if (profileId === null) throw new StudioRefusal('O recurso não tem marca.');
  const members = await db.profileMember.findMany({
    where: {
      profileId,
      userId,
      role: { in: ['OWNER', 'MANAGER'] },
      profile: { organizationId, deletedAt: null },
      user: { activated: true, deletedAt: null },
    },
    select: { profileId: true, role: true },
    take: 2,
  });
  if (members.length !== 1)
    throw new StudioRefusal(
      'Selecione uma marca autorizada com profileId. Consulte groupList.',
    );
  const { role: orgRole } = await db.userOrganization.findFirstOrThrow({
    where: {
      organizationId,
      userId,
      disabled: false,
      role: { in: ['ADMIN', 'SUPERADMIN'] },
    },
    select: { role: true },
  });
  return { ...members[0], orgRole, organizationId, userId };
}

export async function channelFor(db: PrismaService, id: string) {
  const { organizationId } = actor();
  const channel = await db.integration.findFirstOrThrow({
    where: {
      id,
      organizationId,
      deletedAt: null,
      clientProfile: { organizationId, deletedAt: null },
    },
    select: {
      id: true,
      profileId: true,
      providerIdentifier: true,
      disabled: true,
      refreshNeeded: true,
    },
  });
  return { ...channel, scope: await scope(db, channel.profileId) };
}

type Effect =
  'networkRead' | 'read' | 'local' | 'external' | 'destructive' | 'remote';
export function studioTool<S extends z.ZodObject>(
  id: string,
  description: string,
  inputSchema: S,
  effect: Effect,
  run: (input: z.infer<S>) => Promise<Record<string, unknown>>,
  resourceUri?: string,
) {
  return createTool({
    id,
    description,
    inputSchema,
    outputSchema: z.object({}).passthrough(),
    mcp: {
      annotations: {
        title: id,
        readOnlyHint: effect === 'read' || effect === 'networkRead',
        idempotentHint: effect === 'read' || effect === 'networkRead',
        destructiveHint: effect === 'destructive' || effect === 'remote',
        openWorldHint:
          effect === 'networkRead' ||
          effect === 'external' ||
          effect === 'remote',
      },
      ...(resourceUri ? { _meta: { ui: { resourceUri } } } : {}),
    },
    execute: async (raw) => {
      try {
        actor();
        return await run(inputSchema.parse(raw));
      } catch (error) {
        return {
          error:
            error instanceof StudioRefusal
              ? error.message
              : 'Operação indisponível. Confira a marca, as permissões e a versão antes de tentar novamente.',
        };
      }
    },
  });
}
