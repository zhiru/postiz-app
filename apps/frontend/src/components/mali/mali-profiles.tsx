'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelsTopLeft, UsersRound, Workflow, MessagesSquare } from 'lucide-react';
import { Pick } from './studio/pick';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import useSWR from 'swr';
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

const selectedProfile = () => typeof window === 'undefined' ? null :
  window.sessionStorage.getItem('maliActiveProfile');

function setProfile(id: string) {
  window.sessionStorage.setItem('maliActiveProfile', id);
}

function useProfiles() {
  const fetch = useFetch();
  const user = useUser();
  const { maliCompatibility } = useVariables();
  return useSWR(maliCompatibility && user?.orgId ? ['/profiles', user.orgId] as const : null,
    async ([path]) => maliResponse<MaliProfile[]>(await fetch(path)), { shouldRetryOnError: false });
}

export function MaliNavigation({ collapsed }: { collapsed: boolean }) {
  const pathname=usePathname();
  const area=pathname?.split('/')[1]||'';
  const t = useT();
  const { maliCompatibility } = useVariables();
  const { data } = useProfiles();
  const current = data?.find((profile) => profile.id === selectedProfile()) || data?.find((profile) => profile.isDefault) || data?.[0];
  if (!maliCompatibility) return null;
  const studio = process.env.NEXT_PUBLIC_MALI_STUDIO === 'true';
  const approvalLink = (
    <Link href="/piloto" aria-current={area==='piloto'?'page':undefined} aria-label={t('mp_reviews', 'Approvals')}
      className="flex min-h-11 items-center gap-2 rounded-pqSm px-2 py-2 text-[13px] font-medium text-pqText hover:bg-pqPop">
      <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 11v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10 M8 11l4 4 9-11"/>
      </svg>
      {!collapsed && t('mp_reviews', 'Approvals')}
    </Link>
  );
  if (process.env.NEXT_PUBLIC_MALI_PILOT === 'true') return approvalLink;
  const icons = {P: UsersRound, A: Workflow, N: MessagesSquare};
  const links = [['/perfis', t('mali_profiles', 'Profiles'), 'P'],
    ['/automacoes', t('automacoes', 'Automations'), 'A'], ['/neuraltalk', 'NeuralTalk', 'N']] as const;
  return (
    <div className="flex shrink-0 flex-col gap-1 pt-2">
      {studio && !collapsed && (
        <div className="px-2 text-[12px] font-medium text-pqText">
          {t('mp_sandbox', 'Test only. Nothing will be published.')}
        </div>
      )}
      {studio && (
        <Link href="/marca/revisao" prefetch={false} aria-current={area==='marca'?'page':undefined} aria-label={t('ms_brand_management', 'Brand management')}
          className={'flex min-h-11 items-center gap-2 rounded-pqSm px-2 py-2 text-[13px] font-semibold text-pqText '+(area==='marca'?'bg-pqBrandSoft':'hover:bg-pqPop')}>
          <PanelsTopLeft size={19} aria-hidden="true" className="shrink-0" />
          {!collapsed && t('ms_brand_management', 'Brand management')}
        </Link>
      )}
      {studio && current?.isDefault && approvalLink}
      {studio && (
        <a href="/comparativo/" aria-label={t('ms_initial_comparison', 'Initial comparison')}
          className="flex min-h-11 items-center gap-2 rounded-pqSm px-2 py-2 text-[13px] font-medium text-pqText hover:bg-pqPop">
          <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M12 4v16M6 9h3m6 0h3M6 13h2m7 0h3" />
          </svg>
          {!collapsed && t('ms_initial_comparison', 'Initial comparison')}
        </a>
      )}
      {!collapsed && current && (
        <Pick compact label={t('mali_active_profile', 'Active profile')}
          options={(data||[]).map(({id,name})=>({id,name}))} value={current.id}
          onChange={id=>{
            setProfile(id);
            const section = location.pathname.split('/')[1];
            location.assign(section==='marca'?location.pathname:['automacoes', 'neuraltalk'].includes(section) ? '/' + section : '/perfis');
          }}/>
      )}
      {links.map(([href, label, short]) => {const Icon=icons[short];return (
        <Link key={href} href={href} aria-current={area===href.slice(1)?'page':undefined} title={label} aria-label={label}
          className="flex min-h-11 items-center gap-2 rounded-pqSm px-2 py-2 text-[13px] text-pqText hover:bg-pqPop">
          <Icon size={19} aria-hidden="true" className="shrink-0"/>{!collapsed && label}
        </Link>
      );})}
    </div>
  );
}

export function MaliProfileGate({ children }: { children: ReactNode }) {
  const t = useT();
  const { data, error } = useProfiles();
  const [ready, setReady] = useState('');
  const current = data?.find((profile) => profile.id === selectedProfile()) ||
    data?.find((profile) => profile.isDefault) || data?.[0];
  useEffect(() => {
    if (!current) return;
    setProfile(current.id);
    setReady(current.id);
  }, [current]);
  if (error) return <p role="alert" className="p-6">{t('mali_profiles_error', 'Could not load profiles.')}</p>;
  if (data?.length === 0) return <p className="p-6"><Link href="/perfis">{t('mali_create_profile_first', 'Create a profile to continue.')}</Link></p>;
  if (!current || ready !== current.id) return <p role="status" className="p-6">{t('loading', 'Loading…')}</p>;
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
