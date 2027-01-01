'use client';
import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  Link2,
  Unlink,
  MessagesSquare,
  Files,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  useData,
  usePanel,
  Loading,
  Ticket,
  Box,
  Empty,
  Button,
  Jump,
  when,
  s,
  plain,
  type Shared,
} from './common';
import { ApprovalSettings } from './approval-settings';
import { Pick } from './pick';
type Draft = {
  workflow?: { rule: string; stage: string; clientFirst?: boolean };
  version: string;
  id: string;
  title: string | null;
  caption: string;
  date: string;
  channel: string;
  state: string;
  cover?: string;
  pilot: boolean;
  media: { path: string | null; alt: string; video: boolean }[];
  count: number;
  video: boolean;
  available: boolean;
  links: {
    id: string;
    status: string;
    allowApprove: boolean;
    allowComment: boolean;
    expiresAt: string;
    lastUsedAt?: string;
    createdAt: string;
    _count: { comments: number };
  }[];
  feedback: {
    by: string;
    kind: string;
    at: string;
    note: string;
    position?: string;
    current: boolean;
  }[];
};
const describe = (p: Draft) =>
  [
    p.title || plain(p.caption).slice(0, 65) || p.channel,
    p.channel,
    when(p.date),
  ].join(' · ');
export function Reviews() {
  return <><ApprovalSettings /><ReviewList /></>;
}

function ReviewList() {
  const t = useT(),
    url = useSearchParams(),
    data = useData<Draft[]>('reviews');
  const initial = url.get('post') || '';
  if (!data.data || data.error)
    return <Loading error={data.error} retry={() => void data.mutate()} />;
  const list = data.data;
  if (!list.length)
    return (
      <Empty>
        {t(
          'ms_no_drafts_or_queued_posts_in_this_profile',
          'No drafts or queued posts in this profile.',
        )}
        <Jump icon={CalendarDays} href="/launches?display=list">
          {t('ms_open_calendar', 'Open calendar')}
        </Jump>
      </Empty>
    );
  return <Selection key={initial} initial={initial} list={list} />;
}
function Selection({ initial, list }: { initial: string; list: Draft[] }) {
  const t = useT();
  // Keep the chosen ID even if a refresh reorders or removes the first draft.
  const [id, setId] = useState(initial || list[0].id);
  const draft = list.find((d) => d.id === id) || list[0];
  return (
    <>
      <Box>
        <Pick
          label={t('ms_draft_or_queued_post', 'Draft or queued post')}
          options={[
            ...(id && id !== draft.id
              ? [{ id: '', name: t('ms_choose_post', 'Choose a post') }]
              : []),
            ...list.map((p) => ({ id: p.id, name: describe(p) })),
          ]}
          value={id && id !== draft.id ? '' : draft.id}
          onChange={setId}
        />
        {id && id !== draft.id ? (
          <p role="alert">
            {t(
              'ms_this_post_is_no_longer_available_in_this_profile_select_an',
              'This post is no longer available in this profile. Select another one.',
            )}
          </p>
        ) : (
          <div className={draft.cover ? s.preview : s.stack}>
            {draft.cover && <Preview key={draft.version} draft={draft} />}
            <div className={s.form}>
              <h3>{draft.title || draft.channel}</h3>
              <p>
                {draft.channel} · {when(draft.date)} · Brasília
              </p>
              <div className={s.row}>
                <span className={s.tag}>
                  {draft.state === 'DRAFT'
                    ? t('ms_draft', 'Draft')
                    : t('ms_queued', 'Queued')}
                </span>
                {draft.count > 0 && (
                  <span>
                    {draft.video && draft.count === 1
                      ? 'Reel'
                      : draft.count +
                        ' ' +
                        (draft.count === 1
                          ? t('ms_one_image', 'image')
                          : t('ms_media_items', 'media items'))}
                  </span>
                )}
              </div>
              <div className={s.copy}>{plain(draft.caption)}</div>
              <div className={s.actions}>
                <Jump href="/launches?display=list" icon={Files}>
                  {t('ms_calendar_list', 'Calendar list')}
                </Jump>
                {draft.pilot && (
                  <Jump
                    href={'/piloto?post=' + encodeURIComponent(draft.id)}
                    icon={MessagesSquare}
                  >
                    {process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true' ? t('mp_reviews', 'Approvals') : t('ms_internal_pilot', 'Internal pilot')}
                  </Jump>
                )}
              </div>
            </div>
          </div>
        )}
      </Box>
      {(!id || id === draft.id) && <Review key={[draft.id, draft.workflow?.rule, draft.workflow?.stage, draft.workflow?.clientFirst].join(':')} post={draft} />}
    </>
  );
}
function Preview({ draft }: { draft: Draft }) {
  const t = useT();
  const [index, setIndex] = useState(0),
    start = useRef<{ x: number; y: number } | null>(null);
  const media = draft.media[index];
  if (!media?.path) return null;
  const next = (target: number) => {
    if (target >= 0 && target < draft.count) setIndex(target);
  };
  return (
    <div className={s.frame}>
      <div
        style={{ touchAction: 'pan-y pinch-zoom' }}
        onTouchStart={(e) => {
          const p = e.touches[0];
          start.current =
            e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
        }}
        onTouchEnd={(e) => {
          if (!start.current || media.video) return;
          const point = e.changedTouches[0],
            dx = start.current.x - point.clientX;
          if (
            Math.abs(dx) > 40 &&
            Math.abs(dx) > 1.5 * Math.abs(start.current.y - point.clientY)
          )
            next(index + Math.sign(dx));
          start.current = null;
        }}
      >
        {media.video ? (
          <video
            key={media.path}
            controls
            playsInline
            preload="metadata"
            aria-label={media.alt || describe(draft)}
            src={media.path}
          />
        ) : (
          <img
            src={media.path}
            alt={media.alt || draft.title || draft.channel}
          />
        )}
      </div>
      {draft.count > 1 && (
        <div className={s.between}>
          <Button
            icon={ChevronLeft}
            disabled={!index}
            aria-label={t('mp_prev', 'Previous slide')}
            onClick={() => next(index - 1)}
          />
          <small aria-live="polite">
            {index + 1} / {draft.count}
          </small>
          <Button
            icon={ChevronRight}
            disabled={index === draft.count - 1}
            aria-label={t('mp_next', 'Next slide')}
            onClick={() => next(index + 1)}
          />
        </div>
      )}
    </div>
  );
}
function Review({ post }: { post: Draft }) {
  const t = useT(),
    { run } = usePanel();
  const clientFirst = post.workflow?.clientFirst;
  const feedbackOnly = !!post.workflow && (clientFirst
    ? !['INTERNAL', 'CHANGES', 'WAITING_OWNER'].includes(post.workflow.stage)
    : !['CLIENT', 'FLEX'].includes(post.workflow.rule));
  const [comment, comments] = useState(true),
    [approve, approvals] = useState(!feedbackOnly),
    [days, expire] = useState('7'),
    [issued, show] = useState<Shared & { version: string }>();
  const ticket =
    issued?.version === post.version &&
    post.available &&
    post.links.some((link) => link.id === issued.id && link.status === 'active')
      ? issued
      : undefined;
  const status: Record<string, string> = {
    active: t('ms_active', 'Active'),
    expired: t('ms_expired', 'Expired'),
    revoked: t('ms_revoked', 'Revoked'),
    changed: t('ms_outdated', 'Outdated'),
  };
  const kind: Record<string, string> = {
    APPROVAL: t('ms_approved', 'Approved'),
    CHANGE_REQUEST: t('ms_changes_requested', 'Changes requested'),
    COMMENT: t('ms_comment', 'Comment'),
  };
  return (
    <>
      <div className={s.columns}>
        <Box
          title={t('ms_share_this_version', 'Share this version')}
          icon={Link2}
        >
          <p>
            {feedbackOnly ? t('mb_feedback_only', 'Final approval is internal. This link allows feedback only.') : clientFirst ? t('ma_first_hint', 'An approval link asks the client to review this post first. A comment-only link does not add a step.') : post.workflow ? t('mb_share_note', 'Editing the post invalidates the private link. The client can approve only after internal review.') : t(
              'ms_editing_the_post_invalidates_the_link_approving_records_a_',
              'Editing the post invalidates the link. Approving records a decision only.',
            )}
          </p>
          <form
            className={s.form}
            onSubmit={async (e) => {
              e.preventDefault();
              const item = await run<Shared>('reviews', {
                action: 'issue',
                version: post.version,
                postId: post.id,
                days: Number(days),
                comment,
                approve: !feedbackOnly && approve,
              });
              if (item) show({ ...item, version: post.version });
            }}
          >
            <label>
              {t('ms_expires_in_days', 'Expires in days')}
              <input
                type="number"
                min="1"
                max="365"
                required
                value={days}
                onChange={(e) => expire(e.target.value)}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={comment}
                onChange={(e) => comments(e.target.checked)}
              />
              {t('ms_allow_comments', 'Allow comments')}
            </label>
            <label>
              <input
                type="checkbox"
                disabled={feedbackOnly}
                checked={!feedbackOnly && approve}
                onChange={(e) => approvals(e.target.checked)}
              />
              {t(
                'ms_allow_approval_and_change_requests',
                'Allow approval and change requests',
              )}
            </label>
            {!comment && (feedbackOnly || !approve) && <p>{t('ms_view_only', 'View only')}</p>}
            <Button
              icon={Link2}
              tone="primary"
              type="submit"
              disabled={!post.available}
            >
              {t('ms_create_private_link', 'Create private link')}
            </Button>
            {!post.available && (
              <p role="alert">
                {t(
                  'ms_use_media_stored_in_this_profile',
                  'Use media stored in this profile.',
                )}
              </p>
            )}
          </form>
          {ticket && <Ticket item={ticket} close={() => show(undefined)} />}
        </Box>
        <Box
          title={t('ms_client_responses', 'Client responses')}
          icon={MessagesSquare}
        >
          {!post.feedback.length && (
            <Empty>
              {t(
                'ms_responses_to_shared_links_will_appear_here',
                'Responses to shared links will appear here.',
              )}
            </Empty>
          )}
          {post.feedback.map((c, i) => (
            <article className={s.line} key={i}>
              <strong>
                {c.by} · {kind[c.kind]}
              </strong>
              <small>
                {[c.position, when(c.at), !c.current && status.changed]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {c.note && <div className={s.copy}>{c.note}</div>}
            </article>
          ))}
        </Box>
      </div>
      <Box
        title={t('ms_issued_links', 'Issued links')}
        aside={<span className={s.tag}>{post.links.length}</span>}
      >
        {!post.links.length && <p>{t('ms_no_links_yet', 'No links yet.')}</p>}
        {post.links.map((link) => (
          <details
            key={link.id}
            className={s.line}
            open={link.status === 'active'}
          >
            <summary>
              <span>
                {when(link.createdAt)} · {status[link.status]}
              </span>
              <ChevronDown />
            </summary>
            <div className={s.between}>
              <div>
                <p>
                  {[
                    link.allowComment && t('ms_comment', 'Comment'),
                    link.allowApprove && t('ms_approval', 'Approval'),
                  ]
                    .filter(Boolean)
                    .join(' · ') || t('ms_view_only', 'View only')}{' '}
                  · {link._count.comments} {t('ms_responses', 'responses')}
                </p>
                <small>
                  {t('ms_valid_until', 'Valid until')} {when(link.expiresAt)} ·{' '}
                  {t('ms_last_access', 'Last access')} {when(link.lastUsedAt)}
                </small>
              </div>
              {(link.status === 'active' || (link.allowApprove && link.status !== 'revoked')) && (
                <Button
                  icon={Unlink}
                  tone="danger"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        t(
                          'ms_revoke_access_to_this_post_and_its_media',
                          'Revoke access to this post and its media?',
                        ),
                      )
                    )
                      return;
                    if (
                      (await run(
                        'reviews',
                        { action: 'revoke', postId: post.id, linkId: link.id },
                        t('ms_access_revoked', 'Access revoked'),
                      )) &&
                      ticket?.id === link.id
                    )
                      show(undefined);
                  }}
                >
                  {t('ms_revoke_link', 'Revoke link')}
                </Button>
              )}
            </div>
          </details>
        ))}
      </Box>
    </>
  );
}
