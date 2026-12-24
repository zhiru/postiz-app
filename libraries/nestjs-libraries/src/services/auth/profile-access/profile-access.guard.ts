import {
  applyDecorators, CallHandler, CanActivate, ExecutionContext, ForbiddenException,
  Injectable, NestInterceptor, SetMetadata, UseInterceptors,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { inBrand } from '@gitroom/nestjs-libraries/database/prisma/profiles/active-brand';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Organization, Profile, ProfileRole, Role, User } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ProfileService } from '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service';
import { getOrgRole } from '@gitroom/nestjs-libraries/user/org.role';
import { PROFILE_MANAGE_KEY, ProfileManageOptions, SKIP_PROFILE_ACCESS_KEY } from './profile-access.decorators';

const MALI_ROUTE_SCOPE = 'mali.compatibility.scope';
type Scope = 'profiles' | 'selected' | 'workspace-brand';
export const MaliProfileScope = (scope: Scope) => SetMetadata(MALI_ROUTE_SCOPE, scope);

@Injectable()
export class WorkspaceBrandInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const { profile, org } = context.switchToHttp().getRequest();
    if (!profile?.id || !org?.id || profile.organizationId !== org.id) {
      throw new ForbiddenException('Select an authorized profile.');
    }
    // Nest handlers are lazy. Keep the subscription inside the validated brand,
    // including parallel calendar, channel and count queries for different tabs.
    return new Observable((subscriber) =>
      inBrand(profile.id, () => next.handle().subscribe(subscriber))
    );
  }
}

// These upstream controllers used to require a workspace administrator.
// Selecting a profile must not grant a new role access to those endpoints.
export const WorkspaceBrand = () =>
  process.env.MALI_COMPATIBILITY_PORT === 'true'
    ? applyDecorators(
        MaliProfileScope('workspace-brand'),
        UseInterceptors(WorkspaceBrandInterceptor)
      )
    : applyDecorators();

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
    if (orgRole === 'USER' && (!scope || scope === 'workspace-brand')) {
      throw new ForbiddenException('Workspace administrator required.');
    }
    if (!scope) return true;

    const manage = this.reflector.getAllAndOverride<ProfileManageOptions>(PROFILE_MANAGE_KEY, targets);
    if (scope === 'profiles' && !manage) {
      if (request.method !== 'GET' && orgRole !== 'ADMIN' && orgRole !== 'SUPERADMIN') {
        throw new ForbiddenException('Workspace administrator required.');
      }
      return true;
    }

    const header = request.headers.showprofile ??
      (scope === 'workspace-brand' ? undefined : request.cookies?.showprofile);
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
