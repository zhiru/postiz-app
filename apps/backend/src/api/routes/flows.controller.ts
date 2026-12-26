import { ProfileManage } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.decorators';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import { FlowExecutionsQueryDto } from '@gitroom/nestjs-libraries/dtos/flows/flow-executions-query.dto';
import { RedispatchExecutionDto } from '@gitroom/nestjs-libraries/dtos/flows/redispatch-execution.dto';
import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetProfileFromRequest } from '@gitroom/nestjs-libraries/user/profile.from.request';
import { Organization, Profile } from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { ApiTags } from '@nestjs/swagger';
import { FlowsService } from '@gitroom/nestjs-libraries/database/prisma/flows/flows.service';
import { CredentialService } from '@gitroom/nestjs-libraries/database/prisma/credentials/credential.service';
import {
  CreateFlowDto,
  UpdateFlowDto,
  UpdateFlowStatusDto,
  SaveCanvasDto,
  QuickCreateFlowDto,
  MultiQuickCreateFlowDto,
} from '@gitroom/nestjs-libraries/dtos/flows/flow.dto';

@ApiTags('Flows')
@MaliProfileScope('selected')
@Controller('/flows')
export class FlowsController {
  constructor(
    private _flowsService: FlowsService,
    private _credentialService: CredentialService,
    private integrations: IntegrationService
  ) {}

  @Get('/integrations')
  async listIntegrations(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile
  ) {
    const channels = await this.integrations.getIntegrationsList(org.id, profile.id);
    return { integrations: channels
      .filter((channel) => channel.profileId === profile.id && !channel.disabled &&
        ['instagram', 'instagram-standalone'].includes(channel.providerIdentifier))
      .map(({ id, name, picture, providerIdentifier }) => ({
        id, name, picture, providerIdentifier, identifier: providerIdentifier,
      })) };
  }

  @ProfileManage()
  @Get('/webhook-config')
  async getWebhookConfig(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    const rawBase = (
      process.env.WEBHOOK_BASE_URL ||
      process.env.FRONTEND_URL ||
      process.env.BACKEND_URL ||
      ''
    ).replace(/\/$/, '');
    const needsApiPrefix = !process.env.WEBHOOK_BASE_URL;
    const callbackPath = `${needsApiPrefix ? '/api' : ''}/public/ig-webhook`;

    // Prefer per-profile verify token when the admin set a custom one in
    // Settings > Credenciais > Facebook. Falls back to the platform default
    // so that fresh installs keep working without any configuration.
    const creds = await this._credentialService
      .getRawShared(org.id, 'facebook', profile?.id)
      .catch(() => null);
    const verifyToken = creds?.webhookVerifyToken || 'multipost';

    return {
      callbackUrl: rawBase ? `${rawBase}${callbackPath}` : callbackPath,
      verifyToken,
      subscribedFields: ['comments', 'messages'],
      object: 'instagram',
    };
  }

  @Get('/')
  async getFlows(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null
  ) {
    return this._flowsService.getFlows(org.id, profile?.id);
  }

  @ProfileManage()
  @Post('/')
  async createFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: CreateFlowDto
  ) {
    return this._flowsService.createFlow(org.id, body, profile?.id);
  }

  @ProfileManage()
  @Put('/:id/quick-update')
  async quickUpdateFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: QuickCreateFlowDto
  ) {
    return this._flowsService.quickUpdateFlow(org.id, id, body, profile?.id);
  }

  @ProfileManage()
  @Post('/quick-create-multiple')
  async quickCreateMultipleFlows(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: MultiQuickCreateFlowDto
  ) {
    return this._flowsService.quickCreateMultipleFlows(
      org.id,
      body,
      profile?.id
    );
  }

  @ProfileManage()
  @Post('/quick-create')
  async quickCreateFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Body() body: QuickCreateFlowDto
  ) {
    return this._flowsService.quickCreateFlow(org.id, body, profile?.id);
  }

  @Get('/integrations/:integrationId/posts')
  async getIntegrationPosts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('integrationId') integrationId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string
  ) {
    return this._flowsService.getInstagramPostsByIntegration(
      org.id,
      integrationId,
      cursor,
      limit ? parseInt(limit, 10) : 25,
      profile?.id
    );
  }

  @Get('/integrations/:integrationId/stories')
  async getIntegrationStories(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('integrationId') integrationId: string
  ) {
    return this._flowsService.getInstagramStoriesByIntegration(
      org.id,
      integrationId,
      profile?.id
    );
  }

  @Get('/:id')
  async getFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    const flow = await this._flowsService.getFlow(org.id, id, profile?.id);
    if (!flow) throw new NotFoundException();
    return flow;
  }

  @ProfileManage()
  @Put('/:id')
  async updateFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: UpdateFlowDto
  ) {
    return this._flowsService.updateFlow(org.id, id, body, profile?.id);
  }

  @ProfileManage()
  @Delete('/:id')
  async deleteFlow(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    return this._flowsService.deleteFlow(org.id, id, profile?.id);
  }

  @ProfileManage()
  @Put('/:id/canvas')
  async saveCanvas(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: SaveCanvasDto
  ) {
    return this._flowsService.saveCanvas(org.id, id, body, profile?.id);
  }

  @ProfileManage()
  @Post('/:id/status')
  async updateFlowStatus(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Body() body: UpdateFlowStatusDto
  ) {
    return this._flowsService.updateFlowStatus(
      org.id,
      id,
      body.status,
      profile?.id
    );
  }

  @Get('/integrations/:integrationId/webhook-status')
  async checkIntegrationWebhook(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('integrationId') integrationId: string
  ) {
    return this._flowsService.checkIntegrationWebhookAccess(
      org.id,
      integrationId,
      profile?.id
    );
  }

  @Get('/:id/posts')
  async getInstagramPosts(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string
  ) {
    return this._flowsService.getInstagramPosts(org.id, id, profile?.id);
  }

  @Get('/:id/executions')
  async getExecutions(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') id: string,
    @Query() query: FlowExecutionsQueryDto
  ) {
    if (query.paginated === 'true') {
      return this._flowsService.getExecutionsPage(org.id, id, query, profile?.id);
    }
    return this._flowsService.getExecutions(
      org.id,
      id,
      query.page,
      query.limit,
      profile?.id
    );
  }

  @Get('/:id/executions/:executionId')
  async getExecution(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') flowId: string,
    @Param('executionId') executionId: string
  ) {
    const execution = await this._flowsService.getExecution(org.id, executionId, flowId, profile?.id);
    if (!execution) throw new NotFoundException();
    return execution;
  }

  @Get('/:id/executions/:executionId/redispatch')
  previewRedispatch(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') flowId: string,
    @Param('executionId') executionId: string
  ) {
    return this._flowsService.previewRedispatch(org.id, flowId, executionId, profile?.id);
  }

  @ProfileManage()
  @Post('/:id/executions/:executionId/redispatch')
  redispatchExecution(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') flowId: string,
    @Param('executionId') executionId: string,
    @Body() body: RedispatchExecutionDto
  ) {
    return this._flowsService.redispatchExecution(org.id, flowId, executionId, body, profile?.id);
  }

  @Get('/:id/executions/:executionId/publication')
  async getExecutionPublication(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile | null,
    @Param('id') flowId: string,
    @Param('executionId') executionId: string
  ) {
    return this._flowsService.getExecutionPublication(org.id, flowId, executionId, profile?.id);
  }
}
