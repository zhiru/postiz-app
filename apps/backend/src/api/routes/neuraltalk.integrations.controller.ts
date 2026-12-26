import { NeuralTalkPublishService } from '@gitroom/nestjs-libraries/integrations/neuraltalk.publish.service';
import { NeuralTalkPublishDto } from '@gitroom/nestjs-libraries/dtos/integrations/neuraltalk-publish.dto';
import { NeuralTalkDeliveryService } from '@gitroom/nestjs-libraries/integrations/neuraltalk.delivery.service';
import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import { Body, Controller, Delete, Get, Param, Post, Query, ValidationPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, Profile } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetProfileFromRequest } from '@gitroom/nestjs-libraries/user/profile.from.request';
import { ProfileManage } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.decorators';
import { NeuralTalkConnectionService } from '@gitroom/nestjs-libraries/integrations/neuraltalk.connection.service';
import {
  NeuralTalkAccountsDto,
  NeuralTalkAccountDto,
  NeuralTalkConnectDto,
} from '@gitroom/nestjs-libraries/dtos/integrations/neuraltalk.dto';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
@ApiTags('NeuralTalk channels')
@MaliProfileScope('selected')
@Controller('/integrations/neuraltalk')
export class NeuralTalkIntegrationsController {
  constructor(private service: NeuralTalkConnectionService, private deliveries: NeuralTalkDeliveryService,
    private publication: NeuralTalkPublishService) {}
  @Get('/history')
  history(@GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile) {
    return this.publication.history(org.id, profile.id);
  }

  @Get('/media')
  media(@GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile) {
    return this.publication.media(org.id, profile.id);
  }

  @Get('/channels')
  async channels(@GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile) {
    return (await this.service.defaultConnection(org.id, profile.id)).connections;
  }

  @ProfileManage()
  @Get('/channels/:id/destinations')
  destinations(
    @GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile,
    @Param('id') id: string, @Query('q') query?: string, @Query('page') page?: string
  ) {
    return this.publication.destinations(org.id, profile.id, id, query || '', Number(page || '1'));
  }

  @ProfileManage()
  @Post('/simulation')
  simulation(@GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile) {
    return this.publication.setupSimulation(org.id, profile.id);
  }

  @ProfileManage()
  @Post('/channels/:id/publications')
  @CheckPolicies([AuthorizationActions.Create, Sections.POSTS_PER_MONTH])
  publish(
    @GetOrgFromRequest() org: Organization, @GetProfileFromRequest() profile: Profile,
    @Param('id') id: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })) body: NeuralTalkPublishDto
  ) {
    return this.publication.enqueue(org.id, profile.id, id, body);
  }

  @Get('/posts/:id/recipients')
  recipients(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @Param('id') id: string
  ) {
    return this.deliveries.preview(org.id, profile.id, id);
  }
  @Get('/default-connection')
  @ProfileManage()
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  defaultConnection(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    return this.service.defaultConnection(org.id, profile?.id);
  }
  @Delete('/default-connection')
  @ProfileManage()
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  removeDefaultConnection(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    return this.service.removeDefaultConnection(org.id, profile?.id);
  }
  @Post('/accounts')
  @ProfileManage()
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  accounts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: NeuralTalkAccountsDto
  ) {
    return this.service.accounts(org.id, profile?.id, body);
  }
  @Post('/inboxes')
  @ProfileManage()
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  inboxes(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: NeuralTalkAccountDto
  ) {
    return this.service.inboxes(org.id, profile?.id, body);
  }
  @Post('/connect')
  @ProfileManage()
  @CheckPolicies([AuthorizationActions.Create, Sections.CHANNEL])
  connect(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: NeuralTalkConnectDto
  ) {
    return this.service.connect(org.id, profile?.id, body);
  }
}
