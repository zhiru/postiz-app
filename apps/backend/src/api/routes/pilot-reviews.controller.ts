import {
  Body,
  Controller,
  Get,
  Header,
  Optional,
  Param,
  Post,
  Req,
  ValidationPipe,
} from '@nestjs/common';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { GetProfileFromRequest } from '@gitroom/nestjs-libraries/user/profile.from.request';
import { MaliProfileScope } from '@gitroom/nestjs-libraries/services/auth/profile-access/profile-access.guard';
import {
  Organization,
  User,
  Profile,
  ProfileRole,
} from '@gitroom/nestjs-libraries/database/prisma/generated/client';
import { PilotReviewsService } from '@gitroom/nestjs-libraries/database/prisma/posts/pilot-reviews.service';
import { StudioInstagramService } from '@gitroom/nestjs-libraries/database/prisma/studio/studio-instagram.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PilotReviewDto } from '@gitroom/nestjs-libraries/dtos/comments/pilot-review.dto';

const bodyValidation = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});

@Controller('/pilot-reviews')
@MaliProfileScope('selected')
export class PilotReviewsController {
  constructor(
    private readonly service: PilotReviewsService,
    @Optional() private readonly instagram: StudioInstagramService,
    private readonly posts: PostsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @GetUserFromRequest() user: User,
    @Req() req: { profileRole: ProfileRole },
  ) {
    return this.service.list(org.id, profile.id, user.name, req.profileRole, user.id);
  }

  @Post('/:id/review-comments')
  @Header('Cache-Control', 'private, no-store')
  async create(
    @GetOrgFromRequest() org: Organization,
    @GetProfileFromRequest() profile: Profile,
    @GetUserFromRequest() user: User,
    @Req() req: { profileRole: ProfileRole },
    @Param('id') id: string,
    @Body(bodyValidation) body: PilotReviewDto,
  ) {
    const result = await this.service.decide(
      org.id,
      profile.id,
      user.id,
      req.profileRole,
      id,
      body,
    );
    if (!this.instagram) return { ...result, event: undefined };
    return this.instagram.afterReview(result, this.posts);
  }
}
