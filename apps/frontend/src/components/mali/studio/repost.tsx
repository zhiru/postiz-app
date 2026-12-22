'use client';
import { useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CirclePlus,
  Save,
  X,
  Repeat2,
  Pause,
  Play,
  Pencil,
  History,
  RotateCcw,
  Trash2,
  ChevronDown,
  Files,
  Timer,
} from 'lucide-react';
import {
  usePanel,
  useData,
  Box,
  Button,
  Jump,
  Empty,
  Loading,
  s,
  labelOf,
  when,
  formatName,
  type Channel,
} from './common';
import { Pick } from './pick';

type Target = { integrationId: string; format: string };
type Source = Channel & { types: string[]; formats: string[] };
type Rule = {
  id: string;
  name: string;
  sourceIntegrationId: string;
  sourceType: string;
  destinations: Target[];
  intervalMinutes: number;
  filterIncludeVideos: boolean;
  filterIncludeImages: boolean;
  filterMaxDurationSeconds?: number;
  filterHashtag?: string;
  captionTemplate?: string;
  enabled: boolean;
  lastSourceItemId?: string;
  lastRunAt: string;
  _count: { logs: number };
};
type Log = {
  id: string;
  sourceItemId: string;
  mediaType: string;
  status: string;
  skippedReason: string;
  errorMessage: string;
  count: number;
  discoveredAt: string;
};
const label = (v: string) =>
  v
    .split('_')
    .map((w) => w[0] + w.slice(1).toLowerCase())
    .join(' ');
export function Repost() {
  const t = useT(),
    { manager } = usePanel();
  const list = useData<{ rules: Rule[]; channels: Source[] }>('repost');
  const [edit, open] = useState<Rule | null>();
  if (!list.data || list.error)
    return <Loading error={list.error} retry={() => void list.mutate()} />;
  const { rules, channels } = list.data;
  const active = channels.filter((c) => !c.disabled && !c.refreshNeeded);
  const possible = active.some(
    (c) =>
      c.types.length && active.some((v) => v.id !== c.id && v.formats.length),
  );
  return (
    <>
      <Box icon={Repeat2} title={t('ms_cross_post_rules', 'Cross-post rules')}>
        <p>
          {t(
            'ms_turn_imported_posts_into_local_drafts_for_other_channels_a',
            'Turn imported posts into local drafts for other channels. Automatic rules check the feed at the selected interval.',
          )}
        </p>
        <div className={s.actions}>
          {manager && possible && edit === undefined && (
            <Button icon={CirclePlus} tone="primary" onClick={() => open(null)}>
              {t('ms_create_rule', 'Create rule')}
            </Button>
          )}
          {manager && (
            <Jump href="/marca/canais">
              {t('ms_choose_channels', 'Choose channels')}
            </Jump>
          )}
          <Jump href="/marca/instagram">
            {t('ms_import_posts', 'Import posts')}
          </Jump>
        </div>
        {!possible && (
          <Empty>
            {t(
              'ms_connect_an_active_source_and_a_second_compatible_channel_t',
              'Connect an active source and a second compatible channel to try Repost.',
            )}
          </Empty>
        )}
      </Box>
      {manager && edit !== undefined && (
        <Editor
          key={edit?.id || 'new'}
          rule={edit}
          channels={active}
          close={() => open(undefined)}
        />
      )}
      {edit === undefined && rules.length === 0 && (
        <Empty>{t('ms_no_repost_rules_yet', 'No Repost rules yet.')}</Empty>
      )}
      {edit === undefined &&
        rules.map((r) => (
          <RuleRow
            key={r.id}
            rule={r}
            channels={channels}
            edit={() => {
              open(r);
              document.querySelector('main[data-brand]')?.scrollTo(0, 0);
            }}
          />
        ))}
    </>
  );
}
function Editor({
  rule,
  channels,
  close,
}: {
  rule: Rule | null;
  channels: Source[];
  close: () => void;
}) {
  const t = useT(),
    { run, notice } = usePanel();
  const sources = channels.filter((c) => c.types.length);
  const [source, select] = useState(
    rule?.sourceIntegrationId || sources[0]?.id,
  );
  const current = sources.find((c) => c.id === source);
  const [type, choose] = useState(rule?.sourceType || current?.types[0]);
  const [targets, change] = useState<Target[]>(
    rule?.destinations.map((d) => ({
      integrationId: d.integrationId,
      format: d.format,
    })) || [],
  );
  const destinations = channels.filter(
    (c) => c.id !== source && c.formats.length,
  );
  const eligible = !!current && destinations.length > 0;
  return (
    <Box
      title={
        rule ? t('ms_edit_rule', 'Edit rule') : t('ms_new_rule', 'New rule')
      }
      aside={
        <Button icon={X} onClick={close}>
          {t('ms_cancel', 'Cancel')}
        </Button>
      }
    >
      {!eligible ? (
        <Empty>
          {t(
            'ms_reconnect_the_source_and_destination_channels_to_edit',
            'Reconnect the source and destination channels to edit.',
          )}
          <Jump href="/marca/canais">
            {t('ms_manage_connections', 'Manage connections')}
          </Jump>
        </Empty>
      ) : (
        <form
          className={s.form}
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            if (!targets.length)
              return notice(
                t(
                  'ms_select_at_least_one_destination',
                  'Select at least one destination.',
                ),
                true,
              );
            if (!fields.has('videos') && !fields.has('images'))
              return notice(
                t('ms_select_images_or_videos', 'Select images or videos.'),
                true,
              );
            const payload = {
              name: String(fields.get('name')).trim(),
              sourceIntegrationId: source,
              sourceType: type,
              destinations: targets,
              intervalMinutes: Number(fields.get('interval')),
              filterIncludeVideos: fields.has('videos'),
              filterIncludeImages: fields.has('images'),
              filterMaxDurationSeconds: Number(fields.get('duration')) || null,
              filterHashtag: String(fields.get('tag')).trim() || null,
              captionTemplate: String(fields.get('caption')).trim() || null,
              enabled: fields.has('auto'),
            };
            if (
              await run(
                rule ? 'repost/' + rule.id : 'repost',
                payload,
                t('ms_rule_saved', 'Rule saved'),
                rule ? 'PUT' : 'POST',
              )
            )
              close();
          }}
        >
          <label>
            {t('ms_rule_name', 'Rule name')}
            <input
              required
              name="name"
              defaultValue={rule?.name}
              maxLength={120}
            />
          </label>
          <div className={s.columns}>
            <Pick
              label={t('ms_source_channel', 'Source channel')}
              options={sources.map((c) => ({ id: c.id, name: labelOf(c) }))}
              value={source}
              disabled={!!rule}
              onChange={(v) => {
                select(v);
                choose(sources.find((c) => c.id === v)?.types[0]);
                change([]);
              }}
            />
            <Pick
              label={t('ms_content_source', 'Content source')}
              options={current.types.map((id) => ({ id, name: label(id) }))}
              disabled={!!rule}
              value={type}
              onChange={choose}
            />
          </div>
          <div className={s.line}>
            <h4>{t('ms_destinations', 'Destinations')}</h4>
            {destinations.map((c) => {
              const d = targets.find((v) => v.integrationId === c.id);
              const set = (format: string) =>
                change([
                  ...targets.filter((v) => v.integrationId !== c.id),
                  { integrationId: c.id, format },
                ]);
              return (
                <div key={c.id} className={s.columns}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!d}
                      onChange={(e) =>
                        e.target.checked
                          ? set(c.formats[0])
                          : change(
                              targets.filter((v) => v.integrationId !== c.id),
                            )
                      }
                    />
                    {labelOf(c)}
                  </label>
                  {d && (
                    <Pick
                      label={t('ms_format', 'Format') + ' · ' + labelOf(c)}
                      options={c.formats.map((id) => ({ id, name: label(id) }))}
                      value={d.format}
                      onChange={set}
                    />
                  )}
                </div>
              );
            })}
            {targets.some(
              (v) => !destinations.some((c) => c.id === v.integrationId),
            ) && (
              <p role="alert">
                {t(
                  'ms_a_selected_destination_is_paused_reconnect_it_before_savin',
                  'A selected destination is paused. Reconnect it before saving.',
                )}
              </p>
            )}
          </div>
          <div className={s.row}>
            <label>
              <input
                type="checkbox"
                name="images"
                defaultChecked={rule?.filterIncludeImages ?? true}
              />
              {t('ms_images', 'Images')}
            </label>
            <label>
              <input
                type="checkbox"
                name="videos"
                defaultChecked={rule?.filterIncludeVideos ?? true}
              />
              {t('ms_videos', 'Videos')}
            </label>
          </div>
          <div className={s.grid}>
            <label>
              {t('ms_hashtag_filter', 'Hashtag filter')}
              <input
                name="tag"
                maxLength={100}
                defaultValue={rule?.filterHashtag || ''}
                placeholder="#Mali"
              />
            </label>
            <label>
              {t('ms_maximum_seconds', 'Maximum seconds')}
              <input
                type="number"
                min={1}
                max={900}
                name="duration"
                defaultValue={rule?.filterMaxDurationSeconds || ''}
              />
            </label>
          </div>
          <label>
            {t('ms_caption_template', 'Caption template')}
            <textarea
              name="caption"
              maxLength={2200}
              defaultValue={rule?.captionTemplate || ''}
              placeholder="{caption}"
            />
          </label>
          <small>
            {t(
              'ms_insert_caption_to_keep_the_original_caption_leave_blank_to',
              'Insert {caption} to keep the original caption. Leave blank to copy it without changes.',
            )}
          </small>
          <div className={s.grid}>
            <label>
              {t('ms_interval_in_minutes', 'Interval in minutes')}
              <input
                required
                name="interval"
                type="number"
                min={5}
                max={360}
                defaultValue={rule?.intervalMinutes || 30}
              />
            </label>
            <label>
              <input
                type="checkbox"
                name="auto"
                defaultChecked={rule?.enabled ?? false}
              />
              {t(
                'ms_create_drafts_automatically',
                'Create drafts automatically',
              )}
            </label>
          </div>
          <div>
            <Button tone="primary" type="submit" icon={Save}>
              {t('ms_save_rule', 'Save rule')}
            </Button>
          </div>
        </form>
      )}
    </Box>
  );
}

function RuleRow({
  rule: r,
  channels,
  edit,
}: {
  rule: Rule;
  channels: Source[];
  edit: () => void;
}) {
  const t = useT(),
    { manager, run, notice } = usePanel();
  const [open, logs] = useState(false);
  const events = useData<Log[]>(open ? 'repost/' + r.id + '/logs' : null);
  const name = (id: string) => {
    const c = channels.find((x) => x.id === id);
    return c ? labelOf(c) : '—';
  };
  const draftsCreated = (count: number) =>
    count +
    ' ' +
    (count === 1
      ? t('ms_draft_created', 'draft created')
      : t('ms_drafts_created', 'drafts created'));
  async function execute() {
    const result = await run<{
      unavailable?: boolean;
      copied: number;
      skipped: number;
    }>('rules', { action: 'run', id: r.id });
    if (!result) return;
    if (result.unavailable)
      notice(
        t(
          'ms_a_channel_is_unavailable_the_rule_was_paused',
          'A channel is unavailable. The rule was paused.',
        ),
        true,
      );
    else
      notice(
        draftsCreated(result.copied) +
          ' · ' +
          result.skipped +
          ' ' +
          (result.skipped === 1
            ? t('ms_item_skipped', 'skipped')
            : t('ms_skipped', 'skipped')),
      );
    logs(true);
  }
  return (
    <Box
      title={r.name}
      aside={
        <span className={r.enabled ? s.good : s.tag}>
          {r.enabled
            ? t('ms_automatic', 'Automatic')
            : t('ms_paused_35830', 'Paused')}
        </span>
      }
    >
      <div>
        <p>
          {name(r.sourceIntegrationId)} · {label(r.sourceType)}
        </p>
        <p>
          {r.destinations
            .map((d) => name(d.integrationId) + ' · ' + label(d.format))
            .join(', ')}
        </p>
      </div>
      <div className={s.row}>
        <Timer />
        <small>
          {r.intervalMinutes} min · {t('ms_last_run', 'Last run')}{' '}
          {when(r.lastRunAt)}
        </small>
      </div>
      <p>
        {t('ms_last_processed_item', 'Last processed item')} ·{' '}
        {r.lastSourceItemId || '—'}
      </p>
      {manager && (
        <div className={s.actions}>
          <Button tone="primary" icon={Play} onClick={execute}>
            {t('ms_run_once', 'Run once')}
          </Button>
          <Button
            icon={r.enabled ? Pause : Repeat2}
            onClick={() =>
              run(
                'rules',
                { id: r.id, action: 'toggle' },
                r.enabled
                  ? t('ms_rule_paused', 'Rule paused')
                  : t(
                      'ms_automatic_drafts_enabled',
                      'Automatic drafts enabled',
                    ),
              )
            }
          >
            {r.enabled ? t('ms_pause', 'Pause') : t('ms_enable', 'Enable')}
          </Button>
          <Button icon={Pencil} onClick={edit}>
            {t('ms_edit', 'Edit')}
          </Button>
        </div>
      )}
      <div className={s.actions}>
        <Button icon={History} aria-expanded={open} onClick={() => logs(!open)}>
          {t('ms_history', 'History')} ({r._count.logs})
        </Button>
        <Jump icon={Files} href="/launches?display=list">
          {t('ms_view_drafts', 'View drafts')}
        </Jump>
      </div>
      {open &&
        (events.error || !events.data ? (
          <Loading error={events.error} retry={() => void events.mutate()} />
        ) : (
          <>
            {!events.data.length && (
              <p>{t('ms_no_runs_yet', 'No runs yet.')}</p>
            )}
            {events.data.map((v) => (
              <article className={s.line} key={v.id}>
                <div className={s.between}>
                  <strong>
                    {v.status === 'DOWNLOADED'
                      ? draftsCreated(v.count)
                      : v.status === 'SKIPPED'
                        ? t('ms_skipped_9948', 'Skipped')
                        : t('ms_failed', 'Failed')}
                  </strong>
                  <small>{when(v.discoveredAt)}</small>
                </div>
                <p>
                  {[
                    formatName(v.mediaType),
                    !v.sourceItemId.startsWith('offline-') && v.sourceItemId,
                    v.skippedReason,
                    v.errorMessage,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </article>
            ))}
          </>
        ))}
      {manager && (
        <details className={s.line}>
          <summary>
            {t('ms_more_options', 'More options')}
            <ChevronDown />
          </summary>
          <div className={s.actions}>
            <Button
              icon={RotateCcw}
              onClick={async () => {
                if (
                  window.confirm(
                    t(
                      'ms_recheck_skipped_items_without_duplicating_existing_drafts',
                      'Recheck skipped items without duplicating existing drafts?',
                    ),
                  )
                )
                  await run(
                    'rules',
                    { id: r.id, action: 'reset' },
                    t('ms_position_reset', 'Position reset'),
                  );
              }}
            >
              {t('ms_reset_position', 'Reset position')}
            </Button>
            <Button
              tone="danger"
              icon={Trash2}
              onClick={async () => {
                if (
                  window.confirm(
                    t(
                      'ms_remove_this_rule_and_keep_existing_drafts',
                      'Remove this rule and keep existing drafts?',
                    ),
                  )
                )
                  await run(
                    'rules',
                    { id: r.id, action: 'remove' },
                    t('ms_rule_removed', 'Rule removed'),
                  );
              }}
            >
              {t('ms_remove_rule', 'Remove rule')}
            </Button>
          </div>
        </details>
      )}
    </Box>
  );
}
