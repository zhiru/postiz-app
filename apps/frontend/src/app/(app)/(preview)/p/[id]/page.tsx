import { NeuralTalkRecipients } from '@gitroom/frontend/components/preview/neuraltalk.recipients';
import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
import { sanitizePostContent } from '@gitroom/helpers/utils/sanitize.post.content';
export const dynamic = 'force-dynamic';
import { Metadata } from 'next';
import { cookies } from 'next/headers';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import Link from 'next/link';
import { CommentsComponents } from '@gitroom/frontend/components/preview/comments.components';
import { PreviewCommentsProvider } from '@gitroom/frontend/components/preview/preview.comments.context';
import { PostContentClient } from '@gitroom/frontend/components/preview/post.content.client';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import { CopyClient } from '@gitroom/frontend/components/preview/copy.client';
import { getT } from '@gitroom/react/translation/get.translation.service.backend';
import { RenderPreviewDateClient } from '@gitroom/frontend/components/preview/render.preview.date.client';
import { ReviewCommentsComponents } from '@gitroom/frontend/components/preview/review.comments.components';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { PostEngagement } from '@gitroom/frontend/components/preview/post.engagement';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';

dayjs.extend(utc);
export const metadata: Metadata = {
  title: `${isGeneralServerSide() ? 'Robô MultiPost' : 'Gitroom'} Preview`,
  description: '',
};
export default async function Auth(props: {
  params: Promise<{
    id: string;
  }>;
  searchParams?: Promise<{
    share?: string;
    private?: string;
    token?: string;
  }>;
}) {
  const searchParams = await props.searchParams;
  const params = await props.params;

  const { id } = params;

  const token = searchParams?.token;
  const postId = encodeURIComponent(id);
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  let post = await (
    await internalFetch(`/public/posts/${postId}${query}`)
  ).json();
  // Transferred posts have no public ID-only URL. The calendar can still
  // request a profile-scoped preview, never as a fallback for a review link.
  const privatePreview =
    !post.length && searchParams?.private === 'true' && !token;
  if (privatePreview) {
    const showprofile = (await cookies()).get('showprofile')?.value;
    const response = await internalFetch(`/posts/${postId}/preview`, {
      headers: showprofile ? { showprofile } : {},
    });
    post = response.ok ? await response.json() : [];
  }
  const reviewInfo = token
    ? await (
        await internalFetch(`/public/posts/${postId}/review${query}`)
      ).json()
    : { valid: false };
  const t = await getT();
  if (!post.length) {
    return (
      <div className="text-newTextColor fixed start-0 top-0 w-full h-full flex justify-center items-center text-[20px]">
        {t('post_not_found', 'Post not found')}
      </div>
    );
  }
  return (
    <PreviewCommentsProvider
      previewId={id}
      privatePreview={privatePreview}
      postIds={post.map((p: any) => p.id)}
      organizationId={post[0].organizationId}
    >
      <div
        data-post-preview-content
        className="mx-auto w-full max-w-[1346px] p-[12px] flex flex-col gap-[8px] text-newTextColor"
      >
        <div className="flex bg-newBgColorInner rounded-[12px] min-h-[80px] px-[20px] py-[12px] items-center gap-[20px] flex-wrap">
          <Link
            href="/"
            className="flex items-center gap-[10px] text-textColor"
          >
            <LogoTextComponent />
          </Link>
          <div className="flex-1" />
          <div className="flex items-center gap-[20px] text-[14px] text-textItemBlur">
            <div>
              {t('publication_date', 'Publication Date:')}{' '}
              <span className="text-newTextColor">
                <RenderPreviewDateClient date={post[0].publishDate} />
              </span>
            </div>
            {!!searchParams?.share && !privatePreview && (
              <>
                <div className="w-[1px] h-[20px] bg-blockSeparator" />
                <CopyClient />
              </>
            )}
          </div>
        </div>

        <div className="flex flex-col lg:flex-row gap-[8px]">
          <div className="flex-1 flex flex-col gap-[8px]">
            {post.map((p: any, index: number) => (
              <div
                key={String(p.id)}
                className="bg-newBgColorInner border border-newTableBorder rounded-[12px] p-[20px]"
              >
                <div className="flex gap-[12px]">
                  <div>
                    <div className="flex shrink-0 rounded-full relative">
                      <div className="w-[50px] h-[50px] z-[20]">
                        <ImageWithFallback
                          className="w-full h-full relative z-[20] bg-newBgColor aspect-square rounded-full object-cover"
                          alt={post[0].integration.name}
                          src={post[0].integration.picture || '/no-picture.jpg'}
                          fallbackSrc="/no-picture.jpg"
                          width={50}
                          height={50}
                        />
                      </div>
                      <PlatformIcon
                        identifier={post[0].integration.providerIdentifier}
                        size={24}
                        channel={post[0].integration.profile || ''}
                        className="absolute -end-[5px] -bottom-[5px] z-[20]"
                        iconClassName="w-[24px] h-[24px] bg-newBgColor aspect-square rounded-full"
                        markClassName="bg-newBgColorInner"
                      />
                    </div>
                  </div>
                  <div className="flex-1 flex flex-col gap-[8px] min-w-0">
                    <div className="flex items-center gap-[8px]">
                      <h2 className="text-[14px] font-[600]">
                        {post[0].integration.name}
                      </h2>
                      <span className="text-[14px] text-textItemBlur">
                        @{post[0].integration.profile}
                      </span>
                      {index === 0 && (
                        <CreationMethodBadge
                          creationMethod={p.creationMethod}
                          size="md"
                        />
                      )}
                    </div>
                    <div className="flex flex-col gap-[16px]">
                      {searchParams?.private === 'true' && !token && (
                        <NeuralTalkRecipients
                          postId={p.id}
                          providerIdentifier={
                            post[0].integration.providerIdentifier
                          }
                        />
                      )}
                      <PostContentClient
                        postId={p.id}
                        html={sanitizePostContent(p.content)}
                      />
                      {!!JSON.parse(p?.image || '[]').length && (
                        <div className="flex w-full gap-[10px]">
                          {JSON.parse(p?.image || '[]').map((p: any) => (
                            <div
                              key={p.name}
                              className="flex-1 rounded-[10px] max-h-[500px] overflow-hidden"
                            >
                              <VideoOrImage
                                isContain={true}
                                src={p.path}
                                autoplay={true}
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
            {!token && post[0].state === 'PUBLISHED' && (
              <PostEngagement postId={id} />
            )}
          </div>
          <div className="w-full lg:w-[380px] lg:flex-shrink-0">
            <div className="bg-newBgColorInner border border-newTableBorder rounded-[12px] p-[20px] lg:sticky lg:top-[12px]">
              <div className="flex flex-col gap-[20px]">
                <h2 className="font-semibold">
                  {t('post_review', 'Post review')}
                </h2>
                <ReviewCommentsComponents
                  postId={id}
                  token={token}
                  reviewInfo={reviewInfo}
                />
                {!token && <CommentsComponents previewId={id} />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </PreviewCommentsProvider>
  );
}
