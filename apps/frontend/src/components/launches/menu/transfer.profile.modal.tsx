'use client';

import { FC, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type {
  IntegrationProfileDto,
  TransferDestination,
} from '@gitroom/nestjs-libraries/dtos/integrations/integration.profile.dto';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import { Select } from '@gitroom/react/form/select';
import { useUser } from '@gitroom/frontend/components/layout/user.context';

function useTransferDestinations(id: string) {
  const user = useUser();
  const fetch = useFetch();
  const path = `/integrations/${id}/transfer-destinations`;
  return useSWR<TransferDestination[]>(
    user?.orgId ? [path, user.id, user.orgId, user.profileId] : null,
    async () => {
      const response = await fetch(path);
      if (!response.ok) {
        throw Object.assign(new Error('Could not load transfer destinations'), {
          status: response.status,
        });
      }
      const data: TransferDestination[] = await response.json();
      if (!Array.isArray(data)) {
        throw new Error('Invalid transfer destinations');
      }
      return data
        .map((org) => ({
          ...org,
          profiles: org.profiles.filter(
            (profile) => org.id !== user.orgId || profile.id !== user.profileId
          ),
        }))
        .filter((org) => org.profiles.length > 0);
    },
    { revalidateOnMount: true, dedupingInterval: 0, shouldRetryOnError: false }
  );
}

function transferError(
  t: ReturnType<typeof useT>,
  status: number,
  code?: string
) {
  switch (code) {
    case 'duplicate':
      return t(
        'channel_transfer_duplicate',
        'This channel is already connected at the destination. Choose another destination.'
      );
    case 'channel_limit':
      return t(
        'channel_transfer_limit',
        'The destination organization has reached its channel limit.'
      );
    case 'shared_dependencies':
      return t(
        'channel_transfer_shared',
        'This channel shares resources with other channels. Review those connections before transferring it.'
      );
    case 'repost_rules':
      return t(
        'channel_transfer_repost',
        'Review the repost rules linked to this channel before transferring it.'
      );
    case 'incompatible_credentials':
      return t(
        'channel_transfer_credentials',
        'The destination uses a different connection. Check the provider settings before transferring this channel.'
      );
    case 'transfer_busy':
      return t(
        'channel_transfer_busy',
        'Check the channel connection and any unconfirmed sends or deletions. Wait for active jobs to finish before trying again.'
      );
  }
  if (
    status === 403 ||
    status === 404 ||
    code === 'forbidden' ||
    code === 'profile_not_found' ||
    code === 'integration_not_found'
  ) {
    return t(
      'channel_transfer_access_error',
      'The channel or destination is no longer available to you. Refresh the calendar and check your permissions.'
    );
  }
  if (status === 409 || code === 'transfer_conflict') {
    return t(
      'channel_transfer_conflict',
      'The channel or destination changed. Check both before trying again.'
    );
  }
  if (!status || status >= 500) {
    return t(
      'channel_transfer_unknown',
      'We could not confirm the transfer. Check the source and destination before trying again.'
    );
  }
  return t(
    'channel_move_profile_error',
    'Could not transfer the channel. Check the destination and try again.'
  );
}

export const TransferProfileModal: FC<{
  id: string;
  name: string;
  close: () => void;
  onSave: () => void;
}> = ({ id, name, close, onSave }) => {
  const t = useT();
  const fetch = useFetch();
  const toast = useToaster();
  const user = useUser();
  const { data, error, isValidating, mutate } = useTransferDestinations(id);
  const [organizationId, setOrganizationId] = useState(user?.orgId);
  const [profileId, setProfileId] = useState('');
  const [confirmedProfile, setConfirmedProfile] = useState<
    TransferDestination['profiles'][number] | null
  >(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [failure, setFailure] = useState('');
  const organization = data?.find((org) => org.id === organizationId);
  const profile = organization?.profiles.find((p) => p.id === profileId);
  // A refreshed destination list must not carry consent over to a new selection.
  const confirmed = !!profile && profile === confirmedProfile;
  const organizationLabel = t(
    'destination_organization',
    'Destination organization'
  );
  const profileLabel = t('destination_profile', 'Destination profile');

  function selectProfile(value: string) {
    setProfileId(value);
    setConfirmedProfile(null);
    setFailure('');
  }

  async function save() {
    if (
      !organization ||
      !profile ||
      !confirmed ||
      isValidating ||
      error ||
      inFlight.current
    ) {
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setFailure('');
    const body: IntegrationProfileDto = { profileId: profile.id };
    if (organization.id !== user.orgId) body.organizationId = organization.id;
    try {
      const response = await fetch(`/integrations/${id}/profile`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        setFailure(transferError(t, response.status, detail?.message));
        if ([403, 404, 409].includes(response.status)) {
          setProfileId('');
          void mutate();
        }
        return;
      }
    } catch {
      setFailure(transferError(t, 0));
      return;
    } finally {
      inFlight.current = false;
      setConfirmedProfile(null);
      setSaving(false);
    }
    toast.show(t('channel_moved_profile', 'Channel transferred'), 'success');
    onSave();
    close();
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <strong className="break-words">{name}</strong>
      {failure && <p role="alert">{failure}</p>}
      {isValidating ? (
        <p role="status">{t('loading', 'Loading...')}</p>
      ) : error || !data ? (
        <>
          <p role="alert">
            {error?.status === 403 || error?.status === 404
              ? transferError(t, error.status)
              : t(
                  'channel_transfer_load_error',
                  'Could not load available destinations.'
                )}
          </p>
          <Button secondary onClick={() => void mutate()}>
            {t('try_again', 'Try Again')}
          </Button>
        </>
      ) : !data.length ? (
        <p role="status">
          {t(
            'channel_transfer_no_destinations',
            'No other profiles are available. You need administrator access in both organizations.'
          )}
        </p>
      ) : (
        <>
          <p>
            {t(
              'channel_transfer_description',
              'The channel’s history, scheduled posts and automations will move with it.'
            )}
          </p>
          <Select
            name="organizationId"
            disableForm
            hideErrors
            label={organizationLabel}
            aria-label={organizationLabel}
            className="min-w-0 focus-visible:ring-2 focus-visible:ring-btnPrimary"
            disabled={saving}
            value={organization?.id ?? ''}
            onChange={(e) => {
              setOrganizationId(e.target.value);
              selectProfile('');
            }}
          >
            <option value="">
              {t('label_select_organization', 'Select organization')}
            </option>
            {data.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
                {org.id === user.orgId
                  ? ` (${t('current_organization', 'Current')})`
                  : ''}
              </option>
            ))}
          </Select>
          <Select
            name="profileId"
            disableForm
            hideErrors
            label={profileLabel}
            aria-label={profileLabel}
            className="min-w-0 focus-visible:ring-2 focus-visible:ring-btnPrimary"
            disabled={saving || !organization}
            value={profile?.id ?? ''}
            onChange={(e) => selectProfile(e.target.value)}
          >
            <option value="">{t('select_profile', 'Select a profile')}</option>
            {organization?.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          {profile && (
            <p>
              {organization?.id === user.orgId
                ? t(
                    'channel_transfer_profile_warning',
                    'Tags and webhooks linked to the original profile stay there. Organization-wide tags and webhooks still apply.'
                  )
                : t(
                    'channel_transfer_review_warning',
                    'Existing review links will expire. Tags and webhooks stay in the original organization. Review comments will move without author details.'
                  )}
            </p>
          )}
          {profile && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 shrink-0 focus-visible:ring-2 focus-visible:ring-btnPrimary"
                disabled={saving}
                checked={confirmed}
                onChange={(e) =>
                  setConfirmedProfile(e.target.checked ? profile : null)
                }
              />
              {t(
                'channel_transfer_consent',
                'I understand that people without access to the destination profile will lose access to this channel.'
              )}
            </label>
          )}
          <Button
            onClick={save}
            disabled={saving || !profile || !confirmed}
            loading={saving}
          >
            {t('move_channel', 'Transfer channel')}
          </Button>
        </>
      )}
    </div>
  );
};
