import { randomUUID } from 'node:crypto';
import z from 'zod';
import type { PrismaService } from '../database/prisma/prisma.service';
import type { PostsService } from '../database/prisma/posts/posts.service';
import { fromRow } from '../database/prisma/studio/studio-instagram.media';
import {
  StudioInstagramService,
  validateSubmission,
} from '../database/prisma/studio/studio-instagram.service';
import {
  actor,
  digest,
  key,
  postFields,
  scope,
  StudioRefusal,
  studioTool,
  version,
} from './studio.scope';
import type { Row } from './studio.scope';
import type { StudioProviders } from './studio.providers';

const revision = z.strictObject({ id: key, version: key });
const changed = () =>
  new StudioRefusal(
    'Releia a publicação. Confira a versão, a aprovação e a conta antes de confirmar.',
  );
const published = z.string().regex(/^[1-9]\d{4,29}$/);
export const freeDraft = {
  state: 'DRAFT' as const,
  deletedAt: null,
  parentPostId: null,
  releaseId: null,
  releaseURL: null,
  publishedAt: null,
  remoteDeletedAt: null,
  externalId: null,
  importedFromPlatform: false,
  publishClaim: null,
  recurringSourceId: null,
  intervalInDays: null,
  submittedForOrderId: null,
  automationId: null,
  childrenPost: { none: { deletedAt: null } },
  reviewLinks: { none: {} },
  comments: { none: {} },
};

async function read(db: PrismaService, id: string, expected?: string) {
  const { organizationId } = actor();
  const post = await db.post.findFirstOrThrow({
    where: {
      id,
      organizationId,
      deletedAt: null,
      parentPostId: null,
      integration: {
        organizationId,
        deletedAt: null,
        clientProfile: { organizationId, deletedAt: null },
      },
    },
    select: { ...postFields, publishClaim: true },
  });
  if (
    !post.profileId ||
    post.profileId !== post.integration.profileId ||
    (expected && version(post) !== expected)
  )
    throw changed();
  const who = await scope(db, post.profileId);
  const where = {
    id,
    organizationId,
    profileId: who.profileId,
    integrationId: post.integration.id,
    updatedAt: post.updatedAt,
    integration: {
      profileId: who.profileId,
      organizationId,
      deletedAt: null,
      clientProfile: { organizationId, deletedAt: null },
    },
  };
  return { post, who, where };
}

function localDate(date: string, timeZone: string) {
  const when = new Date(date);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(when);
  const v = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  // A Z instant is unambiguous. A local time with an explicit offset
  // must actually exist in the named time zone, including DST transitions.
  if (
    !date.endsWith('Z') &&
    date.slice(0, 16) !==
      v.year + '-' + v.month + '-' + v.day + 'T' + v.hour + ':' + v.minute
  )
    throw new StudioRefusal(
      'O fuso não corresponde ao horário. Informe o instante em UTC ou reveja o deslocamento.',
    );
  return when;
}

// Imported receipts are historical evidence. Reading them must not mutate
// an imported post or claim a second deletion at the provider.
export async function deletionState(
  db: PrismaService,
  organizationId: string,
  post: Row,
) {
  const remoteId = post.releaseId || post.externalId;
  const { id, profileId } = post;
  const receipt =
    'remote-delete:' +
    organizationId +
    ':' +
    profileId +
    ':' +
    id +
    ':' +
    remoteId;
  const previous =
    profileId && remoteId
      ? await db.postOperation.findFirst({
          where: { id: receipt, organizationId, profileId },
          select: { result: true },
        })
      : null;
  const result = previous?.result && JSON.parse(previous.result);
  const status =
    post.remoteDeletedAt ||
    (result && result.status === 'deleted' && result.remoteId === remoteId)
      ? 'deleted'
      : previous
        ? 'unknown'
        : 'not_requested';
  return { receipt, status, remoteId };
}

export function studioCalendar(
  db: PrismaService,
  calendar: StudioInstagramService,
  posts: PostsService,
  providers: StudioProviders,
) {
  const move = async (
    input: z.infer<typeof revision> & { confirmSchedule?: string },
    action: 'draft' | 'update' | 'schedule',
    date?: Date,
  ) => {
    const { post, who, where } = await read(db, input.id, input.version);
    if (
      !['DRAFT', 'QUEUE'].includes(post.state) ||
      post.importedFromPlatform ||
      post.releaseId ||
      post.externalId ||
      post.remoteDeletedAt
    )
      throw changed();
    const when = date ?? post.publishDate;
    if (post.state === 'DRAFT' && action !== 'schedule') {
      if (action === 'update') {
        const result = await db.post.updateMany({
          where: { ...where, ...freeDraft },
          data: { publishDate: when },
        });
        if (result.count !== 1) throw changed();
      }
      return {
        output: {
          id: post.id,
          state: 'DRAFT',
          publishDate: when.toISOString(),
        },
      };
    }
    if (
      process.env.MALI_MCP_SCHEDULE !== 'true' ||
      input.confirmSchedule !== post.id
    )
      throw new StudioRefusal(
        'Mudança de agendamento não autorizada. Use o calendário do Mali Posts.',
      );
    if (post.state === 'QUEUE') {
      const result = await calendar.calendar(
        who,
        { id: post.id },
        action,
        when.toISOString(),
        post.updatedAt,
      );
      if (!result) throw changed();
      return { output: result };
    }
    if (
      +when <= Date.now() ||
      post.publishClaim ||
      post.integration.disabled ||
      post.integration.refreshNeeded
    )
      throw changed();
    const { channel, revision } = await calendar.options(who, post.id);
    if (
      channel.id !== post.integration.id ||
      revision !== post.updatedAt.toISOString()
    )
      throw changed();
    const result = await calendar.schedule(
      who,
      {
        ...fromRow(post),
        channel,
        revision,
        postId: post.id,
        profile: who.profileId,
        request: randomUUID(),
        confirmation: 'publish-instagram',
        when: when.toISOString(),
      },
      (b) => validateSubmission(posts, who.organizationId, b),
    );
    return { output: result };
  };

  const deletion = async (
    id: string,
    confirm?: { version: string; confirmRemoteId: string },
  ) => {
    const { post, who, where } = await read(db, id);
    const { organizationId, profileId } = who;
    const { remoteId, receipt, status } = await deletionState(
      db,
      organizationId,
      post,
    );
    const supported =
      post.state === 'PUBLISHED' &&
      post.integration.providerIdentifier === 'instagram' &&
      published.safeParse(remoteId).success &&
      !(
        post.externalId &&
        post.releaseId &&
        post.releaseId !== post.externalId
      );
    const output = {
      id,
      version: version(post),
      remoteId,
      supported,
      status,
      localDeleted: false,
      enabled:
        status === 'not_requested' &&
        process.env.MALI_MCP_REMOTE_DELETE === 'true' &&
        supported &&
        !post.integration.disabled &&
        !post.integration.refreshNeeded,
    };
    if (!confirm) return { output };
    if (!supported || !remoteId || confirm.confirmRemoteId !== remoteId)
      throw changed();
    // Ambiguous responses survive restarts. A new request never resends
    // the DELETE, even if the local media has since changed.
    if (status !== 'not_requested') return { output };
    if (!output.enabled)
      throw new StudioRefusal(
        'Exclusão remota desabilitada. A publicação não foi alterada.',
      );
    if (output.version !== confirm.version) throw changed();
    const images = JSON.parse(post.image || '[]');
    if (
      !Array.isArray(images) ||
      (['story', 'stories'].includes(
        String(JSON.parse(post.settings || '{}').post_type).toLowerCase(),
      ) &&
        images.length > 1)
    )
      throw changed();
    const target = {
      organizationId,
      profileId,
      integrationId: post.integration.id,
      mediaId: remoteId,
    };
    await db.$transaction(
      async (tx) => {
        await tx.post.findFirstOrThrow({
          where: {
            ...where,
            deletedAt: null,
            state: 'PUBLISHED',
            remoteDeletedAt: null,
            publishClaim: null,
            integration: {
              ...where.integration,
              disabled: false,
              refreshNeeded: false,
              providerIdentifier: 'instagram',
            },
          },
          select: { id: true },
        });
        await tx.postOperation.create({
          data: {
            id: receipt,
            organizationId,
            profileId,
            requestHash: digest(target),
          },
        });
      },
      { isolationLevel: 'Serializable' },
    );
    try {
      const result = z
        .object({ deletedId: z.literal(remoteId) })
        .parse(await providers.json('deleteMedia', target));
      await db.$transaction(async (tx) => {
        await tx.postOperation.update({
          where: { id: receipt, organizationId, profileId, result: null },
          data: {
            result: JSON.stringify({
              status: 'deleted',
              remoteId: result.deletedId,
            }),
          },
        });
        await tx.post.update({
          where: {
            id,
            organizationId,
            profileId,
            integrationId: post.integration.id,
            releaseId: post.releaseId,
            externalId: post.externalId,
          },
          data: { remoteDeletedAt: new Date() },
        });
      });
      return { output: { ...output, status: 'deleted', enabled: false } };
    } catch {
      return { output: { ...output, status: 'unknown', enabled: false } };
    }
  };

  return {
    changePostDateTool: studioTool(
      'changePostDateTool',
      'Mude a data de um rascunho com sua versão, instante ISO e fuso IANA. A alteração da fila exige autorização do servidor e confirmSchedule igual ao ID.',
      revision.extend({
        date: z.iso.datetime({ offset: true }),
        timeZone: z.string().min(1).max(64),
        action: z.enum(['update', 'schedule']).default('update'),
        confirmSchedule: key.optional(),
      }),
      'remote',
      async (i) => move(i, i.action, localDate(i.date, i.timeZone)),
    ),
    changePostStatusTool: studioTool(
      'changePostStatusTool',
      'Consulte ou mude o estado de um item não publicado. A fila exige autorização e confirmSchedule igual ao ID. Nunca publica imediatamente.',
      revision.extend({
        status: z.enum(['draft', 'schedule']),
        confirmSchedule: key.optional(),
      }),
      'remote',
      (i) => move(i, i.status),
    ),
    deletePostTool: studioTool(
      'deletePostTool',
      'Com o ID, confira se o rascunho pode ser excluído localmente. Confirme com a versão e confirmLocalId. Não exclui na rede.',
      z.strictObject({
        id: key,
        version: key.optional(),
        confirmLocalId: key.optional(),
      }),
      'destructive',
      async (i) => {
        const { post, where } = await read(db, i.id, i.version);
        const draft = await db.post.findFirst({
          where: { ...where, ...freeDraft },
          select: { id: true },
        });
        if (!draft) throw changed();
        if (!i.confirmLocalId)
          return {
            output: {
              id: i.id,
              version: version(post),
              confirmationRequired: true,
              deleted: false,
              localDeleted: false,
              remoteDeleted: false,
            },
          };
        if (
          !i.version ||
          i.confirmLocalId !== post.id ||
          process.env.MALI_MCP_LOCAL_DELETE !== 'true'
        )
          throw new StudioRefusal('Exclusão local não autorizada.');
        const result = await db.post.updateMany({
          where: { ...where, ...freeDraft },
          data: { deletedAt: new Date() },
        });
        if (result.count !== 1) throw changed();
        return {
          output: {
            id: post.id,
            deleted: true,
            localDeleted: true,
            remoteDeleted: false,
          },
        };
      },
    ),
    getRemoteDeletionTool: studioTool(
      'getRemoteDeletionTool',
      'Consulte o comprovante de exclusão da rede. Um resultado unknown deve ser conciliado sem repetir a chamada.',
      z.strictObject({ id: key }),
      'read',
      (i) => deletion(i.id),
    ),
    deleteRemotePostTool: studioTool(
      'deleteRemotePostTool',
      'Exclusão permanente da mídia inteira. Exige liberação específica e confirmação da conta, versão e identificador externo. Não repita resultados incertos.',
      revision.extend({ confirmRemoteId: published }),
      'remote',
      (i) => deletion(i.id, i),
    ),
  };
}
