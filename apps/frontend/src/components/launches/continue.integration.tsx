'use client';

import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HttpStatusCode } from 'axios';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { continueProviderList } from '@gitroom/frontend/components/new-launch/providers/continue-provider/list';
import { IntegrationContext } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { newDayjs } from '@gitroom/frontend/components/layout/set.timezone';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { ToolTip } from '@gitroom/frontend/components/layout/top.tip';

import {
  AccountConnectionResult,
  AccountConnectionResults,
} from './account-connection-results';

interface TwoStepState {
  reusableAccountAuthorization?: boolean;
  integrationId: string;
  onboarding: boolean;
  pages: any[];
  returnURL?: string;
}

interface SuccessState {
  message: string;
}

export const ContinueIntegration: FC<{
  provider: string;
  searchParams: any;
  logged: boolean;
}> = (props) => {
  const { provider, searchParams, logged } = props;
  const { push } = useRouter();
  const t = useT();
  const fetch = useFetch();
  const { extensionId, backendUrl } = useVariables();
  const unavailableAuthorization = t(
    'channel_authorization_unavailable',
    'This authorization is unavailable in this profile. Return to the calendar, select the correct profile and start again.'
  );
  const started = useRef(false);
  const active = useRef(true);
  const [error, setError] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [twoStepState, setTwoStepState] = useState<TwoStepState | null>(null);
  const [successState, setSuccessState] = useState<SuccessState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [accountResults, setAccountResults] = useState<
    AccountConnectionResult[]
  >([]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const exitUrl = (!logged && twoStepState?.returnURL) || '/launches';
  const leave = () => {
    active.current = false;
    push(exitUrl);
  };

  // Helper to handle navigation - redirects if logged or returnURL exists, otherwise shows inline
  const navigateOrShow = useCallback(
    (path: string, returnURL: string | undefined, successMessage: string) => {
      if (!active.current) return;
      if (returnURL) {
        // If returnURL exists, always redirect to it with the path params
        const params = path.includes('?') ? path.split('?')[1] : '';
        // a returnURL of the public API may carry its own query string
        const separator = returnURL.includes('?') ? '&' : '?';
        push(params ? `${returnURL}${separator}${params}` : returnURL);
      } else if (logged) {
        // If logged in without returnURL, use normal navigation
        push(path);
      } else {
        // If not logged in without returnURL, show success inline
        setSuccessState({ message: successMessage });
      }
    },
    [logged, push]
  );
  const modifiedParams = useMemo(() => {
    if (provider === 'mewe') {
      return {
        state: searchParams.state || '',
        code: searchParams.loginRequestToken || '',
        refresh: searchParams.refresh || '',
      };
    }
    if (provider === 'x') {
      return {
        state: searchParams.oauth_token || '',
        code: searchParams.oauth_verifier || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'tiktok-business') {
      // The TikTok Business API redirects back with `auth_code` instead of `code`
      return {
        state: searchParams.state || '',
        code: searchParams.auth_code || searchParams.code || '',
        refresh: searchParams.refresh || '',
      };
    }

    if (provider === 'vk') {
      return {
        ...searchParams,
        state: searchParams.state || '',
        code: searchParams.code + '&&&&' + searchParams.device_id,
      };
    }

    if (provider === 'mewe') {
      const hash =
        typeof window !== 'undefined' ? window.location.hash.substring(1) : '';
      const hashParams = new URLSearchParams(hash);
      return {
        state: hashParams.get('state') || searchParams.state || '',
        code: hashParams.get('loginRequestToken') || '',
        refresh: searchParams.refresh || '',
      };
    }

    return searchParams;
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      if (logged && searchParams.authorization) {
        const response = await fetch(
          `/integrations/provider/${encodeURIComponent(
            searchParams.authorization
          )}/accounts`
        );
        if (response.status === HttpStatusCode.NotFound) {
          if (!active.current) return;
          setErrorMessage(unavailableAuthorization);
          setError(true);
          return;
        }
        if (!response.ok) throw new Error('Unable to load authorized accounts');
        const pages = await response.json();
        if (!active.current) return;
        setTwoStepState({
          integrationId: searchParams.authorization,
          onboarding: false,
          pages,
          reusableAccountAuthorization: true,
        });
        return;
      }
      if (searchParams.error || !modifiedParams.code || !modifiedParams.state) {
        setErrorMessage(
          t(
            'channel_connection_restart',
            'This connection expired or was cancelled. Return to the calendar and connect the channel again.'
          )
        );
        setError(true);
        return;
      }
      const timezone = String(newDayjs().utcOffset());

      // Try public endpoint first (handles both public and fallback scenarios)
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      const data = await Promise.race([
        fetch(`/integrations/social-connect/${provider}`, {
          method: 'POST',
          body: JSON.stringify({ ...modifiedParams, timezone }),
          signal: controller.signal,
        }),
        new Promise<Response>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error('Connection timed out'));
          }, 60_000);
        }),
      ]).finally(() => clearTimeout(timer));
      if (!active.current) return;

      if (data.status === HttpStatusCode.PreconditionFailed) {
        const { returnURL } = await data.json().catch(() => ({}));
        navigateOrShow(
          `/launches?precondition=true`,
          returnURL,
          t('precondition_failed', 'Precondition failed')
        );
        return;
      }

      if (data.status === HttpStatusCode.NotAcceptable) {
        const { msg, returnURL } = await data.json();
        navigateOrShow(`/launches?msg=${msg}`, returnURL, msg);
        return;
      }

      if (
        data.status !== HttpStatusCode.Ok &&
        data.status !== HttpStatusCode.Created
      ) {
        const errorData = await data.json().catch(() => ({}));
        setErrorMessage(
          errorData.code === 'PROVIDER_RATE_LIMIT'
            ? t(
                'channel_connection_rate_limit',
                'The provider is temporarily limiting requests. Wait a few minutes and reconnect the channel.'
              )
            : errorData.message || errorData.msg || 'Could not add provider'
        );
        setError(true);
        return;
      }

      const {
        inBetweenSteps,
        reusableAccountAuthorization,
        id,
        onboarding: resOnboarding,
        pages,
        returnURL,
        extensionToken,
      } = await data.json();
      const onboarding = resOnboarding || searchParams.onboarding === 'true';

      // Store refresh token in extension for background cookie refresh
      if (
        extensionToken &&
        extensionId &&
        typeof chrome !== 'undefined' &&
        chrome?.runtime?.sendMessage
      ) {
        try {
          chrome.runtime.sendMessage(
            extensionId,
            {
              type: 'STORE_REFRESH_TOKEN',
              provider,
              integrationId: id,
              jwt: extensionToken,
              backendUrl,
            },
            () => {
              if (chrome.runtime.lastError) {
                return;
              }
            }
          );
        } catch {
          // Silently ignore — extension may not be available
        }
      }

      // If it's a two-step provider, show the selection UI inline.
      // Replace the URL to remove OAuth params (code/state) from the address
      // bar so a page refresh during step-2 selection doesn't replay the
      // already-consumed state and trigger "Invalid state".
      if (inBetweenSteps && !searchParams.refresh) {
        if (!active.current) return;
        window.history.replaceState(
          {},
          '',
          `/integrations/social/${provider}?${
            logged && reusableAccountAuthorization
              ? `authorization=${encodeURIComponent(id)}`
              : 'step=2'
          }`
        );
        if (!active.current) return;
        setTwoStepState({
          integrationId: id,
          reusableAccountAuthorization: logged && reusableAccountAuthorization,
          onboarding,
          pages: pages || [],
          returnURL,
        });
        return;
      }

      navigateOrShow(
        `/launches?added=${provider}&msg=${t(
          'channel_updated',
          'Channel Updated'
        )}${onboarding ? '&onboarding=true' : ''}`,
        returnURL,
        t('channel_updated', 'Channel Updated')
      );
    })().catch(() => {
      if (!active.current) return;
      setErrorMessage(
        t(
          'channel_connection_network_error',
          'We could not finish connecting. Check your connection and start again from the calendar.'
        )
      );
      setError(true);
    });
  }, []);

  const onSave = useCallback(
    async (data: any) => {
      if (!twoStepState) return;

      setIsSaving(true);

      try {
        // Use public or authenticated endpoint based on the flow
        const endpoint = logged
          ? `/integrations/provider/${twoStepState.integrationId}/${
              twoStepState.reusableAccountAuthorization ? 'accounts' : 'connect'
            }`
          : `/integrations/public/provider/${twoStepState.integrationId}/connect`;

        const body = JSON.stringify(
          twoStepState.reusableAccountAuthorization
            ? data
            : { ...modifiedParams, ...data }
        );
        let response = await fetch(endpoint, {
          method: 'POST',
          body,
        });

        if (logged && response.status === HttpStatusCode.NotFound) {
          // An authenticated batch must stay in its profile. Only single-account invites can use the public route.
          if (twoStepState.reusableAccountAuthorization) {
            if (!active.current) return;
            setErrorMessage(unavailableAuthorization);
            setError(true);
            return;
          }
          response = await fetch(
            `/integrations/public/provider/${twoStepState.integrationId}/connect`,
            {
              method: 'POST',
              body,
            }
          );
        }

        if (
          response.status !== HttpStatusCode.Ok &&
          response.status !== HttpStatusCode.Created
        ) {
          const errorData = await response.json().catch(() => ({}));
          setErrorMessage(
            errorData.message ||
              t(
                'failed_to_save_channel',
                'Failed to save channel configuration'
              )
          );
          setError(true);
          return;
        }

        if (twoStepState.reusableAccountAuthorization) {
          const result = await response.json();
          if (active.current)
            setAccountResults((previous) => [
              ...previous.filter(
                (old) =>
                  !result.results.some(
                    (next: AccountConnectionResult) => next.id === old.id
                  )
              ),
              ...result.results,
            ]);
          return;
        }
        navigateOrShow(
          `/launches?added=${provider}&msg=${t(
            'channel_added',
            'Channel Added'
          )}${twoStepState.onboarding ? '&onboarding=true' : ''}`,
          twoStepState.returnURL,
          t('channel_added', 'Channel Added')
        );
      } catch {
        if (!active.current) return;
        setErrorMessage(
          t(
            'channel_connection_save_error',
            'We could not confirm that the account was saved. Check the calendar before connecting it again.'
          )
        );
        setError(true);
      } finally {
        if (active.current) setIsSaving(false);
      }
    },
    [
      twoStepState,
      fetch,
      modifiedParams,
      provider,
      navigateOrShow,
      unavailableAuthorization,
      logged,
      t,
    ]
  );

  const Provider = useMemo(() => {
    return (
      continueProviderList[provider as keyof typeof continueProviderList] ||
      null
    );
  }, [provider]);

  const providerDisplayName = useMemo(() => {
    const names: Record<string, string> = {
      facebook: 'Facebook',
      instagram: 'Instagram',
      'linkedin-page': 'LinkedIn',
      youtube: 'YouTube',
      gmb: 'Google Business',
      tumblr: 'Tumblr',
      'tiktok-business': 'TikTok Business',
    };
    return names[provider] || provider;
  }, [provider]);

  // Success state for non-logged users without returnURL
  if (successState) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        <div className="relative z-10 text-center">
          <div className="w-[80px] h-[80px] mx-auto mb-[24px] rounded-full bg-green-500/20 flex items-center justify-center">
            <svg
              className="w-[40px] h-[40px] text-green-500"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div className="text-[28px] font-semibold mb-[12px]">
            {t('channel_connected', 'Channel Connected!')}
          </div>
          <div className="text-[16px] text-gray-400 max-w-[400px]">
            {successState.message ||
              t(
                'channel_connected_description',
                'Your {{provider}} channel has been successfully connected. You can close this window now.',
                { provider: providerDisplayName }
              )}
          </div>
        </div>
      </div>
    );
  }

  // Show the two-step selection UI
  if (twoStepState && Provider && !error) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        <ToolTip />
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        {/* Content */}
        <div className="relative z-10 w-full max-w-[720px] mx-auto px-[20px]">
          <div className="bg-[#1A1919] rounded-[16px] p-5 sm:p-8 flex flex-col gap-5 max-h-[90dvh] min-h-0 overflow-y-auto">
            <div className="flex flex-col gap-[8px] text-center">
              <Link href={exitUrl} onClick={() => { active.current = false; }} className="self-start text-sm underline underline-offset-4"
              >
                {t('channel_back_calendar', 'Back to calendar')}
              </Link>
              <h1 className="text-[24px] font-semibold">
                {t('configure_your_channel', 'Configure Your Channel')}
              </h1>
              <p className="text-[14px] text-gray-400">
                {t(
                  'select_the_page_or_account',
                  'Select the {{provider}} page or account you want to connect.',
                  { provider: providerDisplayName }
                )}
              </p>
            </div>

            {!!accountResults.length && (
              <AccountConnectionResults
                results={accountResults}
                pages={twoStepState.pages}
              />
            )}
            {accountResults.length > 0 &&
            accountResults.every((result) =>
              ['connected', 'already_connected'].includes(result.status)
            ) ? (
              <Link
                href={exitUrl}
                onClick={() => {
                  active.current = false;
                }}
                className="rounded-lg bg-[var(--new-btn-primary)] px-5 py-3 text-center"
              >
                {t('done', 'Done')}
              </Link>
            ) : (
              <IntegrationContext.Provider
              value={{
                date: newDayjs(),
                value: [],
                allIntegrations: [],
                integration: {
                  editor: 'normal',
                  additionalSettings: '',
                  display: '',
                  time: [{ time: 0 }],
                  id: twoStepState.integrationId,
                  type: '',
                  name: '',
                  picture: '',
                  inBetweenSteps: true,
                  changeNickName: false,
                  changeProfilePicture: false,
                  identifier: provider,
                },
              }}
            >
              <Provider
                  key={JSON.stringify(accountResults)}
                  multiple={!!twoStepState.reusableAccountAuthorization}
                  onSave={onSave}
                  onCancel={leave}
                  existingId={accountResults
                    .filter((result) =>
                      ['connected', 'already_connected'].includes(result.status)
                    )
                    .map((result) => result.id)}
                  initialData={twoStepState.pages}
                  isSaving={isSaving}
                />
              </IntegrationContext.Provider>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
        {/* Background gradient decoration */}
        <div className="absolute inset-0 opacity-30">
          <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
          <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
        </div>

        <div className="relative z-10 text-center">
          <div className="w-[80px] h-[80px] mx-auto mb-[24px] rounded-full bg-red-500/20 flex items-center justify-center">
            <svg
              className="w-[40px] h-[40px] text-red-500"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </div>
          <div className="text-[28px] font-semibold mb-[12px]">
            {t('could_not_add_provider', 'Could not add provider')}
          </div>
          <div className="text-[16px] text-gray-400 max-w-[400px]">
            {errorMessage ||
              t(
                'you_are_being_redirected_back',
                'An error occurred. Please try again.'
              )}
          </div>
          <Link href={exitUrl} onClick={() => { active.current = false; }} className="mt-6 inline-block rounded-lg bg-[var(--new-btn-primary)] px-5 py-3 text-white"
          >
            {t('channel_back_calendar', 'Back to calendar')}
          </Link>
        </div>
      </div>
    );
  }

  // Loading state
  return (
    <div className="flex flex-1 items-center justify-center text-white relative overflow-hidden">
      {/* Background gradient decoration */}
      <div className="absolute inset-0 opacity-30">
        <div className="absolute top-[20%] left-[10%] w-[300px] h-[300px] bg-[#612BD3] rounded-full blur-[120px]" />
        <div className="absolute bottom-[20%] right-[10%] w-[250px] h-[250px] bg-[#FC69FF] rounded-full blur-[120px]" />
      </div>

      <div className="relative z-10 text-center">
        <div className="text-[28px] font-semibold mb-[12px]">
          {t('adding_channel', 'Adding Channel')}
        </div>
        <div className="text-[16px] text-gray-400">
          {t('please_wait', 'Please wait while we connect your account...')}
        </div>
        <p className="mt-3 max-w-[400px] text-sm opacity-70">
          {t(
            'channel_connection_wait',
            'The provider may take longer when loading many accounts. You can return to the calendar at any time.'
          )}
        </p>
        <Link href={exitUrl} onClick={() => { active.current = false; }} className="mt-6 inline-block underline underline-offset-4"
        >
          {t('cancel', 'Cancel')}
        </Link>
        {/* Loading spinner */}
        <div className="mt-[32px] flex justify-center">
          <div className="w-[48px] h-[48px] border-[3px] border-[#612BD3] border-t-transparent rounded-full animate-spin" />
        </div>
      </div>
    </div>
  );
};
