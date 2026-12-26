'use client';

import { FormEvent, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { maliButton, maliField, maliResponse } from './mali-profiles';
import { Pick } from './studio/pick';
import { selectedProfile } from '@gitroom/helpers/utils/custom.fetch.func';
import { Paperclip, Send, X } from 'lucide-react';

const root = '/integrations/neuraltalk';
type Choice = { id: string; name: string };
type Destination = Choice & { kind: 'contact' | 'group' };
type Publication = { id: string; content: string; publishDate: string; state: string; error?: string };

function useNeuralTalk<T>(path: string | null, refreshInterval?: number) {
  const fetch = useFetch();
  const brand = selectedProfile();
  return useSWR(path && brand ? [brand, root + path] : null, async ([profile, url]) => {
    if (selectedProfile() !== profile) throw new Error('Profile changed');
    return maliResponse<T>(await fetch(url));
  },
    { refreshInterval, shouldRetryOnError: false });
}

export function NeuralTalkPublication() {
  const fetch = useFetch();
  const t = useT();
  const { neuralTalkSimulation, language } = useVariables();
  const studio = process.env.NEXT_PUBLIC_MALI_PRODUCTION === 'true';
  const live = studio && !neuralTalkSimulation;
  const [files, setFiles] = useState<string[]>([]);
  const { data: channels, error: channelsError, mutate: refreshChannels } = useNeuralTalk<Choice[]>('/channels');
  const { data: history, error: historyError, mutate: refreshHistory } = useNeuralTalk<Publication[]>('/history', 3000);
  const { data: media } = useNeuralTalk<Choice[]>('/media');
  const [channel, setChannel] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<Destination[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<Choice[]>([]);
  const [inboxes, setInboxes] = useState<(Choice & { available: boolean })[]>([]);
  const [account, setAccount] = useState('');
  const [connectVisible, showConnect] = useState(false);
  const request = useRef<{ id: string; signature: string } | null>(null);
  const credentials = useRef<{ baseUrl: string; apiToken: string } | null>(null);
  const channelId = channels?.some(({ id }) => id === channel) ? channel : channels?.[0]?.id;
  const { data: results, error: destinationsError } = useNeuralTalk<{ items: Destination[]; hasMore: boolean }>(
    channelId ? `/channels/${channelId}/destinations?page=${page}&q=${encodeURIComponent(query)}` : null
  );
  const { data: detail, error: detailError } = useNeuralTalk<{ recipients: { target: string; status: string }[] }>(
    selectedId ? '/posts/' + selectedId + '/recipients' : null, 3000
  );

  async function send<T>(path: string, body?: unknown) {
    return maliResponse<T>(await fetch(root + path, { method: 'POST', body: JSON.stringify(body || {}) }));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setStatus('');
    try { await action(); }
    catch (error) { setStatus((error as Error).message); }
    finally { setBusy(false); }
  }

  async function enqueue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const brand = selectedProfile();
    if (busy || !channelId || !target.length) return;
    const values = new FormData(formElement);
    const date = String(values.get('when') || '');
    const body = { content: String(values.get('message') || ''), targets: target.map(({ id }) => id),
      mediaIds: files, ...(date ? { publishAt: new Date(date).toISOString() } : {}),
      ...(live && { confirmDelivery: true }) };
    if (live) {
      const inbox = channels?.find((item) => item.id === channelId);
      if (!inbox || !window.confirm([
        t('mali_neural_confirm', 'Confirm a real delivery through NeuralTalk?'),
        inbox.name,
        target.map((item) => item.name).join(', '),
        date ? new Date(date).toLocaleString(language) : t('mali_neural_now', 'Send now'),
        ...files.map((id) => media?.find((item) => item.id === id)?.name),
        body.content,
      ].join('\n')) || !brand || selectedProfile() !== brand) return;
    }
    const signature = JSON.stringify([channelId, body]);
    if (!request.current || request.current.signature !== signature) {
      request.current = { id: crypto.randomUUID(), signature };
    }
    await run(async () => {
      const publication = await send<{ id: string }>(`/channels/${channelId}/publications`, { ...body, requestId: request.current!.id });
      setSelectedId(publication.id);
      setStatus(t('mali_neural_queued', 'Added to the queue.'));
      request.current = null;
      formElement.reset();
      setTarget([]); setFiles([]);
      await refreshHistory();
    });
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-6">
      <h1 className="font-display text-2xl font-semibold">NeuralTalk</h1>
      {neuralTalkSimulation && <p className="rounded-pqSm bg-pqPop p-3">{t('mali_neural_simulation', 'Simulation. All destinations are fictional.')}</p>}
      {channelsError && <p role="alert">{t('mali_neural_channels_error', 'Could not load channels.')}</p>}
      {channels?.length === 0 && (neuralTalkSimulation
        ? <button className={maliButton + ' self-start'} disabled={busy} onClick={() => void run(async () => {
            const result = await send<Choice>('/simulation');
            setChannel(result.id);
            await refreshChannels();
          })}>{t('mali_neural_setup_simulation', 'Connect a fictional inbox')}</button>
        : studio ? <p role="status">{t('mali_neural_no_inbox', 'No NeuralTalk inbox is linked to this brand.')}</p>
        : <button className={maliButton + ' self-start'} onClick={() => showConnect((open) => !open)}>{t('mali_neural_connect', 'Connect NeuralTalk')}</button>)}
      {connectVisible && !neuralTalkSimulation && (
        <div className="grid gap-3 rounded-pqSm border border-pqBorder p-4">
          <form className="grid gap-2" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            credentials.current = { baseUrl: String(form.get('baseUrl')), apiToken: String(form.get('apiToken')) };
            setAccounts([]); setInboxes([]); setAccount('');
            void run(async () => setAccounts((await send<{ accounts: Choice[] }>('/accounts', credentials.current)).accounts));
          }}>
            <label className="grid gap-1">{t('mali_neural_server', 'Server address')}<input name="baseUrl" type="url" required className={maliField} /></label>
            <label className="grid gap-1">{t('mali_neural_token', 'API token')}<input name="apiToken" type="password" required autoComplete="off" className={maliField} /></label>
            <button className={maliButton} disabled={busy}>{t('mali_neural_accounts', 'List accounts')}</button>
          </form>
          {!!accounts.length && <Pick label={t('mali_neural_account', 'Account')} options={[{ id: '', name: t('mali_neural_choose', 'Select an option') }, ...accounts]} value={account} onChange={(id) => {
            setAccount(id); setInboxes([]);
            if (id) void run(async () => setInboxes((await send<{ inboxes: (Choice & { available: boolean })[] }>('/inboxes', { ...credentials.current, accountId: id })).inboxes));
          }} />}
          {!!inboxes.length && <form className="grid gap-2" onSubmit={(event) => {
            event.preventDefault();
            const inboxId = new FormData(event.currentTarget).get('inbox');
            void run(async () => {
              const result = await send<Choice>('/connect', { ...credentials.current, accountId: account, inboxId });
              credentials.current = null;
              setChannel(result.id); showConnect(false);
              await refreshChannels();
            });
          }}>
            <Pick name="inbox" label={t('mali_neural_inbox', 'Inbox')} options={inboxes.filter(({ available }) => available)} />
            <button className={maliButton} disabled={busy || !inboxes.some(({ available }) => available)}>{t('mali_neural_connect', 'Connect NeuralTalk')}</button>
          </form>}
        </div>
      )}
      {channelId && <form className="grid gap-3 rounded-pqSm border border-pqBorder p-4" onSubmit={enqueue}>
        <Pick label={t('mali_neural_channel', 'Channel')} options={channels || []} disabled={busy} value={channelId} onChange={(id) => {
          setChannel(id); setTarget([]); setPage(1); setQuery('');
        }} />
        <fieldset className="grid gap-2">
          <legend>{t('mali_neural_destinations', 'Destinations')}</legend>
          <label className="grid gap-1">{t('search', 'Search')}<input className={maliField} value={query} maxLength={200} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
          {destinationsError && <p role="alert">{t('mali_neural_destination_error', 'Could not load destinations.')}</p>}
          {results?.items.length === 0 && <p>{t('mali_neural_no_destinations', 'No destinations found.')}</p>}
          {results?.items.map((destination) => <label className="flex items-center gap-2" key={destination.id}>
            <input type="checkbox" checked={target.some(({ id }) => id === destination.id)} onChange={(event) =>
              setTarget(event.target.checked ? [...target, destination].slice(0, 50) : target.filter(({ id }) => id !== destination.id))
            } />{destination.name} · {destination.kind === 'group' ? t('mali_neural_group', 'Group') : t('mali_neural_contact', 'Contact')}
          </label>)}
          <div className="flex gap-2">
            {page > 1 && <button type="button" className={maliField} onClick={() => setPage(page - 1)}>{t('previous', 'Previous')}</button>}
            {results?.hasMore && <button type="button" className={maliField} onClick={() => setPage(page + 1)}>{t('next', 'Next')}</button>}
          </div>
          {target.length > 0 && <div className="flex flex-wrap gap-2">{target.map(({ id, name }) =>
            <button key={id} type="button" className={maliField + ' inline-flex items-center gap-2'} onClick={() => setTarget(target.filter((entry) => entry.id !== id))}>
              {name} <X size={16} aria-hidden="true"/><span className="sr-only">{t('mali_neural_remove', 'Remove')}</span>
            </button>
          )}</div>}
        </fieldset>
        <label className="grid gap-1">{t('mali_neural_message', 'Message')}<textarea name="message" maxLength={4096} rows={4} className={maliField} /></label>
        {!!media?.length && <Pick label={t('mali_neural_attachments', 'Profile attachments')}
          options={[{ id: '', name: t('mali_neural_attach', 'Choose a file') }, ...media.filter((entry) => !files.includes(entry.id))]}
          disabled={busy || files.length >= 10} value="" onChange={(id) => {
            if (id && !files.includes(id)) setFiles([...files, id].slice(0, 10));
          }} />}
        {!!files.length && <div className="flex flex-wrap gap-2">{files.map((id) =>
          <button type="button" key={id} className={maliField + ' inline-flex items-center gap-2 break-all'}
            onClick={() => setFiles(files.filter((key) => key !== id))}>
            <Paperclip size={16} aria-hidden="true"/>{media?.find((entry) => entry.id === id)?.name}
            <X size={16} aria-hidden="true"/><span className="sr-only">{t('mali_neural_remove', 'Remove')}</span>
          </button>)}</div>}
        <label className="grid gap-1">{t('mali_neural_schedule', 'Schedule for (optional)')}<input type="datetime-local" name="when" className={maliField} /></label>
        {live && <p className="text-sm">{t('mali_neural_live', 'This inbox is live. Review recipients and the delivery time before confirming.')}</p>}
        <button disabled={busy || !target.length} className={maliButton + ' inline-flex gap-2 items-center justify-self-start'}>
          <Send size={17} aria-hidden="true"/>{
          neuralTalkSimulation ? t('mali_neural_simulate_send', 'Simulate delivery') : live
            ? t('mali_neural_check_send', 'Review delivery') : t('mali_neural_send', 'Queue delivery')
        }</button>
      </form>}
      {status && <p role="status">{status}</p>}
      <section className="grid gap-2">
        <h2 className="font-semibold">{t('mali_neural_history', 'Delivery history')}</h2>
        {historyError && <p role="alert">{t('mali_neural_history_error', 'Could not load delivery history.')}</p>}
        {history?.length === 0 && <p>{t('mali_neural_no_history', 'No deliveries yet.')}</p>}
        {history?.map((post) => <button key={post.id} type="button" className={maliField + ' text-start'} aria-expanded={selectedId === post.id}
          onClick={() => setSelectedId(selectedId === post.id ? '' : post.id)}>
          {new Date(post.publishDate).toLocaleString(language || undefined)} · {t('mali_neural_' + (post.error || post.state), post.error || post.state)} · {post.content.slice(0, 100)}
        </button>)}
        {detailError && <p role="alert">{t('mali_neural_details_error', 'Could not load recipients.')}</p>}
        {detail && <ul>{detail.recipients.map(({ target: id, status: recipientStatus }) =>
          <li key={id}>{id} · {t('mali_neural_recipient_' + recipientStatus, recipientStatus)}</li>
        )}</ul>}
      </section>
    </section>
  );
}
