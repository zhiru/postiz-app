'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  BookPlus,
  CheckCheck,
  ChevronDown,
  FilePlus2,
  Link,
  LogOut,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Box, Button, s, usePanel } from './common';
import { Pick } from './pick';
import { loadGoogle, openDrive } from './brand-drive';

type Part = { name: string; shortened: boolean };
type Source = Part & { content: string };
type Analysis = {
  values: Record<string, string>;
  evidence: (Part & { text: string })[];
};
type Drive = Awaited<ReturnType<typeof openDrive>>;

export function BrandIntake({
  fields,
  form,
  documents,
  client,
  readText,
}: {
  fields: [string, string, number][];
  form: RefObject<HTMLFormElement | null>;
  documents: { id: string; filename: string; status: string }[];
  client?: string | null;
  readText: (file: File) => Promise<string>;
}) {
  const t = useT();
  const { home, busy, run, notice } = usePanel();
  const [type, choose] = useState('page');
  const [link, paste] = useState('');
  const [drive, connect] = useState<Drive>();
  const [ready, setReady] = useState(false);
  const [fileId, select] = useState('');
  const [sources, setSources] = useState<Source[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [posts, setPosts] = useState(false);
  const [analysis, show] = useState<Analysis>();
  const [checked, setChecked] = useState<string[]>([]);
  const [working, work] = useState<'read' | 'ai'>();
  const before = useRef<Record<string, string>>({});
  const result = useRef<HTMLDivElement>(null);
  const available = documents.filter((d) => d.status === 'READY');
  const selected = ids.filter((id) => available.some((d) => d.id === id));
  const count = selected.length + Number(posts) + sources.length;
  const full = count >= 6;
  const profileId = home.profile.id;
  const toggle = (list: string[], key: string) =>
    list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
  const field = (key: string) =>
    form.current?.elements.namedItem(key) as HTMLTextAreaElement | null;
  const driveError = t(
    'mb_drive_err',
    'Check the Google account, permissions and link. You can also select a file on this device.',
  );

  useEffect(() => {
    if (type !== 'drive' || !client) return;
    let live = true;
    void loadGoogle()
      .then(() => {
        if (live) setReady(true);
      })
      .catch(() => {
        if (live) notice(driveError, true);
      });
    return () => {
      live = false;
    };
    // Loading on selecting Drive avoids contacting Google on normal page views.
  }, [type, client]);

  useEffect(() => {
    if (!drive) return;
    const timer = window.setTimeout(() => connect(undefined), 300000);
    return () => window.clearTimeout(timer);
  }, [drive]);

  useEffect(() => {
    if (analysis) result.current?.focus();
  }, [analysis]);

  async function read(
    get: () => Promise<Source | File | undefined>,
    fromDrive = false,
  ) {
    if (full || working || busy) return;
    work('read');
    try {
      const value = await get();
      if (!value) return;
      const content = (
        value instanceof File ? await readText(value) : value.content
      )
        .replace(/\0/g, '')
        .trim();
      if (!content) throw Error();
      const part = {
        name: value.name.slice(0, 160),
        content: content.slice(0, 16000),
        shortened:
          content.length > 16000 ||
          (!(value instanceof File) && value.shortened),
      };
      if (sources.some((item) => item.content === part.content))
        return notice(t('mb_already', 'Source already included.'), true);
      setSources([...sources, part]);
      if (type === 'page') paste('');
      show(undefined);
    } catch {
      notice(
        fromDrive
          ? driveError
          : t(
              'mb_no_read',
              'Could not open this file. Try a text PDF, TXT, Markdown or CSV up to 10 MB.',
            ),
        true,
      );
    } finally {
      work(undefined);
    }
  }

  async function analyze() {
    if (count > 6 || !count)
      return notice(t('mb_max', 'Select up to six sources.'), true);
    work('ai');
    show(undefined);
    before.current = Object.fromEntries(
      fields.map(([k]) => [k, field(k)?.value || '']),
    );
    try {
      const reply = await run<Analysis>('brand', {
        action: 'analyze-brand',
        profileId,
        documents: selected,
        posts,
        sources: sources.map(({ name, content }) => ({ name, content })),
      });
      if (reply) {
        setChecked(
          fields
            .map(([k]) => k)
            .filter((k) => !!reply.values[k] && !before.current[k].trim()),
        );
        show(reply);
      }
    } finally {
      work(undefined);
    }
  }

  function apply() {
    if (!analysis || !checked.length) return;
    if (checked.some((k) => field(k)?.value !== before.current[k]))
      return notice(
        t(
          'mb_changed',
          'The form changed. Analyze again to protect your edits.',
        ),
        true,
      );
    for (const k of checked) {
      const el = field(k);
      if (el && analysis.values[k]) el.value = analysis.values[k];
    }
    field(checked[0])?.focus();
    show(undefined);
    notice(
      t(
        'mb_filled',
        'Suggestions copied. Review the form and select Save brand voice to finish.',
      ),
    );
  }
  const missing = fields
    .filter(([k]) => !analysis?.values[k])
    .map(([, label]) => label);
  const mode = [
    { id: 'page', name: t('mb_site', 'Public link') },
    { id: 'drive', name: t('mb_drive', 'Google Drive') },
    { id: 'files', name: t('mb_files', 'Files on this device') },
  ];
  return (
    <Box
      title={t('mb_intake', 'Fill with AI')}
      icon={Sparkles}
      aside={<span className={s.tag}>{t('mb_local', 'Local AI')}</span>}
    >
      <p>
        {t(
          'mb_use_data',
          'Choose up to six sources from this brand. Review the suggestions before saving.',
        )}
      </p>
      <fieldset className={s.intake} disabled={!!working || busy}>
        <Pick
          value={type}
          label={t('mb_input', 'Source type')}
          options={mode}
          disabled={!!working || busy}
          onChange={(v) => {
            choose(v);
            connect(undefined);
            paste('');
          }}
        />
        {type === 'files' ? (
          <label>
            {t('mb_file_label', 'Text PDF, TXT, CSV or Markdown')}
            <input
              type="file"
              disabled={full}
              accept=".pdf,.md,.txt,.csv"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) void read(async () => file);
              }}
            />
          </label>
        ) : (
          <>
            <label>
              {type === 'drive'
                ? t('mb_google_link', 'Link to a Google Drive file or folder')
                : t('mb_page_label', 'Public HTTPS page')}
              <input
                value={link}
                onChange={(e) => {
                  paste(e.target.value);
                  connect(undefined);
                }}
                type="url"
                autoComplete="off"
                placeholder="https://"
                maxLength={2048}
              />
            </label>
            {type === 'page' ? (
              <div className={s.actions}>
                <Button
                  icon={Link}
                  disabled={full || !link.trim()}
                  onClick={() =>
                    void read(() =>
                      run<Source>('brand', {
                        action: 'preview-page',
                        profileId,
                        url: link.trim(),
                      }),
                    )
                  }
                >
                  {t('mb_review_link', 'Read page')}
                </Button>
              </div>
            ) : !client ? (
              <p>
                {t(
                  'mb_drive_off',
                  'Google Drive is not configured. Select a synced file instead.',
                )}
              </p>
            ) : !drive ? (
              <>
                <small>
                  {t(
                    'mb_connect_hint',
                    'Google requests read-only access. Only the selected files are read. Tokens stay in this tab.',
                  )}
                </small>
                <div className={s.actions}>
                  <Button
                    icon={FilePlus2}
                    disabled={!ready || full || !link.trim()}
                    onClick={async () => {
                      work('read');
                      try {
                        const selection = await openDrive(link, client);
                        if (!selection.files.length)
                          return notice(
                            t(
                              'mb_drive_none',
                              'No compatible files. Try a Google Doc, Sheet, Slides, TXT, CSV or text PDF.',
                            ),
                            true,
                          );
                        connect(selection);
                        select(selection.files[0].id);
                      } catch {
                        notice(driveError, true);
                      } finally {
                        work(undefined);
                      }
                    }}
                  >
                    {t('mb_connect', 'Choose a Google account')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Pick
                  label={t('mb_drive_which', 'Drive file')}
                  options={drive.files}
                  value={fileId}
                  onChange={select}
                  disabled={!!working || busy}
                />
                <small>
                  {t(
                    'mb_google_limit',
                    'Showing supported files among the 100 most recent items. Sheets uses the first tab.',
                  )}
                </small>
                <div className={s.actions}>
                  <Button
                    icon={FilePlus2}
                    disabled={full}
                    onClick={() => void read(() => drive.read(fileId), true)}
                  >
                    {t('mb_include', 'Add file')}
                  </Button>
                  <Button
                    tone="subtle"
                    icon={LogOut}
                    onClick={() => {
                      connect(undefined);
                      paste('');
                    }}
                  >
                    {t('mb_end_drive', 'Disconnect Drive')}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {!!available.length && (
          <details>
            <summary>
              {t('mb_more', 'Use saved documents')}{' '}
              <ChevronDown aria-hidden="true" />
            </summary>
            {available.map((d) => (
              <label key={d.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(d.id)}
                  disabled={full && !ids.includes(d.id)}
                  onChange={() => {
                    setIds(toggle(ids, d.id));
                    show(undefined);
                  }}
                />
                {d.filename}
              </label>
            ))}
          </details>
        )}
        <label>
          <input
            type="checkbox"
            checked={posts}
            disabled={full && !posts}
            onChange={() => {
              setPosts(!posts);
              show(undefined);
            }}
          />
          {t('mb_posts', 'Use up to five recent posts from this brand')}
        </label>
        {sources.map((part, index) => (
          <div key={index} className={s.highlight}>
            <details>
              <summary>
                {part.name}{' '}
                {part.shortened && (
                  <small>{t('mb_shortened', 'Partial excerpt')}</small>
                )}
                <ChevronDown aria-hidden="true" />
              </summary>
              <p className={s.excerpt}>{part.content}</p>
            </details>
            <div className={s.actions}>
              <Button
                icon={BookPlus}
                onClick={async () => {
                  const filename =
                    part.name.replace(/[/\\\x00-\x1f]/g, '-').slice(0, 150) +
                    '.txt';
                  await run(
                    'brand',
                    { action: 'add', filename, content: part.content },
                    t('mb_kept', 'Source saved for this brand.'),
                  );
                }}
              >
                {t('mb_keep', 'Save this source in the knowledge base')}
              </Button>
              <Button
                tone="subtle"
                icon={Trash2}
                onClick={() => {
                  setSources(sources.filter((_, i) => i !== index));
                  show(undefined);
                }}
              >
                {t('mb_reset', 'Remove source')}
              </Button>
            </div>
          </div>
        ))}
        <div className={s.between}>
          <small>
            {t('mb_count', 'Selected sources')} · {count}/6
          </small>
          <Button
            tone="primary"
            icon={Sparkles}
            disabled={!count || !!working}
            onClick={() => void analyze()}
          >
            {t('mb_analyze', 'Analyze selected sources')}
          </Button>
        </div>
      </fieldset>
      {working && (
        <p role="status">
          {working === 'ai'
            ? t('mb_work', 'Analyzing locally. This may take a minute.')
            : t('mb_reading', 'Reading the source…')}
        </p>
      )}
      {analysis && (
        <div className={s.highlight} tabIndex={-1} ref={result}>
          <h4>{t('mb_overview', 'Review each suggestion')}</h4>
          <p>
            {t(
              'mb_info',
              'AI may be wrong. Check the excerpts, especially any promises or prices.',
            )}
          </p>
          {fields.map(
            ([key, label]) =>
              analysis.values[key] && (
                <div className={s.line} key={key}>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked.includes(key)}
                      onChange={() => setChecked(toggle(checked, key))}
                    />
                    {label}
                    {before.current[key] && (
                      <small className={s.warning}>
                        {t('mb_replaces', 'Replaces existing text')}
                      </small>
                    )}
                  </label>
                  <p>{analysis.values[key]}</p>
                </div>
              ),
          )}
          {!!missing.length && (
            <small>
              {t('mb_missing', 'No suggestion yet for')} · {missing.join(', ')}
            </small>
          )}
          <details>
            <summary>
              {t('mb_excerpt', 'Excerpts used')}{' '}
              <ChevronDown aria-hidden="true" />
            </summary>
            {analysis.evidence.map((v, i) => (
              <div key={i}>
                <strong>{v.name}</strong>{' '}
                {v.shortened && (
                  <small>{t('mb_shortened', 'Partial excerpt')}</small>
                )}
                <p className={s.excerpt}>{v.text}</p>
              </div>
            ))}
          </details>
          <div className={s.actions}>
            <Button
              tone="primary"
              icon={CheckCheck}
              disabled={!checked.length}
              onClick={apply}
            >
              {t('mb_apply', 'Fill selected fields')}
            </Button>
            <Button icon={X} onClick={() => show(undefined)}>
              {t('mb_cancel', 'Discard suggestions')}
            </Button>
          </div>
        </div>
      )}
    </Box>
  );
}
