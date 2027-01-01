import { isUnconfirmedPostError } from '@gitroom/helpers/utils/post.error.message';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PostsService } from '../posts/posts.service';
import { z } from 'zod';
import { Prisma, Post } from '../generated/client';
import { PilotDraft, reviewFields } from '../posts/pilot-reviews.repository';
import { binding, edition, sameEdition, version } from '../posts/review-version';
import {
  automaticReviews, canApproveInEditor, clientSigned, currentPlan, eligible,
  policyFor, reviewStatus, verifyParticipants, type Receipt,
} from '../posts/brand-review';
import {
  ActorScope,
  brand,
  BrandScope,
  channels,
  StudioRepository,
} from './studio.repository';
import {
  destination,
  liveStoryAccess,
  publisher,
} from './studio-story.service';
import {
  approvedSubmission,
  editorSubmission,
  describe,
  fromRow,
  key,
  manifest,
  sha,
  submission,
  Submission,
  withStagedMedia,
} from './studio-instagram.media';

// The panel and the connector must validate the same payload before a future slot is claimed.
export async function validateSubmission(postsService: PostsService, organizationId: string, b: Submission) {
      const checks = await postsService.validatePosts(organizationId, [{
        integration: {id:b.channel.id},
        settings: {...b.settings, __type:'instagram'},
        value: [{content:b.content, image:b.images.map(m=>({path:m.path,thumbnail:m.thumbnail||undefined}))}],
      }]);
      const item=checks[0];
      if(checks.length !== 1 || !item.valid || item.emptyContent || item.tooLong || item.errors!==true)
        throw new BadRequestException(item?.settingsError || (typeof item?.errors==='string' ? item.errors : 'Revise o conteúdo no editor.'));
}

export const deliveriesEnabled = () =>
  process.env.MALI_INSTAGRAM_DELIVERY === 'true' &&
  process.env.MALI_PRODUCTION === 'true' &&
  process.env.MALI_PILOT === 'false' &&
  process.env.MALI_COMPATIBILITY_PORT === 'true' &&
  process.env.STORAGE_PROVIDER === 'local';
const pending = 'ig1:pending:';
const sending = 'ig1:sending:';
const uncertain = 'ig1:uncertain:';
const review = () =>
  new ConflictException(
    'Confira a versão e a aprovação da publicação antes de agendar.',
  );
const changed = () =>
  new ConflictException(
    'A publicação mudou ou está em envio. Atualize o calendário.',
  );
const checkEditor = () =>
  new BadRequestException(
    'Abra a publicação no editor e confirme a conta, a mídia e a data.',
  );
const receipt = z.strictObject({
  mediaId: z.string().regex(/^\d{5,28}$/),
  timestamp: z.iso.datetime(),
  handle: z.string(),
  url: z
    .string()
    .regex(
      /^https:\/\/www\.instagram\.com\/(?:p|reel|tv)\/[A-Za-z0-9_-]{3,64}\/$/,
    ),
});
type Job = Awaited<ReturnType<typeof manifest>>;
type Target = z.infer<typeof destination>;
function proof(
  s: ActorScope,
  target: Target,
  id: string,
  when: Date,
  request: string,
  job: Job,
) {
  return sha(
    JSON.stringify([
      s.organizationId,
      s.profileId,
      s.userId,
      target.id,
      target.handle,
      id,
      when.toISOString(),
      request,
      job,
    ]),
  );
}
function scheduleDate(when: string) {
  if (when === 'now') return new Date();
  const scheduled = new Date(when);
  if (
    !Number.isFinite(scheduled.getTime()) ||
    scheduled.getTime() <= Date.now()
  )
    throw new BadRequestException(
      'Escolha um horário futuro ou confirme Publicar agora.',
    );
  return scheduled;
}
// Bind decisions independently of Post.updatedAt: taking a claim or yielding
// a busy account updates that clock, but never grants a fresh approval.
function reviewState(org: string) {
  return {
    ...reviewFields(org),
    reviewLinks: {
      where: { organizationId: org, revokedAt: null },
      select: { id: true, allowApprove: true, studioVersion: true },
      orderBy: { id: 'asc' as const },
    },
  };
}
type Review = Pick<PilotDraft, 'comments'> & {
  reviewLinks: {
    id: string;
    allowApprove: boolean;
    studioVersion: string | null;
  }[];
};
function reviewStamp(row?: Review) {
  return sha(
    JSON.stringify([
      row?.reviewLinks
        .filter((l) => l.allowApprove)
        .map((l) => [l.id, l.studioVersion]) || [],
      row?.comments.map((c) => [
        c.reviewSequence,
        c.reviewVersion,
        c.kind,
        c.reviewLinkId,
      ]) || [],
    ]),
  );
}
function creative(job: Job) {
  return sha(JSON.stringify([job.caption, job.items.map((item) => item.hash)]));
}
function duplicateOf(
  b: Submission,
  job: Job,
  row: Pick<Post, 'state' | 'publishClaim' | 'content' | 'image' | 'settings'>,
) {
  if (
    row.publishClaim?.startsWith('ig1:') &&
    row.publishClaim.endsWith(':' + creative(job))
  )
    return true;
  try {
    // A fresh upload can have another path, including after a successful
    // delivery released the queue claim. Only the sender writes this stamp.
    if (
      row.state === 'PUBLISHED' &&
      JSON.parse(row.settings || '{}')?.__maliReceipt === creative(job)
    )
      return true;
    const other = fromRow(row);
    return (
      describe(other).caption === job.caption &&
      other.images.length === b.images.length &&
      other.images.every((img, i) => img.path === b.images[i].path)
    );
  } catch {
    return false;
  }
}
// Direct confirmation must not turn a retry, a failed delivery, or
// another worker's active reservation into an immediate second send.
function allowsEditorDecision(p: Pick<Post, 'state' | 'publishClaim'>) {
  return (p.state === 'DRAFT' && !p.publishClaim) ||
    (p.state === 'QUEUE' && !!p.publishClaim?.startsWith(pending));
}
function matchApproval(
  p: PilotDraft & { reviewLinks: { id: string; allowApprove: boolean }[] },
  b: Submission,
  date: Date,
) {
  const active = p.reviewLinks.filter((x) => x.allowApprove);
  const decision = p.comments.find((c) => c.kind !== 'COMMENT');
  const policy = policyFor(p);
  const plan = policy && currentPlan(p, policy);
  const clientFirst = !!(policy?.clientFirst && plan?.reviewLinkId);
  if (clientFirst && (!plan || !clientSigned(p, plan, active))) throw review();
  if (!active.length && !decision) return;
  const old = fromRow(p);
  if (
    !decision ||
    decision.kind !== 'APPROVAL' ||
    !sameEdition(p, decision) ||
    (active.length && !clientFirst && !active.some((x) => x.id === decision.reviewLinkId)) ||
    p.publishDate.getTime() !== date.getTime() ||
    JSON.stringify(describe(old)) !== JSON.stringify(describe(b)) ||
    JSON.stringify(old.images.map(comparable)) !==
      JSON.stringify(b.images.map(comparable))
  )
    throw review();
}
function comparable(m: Submission['images'][number]) {
  return [
    m.id,
    m.path,
    m.alt || '',
    m.thumbnail || '',
    m.thumbnailTimestamp || 0,
  ];
}
function activeChannel(s: BrandScope, id: string) {
  return {
    ...channels(s),
    id,
    providerIdentifier: 'instagram',
    disabled: false,
    refreshNeeded: false,
  };
}
const ready = {
  deletedAt: null,
  releaseId: null,
  releaseURL: null,
  publishedAt: null,
  parentPostId: null,
  intervalInDays: null,
  automationId: null,
  recurringSourceId: null,
  submittedForOrderId: null,
} satisfies Prisma.PostWhereInput;

@Injectable()
export class StudioInstagramService implements OnModuleInit, OnModuleDestroy {
  readonly enabled = deliveriesEnabled;
  private timer?: NodeJS.Timeout;
  private polling = false;
  private readonly activeChannels = new Set<string>();
  constructor(private readonly store: StudioRepository) {}
  onModuleInit() {
    if (!deliveriesEnabled()) return;
    this.timer = setInterval(
      () =>
        this.drain().catch(() => console.warn('Instagram queue unavailable')),
      5000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async operator(
    tx: Prisma.TransactionClient,
    s: BrandScope,
    userId: string,
  ): Promise<ActorScope> {
    const access = await tx.userOrganization.findFirst({
      where: {
        userId,
        organizationId: s.organizationId,
        disabled: false,
        user: { deletedAt: null, activated: true },
      },
      select: { role: true },
    });
    const member = await tx.profileMember.findFirst({
      where: {
        profileId: s.profileId,
        userId,
        profile: { organizationId: s.organizationId, deletedAt: null },
      },
      select: { role: true },
    });
    if (!access || !member) throw new ForbiddenException();
    const actor = {
      ...brand(s),
      userId,
      role: member.role,
      orgRole: access.role,
    };
    if (!liveStoryAccess(actor)) throw new ForbiddenException();
    return actor;
  }
  async options(s: ActorScope, postId?: string) {
    if (!deliveriesEnabled() || !liveStoryAccess(s))
      throw new ForbiddenException();
    const profile = await this.store.liveBrand(s);
    const target = destination
      .nullable()
      .safeParse(await publisher(s, undefined, true));
    if (!target.success || !target.data)
      throw new ForbiddenException(
        'Canal não habilitado para publicação nesta marca.',
      );
    const channel = target.data;
    const row = await this.store.read.integration.findFirst({
      where: activeChannel(s, channel.id),
      select: { profile: true },
    });
    if (row?.profile?.toLowerCase() !== channel.handle)
      throw new ForbiddenException();
    const policy = await this.store.read.brandReviewPolicy.findFirst({
      where: brand(s),
    });
    let revision: string | undefined;
    let reviewDate: string | undefined;
    let sequence = 0;
    let clientRequested = false;
    let editable = !postId;
    if (postId !== undefined) {
      if (!key.safeParse(postId).success) throw checkEditor();
      const old = await this.store.read.post.findFirst({
        where: {
          ...brand(s),
          id: postId,
          integrationId: channel.id,
          ...ready,
          state: { in: ['DRAFT', 'QUEUE', 'ERROR'] },
        },
        select: {
          state: true,
          updatedAt: true,
          publishClaim: true,
          publishDate: true,
          brandReviewPlan: { select: { reviewLinkId: true } },
          reviewLinks: {
            where: { revokedAt: null, allowApprove: true },
            select: { id: true },
            take: 1,
          },
          comments: {
            where: { organizationId: s.organizationId, deletedAt: null, reviewSequence: { not: null } },
            select: { reviewSequence: true },
            orderBy: { reviewSequence: 'desc' },
            take: 1,
          },
          _count: {
            select: {
              comments: { where: {
                organizationId: s.organizationId, deletedAt: null,
                reviewSequence: { not: null }, kind: { not: 'COMMENT' },
              } },
            },
          },
        },
      });
      if (!old || (old.publishClaim && !old.publishClaim.startsWith(pending)))
        throw changed();
      editable = allowsEditorDecision(old);
      revision = old.updatedAt.toISOString();
      clientRequested = old.reviewLinks.length > 0 || !!old.brandReviewPlan?.reviewLinkId;
      sequence = old.comments[0]?.reviewSequence ?? 0;
      if (clientRequested || old._count.comments)
        reviewDate = old.publishDate.toISOString();
    }
    const editorApproval = editable && policy && canApproveInEditor(policy, s.userId, clientRequested)
      ? { policyRevision: policy.revision, sequence }
      : undefined;
    return {
      ...(policy && policy.rule !== 'MANUAL' ? { requiresReview: true } : {}),
      ...(editorApproval ? { editorApproval } : {}),
      profileId: s.profileId,
      brand: profile.name,
      channel,
      revision,
      reviewDate: editorApproval ? undefined : reviewDate,
    };
  }

  // This operation receives an in-process receipt from the committed decision,
  // never a DTO. A failed attempt stays a draft. No scan, catch-up or replay.
  async afterReview<T extends object>(result: T, postsService: PostsService) {
    const { event, ...response } = result as T & Partial<Receipt>;
    if (!event) return result;
    const { scope, postId, revision, sequence } = event;
    const where = { ...brand(scope), postId, revision, sequence, stage: 'VALIDATING' as const };
    try {
      if (!automaticReviews()) throw review();
      const { actor, p } = await this.store.atomic(async tx => {
        const plan = await tx.brandReviewPlan.findFirst({ where });
        if (!plan?.operatorId || +plan.slot <= Date.now() + 60000) throw review();
        const actor = await this.operator(tx, scope, plan.operatorId);
        const p = await tx.post.findFirst({
          where: { ...brand(scope), ...ready, id: postId, state: 'DRAFT', publishClaim: null },
          select: reviewState(scope.organizationId),
        });
        if (!p || plan.binding !== binding(p)) throw changed();
        return { actor, p };
      });
      const { channel } = await this.options(actor, postId);
      if (p.integrationId !== channel.id) throw changed();
      await this.schedule(actor, {
        ...fromRow(p), channel, profile: scope.profileId, postId, request: randomUUID(),
        revision: p.updatedAt.toISOString(), when: p.publishDate.toISOString(),
        confirmation: 'publish-instagram',
      }, b => validateSubmission(postsService, scope.organizationId, b), event);
      return { ...response, schedule: 'SCHEDULED' };
    } catch {
      await this.store.read.brandReviewPlan.updateMany({ where, data: { stage: 'NEEDS_ATTENTION' } });
      return { ...response, schedule: 'NEEDS_ATTENTION' };
    }
  }

  async schedule(
    s: ActorScope,
    raw: unknown,
    validate: (b: Submission) => Promise<void>,
    receipt?: Receipt['event'],
  ) {
    if (!deliveriesEnabled() || !liveStoryAccess(s))
      throw new ForbiddenException();
    const release = approvedSubmission.safeParse(raw).data;
    if (release) {
      if (receipt || release.profile !== s.profileId) throw new ForbiddenException();
      const draft = await this.store.read.post.findFirst({
        where: {
          ...brand(s), ...ready, id: release.postId, state: 'DRAFT',
          integrationId: release.channel.id, publishClaim: null,
        },
        select: reviewState(s.organizationId),
      });
      if (!draft || version(draft) !== release.version) throw changed();
      const status = reviewStatus(draft, s.userId, draft.reviewLinks.filter(l => l.allowApprove));
      if (!status?.canRelease || status.revision !== release.policyRevision ||
          draft.comments[0]?.reviewSequence !== release.sequence) throw review();
      raw = {
        ...fromRow(draft),
        profile: s.profileId, postId: draft.id, revision: draft.updatedAt.toISOString(),
        request: release.request, when: release.when, channel: release.channel,
        confirmation: 'publish-instagram',
      };
    }
    const parsed = z.discriminatedUnion('confirmation', [submission, editorSubmission]).safeParse(raw);
    if (!parsed.success) throw checkEditor();
    let b: Submission;
    let editor: { policyRevision: string; sequence: number } | undefined;
    if (parsed.data.confirmation === 'approve-and-publish-instagram') {
      if (receipt) throw new ForbiddenException();
      const { policyRevision, sequence, ...body } = parsed.data;
      editor = { policyRevision, sequence };
      b = { ...body, confirmation: 'publish-instagram' };
    } else {
      b = parsed.data;
    }
    if (b.profile !== s.profileId) throw new ForbiddenException();
    if (receipt && (!automaticReviews() || !b.postId || b.postId !== receipt.postId || b.when === 'now' ||
      receipt.scope.profileId !== s.profileId || receipt.scope.organizationId !== s.organizationId)) throw review();
    const { channel, revision } = await this.options(s, b.postId);
    if (channel.id !== b.channel.id || channel.handle !== b.channel.handle)
      throw new ForbiddenException();
    if (revision !== b.revision) throw changed();
    await validate(b);
    const job = await manifest(this.store, s, b);
    const date = scheduleDate(b.when);
    const id =
      b.postId ||
      'ig-' + sha(JSON.stringify([brand(s), s.userId, b.request])).slice(0, 40);
    const claim =
      pending +
      s.userId +
      ':' +
      b.request +
      ':' +
      proof(s, channel, id, date, b.request, job);
    return this.store.atomic(async (tx) => {
      await this.operator(tx, s, s.userId);
      const target = await tx.integration.findFirst({
        where: activeChannel(s, channel.id),
        select: { profile: true },
      });
      if (target?.profile?.toLowerCase() !== channel.handle)
        throw new ForbiddenException();
      const where = { ...brand(s), integrationId: channel.id };
      const data = {
        ...where,
        content: b.content,
        settings: JSON.stringify({ ...b.settings, __type: 'instagram' }),
        image: JSON.stringify(b.images),
        state: 'QUEUE' as const,
        publishDate: date,
        publishClaim: claim + ':' + reviewStamp() + ':' + creative(job),
        error: null,
      };
      // Duplicate browser submissions and a retry with a new key must not
      // create a second delivery for the same slot.
      const nearby = await tx.post.findMany({
        where: {
          ...where,
          id: { not: id },
          deletedAt: null,
          state: { in: ['PUBLISHED', 'QUEUE', 'ERROR'] },
          publishDate: {
            gte: new Date(+date - 60000),
            lte: new Date(+date + 60000),
          },
        },
        select: {
          state: true,
          content: true,
          image: true,
          settings: true,
          publishClaim: true,
        },
      });
      if (nearby.some((other) => duplicateOf(b, job, other)))
        throw new ConflictException(
          'Já existe um envio igual nesse horário. Confira o calendário.',
        );
      if (b.postId) {
        const p = await tx.post.findFirst({
          where: {
            ...where,
            ...ready,
            id,
            updatedAt: new Date(b.revision!),
            state: { in: ['DRAFT', 'QUEUE', 'ERROR'] },
            childrenPost: { none: { deletedAt: null } },
          },
          select: {
            ...reviewState(s.organizationId),
            publishClaim: true,
            state: true,
            error: true,
          },
        });
        if (
          !p ||
          isUnconfirmedPostError(p.error) ||
          (p.publishClaim && !p.publishClaim.startsWith(pending)) ||
          (p.state === 'QUEUE' && !p.publishClaim?.startsWith(pending))
        )
          throw changed();
        if (p.publishClaim?.split(':')[3] === b.request) throw changed();
        if (!p.integration) throw review();
        const stamp = reviewStamp(p);
        if (p.publishClaim && p.publishClaim.split(':')[5] !== stamp)
          throw review();
        // Re-read after validating media. A new decision, policy, guest request
        // or edit between the confirmation and reservation invalidates the action.
        const rule = policyFor(p);
        if ((receipt || release) && !rule) throw review();
        const status = release && reviewStatus(p, s.userId, p.reviewLinks.filter(l => l.allowApprove));
        if (release && (!status?.canRelease || p.publishClaim ||
            release.version !== version(p) || release.policyRevision !== status.revision ||
            release.sequence !== p.comments[0]?.reviewSequence ||
            (release.when === 'now' ? !status.canRetime : +date <= Date.now() + 60000))) throw review();
        if (!editor) matchApproval(p, b, status?.canRetime ? p.publishDate : date);
        if (rule && !editor && p.state !== 'DRAFT') throw review();
        if (editor) {
          // A reschedule can only replace a reservation that is still pending.
          if (!rule || !allowsEditorDecision(p)) throw review();
        } else if (rule) {
          const plan = currentPlan(p, rule);
          const decision = p.comments.find(c => c.kind !== 'COMMENT');
          if (!plan || !decision || decision.kind !== 'APPROVAL' || decision.simulatedFor ||
            +plan.slot !== +p.publishDate || !plan.operatorId || plan.sequence !== decision.reviewSequence ||
            (plan.route === 'CLIENT' ? (!plan.reviewLinkId || plan.reviewLinkId !== decision.reviewLinkId)
              : plan.operatorId !== decision.userId)) throw review();
          if (receipt) {
            if (!automaticReviews() || plan.stage !== 'VALIDATING' || plan.operatorId !== s.userId ||
              plan.sequence !== receipt.sequence || plan.revision !== receipt.revision ||
              +date <= Date.now() + 60000 || p.publishClaim) throw review();
          } else if (!['HELD', 'NEEDS_ATTENTION'].includes(plan.stage) &&
            !(plan.stage === 'EXPIRED' && status?.canRetime)) throw review();
          await verifyParticipants(tx, s, rule, plan, s.userId);
          await tx.brandReviewPlan.update({
            where: { ...brand(s), postId: id, revision: plan.revision, sequence: plan.sequence, stage: plan.stage },
            data: { stage: 'SCHEDULED', slot: date },
          });
        } else if (receipt || (p.state === 'DRAFT' && p.brandReviewPlan)) throw review();
        data.publishClaim = claim + ':' + stamp + ':' + creative(job);
        await tx.post.update({
          where: {
            id,
            ...where,
            updatedAt: p.updatedAt,
            publishClaim: p.publishClaim,
          },
          data,
        });
      } else {
        // Without an existing draft, managed brands require an explicit
        // editor decision. Validate it against the stored version below.
        const policy = await tx.brandReviewPolicy.findUnique({
          where: { profileId: s.profileId },
          select: { rule: true },
        });
        if (receipt || (!editor && policy && policy.rule !== 'MANUAL')) throw review();
        if (editor && await tx.post.findUnique({ where: { id }, select: { id: true } })) throw changed();
        await tx.post.create({
          data: { id, ...data, group: randomUUID(), creationMethod: 'WEB' },
        });
      }
      if (editor) {
        // Read our own write in this serializable transaction, including the
        // exact stored media and caption. A failed decision rolls it all back.
        const stored = await tx.post.findFirst({
          where: { id, ...where, publishClaim: data.publishClaim, state: 'QUEUE' },
          select: reviewState(s.organizationId),
        });
        const rule = stored && policyFor(stored);
        if (!stored || !rule || rule.revision !== editor.policyRevision ||
            (stored.comments[0]?.reviewSequence ?? 0) !== editor.sequence ||
            !canApproveInEditor(rule, s.userId, stored.reviewLinks.some(l => l.allowApprove) ||
              !!stored.brandReviewPlan?.reviewLinkId) ||
            !await tx.profileMember.findFirst({
              where: { ...eligible(s), userId: s.userId }, select: { id: true },
            })) throw review();
        const sequence = editor.sequence + 1;
        const rev = edition(stored) + (stored.comments.length ? 1 : 0);
        const decision = await tx.comments.create({
          data: {
            organizationId: s.organizationId, userId: s.userId, postId: id,
            reviewSequence: sequence, reviewEdition: rev, reviewVersion: version(stored, rev),
            kind: 'APPROVAL', content: 'Aprovação confirmada no editor.',
          },
          select: reviewFields(s.organizationId).comments.select,
        });
        const approved = { ...stored, comments: [decision, ...stored.comments] };
        const plan = {
          ...brand(s), postId: id, revision: rule.revision,
          operatorId: s.userId, firstReviewerId: s.userId, reviewLinkId: null,
          route: 'MANAGER' as const, stage: 'SCHEDULED' as const,
          binding: binding(approved), sequence, slot: date,
        };
        await tx.brandReviewPlan.upsert({
          where: { postId: id, ...brand(s) }, create: plan, update: plan,
        });
        await tx.post.update({
          where: { id, ...where, publishClaim: data.publishClaim },
          data: {
            publishClaim: claim + ':' + reviewStamp(approved) + ':' + creative(job),
            updatedAt: stored.updatedAt,
          },
        });
      }
      if (b.tags) {
        // The composer's tag payload uses names in both value and label.
        const names = [...new Set(b.tags)];
        const matches = await tx.tags.findMany({
          where: {
            name: { in: names },
            orgId: s.organizationId,
            profileId: s.profileId,
            deletedAt: null,
          },
          select: { id: true, name: true },
        });
        if (new Set(matches.map((m) => m.name)).size !== names.length)
          throw checkEditor();
        const ids = matches.map((m) => m.id);
        await tx.tagsPosts.deleteMany({ where: { postId: id } });
        if (ids.length)
          await tx.tagsPosts.createMany({
            data: ids.map((tagId) => ({ postId: id, tagId })),
          });
      }
      return { id, state: data.state, publishDate: date };
    });
  }

  // Native calendar actions may move or cancel a confirmed delivery. An
  // unconfirmed draft can only enter this queue from the explicit editor flow.
  async calendar(
    s: ActorScope,
    by: { group: string } | { id: string },
    action: 'draft' | 'delete' | 'schedule' | 'update',
    when?: string,
    expectedRevision?: Date,
  ) {
    if (!deliveriesEnabled()) return null;
    if ((action === 'delete') !== 'group' in by) throw checkEditor();
    const row = await this.store.read.post.findFirst({
      where: {
        ...by,
        ...brand(s),
        parentPostId: null,
        deletedAt: null,
        integration: channels(s),
      },
    });
    if (!row) throw new NotFoundException();
    if (expectedRevision && +row.updatedAt !== +expectedRevision) throw changed();
    if (!row.publishClaim?.startsWith('ig1:')) {
      if (action === 'schedule' || row.state === 'QUEUE') throw checkEditor();
      return null;
    }
    if (!liveStoryAccess(s) || !row.publishClaim.startsWith(pending))
      throw changed();
    if (action === 'draft' || action === 'delete') {
      if (row.publishClaim.split(':')[2] !== s.userId) {
        const { channel } = await this.options(s, row.id);
        if (channel.id !== row.integrationId) throw new ForbiddenException();
      }
      return this.store.atomic(async (tx) => {
        await this.operator(tx, s, s.userId);
        const result = await tx.post.updateMany({
          where: {
            id: row.id,
            ...brand(s),
            ...ready,
            state: 'QUEUE',
            publishClaim: row.publishClaim,
            updatedAt: row.updatedAt,
          },
          data: {
            state: 'DRAFT',
            publishClaim: null,
            ...(action === 'delete' ? { deletedAt: new Date() } : {}),
          },
        });
        if (result.count !== 1) throw changed();
        return { id: row.id, state: 'DRAFT' };
      });
    }
    if (
      !when ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z?$/.test(when)
    )
      throw checkEditor();
    const date = scheduleDate(when.endsWith('Z') ? when : when + 'Z');
    const { channel } = await this.options(s, row.id);
    // Reuse the same validation and consent path, including approval checks.
    return this.schedule(
      s,
      {
        ...fromRow(row),
        profile: s.profileId,
        request: randomUUID(),
        postId: row.id,
        revision: row.updatedAt.toISOString(),
        channel,
        confirmation: 'publish-instagram',
        when: date.toISOString(),
      },
      async (b) => {
        const [, , actor, request, hash] = row.publishClaim!.split(':');
        const job = await manifest(this.store, s, b);
        if (
          hash !==
          proof(
            { ...s, userId: actor },
            channel,
            row.id,
            row.publishDate,
            request,
            job,
          )
        )
          throw changed();
      },
    );
  }

  async guardDraft(
    s: ActorScope,
    posts: { group?: string; value?: { id?: string }[] }[],
  ) {
    if (!deliveriesEnabled()) return;
    if (!Array.isArray(posts)) throw checkEditor();
    const groups = posts
      .map((p) => p?.group)
      .filter((v): v is string => typeof v === 'string');
    const ids = posts
      .flatMap((p) =>
        Array.isArray(p?.value) ? p.value.map((v) => v?.id) : [],
      )
      .filter((v): v is string => typeof v === 'string');
    if (!groups.length && !ids.length) return;
    const locked = await this.store.read.post.findFirst({
      where: {
        ...brand(s),
        OR: [{ group: { in: groups } }, { id: { in: ids } }],
        publishClaim: { startsWith: 'ig1:' },
      },
      select: { id: true },
    });
    if (locked)
      throw new ConflictException(
        'Volte o agendamento para rascunho pelo calendário antes de editar como rascunho.',
      );
  }

  private async deliver(row: Post) {
    const { id, profileId, organizationId, publishClaim } = row;
    if (!profileId || !publishClaim?.startsWith(pending)) return;
    const s = { profileId, organizationId };
    const [, , userId, request, digest, stamp, creativeFromClaim] =
      publishClaim.split(':');
    const claimed = sending + publishClaim.slice(pending.length);
    const active = {
      id,
      ...s,
      ...ready,
      state: 'QUEUE' as const,
      integrationId: row.integrationId,
    };
    const lock = await this.store.read.post.updateMany({
      where: {
        ...active,
        updatedAt: row.updatedAt,
        publishClaim,
        publishDate: { lte: new Date() },
      },
      data: { publishClaim: claimed },
    });
    if (lock.count !== 1) return;
    const owned = { ...active, publishClaim: claimed };
    const intent = sha(id + ':' + request);
    let sent = false;
    try {
      if (
        !key.safeParse(userId).success ||
        !z.uuid().safeParse(request).success ||
        Date.now() - row.publishDate.getTime() > 15 * 60 * 1000
      )
        throw changed();
      const actor = await this.store.atomic((tx) =>
        this.operator(tx, s, userId),
      );
      const { channel } = await this.options(actor);
      if (channel.id !== row.integrationId) throw new ForbiddenException();
      const result = await withStagedMedia(async (dir) => {
        const job = await manifest(this.store, s, fromRow(row), dir);
        if (proof(actor, channel, id, row.publishDate, request, job) !== digest)
          throw changed();
        // Lock is still ours, no edits or membership changes during staging.
        await this.store.atomic(async (tx) => {
          await this.operator(tx, s, userId);
          const current = await tx.post.findFirst({
            where: {
              ...owned,
              content: row.content,
              image: row.image,
              settings: row.settings,
              publishDate: row.publishDate,
              integration: activeChannel(s, row.integrationId),
            },
            select: reviewState(s.organizationId),
          });
          if (current && policyFor(current) && !current.brandReviewPlan) throw review();
          if (current?.brandReviewPlan) {
            const rule = policyFor(current);
            const plan = current.brandReviewPlan;
            if (!rule || plan.revision !== rule.revision || plan.stage !== 'SCHEDULED' ||
              plan.organizationId !== s.organizationId || plan.profileId !== s.profileId ||
              +plan.slot !== +row.publishDate || !plan.operatorId || !rule.reviewerId) throw review();
            await verifyParticipants(tx, s, rule, plan, userId);
          }
          if (
            current?.integration.profile?.toLowerCase() !== channel.handle ||
            reviewStamp(current) !== stamp
          )
            throw changed();
        });
        sent = true;
        const response = await publisher(
          actor,
          {
            ...channel,
            channel: channel.id,
            bytes: Buffer.from(JSON.stringify({ ...job, dir, intent })),
          },
          true,
        );
        const parsed = receipt.safeParse(response);
        if (!parsed.success || parsed.data.handle !== channel.handle)
          throw new ServiceUnavailableException();
        return parsed.data;
      });
      await this.store.read.post.update({
        where: owned,
        data: {
          state: 'PUBLISHED',
          settings: JSON.stringify({
            ...JSON.parse(row.settings || '{}'),
            __maliReceipt: creativeFromClaim,
          }),
          releaseId: result.mediaId,
          externalId: result.mediaId,
          releaseURL: result.url,
          publishedAt: new Date(result.timestamp),
          error: null,
          publishClaim: null,
        },
      });
    } catch (e) {
      const status = e instanceof HttpException ? e.getStatus() : 0;
      if (sent && status === 429) {
        // The publisher rejected this attempt before touching the provider.
        await this.store.read.post.updateMany({
          where: owned,
          data: { publishClaim },
        });
        return;
      }
      const unknown = sent && ![403, 400].includes(status);
      const error = unknown
        ? 'Envio sem confirmação. Confira o Instagram antes de qualquer novo envio.'
        : status === 403
          ? 'Conta ou permissão de publicação indisponível.'
          : status === 409
            ? 'O horário, a aprovação ou os arquivos mudaram. Revise o agendamento.'
            : 'Não foi possível preparar a publicação. Confira os arquivos e a conexão do Instagram.';
      await this.store.read.post.updateMany({
        where: owned,
        data: {
          state: 'ERROR',
          error,
          publishClaim: unknown
            ? uncertain + intent + ':' + creativeFromClaim
            : null,
        },
      });
    }
  }

  async drain() {
    if (this.polling || !deliveriesEnabled()) return;
    this.polling = true;
    const deliveries: Promise<void>[] = [];
    try {
      // Never blindly retry a worker interrupted in the outbound call.
      await this.store.read.post.updateMany({
        where: {
          ...ready,
          state: 'QUEUE',
          publishClaim: { startsWith: sending },
          updatedAt: { lt: new Date(Date.now() - 12 * 60 * 1000) },
        },
        data: {
          state: 'ERROR',
          error:
            'Envio interrompido. Confira o Instagram antes de qualquer novo envio.',
        },
      });
      const rows = await this.store.read.post.findMany({
        where: {
          ...ready,
          state: 'QUEUE',
          publishClaim: { startsWith: pending },
          publishDate: { lte: new Date() },
          profileId: { not: null },
          integrationId: { notIn: [...this.activeChannels] },
        },
        orderBy: { publishDate: 'asc' },
        take: 15,
      });
      for (const row of rows) {
        const channel = row.integrationId;
        if (this.activeChannels.has(channel)) continue;
        this.activeChannels.add(channel);
        deliveries.push(
          this.deliver(row).finally(() => this.activeChannels.delete(channel)),
        );
      }
    } finally {
      this.polling = false;
    }
    await Promise.all(deliveries);
  }
}
