import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Organization, Profile, ProfileRole, Role, User } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ProfileService } from '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service';
import { getOrgRole } from '@gitroom/nestjs-libraries/user/org.role';
import { PROFILE_MANAGE_KEY, ProfileManageOptions, SKIP_PROFILE_ACCESS_KEY } from './profile-access.decorators';

const MALI_ROUTE_SCOPE = 'mali.compatibility.scope';
type Scope = 'profiles' | 'selected';
export const MaliProfileScope = (scope: Scope) => SetMetadata(MALI_ROUTE_SCOPE, scope);

@Injectable()
export class ProfileAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly profiles: ProfileService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & {
      org?: Organization & { users?: Array<{ role?: Role }> };
      user?: User;
      profile?: Profile | null;
      profileRole?: ProfileRole | null;
    }>();
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_PROFILE_ACCESS_KEY, targets)) return true;
    const scope = this.reflector.getAllAndOverride<Scope>(MALI_ROUTE_SCOPE, targets);
    const { org, user } = request;

    if (!org || !user) {
      if (scope) throw new ForbiddenException();
      return true;
    }

    const orgRole = getOrgRole(org);
    if (!scope) {
      if (orgRole === 'USER') {
        throw new ForbiddenException('This route has no profile scope in the compatibility port.');
      }
      return true;
    }

    const manage = this.reflector.getAllAndOverride<ProfileManageOptions>(PROFILE_MANAGE_KEY, targets);
    if (scope === 'profiles' && !manage) {
      if (request.method !== 'GET' && orgRole !== 'ADMIN' && orgRole !== 'SUPERADMIN') {
        throw new ForbiddenException('Workspace administrator required.');
      }
      return true;
    }

    const header = request.headers.showprofile ?? request.cookies?.showprofile;
    const target = manage?.param ? request.params[manage.param] : header;
    if (typeof target !== 'string' || !target) {
      throw new ForbiddenException('Select an authorized profile.');
    }

    const role = await this.profiles.getEffectiveProfileRole(org.id, target, user.id, orgRole);
    const profile = role ? await this.profiles.getProfileById(org.id, target) : null;
    if (!profile || !role) throw new ForbiddenException('Profile unavailable.');
    if (manage && role !== 'OWNER' && role !== 'MANAGER') throw new ForbiddenException();
    if (role === 'VIEWER' && request.method !== 'GET') throw new ForbiddenException();

    request.profile = profile;
    request.profileRole = role;
    return true;
  }
}
