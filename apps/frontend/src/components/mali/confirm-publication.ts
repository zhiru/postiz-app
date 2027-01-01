import type { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { selectedProfile } from '@gitroom/helpers/utils/custom.fetch.func';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import type { useT } from '@gitroom/react/translation/get.transation.service.client';

type Input = {
  post?: {
    integration: { id: string };
    settings: { post_type: string; [name: string]: unknown };
    automationId?: string;
    value: {
      id?: string;
      delay?: number;
      content?: string;
      image: { id: string; path: string }[];
    }[];
  };
  savedType: string;
  previous?: { id?: string; updatedAt?: Date; state?: string };
  time: string;
  tags?: { label: string; value: string }[];
  request: { current: string | null };
  single: boolean;
  agreedNow: boolean;
  t: ReturnType<typeof useT>;
  fetch: ReturnType<typeof useFetch>;
  warn: (message: string) => void;
};

export async function confirmStudioPublication({
  post,
  savedType,
  previous,
  time,
  tags,
  request,
  single,
  agreedNow,
  t,
  fetch,
  warn,
}: Input): Promise<{ profile: string; body: string } | undefined> {
  // A Story keeps its dedicated preview. Never silently drop another
  // channel or turn an expired schedule into an immediate delivery.
  const slide = post?.value?.[0];
  const image = slide?.image?.[0];
  if (
    post &&
    single &&
    savedType === 'now' &&
    !previous?.id &&
    post.settings?.post_type === 'story' &&
    !post.automationId &&
    post.value.length === 1 &&
    slide.image.length === 1 &&
    image?.id &&
    /\.(png|jpe?g)$/i.test(image.path) &&
    !slide.content?.replace(/<[^>]*>/g, '').trim()
  ) {
    const query = new URLSearchParams({
      media: image.id,
      channel: post.integration.id,
    });
    // Retain the original editor if the selected channel cannot publish.
    const options = await fetch('/studio/stories?' + query.toString())
      .then((r) => (r.ok ? r.json() : null))
      .catch((): null => null);
    if (
      options?.channel?.id === post.integration.id &&
      options.images?.some((item: { id: string }) => item.id === image.id)
    ) {
      location.assign('/stories?' + query.toString());
      return;
    }
  }
  const profile = selectedProfile();
  const postId = previous?.id;
  if (
    !profile ||
    !single ||
    !post ||
    post?.automationId ||
    post?.value?.length !== 1 ||
    slide.delay ||
    !image?.id ||
    slide.image.length > 20 ||
    !post.settings ||
    !['post', 'reel'].includes(post.settings.post_type) ||
    !['now', 'schedule', 'update'].includes(savedType) ||
    (savedType === 'update' && previous?.state !== 'QUEUE') ||
    (postId && slide.id && postId !== slide.id) ||
    previous?.state === 'PUBLISHED'
  ) {
    warn(
      t(
        'ml_ig_one',
        'Select one active Instagram account and one post, carousel or Reel. For a Story, use Instagram Stories.',
      ),
    );
    return;
  }
  const target = await fetch(
    '/studio/instagram' +
      (postId ? '?postId=' + encodeURIComponent(postId) : ''),
  );
  const options = await target.json().catch((): null => null);
  const revision = previous?.updatedAt;
  if (
    !target.ok ||
    options?.profileId !== profile ||
    options?.channel?.id !== post.integration.id ||
    (revision && new Date(revision).getTime() !== Date.parse(options?.revision))
  ) {
    warn(
      t(
        'ml_ig_check',
        'Check the account, the active brand and the latest saved version.',
      ),
    );
    return;
  }

  const direct = options.editorApproval;
  if (options.requiresReview && !direct && !postId) {
    warn(t('mb_save_before', 'Save this as a draft and request approval for this brand first.'));
    return;
  }

  if (options.requiresReview && !direct && !options.reviewDate) {
    warn(
      t(
        'ma_other_step',
        'Open Approvals to complete the review required for this post.',
      ),
    );
    return;
  }

  const format =
    slide.image.length > 1
      ? t('ml_ig_carousel', 'Carousel · {count} items').replace(
          '{count}',
          String(slide.image.length),
        )
      : /\.mp4$/i.test(image.path)
        ? t('ml_ig_reel', 'Reel')
        : t('ml_ig_post', 'Post');
  const destination = options.brand + ' · @' + options.channel.handle;
  let when = agreedNow ? 'now' : time;
  if (options.reviewDate) {
    const approved = Date.parse(options.reviewDate);
    if (
      agreedNow ||
      Math.floor(Date.parse(time) / 60000) !== Math.floor(approved / 60000)
    ) {
      warn(
        t(
          'ml_ig_review',
          'Use the approved date and time or request a new review.',
        ),
      );
      return;
    }
    when = options.reviewDate;
  }
  const question = agreedNow
    ? t('ml_ig_publish', 'Publish now on {account}?')
    : t('ml_ig_schedule', 'Schedule on {account} for {date}?').replace(
        '{date}',
        new Date(when).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
      );
  const ok = await deleteDialog(
    question.replace('{account}', destination) +
      (direct
        ? ' ' + t('ma_editor_intent', 'This also approves the version shown in the editor.')
        : ''),
    direct
      ? agreedNow
        ? t('ma_editor_now', 'Approve and publish now')
        : t('ma_editor_later', 'Approve and schedule')
      : agreedNow ? t('post_now', 'Post now') : t('schedule', 'Schedule'),
    format,
    t('cancel', 'Cancel'),
    false,
  );
  if (!ok || selectedProfile() !== profile) {
    return;
  }
  request.current ||= crypto.randomUUID();
  return {
    profile,
    body: JSON.stringify({
      request: request.current,
      ...(direct
        ? {
            confirmation: 'approve-and-publish-instagram',
            policyRevision: direct.policyRevision,
            sequence: direct.sequence,
          }
        : { confirmation: 'publish-instagram' }),
      profile,
      channel: options.channel,
      postId,
      revision: options.revision,
      when,
      content: slide.content || '',
      images: slide.image,
      settings: post.settings,
      tags: tags?.map((tag) => tag.label || tag.value),
    }),
  };
}
