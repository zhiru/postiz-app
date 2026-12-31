import { CreateMaliProfileDto, UpdateMaliProfileDto } from '@gitroom/nestjs-libraries/dtos/settings/mali-profile.dto';
import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  ValidationPipe,
} from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { Organization, User } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ApiTags } from '@nestjs/swagger';
import { ProfileService } from '@gitroom/nestjs-libraries/database/prisma/profiles/profile.service';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { ProfileManage } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.decorators';
import { getOrgRole } from '@gitroom/nestjs-libraries/user/org.role';
import { AddProfileMemberDto } from '@gitroom/nestjs-libraries/dtos/settings/add.profile-member.dto';

const profileBody = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });

@ApiTags('Profiles')
@MaliProfileScope('profiles')
@Controller('/profiles')
export class ProfilesController {
  constructor(
    private _profileService: ProfileService
  ) {}

  @Get('/workspaces')
  workspaces(@GetOrgFromRequest() org: Organization, @GetUserFromRequest() user: User) {
    return this._profileService.workspaces(user.id, org.id);
  }

  @Get('/')
  async getProfiles(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User
  ) {
    // Admin enxerga todos os perfis; org USER apenas os que e membro —
    // nao vaza nomes/rosters dos demais clientes do workspace.
    const profiles = await this._profileService.getAccessibleProfiles(
      org.id,
      user.id,
      getOrgRole(org)
    );
    return profiles.map(({ id, name, slug, description, avatarUrl, isDefault }) => ({
      id, name, slug, description, avatarUrl, isDefault,
    }));
  }

  @Post('/')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async createProfile(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body(profileBody) body: CreateMaliProfileDto
  ) {
    const { id } = await this._profileService.createProfile(org.id, body, user.id);
    return { id };
  }

  @Put('/:id')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async updateProfile(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body(profileBody) body: UpdateMaliProfileDto
  ) {
    await this._profileService.updateProfile(org.id, id, body);
    return { id };
  }

  @Delete('/:id')
  @CheckPolicies([AuthorizationActions.Create, Sections.ADMIN])
  async deleteProfile(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    await this._profileService.deleteProfile(org.id, id);
    return { id };
  }

  @Get('/:id/members')
  async getMembers(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string
  ) {
    // Qualquer membro do perfil (ou admin) ve o roster; USER de fora -> 403.
    await this._profileService.assertProfileAccess(
      org.id,
      id,
      user.id,
      getOrgRole(org)
    );
    return this._profileService.getMembers(org.id, id);
  }

  @Post('/:id/members')
  @ProfileManage({ param: 'id' })
  async addMember(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Body() body: AddProfileMemberDto
  ) {
    return this._profileService.addMember(org.id, id, body.userId, body.role, {
      userId: user.id,
      orgRole: getOrgRole(org),
    });
  }

  @Delete('/:id/members/:userId')
  @ProfileManage({ param: 'id' })
  async removeMember(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Param('id') id: string,
    @Param('userId') userId: string
  ) {
    return this._profileService.removeMember(org.id, id, userId, {
      userId: user.id,
      orgRole: getOrgRole(org),
    });
  }
}
