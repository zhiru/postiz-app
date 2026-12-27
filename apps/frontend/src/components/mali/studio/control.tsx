'use client';
import { useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  UsersRound,
  ContactRound,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Link2,
  Unlink,
  UserRoundPlus,
  Plug,
  PlugZap,
  Pause,
  ArrowRightLeft,
  ChevronDown,
  X,
} from 'lucide-react';
import {
  Box,
  Button,
  Jump,
  CopyField,
  Ticket,
  Loading,
  Empty,
  useData,
  usePanel,
  s,
  when,
  roleName,
  labelOf,
  num,
  type Shared,
  type Channel,
} from './common';
import { Pick } from './pick';

type Account = {
  id: string;
  group: string;
  name: string;
  network: string;
  used: boolean;
  channel: string | null;
};
type Invite = {
  id: string;
  kind: string;
  email: string;
  role: string;
  account: string;
  createdAt: string;
  revokedAt?: string;
  acceptedAt?: string;
  expiresAt: string;
};
type Control = {
  reader?: boolean;
  invites: Invite[];
  admin: boolean;
  hasKey: boolean;
  profiles: { id: string; name: string }[];
  zernio: boolean;
  accounts: Account[];
};

function History({
  data,
  kind,
  close,
}: {
  data: Control;
  kind: string;
  close: (id: string) => void;
}) {
  const t = useT(),
    { run } = usePanel();
  const invites = data.invites.filter((v) => v.kind === kind);
  return (
    <Box
      title={t('ms_invitation_history', 'Invitation history')}
      aside={<span className={s.tag}>{invites.length}</span>}
    >
      {!invites.length && (
        <p>{t('ms_no_invitations_yet', 'No invitations yet.')}</p>
      )}
      {invites.map((v) => {
        const state = v.acceptedAt
          ? t('ms_accepted', 'Accepted')
          : v.revokedAt
            ? t('ms_revoked', 'Revoked')
            : Date.parse(v.expiresAt) <= Date.now()
              ? t('ms_expired', 'Expired')
              : '';
        return (
          <article key={v.id} className={s.line}>
            <div className={s.between}>
              <strong>
                {v.kind === 'member'
                  ? v.email + ' · ' + roleName(v.role)
                  : data.accounts.find((a) => a.id === v.account)?.name}
              </strong>
              <span className={v.acceptedAt ? s.good : s.tag}>
                {state || t('ms_pending', 'Pending')}
              </span>
            </div>
            <div className={s.between}>
              <small>
                {when(v.createdAt)} · {t('ms_valid_until', 'Valid until')}{' '}
                {when(v.expiresAt)}
              </small>
              {!state && (
                <Button
                  icon={Unlink}
                  tone="danger"
                  onClick={async () => {
                    if (
                      window.confirm(
                        t(
                          'ms_revoke_this_invitation',
                          'Revoke this invitation?',
                        ),
                      ) &&
                      (await run(
                        'control',
                        { action: 'revoke', id: v.id },
                        t('ms_access_revoked', 'Access revoked'),
                      ))
                    )
                      close(v.id);
                  }}
                >
                  {t('ms_revoke', 'Revoke')}
                </Button>
              )}
            </div>
          </article>
        );
      })}
    </Box>
  );
}
export function Team() {
  const t = useT(),
    { run, notice, home } = usePanel();
  const control = useData<Control>('control');
  const [link, ticket] = useState<Shared>(),
    [key, setKey] = useState(''),
    [renew, show] = useState(false),
    [role, setRole] = useState('VIEWER');
  if (!control.data || control.error)
    return (
      <Loading error={control.error} retry={() => void control.mutate()} />
    );
  const data = control.data;
  return (
    <>
      <div className={s.columns}>
        <Box
          title={t('ms_invite_team_member', 'Invite team member')}
          icon={UserRoundPlus}
        >
          <p>
            {t(
              'ms_the_invitation_simulates_membership_in_this_profile_no_ema',
              'The invitation simulates membership in this profile. No email is sent and no login is created.',
            )}
          </p>
          <form
            className={s.form}
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const result = await run<Shared>('control', {
                action: 'invite',
                role,
                email: String(fields.get('email') || '').trim(),
                days: Number(fields.get('days')),
              });
              if (result) ticket(result);
            }}
          >
            <label>
              {t('ms_test_email', 'Test email')}
              <input
                type="email"
                name="email"
                required
                maxLength={254}
                placeholder="pessoa@example.test"
                autoComplete="off"
              />
            </label>
            <small>
              {t(
                'ms_use_only_addresses_ending_in_example_test',
                'Use only addresses ending in @example.test.',
              )}
            </small>
            <Pick
              label={t('ms_profile_access', 'Profile access')}
              value={role}
              onChange={setRole}
              options={['VIEWER', 'EDITOR', 'MANAGER'].map((id) => ({
                id,
                name: roleName(id),
              }))}
            />
            <label>
              {t('ms_expires_in_days', 'Expires in days')}
              <input
                name="days"
                required
                type="number"
                min={1}
                max={365}
                defaultValue={7}
              />
            </label>
            <Button type="submit" icon={Link2} tone="primary">
              {t('ms_create_invitation', 'Create invitation')}
            </Button>
          </form>
          {link && <Ticket item={link} close={() => ticket(undefined)} />}
          <Jump href="/perfis" icon={UsersRound}>
            {t('ms_manage_profile_members', 'Manage profile members')}
          </Jump>
        </Box>
        {data.admin && (
          <Box
            title={t('ms_profile_api_key', 'Profile API key')}
            icon={KeyRound}
          >
            <p>
              {home.profile.name} ·{' '}
              {data.hasKey
                ? t('ms_key_configured', 'Key configured')
                : t('ms_no_key_yet', 'No key yet')}
            </p>
            <p>
              {t(
                'ms_rotating_the_key_immediately_invalidates_the_previous_test',
                'Rotating the key immediately invalidates the previous test key for this profile.',
              )}
            </p>
            {!renew && (
              <Button icon={RotateCcw} onClick={() => show(true)}>
                {data.hasKey
                  ? t('ms_rotate_key', 'Rotate key')
                  : t('ms_create_key', 'Create key')}
              </Button>
            )}
            {renew && (
              <form
                className={s.form}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const confirmation = new FormData(e.currentTarget).get(
                    'confirmation',
                  );
                  const result = await run<{ key: string }>('control', {
                    action: 'rotate',
                    confirmation,
                  });
                  if (result) {
                    setKey(result.key);
                    show(false);
                  }
                }}
              >
                <label>
                  {t('ms_type_renovar_to_confirm', 'Type RENOVAR to confirm')}
                  <input
                    name="confirmation"
                    autoComplete="off"
                    required
                    pattern="RENOVAR"
                  />
                </label>
                <div className={s.actions}>
                  <Button type="submit" icon={RotateCcw} tone="danger">
                    {t('ms_confirm_rotation', 'Confirm rotation')}
                  </Button>
                  <Button icon={X} onClick={() => show(false)}>
                    {t('ms_cancel', 'Cancel')}
                  </Button>
                </div>
              </form>
            )}
            {key && (
              <div className={s.highlight}>
                <p>
                  {t(
                    'ms_copy_it_now_it_will_not_be_displayed_again',
                    'Copy it now. It will not be displayed again.',
                  )}
                </p>
                <CopyField
                  secret
                  label={t('ms_new_key', 'New key')}
                  value={key}
                />
                <Button icon={X} onClick={() => setKey('')}>
                  {t('ms_hide', 'Hide')}
                </Button>
              </div>
            )}
            {data.hasKey && (
              <form
                className={s.form}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const result = await run<{ valid: boolean }>('control', {
                    action: 'check-key',
                    key: new FormData(form).get('key'),
                  });
                  form.reset();
                  if (result)
                    notice(
                      result.valid
                        ? t(
                            'ms_key_verified_in_this_profile',
                            'Key verified in this profile',
                          )
                        : t(
                            'ms_invalid_key_for_this_profile',
                            'Invalid key for this profile',
                          ),
                      !result.valid,
                    );
                }}
              >
                <label>
                  {t('ms_verify_a_test_key', 'Verify a test key')}
                  <input
                    name="key"
                    type="password"
                    autoComplete="off"
                    maxLength={300}
                    required
                  />
                </label>
                <Button icon={ShieldCheck} type="submit">
                  {t('ms_verify_key', 'Verify key')}
                </Button>
              </form>
            )}
          </Box>
        )}
      </div>
      <History
        data={data}
        kind="member"
        close={(id) => {
          if (link?.id === id) ticket(undefined);
        }}
      />
    </>
  );
}

type AccountRead = {
  state:
    | 'ok'
    | 'setup'
    | 'reconnect'
    | 'mismatch'
    | 'wait'
    | 'approval'
    | 'forbidden'
    | 'credit'
    | 'insufficient'
    | 'unavailable';
  publications?: number;
  audience?: number;
  latest?: string;
  checkedAt?: string;
};

function AccountReading({ c }: { c: Channel }) {
  const t = useT(),
    { run } = usePanel();
  const [reading, setReading] = useState<AccountRead>();
  const [waiting, wait] = useState(false);
  const paid = reading?.state === 'credit';
  const message = {
    ok: t('ms_read_ok', 'Read access confirmed'),
    setup: t(
      'ms_read_setup',
      'Account verified. Profile or location selection is pending.',
    ),
    reconnect: t(
      'ms_read_expired',
      'Access expired. Authorize this account separately for testing.',
    ),
    forbidden: t('ms_read_denied', 'The provider did not allow this read.'),
    mismatch: t(
      'ms_read_mismatch',
      'The provider returned a different account.',
    ),
    approval: t('ms_google_project_approval', 'Google Business Profile API quota is zero. Request access for this project in Google Cloud.'),
    wait: t('ms_read_quota', 'The provider limits requests. Try again later.'),
    unavailable: t('ms_read_error', 'No response. Try again later.'),
    credit: t(
      'ms_read_paid',
      'The provider charges for account lookups. No credits used.',
    ),
    insufficient: t('ms_read_funds', 'No credits available for this lookup.'),
  };
  async function checkAccount() {
    if (
      paid &&
      !window.confirm(
        t(
          'ms_read_paid_confirm',
          'Use existing API credits to check this account once?',
        ),
      )
    )
      return;
    wait(true);
    try {
      const data = await run<AccountRead>('control', {
        action: 'inspect-account',
        id: c.id,
        ...(paid ? { allowCost: true } : {}),
      });
      setReading(data || { state: 'unavailable' });
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div role="status" aria-live="polite">
        {reading && (
          <>
            <div className={s.between}>
              <strong>{message[reading.state]}</strong>
              {reading.checkedAt && <small>{when(reading.checkedAt)}</small>}
            </div>
            {reading.state === 'ok' && (
              <div className={s.row}>
                {reading.publications != null && (
                  <small>
                    {t('ms_read_posts', 'Publications')} ·{' '}
                    {num(reading.publications)}
                  </small>
                )}
                {reading.audience != null && (
                  <small>
                    {t('ms_read_audience', 'Followers or subscribers')} ·{' '}
                    {num(reading.audience)}
                  </small>
                )}
                {reading.latest && (
                  <small>
                    {t('ms_read_last', 'Latest publication')} ·{' '}
                    {when(reading.latest)}
                  </small>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <div className={s.actions}>
        <Button
          icon={ShieldCheck}
          disabled={waiting}
          aria-busy={waiting}
          onClick={checkAccount}
        >
          {waiting
            ? t('ms_read_live', 'Reading account…')
            : paid
              ? t('ms_read_paid_action', 'Use credits to check')
              : t('ms_read_now', 'Check account')}
        </Button>
      </div>
    </>
  );
}

function ChannelActions({ c, data }: { c: Channel; data: Control }) {
  const t = useT(),
    { home, run } = usePanel();
  const [dest, setDest] = useState('');
  const choices = data.profiles.filter((p) => p.id !== home.profile.id);
  const owned = data.accounts.some((a) => a.channel === c.id);
  const live = data.reader && !owned;
  return (
    <article className={s.line}>
      <div className={s.between}>
        <strong>
          {live ? labelOf(c).replace(/ · Simulação$/, '') : labelOf(c)}
        </strong>
        {live ? (
          <span className={s.tag}>{t('ms_read_access', 'Read only')}</span>
        ) : (
          <span className={c.disabled || c.refreshNeeded ? s.warning : s.good}>
            {c.disabled
              ? t('ms_paused', 'Paused')
              : c.refreshNeeded
                ? t('ms_review_connection', 'Review connection')
                : t('ms_active', 'Active')}
          </span>
        )}
      </div>
      <p>
        {[c.providerIdentifier, c.profile && '@' + c.profile.replace(/^@/, '')]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {live ? (
        <>
          <AccountReading c={c} />
          {home.canReconnect &&
            ['instagram', 'youtube', 'gmb', 'x'].includes(c.providerIdentifier) && (
              <form
                action={'/reconectar/' + encodeURIComponent(home.profile.id) + '/' + encodeURIComponent(c.id)}
                method="post"
              >
                <Button type="submit" icon={PlugZap}>
                  {t('ms_prepare_new_connection', 'Review reconnection')}
                </Button>
              </form>
            )}
        </>
      ) : owned ? (
        <div className={s.actions}>
          <Button
            icon={c.disabled ? PlugZap : Pause}
            onClick={async () => {
              if (
                !c.disabled &&
                !window.confirm(
                  t(
                    'ms_pause_this_simulated_channel',
                    'Pause this simulated channel?',
                  ),
                )
              )
                return;
              await run(
                'control',
                { action: c.disabled ? 'restore' : 'disconnect', id: c.id },
                c.disabled
                  ? t('ms_connection_restored', 'Connection restored')
                  : t('ms_connection_paused', 'Connection paused'),
              );
            }}
          >
            {c.disabled
              ? t('ms_reconnect', 'Reconnect')
              : t('ms_pause_connection', 'Pause connection')}
          </Button>
          <Jump href="/marca/status">{t('ms_view_health', 'View health')}</Jump>
        </div>
      ) : (
        <p>
          {t(
            'ms_channel_managed_by_its_original_integration',
            'Channel managed by its original integration.',
          )}
        </p>
      )}
      {owned && (
        <details>
          <summary>
            {t('ms_transfer_to_another_profile', 'Transfer to another profile')}
            <ChevronDown />
          </summary>
          <div className={s.form}>
            <small>
              {t(
                'ms_only_new_channels_with_no_history_rule_automation_or_open_',
                'Only new channels with no history, rule, automation or open incident can be transferred.',
              )}
            </small>
            {choices.length ? (
              <>
                <Pick
                  label={t('ms_target_profile', 'Target profile')}
                  options={[
                    {
                      id: '',
                      name: t('ms_choose_a_profile', 'Choose a profile'),
                    },
                    ...choices,
                  ]}
                  value={dest}
                  onChange={setDest}
                />
                <div>
                  <Button
                    icon={ArrowRightLeft}
                    disabled={!dest}
                    onClick={async () => {
                      if (
                        window.confirm(
                          t(
                            'ms_transfer_this_channel',
                            'Transfer this channel?',
                          ) +
                            ' ' +
                            labelOf(c) +
                            ' · ' +
                            choices.find((p) => p.id === dest)?.name,
                        )
                      )
                        await run(
                          'control',
                          { action: 'move', id: c.id, target: dest },
                          t('ms_channel_transferred', 'Channel transferred'),
                        );
                    }}
                  >
                    {t('ms_transfer_channel', 'Transfer channel')}
                  </Button>
                </div>
              </>
            ) : (
              <Jump href="/perfis" icon={ContactRound}>
                {t('ms_add_another_profile', 'Add another profile')}
              </Jump>
            )}
          </div>
        </details>
      )}
    </article>
  );
}
export function Channels() {
  const t = useT(),
    { home, run } = usePanel(),
    control = useData<Control>('control');
  const [group, select] = useState(''),
    [account, pick] = useState(''),
    [link, ticket] = useState<Shared>();
  if (!control.data || control.error)
    return (
      <Loading error={control.error} retry={() => void control.mutate()} />
    );
  const data = control.data;
  const groups = Array.from(new Set(data.accounts.map((v) => v.group)));
  const current = group || groups[0];
  const choices = data.accounts.filter((a) => a.group === current);
  const active =
    choices.find((c) => c.id === account) ||
    choices.find((c) => !c.used) ||
    choices[0];
  const channelList = (
    <Box
      title={t('ms_channels_for_this_brand', 'Channels for this brand')}
      aside={
        <Jump href="/channels">
          {t('ms_channel_settings', 'Channel settings')}
        </Jump>
      }
    >
      {data.reader && (
        <p>
          {t(
            'ms_read_intro',
            'Check real account data without publishing. The result shows when the account was checked.',
          )}
        </p>
      )}
      {home.channels.map((c) => (
        <ChannelActions key={c.id} data={data} c={c} />
      ))}
      {!home.channels.length && (
        <p>{t('ms_no_connected_channels', 'No connected channels.')}</p>
      )}
    </Box>
  );
  return (
    <>
      {data.reader && channelList}
      <Box title={t('ms_zernio_directory', 'Zernio directory')} icon={Plug}>
        <p>
          {t(
            'ms_choose_a_fictitious_profile_and_account_connect_directly_o',
            'Choose a fictitious profile and account. Connect directly or invite the person who manages the channel.',
          )}
        </p>
        {!data.zernio ? (
          <Empty>
            {t(
              'ms_first_save_a_zernio_test_credential_for_this_brand',
              'First save a Zernio test credential for this brand.',
            )}
            <Jump href="/marca/credenciais?tipo=ZERNIO" icon={KeyRound}>
              {t('ms_set_up_zernio', 'Set up Zernio')}
            </Jump>
          </Empty>
        ) : (
          <>
            <div className={s.columns}>
              <Pick
                label={t('ms_zernio_profile', 'Zernio profile')}
                options={groups.map((name) => ({ id: name, name }))}
                value={current}
                onChange={(group) => {
                  select(group);
                  pick('');
                }}
              />
              <Pick
                label={t('ms_account', 'Account')}
                options={choices.map((a) => ({
                  id: a.id,
                  name:
                    a.name + (a.used ? ' · ' + t('ms_in_use', 'In use') : ''),
                }))}
                value={active?.id}
                onChange={pick}
              />
            </div>
            <div className={s.actions}>
              <Button
                icon={PlugZap}
                tone="primary"
                disabled={!active || active.used}
                onClick={() =>
                  run(
                    'control',
                    { action: 'connect', account: active.id },
                    t('ms_test_channel_connected', 'Test channel connected'),
                  )
                }
              >
                {t('ms_connect_account', 'Connect account')}
              </Button>
              <Button
                icon={UserRoundPlus}
                disabled={!active || active.used}
                onClick={async () => {
                  const r = await run<Shared>('control', {
                    action: 'request',
                    account: active.id,
                  });
                  if (r) ticket(r);
                }}
              >
                {t('ms_invite_to_connect', 'Invite to connect')}
              </Button>
            </div>
            {link && <Ticket item={link} close={() => ticket(undefined)} />}
          </>
        )}
      </Box>
      {!data.reader && channelList}
      <History
        data={data}
        kind="channel"
        close={(id) => {
          if (link?.id === id) ticket(undefined);
        }}
      />
    </>
  );
}
