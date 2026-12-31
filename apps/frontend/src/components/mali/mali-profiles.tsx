'use client';

import Link from 'next/link';
import { MenuItem } from '../new-layout/menu-item';
import { Skeleton } from '@gitroom/react/ui/skeleton';
import nav from './brand-switcher.module.css';
import { PanelsTopLeft, UsersRound, Workflow, MessagesSquare, Layers3, RefreshCw, SquareCheckBig, ShieldCheck, ChevronsUpDown, Camera } from 'lucide-react';
import { tabHeaders } from './workspace-picker';
import { Pick } from './studio/pick';
import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { selectedProfile } from '@gitroom/helpers/utils/custom.fetch.func';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

interface MaliProfile {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
}

type Member = { userId: string; role: string; user: { name: string | null; email: string } };

export const maliField = 'rounded-pqSm border border-pqBorder bg-pqInner px-3 py-2 text-pqText';
export const maliButton = 'rounded-pqSm bg-pqBrand px-4 py-2 font-semibold text-pqOnBrand disabled:opacity-50';

export async function maliResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const data = await response.json().catch((): null => null);
    throw new Error(typeof data?.message === 'string' ? data.message : `HTTP ${response.status}`);
  }
  return response.json();
}

function setProfile(id: string) {
  window.sessionStorage.setItem('maliActiveProfile', id);
}

function brandDestination({ pathname, search }: Location) {
  const section = pathname.split('/')[1];
  if (section === 'launches') {
    // Keep the view and date, never a post, customer, channel or modal from the old brand.
    const previous = new URLSearchParams(search);
    const next = new URLSearchParams();
    const display = previous.get('display');
    if (display && ['list', 'day', 'week', 'month'].includes(display)) {
      next.set('display', display);
    }
    for (const key of ['startDate', 'endDate', 'listDay']) {
      const value = previous.get(key);
      if (value && /^\d{4}-\d\d-\d\d(?:T[\d:.+-]+Z?)?$/.test(value)) next.set(key, value);
    }
    return next.size ? '/launches?' + next.toString() : '/launches';
  }
  if (section === 'marca') return pathname;
  if (section === 'stories') return '/stories';
  return ['automacoes', 'neuraltalk', 'analytics', 'channels', 'media', 'connections'].includes(section)
    ? '/' + section
    : '/perfis';
}

function useProfiles() {
  const fetch = useFetch();
  const user = useUser();
  const { maliCompatibility } = useVariables();
  return useSWR(maliCompatibility && user?.orgId ? ['/profiles', user.orgId] as const : null,
    async ([path]) => maliResponse<MaliProfile[]>(await fetch(path, tabHeaders())), { shouldRetryOnError: false });
}

function useActiveProfile() {
  const { data, error, mutate, isValidating } = useProfiles();
  const current =
    data?.find((profile) => profile.id === selectedProfile()) ||
    data?.find((profile) => profile.isDefault) ||
    data?.[0];
  return { data, current, error, mutate, isValidating };
}

export function MaliBrandSwitcher({
  collapsed,
  onExpand,
  children,
}: {
  collapsed: boolean;
  onExpand: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const { current, data, error, mutate, isValidating } = useActiveProfile();
  const field = useRef<HTMLDivElement>(null);
  const focusOnExpand = useRef(false);
  useEffect(() => {
    if (collapsed || !current || !focusOnExpand.current) return;
    focusOnExpand.current = false;
    const selector = field.current?.querySelector<HTMLElement>('[role="combobox"]')
      ?? field.current?.querySelector('select');
    selector?.focus();
  }, [collapsed, current]);
  const label = t('mali_active_profile', 'Active brand');
  const initials = current?.name.trim().split(/\s+/u).slice(0, 2)
    .map(word => Array.from(word)[0]).join('').toLocaleUpperCase();

  return (
    <div className={nav.switcher} data-keepdrawer="1" data-mali-switch="">
      <div className={nav.heading}>
        <span data-sbl="1" className="truncate">{label}</span>
        {children}
      </div>
      {!current && error && (
        <div role="alert" className="text-[12px] text-pqMuted">
          <p data-sbl="1" className="px-2">
            {t('mali_profiles_error', 'Could not load profiles.')}
          </p>
          <button
            type="button"
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-pqSm text-pqText hover:bg-pqHover"
            aria-label={t('try_again', 'Try again')}
            disabled={isValidating}
            onClick={() => {
              focusOnExpand.current = true;
              if (collapsed) onExpand();
              void mutate();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span data-sbl="1">{t('try_again', 'Try again')}</span>
          </button>
        </div>
      )}
      {!data && !error && <Skeleton className="h-[46px] w-full rounded-pqSm" />}
      {!error && data?.length === 0 && (
        <p data-sbl="1" className="px-2 text-[12px] text-pqMuted">
          {t('mali_create_profile_first', 'Create a profile to continue.')}
        </p>
      )}
      {current && data && (
        <>
          {collapsed && (
            <button
              type="button"
              className={nav.compact}
              aria-label={label + ' · ' + current.name}
              title={current.name}
              onClick={() => {
                focusOnExpand.current = true;
                onExpand();
              }}
            >
              {initials || <Layers3 size={18} aria-hidden="true" />}
            </button>
          )}
          <div ref={field} className={nav.profile} data-sbl="1">
            <span className={nav.monogram} aria-hidden="true">{initials}</span>
            <Pick
              compact
              label={label}
              options={data.map(({ id, name }) => ({ id, name }))}
              value={current.id}
              onChange={(id) => {
                if (id === current.id || !data.some(p => p.id === id)) return;
                setProfile(id);
                // A document navigation also resets the composer, selected channels and pagination.
                location.assign(brandDestination(location));
              }}
            />
            <ChevronsUpDown className={nav.chevron} size={15} aria-hidden="true" />
          </div>
        </>
      )}
      {process.env.NEXT_PUBLIC_MALI_STUDIO === 'true' && process.env.NEXT_PUBLIC_MALI_PRODUCTION !== 'true' && (
        <div data-sbh="1" className={nav.notice}>
          <ShieldCheck size={14} aria-hidden="true" className="shrink-0" />
          {t('mp_sandbox', 'Test only. Nothing will be published.')}
        </div>
      )}
    </div>
  );
}

export function MaliNavigation({ collapsed }: { collapsed: boolean }) {
  const t = useT();
  const { maliCompatibility } = useVariables();
  const { current } = useActiveProfile();
  if (!maliCompatibility) return null;
  const studio = process.env.NEXT_PUBLIC_MALI_STUDIO === 'true';
  const icon = { size: 18, strokeWidth: 1.7, 'aria-hidden': true };
  const approvalLink = (
    <MenuItem
      path="/piloto"
      label={t('mp_reviews', 'Approvals')}
      icon={<SquareCheckBig {...icon} />}
      collapsed={collapsed}
    />
  );
  if (process.env.NEXT_PUBLIC_MALI_PILOT === 'true') return approvalLink;
  return (
    <div className="flex shrink-0 flex-col gap-[1px]">
      {studio && (
        <MenuItem
          path="/marca/revisao"
          activePath="/marca"
          prefetch={false}
          label={t('ms_brand_management', 'Brand management')}
          icon={<PanelsTopLeft {...icon} />}
          collapsed={collapsed}
        />
      )}
      {studio && current && process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true' && (
        <MenuItem path="/stories" label="Instagram Stories" icon={<Camera {...icon} />} collapsed={collapsed} prefetch={false} />
      )}
      {studio && current && approvalLink}
      <MenuItem path="/perfis" label={t('mali_profiles', 'Profiles')} icon={<UsersRound {...icon} />} collapsed={collapsed} />
      <MenuItem path="/automacoes" label={t('automacoes', 'Automations')} icon={<Workflow {...icon} />} collapsed={collapsed} />
      <MenuItem path="/neuraltalk" label="NeuralTalk" icon={<MessagesSquare {...icon} />} collapsed={collapsed} />
    </div>
  );
}

export function MaliProfileGate({
  children,
  workspace = false,
  allowEmpty = false,
}: {
  children: ReactNode;
  workspace?: boolean;
  allowEmpty?: boolean;
}) {
  const t = useT();
  const { data, current, error, mutate, isValidating } = useActiveProfile();
  const [ready, setReady] = useState('');
  useEffect(() => {
    if (!current) return;
    const saved = selectedProfile();
    if (workspace && saved && saved !== current.id) {
      // Access changed. Do not open a different brand with an old deep link.
      window.sessionStorage.removeItem('maliActiveProfile');
      location.replace('/perfis');
      return;
    }
    if (workspace && ready && ready !== current.id) {
      location.replace(brandDestination(location));
      return;
    }
    setProfile(current.id);
    setReady(current.id);
    if (!workspace) return;
    // Back/Forward can restore a frozen document with the previous brand's data.
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && selectedProfile() !== current.id) location.reload();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [current, workspace, ready]);
  if (error) return (
    <div role="alert" className="p-6">
      <p>{t('mali_profiles_error', 'Could not load profiles.')}</p>
      <button type="button" className={maliField} disabled={isValidating} onClick={() => void mutate()}>
        {t('try_again', 'Try again')}
      </button>
    </div>
  );
  if (allowEmpty && data?.length === 0) return children;
  if (data?.length === 0) return <p className="p-6"><Link href="/perfis">{t('mali_create_profile_first', 'Create a profile to continue.')}</Link></p>;
  if (!current || ready !== current.id) return <p role="status" className="p-6">{t('loading', 'Loading…')}</p>;
  if (workspace) return children;
  return <div key={ready} className="flex min-h-0 flex-1 flex-col">{children}</div>;
}

export function MaliProfiles() {
  const fetch = useFetch();
  const user = useUser();
  const t = useT();
  const { data, error, mutate } = useProfiles();
  const admin = user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
  const [editing, setEditing] = useState<MaliProfile | null>();
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const { data: members, error: membersError, mutate: refreshMembers } = useSWR(
    selected ? ['/profiles/' + selected + '/members', user?.orgId] as const : null,
    async ([path]) => maliResponse<Member[]>(await fetch(path)), { shouldRetryOnError: false }
  );
  const { data: team } = useSWR(admin && selected ? ['/settings/team', user?.orgId] as const : null,
    async ([path]) => maliResponse<{users: {user: {id: string; name: string | null; email: string}}[]}>(await fetch(path)),
    { shouldRetryOnError: false });
  async function run(operation: () => Promise<unknown>) {
    setSaving(true);
    setStatus('');
    try { await operation(); setStatus(t('mali_saved', 'Saved.')); }
    catch (failure) { setStatus((failure as Error).message); }
    finally { setSaving(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      await maliResponse(await fetch(editing ? '/profiles/' + editing.id : '/profiles', {
        ...tabHeaders(),
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify({ name: String(form.get('name')).trim(), description: String(form.get('description')).trim() }),
      }));
      await mutate();
      setEditing(undefined);
    });
  }
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-6">
      <h1 className="font-display text-2xl font-semibold">{t('mali_profiles', 'Profiles')}</h1>
      {admin && process.env.NEXT_PUBLIC_MALI_STUDIO==='true'&&<Link href="/marca/equipe" className="flex min-h-11 items-center gap-2 self-start px-2 text-pqText"><UsersRound size={18}/>{t('ms_team_api_key','Team & API key')}</Link>}
      {admin && <button className={maliButton + ' self-start'} onClick={() => setEditing(null)}>{t('mali_new_profile', 'New profile')}</button>}
      {error && <p role="alert">{t('mali_profiles_error', 'Could not load profiles.')}</p>}
      {!data && !error && <p role="status">{t('loading', 'Loading…')}</p>}
      {data?.length === 0 && <p>{t('mali_no_profiles', 'No profiles available.')}</p>}
      <ul className="grid gap-2">
        {data?.map((profile) => <li key={profile.id} className="flex flex-wrap items-center gap-3 rounded-pqSm border border-pqBorder p-3">
          <div className="me-auto"><strong>{profile.name}</strong>{profile.description && <p>{profile.description}</p>}</div>
          <button className={maliField} onClick={() => { setProfile(profile.id); location.assign('/automacoes'); }}>{t('mali_select_profile', 'Use profile')}</button>
          <button className={maliField} onClick={() => setSelected(profile.id)}>{t('mali_members', 'Members')}</button>
          {admin && <button className={maliField} onClick={() => setEditing(profile)}>{t('edit', 'Edit')}</button>}
          {admin && !profile.isDefault && <button className={maliField} disabled={saving} onClick={() => {
            if (!confirm(t('mali_archive_profile', 'Archive this profile and its associated items?'))) return;
            void run(async () => {
              await maliResponse(await fetch('/profiles/' + profile.id, { method: 'DELETE' }));
              if (selected === profile.id) setSelected('');
              await mutate();
            });
          }}>{t('mali_archive', 'Archive')}</button>}
        </li>)}
      </ul>
      {editing !== undefined && (
        <form key={editing?.id || 'new'} className="grid gap-3" onSubmit={save}>
          <label className="grid gap-1">{t('name', 'Name')}<input className={maliField} name="name" required maxLength={120} defaultValue={editing?.name} /></label>
          <label className="grid gap-1">{t('description', 'Description')}<input className={maliField} name="description" maxLength={500} defaultValue={editing?.description || ''} /></label>
          <div className="flex gap-2"><button className={maliButton} disabled={saving}>{t('save', 'Save')}</button><button type="button" className={maliField} onClick={() => setEditing(undefined)}>{t('cancel', 'Cancel')}</button></div>
        </form>
      )}
      {selected && <section className="grid gap-2">
        <h2 className="font-semibold">{t('mali_members', 'Members')} · {data?.find((profile) => profile.id === selected)?.name}</h2>
        {membersError && <p role="alert">{t('mali_members_error', 'Could not load members.')}</p>}
        {members?.map((member) => <div className="flex flex-wrap items-center gap-2" key={member.userId}>
          <span>{member.user.name || member.user.email} · {member.role}</span>
          {admin && <button className={maliField} disabled={saving} onClick={() => {
            if (confirm(t('mali_confirm_remove_member', 'Remove this member from the profile?'))) {
              void run(async () => {
                await maliResponse(await fetch(`/profiles/${selected}/members/${member.userId}`, { method: 'DELETE' }));
                await refreshMembers();
              });
            }
          }}>{t('remove', 'Remove')}</button>}
        </div>)}
        {admin && !!team?.users.length && <form className="flex flex-wrap gap-2" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const form = { userId: data.get('userId'), role: data.get('role') };
          void run(async () => {
            await maliResponse(await fetch(`/profiles/${selected}/members`, { method: 'POST', body: JSON.stringify(form) }));
            await refreshMembers();
          });
        }}>
          <Pick name="userId" label={t('mali_members', 'Members')} options={team.users.map(({user})=>({id:user.id,name:user.name||user.email}))}/>
          <Pick name="role" label={t('role', 'Role')} options={['VIEWER','EDITOR','MANAGER','OWNER'].map(id=>({id,name:id}))}/>
          <button className={maliButton} disabled={saving}>{t('mali_save_member', 'Save member')}</button>
        </form>}
      </section>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
