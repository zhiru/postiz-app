import type { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

// Keep dashboard-only fields, private recipients and credentials out of both
// public review links and the authenticated calendar preview.
export const serializePreview = (
  posts: Awaited<ReturnType<PostsService['getPostsRecursively']>>
) =>
  posts.map(({ childrenPost, batchId, settings, ...p }) => ({
    ...p,
    ...(p.integration
      ? {
          integration: {
            id: p.integration.id,
            name: p.integration.name,
            picture: p.integration.picture,
            providerIdentifier: p.integration.providerIdentifier,
            profile: p.integration.profile,
          },
        }
      : {}),
  }));
