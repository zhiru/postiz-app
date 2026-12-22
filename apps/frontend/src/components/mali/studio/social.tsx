'use client';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  RefreshCw,
  History,
  Images,
  ListPlus,
  Trash2,
  X,
  CircleOff,
  MessagesSquare,
  Save,
  MessageSquareReply,
  MessageCircleOff,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  ChartNoAxesCombined,
  ShieldCheck,
  FilePenLine,
  Import,
} from 'lucide-react';
import { Pick } from './pick';
import {
  useData,
  usePanel,
  Box,
  Empty,
  Loading,
  Jump,
  Button,
  formatName,
  labelOf,
  when,
  s,
  plain,
  params,
  type Published,
} from './common';

export function Instagram() {
  const t = useT(),
    { home, manager, run, notice } = usePanel();
  const channels = home.channels.filter((v) =>
    ['instagram', 'instagram-standalone'].includes(v.providerIdentifier),
  );
  const [id, setId] = useState('');
  const c = channels.find((v) => v.id === id) || channels[0];
  const [summary, show] = useState<{
    created: number;
    skipped: number;
    history: boolean;
  }>();
  async function pull(history: boolean) {
    const result = await run<{
      created: number;
      skipped: number;
      history: boolean;
    }>('social', { action: 'import', channel: c.id, history });
    if (result) {
      show(result);
      notice(t('ms_sync_complete', 'Sync complete'));
    }
  }
  return (
    <>
      <Box
        title={t('ms_external_instagram_posts', 'External Instagram posts')}
        icon={Import}
      >
        <p>
          {t(
            'ms_simulate_an_import_from_a_test_feed_saved_posts_keep_their',
            'Simulate an import from a test feed. Saved posts keep their original dates and appear in the calendar. Repeating an import skips known items.',
          )}
        </p>
        {!c ? (
          <Empty>
            {t(
              'ms_connect_an_instagram_test_account_first',
              'Connect an Instagram test account first.',
            )}
            <Jump href="/marca/canais">
              {t('ms_choose_channels', 'Choose channels')}
            </Jump>
          </Empty>
        ) : (
          <>
            <Pick
              label={t('ms_instagram_account', 'Instagram account')}
              options={channels.map((c) => ({ id: c.id, name: labelOf(c) }))}
              value={c.id}
              onChange={(v) => {
                setId(v);
                show(undefined);
              }}
            />
            <div className={s.grid}>
              <div>
                <small>{t('ms_last_sync', 'Last sync')}</small>
                <h4>{when(c.postsSyncLastSuccessAt)}</h4>
              </div>
              <div>
                <small>{t('ms_full_history', 'Full history')}</small>
                <h4>
                  {c.postsSyncCompletedAt
                    ? when(c.postsSyncCompletedAt)
                    : t('ms_pending', 'Pending')}
                </h4>
              </div>
            </div>
            {c.disabled || c.refreshNeeded ? (
              <Jump href="/marca/canais">
                {t('ms_review_connection', 'Review connection')}
              </Jump>
            ) : (
              manager && (
                <div className={s.actions}>
                  <Button
                    icon={RefreshCw}
                    tone="primary"
                    onClick={() => pull(false)}
                  >
                    {t('ms_import_recent_posts', 'Import recent posts')}
                  </Button>
                  <Button icon={History} onClick={() => pull(true)}>
                    {t('ms_import_full_history', 'Import full history')}
                  </Button>
                </div>
              )
            )}
            {summary && (
              <div className={s.highlight} role="status">
                <strong>
                  {summary.history
                    ? t('ms_full_history', 'Full history')
                    : t('ms_recent_posts', 'Recent posts')}
                </strong>
                <p>
                  {summary.created}{' '}
                  {summary.created === 1
                    ? t('ms_new_item', 'new item')
                    : t('ms_new_items', 'new items')}{' '}
                  · {summary.skipped}{' '}
                  {summary.skipped === 1
                    ? t('ms_item_known', 'already known')
                    : t('ms_already_known', 'already known')}
                </p>
              </div>
            )}
          </>
        )}
      </Box>
      <div className={s.actions}>
        <Jump icon={CalendarDays} href="/launches?display=month">
          {t('ms_open_calendar', 'Open calendar')}
        </Jump>
        <Jump href="/marca/publicacoes">
          {t('ms_view_imported_posts', 'View imported posts')}
        </Jump>
        <Jump icon={ChartNoAxesCombined} href="/marca/relatorios">
          {t('ms_reports', 'Reports')}
        </Jump>
      </div>
    </>
  );
}

export function Publications() {
  const t = useT(),
    { home } = usePanel();
  const data = useData<Published[]>('published');
  const [id, channel] = useState(''),
    [query, search] = useState('');
  const [limit, show] = useState(20);
  const [type, chooseType] = useState('all');
  if (data.error || !data.data)
    return <Loading error={data.error} retry={() => void data.mutate()} />;
  const normalize = (str: string) =>
    str.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const matching = data.data.filter(
    (v) =>
      (!id || v.channelId === id) &&
      normalize(v.caption).includes(normalize(query)),
  );

  const local = data.data.some((p) => p.media !== undefined);
  const mediaType = (p: Published) => {
    const files = p.media;
    if (!files?.some((f) => f.path)) return 'none';
    if (files.length > 1) return 'album';
    return files[0].video ? 'video' : 'image';
  };
  const buckets = [
    { id: 'all', name: t('ms_history_all', 'All publications') },
    { id: 'available', name: t('ms_history_attached', 'With media') },
    { id: 'album', name: t('ms_history_carousels', 'Carousels') },
    { id: 'video', name: t('ms_videos', 'Videos') },
    { id: 'image', name: t('ms_history_images', 'Single images') },
    { id: 'none', name: t('ms_history_none', 'Without media') },
  ];
  const matches = (p: Published, key: string) =>
    key === 'all' ||
    (key === 'available' ? mediaType(p) !== 'none' : mediaType(p) === key);
  const list = local ? matching.filter((p) => matches(p, type)) : matching;
  return (
    <>
      <Box
        title={t('ms_publication_history', 'Publication history')}
        aside={
          <Jump icon={Import} href="/marca/instagram">
            {t('ms_import', 'Import')}
          </Jump>
        }
      >
        <p>
          {local
            ? t(
                'ms_history_help',
                'Media opens from the local library. Nothing here is published or deleted on social networks.',
              )
            : t(
                'ms_imported_examples_are_simulated_local_removal_hides_the_it',
                'Imported examples are simulated. Local removal hides the item here. Network removal keeps a record here and simulates removing the original.',
              )}
        </p>
        <div className={s.columns}>
          <Pick
            label={t('ms_channel', 'Channel')}
            options={[
              { id: '', name: t('ms_all_channels', 'All channels') },
              ...home.channels.map((v) => ({ id: v.id, name: labelOf(v) })),
            ]}
            value={id}
            onChange={(v) => {
              channel(v);
              show(20);
            }}
          />
          <label>
            {t('ms_search_captions', 'Search captions')}
            <input
              type="search"
              maxLength={180}
              value={query}
              onChange={(e) => {
                search(e.target.value);
                show(20);
              }}
            />
          </label>
        </div>
        {local && (
          <Pick
            label={t('ms_history_avail', 'Media filter')}
            value={type}
            options={buckets.map((b) => ({
              id: b.id,
              name:
                b.name +
                ' · ' +
                matching
                  .filter((p) => matches(p, b.id))
                  .length.toLocaleString('pt-BR'),
            }))}
            onChange={(kind) => {
              chooseType(kind);
              show(20);
            }}
          />
        )}
        {!list.length && (
          <Empty>
            {t('ms_no_publications_to_display', 'No publications to display.')}
          </Empty>
        )}
        {list.slice(0, limit).map((p) => (
          <Post key={p.id} item={p} />
        ))}
        {list.length > limit && (
          <Button icon={ListPlus} onClick={() => show(limit + 20)}>
            {t('ms_history_more', 'Show more publications')} · {limit} /{' '}
            {list.length}
          </Button>
        )}
      </Box>
    </>
  );
}

function HistoryMedia({ files }: { files: NonNullable<Published['media']> }) {
  const t = useT();
  const [open, toggle] = useState(false);
  const [page, select] = useState(0);
  const [bad, fail] = useState<number>();
  const item = files[page];
  const label = t('ms_history_see', 'View media');
  if (!files.length)
    return <small>{t('ms_history_absent', 'No local media')}</small>;
  return (
    <>
      <div className={s.actions}>
        <Button
          icon={open ? X : Images}
          aria-expanded={open}
          onClick={() => {
            fail(undefined);
            toggle(!open);
          }}
        >
          {open ? t('ms_history_close', 'Close media') : label} · {files.length}
        </Button>
      </div>
      {open && (
        <div className={s.preview}>
          <div>
            {!item?.path || bad === page ? (
              <p role="alert">
                {t('ms_history_missing', 'This file is unavailable.')}
              </p>
            ) : item.video ? (
              <video
                key={item.path}
                src={item.path}
                controls
                playsInline
                preload="metadata"
                aria-label={item.alt || label}
                onError={() => fail(page)}
              />
            ) : (
              <img
                key={item.path}
                src={item.path}
                alt={item.alt || label + ' ' + (page + 1)}
                onError={() => fail(page)}
              />
            )}
          </div>
          {files.length > 1 && (
            <div className={s.row}>
              <Button
                icon={ChevronLeft}
                aria-label={t('ms_history_previous', 'Previous media')}
                disabled={!page}
                onClick={() => select(page - 1)}
              />
              <span aria-live="polite">
                {page + 1} / {files.length}
              </span>
              <Button
                icon={ChevronRight}
                aria-label={t('ms_history_next', 'Next media')}
                disabled={page + 1 >= files.length}
                onClick={() => select(page + 1)}
              />
            </div>
          )}
        </div>
      )}
    </>
  );
}

function Post({ item: p }: { item: Published }) {
  const t = useT(),
    { manager, run } = usePanel();
  const [mode, confirm] = useState<'local' | 'social'>();
  return (
    <article className={s.line}>
      <div className={s.between}>
        <strong>
          {p.channel} · {formatName(p.format)}
        </strong>
        <small>{when(p.date)} · Brasília</small>
      </div>
      <div className={s.copy}>{plain(p.caption)}</div>
      {p.media && <HistoryMedia files={p.media} />}
      <div className={s.row}>
        {p.removed ? (
          <span className={s.warning}>
            {t('ms_removed_from_test_network', 'Removed from test network')}
          </span>
        ) : (
          <>
            <Jump
              icon={MessagesSquare}
              href={'/marca/comentarios?publicacao=' + p.id}
            >
              {t('ms_comments', 'Comments')}
            </Jump>
            <small>
              {p.canRemove
                ? t(
                    'ms_network_removal_supported_in_simulation',
                    'Network removal supported in simulation',
                  )
                : t(
                    'ms_network_removal_unavailable',
                    'Network removal unavailable',
                  )}
            </small>
          </>
        )}
      </div>
      {manager && p.imported && (
        <div className={s.actions}>
          <Button icon={Trash2} onClick={() => confirm('local')}>
            {t('ms_remove_locally', 'Remove locally')}
          </Button>
          {p.canRemove && (
            <Button
              icon={CircleOff}
              tone="danger"
              onClick={() => confirm('social')}
            >
              {t('ms_simulate_network_removal', 'Simulate network removal')}
            </Button>
          )}
        </div>
      )}
      {mode && (
        <form
          className={s.highlight}
          key={mode}
          onSubmit={async (e) => {
            e.preventDefault();
            const confirmation = new FormData(e.currentTarget).get(
              'confirmation',
            );
            if (
              await run(
                'social',
                {
                  action: 'delete',
                  postId: p.id,
                  destination: mode,
                  confirmation,
                },
                mode === 'local'
                  ? t('ms_removed_locally', 'Removed locally')
                  : t('ms_removal_simulated', 'Removal simulated'),
              )
            )
              confirm(undefined);
          }}
        >
          <strong>
            {mode === 'local'
              ? t(
                  'ms_remove_this_example_from_your_calendar',
                  'Remove this example from your calendar?',
                )
              : t(
                  'ms_simulate_removal_while_keeping_local_history',
                  'Simulate removal while keeping local history?',
                )}
          </strong>
          <label>
            {t('ms_type_remover_to_confirm', 'Type REMOVER to confirm')}
            <input
              required
              name="confirmation"
              autoComplete="off"
              pattern="REMOVER"
            />
          </label>
          <div className={s.actions}>
            <Button type="submit" icon={Trash2} tone="danger">
              {t('ms_confirm_removal', 'Confirm removal')}
            </Button>
            <Button icon={X} onClick={() => confirm(undefined)}>
              {t('ms_cancel', 'Cancel')}
            </Button>
          </div>
        </form>
      )}
    </article>
  );
}

type Message = {
  id: string;
  content: string;
  postId: string;
  authorName: string;
  publishedAt: string;
  reply: string;
  suggestedReply: string;
  status: string;
  integration: { name: string };
};
type Chat = {
  items: Message[];
  total: number;
  template: string;
  enabled: boolean;
};
export function Comments() {
  const t = useT(),
    { home, run, edit, manager, notice } = usePanel(),
    url = useSearchParams();
  const [channel, filter] = useState(''),
    [post, select] = useState(url.get('publicacao') || ''),
    [status, state] = useState(''),
    [page, turn] = useState(1);
  const data = useData<Published[]>('published');
  const posts = (data.data || []).filter(
    (p) => !p.removed && (!channel || p.channelId === channel),
  );
  const item = posts.find((v) => v.id === post);
  const inbox = useData<Chat>(
    'comments?' +
      params({
        page: String(page),
        integrationId: channel,
        postId: item?.id || '',
        status,
      }),
  );
  const labels: Record<string, string> = {
    RECEIVED: t('ms_received', 'Received'),
    PENDING_APPROVAL: t('ms_awaiting_approval', 'Awaiting approval'),
    REPLIED: t('ms_replied', 'Replied'),
    IGNORED: t('ms_ignored', 'Ignored'),
  };
  if (data.error || !data.data)
    return <Loading error={data.error} retry={() => void data.mutate()} />;
  const chat = inbox.data;
  return (
    <>
      <Box title={t('ms_social_inbox', 'Social inbox')} icon={MessagesSquare}>
        <p>
          {t(
            'ms_sync_a_test_post_to_load_its_comments_replies_are_stored_h',
            'Sync a test post to load its comments. Replies are stored here only.',
          )}
        </p>
        <div className={s.columns}>
          <Pick
            label={t('ms_channel', 'Channel')}
            options={[
              { id: '', name: t('ms_all_channels', 'All channels') },
              ...home.channels.map((c) => ({ id: c.id, name: labelOf(c) })),
            ]}
            value={channel}
            onChange={(v) => {
              filter(v);
              select('');
              turn(1);
            }}
          />
          <Pick
            label={t('ms_status', 'Status')}
            value={status}
            onChange={(v) => {
              state(v);
              turn(1);
            }}
            options={[
              { id: '', name: t('ms_all_statuses', 'All statuses') },
              ...Object.entries(labels).map(([id, name]) => ({ id, name })),
            ]}
          />
        </div>
        <Pick
          label={t('ms_publication', 'Publication')}
          options={[
            { id: '', name: t('ms_all_posts', 'All posts') },
            ...posts.map((v) => ({
              id: v.id,
              name: when(v.date) + ' · ' + plain(v.caption).slice(0, 95),
            })),
          ]}
          value={item?.id || ''}
          onChange={(v) => {
            select(v);
            turn(1);
          }}
        />
        {!posts.length ? (
          <Jump href="/marca/instagram" icon={Import}>
            {t('ms_import_posts', 'Import posts')}
          </Jump>
        ) : (
          edit && (
            <div className={s.actions}>
              <Button
                icon={RefreshCw}
                tone="primary"
                disabled={!item?.canRemove}
                onClick={async () => {
                  if (!item) return;
                  const result = await run<{
                    created: number;
                    automatic: number;
                  }>('social', { action: 'sync', postId: item.id });
                  if (result) {
                    turn(1);
                    notice(
                      result.created +
                        ' ' +
                        (result.created === 1
                          ? t('ms_new_comment', 'new comment')
                          : t('ms_new_comments', 'new comments')) +
                        ' · ' +
                        result.automatic +
                        ' ' +
                        (result.automatic === 1
                          ? t('ms_automatic_reply', 'automatic reply')
                          : t('ms_automatic_replies', 'automatic replies')),
                    );
                  }
                }}
              >
                {t('ms_sync_comments', 'Sync comments')}
              </Button>
              {!item && (
                <small>
                  {t(
                    'ms_select_an_imported_post_to_sync',
                    'Select an imported post to sync.',
                  )}
                </small>
              )}
            </div>
          )
        )}
      </Box>
      {manager && chat && (
        <Box>
          <details>
            <summary>
              <span>
                {t('ms_automatic_replies_1100', 'Automatic replies')} ·{' '}
                {chat.enabled ? t('ms_on', 'On') : t('ms_off', 'Off')}
              </span>
              <ChevronRight />
            </summary>
            <form
              className={s.form}
              key={String(chat.enabled) + chat.template}
              onSubmit={async (e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                await run(
                  'social',
                  {
                    action: 'auto',
                    enabled: fields.has('auto'),
                    template: String(fields.get('template') || ''),
                  },
                  t('ms_reply_policy_saved', 'Reply policy saved'),
                );
              }}
            >
              <label>
                <input
                  name="auto"
                  type="checkbox"
                  defaultChecked={chat.enabled}
                />
                {t(
                  'ms_reply_to_new_comments_during_sync',
                  'Reply to new comments during sync',
                )}
              </label>
              <label>
                {t('ms_message_template', 'Message template')}
                <textarea
                  maxLength={1200}
                  name="template"
                  defaultValue={chat.template || ''}
                  placeholder={t(
                    'ms_hello_nome_how_can_we_help',
                    'Hello, {nome}! How can we help?',
                  )}
                />
              </label>
              <small>
                {t(
                  'ms_use_nome_for_the_first_name_only_newly_imported_comments_r',
                  'Use {nome} for the first name. Only newly imported comments receive this reply.',
                )}
              </small>
              <div>
                <Button icon={Save} type="submit">
                  {t('ms_save_configuration', 'Save configuration')}
                </Button>
              </div>
            </form>
          </details>
        </Box>
      )}
      {inbox.error || !chat ? (
        <Loading error={inbox.error} retry={() => void inbox.mutate()} />
      ) : (
        <Box
          title={t('ms_conversations', 'Conversations')}
          aside={<span className={s.tag}>{chat.total}</span>}
        >
          {!chat.items.length && (
            <Empty>
              {t(
                'ms_no_comments_for_these_filters',
                'No comments for these filters.',
              )}
            </Empty>
          )}
          {chat.items.map((m) => (
            <article className={s.line} key={m.id}>
              <div className={s.between}>
                <strong>{m.authorName || m.integration.name}</strong>
                <span className={m.status === 'REPLIED' ? s.good : s.tag}>
                  {labels[m.status]}
                </span>
              </div>
              <small>
                {m.integration.name} · {when(m.publishedAt)}
              </small>
              <div>{m.content}</div>
              {!item && (
                <p>
                  {plain(
                    posts.find((c) => c.id === m.postId)?.caption || '',
                  ).slice(0, 175)}
                </p>
              )}
              {m.reply && (
                <div className={s.highlight}>
                  <strong>{t('ms_simulated_reply', 'Simulated reply')}</strong>
                  {m.reply}
                </div>
              )}
              {edit && ['RECEIVED', 'PENDING_APPROVAL'].includes(m.status) && (
                <form
                  className={s.form}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const message = String(
                      new FormData(form).get('message') || '',
                    );
                    const action =
                      (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                        'value',
                      ) || 'suggest';
                    if (
                      action === 'reply' &&
                      !window.confirm(
                        t(
                          'ms_save_this_simulated_reply',
                          'Save this simulated reply?',
                        ),
                      )
                    )
                      return;
                    await run(
                      'social',
                      { action, id: m.id, message },
                      action === 'suggest'
                        ? t('ms_draft_reply_saved', 'Draft reply saved')
                        : action === 'ignore'
                          ? t('ms_comment_ignored', 'Comment ignored')
                          : t('ms_reply_simulated', 'Reply simulated'),
                    );
                  }}
                >
                  <label>
                    {t('ms_reply', 'Reply')}
                    <textarea
                      name="message"
                      maxLength={2200}
                      required
                      defaultValue={m.suggestedReply || ''}
                    />
                  </label>
                  <div className={s.actions}>
                    <Button type="submit" value="suggest" icon={FilePenLine}>
                      {t('ms_save_draft', 'Save draft')}
                    </Button>
                    <Button
                      type="submit"
                      value="reply"
                      icon={m.suggestedReply ? ShieldCheck : MessageSquareReply}
                      tone="primary"
                    >
                      {t('ms_simulate_reply', 'Simulate reply')}
                    </Button>
                    <Button
                      type="submit"
                      value="ignore"
                      formNoValidate
                      icon={MessageCircleOff}
                    >
                      {t('ms_ignore', 'Ignore')}
                    </Button>
                  </div>
                </form>
              )}
            </article>
          ))}
          {(page > 1 || chat.total > 20) && (
            <div className={s.between}>
              <Button
                icon={ChevronLeft}
                disabled={page <= 1}
                onClick={() => turn(page - 1)}
              >
                {t('ms_previous', 'Previous')}
              </Button>
              <span>
                {page} / {Math.ceil(chat.total / 20)}
              </span>
              <Button
                icon={ChevronRight}
                disabled={page * 20 >= chat.total}
                onClick={() => turn(page + 1)}
              >
                {t('ms_next', 'Next')}
              </Button>
            </div>
          )}
        </Box>
      )}
    </>
  );
}
