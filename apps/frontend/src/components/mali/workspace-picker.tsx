'use client';

import { useEffect } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { selectedProfile } from '@gitroom/helpers/utils/custom.fetch.func';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Pick } from './studio/pick';

type Workspace = { id: string; name: string; active: boolean };

export function tabHeaders() {
  const profile = selectedProfile();
  return profile ? { headers: { showprofile: profile } } : {};
}

export function WorkspacePicker({ review = false }: { review?: boolean }) {
  const fetch = useFetch();
  const t = useT();
  const { data, error, mutate } = useSWR<Workspace[]>(
    '/profiles/workspaces',
    async (path: string) => {
      const response = await fetch(path, tabHeaders());
      if (!response.ok) throw new Error('No workspace');
      return response.json();
    },
    { shouldRetryOnError: false },
  );
  useEffect(() => {
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  if (error)
    return (
      <button
        type="button"
        className="text-left text-pqMuted"
        onClick={() => void mutate()}
      >
        {t(
          'mb_workspace_error',
          'Unable to load your organizations. Try again.',
        )}
      </button>
    );
  if (!data?.length || (data.length === 1 && data[0].active)) return null;
  const current = data.find((o) => o.active);
  return (
    <div className="min-w-0 w-full" data-keepdrawer="1">
      <Pick
        label={t('mb_workspace', 'Client organization')}
        options={current ? data : [
          { id: '', disabled: true, name: t('mb_switch', 'Choose an organization') }, ...data,
        ]}
        value={current?.id || ''}
        onChange={(value) => {
          if (current?.id === value || !data.some((org) => org.id === value))
            return;
          sessionStorage.setItem('maliActiveProfile', value);
          // A fresh document discards the old editor, client link, cached queries and selection.
          const path = location.pathname;
          const safe =
            /^\/(?:marca\/[a-z-]+|launches|perfis|automacoes|neuraltalk|channels|connections|media|analytics|stories)$/.test(
              path,
            );
          location.assign(review ? '/piloto' : safe ? path : '/launches');
        }}
      />
    </div>
  );
}
