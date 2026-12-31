'use client';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react';
import useSWR, { useSWRConfig } from 'swr';
import Link from 'next/link';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { Skeleton } from '@gitroom/react/ui/skeleton';
import { Spinner } from '@gitroom/react/ui/spinner';
import {
  Copy,
  RotateCw,
  X,
  ShieldCheck,
  AlertCircle,
  ArrowUpRight,
  type LucideIcon,
} from 'lucide-react';
import s from './studio.module.css';

export { s };
export type Channel = {
  id: string;
  name: string;
  customName: string | null;
  providerIdentifier: string;
  profile: string | null;
  disabled: boolean;
  refreshNeeded: boolean;
  postsSyncCompletedAt: string | null;
  postsSyncLastSuccessAt: string | null;
  postsSyncLastError: string | null;
};
export type Home = {
  automaticReviews?: boolean;
  canReconnect?: boolean;
  profile: { id: string; name: string };
  channels: Channel[];
  role: string;
};
export type Shared = {
  code: string;
  path: string;
  expiresAt: string;
  id: string;
};
export type Published = {
  id: string;
  caption: string;
  date: string;
  channel: string;
  channelId: string;
  format: string;
  imported: boolean;
  removed: boolean;
  canRemove: boolean;
  media?: { path: string | null; alt: string; video: boolean }[];
};
export const labelOf = (c: Channel) => c.customName || c.name;
export const num = (n: number) =>
  n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
export const when = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '—';
export const day = (d: Date) =>
  new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(d);
export const plain = (raw: string) =>
  (raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .trim();
export const formatName = (v: string) =>
  (
    ({
      post: 'Post',
      carousel: 'Carrossel',
      reel: 'Reel',
      story: 'Story',
    }) as Record<string, string>
  )[v] || v;
export const roleName = (v: string) =>
  (
    ({
      OWNER: 'Proprietário',
      MANAGER: 'Gerente',
      EDITOR: 'Editor',
      VIEWER: 'Leitor',
    }) as Record<string, string>
  )[v] || v;
export const params = (values: Record<string, string>) =>
  new URLSearchParams(
    Object.entries(values).filter(([, v]) => v !== ''),
  ).toString();
export const errors = (e: unknown) =>
  e instanceof Error ? e.message : 'Não foi possível concluir.';
export async function check(response: Response) {
  if (response?.ok) return response;
  const body = await response
    ?.clone()
    .json()
    .catch((): null => null);
  const message = Array.isArray(body?.message)
    ? body.message.join(' ')
    : body?.message;
  throw new Error(
    typeof message === 'string' && message !== 'Forbidden resource'
      ? message
      : response?.status === 403
        ? 'Seu acesso não permite esta ação.'
        : response?.status === 401
          ? 'Entre novamente para continuar.'
          : 'Não foi possível concluir. Confira a conexão e tente de novo.',
  );
}
export function useData<T>(path: string | null) {
  const fetch = useFetch(),
    user = useUser();
  const profile =
    typeof window === 'undefined'
      ? ''
      : sessionStorage.getItem('maliActiveProfile');
  return useSWR<T, Error>(
    path && user?.orgId && profile
      ? (['studio', user.orgId, profile, path] as const)
      : null,
    async ([, , , url]: readonly string[]) =>
      (await check(await fetch('/studio/' + url))).json(),
    { shouldRetryOnError: false, revalidateOnFocus: true },
  );
}
type Run = <R = unknown>(
  path: string,
  body: object,
  notice?: string,
  method?: 'POST' | 'PUT',
) => Promise<R | undefined>;
type Operation = {
  home: Home;
  manager: boolean;
  edit: boolean;
  busy: boolean;
  run: Run;
  notice: (text: string, bad?: boolean) => void;
  refresh: () => Promise<void>;
};
const Context = createContext<Operation | null>(null);
export function usePanel() {
  const panel = useContext(Context);
  if (!panel) throw new Error('Studio required');
  return panel;
}
export function Actions({
  home,
  children,
}: {
  home: Home;
  children: ReactNode;
}) {
  const t = useT(),
    fetch = useFetch(),
    { mutate } = useSWRConfig();
  const lock = useRef(false),
    [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean }>();
  useEffect(() => {
    if (!msg || msg.bad || busy) return;
    const timer = window.setTimeout(() => setMsg(undefined), 5500);
    return () => window.clearTimeout(timer);
  }, [msg, busy]);
  const notice = (text: string, bad = false) => setMsg({ text, bad });
  const refresh = async () => {
    await mutate(
      (k) => Array.isArray(k) && k[0] === 'studio' && k[2] === home.profile.id,
      undefined,
      { revalidate: true, populateCache: false },
    );
  };
  const run: Run = async (path, body, success, method = 'POST') => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMsg(undefined);
    try {
      const response = await check(
        await fetch('/studio/' + path, { method, body: JSON.stringify(body) }),
      );
      const data = await response.json();
      if (success) notice(success);
      if (
        !['search', 'check-key', 'models', 'inspect-account', 'preview-page', 'analyze-brand'].includes(
          (body as { action?: string }).action || '',
        )
      )
        void refresh().catch(() =>
          notice(
            t(
              'ms_refresh_the_page_to_check_your_changes',
              'Refresh the page to check your changes.',
            ),
            true,
          ),
        );
      return data;
    } catch (e) {
      notice(errors(e), true);
      return;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const manager = ['OWNER', 'MANAGER'].includes(home.role);
  return (
    <Context.Provider
      value={{
        home,
        manager,
        edit: home.role !== 'VIEWER',
        busy,
        run,
        notice,
        refresh,
      }}
    >
      {children}
      {(msg?.text || busy) && (
        <div className={s.notification} data-error={msg?.bad || undefined}>
          {busy ? (
            <Spinner label={t('ms_saving', 'Saving')} />
          ) : msg?.bad ? (
            <AlertCircle />
          ) : (
            <ShieldCheck />
          )}
          <span role={msg?.bad ? 'alert' : 'status'}>
            {msg?.text || t('ms_please_wait', 'Please wait…')}
          </span>
          {!busy && (
            <button
              type="button"
              onClick={() => setMsg(undefined)}
              aria-label={t('ms_close_notice', 'Close notice')}
            >
              <X />
            </button>
          )}
        </div>
      )}
    </Context.Provider>
  );
}
export function Loading({
  error,
  retry,
}: {
  error?: Error;
  retry?: () => void;
}) {
  const t = useT();
  return error ? (
    <div role="alert" className={s.box}>
      <p>{errors(error)}</p>
      {retry && (
        <button type="button" onClick={retry}>
          <RotateCw />
          {t('ms_try_again', 'Try again')}
        </button>
      )}
    </div>
  ) : (
    <div
      role="status"
      aria-label={t('ms_loading', 'Loading…')}
      className={s.stack}
    >
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-44 w-full" />
    </div>
  );
}
export function Button({
  icon: Icon,
  children,
  tone,
  disabled,
  ...opts
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  tone?: 'primary' | 'danger' | 'subtle';
}) {
  const { busy } = usePanel();
  return (
    <button
      type="button"
      data-tone={tone}
      disabled={busy || disabled}
      {...opts}
    >
      <Icon aria-hidden="true" />
      {children}
    </button>
  );
}
export function Jump({
  href,
  children,
  icon: Icon = ArrowUpRight,
}: {
  href: string;
  children: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <Link href={href} className={s.jump}>
      <Icon aria-hidden="true" />
      {children}
    </Link>
  );
}
export function Box({
  children,
  title,
  aside,
  icon: Icon,
}: {
  children: ReactNode;
  title?: string;
  aside?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <section className={s.box}>
      {title && (
        <div className={s.between}>
          <h3>
            {Icon && <Icon />}
            {title}
          </h3>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className={s.empty}>{children}</div>;
}
export function CopyField({
  label,
  value,
  secret = false,
}: {
  label: string;
  value: string;
  secret?: boolean;
}) {
  const t = useT();
  const { notice } = usePanel();
  const field = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      notice(t('ms_copied', 'Copied') + ' · ' + label);
    } catch {
      field.current?.select();
      notice(
        t(
          'ms_select_and_copy_the_field_manually',
          'Select and copy the field manually.',
        ),
        true,
      );
    }
  }
  return (
    <div>
      <label>
        {label}
        <input
          ref={field}
          readOnly
          value={value}
          autoComplete="off"
          type={secret ? 'password' : 'text'}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <Button icon={Copy} tone="subtle" onClick={copy}>
        {t('ms_copy', 'Copy')} {label.toLocaleLowerCase()}
      </Button>
    </div>
  );
}
export function Ticket({ item, close }: { item: Shared; close: () => void }) {
  const t = useT();
  return (
    <div className={s.highlight}>
      <div className={s.between}>
        <strong>{t('ms_private_invitation', 'Private invitation')}</strong>
        <Button icon={X} aria-label={t('ms_close', 'Close')} onClick={close} />
      </div>
      <p>
        {t(
          'ms_copy_both_fields_now_and_share_them_separately_the_code_is',
          'Copy both fields now and share them separately. The code is only shown once.',
        )}
      </p>
      <CopyField
        label={t('ms_link', 'Link')}
        value={location.origin + item.path}
      />
      <CopyField
        secret
        label={t('ms_access_code', 'Access code')}
        value={item.code}
      />
      {/^\/(?:revisao|convite)\/[a-f0-9-]{36}$/.test(item.path) && (
        <a
          href={item.path}
          target="_blank"
          rel="noopener noreferrer"
          className={s.jump}
        >
          <ArrowUpRight aria-hidden="true" />
          {t('open_link', 'Open link')}
        </a>
      )}
      <small>
        {t('ms_valid_until', 'Valid until')} {when(item.expiresAt)} · Brasília
      </small>
    </div>
  );
}
