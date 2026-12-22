import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import { GetProfileFromRequest } from '@gitroom/nestjs-libraries/user/profile.from.request';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { Organization, Profile, User } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { FlowsService } from '@gitroom/nestjs-libraries/database/prisma/flows/flows.service';
import { UnmatchedCommentService } from '@gitroom/nestjs-libraries/database/prisma/flows/unmatched-comment.service';
import {
  BindFromInboxDto,
  CreateAliasDto,
  IgnoreUnmatchedDto,
  ListUnmatchedQueryDto,
  LookupAliasQueryDto,
} from '@gitroom/nestjs-libraries/dtos/flows/flow-aliases.dto';

@ApiTags('Automations Inbox')
@MaliProfileScope('selected')
@Controller('/automations')
export class AutomationsInboxController {
  constructor(
    private _unmatchedCommentService: UnmatchedCommentService,
    private _flowsService: FlowsService,
    private db: PrismaService
  ) {}

  // ─── Inbox de comentarios nao vinculados ─────────────────────────────

  @Get('/inbox')
  async listInbox(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @Query() query: ListUnmatchedQueryDto
  ) {
    await this.requireChannel(org.id, profile.id, query.integrationId);
    return this._unmatchedCommentService.listInbox(org.id, query.integrationId, {
      status: query.status,
      page: query.page,
      limit: query.limit,
    });
  }

  @Post('/inbox/bind')
  async bindFromInbox(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @GetUserFromRequest() user: User,
    @Body() body: BindFromInboxDto
  ) {
    await Promise.all([this.requireInbox(org.id, profile.id, body.unmatchedCommentId), this.requireFlow(org.id, profile.id, body.flowId)]);
    return this._unmatchedCommentService.bindToFlow(
      org.id,
      body.unmatchedCommentId,
      body.flowId,
      user.id
    );
  }

  @Post('/inbox/ignore')
  async ignoreFromInbox(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @GetUserFromRequest() user: User,
    @Body() body: IgnoreUnmatchedDto
  ) {
    await this.requireInbox(org.id, profile.id, body.unmatchedCommentId);
    return this._unmatchedCommentService.ignore(
      org.id,
      body.unmatchedCommentId,
      body.reason,
      user.id
    );
  }

  // ─── Aliases manuais ─────────────────────────────────────────────────

  @Get('/aliases')
  async listAliases(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @Query('flowId') flowId: string
  ) {
    await this.requireFlow(org.id, profile.id, flowId);
    return this._unmatchedCommentService.listAliasesEnriched(org.id, flowId);
  }

  @Post('/aliases')
  async createAlias(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @GetUserFromRequest() user: User,
    @Body() body: CreateAliasDto
  ) {
    await this.requireFlow(org.id, profile.id, body.flowId);
    return this._flowsService.addManualAlias(
      org.id,
      body.flowId,
      body.aliasMediaId,
      user.id
    );
  }

  @Delete('/aliases/:id')
  async deleteAlias(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @Param('id') id: string
  ) {
    if (!(await this.db.flowMediaAlias.count({ where: { id, flow: { organizationId: org.id, profileId: profile.id } } }))) throw new NotFoundException();
    return this._flowsService.removeAlias(org.id, id);
  }

  @Get('/aliases/lookup')
  async lookupAlias(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @Query() query: LookupAliasQueryDto
  ) {
    await this.requireChannel(org.id, profile.id, query.integrationId);
    const aliases = await this._flowsService.lookupAliasFlows(
      org.id,
      query.integrationId,
      query.aliasMediaId
    );
    const scoped = await this.db.flow.findMany({
      where: { id: { in: aliases.map((alias) => alias.flowId) }, organizationId: org.id, profileId: profile.id },
      select: { id: true },
    });
    const ids = new Set(scoped.map((flow) => flow.id));
    return aliases.filter((alias) => ids.has(alias.flowId));
  }

  private async requireFlow(organizationId: string, profileId: string, id: string) {
    if (!id || !(await this.db.flow.count({ where: { id, organizationId, profileId } }))) throw new NotFoundException();
  }

  private async requireChannel(organizationId: string, profileId: string, id: string) {
    if (!id || !(await this.db.integration.count({ where: { id, organizationId, profileId, deletedAt: null } }))) throw new NotFoundException();
  }

  private async requireInbox(organizationId: string, profileId: string, id: string) {
    if (!id || !(await this.db.unmatchedComment.count({
      where: { id, organizationId, integration: { organizationId, profileId, deletedAt: null } },
    }))) throw new NotFoundException();
  }
}
