'use client';
import { useSearchParams } from 'next/navigation';
import { BrandIntake } from './brand-intake';
import { useRef, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  BookOpenText,
  Save,
  Trash2,
  Search,
  FileUp,
  RotateCcw,
  FlaskConical,
  KeyRound,
  AudioLines,
  ChevronDown,
} from 'lucide-react';
import { Pick } from './pick';
import {
  useData,
  usePanel,
  Box,
  Button,
  Loading,
  Empty,
  Jump,
  when,
  s,
} from './common';

type Brand = {
  driveClientId?: string | null;
  persona: {
    [key: string]: unknown;
    preferredCtas?: string[];
    examplePosts?: string[];
    updatedAt: string;
  } | null;
  documents: {
    id: string;
    filename: string;
    sizeBytes: number;
    chunkCount: number;
    status: string;
    createdAt: string;
  }[];
};
type Answer = {
  context: string;
  matches: { filename: string; number: number; text: string }[];
};
let parser: Promise<void> | undefined;
async function readText(file: File) {
  if (file.size > 10 * 1024 * 1024) throw new RangeError();
  if (!/\.pdf$/i.test(file.name)) return file.text();
  parser ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = '/studio-pdf/extract.mjs';
    script.onload = () => resolve();
    script.onerror = reject;
    document.head.appendChild(script);
  });
  await parser;
  return (
    window as Window & { postQueenReadPdf?: (file: File) => Promise<string> }
  ).postQueenReadPdf!(file);
}
export function Persona() {
  const form = useRef<HTMLFormElement>(null);
  const t = useT(),
    { manager, edit, run, notice, home } = usePanel();
  const brand = useData<Brand>('brand'),
    [reading, read] = useState(false),
    [result, answer] = useState<Answer>();
  if (brand.error || !brand.data)
    return <Loading error={brand.error} retry={() => void brand.mutate()} />;
  const { persona, documents } = brand.data;
  const fields: [string, string, number][] = [
    ['brandDescription', t('ms_brand_description', 'Brand description'), 2000],
    ['targetAudience', t('ms_audience', 'Audience'), 1000],
    ['toneOfVoice', t('ms_tone_of_voice', 'Tone of voice'), 500],
    [
      'writingInstructions',
      t('ms_writing_guidelines', 'Writing guidelines'),
      2000,
    ],
    ['contentRestrictions', t('ms_what_to_avoid', 'What to avoid'), 2000],
    ['imageStyle', t('ms_visual_style', 'Visual style'), 500],
    [
      'preferredCtas',
      t(
        'ms_preferred_calls_to_action_one_per_line',
        'Preferred calls to action, one per line',
      ),
      2020,
    ],
    [
      'examplePosts',
      t(
        'ms_sample_posts_separated_by_a_blank_line',
        'Sample posts, separated by a blank line',
      ),
      25010,
    ],
  ];
  return (
    <>
      {manager && <BrandIntake key={home.profile.id} fields={fields} form={form}
        client={brand.data.driveClientId} documents={documents} readText={readText} />}
      <Box title={t('ms_brand_voice', 'Brand voice')} icon={AudioLines}>
        <form
          ref={form}
          key={persona?.updatedAt || 'blank'}
          className={s.form}
          onSubmit={async (e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            const obj = Object.fromEntries(
              fields.map(([k]) => {
                const v = String(values.get(k) || '').trim();
                return [
                  k,
                  k === 'preferredCtas' || k === 'examplePosts'
                    ? v
                        .split(k === 'examplePosts' ? /\n\s*\n/ : /\n/)
                        .map((i) => i.trim())
                        .filter(Boolean)
                    : v,
                ];
              }),
            );
            if (
              await run(
                'brand',
                obj,
                t('ms_brand_voice_saved', 'Brand voice saved'),
                'PUT',
              )
            )
              answer(undefined);
          }}
        >
          <div className={s.columns}>
            {fields.map(([k, label, max]) => {
              const val = persona?.[k];
              return (
                <label key={k}>
                  {label}
                  <textarea
                    rows={3}
                    maxLength={max}
                    name={k}
                    readOnly={!manager}
                    defaultValue={
                      Array.isArray(val)
                        ? val.join(k === 'examplePosts' ? '\n\n' : '\n')
                        : String(val || '')
                    }
                  />
                </label>
              );
            })}
          </div>
          {manager && (
            <div className={s.actions}>
              <Button tone="primary" icon={Save} type="submit">
                {t('ms_save_brand_voice', 'Save brand voice')}
              </Button>
              {persona && (
                <Button
                  tone="danger"
                  icon={RotateCcw}
                  onClick={async () => {
                    if (
                      window.confirm(
                        t(
                          'ms_clear_the_saved_voice_and_keep_all_documents',
                          'Clear the saved voice and keep all documents?',
                        ),
                      ) &&
                      (await run(
                        'brand',
                        { action: 'clear' },
                        t('ms_voice_reset', 'Voice reset'),
                      ))
                    )
                      answer(undefined);
                  }}
                >
                  {t('ms_clear_voice', 'Clear voice')}
                </Button>
              )}
            </div>
          )}
        </form>
      </Box>
      <div className={s.columns}>
        <Box
          title={t('ms_knowledge_base', 'Knowledge base')}
          icon={BookOpenText}
          aside={<span className={s.tag}>{documents.length}/50</span>}
        >
          {manager && (
            <form
              className={s.form}
              onSubmit={async (e) => {
                e.preventDefault();
                if (reading) return;
                const form = e.currentTarget;
                const file = new FormData(form).get('source');
                if (!(file instanceof File) || !file.size)
                  return notice(
                    t('ms_choose_a_file_with_text', 'Choose a file with text.'),
                    true,
                  );
                read(true);
                try {
                  const content = (await readText(file)).trim();
                  if (!content)
                    return notice(
                      t(
                        'ms_this_file_has_no_readable_text',
                        'This file has no readable text.',
                      ),
                      true,
                    );
                  if (content.length > 300000) throw new RangeError();
                  if (
                    await run(
                      'brand',
                      { action: 'add', filename: file.name, content },
                      t(
                        'ms_document_indexed_locally',
                        'Document indexed locally',
                      ),
                    )
                  ) {
                    form.reset();
                    answer(undefined);
                  }
                } catch (e) {
                  notice(
                    e instanceof RangeError
                      ? t(
                          'ms_maximum_of_10_mib_150_pages_and_300_000_characters',
                          'Maximum of 10 MiB, 150 pages and 300,000 characters.',
                        )
                      : t(
                          'ms_use_a_text_file_or_a_pdf_with_selectable_text_and_no_passw',
                          'Use a text file or a PDF with selectable text and no password.',
                        ),
                    true,
                  );
                } finally {
                  read(false);
                }
              }}
            >
              <label>
                {t('ms_pdf_txt_csv_or_markdown', 'PDF, TXT, CSV or Markdown')}
                <input
                  name="source"
                  type="file"
                  accept=".pdf,.md,.csv,.txt"
                  required
                />
              </label>
              <p>
                {t(
                  'ms_only_the_text_and_file_name_are_saved_use_test_files_only',
                  'Only the text and file name are saved. Use test files only.',
                )}
              </p>
              <Button type="submit" icon={FileUp} disabled={reading}>
                {reading
                  ? t('ms_reading_file', 'Reading file…')
                  : t('ms_add_document', 'Add document')}
              </Button>
            </form>
          )}
          {documents.map((doc) => (
            <div className={s.line} key={doc.id}>
              <strong>{doc.filename}</strong>
              <small>
                {when(doc.createdAt)} · {Math.ceil(doc.sizeBytes / 1024)} KiB ·{' '}
                {doc.chunkCount}{' '}
                {doc.chunkCount === 1
                  ? t('ms_excerpt', 'excerpt')
                  : t('ms_excerpts', 'excerpts')}
              </small>
              {manager && (
                <Button
                  icon={Trash2}
                  tone="danger"
                  onClick={async () => {
                    if (
                      window.confirm(
                        t('ms_remove_document', 'Remove document?') +
                          ' ' +
                          doc.filename,
                      ) &&
                      (await run(
                        'brand',
                        { action: 'remove', id: doc.id },
                        t('ms_document_removed', 'Document removed'),
                      ))
                    )
                      answer(undefined);
                  }}
                >
                  {t('ms_remove', 'Remove')}
                </Button>
              )}
            </div>
          ))}
        </Box>
        <Box
          title={t('ms_preview_context', 'Preview context')}
          icon={FlaskConical}
        >
          <p>
            {t(
              'ms_look_up_source_passages_without_sending_information_to_an_',
              'Look up source passages without sending information to an AI.',
            )}
          </p>
          {edit && (
            <form
              className={s.form}
              onSubmit={async (e) => {
                e.preventDefault();
                const query = String(
                  new FormData(e.currentTarget).get('query') || '',
                );
                answer(await run<Answer>('brand', { action: 'search', query }));
              }}
            >
              <label>
                {t('ms_subject_or_question', 'Subject or question')}
                <input name="query" required maxLength={300} />
              </label>
              <Button type="submit" icon={Search}>
                {t('ms_search_sources', 'Search sources')}
              </Button>
            </form>
          )}
          {result && (
            <>
              {result.context && (
                <details>
                  <summary>
                    {t('ms_saved_voice', 'Saved voice')}
                    <ChevronDown />
                  </summary>
                  <div className={s.copy}>{result.context}</div>
                </details>
              )}
              {result.matches.length ? (
                result.matches.map((m) => (
                  <article key={m.filename + '-' + m.number} className={s.line}>
                    <strong>
                      {m.filename} · {m.number}
                    </strong>
                    <p>{m.text}</p>
                  </article>
                ))
              ) : (
                <Empty>
                  {t('ms_no_matching_passages', 'No matching passages.')}
                </Empty>
              )}
            </>
          )}
        </Box>
      </div>
    </>
  );
}

type Group = {
  kind: string;
  provider: string;
  models: { id: string; name: string }[];
};
type Existing = {
  kind: string;
  provider: string;
  model?: string;
  fallbackModel?: string;
  lastTestStatus?: string;
  updatedAt: string;
};
type Check = {
  valid: boolean;
  accounts?: { name: string; disabled: boolean; refreshNeeded: boolean }[];
  model?: string;
};
const providerName = (s: string) =>
  (
    ({
      facebook: 'Meta',
      zernio: 'Zernio',
      openai: 'OpenAI',
      google: 'Google',
      anthropic: 'Anthropic',
      openrouter: 'OpenRouter',
    }) as Record<string, string>
  )[s] || s;
export function Credentials() {
  const t = useT(),
    { run } = usePanel(),
    data = useData<{ catalog: Group[]; items: Existing[] }>('credentials');
  const search = useSearchParams();
  const [selected, select] = useState(
      search.get('tipo') === 'ZERNIO' ? 'ZERNIO' : 'TEXT',
    ),
    [engine, provider] = useState(''),
    [tested, setResult] = useState<Check>();
  if (!data.data || data.error)
    return <Loading error={data.error} retry={() => void data.mutate()} />;
  const { items, catalog } = data.data;
  const labels: Record<string, string> = {
    TEXT: t('ms_text', 'Text'),
    IMAGE: t('ms_image', 'Image'),
    VIDEO: t('ms_video', 'Video'),
    WEB_SEARCH: t('ms_web_search', 'Web search'),
    META: 'Meta',
    ZERNIO: 'Zernio',
  };
  const current = items.find((c) => c.kind === selected);
  const groups = catalog.filter((g) => g.kind === selected);
  const active =
    groups.find((g) => g.provider === (engine || current?.provider)) ||
    groups[0];
  const set = (kind: string, p = '') => {
    select(kind);
    provider(p);
    setResult(undefined);
  };
  const saved = active.provider === current?.provider ? current : undefined;
  return (
    <>
      <Box title={t('ms_test_credentials', 'Test credentials')} icon={KeyRound}>
        <p>
          {t(
            'ms_each_profile_uses_its_own_configuration_validation_checks_',
            'Each profile uses its own configuration. Validation checks local data only. No paid requests are made.',
          )}
        </p>
        <div className={s.columns}>
          <Pick
            label={t('ms_purpose', 'Purpose')}
            options={Object.entries(labels).map(([id, name]) => ({ id, name }))}
            value={selected}
            onChange={(v) => set(v)}
          />
          <Pick
            label={t('ms_provider', 'Provider')}
            options={groups.map((c) => ({
              name: providerName(c.provider),
              id: c.provider,
            }))}
            value={active.provider}
            onChange={(v) => set(selected, v)}
          />
        </div>
        <Configure
          key={selected + active.provider + (saved?.updatedAt || '')}
          group={active}
          item={saved}
          onChange={() => setResult(undefined)}
        />
        {saved && (
          <div className={s.actions}>
            <Button
              icon={FlaskConical}
              onClick={async () =>
                setResult(
                  await run<Check>('credentials', {
                    action: 'test',
                    kind: selected,
                    provider: saved.provider,
                  }),
                )
              }
            >
              {t('ms_test_locally', 'Test locally')}
            </Button>
            <Button
              icon={Trash2}
              tone="danger"
              onClick={async () => {
                if (
                  window.confirm(
                    t(
                      'ms_remove_this_provider_configuration',
                      'Remove this provider configuration?',
                    ),
                  ) &&
                  (await run(
                    'credentials',
                    {
                      action: 'remove',
                      kind: selected,
                      provider: saved.provider,
                    },
                    t('ms_configuration_removed', 'Configuration removed'),
                  ))
                )
                  setResult(undefined);
              }}
            >
              {t('ms_remove', 'Remove')}
            </Button>
          </div>
        )}
        {tested && (
          <div className={s.highlight} role="status">
            <strong>
              {tested.valid
                ? t(
                    'ms_local_configuration_verified',
                    'Local configuration verified',
                  )
                : t('ms_check_configuration', 'Check configuration')}
            </strong>
            {tested.model && <p>{tested.model}</p>}
            {tested.accounts?.map((c, i) => (
              <p key={i}>
                {c.name} ·{' '}
                {c.disabled || c.refreshNeeded
                  ? t('ms_review_connection', 'Review connection')
                  : t('ms_available_in_simulation', 'Available in simulation')}
              </p>
            ))}
            {tested.accounts?.length === 0 && (
              <p>{t('ms_no_linked_accounts', 'No linked accounts.')}</p>
            )}
          </div>
        )}
        {selected === 'ZERNIO' && (
          <Jump href="/marca/canais">
            {t('ms_choose_zernio_accounts', 'Choose Zernio accounts')}
          </Jump>
        )}
      </Box>
      <Box title={t('ms_settings_for_this_brand', 'Settings for this brand')}>
        {!items.length && (
          <p>{t('ms_no_credentials_saved_yet', 'No credentials saved yet.')}</p>
        )}
        {items.map((v) => (
          <div className={s.between} key={v.kind}>
            <div>
              <strong>
                {labels[v.kind]} · {providerName(v.provider)}
              </strong>
              <p>
                {[v.model, v.fallbackModel, when(v.updatedAt)]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {v.lastTestStatus && (
                <small>
                  {v.lastTestStatus === 'LOCAL_OK'
                    ? t('ms_local_test_passed', 'Local test passed')
                    : t('ms_check_configuration', 'Check configuration')}
                </small>
              )}
            </div>
            <Button icon={KeyRound} onClick={() => set(v.kind, v.provider)}>
              {t('ms_configure', 'Configure')}
            </Button>
          </div>
        ))}
      </Box>
    </>
  );
}
function Configure({
  group,
  item,
  onChange,
}: {
  group: Group;
  item?: Existing;
  onChange: () => void;
}) {
  const t = useT(),
    { run } = usePanel();
  const [model, choose] = useState(item?.model || group.models[0]?.id || ''),
    [fallback, alt] = useState(item?.fallbackModel || '');
  return (
    <form
      className={s.form}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const secret =
          String(new FormData(form).get('secret') || '').trim() || undefined;
        if (
          await run(
            'credentials',
            {
              action: 'save',
              kind: group.kind,
              provider: group.provider,
              model: model || undefined,
              fallback: fallback || undefined,
              secret,
            },
            t('ms_test_configuration_saved', 'Test configuration saved'),
          )
        ) {
          form.reset();
          onChange();
        }
      }}
    >
      {group.models.length > 0 && (
        <div className={s.columns}>
          <Pick
            label={t('ms_primary_model', 'Primary model')}
            options={group.models}
            value={model}
            onChange={(v) => {
              choose(v);
              if (fallback === v) alt('');
            }}
          />
          <Pick
            label={t('ms_fallback_model', 'Fallback model')}
            options={[
              { id: '', name: t('ms_none', 'None') },
              ...group.models.filter((m) => m.id !== model),
            ]}
            value={fallback}
            onChange={alt}
          />
        </div>
      )}
      <label>
        {t('ms_optional_test_value', 'Optional test value')}
        <input
          type="password"
          name="secret"
          autoComplete="new-password"
          maxLength={106}
          pattern={'teste-[a-zA-Z0-9_\\-]{6,100}'}
          placeholder={
            item
              ? t('ms_keep_current_value', 'Keep current value')
              : t('ms_generate_automatically', 'Generate automatically')
          }
        />
      </label>
      <small>
        {t(
          'ms_leave_blank_or_enter_teste_followed_by_at_least_six_letter',
          'Leave blank or enter teste- followed by at least six letters or digits. Never use a real key.',
        )}
      </small>
      <div>
        <Button type="submit" icon={Save} tone="primary">
          {t('ms_save_configuration', 'Save configuration')}
        </Button>
      </div>
    </form>
  );
}
