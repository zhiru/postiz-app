'use client';
import { useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  ChartNoAxesCombined,
  FileDown,
  ListFilter,
  History,
  ChevronDown,
  Activity,
  CircleCheck,
  ChevronLeft,
  ChevronRight,
  Import,
  RefreshCw,
} from 'lucide-react';
import { Pick } from './pick';
import {
  usePanel,
  useData,
  Box,
  Loading,
  Button,
  Empty,
  Jump,
  params,
  s,
  num,
  when,
  plain,
  formatName,
  labelOf,
  day,
  check,
  errors,
} from './common';

type Insights = {
  rows: {
    id: string;
    channel: string;
    network: string;
    date: string;
    caption: string;
    format: string;
    source: string;
    removed: boolean;
    measured: boolean;
    reach: number;
    views: number;
    engagement: number;
    rate: number;
    comments: number;
    likes: number;
    saves: number;
    shares: number;
  }[];
  totals: {
    posts: number;
    views: number;
    reach: number;
    engagement: number;
    measured: number;
    stories: number;
  };
  daily: Record<string, { views: number; count: number; engagement: number }>;
};
function Stats({ items }: { items: [string, string | number][] }) {
  return (
    <div className={s.stats}>
      {items.map(([k, v]) => (
        <div className={s.stat} key={k}>
          <small>{k}</small>
          <strong>{typeof v === 'number' ? num(v) : v}</strong>
        </div>
      ))}
    </div>
  );
}
export function Report() {
  const t = useT(),
    fetch = useFetch(),
    { home, manager, run, notice } = usePanel();
  const [filter, apply] = useState(() => ({
    from: day(new Date(Date.now() - 29 * 86400000)),
    to: day(new Date()),
    channel: '',
    format: '',
    q: '',
  }));
  const [form, change] = useState(filter),
    [saving, setSaving] = useState(false);
  const [history, channel] = useState(''),
    [page, setPage] = useState(1);
  const query = params(filter);
  const report = useData<Insights>('report?' + query);
  const channelList = home.channels.map((c) => ({
      id: c.id,
      name: labelOf(c),
    })),
    active = history || channelList[0]?.id;
  const daily = Object.entries(report.data?.daily || {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const top = Math.max(1, ...daily.map(([, d]) => d.views));
  const totals = report.data?.totals;
  const dirty = params(form) !== query;
  async function download() {
    setSaving(true);
    try {
      const file = await check(
        await fetch('/studio/export?' + query, {
          headers: { Accept: 'text/csv' },
        }),
      );
      if (!file.headers.get('content-type')?.startsWith('text/csv'))
        throw Error(
          t('ms_invalid_export_try_again', 'Invalid export. Try again.'),
        );
      const url = URL.createObjectURL(await file.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'relatorio-' + filter.from + '-' + filter.to + '.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      notice(t('ms_filtered_csv_generated', 'Filtered CSV generated'));
    } catch (error) {
      notice(errors(error), true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Box
        title={t('ms_filter_by_period', 'Filter by period')}
        icon={ListFilter}
      >
        <form
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            apply(form);
            setPage(1);
            if (form.channel) channel(form.channel);
          }}
        >
          <div className={s.grid}>
            <label>
              {t('ms_from', 'From')}
              <input
                required
                type="date"
                max={form.to}
                value={form.from}
                onChange={(e) => change({ ...form, from: e.target.value })}
              />
            </label>
            <label>
              {t('ms_through', 'Through')}
              <input
                required
                type="date"
                min={form.from}
                value={form.to}
                onChange={(e) => change({ ...form, to: e.target.value })}
              />
            </label>
          </div>
          <div className={s.grid}>
            <Pick
              label={t('ms_channel', 'Channel')}
              options={[
                { id: '', name: t('ms_all_channels', 'All channels') },
                ...channelList,
              ]}
              value={form.channel}
              onChange={(v) => change({ ...form, channel: v })}
            />
            <Pick
              label={t('ms_format', 'Format')}
              options={[
                { id: '', name: t('ms_all_formats', 'All formats') },
                ...['post', 'reel', 'carousel', 'story'].map((id) => ({
                  id,
                  name: formatName(id),
                })),
              ]}
              value={form.format}
              onChange={(v) => change({ ...form, format: v })}
            />
            <label>
              {t('ms_caption_contains', 'Caption contains')}
              <input
                type="search"
                maxLength={180}
                value={form.q}
                onChange={(e) => change({ ...form, q: e.target.value })}
              />
            </label>
          </div>
          <div className={s.between}>
            <div className={s.actions}>
              <Button type="submit" icon={ListFilter} tone="primary">
                {t('ms_apply_filters', 'Apply filters')}
              </Button>
              <Button
                icon={FileDown}
                disabled={dirty || saving || !report.data || !!report.error}
                onClick={download}
              >
                {t('ms_export_all_filtered_rows', 'Export all filtered rows')}
              </Button>
            </div>
            <small>
              {dirty
                ? t(
                    'ms_apply_changes_to_update_the_figures',
                    'Apply changes to update the figures.',
                  )
                : t('ms_bras_lia_time', 'Brasília time')}
            </small>
          </div>
        </form>
        {manager && active && (
          <details className={s.line}>
            <summary>
              <span>
                {t('ms_fill_in_metric_history', 'Fill in metric history')}
              </span>
              <ChevronDown />
            </summary>
            <div className={s.form}>
              <p>
                {t(
                  'ms_use_simulated_metrics_for_imported_examples_from_the_selec',
                  'Use simulated metrics for imported examples from the selected channel.',
                )}
              </p>
              <Pick
                label={t('ms_history_channel', 'History channel')}
                options={channelList}
                value={active}
                onChange={channel}
              />
              <div>
                <Button
                  icon={History}
                  onClick={async () => {
                    const result = await run<{
                      count: number;
                      covered: number;
                    }>('social', { action: 'backfill', channel: active });
                    if (result)
                      notice(
                        result.covered
                          ? result.count +
                              ' ' +
                              (result.count === 1
                                ? t('ms_record_for', 'new record for')
                                : t('ms_new_records_for', 'new records for')) +
                              ' ' +
                              result.covered +
                              ' ' +
                              (result.covered === 1
                                ? t('ms_one_post', 'post')
                                : t('ms_posts', 'posts'))
                          : t(
                              'ms_import_test_posts_for_this_channel_first',
                              'Import test posts for this channel first.',
                            ),
                      );
                  }}
                >
                  {t('ms_fill_history', 'Fill history')}
                </Button>
              </div>
            </div>
          </details>
        )}
      </Box>
      {report.error || !report.data || !totals ? (
        <Loading error={report.error} retry={() => void report.mutate()} />
      ) : !totals.posts ? (
        <Empty>
          {t(
            'ms_no_publications_for_this_period_and_filters',
            'No publications for this period and filters.',
          )}
          <Jump icon={Import} href="/marca/instagram">
            {t('ms_import_examples', 'Import examples')}
          </Jump>
        </Empty>
      ) : (
        <>
          <Stats
            items={[
              [t('ms_posts_59541', 'Posts'), totals.posts],
              [t('ms_with_metrics', 'With metrics'), totals.measured],
              [t('ms_views', 'Views'), totals.views],
              [t('ms_total_reach', 'Total reach'), totals.reach],
              [t('ms_interactions', 'Interactions'), totals.engagement],
            ]}
          />
          {totals.measured > 0 ? (
            <Box
              title={t('ms_views_by_post_date', 'Views by post date')}
              icon={ChartNoAxesCombined}
            >
              <div className={s.chart} tabIndex={0}>
                {daily.map(([date, d]) => (
                  <div key={date}>
                    <small>{num(d.views)}</small>
                    <i style={{ height: Math.round((d.views / top) * 103) }} />
                    <small>
                      {date.slice(5).split('-').reverse().join('/')}
                    </small>
                  </div>
                ))}
              </div>
              <p>
                {t(
                  'ms_simulated_figures_reach_adds_up_each_post_including_repeat',
                  'Simulated figures. Reach adds up each post, including repeated viewers.',
                )}
              </p>
            </Box>
          ) : (
            <Empty>
              {t(
                'ms_open_metric_history_above_to_fill_the_dashboard_with_test_',
                'Open metric history above to fill the dashboard with test numbers.',
              )}
            </Empty>
          )}
          <Box title={t('ms_post_details', 'Post details')}>
            {report.data.rows.slice((page - 1) * 12, page * 12).map((p) => (
              <article key={p.id} className={s.line}>
                <div className={s.between}>
                  <strong>
                    {p.channel} · {formatName(p.format)}
                  </strong>
                  <small>{when(p.date)}</small>
                </div>
                <p>{plain(p.caption).slice(0, 220)}</p>
                {p.removed && (
                  <small>
                    {t(
                      'ms_removed_from_test_network',
                      'Removed from test network',
                    )}
                  </small>
                )}
                {!p.measured ? (
                  <small>{t('ms_no_metrics_yet', 'No metrics yet')}</small>
                ) : (
                  <details>
                    <summary>
                      <span>
                        {num(p.views)}{' '}
                        {p.views === 1
                          ? t('ms_view', 'view')
                          : t('ms_views_25713', 'views')}{' '}
                        · {num(p.engagement)}{' '}
                        {p.engagement === 1
                          ? t('ms_interaction', 'interaction')
                          : t('ms_interactions_14681', 'interactions')}
                      </span>
                      <ChevronDown />
                    </summary>
                    <div className={s.stack}>
                      <p>
                        {t('ms_reach', 'Reach')} {num(p.reach)} ·{' '}
                        {t('ms_engagement_rate', 'Engagement rate')}{' '}
                        {num(p.rate)}%
                      </p>
                      <p>
                        {t('ms_likes', 'Likes')} {num(p.likes)} ·{' '}
                        {t('ms_comments', 'Comments')} {num(p.comments)} ·{' '}
                        {t('ms_saves', 'Saves')} {num(p.saves)} ·{' '}
                        {t('ms_shares', 'Shares')} {num(p.shares)}
                      </p>
                      <small>{p.source}</small>
                    </div>
                  </details>
                )}
              </article>
            ))}
            {totals.posts > 12 && (
              <div className={s.between}>
                <Button
                  icon={ChevronLeft}
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  {t('ms_previous', 'Previous')}
                </Button>
                <span>
                  {page} / {Math.ceil(totals.posts / 12)}
                </span>
                <Button
                  icon={ChevronRight}
                  disabled={page * 12 >= totals.posts}
                  onClick={() => setPage(page + 1)}
                >
                  {t('ms_next', 'Next')}
                </Button>
              </div>
            )}
          </Box>
        </>
      )}
    </>
  );
}

type Snapshot = {
  health: {
    active: number;
    total: number;
    measuredAt: string;
    posts: { state: string; count: number }[];
  };
  problems: { id: string; name: string; reason: string; section: string }[];
  history: {
    id: string;
    type: string;
    message: string;
    severity: string;
    resolvedAt?: string;
    channelName?: string;
    createdAt: string;
  }[];
  cursor: string | null;
};
export function Health() {
  const t = useT(),
    { manager, run } = usePanel();
  const [pages, move] = useState<string[]>(['']);
  const status = useData<Snapshot>(
    'status' + (pages.length > 1 ? '?cursor=' + pages.at(-1) : ''),
  );
  if (status.error || !status.data)
    return <Loading error={status.error} retry={() => void status.mutate()} />;
  const { health, history, problems, cursor } = status.data;
  const label: Record<string, string> = {
    CHANNEL_DISCONNECT: t(
      'ms_connection_interrupted',
      'Connection interrupted',
    ),
    AUTOMATION_FAILED: t('ms_rule_failed', 'Rule failed'),
    POST_FAILED: t('ms_post_failed', 'Post failed'),
  };
  const states: Record<string, string> = {
    DRAFT: t('ms_drafts', 'Drafts'),
    QUEUE: t('ms_queued', 'Queued'),
    ERROR: t('ms_errors', 'Errors'),
    PUBLISHED: t('ms_published', 'Published'),
  };
  return (
    <>
      <Stats
        items={[
          [
            t('ms_active_channels', 'Active channels'),
            health.active + ' / ' + health.total,
          ],
          [t('ms_current_problems', 'Current problems'), problems.length],
          ...health.posts.map(
            (x) => [states[x.state] || x.state, x.count] as [string, number],
          ),
        ]}
      />
      <Box title={t('ms_current_status', 'Current status')} icon={Activity}>
        <p>
          {t(
            'ms_last_30_days_of_activity_in_this_profile_checked_at',
            'Last 30 days of activity in this profile. Checked at',
          )}{' '}
          {when(health.measuredAt)} · Brasília
        </p>
        {!problems.length ? (
          <div className={s.row}>
            <span className={s.good}>
              <CircleCheck />
              {t(
                'ms_no_current_channel_or_post_issues',
                'No current channel or post issues',
              )}
            </span>
          </div>
        ) : (
          problems.map((p) => (
            <div key={p.id} className={s.line}>
              <strong>{p.name}</strong>
              <div className={s.between}>
                <p>{p.reason}</p>
                <Jump
                  href={
                    p.section === 'agenda'
                      ? '/launches?display=list'
                      : p.section === 'automacoes'
                        ? '/automacoes'
                        : manager
                          ? '/marca/canais'
                          : '/channels'
                  }
                >
                  {t('ms_investigate', 'Investigate')}
                </Jump>
              </div>
            </div>
          ))
        )}
      </Box>
      <Box title={t('ms_incident_history', 'Incident history')} icon={History}>
        {!history.length && (
          <Empty>
            {t('ms_no_incidents_recorded', 'No incidents recorded.')}
          </Empty>
        )}
        {history.map((e) => (
          <div className={s.line} key={e.id}>
            <div className={s.between}>
              <strong>
                {label[e.type] || e.type} {e.channelName}
              </strong>
              <span className={e.resolvedAt ? s.good : s.warning}>
                {e.resolvedAt
                  ? t('ms_resolved', 'Resolved')
                  : t('ms_open', 'Open')}
              </span>
            </div>
            <p>{e.message}</p>
            <small>
              {when(e.createdAt)}
              {e.resolvedAt
                ? ' · ' +
                  t('ms_resolved', 'Resolved') +
                  ' ' +
                  when(e.resolvedAt)
                : ''}
            </small>
            {!e.resolvedAt && manager && (
              <div className={s.actions}>
                {e.type === 'CHANNEL_DISCONNECT' ? (
                  <Jump href="/marca/canais" icon={RefreshCw}>
                    {t('ms_manage_connections', 'Manage connections')}
                  </Jump>
                ) : (
                  <>
                    {e.type === 'AUTOMATION_FAILED' && (
                      <Jump href="/marca/repost">
                        {t('ms_review_rules', 'Review rules')}
                      </Jump>
                    )}
                    <Button
                      icon={CircleCheck}
                      onClick={() =>
                        run(
                          'social',
                          { action: 'ack', id: e.id },
                          t('ms_incident_closed', 'Incident closed'),
                        )
                      }
                    >
                      {t('ms_mark_resolved', 'Mark resolved')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
        {(cursor || pages.length > 1) && (
          <div className={s.between}>
            <Button
              icon={ChevronLeft}
              disabled={pages.length === 1}
              onClick={() => move(pages.slice(0, -1))}
            >
              {t('ms_newer', 'Newer')}
            </Button>
            <Button
              icon={ChevronRight}
              disabled={!cursor}
              onClick={() => cursor && move([...pages, cursor])}
            >
              {t('ms_older', 'Older')}
            </Button>
          </div>
        )}
      </Box>
    </>
  );
}
