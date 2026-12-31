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
import { binding } from './review-version';

type Decision = Extract<BrandInput, { action: 'review-policy' }>;
export type ApprovalInput = {
  route?: 'MANAGER' | 'CLIENT';
  policyRevision?: string;
  confirmSchedule?: boolean;
};
type Action = ApprovalInput & {
  userId?: string;
  linkId?: string;
  hasClientLink?: boolean;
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
    const { rule, reviewerId, finalId } = b;
    if (
      !people.some((p) => p.userId === s.userId && p.role === 'OWNER') ||
      (rule === 'MANUAL'
        ? !!reviewerId
        : !people.some((p) => p.userId === reviewerId)) ||
      (rule === 'OWNER'
        ? reviewerId === finalId || !people.some((p) => p.userId === finalId)
        : !!finalId)
    )
      throw new ForbiddenException(
        'Escolha responsáveis habilitados e diferentes para as duas etapas.',
      );
    const prior = await tx.brandReviewPolicy.findFirst({ where: brand(s) });
    if ((prior?.revision ?? null) !== b.revision) throw stale();
    if (
      prior?.rule === rule &&
      prior.reviewerId === reviewerId &&
      prior.finalId === finalId
    )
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

export function reviewStatus(
  p: PilotDraft,
  userId?: string,
  hasClientLink = false,
) {
  const rule = policyFor(p);
  if (!rule) return;
  const plan = currentPlan(p, rule);
  const stage = plan?.stage || 'INTERNAL';
  const start = stage === 'INTERNAL' || stage === 'CHANGES';
  const canApprove =
    !!userId &&
    (start
      ? userId === rule.reviewerId &&
        (!hasClientLink || ['CLIENT', 'FLEX'].includes(rule.rule))
      : stage === 'WAITING_OWNER' && userId === rule.finalId && !hasClientLink);
  return {
    stage,
    rule: rule.rule,
    revision: rule.revision,
    canApprove,
    clientRequired: hasClientLink,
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
      'stage' | 'route' | 'operatorId' | 'reviewLinkId'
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
      route: policy.rule,
      operatorId: null,
      reviewLinkId: null,
    });
    return;
  }
  if (a.kind !== 'APPROVAL') throw stale();
  const reviewerId = policy.reviewerId;
  if (!reviewerId) throw stale();
  const first = !plan || plan.stage === 'CHANGES';
  const route = first
    ? policy.rule === 'FLEX'
      ? a.route || 'CLIENT'
      : policy.rule
    : plan.route;
  if (a.route && (!first || policy.rule !== 'FLEX')) throw stale();
  if (a.hasClientLink && route !== 'CLIENT')
    throw new ConflictException(
      'Já existe um pedido de aprovação do cliente. Confira o link.',
    );
  if (!a.linkId && a.policyRevision !== policy.revision) throw stale();

  if (first) {
    if (a.linkId || a.userId !== reviewerId)
      throw new ForbiddenException(
        'Esta etapa é do responsável pela revisão interna.',
      );
  } else if (plan.stage === 'WAITING_CLIENT' && route === 'CLIENT') {
    if (!a.linkId || a.userId)
      throw new ForbiddenException(
        'Aguardando a aprovação do cliente pelo link.',
      );
  } else if (plan.stage === 'WAITING_OWNER' && route === 'OWNER') {
    if (
      a.linkId ||
      a.userId !== policy.finalId ||
      reviewerId === policy.finalId
    )
      throw new ForbiddenException();
  } else throw stale();

  const ids = [reviewerId];
  if (route === 'OWNER') {
    if (!policy.finalId || policy.finalId === reviewerId) throw stale();
    ids.push(policy.finalId);
  }
  if (
    (await tx.profileMember.count({
      where: { ...eligible(scope), userId: { in: ids } },
    })) !== ids.length
  )
    throw new ForbiddenException(
      'Os responsáveis precisam de acesso ativo a esta marca.',
    );
  if (first && (route === 'CLIENT' || route === 'OWNER')) {
    const client = route === 'CLIENT';
    await save({
      route,
      stage: client ? 'WAITING_CLIENT' : 'WAITING_OWNER',
      operatorId: reviewerId,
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
    reviewLinkId: a.linkId || null,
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
