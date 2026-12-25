import { ForbiddenException } from '@nestjs/common';
import { ActorScope } from '@gitroom/nestjs-libraries/database/prisma/studio/studio.repository';
import { getOrgRole } from '@gitroom/nestjs-libraries/user/org.role';
import type { Request } from 'express';

export function studioActor(request: Request): ActorScope {
  const r = request as Request & {
    org?: Parameters<typeof getOrgRole>[0];
    profile?: { id: string; organizationId: string };
    profileRole?: ActorScope['role'];
    user?: { id: string };
  };
  if (
    !r.profile?.id ||
    !r.user?.id ||
    !r.org?.id ||
    r.profile.organizationId !== r.org.id ||
    !r.profileRole
  )
    throw new ForbiddenException();
  return {
    organizationId: r.org.id,
    profileId: r.profile.id,
    userId: r.user.id,
    role: r.profileRole,
    orgRole: getOrgRole(r.org),
  };
}

// Optional workspace hooks. A normal PostQueen installation keeps its
// upstream post mutations, without importing any delivery provider.
export abstract class WorkspacePublicationPolicy {
  abstract enabled(): boolean;
  abstract guardDraft(s: ActorScope, posts: unknown[]): Promise<void>;
  abstract calendar(
    s: ActorScope,
    item: { id: string } | { group: string },
    action: 'draft' | 'delete' | 'update' | 'schedule',
    when?: string,
  ): Promise<unknown>;
}
