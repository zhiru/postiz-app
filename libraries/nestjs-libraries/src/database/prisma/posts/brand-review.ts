import { ConflictException, ForbiddenException } from '@nestjs/common';
import { isBillingEnabled } from '@gitroom/helpers/utils/billing.enabled';
import { randomUUID } from 'node:crypto';
import type { BrandInput } from '../../../dtos/studio/studio.dto';
import type {
  BrandReviewPlan,
  BrandReviewPolicy,
  BrandReviewStage,
  Prisma,
} from '../generated/client';
import {
  brand,
  type ActorScope,
  type BrandScope,
  type StudioRepository,
} from '../studio/studio.repository';
import type { PilotDraft } from './pilot-reviews.repository';
import { binding, sameEdition } from './review-version';

type Decision = Extract<BrandInput, { action: 'review-policy' }>;
export type ApprovalInput = {
  route?: 'MANAGER' | 'CLIENT';
  policyRevision?: string;
  confirmSchedule?: boolean;
};
type Action = ApprovalInput & {
  userId?: string;
  linkId?: string;
  approvalLinks?: { id: string }[];
  sequence: number;
  kind?: string;
};
export type Receipt = {
  event: {
    scope: BrandScope;
    postId: string;
    revision: string;
    sequence: number;
  };
};
type Advance = { internal?: string; receipt?: Receipt } | undefined;
const stale = () =>
  new ConflictException(
    'A regra ou a etapa de aprovação mudou. Atualize a peça antes de confirmar.',
  );

export function automaticReviews() {
  return (
    process.env.MALI_APPROVAL_AUTOSCHEDULE === 'true' &&
    process.env.MALI_STUDIO_LOCAL === 'true' &&
    process.env.NEXT_PUBLIC_MALI_STUDIO === 'true' &&
    process.env.MALI_PRODUCTION === 'true' &&
    process.env.MALI_PILOT === 'false' &&
    process.env.MALI_COMPATIBILITY_PORT === 'true' &&
    process.env.MALI_INSTAGRAM_DELIVERY === 'true' &&
    process.env.STORAGE_PROVIDER === 'local' &&
    !isBillingEnabled()
  );
}

// Only a current organization administrator who also manages this specific
// profile can hold a review or scheduling role. No implicit owner on a guest link.
export function eligible(s: BrandScope) {
  return {
    profileId: s.profileId,
    role: { in: ['OWNER', 'MANAGER'] },
    profile: {
      organizationId: s.organizationId,
      deletedAt: null,
      organization: { deletedAt: null },
    },
    user: {
      deletedAt: null,
      activated: true,
      organizations: {
        some: {
          organizationId: s.organizationId,
          disabled: false,
          role: { in: ['ADMIN', 'SUPERADMIN'] },
        },
      },
    },
  } satisfies Prisma.ProfileMemberWhereInput;
}

function members(id?: string | null, others: string[] = []) {
  return id ? [id, ...others] : [];
}

function reviewers(policy: BrandReviewPolicy) {
  return members(policy.reviewerId, policy.additionalReviewerIds);
}

function finals(policy: BrandReviewPolicy) {
  return members(policy.finalId, policy.additionalFinalIds);
}

export function assignedPublisher(policy: BrandReviewPolicy, userId: string) {
  return (policy.rule === 'OWNER' ? finals(policy) : reviewers(policy)).includes(userId);
}

// No administrator shortcut. In a one-step team the explicit editor
// confirmation can be the decision. A guest request keeps its own workflow.
export function canApproveInEditor(
  rule: BrandReviewPolicy | null | undefined,
  userId: string,
  clientRequested: boolean,
) {
  return !!rule && rule.rule === 'MANAGER' && !clientRequested &&
    assignedPublisher(rule, userId);
}

// Recheck the people who actually approved. An inactive alternate can't sign
// and doesn't invalidate a different, still-authorized person's decision.
export async function verifyParticipants(
  tx: Prisma.TransactionClient,
  s: BrandScope,
  policy: BrandReviewPolicy,
  plan: BrandReviewPlan,
  userId: string,
) {
  if (!plan.operatorId || !assignedPublisher(policy, plan.operatorId) ||
      !assignedPublisher(policy, userId) ||
      (policy.rule === 'FLEX' ? !['CLIENT', 'MANAGER'].includes(plan.route) : policy.rule !== plan.route))
    throw new ForbiddenException();
  const ids = new Set([plan.operatorId, userId]);
  if (plan.route === 'OWNER') {
    // Before multiple assignees, the only possible first signer was reviewerId.
    const first = plan.firstReviewerId || (!policy.additionalReviewerIds?.length && policy.reviewerId);
    if (!first || !reviewers(policy).includes(first) || finals(policy).includes(first)) throw stale();
    ids.add(first);
  }
  if (await tx.profileMember.count({
    where: { ...eligible(s), userId: { in: [...ids] } },
  }) !== ids.size) throw new ForbiddenException();
}

export async function readPolicy(store: StudioRepository, s: ActorScope) {
  if (!['OWNER', 'MANAGER'].includes(s.role)) return;
  const [policy, people] = await Promise.all([
    store.read.brandReviewPolicy.findFirst({ where: brand(s) }),
    store.read.profileMember.findMany({
      where: eligible(s),
      orderBy: { createdAt: 'asc' },
      select: { userId: true, role: true, user: { select: { name: true } } },
    }),
  ]);
  return {
    rule: policy?.rule || 'MANUAL',
    revision: policy?.revision || null,
    reviewerId: policy?.reviewerId || null,
    finalId: policy?.finalId || null,
    additionalReviewerIds: policy?.additionalReviewerIds || [],
    additionalFinalIds: policy?.additionalFinalIds || [],
    clientFirst: !!policy?.clientFirst,
    enabled: automaticReviews(),
    canEdit: people.some((u) => u.userId === s.userId && u.role === 'OWNER'),
    people: people.map((u) => ({ id: u.userId, name: u.user.name || u.role })),
  };
}

export async function setPolicy(
  store: StudioRepository,
  s: ActorScope,
  b: Decision,
) {
  if (s.role !== 'OWNER' || b.profileId !== s.profileId)
    throw new ForbiddenException();
  return store.atomic(async (tx) => {
    const people = await tx.profileMember.findMany({
      where: eligible(s),
      select: { role: true, userId: true },
    });
    const { rule, reviewerId, finalId, additionalReviewerIds = [],
      additionalFinalIds = [], clientFirst = false } = b;
    const first = members(reviewerId, additionalReviewerIds);
    const last = members(finalId, additionalFinalIds);
    const all = [...first, ...last];
    if (
      !people.some((p) => p.userId === s.userId && p.role === 'OWNER') ||
      (rule === 'MANUAL') !== !reviewerId ||
      (rule === 'OWNER') !== !!finalId ||
      (clientFirst && rule !== 'MANAGER') ||
      (!reviewerId && additionalReviewerIds.length) ||
      (!finalId && additionalFinalIds.length) ||
      new Set(all).size !== all.length ||
      all.some((id) => !people.some((p) => p.userId === id))
    )
      throw new ForbiddenException(
        'Escolha responsáveis habilitados e diferentes para as duas etapas.',
      );
    const prior = await tx.brandReviewPolicy.findFirst({ where: brand(s) });
    if ((prior?.revision ?? null) !== b.revision) throw stale();
    // An older single-select tab must not silently drop other reviewers.
    if (prior && ((prior.additionalReviewerIds.length && !b.additionalReviewerIds) ||
        (prior.additionalFinalIds.length && !b.additionalFinalIds) ||
        (prior.clientFirst && b.clientFirst === undefined))) throw stale();
    const same = (a: string[], b: string[]) =>
      a.length === b.length && a.every((id) => b.includes(id));
    if (prior && prior.rule === rule && prior.clientFirst === clientFirst &&
        same(reviewers(prior), first) && same(finals(prior), last))
      return { saved: true };
    const inProgress = await tx.brandReviewPlan.findFirst({
      where: {
        ...brand(s),
        OR: [
          { stage: 'VALIDATING' },
          { stage: 'SCHEDULED', post: { state: 'QUEUE', deletedAt: null } },
        ],
      },
      select: { postId: true },
    });
    const queued = await tx.post.findFirst({
      where: { ...brand(s), state: 'QUEUE', deletedAt: null },
      select: { id: true },
    });
    if (inProgress || queued)
      throw new ConflictException(
        'Confira as peças em validação ou agendadas antes de trocar a regra.',
      );
    const data = {
      ...brand(s),
      rule,
      reviewerId,
      finalId,
      additionalReviewerIds,
      additionalFinalIds,
      clientFirst,
      updatedBy: s.userId,
      revision: randomUUID(),
    };
    if (prior)
      await tx.brandReviewPolicy.update({
        where: { ...brand(s), revision: prior.revision },
        data,
      });
    else await tx.brandReviewPolicy.create({ data });
    return { saved: true };
  });
}

export function policyFor(p: PilotDraft) {
  const profile = p.integration.clientProfile;
  const saved = profile?.brandReviewPolicy;
  if (
    saved &&
    (saved.organizationId !== profile?.organizationId ||
      saved.profileId !== profile?.id)
  )
    throw stale();
  return saved && saved.rule !== 'MANUAL' ? saved : undefined;
}
export function currentPlan(p: PilotDraft, policy: BrandReviewPolicy) {
  const plan = p.brandReviewPlan;
  if (
    plan &&
    (plan.profileId !== policy.profileId ||
      plan.organizationId !== policy.organizationId ||
      plan.postId !== p.id)
  )
    throw stale();
  return plan &&
    plan.revision === policy.revision &&
    plan.binding === binding(p)
    ? plan
    : undefined;
}

export function clientSigned(p: PilotDraft, plan: BrandReviewPlan, links: { id: string }[]) {
  if (!plan.reviewLinkId || !links.some((l) => l.id === plan.reviewLinkId)) return false;
  const guest = p.comments.find((c) =>
    c.reviewLinkId === plan.reviewLinkId && c.kind !== 'COMMENT');
  return !!guest && guest.kind === 'APPROVAL' && !guest.simulatedFor &&
    sameEdition(p, guest) && (plan.stage !== 'WAITING_OWNER' || guest.reviewSequence === plan.sequence);
}

export function reviewStatus(
  p: PilotDraft,
  userId?: string,
  links: { id: string }[] = [],
) {
  const rule = policyFor(p);
  if (!rule) return;
  const plan = currentPlan(p, rule);
  const stage = plan?.stage || 'INTERNAL';
  const start = stage === 'INTERNAL' || stage === 'CHANGES';
  const hasClientLink = links.length > 0;
  const signed = !!(rule.clientFirst && plan && clientSigned(p, plan, links));
  const canApprove = !!userId && (
    start
      ? reviewers(rule).includes(userId) &&
        (!hasClientLink || ['CLIENT', 'FLEX'].includes(rule.rule))
      : stage === 'WAITING_OWNER' && (rule.clientFirst
        ? signed && reviewers(rule).includes(userId)
        : finals(rule).includes(userId) && !hasClientLink)
  );
  const canRelease = !!userId && assignedPublisher(rule, userId) &&
    ['HELD', 'EXPIRED', 'NEEDS_ATTENTION'].includes(stage) &&
    p.integration.providerIdentifier === 'instagram' &&
    (!hasClientLink || !!(plan && clientSigned(p, plan, links))) &&
    (!plan?.reviewLinkId || hasClientLink);
  return {
    stage,
    rule: rule.rule,
    revision: rule.revision,
    canApprove,
    clientRequired: hasClientLink,
    clientFirst: rule.clientFirst,
    clientSigned: signed,
    canRelease,
    canRetime: canRelease && !hasClientLink && rule.rule === 'MANAGER' && !plan?.reviewLinkId,
    flexible: start && rule.rule === 'FLEX' && !hasClientLink,
    enabled: automaticReviews() && p.integration.providerIdentifier === 'instagram',
    expired: +p.publishDate <= Date.now() + 60000,
    decision:
      stage === 'CHANGES'
        ? 'CHANGE_REQUEST'
        : start || stage.startsWith('WAITING_')
          ? 'PENDING'
          : 'APPROVAL',
  };
}

export async function advanceReview(
  tx: Prisma.TransactionClient,
  scope: BrandScope,
  p: PilotDraft,
  a: Action,
): Promise<Advance> {
  const policy = policyFor(p);
  if (a.kind === 'COMMENT') return;
  if (!policy) {
    if (a.policyRevision || a.route) throw stale();
    // An explicit new manual decision replaces any obsolete managed plan.
    if (p.brandReviewPlan)
      await tx.brandReviewPlan.deleteMany({
        where: { ...brand(scope), postId: p.id },
      });
    return;
  }
  if (
    scope.profileId !== policy.profileId ||
    scope.organizationId !== policy.organizationId
  )
    throw stale();
  const plan = currentPlan(p, policy);
  const save = async (
    data: Pick<
      BrandReviewPlan,
      'stage' | 'route' | 'operatorId' | 'reviewLinkId' | 'firstReviewerId'
    >,
  ) => {
    const record = {
      ...brand(scope),
      postId: p.id,
      revision: policy.revision,
      binding: binding(p),
      slot: p.publishDate,
      sequence: a.sequence,
      ...data,
    };
    await tx.brandReviewPlan.upsert({
      where: { postId: p.id, ...brand(scope) },
      create: record,
      update: record,
    });
  };
  if (a.kind === 'REVISE' || a.kind === 'CHANGE_REQUEST') {
    await save({
      stage: 'CHANGES',
      firstReviewerId: null,
      route: policy.rule,
      operatorId: null,
      reviewLinkId: null,
    });
    return;
  }
  if (a.kind !== 'APPROVAL') throw stale();
  if (!policy.reviewerId) throw stale();
  const first = !plan || plan.stage === 'CHANGES';
  const route = first
    ? policy.rule === 'FLEX'
      ? a.route || 'CLIENT'
      : policy.rule
    : plan.route;
  if (a.route && (!first || policy.rule !== 'FLEX')) throw stale();
  if (!a.linkId && a.policyRevision !== policy.revision) throw stale();

  // Optional customer-first review is requested by an approval link on this
  // edition. The guest has no publishing authority, even in automatic mode.
  if (a.linkId && policy.clientFirst && route === 'MANAGER') {
    if (a.userId || a.confirmSchedule ||
        (!first && (plan.stage !== 'WAITING_OWNER' || plan.reviewLinkId === a.linkId))) throw stale();
    await save({
      route, stage: 'WAITING_OWNER', operatorId: null,
      firstReviewerId: null, reviewLinkId: a.linkId,
    });
    return;
  }
  const links = a.approvalLinks || [];
  const guestFirst = !!(policy.clientFirst && route === 'MANAGER' &&
    plan?.stage === 'WAITING_OWNER' && clientSigned(p, plan, links));
  if (links.length && route !== 'CLIENT' && !guestFirst)
    throw new ConflictException(
      'Já existe um pedido de aprovação do cliente. Confira o link.',
    );

  if (first || guestFirst) {
    if (a.linkId || !a.userId || !reviewers(policy).includes(a.userId))
      throw new ForbiddenException(
        'Esta etapa é do responsável pela revisão interna.',
      );
  } else if (plan.stage === 'WAITING_CLIENT' && route === 'CLIENT') {
    if (!a.linkId || a.userId)
      throw new ForbiddenException(
        'Aguardando a aprovação do cliente pelo link.',
      );
  } else if (plan.stage === 'WAITING_OWNER' && route === 'OWNER') {
    if (a.linkId || !a.userId || !finals(policy).includes(a.userId) ||
        a.userId === plan.operatorId)
      throw new ForbiddenException();
  } else throw stale();

  const reviewerId = first || guestFirst ? a.userId : plan.operatorId;
  if (!reviewerId || !reviewers(policy).includes(reviewerId)) throw stale();
  const ids = new Set([reviewerId]);
  if (a.userId) ids.add(a.userId);
  if (await tx.profileMember.count({
    where: { ...eligible(scope), userId: { in: [...ids] } },
  }) !== ids.size)
    throw new ForbiddenException(
      'Os responsáveis precisam de acesso ativo a esta marca.',
    );
  if (first && (route === 'CLIENT' || route === 'OWNER')) {
    const client = route === 'CLIENT';
    if (!client && !await tx.profileMember.count({
      where: { ...eligible(scope), userId: { in: finals(policy), not: reviewerId } },
    })) throw new ForbiddenException();
    await save({
      route,
      stage: client ? 'WAITING_CLIENT' : 'WAITING_OWNER',
      operatorId: reviewerId,
      firstReviewerId: reviewerId,
      reviewLinkId: null,
    });
    return {
      internal: client
        ? 'Revisão interna concluída. Aguardando o cliente.'
        : 'Revisão interna concluída. Aguardando o responsável final.',
    };
  }
  if (!['CLIENT', 'OWNER', 'MANAGER'].includes(route)) throw stale();
  const stage: BrandReviewStage =
    +p.publishDate <= Date.now() + 60000
      ? 'EXPIRED'
      : automaticReviews() && p.integration.providerIdentifier === 'instagram'
        ? 'VALIDATING'
        : 'HELD';
  // A client that displayed a paused/old policy cannot authorize scheduling
  // across a server flag change or a stale browser tab.
  if ((stage === 'VALIDATING') !== !!a.confirmSchedule) throw stale();
  await save({
    route,
    stage,
    operatorId: a.userId || reviewerId,
    firstReviewerId: reviewerId,
    reviewLinkId: guestFirst ? plan!.reviewLinkId : a.linkId || null,
  });
  if (stage === 'VALIDATING')
    return {
      receipt: {
        event: {
          scope: brand(scope),
          postId: p.id,
          revision: policy.revision,
          sequence: a.sequence,
        },
      },
    };
}
