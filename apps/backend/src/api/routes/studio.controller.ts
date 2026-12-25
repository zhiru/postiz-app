import {
  Body,
  BadRequestException,
  UseInterceptors,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
  ValidationPipe,
  ForbiddenException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import {
  ProfileManage,
  SkipProfileAccess,
} from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.decorators';
import { studioActor, WorkspacePublicationPolicy } from './studio.actor';
import { WorkspaceBrandInterceptor } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import { CheckPolicies } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import { AuthorizationActions, Sections } from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { StudioInstagramService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-instagram.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import {
  StudioRepository,
  ActorScope,
} from '@gitroom/nestjs-libraries/database/prisma/studio/studio.repository';
import { ReviewLinksService } from '@gitroom/nestjs-libraries/database/prisma/review-links/review-links.service';
import { ReviewLinksRepository } from '@gitroom/nestjs-libraries/database/prisma/review-links/review-links.repository';
import { StudioControlService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-control.service';
import { StudioCredentialsService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-credentials.service';
import { StudioRepostService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-repost.service';
import { StudioStatusService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-status.service';
import { StudioReportService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-report.service';
import { StudioSocialService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-social.service';
import { StudioBrandService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-brand.service';
import { KnowledgeRepository } from '@gitroom/nestjs-libraries/database/prisma/knowledge/knowledge.repository';
import { AiCredentialRepository } from '@gitroom/nestjs-libraries/ai/ai-credential.repository';
import { RepostRepository } from '@gitroom/nestjs-libraries/database/prisma/repost/repost.repository';
import { SocialCommentsRepository } from '@gitroom/nestjs-libraries/database/prisma/social-comments/social.comments.repository';
import { UpdateProfilePersonaDto } from '@gitroom/nestjs-libraries/dtos/settings/update.profile-persona.dto';
import { GetSocialCommentsDto } from '@gitroom/nestjs-libraries/dtos/comments/get.social.comments.dto';
import { CreateRepostRuleDto } from '@gitroom/nestjs-libraries/dtos/repost/repost.rule.dto';
import {
  brandInput,
  clientInput,
  controlInput,
  credentialsInput,
  linkInput,
  reportInput,
  ruleAction,
  socialInput,
  validateStudio,
  type BrandInput,
  type ClientInput,
  type ControlInput,
  type CredentialsInput,
  type LinkInput,
  type ReportInput,
  type RuleInput,
  type SocialInput,
} from '@gitroom/nestjs-libraries/dtos/studio/studio.dto';

import { StudioStoryService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-story.service';

export const studioProviders = [
  StudioStoryService,
  StudioInstagramService,
  { provide: WorkspacePublicationPolicy, useExisting: StudioInstagramService },
  StudioRepository,
  ReviewLinksRepository,
  ReviewLinksService,
  StudioControlService,
  StudioCredentialsService,
  StudioBrandService,
  KnowledgeRepository,
  AiCredentialRepository,
  RepostRepository,
  StudioRepostService,
  StudioSocialService,
  StudioReportService,
  StudioStatusService,
  SocialCommentsRepository,
];
const validate = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});
const Actor = createParamDecorator(
  (_: unknown, c: ExecutionContext): ActorScope => studioActor(c.switchToHttp().getRequest()),
);
@Controller('/studio')
@MaliProfileScope('selected')
export class StudioController {
  constructor(
    private readonly repo: StudioRepository,
    private readonly reviews: ReviewLinksService,
    private readonly controls: StudioControlService,
    private readonly ai: StudioCredentialsService,
    private readonly persona: StudioBrandService,
    private readonly rules: StudioRepostService,
    private readonly report: StudioReportService,
    private readonly social: StudioSocialService,
    private readonly alerts: StudioStatusService,
    private readonly stories: StudioStoryService,
    private readonly instagram: StudioInstagramService,
    private readonly postsService: PostsService,
  ) {}
  @Get('/instagram')
  @ProfileManage()
  instagramTarget(@Actor() s: ActorScope, @Query('postId') id?: string) {
    return this.instagram.options(s, id);
  }
  @Post('/instagram')
  @ProfileManage()
  @UseInterceptors(WorkspaceBrandInterceptor)
  @CheckPolicies([AuthorizationActions.Create, Sections.POSTS_PER_MONTH])
  instagramSchedule(@Actor() s: ActorScope, @Body() input: unknown) {
    return this.instagram.schedule(s, input, async b => {
      const checks = await this.postsService.validatePosts(s.organizationId, [{
        integration: {id:b.channel.id},
        settings: {...b.settings, __type:'instagram'},
        value: [{content:b.content, image:b.images.map(m=>({path:m.path,thumbnail:m.thumbnail||undefined}))}],
      }]);
      const item=checks[0];
      if(checks.length !== 1 || !item.valid || item.emptyContent || item.tooLong || item.errors!==true)
        throw new BadRequestException(item?.settingsError || (typeof item?.errors==='string' ? item.errors : 'Revise o conteúdo no editor.'));
    });
  }
  @Get('/stories')
  @ProfileManage()
  storyOptions(@Actor() s: ActorScope, @Query('media') media?: string) {
    return this.stories.options(s, media);
  }
  @Post('/stories')
  @ProfileManage()
  publishStory(@Actor() s: ActorScope, @Body() input: unknown) {
    return this.stories.publish(s, input);
  }
  @Get('/home')
  async home(@Actor() s: ActorScope) {
    const [profile, channels] = await Promise.all([
      this.repo.liveBrand(s),
      this.repo.listChannels(s),
    ]);
    return {
      profile: { id: profile.id, name: profile.name },
      channels,
      role: s.role,
    };
  }
  @Get('/reviews')
  @ProfileManage()
  list(@Actor() s: ActorScope) {
    return this.reviews.list(s);
  }
  @Post('/reviews')
  @ProfileManage()
  manage(
    @Actor() s: ActorScope,
    @Body(validateStudio(linkInput)) b: LinkInput,
  ) {
    return this.reviews.manage(s, b);
  }
  @Get('/control')
  @ProfileManage()
  control(@Actor() s: ActorScope) {
    return this.controls.info(s);
  }
  @Post('/control')
  @ProfileManage()
  change(
    @Actor() s: ActorScope,
    @Body(validateStudio(controlInput)) b: ControlInput,
  ) {
    return this.controls.run(s, b);
  }
  @Get('/credentials')
  @ProfileManage()
  configs(@Actor() s: ActorScope) {
    return this.ai.list(s);
  }
  @Post('/credentials')
  @ProfileManage()
  configure(
    @Actor() s: ActorScope,
    @Body(validateStudio(credentialsInput)) b: CredentialsInput,
  ) {
    return this.ai.run(s, b);
  }
  @Get('/brand')
  brand(@Actor() s: ActorScope) {
    return this.persona.read(s);
  }
  @Put('/brand')
  @ProfileManage()
  saveBrand(
    @Actor() s: ActorScope,
    @Body(validate) b: UpdateProfilePersonaDto,
  ) {
    return this.persona.save(s, b);
  }
  @Post('/brand')
  data(
    @Actor() s: ActorScope,
    @Body(validateStudio(brandInput)) b: BrandInput,
  ) {
    if (b.action !== 'search' && !['OWNER', 'MANAGER'].includes(s.role))
      throw new ForbiddenException();
    return this.persona.run(s, b);
  }
  @Get('/repost')
  rulesList(@Actor() s: ActorScope) {
    return this.rules.list(s);
  }
  @Get('/repost/:id/logs')
  logs(@Actor() s: ActorScope, @Param('id') id: string) {
    return this.rules.logs(s, id);
  }
  @Post('/repost')
  @ProfileManage()
  newRule(@Actor() s: ActorScope, @Body(validate) b: CreateRepostRuleDto) {
    return this.rules.save(s, b);
  }
  @Put('/repost/:id')
  @ProfileManage()
  editRule(
    @Actor() s: ActorScope,
    @Param('id') id: string,
    @Body(validate) b: CreateRepostRuleDto,
  ) {
    return this.rules.save(s, b, id);
  }
  @Post('/rules')
  @ProfileManage()
  rule(@Actor() s: ActorScope, @Body(validateStudio(ruleAction)) b: RuleInput) {
    return this.rules.action(s, b);
  }
  @Get('/published')
  published(@Actor() s: ActorScope) {
    return this.social.published(s);
  }
  @Get('/comments')
  inbox(@Actor() s: ActorScope, @Query(validate) b: GetSocialCommentsDto) {
    return this.social.inbox(s, b);
  }
  @Post('/social')
  execute(
    @Actor() s: ActorScope,
    @Body(validateStudio(socialInput)) b: SocialInput,
  ) {
    if (
      !['sync', 'suggest', 'reply', 'ignore'].includes(b.action) &&
      !['OWNER', 'MANAGER'].includes(s.role)
    )
      throw new ForbiddenException();
    return this.social.execute(s, b);
  }
  @Get('/report')
  insights(
    @Actor() s: ActorScope,
    @Query(validateStudio(reportInput)) q: ReportInput,
  ) {
    return this.report.list(s, q);
  }
  @Get('/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="relatorio-mali.csv"')
  csv(
    @Actor() s: ActorScope,
    @Query(validateStudio(reportInput)) q: ReportInput,
  ) {
    return this.report.csv(s, q);
  }
  @Get('/status')
  status(@Actor() s: ActorScope, @Query('cursor') cursor?: string) {
    return this.alerts.read(s, cursor);
  }
}

@Controller('/studio-guest')
@SkipProfileAccess()
export class StudioGuestController {
  constructor(
    private reviews: ReviewLinksService,
    private invites: StudioControlService,
  ) {}
  @Post('revisao')
  review(@Body(validateStudio(clientInput)) b: ClientInput) {
    return this.reviews.guest(b);
  }
  @Post('convite')
  accept(@Body(validateStudio(clientInput)) b: ClientInput) {
    return this.invites.guest(b);
  }
}
