'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import s from './studio.module.css';

type Entry = { id: string; name: string; disabled?: boolean };
type SelectInstance = {
  select2: (config: Record<string, unknown> | 'destroy') => SelectInstance;
  on: (name: string, fn: () => void) => SelectInstance;
  off: (name: string) => SelectInstance;
  trigger: (name: string) => SelectInstance;
};
type JQuery = {
  (el: HTMLElement): SelectInstance;
  noConflict: (deep: boolean) => JQuery;
};
let library: Promise<JQuery> | undefined;
const normalize = (v: string) =>
  v.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim();
const script = (path: string) =>
  new Promise<void>((resolve, reject) => {
    const node = document.createElement('script');
    node.src = '/studio-select/' + path;
    node.onload = () => resolve();
    node.onerror = reject;
    document.head.appendChild(node);
  });
async function loadSelect() {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/studio-select/select2.min.css';
  document.head.appendChild(css);
  await script('jquery.slim.min.js');
  const jq = (window as Window & { jQuery?: JQuery }).jQuery;
  if (!jq) throw Error('jQuery');
  try {
    await script('select2.min.js');
  } finally {
    jq.noConflict(true);
  }
  return jq;
}

export function Pick({
  label,
  options,
  value,
  onChange,
  name,
  disabled,
  compact = false,
}: {
  label: string;
  options: Entry[];
  value?: string;
  onChange?: (v: string) => void;
  name?: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  const t = useT();
  const ref = useRef<HTMLSelectElement>(null);
  const change = useRef(onChange),
    instance = useRef<SelectInstance | null>(null);
  const [failure, setFailure] = useState(false);
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const signature = JSON.stringify(options);
  useEffect(() => {
    change.current = onChange;
  }, [onChange]);
  useEffect(() => {
    const select = ref.current;
    if (!select) return;
    let active = true;
    library ??= loadSelect();
    void library
      .then((jq) => {
        if (!active) return;
        const host = select.closest('dialog') || document.body;
        const box = jq(select).select2({
          width: '100%',
          minimumResultsForSearch: 0,
          dropdownParent: jq(host),
          dropdownCssClass: s.options,
          language: { noResults: () => t('ms_no_matches', 'No matches') },
          matcher: (q: { term?: string }, item: { text: string }) =>
            normalize(item.text).includes(normalize(q.term || ''))
              ? item
              : null,
        });
        instance.current = box;
        const focusable =
          select.nextElementSibling?.querySelector('[role=combobox]');
        // Select2 labels the combobox with the selected value by default.
        // Keep the field label as its accessible name and announce the selection too.
        const selected = focusable?.getAttribute('aria-labelledby');
        if (selected) focusable?.setAttribute('aria-describedby', selected);
        focusable?.removeAttribute('aria-labelledby');
        focusable?.setAttribute('aria-label', label);
        box.on('change.studio', () => change.current?.(select.value));
        box.on('select2:open.studio', () => {
          const field = host.querySelector<HTMLInputElement>(
            '.' + s.options + ' .select2-search__field',
          );
          if (field) {
            field.setAttribute(
              'aria-label',
              t('ms_search', 'Search') + ' · ' + label,
            );
            field.placeholder = t('ms_search_65074', 'Search…');
            // Select2 keeps the cancelled Escape key and the last search term.
            // A paste or mobile input can arrive without its own keydown.
            if (!field.value) {
              field.dispatchEvent(new KeyboardEvent('keydown'));
              field.dispatchEvent(new Event('input', { bubbles: true }));
            }
            requestAnimationFrame(() => field.focus());
          }
        });
      })
      .catch(() => {
        if (active) setFailure(true);
      });
    return () => {
      active = false;
      instance.current?.off('.studio').select2('destroy');
      instance.current = null;
    };
  }, [signature, label, t]);
  useEffect(() => {
    if (value != null) instance.current?.trigger('change.select2');
  }, [value]);
  return (
    <div className={s.pick}>
      <label htmlFor={id} className={compact ? 'sr-only' : undefined}>
        {label}
      </label>
      <select
        id={id}
        ref={ref}
        aria-label={label}
        name={name}
        disabled={disabled}
        value={value}
        onChange={(e) => {
          if (!instance.current) change.current?.(e.target.value);
        }}
      >
        {options.map((o) => (
          <option key={o.id} disabled={o.disabled} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {failure && (
        <small role="alert">
          {t(
            'ms_search_unavailable_reload_the_page',
            'Search unavailable. Reload the page.',
          )}
        </small>
      )}
    </div>
  );
}
