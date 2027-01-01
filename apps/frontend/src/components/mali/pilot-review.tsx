'use client';

import { useRef, useState, useEffect, useMemo } from 'react';
import useSWR from 'swr';
import { ImageIcon, Link2, Send } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { BrandMark } from '@gitroom/frontend/components/ui/logo.component';
import {
  CalendarIcon,
  CheckmarkIcon,
  CloseIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from '@gitroom/frontend/components/ui/icons';
import { Skeleton } from '@gitroom/react/ui/skeleton';
import { WorkspacePicker, tabHeaders } from './workspace-picker';
import { Pick } from './studio/pick';
import s from './pilot-review.module.css';

type Kind = 'APPROVAL' | 'COMMENT' | 'CHANGE_REQUEST' | 'REVISE';
type Draft = {
  workflow?: {
    rule: string; revision: string; stage: string; clientRequired: boolean;
    canRelease: boolean; canRetime: boolean; clientFirst: boolean; clientSigned: boolean;
    canApprove: boolean; flexible: boolean; enabled: boolean; expired: boolean;
  };
  id: string;
  edition: number;
  version: string;
  sequence: number;
  caption: string;
  date: string;
  canSimulate: boolean;
  title: string;
  channel: string;
  target?: { id: string; handle: string };
  media: { path: string; alt: string; thumbnail?: string }[];
  decision: Kind | 'PENDING';
  simulatedFor: string | null;
  history: {
    by: string;
    kind: Kind;
    at: string;
    note: string;
    position: string | null;
    edition: number;
    sequence: number;
    simulatedFor: string | null;
  }[];
};
type Batch = { name: string; canConfirm: boolean; posts: Draft[]; unavailable?: boolean };
type Pending = {
  policyRevision?: string;
  route?: string;
  confirmSchedule: boolean;
  kind: Kind;
  position: number;
  version: string;
  sequence: number;
  edition: number;
};

type PilotBrand = { id: string; slug: string; name: string; isDefault: boolean };
const studio = process.env.NEXT_PUBLIC_MALI_STUDIO === 'true';

function usePilotBrands() {
  const fetch = useFetch();
  return useSWR<PilotBrand[]>(studio ? '/profiles' : null, async (key) => {
    const res = await fetch(key, tabHeaders());
    if (!res.ok) throw new Error('Profiles unavailable');
    return res.json();
  }, { shouldRetryOnError: false });
}

function usePilot(profileId?: string) {
  const fetch = useFetch();
  return useSWR<Batch>(
    ['/pilot-reviews', profileId] as const,
    async ([key]) => {
      const res = await fetch(key, {
        headers: profileId ? { showprofile: profileId } : {},
      });
      if (!res.ok) throw new Error('Review unavailable');
      return res.json();
    },
    {
      refreshInterval: 7000,
      revalidateOnFocus: true,
      shouldRetryOnError: false,
    },
  );
}

const dayLabel = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', dateStyle: 'short',
});
const hourLabel = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

const formatDate = (v: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(v));

function Mark({
  name,
}: {
  name: 'reel' | 'stack' | 'edit' | 'chat' | 'exit' | 'shield';
}) {
  const paths = {
    reel: 'M4 4h16v16H4z M4 9h16M7 4l3 5m3-5 3 5m-6 3v5l5-2.5Z',
    stack: 'M8 4h12v12H8zM4 8v12h12',
    edit: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4',
    chat: 'M7 17h10a4 4 0 004-4V8a4 4 0 00-4-4H7a4 4 0 00-4 4v12l4-3z M8 9h8m-8 4h5',
    exit: 'M10 4H4v16h6M9 12h12m-5-5 5 5-5 5',
    shield: 'M12 3l8 3v5c0 5-5 9-8 10-3-1-8-5-8-10V6zM9 12l2 2 4-5',
  };
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function PilotReview() {
  const t = useT();
  const { data: brands, error, mutate } = usePilotBrands();
  const slug = useSearchParams().get('marca');
  const saved = typeof window !== 'undefined' && sessionStorage.getItem('maliActiveProfile');
  const selected = slug !== null
    ? brands?.find((p) => p.slug === slug)
    : brands?.find((p) => p.id === saved) ?? brands?.find((p) => p.isDefault) ?? brands?.[0];
  useEffect(() => {
    if (selected) sessionStorage.setItem('maliActiveProfile', selected.id);
  }, [selected]);

  if (studio && (!selected || error)) {
    return (
      <main className={s.page}>
        <div className={s.wrap}>
          {error ? (
            <p role="alert" className={s.error}>
              {t('mali_profiles_error', 'Could not load profiles.')}
              <button onClick={() => void mutate()}>{t('mp_retry', 'Try again')}</button>
            </p>
          ) : !brands ? (
            <div role="status" aria-busy="true">
              <Skeleton className="mb-4 h-6 w-32" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : (
            <p role="alert">
              {t('mp_unavailable', 'This draft is unavailable for review.')}
              <WorkspacePicker review />
              <a href="/marca/revisao">{t('ms_brand_management', 'Brand management')}</a>
            </p>
          )}
        </div>
      </main>
    );
  }
  return <BrandReviews key={selected?.id} brand={selected} brands={brands} />;
}

function BrandReviews({ brand, brands }: { brand?: PilotBrand; brands?: PilotBrand[] }) {
  const t = useT();
  const { data, error, mutate } = usePilot(brand?.id);
  const wanted = useSearchParams().get('post');
  const selected =
    wanted === null ? 0 : (data?.posts.findIndex((p) => p.id === wanted) ?? -1);
  const active = data?.posts[selected];
  // Keep indexes in the original result, including when opening a shared link.
  const days = useMemo(() => {
    const byDate = new Map<string, number[]>();
    data?.posts.forEach((post, index) => {
      const day = dayLabel.format(new Date(post.date));
      const group = byDate.get(day);
      if (group) group.push(index);
      else byDate.set(day, [index]);
    });
    return Array.from(byDate, ([id, indexes]) => ({ id, name: id, indexes }));
  }, [data?.posts]);
  const dayIndex = active
    ? days.findIndex((day) => day.indexes.includes(selected))
    : 0;
  const day = days[dayIndex];
  const [notice, setNotice] = useState('');
  function select(idx: number) {
    const id = data?.posts[idx]?.id;
    if (!id) return;
    window.history.replaceState(
      null,
      '',
      '/piloto?post=' + encodeURIComponent(id) +
        (brand ? '&marca=' + encodeURIComponent(brand.slug) : ''),
    );
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  return (
    <main className={s.page}>
      <div className={s.top}>
        <div className={s.brand}>
          <BrandMark className={s.logo} />
          <strong>Mali Posts</strong>
        </div>
        <nav>
          {process.env.NEXT_PUBLIC_MALI_STUDIO==='true' && active && <a
            href={'/marca/revisao?post='+encodeURIComponent(active.id)}
            aria-label={t('ms_client_review','Client review')}
            title={t('ms_client_review','Client review')}>
             <Link2 size={18} aria-hidden="true"/>
             <span>{t('ms_client_review','Client review')}</span>
          </a>}
          <a
            href="/launches?display=list"
            aria-label={t('mp_calendar', 'Calendar')}
          >
            <CalendarIcon size={18} />
            <span>{t('mp_calendar', 'Calendar')}</span>
          </a>
          <a href="/auth/logout" aria-label={t('mp_exit', 'Sign out')}>
            <Mark name="exit" />
            <span>{t('mp_exit', 'Sign out')}</span>
          </a>
        </nav>
      </div>
      <div className={s.wrap}>
        <div className={s.banner}>
          <Mark name="shield" />
          {process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true'
            ? active?.workflow?.enabled ? t('mb_enabled', 'Final approval schedules eligible Instagram drafts at the future time shown.') : t('ml_review_only', 'Approvals do not publish automatically.')
            : t('mp_sandbox', 'Test only. Nothing will be published.')}
        </div>
        <div className={s.title}>
          <h1>{t('mp_reviews', 'Approvals')}</h1>
          <span>{data?.name}</span>
        </div>
        {studio && <div className={s.picker}><WorkspacePicker review /></div>}
        {brand && brands && (
          <div className={s.picker}>
            <Pick
              label={t('mali_active_profile', 'Active brand')}
              options={brands}
              value={brand.id}
              onChange={(id) => {
                const next = brands.find((p) => p.id === id);
                if (!next || next.id === brand.id) return;
                window.location.assign('/piloto?marca=' + encodeURIComponent(next.slug));
              }}
            />
          </div>
        )}
        {notice && <div role="status" aria-live="polite" className={s.notice}>{notice}</div>}
        {error && (
          <p role="alert" className={s.error}>
            {t('mp_offline', 'Unable to refresh. Reconnect before confirming.')}{' '}
            <button onClick={() => void mutate()}>
              {t('mp_retry', 'Try again')}
            </button>
          </p>
        )}
        {!data && !error && (
          <p role="status">{t('mp_loading', 'Loading drafts…')}</p>
        )}
        {data?.unavailable && active && (
          <p role="alert" className={s.error}>
            {t('mp_missing', 'Media unavailable. Reload before reviewing.')}
          </p>
        )}
        {data && !active && (
          <p role="status">
            {wanted !== null
              ? t('mp_unavailable', 'This draft is unavailable for review.')
              : t('mp_empty', 'No drafts for this profile.')}
          </p>
        )}
        {data && day && (
          <>
            {days.length > 1 && (
              <div className={s.days}>
                <button
                  type="button"
                  aria-label={t('previous_day', 'Previous day')}
                  disabled={dayIndex === 0}
                  onClick={() => select(days[dayIndex - 1].indexes[0])}
                >
                  <ChevronLeftIcon size={18} />
                </button>
                <Pick
                  compact
                  label={t('date', 'Date')}
                  options={days}
                  value={day.id}
                  onChange={(id) => {
                    const next = days.find((d) => d.id === id);
                    if (next && next !== day) select(next.indexes[0]);
                  }}
                />
                <button
                  type="button"
                  aria-label={t('next_day', 'Next day')}
                  disabled={dayIndex === days.length - 1}
                  onClick={() => select(days[dayIndex + 1].indexes[0])}
                >
                  <ChevronRightIcon size={18} />
                </button>
              </div>
            )}
            <div
              className={s.tabs}
              role="group"
              aria-label={process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true' ? t('mp_reviews', 'Approvals') : t('mp_parts', 'Pilot drafts')}
            >
              {day.indexes.map((i) => {
                const post = data.posts[i];
                const photo = post.media.length === 1 && !post.media[0].path.endsWith('.mp4');
                const reel = post.media[0].path.endsWith('.mp4');
                return (
                  <button
                    key={post.id}
                    type="button"
                    title={post.title}
                    onClick={() => select(i)}
                    aria-pressed={selected === i}
                  >
                    {photo ? <ImageIcon size={18} aria-hidden="true" /> : (
                      <Mark name={reel ? 'reel' : 'stack'} />
                    )}
                    <span>
                      {reel ? 'Reel' : photo ? t('ms_image', 'Image') : t('mp_carousel', 'Carousel')}
                      <time dateTime={post.date}>{hourLabel.format(new Date(post.date))}</time>
                    </span>
                    {post.decision === 'APPROVAL' && (
                      <CheckmarkIcon size={15} />
                    )}
                    {post.decision === 'CHANGE_REQUEST' && (
                      <span
                        aria-label={t('mp_changes', 'Changes requested')}
                        className={s.signal}
                      />
                    )}
                  </button>
                );
              })}
            </div>
            {active && (
              <DraftCard
                key={active.id}
                draft={active}
                brand={brand}
                confirm={data.canConfirm}
                offline={!!error}
                notify={setNotice}
                refresh={async () => {
                  await mutate();
                }}
              />
            )}
          </>
        )}
        <p className={s.foot}>
          Mali Posts {process.env.NEXT_PUBLIC_APP_VERSION} ·{' '}
          {t('mp_private', 'Private review')}
        </p>
      </div>
    </main>
  );
}

const wallTime = (iso: string) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(iso)).replace(' ', 'T');

function Release({
  p, brand, disabled, refresh, notify,
}: {
  p: Draft;
  brand: PilotBrand;
  disabled: boolean;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const t = useT();
  const fetch = useFetch();
  const dialog = useRef<HTMLDialogElement>(null);
  const [intent, setIntent] = useState<'now' | 'schedule'>('schedule');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const flow = p.workflow;
  const target = p.target;
  if (!flow?.canRelease || !target) return null;
  const now = intent === 'now';
  const publish = t('ma_now', 'Publish now');
  const schedule = t('schedule', 'Schedule');
  const invalidTime = t('ma_future', 'Choose a future time in Brasília.');
  const open = (action: typeof intent) => {
    setIntent(action);
    setValue(flow.expired ? '' : wallTime(p.date));
    setError('');
    dialog.current?.showModal();
  };
  async function release() {
    if (!flow || !target || disabled || sending.current) return;
    let when = now ? 'now' : p.date;
    if (!now) {
      if (flow.canRetime && value !== wallTime(p.date)) {
        const local = new Date(value + ':00-03:00');
        if (!Number.isFinite(+local) || wallTime(local.toISOString()) !== value)
          return setError(invalidTime);
        when = local.toISOString();
      }
      if (Date.parse(when) <= Date.now() + 60000) return setError(invalidTime);
    }
    sending.current = true;
    setBusy(true);
    setError('');
    const unclear = t('ma_unclear', 'Check the calendar before trying again. Delivery was not confirmed.');
    try {
      const res = await fetch('/studio/instagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', showprofile: brand.id },
        body: JSON.stringify({
          confirmation: 'release-approved-instagram',
          profile: brand.id, postId: p.id, request: crypto.randomUUID(),
          channel: target, version: p.version, policyRevision: flow.revision,
          sequence: p.sequence, when,
        }),
      });
      const result = await res.json().catch((): null => null);
      if (!res.ok || result?.id !== p.id || result?.state !== 'QUEUE') {
        setError(!res.ok && typeof result?.message === 'string' ? result.message : unclear);
      } else {
        dialog.current?.close();
        notify(now
          ? t('ma_in_queue', 'Queued for immediate delivery. Check the calendar for the result.')
          : t('ma_reserved', 'Scheduled. Check the calendar for the result.'));
      }
    } catch {
      setError(unclear);
    } finally {
      await refresh().catch(() => {});
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      {flow.canRetime && (
        <button className={s.primary} disabled={disabled || busy} onClick={() => open('now')}>
          <Send size={17} aria-hidden="true" />{publish}
        </button>
      )}
      <button
        className={flow.canRetime ? undefined : s.primary}
        disabled={disabled || busy || (!flow.canRetime && flow.expired)}
        onClick={() => open('schedule')}
      >
        <CalendarIcon size={17} />{schedule}
      </button>
      <dialog ref={dialog} className={s.modal} aria-labelledby="release-title"
        onCancel={(e) => { if (busy) e.preventDefault(); }}>
        <div className={s.detail}>
          <h2 id="release-title">{now ? publish : schedule}</h2>
          <button type="button" aria-label={t('mp_close', 'Close')} disabled={busy}
            onClick={() => dialog.current?.close()}>
            <CloseIcon size={18} />
          </button>
        </div>
        <strong>{p.title}</strong>
        <p>{brand.name} · Instagram @{target.handle}</p>
        {now
          ? <p className={s.banner}>{t('ma_real', 'This sends the approved version to Instagram immediately.')}</p>
          : flow.canRetime ? (
            <label>
              {t('mp_zone', 'Brasília time')}
              <input type="datetime-local" value={value} required disabled={busy}
                onChange={(e) => { setValue(e.target.value); setError(''); }} />
            </label>
          ) : <p>{formatDate(p.date)} · {t('mp_zone', 'Brasília time')}</p>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <button type="button" className={s.primary}
          disabled={busy || disabled || (!now && !value)}
          onClick={() => void release()}>
          {now ? t('ma_send', 'Confirm publication now') : t('ma_schedule', 'Confirm schedule')}
        </button>
      </dialog>
    </>
  );
}

function DraftCard({
  draft: p,
  brand,
  confirm,
  offline,
  notify,
  refresh,
}: {
  draft: Draft;
  brand?: PilotBrand;
  confirm: boolean;
  offline: boolean;
  notify: (v: string) => void;
  refresh: () => Promise<void>;
}) {
  const t = useT(),
    fetch = useFetch();
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState('');
  const [warning, setWarning] = useState('');
  const savedInput = useRef<{
    kind: Kind;
    value: string;
    version: string;
  } | null>(null);
  const production = process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true';
  const simulate = !production && confirm && p.canSimulate;
  const [failed, setFailed] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const currentSlide = useRef(0);
  const trackWidth = useRef(0);
  const movie = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const profileId = brand?.id;
  const source = p.media[0].path;
  const video = source.endsWith('.mp4');
  const poster = p.media[0].thumbnail;
  const time = formatDate(p.date);
  const flow = p.workflow;
  const [route, setRoute] = useState('CLIENT');
  const first = flow?.stage === 'INTERNAL' || flow?.stage === 'CHANGES';
  const internal = !!flow && first && (['CLIENT','OWNER'].includes(flow.rule) ||
    (flow.rule === 'FLEX' && (!flow.flexible || route === 'CLIENT')));
  const willSchedule = production && !!flow?.enabled && flow.canApprove && !internal && !flow.expired;
  const stages: Record<string, string> = {
    WAITING_CLIENT: t('mb_wait_client', 'Waiting for client approval via a private link'),
    WAITING_OWNER: t('mb_wait_owner', 'Waiting for the final approver'),
    HELD: production && flow?.canRelease && p.target ? t('ma_ready', 'Approved. Ready for manual confirmation.') : t('mb_held_item', 'Approved · Scheduling paused'),
    EXPIRED: production && flow?.canRetime
      ? t('ma_passed', 'Approved. The original time has passed or is too close. Publish now or pick a new time.')
      : t('mb_expired', 'Choose a new time and request approval again.'),
    NEEDS_ATTENTION: t('mb_attention', 'Approved. Check the media, channel and date before scheduling.'),
    VALIDATING: t('mb_validate', 'Approval recorded. Validating the time and files.'),
    SCHEDULED: t('mb_slot', 'Scheduled for the reviewed time.'),
  };
  const labels: Record<Kind, string> = {
    CHANGE_REQUEST: t('mp_request', 'Request changes'),
    COMMENT: t('mp_comment', 'Comment'),
    APPROVAL: simulate
      ? t('mp_confirm', 'Approve and simulate')
      : internal ? t('mb_next', 'Complete internal review') : willSchedule ? t('mb_final_action', 'Approve and schedule')
        : flow ? t('mb_hold_short', 'Approve and keep as a draft') : t('mp_approve', 'Approve'),
    REVISE: t('mp_edit', 'Edit caption'),
  };
  const decision = p.simulatedFor
    ? t('mp_simulated', 'Simulated schedule')
    : p.decision === 'APPROVAL'
      ? t('mp_approved', 'Approved')
      : p.decision === 'CHANGE_REQUEST'
        ? t('mp_changes', 'Changes requested')
        : t('mp_waiting', 'In review');
  function slide(n: number) {
    const el = track.current;
    if (!el || n < 0 || n >= p.media.length) return;
    currentSlide.current = n;
    setPage(n);
    el.scrollTo({ left: n * el.clientWidth, behavior: 'instant' });
  }
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    trackWidth.current = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || el.clientWidth === trackWidth.current) return;
      // Preserve the selected slide when a browser resizes before its scroll event.
      trackWidth.current = el.clientWidth;
      el.scrollTo({
        left: trackWidth.current * currentSlide.current,
        behavior: 'instant',
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function open(kind: Kind) {
    movie.current?.pause();
    setPending({
      kind,
      position: video ? Math.floor(movie.current?.currentTime || 0) : page,
      version: p.version,
      sequence: p.sequence,
      edition: p.edition,
      policyRevision: flow?.revision,
      route: kind === 'APPROVAL' && flow?.flexible ? route : undefined,
      confirmSchedule: kind === 'APPROVAL' && willSchedule,
    });
    const backup = savedInput.current;
    const restore = backup?.kind === kind && !!backup.value;
    setNote(restore ? backup.value : kind === 'REVISE' ? p.caption : '');
    setWarning(
      restore
        ? t(
            'mp_restore',
            'Unsaved text restored. Check the latest review before saving.',
          )
        : '',
    );
    notify('');
    dialog.current?.showModal();
  }
  async function send() {
    if (!pending || busy || offline || failed || changed) return;
    setBusy(true);
    setWarning('');
    try {
      const res = await fetch('/pilot-reviews/' + p.id + '/review-comments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(profileId ? { showprofile: profileId } : {}),
        },
        body: JSON.stringify({
          kind: pending.kind,
          version: pending.version,
          sequence: pending.sequence,
          route: pending.route,
          policyRevision: pending.policyRevision,
          confirmSchedule: pending.confirmSchedule,
          comment: note.trim(),
          simulate: pending.kind === 'APPROVAL' && simulate,
          position: pending.position,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch((): null => null);
        if (res.status === 409) await refresh();
        setWarning(
          typeof data?.message === 'string'
            ? data.message
            : t('mp_problem', 'Unable to save. Check this draft.'),
        );
        return;
      }
      const result = await res.json().catch(() => ({}));
      savedInput.current = null;
      dialog.current?.close();
      setPending(null);
      notify(
        result.schedule === 'SCHEDULED' ? t('mb_slot', 'Scheduled for the reviewed time.') :
        result.schedule === 'NEEDS_ATTENTION' ? t('mb_attention', 'Approved. Check the media, channel and date before scheduling.') :
        pending.kind === 'APPROVAL' && simulate
          ? t('mp_recorded', 'Simulation saved. The post is still a draft.')
          : t('mp_saved', 'Saved to review history.'),
      );
      await refresh();
    } catch {
      setWarning(
        t(
          'mp_unclear',
          'Connection lost. Check the history before trying again.',
        ),
      );
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const changed =
    pending &&
    (pending.version !== p.version || pending.sequence !== p.sequence ||
      pending.policyRevision !== flow?.revision ||
      (pending.kind === 'APPROVAL' && (pending.confirmSchedule !== willSchedule || flow?.canApprove === false)));
  return (
    <article className={s.grid}>
      <section className={s.preview}>
        <div className={s.account}>
          {brand && !brand.isDefault ? (
            <span className={s.avatar} aria-hidden="true">
              {brand.name.trim().split(/\s+/u).slice(0, 2)
                .map((word) => Array.from(word)[0]).join('').toLocaleUpperCase()}
            </span>
          ) : (
            <BrandMark className={s.avatar} />
          )}
          <div>
            <strong>@{p.channel.replace(/^@/, '')}</strong>
            <small>
              {time} · {t('mp_zone', 'Brasília time')}
            </small>
          </div>
          <span className={s.edition}>v{p.edition}</span>
        </div>
        {video ? (
          <video
            className={s.video}
            ref={movie}
            controls
            playsInline
            preload="metadata"
            src={poster ? source : source + '#t=0.001'}
            poster={poster}
            aria-label={p.title}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className={s.deck}>
            <div
              className={s.track}
              ref={track}
              aria-label={p.title}
              tabIndex={0}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (!el.clientWidth || el.clientWidth !== trackWidth.current)
                  return;
                currentSlide.current = Math.max(
                  0,
                  Math.min(
                    p.media.length - 1,
                    Math.round(el.scrollLeft / el.clientWidth),
                  ),
                );
                setPage(currentSlide.current);
              }}
              onKeyDown={(e) => {
                if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
                  e.preventDefault();
                  slide(page + (e.key === 'ArrowRight' ? 1 : -1));
                }
              }}
            >
              {p.media.map((m) => (
                <img
                  key={m.path}
                  src={m.path}
                  width={1080}
                  height={1350}
                  onError={() => setFailed(true)}
                  alt={m.alt}
                />
              ))}
            </div>
            <div className={s.steps}>
              <button
                disabled={!page}
                onClick={() => slide(page - 1)}
                aria-label={t('mp_prev', 'Previous slide')}
              >
                <ChevronLeftIcon size={18} />
              </button>
              <div className={s.dots}>
                {p.media.map((m, i) => (
                  <button
                    key={m.path}
                    aria-current={i === page ? 'step' : undefined}
                    aria-label={t('mp_slide', 'Slide') + ' ' + (i + 1)}
                    onClick={() => slide(i)}
                  >
                    <i />
                  </button>
                ))}
              </div>
              <span aria-live="polite">
                {page + 1} / {p.media.length}
              </span>
              <button
                disabled={page === p.media.length - 1}
                onClick={() => slide(page + 1)}
                aria-label={t('mp_next', 'Next slide')}
              >
                <ChevronRightIcon size={18} />
              </button>
            </div>
          </div>
        )}
        {failed && (
          <p role="alert" className={s.error}>
            {t('mp_missing', 'Media unavailable. Reload before reviewing.')}
          </p>
        )}
      </section>
      <section className={s.info}>
        <div className={s.detail}>
          <span className={s.status} data-result={p.decision}>
            {decision}
          </span>
          {confirm && (
            <button onClick={() => open('REVISE')} disabled={failed || offline}>
              <Mark name="edit" />
              {labels.REVISE}
            </button>
          )}
        </div>
        <h2>{p.title}</h2>
        <p className={s.caption}>{p.caption}</p>
        {flow && <>
          {stages[flow.stage] && <p className={s.banner} role="status">{stages[flow.stage]}</p>}
          {flow.clientFirst && flow.clientRequired && !flow.clientSigned && (
            <p className={s.banner}>{t('ma_pending', 'The client must approve via the private link before the internal decision.')}</p>
          )}
          {flow.clientFirst && flow.clientSigned && flow.stage === 'WAITING_OWNER' && (
            <p className={s.banner}>{t('ma_signed', 'Client approved. The assigned team member can give final approval.')}</p>
          )}
          {flow.clientRequired && !flow.clientFirst && (first || flow.stage.startsWith('WAITING_')) && (
            <p className={s.banner}>
              {['CLIENT','FLEX'].includes(flow.rule) && t('mb_client_assigned', 'A client request is already open. The client must approve via the private link.')}{' '}
              {t('mb_resolve_access', 'A client approval link is still on file. In Brand management, check Client review and revoke any expired or outdated request before proceeding.')}</p>
          )}
          {first && !flow.canApprove && !(flow.clientFirst && flow.clientRequired) && <p className={s.banner}>{t('mb_internal_only', 'Only the assigned reviewer can complete this step.')}</p>}
          {flow.expired && (first || flow.stage.startsWith('WAITING_')) &&
            <p className={s.banner}>{t('mb_outdated', 'The original time has passed or is too close. No scheduling.')}</p>}
          {flow.flexible && flow.canApprove && <div className={s.picker}>
            <Pick label={t('mb_who', 'Who gives final approval for this post?')} options={[
              { id: 'CLIENT', name: t('mb_ask_client', 'Client approval via private link') },
              { id: 'MANAGER', name: t('mb_ask_staff', 'Team approval for this post') },
            ]} value={route} onChange={setRoute} />
          </div>}
        </>}
        {process.env.NEXT_PUBLIC_MALI_PRODUCTION !== 'true' && confirm && !p.canSimulate && !p.simulatedFor && (
          <p className={s.quiet}>
            {t(
              'mp_expired',
              'The test time has passed. You can still approve this draft without a simulation.',
            )}
          </p>
        )}
        <div className={s.actions}>
          <button
            disabled={failed || offline}
            onClick={() => open('CHANGE_REQUEST')}
          >
            <Mark name="chat" />
            {labels.CHANGE_REQUEST}
          </button>
          {production && brand && p.target && flow?.canRelease && confirm && !p.simulatedFor ? (
            <Release
              key={[p.version, p.sequence, flow.revision, p.target.id, p.target.handle, flow.canRetime].join(':')}
              p={p} brand={brand} notify={notify} refresh={refresh} disabled={failed || offline || busy}
            />
          ) : (
          <button
            className={s.primary}
            disabled={failed || offline || !!p.simulatedFor || (flow && !flow.canApprove)}
            onClick={() => open('APPROVAL')}
          >
            <CheckmarkIcon size={17} />
            {p.simulatedFor
              ? t('mp_simulated', 'Simulated schedule')
              : labels.APPROVAL}
          </button>
          )}
        </div>
        <div className={s.detail}>
          <h3>
            {t('mp_history', 'History')} · {p.sequence}
          </h3>
          <button onClick={() => open('COMMENT')} disabled={failed || offline}>
            <Mark name="chat" />
            {labels.COMMENT}
          </button>
        </div>
        {!p.history.length && (
          <p className={s.quiet}>
            {t(
              'mp_shared',
              'Your decisions and comments will appear here for both reviewers.',
            )}
          </p>
        )}
        <ol>
          {p.history.map((c) => (
            <li key={c.sequence}>
              <strong>{c.by}</strong> ·{' '}
              {c.kind === 'APPROVAL'
                ? c.simulatedFor
                  ? t('mp_simulated', 'Simulated schedule')
                  : t('mp_approved', 'Approved')
                : c.kind === 'CHANGE_REQUEST'
                  ? t('mp_changes', 'Changes requested')
                  : t('mp_comment', 'Comment')}
              <small>
                {formatDate(c.at)} · v{c.edition}
                {c.position && ' · ' + c.position}
              </small>
              {c.note && <p>{c.note}</p>}
            </li>
          ))}
        </ol>
      </section>
      <dialog
        className={s.modal}
        ref={dialog}
        aria-labelledby="review-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          if (
            pending &&
            changed &&
            pending.kind !== 'APPROVAL' &&
            note.trim()
          ) {
            savedInput.current = {
              kind: pending.kind,
              value: note,
              version: pending.version,
            };
          }
          setPending(null);
        }}
      >
        {pending && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <div className={s.detail}>
              <h2 id="review-title">{labels[pending.kind]}</h2>
              <button
                type="button"
                aria-label={t('mp_close', 'Close')}
                disabled={busy}
                onClick={() => dialog.current?.close()}
              >
                <CloseIcon size={18} />
              </button>
            </div>
            <strong>{p.title}</strong>
            <p>
              @{p.channel.replace(/^@/, '')} · v{pending.edition}
            </p>
            <p>
              {time} · {t('mp_zone', 'Brasília time')}
            </p>
            {pending.kind === 'APPROVAL' ? (
              <p className={s.banner}>
                <Mark name="shield" />
                {process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true'
                  ? internal ? t('mb_record', 'This completes the internal review. The final decision is still required.') : pending.confirmSchedule ? t('mb_enabled', 'Final approval schedules eligible Instagram drafts at the future time shown.') :
                    t('ml_review_only', 'Approvals do not publish automatically.')
                  : t(
                  'mp_sim_note',
                  'Only your decision is saved. This will never send a post to Instagram.',
                )}
              </p>
            ) : (
              <label>
                {pending.kind === 'REVISE'
                  ? t(
                      'mp_new',
                      'New caption. Any previous approval will expire.',
                    )
                  : video
                    ? t('mp_second', 'Reel at second') + ' ' + pending.position
                    : t('mp_slide', 'Slide') + ' ' + (pending.position + 1)}
                {pending.kind === 'REVISE' &&
                  savedInput.current?.kind === 'REVISE' &&
                  savedInput.current.version !== p.version && (
                    <span className={s.latest}>
                      {t('mp_current', 'Current caption')} · {p.caption}
                    </span>
                  )}
                <textarea
                  autoFocus
                  required
                  maxLength={2200}
                  rows={pending.kind === 'REVISE' ? 8 : 4}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('mp_hint', 'Describe your suggestion…')}
                />
              </label>
            )}
            {(warning || changed || offline) && (
              <p role="alert" className={s.error}>
                {changed
                  ? t(
                      'mp_conflict',
                      'A new review was saved. Reopen the draft to continue.',
                    )
                  : warning ||
                    t('mp_problem', 'Unable to save. Check this draft.')}
              </p>
            )}
            <button
              className={s.primary}
              type="submit"
              disabled={
                busy ||
                !!changed ||
                offline ||
                failed ||
                (pending.kind !== 'APPROVAL' && !note.trim())
              }
            >
              <CheckmarkIcon size={18} />
              {busy
                ? t('mp_saving', 'Saving…')
                : pending.kind === 'APPROVAL'
                  ? simulate
                    ? t('mp_confirm_btn', 'Confirm review')
                    : t('mp_approve', 'Approve')
                  : t('mp_record', 'Save')}
            </button>
          </form>
        )}
      </dialog>
    </article>
  );
}
