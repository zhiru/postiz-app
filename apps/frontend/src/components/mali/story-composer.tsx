'use client';

import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Camera,
  CheckCircle2,
  ImagePlus,
  Send,
  ArrowLeft,
  ExternalLink,
} from 'lucide-react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { selectedProfile } from '@gitroom/helpers/utils/custom.fetch.func';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { maliButton, maliField, maliResponse } from './mali-profiles';

type Asset = { id: string; path: string };
type Options = {
  profileId: string;
  brand: string;
  channel?: { id: string; handle: string };
  images: Asset[];
};
type Receipt = { postId: string; url: string };
const imageType = /\.(jpe?g|png)$/i;

function useStoryOptions(media: string | null) {
  const api = useFetch();
  const profile = selectedProfile();
  return useSWR(
    profile ? (['story-options', profile, media] as const) : null,
    async () => {
      const path =
        '/studio/stories' +
        (media ? '?media=' + encodeURIComponent(media) : '');
      return maliResponse<Options>(await api(path));
    },
    {
      shouldRetryOnError: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    },
  );
}

export function StoryComposer() {
  const t = useT();
  const api = useFetch();
  const query = useSearchParams();
  const media = query.get('media');
  const destination = query.get('channel');
  const { data, error: loadError, mutate } = useStoryOptions(media);
  const view = data?.profileId === selectedProfile() ? data : undefined;
  const [photo, setPhoto] = useState<Asset>();
  const [ready, setReady] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const [uncertain, setUncertain] = useState(false);
  const initial = useRef(false);
  useEffect(() => {
    if (loadError) {
      setError(loadError.message);
      return;
    }
    if (data && !view) {
      setError(t('ml_brand_changed', 'Select the brand again.'));
      return;
    }
    if (!view || initial.current || (!media && !destination)) return;
    initial.current = true;
    const item = view.images.find((x) => x.id === media);
    if (!item || destination !== view.channel?.id) {
      setError(
        t('ml_wrong_story', 'Choose an image and an account from this brand.'),
      );
      return;
    }
    setPhoto(item);
  }, [data, view, media, destination, loadError, t]);

  function choose(asset: Asset) {
    if (asset.id !== photo?.id) setReady(false);
    setPhoto(asset);
    setError('');
    setConfirm(false);
  }
  async function upload(file?: File) {
    if (!file || lock.current || !view || view.profileId !== selectedProfile())
      return;
    if (
      file.size > 12 * 1024 * 1024 ||
      !['image/png', 'image/jpeg'].includes(file.type)
    ) {
      setError(t('ml_photo_limits', 'Use a PNG or JPEG up to 12 MB.'));
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const data = new FormData();
      data.append('file', file);
      const item = await maliResponse<Asset>(
        await api('/media/upload-simple', { method: 'POST', body: data }),
      );
      if (!item.id || !imageType.test(item.path))
        throw Error(t('ml_photo_limits', 'Use a PNG or JPEG up to 12 MB.'));
      choose(item);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function publish() {
    if (
      !ready ||
      !photo ||
      !view?.channel ||
      lock.current ||
      !confirm ||
      receipt ||
      uncertain
    )
      return;
    if (view.profileId !== selectedProfile()) {
      setError(t('ml_brand_changed', 'Select the brand again.'));
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const response = await api('/studio/stories', {
        method: 'POST',
        body: JSON.stringify({
          channel: view.channel.id,
          handle: view.channel.handle,
          media: photo.id,
          profile: view.profileId,
          confirmation: 'publish-instagram-story-now',
        }),
      });
      if (response.status >= 500 || response.status === 409) setUncertain(true);
      if (!response.ok) {
        const detail = await response.json().catch((): null => null);
        setError(
          typeof detail?.message === 'string'
            ? detail.message
            : t('ml_story_failed', 'Unable to confirm the Story.'),
        );
        return;
      }
      const result: Receipt = await response.json();
      if (
        !result.postId ||
        !/^https:\/\/www\.instagram\.com\/stories\//.test(result.url)
      )
        throw Error();
      setReceipt(result);
    } catch {
      setUncertain(true);
      setError(t('ml_story_failed', 'Unable to confirm the Story.'));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const channel = view?.channel;
  const handle = channel ? '@' + channel.handle : '';
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-pqInner text-pqText">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-5 pb-12">
        <div className="flex flex-wrap items-center gap-3">
          <Camera size={23} aria-hidden="true" />
          <h1 className="font-display text-2xl font-semibold">
            Instagram Stories
          </h1>
          {view && (
            <span className="rounded-pqSm border border-pqBorder px-3 py-1 text-sm">
              {view.brand}
            </span>
          )}
        </div>
        {!view && !error && <p role="status">{t('loading', 'Loading…')}</p>}
        {error && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-pqSm border border-pqBorder p-4"
          >
            <p>{error}</p>
            {uncertain && (
              <strong>
                {t(
                  'ml_check_before',
                  'Check your account and Posts before trying again. No automatic retry.',
                )}
              </strong>
            )}
            {!view && (
              <button
                type="button"
                className={maliField}
                onClick={() => {
                  setError('');
                  void mutate();
                }}
              >
                {t('try_again', 'Try again')}
              </button>
            )}
          </div>
        )}
        {view && !channel && (
          <p role="status">
            {t(
              'ml_unavailable',
              'Story publishing is not enabled for your account and this brand.',
            )}
          </p>
        )}
        {channel && (
          <div className="flex flex-wrap items-start gap-5">
            <div className="flex min-w-0 flex-1 basis-72 flex-col gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-sm text-pqMuted">
                  {t('ml_destination', 'Instagram account')}
                </span>
                <strong className="break-all text-xl">{handle}</strong>
              </div>
              {receipt ? (
                <div role="status" className="flex flex-col items-start gap-3">
                  <strong className="flex items-center gap-2">
                    <CheckCircle2 aria-hidden="true" />
                    {t('ml_sent', 'Instagram confirmed publication.')}
                  </strong>
                  <a
                    className={maliButton + ' flex min-h-11 items-center gap-2'}
                    href={receipt.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('ml_open_story', 'View Story')}
                    <ExternalLink size={16} aria-hidden="true" />
                  </a>
                  <Link
                    className="inline-flex min-h-11 items-center underline"
                    href="/launches?display=list"
                  >
                    {t('ml_history', 'View posts')}
                  </Link>
                </div>
              ) : (
                !uncertain && (
                  <>
                    <p className="text-sm text-pqMuted">
                      {t(
                        'ml_only_story',
                        'One photo in Stories for 24 hours. No caption, feed post or Facebook post.',
                      )}
                    </p>
                    {!confirm && (
                      <>
                        <p className="text-sm">
                          {t(
                            'ml_size',
                            'Choose a vertical 9:16 image, preferably 1080 × 1920. PNG or JPEG up to 12 MB.',
                          )}
                        </p>
                        <label
                          className={
                            maliField +
                            ' flex min-h-11 cursor-pointer items-center justify-center gap-2 focus-within:ring-2'
                          }
                        >
                          <ImagePlus size={18} aria-hidden="true" />
                          {photo
                            ? t('ml_replace_photo', 'Change photo')
                            : t('ml_select_photo', 'Choose photo')}
                          <input
                            type="file"
                            className="sr-only"
                            accept="image/png,image/jpeg"
                            disabled={busy}
                            onChange={(e) => {
                              void upload(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        {!!view?.images.length && (
                          <div>
                            <h2 className="mb-2 font-semibold">
                              {t('ml_recent', 'Recent images')}
                            </h2>
                            <div className="grid grid-cols-4 gap-2">
                              {view.images.map((x, i) => (
                                <button
                                  type="button"
                                  key={x.id}
                                  disabled={busy}
                                  onClick={() => choose(x)}
                                  aria-pressed={photo?.id === x.id}
                                  aria-label={
                                    t('ml_image', 'Image') + ' ' + (i + 1)
                                  }
                                  className={
                                    'overflow-hidden rounded-pqSm border border-pqBorder focus-visible:ring-2 ' +
                                    (photo?.id === x.id
                                      ? 'ring-2 ring-pqBrand'
                                      : '')
                                  }
                                >
                                  <img
                                    src={x.path}
                                    alt=""
                                    className="aspect-square w-full object-cover"
                                    loading="lazy"
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <button
                          className={maliButton + ' min-h-11'}
                          type="button"
                          disabled={!ready || busy}
                          onClick={() => setConfirm(true)}
                        >
                          {t('ml_review_story', 'Review Story')}
                        </button>
                      </>
                    )}
                    {confirm && (
                      <div className="flex flex-col gap-3 rounded-pqSm border border-pqBorder p-4">
                        <p className="font-semibold">
                          {t(
                            'ml_public_confirm',
                            'Publish this Story now? It will be visible to the audience of',
                          )}{' '}
                          {handle}.
                        </p>
                        <button
                          type="button"
                          className={
                            maliButton +
                            ' flex min-h-12 items-center justify-center gap-2'
                          }
                          disabled={busy || !ready}
                          onClick={publish}
                        >
                          <Send size={17} aria-hidden="true" />
                          {busy
                            ? t('ml_sending', 'Confirming with Instagram…')
                            : t('ml_publish', 'Publish Story now')}
                        </button>
                        <button
                          type="button"
                          className={
                            maliField +
                            ' flex min-h-11 items-center justify-center gap-2'
                          }
                          disabled={busy}
                          onClick={() => setConfirm(false)}
                        >
                          <ArrowLeft size={16} aria-hidden="true" />
                          {t('back', 'Back')}
                        </button>
                      </div>
                    )}
                  </>
                )
              )}
            </div>
            {photo && (
              <figure className="mx-auto w-full max-w-[288px]">
                <img
                  key={photo.id}
                  className="aspect-[9/16] w-full rounded-pqSm border border-pqBorder object-contain"
                  alt={t('ml_preview', 'Story preview') + ' ' + handle}
                  src={photo.path}
                  onError={() => {
                    setReady(false);
                    setError(t('ml_photo_error', 'Unable to open this image.'));
                  }}
                  onLoad={(event) => {
                    const img = event.currentTarget;
                    const ok =
                      img.naturalWidth * 16 === img.naturalHeight * 9 &&
                      img.naturalWidth >= 540;
                    setReady(ok);
                    if (!ok)
                      setError(
                        t(
                          'ml_size',
                          'Choose a vertical 9:16 image, preferably 1080 × 1920. PNG or JPEG up to 12 MB.',
                        ),
                      );
                  }}
                />
              </figure>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
