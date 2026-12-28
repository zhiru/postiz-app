'use client';

import { createPortal } from 'react-dom';

import React, {
  FC,
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  RefObject,
  useMemo,
  useState,
} from 'react';
import {
  CalendarContext,
  Integrations,
  useCalendar,
  useNow,
} from '@gitroom/frontend/components/launches/calendar.context';
import dayjs from 'dayjs';
import 'dayjs/locale/en';
import 'dayjs/locale/he';
import 'dayjs/locale/ru';
import 'dayjs/locale/zh';
import 'dayjs/locale/fr';
import 'dayjs/locale/es';
import 'dayjs/locale/pt';
import 'dayjs/locale/de';
import 'dayjs/locale/it';
import 'dayjs/locale/ja';
import 'dayjs/locale/ko';
import 'dayjs/locale/ar';
import 'dayjs/locale/tr';
import 'dayjs/locale/vi';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { ReviewLinksModal } from '@gitroom/frontend/components/launches/review-links.modal';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { ExistingDataContextProvider } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import { useDrag, useDrop } from 'react-dnd';
import { Integration, Post, State, Tags } from '@prisma/client';
import type { PostFormat } from '@gitroom/helpers/utils/posts.list.minify';
import { postContentPlainText } from '@gitroom/helpers/utils/sanitize.post.content';
import { useAddProvider } from '@gitroom/frontend/components/launches/add.provider.component';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { timer } from '@gitroom/helpers/utils/timer';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useProfilePermissions } from '@gitroom/frontend/hooks/use-profile-permissions';
import isSameOrAfter from 'dayjs/plugin/isSameOrAfter';
import isSameOrBefore from 'dayjs/plugin/isSameOrBefore';
import { groupBy, sortBy } from 'lodash';
import SafeImage from '@gitroom/react/helpers/safe.image';
import {
  PlatformIconBadge,
  getPlatformIconPath,
} from '@gitroom/frontend/components/launches/helpers/platform-icon.helper';
import { extend } from 'dayjs';
import { isUSCitizen } from './helpers/isuscitizen.utils';
import { StatisticsModal } from '@gitroom/frontend/components/launches/statistics';
import { MissingReleaseModal } from '@gitroom/frontend/components/launches/missing-release.modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import i18next from 'i18next';
import { AddEditModal } from '@gitroom/frontend/components/new-launch/add.edit.modal';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import copy from 'copy-to-clipboard';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { Button } from '@gitroom/react/form/button';
import { Pagination } from '@gitroom/frontend/components/ui/pagination';
import { ChevronUpIcon } from '@gitroom/frontend/components/ui/icons';

// Extend dayjs with necessary plugins
extend(isSameOrAfter);
extend(isSameOrBefore);
extend(localizedFormat);

// Initialize language
const updateDayjsLocale = () => {
  const currentLanguage = i18next.resolvedLanguage || 'en';
  dayjs.locale(currentLanguage);
};

// Set dayjs locale whenever i18next language changes
i18next.on('languageChanged', () => {
  updateDayjsLocale();
});

// Initial setup
updateDayjsLocale();

const convertTimeFormatBasedOnLocality = (time: number) => {
  if (isUSCitizen()) {
    return `${time === 12 ? 12 : time % 12}:00 ${time >= 12 ? 'PM' : 'AM'}`;
  } else {
    return `${time}:00`;
  }
};

export const hours = Array.from(
  {
    length: 24,
  },
  (_, i) => i
);

// The current time badge at the start of the now line
const NowTime: FC<{ time: string }> = ({ time }) => (
  <div className="rounded-[6px] bg-newTableTextFocused px-[6px] text-[12px] leading-[20px] font-[500] text-black whitespace-nowrap">
    {time}
  </div>
);

// Current time line across the week. It ticks on its own so the grid doesn't
// re-render every minute. An absolute grid child is placed inside the grid area
// it names, here the current hour row (after the header row).
const WeekNowLine: FC<{ days: dayjs.Dayjs[] }> = ({ days }) => {
  const now = useNow();
  const todayIndex = days.findIndex((day) => day.isSame(now, 'day'));
  if (todayIndex === -1) {
    return null;
  }

  const gridRow = `${now.hour() + 2} / ${now.hour() + 3}`;
  const top = `${(now.minute() / 60) * 100}%`;
  return (
    <>
      {/* covers this hour's label with the calendar background, the time takes its place */}
      <div
        className="absolute inset-0 bg-newBgColorInner pointer-events-none"
        style={{ gridColumn: '1 / 2', gridRow }}
      >
        <div className="absolute end-0 -translate-y-1/2" style={{ top }}>
          {/* same format as the hour labels */}
          <NowTime time={now.format(isUSCitizen() ? 'h:mm A' : 'H:mm')} />
        </div>
      </div>
      {/* a piece per day, so nothing shows through the gaps of the sticky header */}
      {days.map((day, index) => (
        <div
          key={day.format('YYYY-MM-DD')}
          data-current-time={index === todayIndex ? 'true' : undefined}
          className="absolute start-0 end-0 h-0 flex items-center z-[15] pointer-events-none"
          style={{ gridColumn: `${index + 2} / ${index + 3}`, gridRow, top }}
        >
          {index === todayIndex ? (
            <>
              <div className="w-[3px] h-[12px] rounded-full bg-newTableTextFocused" />
              <div className="flex-1 h-[3px] bg-newTableTextFocused" />
            </>
          ) : (
            <div className="flex-1 h-[1px] bg-newTableTextFocused opacity-40" />
          )}
        </div>
      ))}
    </>
  );
};

// Current time line between the slots of the day view, as tall as the slot's bottom margin
const DayNowLine: FC<{ now: dayjs.Dayjs; className?: string }> = ({
  now,
  className,
}) => (
  <div
    data-current-time="true"
    className={clsx(
      'flex items-center h-[20px] shrink-0 pointer-events-none',
      className
    )}
  >
    {/* same format as the slot labels */}
    <NowTime time={now.format(isUSCitizen() ? 'hh:mm A' : 'LT')} />
    <div className="flex-1 h-[3px] bg-newTableTextFocused" />
  </div>
);

// Focus once per view/date or explicit Today click, never on a clock tick/refetch.
const useFocusCurrentTime = (
  ref: RefObject<HTMLDivElement | null>,
  date: string,
  loading: boolean,
  request: number,
  ready: number
) => {
  const focused = useRef('');
  useEffect(() => {
    focused.current = '';
  }, [date]);
  useEffect(() => {
    const key = `${date}:${request}`;
    if (loading || focused.current === key) return;
    const frame = requestAnimationFrame(() => {
      const container = ref.current;
      const marker = container?.querySelector<HTMLElement>(
        '[data-current-time="true"]'
      );
      if (!container || !marker) return;
      const top =
        marker.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop;
      container.scrollTo({
        top: Math.max(0, top - Math.max(90, container.clientHeight * 0.35)),
        behavior: 'instant',
      });
      focused.current = key;
    });
    return () => cancelAnimationFrame(frame);
  }, [date, loading, request, ready, ref]);
};

// Shared hook for post actions (edit, delete, statistics)
export const usePostActions = (onMutate?: () => void) => {
  const t = useT();
  const fetch = useFetch();
  const modal = useModals();
  const toaster = useToaster();
  const { canWrite } = useProfilePermissions();
  const { integrations, reloadCalendarView } = useCalendar();

  const mutate = useCallback(() => {
    reloadCalendarView();
    onMutate?.();
  }, [reloadCalendarView, onMutate]);

  const editPost = useCallback(
    (load: any, isDuplicate?: boolean, copy = false) =>
      async () => {
        if (!canWrite) return;
        // Existing published identities must never enter the scheduling composer.
        if (
          !isDuplicate &&
          (load.importedFromPlatform ||
            load.state === 'PUBLISHED' ||
            load.releaseId)
        ) {
          modal.openModal({
            title: t('post_edit_original', 'Edit on original platform'),
            withCloseButton: true,
            children: (
              <div className="flex flex-col gap-4">
                <p className="whitespace-pre-wrap">
                  {postContentPlainText(load.content)}
                </p>
                <p>{newDayjs(load.publishDate).format('DD/MM/YYYY HH:mm')}</p>
                {/^https?:\/\//i.test(load.releaseURL || '') && (
                  <a
                    href={load.releaseURL.split(',')[0]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {t('post_edit_original', 'Edit on original platform')}
                  </a>
                )}
                <p>
                  {t(
                    'post_edit_original_description',
                    'Edit this publication on the original platform, if editing is available there. Saving in the composer would not update the published post.'
                  )}
                </p>
              </div>
            ),
          });
          return;
        }
        const post = {
          ...load,
          publishDate: load.actualDate || load.publishDate,
        };

        let data: any;
        try {
          const response = await fetch(`/posts/group/${post.group}`);
          if (!response.ok) throw new Error('Post unavailable');
          data = await response.json();
        } catch {
          toaster.show(
            t('could_not_load_post', 'Could not load the post. Try again.'),
            'warning'
          );
          return;
        }
        if (!data?.posts?.length) {
          toaster.show(t('post_not_found', 'Post not found'), 'warning');
          mutate();
          return;
        }
        const date = !isDuplicate
          ? null
          : (await (await fetch('/posts/find-slot')).json()).date;
        const publishDate = fromUtc(date || data.posts[0].publishDate);
        const ExistingData = !isDuplicate
          ? ExistingDataContextProvider
          : Fragment;
        modal.openModal({
          id: 'add-edit-modal',
          closeOnClickOutside: false,
          removeLayout: true,
          closeOnEscape: false,
          withCloseButton: false,
          askClose: true,
          fullScreen: true,
          classNames: {
            modal: 'w-[100%] max-w-[1400px] text-textColor',
          },
          children: (
            <ExistingData value={data}>
              <AddEditModal
                {...(isDuplicate
                  ? {
                      onlyValues: data.posts.map(({ image, content }: any) => ({
                        image,
                        content,
                      })),
                    }
                  : {})}
                selectedChannels={
                  isDuplicate && !copy ? [data.integration] : undefined
                }
                allIntegrations={integrations.map((p) => ({ ...p }))}
                reopenModal={editPost(post, isDuplicate, copy)}
                mutate={mutate}
                integrations={
                  isDuplicate
                    ? integrations
                    : integrations
                        .slice(0)
                        .filter((f) => f.id === data.integration)
                        .map((p) => ({
                          ...p,
                          picture: data.integrationPicture,
                        }))
                }
                date={publishDate}
              />
            </ExistingData>
          ),
          size: '80%',
          title: ``,
        });
      },
    [integrations, fetch, modal, mutate, toaster, t, canWrite]
  );

  const copyDebugJson = useCallback(
    (post: any) => () => {
      modal.openModal({
        title: t('copy_debug_json', 'Copy Debug JSON'),
        closeOnClickOutside: true,
        closeOnEscape: true,
        withCloseButton: true,
        classNames: {
          modal: 'w-[100%] max-w-[500px]',
        },
        children: <DebugJsonModal post={post} />,
      });
    },
    [modal, t]
  );

  const deletePost = useCallback(
    (post: any) => async () => {
      if (
        !(await deleteDialog(
          post.importedFromPlatform
            ? t(
                'posts_sync_hide_confirm',
                'Hide this imported publication from Postiz? The original will remain on the social platform.'
              )
            : t(
                'are_you_sure_you_want_to_delete_post',
                'Are you sure you want to delete post?'
              ),
          undefined,
          undefined,
          undefined,
          true
        ))
      ) {
        return;
      }

      await fetch(`/posts/${post.group}`, {
        method: 'DELETE',
      });

      toaster.show(
        t('post_deleted_successfully', 'Post deleted successfully'),
        'success'
      );

      mutate();
    },
    [toaster, t, fetch, mutate]
  );

  const openStatistics = useCallback(
    (id: string) => () => {
      modal.openModal({
        title: t('statistics', 'Statistics'),
        closeOnClickOutside: true,
        closeOnEscape: true,
        withCloseButton: true,
        classNames: {
          modal: 'w-[100%] max-w-[1400px]',
        },
        children: <StatisticsModal postId={id} />,
        size: '80%',
      });
    },
    [modal, t]
  );

  const openMissingRelease = useCallback(
    (id: string) => () => {
      modal.openModal({
        title: t('connect_post', 'Connect Post'),
        closeOnClickOutside: true,
        closeOnEscape: true,
        withCloseButton: true,
        classNames: {
          modal: 'w-[100%] max-w-[800px]',
        },
        children: <MissingReleaseModal postId={id} onSuccess={mutate} />,
        size: '60%',
      });
    },
    [modal, t, mutate]
  );

  const openPost = useCallback(
    (post: Post) => async () => {
      // opened before the request so popup blockers still see the click
      const tab = window.open('', '_blank');
      if (!tab) {
        return;
      }
      tab.opener = null;
      let release = {
        releaseURL: '',
        pending: true,
        unavailable: false,
        reconnect: false,
      };
      try {
        release = await Promise.race([
          fetch(`/posts/${post.id}/release-url`).then((r) => r.json()),
          timer(5000).then(() => release),
        ]);
      } catch (e) {}
      if (release.unavailable) {
        tab.close();
        toaster.show(
          t('post_has_no_public_link', 'This post has no public link'),
          'warning'
        );
        return;
      }
      if (release.reconnect) {
        tab.close();
        toaster.show(
          t(
            'post_link_reconnect_channel',
            'Reconnect this channel to open the post link'
          ),
          'warning'
        );
        return;
      }
      // the platform has not released the post link yet, or the request
      // failed or took too long
      if (release.pending) {
        tab.close();
        toaster.show(
          t(
            'post_link_not_ready',
            'The post link is not available yet, please try again in a minute'
          ),
          'warning'
        );
        return;
      }
      // multi-target posts (several subreddits / communities / channels)
      // join their URLs with commas: open the first one
      tab.location.href = (release.releaseURL || post.releaseURL).split(',')[0];
    },
    [fetch, toaster, t]
  );

  return {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  };
};

// A day view slot is a minute of the user's day, on the day in view
const slotDate = (startDate: string, time: number) =>
  newDayjs(startDate)
    .hour(Math.floor(time / 60))
    .minute(time % 60);

// One day view slot. Memoized, so the now line's minute tick doesn't re-render the slots
const DaySlotColumn: FC<{ option: any[]; startDate: string }> = memo(
  ({ option, startDate }) => {
    const calendar = useCalendar();
    return (
      <CalendarContext.Provider
        value={{
          ...calendar,
          integrations: option.flatMap((p) => p.integration),
        }}
      >
        <CalendarColumn getDate={slotDate(startDate, option[0].time)} />
      </CalendarContext.Provider>
    );
  }
);

export const DayView = () => {
  const calendar = useCalendar();
  const { integrations, posts, postDates, startDate, loading, focusRequest } =
    calendar;
  const scrollRef = useRef<HTMLDivElement>(null);

  // Set dayjs locale based on current language
  const currentLanguage = i18next.resolvedLanguage || 'en';
  dayjs.locale(currentLanguage);

  const options = useMemo(() => {
    const day = newDayjs(startDate);
    // a recurring post comes with all its occurrences, only this day's make slots
    const createdPosts = posts
      .filter(
        (post) =>
          postDates.get(post).format('YYYY-MM-DD') === day.format('YYYY-MM-DD')
      )
      .map((post) => {
        const date = postDates.get(post);
        return {
          integration: [
            integrations.find((i) => i.id === post.integration.id)!,
          ],
          image: post?.integration?.picture || '',
          identifier: post?.integration?.providerIdentifier || '',
          id: post?.integration?.id || '',
          name: post?.integration?.name || '',
          time: date.hour() * 60 + date.minute(),
        };
      });
    // posting times are minutes of the UTC day, moved to the clock of the day
    // in view (on a DST change day, the ones before the change are an hour off)
    const offset = day.hour(12).utcOffset();
    return sortBy(
      Object.values(
        groupBy(
          [
            ...createdPosts,
            ...integrations.flatMap((p) =>
              p.time.flatMap((t) => ({
                integration: p,
                identifier: p?.identifier,
                name: p?.name,
                id: p?.id,
                image: p?.picture,
                time: (((t?.time + offset) % 1440) + 1440) % 1440,
              }))
            ),
          ],
          (p: any) => p.time
        )
      ),
      (p) => p[0].time
    );
  }, [integrations, posts, postDates, startDate]);

  // the now line goes right before the first upcoming slot, only on today
  const now = useNow();
  const nowIndex = useMemo(() => {
    if (!options.length || !newDayjs(startDate).isSame(now, 'day')) {
      return -1;
    }
    const upcoming = options.findIndex((option) =>
      slotDate(startDate, option[0].time).isAfter(now)
    );
    return upcoming === -1 ? options.length : upcoming;
  }, [options, startDate, now]);
  useFocusCurrentTime(
    scrollRef,
    startDate,
    loading,
    focusRequest,
    options.length
  );

  return (
    <div className="flex flex-col gap-[10px] flex-1 relative">
      <div
        ref={scrollRef}
        className="absolute start-0 top-0 w-full h-full flex flex-col overflow-auto scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor"
      >
        {options.map((option, index) => (
          <Fragment key={option[0].time}>
            {/* sits in the 20px gap under the previous slot */}
            {index === nowIndex && (
              <DayNowLine
                now={now}
                className={clsx(index > 0 && '-mt-[20px]')}
              />
            )}
            <div className="text-center text-[14px] min-h-[21px] shrink-0">
              {slotDate(startDate, option[0].time).format(
                isUSCitizen() ? 'hh:mm A' : 'LT'
              )}
            </div>
            <div
              key={option[0].time}
              className="min-h-[60px] shrink-0 rounded-[10px] flex justify-center items-center gap-[10px] mb-[20px]"
            >
              <DaySlotColumn option={option} startDate={startDate} />
            </div>
          </Fragment>
        ))}
        {nowIndex === options.length && (
          <DayNowLine now={now} className="-mt-[20px]" />
        )}
      </div>
    </div>
  );
};
export const WeekView = () => {
  const calendar = useCalendar();
  const { startDate, endDate, loading, focusRequest, posts } = calendar;
  const [mobileDay, setMobileDay] = useState(() =>
    newDayjs().isSameOrAfter(newDayjs(startDate), 'day') &&
    newDayjs().isSameOrBefore(newDayjs(endDate), 'day')
      ? newDayjs().format('YYYY-MM-DD')
      : startDate
  );
  useEffect(() => {
    setMobileDay((selected) =>
      selected >= startDate && selected <= endDate ? selected : startDate
    );
  }, [startDate, endDate]);
  const scrollRef = useRef<HTMLDivElement>(null);
  useFocusCurrentTime(
    scrollRef,
    startDate,
    loading,
    focusRequest,
    posts.length
  );
  const t = useT();

  // Use dayjs to get localized day names
  const localizedDays = useMemo(() => {
    const currentLanguage = i18next.resolvedLanguage || 'en';
    dayjs.locale(currentLanguage);

    const days = [];
    const weekStart = newDayjs(startDate);
    for (let i = 0; i < 7; i++) {
      const day = weekStart.add(i, 'day');
      days.push({
        name: day.format('dddd'),
        day: day.format('L'),
        date: day,
      });
    }
    return days;
  }, [i18next.resolvedLanguage, startDate]);

  return (
    <div className="flex flex-col text-textColor flex-1">
      <div
        className="hidden mobile:flex gap-1 overflow-x-auto pb-2"
        aria-label={t('week_days', 'Days of the week')}
      >
        {localizedDays.map((day) => (
          <button
            key={day.day}
            type="button"
            aria-pressed={mobileDay === day.date.format('YYYY-MM-DD')}
            onClick={() => setMobileDay(day.date.format('YYYY-MM-DD'))}
            className={clsx(
              'flex-1 min-w-[42px] rounded-lg px-1 py-2 text-xs',
              mobileDay === day.date.format('YYYY-MM-DD')
                ? 'bg-boxFocused text-textItemFocused'
                : 'bg-newTableHeader'
            )}
          >
            <span className="block">{day.date.format('ddd')}</span>
            <span className="block font-semibold">{day.date.format('D')}</span>
          </button>
        ))}
      </div>
      <div className="hidden mobile:flex flex-1 min-h-0">
        <CalendarContext.Provider
          value={{
            ...calendar,
            display: 'day',
            startDate: mobileDay,
            endDate: mobileDay,
          }}
        >
          <DayView />
        </CalendarContext.Provider>
      </div>
      <div className="flex-1 relative mobile:hidden">
        <div
          ref={scrollRef}
          className="grid [grid-template-columns:90px_repeat(7,_minmax(0,_1fr))] tablet:[grid-template-columns:72px_repeat(7,_minmax(100px,_1fr))] gap-[4px] rounded-[10px] absolute h-full start-0 top-0 w-full overflow-auto scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor"
        >
          <div className="z-10 bg-newTableHeader flex justify-center items-center flex-col h-[62px] rounded-[8px] sticky top-0"></div>
          {localizedDays.map((day, index) => (
            <div
              key={day.name}
              className="p-2 text-center bg-newTableHeader flex justify-center items-center flex-col h-[62px] rounded-[8px] sticky top-0 z-[20]"
            >
              <div className="text-[14px] font-[500] text-newTableText">
                {day.name}
              </div>
              <div
                className={clsx(
                  'text-[14px] font-[600] flex items-center justify-center gap-[6px]',
                  day.day === newDayjs().format('L') &&
                    'text-newTableTextFocused'
                )}
              >
                {day.day === newDayjs().format('L') && (
                  <div className="w-[6px] h-[6px] bg-newTableTextFocused rounded-full" />
                )}
                {day.day}
              </div>
            </div>
          ))}
          {hours.map((hour) => (
            <Fragment key={hour}>
              <div className="p-2 pe-4 tablet:px-[4px] text-center items-center justify-center flex text-[14px] tablet:text-[12px] tablet:whitespace-nowrap text-newTableText">
                {convertTimeFormatBasedOnLocality(hour)}
              </div>
              {localizedDays.map((day, indexDay) => (
                <Fragment
                  key={`${startDate}-${day.date.format('YYYY-MM-DD')}-${hour}`}
                >
                  <div className="relative">
                    <CalendarColumn
                      getDate={day.date.hour(hour).startOf('hour')}
                    />
                  </div>
                </Fragment>
              ))}
            </Fragment>
          ))}
          <WeekNowLine days={localizedDays.map((day) => day.date)} />
        </div>
      </div>
    </div>
  );
};
export const MonthView = () => {
  const calendar = useCalendar();
  const { startDate, posts, postDates } = calendar;
  const [mobileDay, setMobileDay] = useState(() =>
    newDayjs(startDate).isSame(newDayjs(), 'month')
      ? newDayjs().format('YYYY-MM-DD')
      : startDate
  );
  useEffect(() => {
    setMobileDay(
      newDayjs(startDate).isSame(newDayjs(), 'month')
        ? newDayjs().format('YYYY-MM-DD')
        : startDate
    );
  }, [startDate]);
  const dayCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of posts) {
      const day = postDates.get(post)?.format('YYYY-MM-DD');
      if (day) counts.set(day, (counts.get(day) || 0) + 1);
    }
    return counts;
  }, [posts, postDates]);
  const t = useT();

  // Use dayjs to get localized day names
  const localizedDays = useMemo(() => {
    const currentLanguage = i18next.resolvedLanguage || 'en';
    dayjs.locale(currentLanguage);

    const days = [];
    // Starting from Monday (1) to Sunday (7)
    for (let i = 1; i <= 7; i++) {
      days.push({
        name: newDayjs().day(i).format('dddd'),
        short: newDayjs().day(i).format('ddd'),
      });
    }
    return days;
  }, [i18next.resolvedLanguage]);

  const calendarDays = useMemo(() => {
    const monthStart = newDayjs(startDate);

    const startOfMonth = monthStart.startOf('month');

    // Calculate the day offset for Monday (isoWeekday() returns 1 for Monday)
    const startDayOfWeek = startOfMonth.isoWeekday(); // 1 for Monday, 7 for Sunday
    const daysBeforeMonth = startDayOfWeek - 1; // Days to show from the previous month

    // Get the start date (Monday of the first week that includes this month)
    const calendarStartDate = startOfMonth.subtract(daysBeforeMonth, 'day');

    // Create an array to hold the calendar days (6 weeks * 7 days = 42 days max)
    const calendarDays = [];
    let currentDay = calendarStartDate;
    for (let i = 0; i < 42; i++) {
      let label = 'current-month';
      if (currentDay.isBefore(monthStart.startOf('month'), 'day'))
        label = 'previous-month';
      if (currentDay.isAfter(monthStart.endOf('month'), 'day'))
        label = 'next-month';
      calendarDays.push({
        day: currentDay,
        label,
      });

      // Move to the next day
      currentDay = currentDay.add(1, 'day');
    }
    return calendarDays;
  }, [startDate]);

  return (
    <div className="flex flex-col text-textColor flex-1">
      <div
        className="hidden mobile:grid grid-cols-7 gap-1 pb-3"
        aria-label={t('choose_day', 'Choose a day')}
      >
        {localizedDays.map((day) => (
          <span
            key={day.name}
            className="text-center text-xs text-textItemBlur"
          >
            {day.short}
          </span>
        ))}
        {calendarDays.map(({ day, label }) => {
          const key = day.format('YYYY-MM-DD');
          return (
            <button
              key={key}
              type="button"
              disabled={label !== 'current-month'}
              aria-pressed={mobileDay === key}
              aria-label={`${day.format('L')} · ${dayCounts.get(key) || 0} ${t(
                'posts',
                'posts'
              )}`}
              onClick={() => setMobileDay(key)}
              className={clsx(
                'relative min-h-[36px] rounded-md text-sm',
                mobileDay === key
                  ? 'bg-boxFocused text-textItemFocused'
                  : 'bg-newTableHeader',
                label !== 'current-month' && 'opacity-40'
              )}
            >
              {day.format('D')}
              {!!dayCounts.get(key) && (
                <span
                  aria-hidden
                  className="absolute bottom-1 start-1/2 h-1 w-1 rounded-full bg-btnPrimary"
                />
              )}
            </button>
          );
        })}
      </div>
      <div className="hidden mobile:flex flex-1 min-h-0">
        <CalendarContext.Provider
          value={{
            ...calendar,
            display: 'day',
            startDate: mobileDay,
            endDate: mobileDay,
          }}
        >
          <DayView />
        </CalendarContext.Provider>
      </div>
      <div className="flex-1 flex relative mobile:hidden">
        {/* on phones the whole month fits the width, posts show as channel avatars */}
        <div className="grid grid-cols-7 tablet:[grid-template-columns:repeat(7,_minmax(100px,_1fr))] mobile:!grid-cols-7 grid-rows-[62px_auto] mobile:grid-rows-[36px_auto] gap-[4px] mobile:gap-[2px] rounded-[10px] absolute start-0 top-0 overflow-auto w-full h-full scrollbar scrollbar-thumb-tableBorder scrollbar-track-secondary">
          {localizedDays.map((day) => (
            <div
              key={day.name}
              className="z-[20] p-2 mobile:p-0 bg-newTableHeader flex justify-center items-center flex-col h-[62px] mobile:h-[36px] rounded-[8px] sticky top-0"
            >
              <div className="mobile:hidden">{day.name}</div>
              <div className="hidden mobile:block text-[13px]">{day.short}</div>
            </div>
          ))}
          {calendarDays.map((date, index) => (
            <div
              key={index}
              className="text-center items-center justify-center flex mobile:min-w-0"
            >
              <CalendarColumn
                getDate={newDayjs(date.day).endOf('day')}
                randomHour={true}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
export const ListView = () => {
  const t = useT();
  const user = useUser();
  const {
    integrations,
    loading,
    listPosts,
    listState,
    listPage,
    listPageSize,
    listTotal,
    listTotalPages,
    setListPage,
    setListPageSize,
    listRange,
    customer,
    setFilters,
  } = useCalendar();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [listPage, listPageSize, listState, listRange]);
  const emptyMessage =
    listState === 'scheduled'
      ? t('no_upcoming_posts', 'No upcoming posts scheduled')
      : listState === 'draft'
      ? t('no_draft_posts', 'No draft posts')
      : listState === 'published'
      ? t('no_published_posts', 'No published posts')
      : t('no_posts', 'No posts');

  // Use shared post actions hook
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions();

  // Group posts by date
  const groupedPosts = useMemo(() => {
    const groups: { [key: string]: any[] } = {};
    listPosts.forEach((post) => {
      const dateKey = fromUtc(post.publishDate).format('YYYY-MM-DD');
      if (!groups[dateKey]) {
        groups[dateKey] = [];
      }
      groups[dateKey].push(post);
    });
    return Object.entries(groups);
  }, [listPosts]);

  if (loading) {
    return (
      <div className="flex flex-col flex-1 items-center justify-center">
        <div className="text-textColor">{t('loading', 'Loading...')}</div>
      </div>
    );
  }

  if (listPosts.length === 0) {
    return (
      <div className="flex flex-col flex-1 items-center justify-center">
        <div className="text-textColor text-[16px]">{emptyMessage}</div>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex-1 relative">
        <div
          ref={listRef}
          className="absolute start-0 top-0 w-full h-full flex flex-col overflow-auto scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor"
        >
          {groupedPosts.map(([dateKey, datePosts]) => (
            <Fragment key={dateKey}>
              <button
                type="button"
                className="sticky top-0 z-20 bg-newBgColorInner py-2 text-start text-sm font-semibold px-3"
                onClick={() =>
                  setFilters({
                    startDate: dateKey,
                    endDate: dateKey,
                    display: 'day',
                    customer,
                  })
                }
                aria-label={`${t('view_day', 'View day')}: ${newDayjs(
                  dateKey
                ).format('L')}`}
              >
                {newDayjs(dateKey).format(
                  isUSCitizen() ? 'dddd, MMMM D, YYYY' : 'dddd, D MMMM YYYY'
                )}
              </button>
              <div className="flex flex-col gap-[10px] mb-[20px] px-[10px]">
                {datePosts.map((post) => (
                  <CalendarItem
                    key={post.id}
                    display="day"
                    isBeforeNow={fromUtc(post.publishDate).isBefore(newDayjs())}
                    date={fromUtc(post.publishDate)}
                    state={post.state}
                    statistics={openStatistics(post.id)}
                    missingRelease={openMissingRelease(post.id)}
                    openPost={openPost(post)}
                    editPost={editPost(post, false)}
                    duplicatePost={editPost(post, true)}
                    copyToChannel={editPost(post, true, true)}
                    copyDebugJson={
                      user?.isSuperAdmin ? copyDebugJson(post) : undefined
                    }
                    post={post}
                    integrations={integrations}
                    deletePost={deletePost(post)}
                    showTime={true}
                  />
                ))}
              </div>
            </Fragment>
          ))}
        </div>
      </div>
      <Pagination
        current={listPage}
        totalPages={listTotalPages}
        total={listTotal}
        pageSize={listPageSize}
        setPageSize={setListPageSize}
        setPage={setListPage}
        loading={loading}
      />
    </div>
  );
};

export const Calendar = () => {
  const calendar = useCalendar();
  const t = useT();
  const { display, postsPanelOpen, setPostsPanelOpen } = calendar;
  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0">
      {display !== 'list' && (
        <div className="flex justify-end pb-2 mobile:hidden">
          <Button
            onClick={() => setPostsPanelOpen(!postsPanelOpen)}
            aria-expanded={postsPanelOpen}
          >
            {t('calendar_posts_panel', 'Posts panel')}
          </Button>
        </div>
      )}
      <div className="flex flex-1 min-h-0 min-w-0 gap-3">
        <div className="flex flex-col flex-1 min-w-0 min-h-0">
          {display === 'list' ? (
            <ListView />
          ) : display === 'day' ? (
            <DayView />
          ) : display === 'week' ? (
            <WeekView />
          ) : (
            <MonthView />
          )}
        </div>
        {display !== 'list' && postsPanelOpen && (
          <aside
            aria-label={t('calendar_posts_panel', 'Posts panel')}
            className="w-[360px] max-w-[40%] flex flex-col border-s border-newTableBorder ps-3 min-h-0 mobile:hidden"
          >
            <div className="flex flex-wrap gap-2 mb-3">
              {(['scheduled', 'draft', 'published'] as const).map((state) => (
                <button
                  key={state}
                  type="button"
                  className="rounded-lg p-2 bg-newSettings focus-visible:ring-2 focus-visible:ring-btnPrimary"
                  aria-pressed={calendar.listState === state}
                  onClick={() => calendar.setListState(state)}
                >
                  {t(state, state)}
                </button>
              ))}
            </div>
            <p className="text-xs text-textItemBlur mb-2">
              {t(
                'calendar_panel_scope',
                'All dates, with the same channel, format and search filters.'
              )}
            </p>
            <CalendarContext.Provider
              value={{ ...calendar, loading: calendar.listLoading }}
            >
              <ListView />
            </CalendarContext.Provider>
          </aside>
        )}
      </div>
    </div>
  );
};
export const CalendarColumn: FC<{
  getDate: dayjs.Dayjs;
  randomHour?: boolean;
}> = memo((props) => {
  const t = useT();

  const { getDate, randomHour } = props;
  const user = useUser();
  const { canWrite } = useProfilePermissions();
  const {
    integrations,
    posts,
    postDates,
    changeDate,
    display,
    reloadCalendarView,
    sets,
    signature,
    loading,
    currentHour,
    setFilters,
    setListRange,
    customer,
  } = useCalendar();
  const modal = useModals();
  const fetch = useFetch();
  const toaster = useToaster();

  // Use shared post actions hook
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions();
  const postList = useMemo(() => {
    if (display === 'week') {
      const start = getDate.startOf('hour').valueOf();
      const end = getDate.endOf('hour').valueOf();
      return posts.filter((post) => {
        const time = postDates.get(post).valueOf();
        return time >= start && time < end;
      });
    }
    const format = display === 'day' ? 'YYYY-MM-DD HH:mm' : 'DD/MM/YYYY';
    const cell = getDate.format(format);
    return posts.filter((post) => postDates.get(post).format(format) === cell);
  }, [posts, postDates, display, getDate]);
  const [showAll, setShowAll] = useState(false);
  const showAllFunc = useCallback(() => {
    setShowAll(true);
  }, []);
  const showLessFunc = useCallback(() => {
    setShowAll(false);
  }, []);
  const list = useMemo(() => {
    if (showAll) {
      return postList;
    }
    return postList.slice(0, 3);
  }, [postList, showAll]);

  // currentHour comes from one shared clock, so passed hours get blocked
  // while the calendar stays open
  const isBeforeNow = useMemo(
    () => getDate.startOf('hour').isBefore(currentHour),
    [getDate, currentHour]
  );

  const [{ canDrop }, drop] = useDrop(
    () => ({
      accept: 'post',
      drop: async (item: any) => {
        if (isBeforeNow) return;

        // Find the post to check its state
        const post = posts.find((p) => p.id === item.id);
        let action: 'schedule' | 'update' = 'schedule';

        // Check if post is already published or queued in the past
        if (
          post &&
          (post.state === 'PUBLISHED' ||
            (post.state === 'QUEUE' &&
              dayjs().isAfter(dayjs.utc(post.publishDate))))
        ) {
          const whatToDo = await new Promise<'schedule' | 'update' | 'cancel'>(
            (resolve) => {
              modal.openModal({
                title: t('what_do_you_want_to_do', 'What do you want to do?'),
                children: (
                  <div className="flex flex-col">
                    <div className="text-[20px] mb-[20px]">
                      {t(
                        'post_already_published_republish_warning',
                        'This post was already published. Republishing will publish it again to'
                      )}{' '}
                      {post.integration?.name} {t('republish_at', 'at')}{' '}
                      {getDate.format('DD/MM/YYYY HH:mm')}.
                      {(!!item.interval || !!post.intervalInDays) && (
                        <div className="mt-[10px]">
                          {t(
                            'republish_recurring_note',
                            'This is a recurring post: your changes apply to all future recurrences starting now.'
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex w-full gap-[10px]">
                      <div className="flex-1 flex">
                        <Button
                          type="button"
                          className="flex-1"
                          onClick={() => {
                            modal.closeAll();
                            resolve('update');
                          }}
                        >
                          {t(
                            'just_update_post_details',
                            'Just update the post details'
                          )}
                        </Button>
                      </div>
                      <div className="flex-1 flex">
                        <Button
                          type="button"
                          className="flex-1"
                          onClick={() => {
                            modal.closeAll();
                            resolve('schedule');
                          }}
                        >
                          {t('republish_the_post', 'Republish the post')}
                        </Button>
                      </div>
                    </div>
                  </div>
                ),
                onClose: () => resolve('cancel'),
              });
            }
          );

          if (whatToDo === 'cancel') {
            return;
          }
          action = whatToDo;
        }

        const response = await fetch(`/posts/${item.id}/date`, {
          method: 'PUT',
          body: JSON.stringify({
            date: getDate.utc().format('YYYY-MM-DDTHH:mm:ss'),
            action,
            ...(action === 'schedule' ? { republish: true } : {}),
          }),
        });

        if (!response.ok) {
          const { message } = await response.json().catch(() => ({} as any));
          toaster.show(
            (Array.isArray(message) ? message[0] : message) ||
              t('could_not_save_post', 'Could not save the post.'),
            'warning'
          );
          return;
        }

        if (!item.interval) {
          changeDate(item.id, getDate);
        }
        if (item.interval || action === 'schedule') {
          reloadCalendarView();
        }
      },
      collect: (monitor) => ({
        canDrop: isBeforeNow
          ? false
          : !!monitor.canDrop() && !!monitor.isOver(),
      }),
    }),
    [posts, isBeforeNow]
  );

  const addModal = useCallback(async () => {
    const set: any = !sets.length
      ? undefined
      : await new Promise((resolve) => {
          modal.openModal({
            title: t('select_set', 'Select a Set'),
            closeOnClickOutside: true,
            askClose: false,
            closeOnEscape: true,
            withCloseButton: true,
            onClose: () => resolve('exit'),
            children: (
              <SetSelectionModal
                sets={sets}
                onSelect={(selectedSet) => {
                  resolve(selectedSet);
                  modal.closeAll();
                }}
                onContinueWithoutSet={() => {
                  resolve(undefined);
                  modal.closeAll();
                }}
              />
            ),
          });
        });

    if (set === 'exit') return;

    modal.openModal({
      id: 'add-edit-modal',
      closeOnClickOutside: false,
      removeLayout: true,
      closeOnEscape: false,
      withCloseButton: false,
      askClose: true,
      fullScreen: true,
      classNames: {
        modal: 'w-[100%] max-w-[1400px] text-textColor',
      },
      children: (
        <AddEditModal
          allIntegrations={integrations.map((p) => ({
            ...p,
          }))}
          integrations={integrations.slice(0).map((p) => ({
            ...p,
          }))}
          mutate={reloadCalendarView}
          {...(signature?.id && !set
            ? {
                onlyValues: [
                  {
                    content: '\n' + signature.content,
                  },
                ],
              }
            : {})}
          date={
            randomHour
              ? getDate.hour(Math.floor(Math.random() * 24))
              : getDate.format('YYYY-MM-DDTHH:mm:ss') ===
                newDayjs().startOf('hour').format('YYYY-MM-DDTHH:mm:ss')
              ? newDayjs().add(10, 'minute')
              : getDate
          }
          {...(set?.content ? { set: JSON.parse(set.content) } : {})}
          reopenModal={() => ({})}
        />
      ),
      size: '80%',
    });
  }, [integrations, getDate, sets, signature]);

  const addProvider = useAddProvider();
  return (
    <div
      className={clsx(
        'flex flex-col w-full min-h-full relative',
        isBeforeNow && 'repeated-strip',
        loading && 'animate-pulse',
        isBeforeNow
          ? 'cursor-not-allowed'
          : 'border border-newTextColor/5 rounded-[8px]'
      )}
      ref={drop as any}
    >
      {display === 'month' && (
        <div
          className={clsx(
            'pt-[3px] text-[14px] mobile:pt-[2px] mobile:text-[12px] flex justify-center'
          )}
        >
          <button
            type="button"
            aria-label={`${t(
              'view_day_posts',
              'View posts for day'
            )}: ${getDate.format('L')}`}
            onClick={() => {
              const key = getDate.format('YYYY-MM-DD');
              setListRange(`day:${key}`);
              setFilters({
                startDate: key,
                endDate: key,
                display: 'list',
                customer,
              });
            }}
            className={clsx(
              'h-[24px] min-w-[24px] px-[5px] mobile:h-[20px] mobile:min-w-[20px] mobile:px-[4px] rounded-[6px] flex items-center justify-center',
              getDate.isSame(currentHour, 'day') &&
                'bg-newTableTextFocused text-black font-[600]'
            )}
          >
            {getDate.date()}
          </button>
        </div>
      )}
      <div
        className={clsx(
          'relative flex flex-col flex-1 text-white rounded-[8px] min-h-[70px]',
          display === 'month' && 'mobile:min-h-[44px]',
          canDrop && 'border border-[#612BD3]'
        )}
      >
        <div
          className={clsx(
            'flex-col text-[12px] pointer w-full flex scrollbar scrollbar-thumb-tableBorder scrollbar-track-secondary',
            isBeforeNow ? 'flex-1' : 'cursor-pointer',
            isBeforeNow && postList.length === 0 && 'col-calendar',
            // the "Date passed" hint is wider than a phone month cell
            display === 'month' && 'mobile:before:hidden'
          )}
          {...(isBeforeNow &&
            postList.length === 0 && {
              'data-date-passed': t('date_passed', 'Date passed'),
            })}
        >
          {loading && (
            <div className="h-full w-full p-[5px] animate-pulse absolute left-0 top-0 z-[50]">
              <div className="h-full w-full bg-newSettings rounded-[10px]" />
            </div>
          )}
          {list.map((post) => (
            <div
              key={post.id}
              className={clsx(
                'text-textColor p-[2.5px] relative flex flex-col justify-center items-center'
              )}
            >
              <div
                className={clsx(
                  'relative w-full flex flex-col items-center p-[2.5px]',
                  display === 'month' && 'mobile:p-0'
                )}
              >
                <CalendarItem
                  display={display as 'day' | 'week' | 'month'}
                  isBeforeNow={isBeforeNow}
                  date={getDate}
                  state={post.state}
                  statistics={openStatistics(post.id)}
                  missingRelease={openMissingRelease(post.id)}
                  openPost={openPost(post)}
                  editPost={editPost(post, false)}
                  duplicatePost={editPost(post, true)}
                  copyToChannel={editPost(post, true, true)}
                  copyDebugJson={
                    user?.isSuperAdmin ? copyDebugJson(post) : undefined
                  }
                  post={post}
                  integrations={integrations}
                  deletePost={deletePost(post)}
                />
              </div>
            </div>
          ))}
          {!showAll && postList.length > 3 && (
            <div
              className="text-center hover:underline py-[5px] text-textColor"
              onClick={showAllFunc}
            >
              <span className={clsx(display === 'month' && 'mobile:hidden')}>
                {t('show_more', '+ Show more')} ({postList.length - 3})
              </span>
              {display === 'month' && (
                <span className="hidden mobile:inline">
                  +{postList.length - 3}
                </span>
              )}
            </div>
          )}
          {showAll && postList.length > 3 && (
            <div
              className="text-center hover:underline py-[5px]"
              onClick={showLessFunc}
            >
              <span className={clsx(display === 'month' && 'mobile:hidden')}>
                {t('show_less', '- Show less')}
              </span>
              {display === 'month' && (
                <ChevronUpIcon size={16} className="hidden mobile:inline" />
              )}
            </div>
          )}
        </div>
        {!isBeforeNow && canWrite && (
          <div
            className="pb-[2.5px] px-[5px] flex-1 flex"
            onClick={integrations.length ? addModal : addProvider}
          >
            <div
              className={clsx(
                display === ('month' as any)
                  ? 'flex-1 min-h-[40px] w-full'
                  : !postList.length
                  ? 'min-h-full w-full p-[5px]'
                  : 'min-h-[40px] w-full',
                'flex items-center justify-center cursor-pointer pb-[2.5px]'
              )}
            >
              {display !== 'day' && (
                <div
                  className={clsx(
                    'group hover:before:h-[30px] w-full h-full rounded-[10px] flex justify-center items-center text-white'
                  )}
                >
                  {/* z-[16]: above the now line (z-[15]), under the sticky day headers (z-[20]) */}
                  <div
                    className={`group-hover:before:content-["+"] pb-[5px] flex justify-center items-center rounded-[8px] transition-all group-hover:bg-btnPrimary w-full h-full max-w-[40px] max-h-[40px] relative z-[16]`}
                  />
                </div>
              )}
              {display === 'day' && (
                <div
                  className={`w-full h-full rounded-[10px] py-[10px] flex-wrap hover:border hover:border-seventh flex justify-center items-center gap-[20px] mobile:gap-[12px] opacity-30 grayscale hover:grayscale-0 hover:opacity-100`}
                >
                  {integrations.map((selectedIntegrations) => (
                    <div
                      className="relative"
                      key={selectedIntegrations.identifier}
                    >
                      <div
                        className={clsx(
                          'relative w-[34px] h-[34px] rounded-[8px] flex justify-center items-center filter transition-all duration-500'
                        )}
                      >
                        <SafeImage
                          src={
                            selectedIntegrations.picture || '/no-picture.jpg'
                          }
                          className="rounded-[8px]"
                          alt={selectedIntegrations.identifier}
                          width={32}
                          height={32}
                        />
                        <PlatformIconBadge
                          identifier={selectedIntegrations.identifier}
                          size={20}
                          className="rounded-[8px] absolute z-10 -bottom-[5px] -end-[5px] border border-fifth"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
export const PostPreviewFrame: FC<{ postId: string; share: boolean }> = ({
  postId,
  share,
}) => {
  const t = useT();
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  useEffect(() => {
    if (status !== 'loading') return;
    const timeout = setTimeout(() => setStatus('error'), 20000);
    return () => clearTimeout(timeout);
  }, [attempt, status]);
  return (
    <div
      className="relative flex-1 min-h-0 overflow-hidden"
      aria-busy={status === 'loading'}
    >
      {status !== 'ready' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-newBgColorInner">
          <div role={status === 'error' ? 'alert' : 'status'}>
            {status === 'error'
              ? t(
                  'post_preview_load_failed',
                  'The preview could not be loaded. Try again.'
                )
              : t('loading_preview', 'Loading preview…')}
          </div>
          {status === 'error' && (
            <Button
              onClick={() => {
                setStatus('loading');
                setAttempt((n) => n + 1);
              }}
            >
              {t('try_again', 'Try again')}
            </Button>
          )}
        </div>
      )}
      <iframe
        key={attempt}
        className="absolute inset-0 h-full w-full border-0"
        title={t('preview_post', 'Preview post')}
        src={`/p/${encodeURIComponent(postId)}?private=true${
          share ? '&share=true' : ''
        }`}
        onLoad={(event) => {
          const frame = event.currentTarget;
          // An iframe fires an initial about:blank load before the actual page.
          try {
            if (frame.contentWindow?.location.href === 'about:blank') return;
            setStatus(
              frame.contentDocument?.querySelector(
                '[data-post-preview-content]'
              )
                ? 'ready'
                : 'error'
            );
          } catch {
            setStatus('error');
          }
        }}
        onError={() => setStatus('error')}
      />
    </div>
  );
};

// Media rendering adapted from PostQueen f8e33f5, retaining our status and action controls.
const CalendarMediaThumb: FC<{
  media: { src: string; video: boolean } | null;
  display: string;
}> = ({ media, display }) => {
  if (!media) return null;
  const videoFile =
    media.video && /\.(mp4|mov|webm|m4v)(?:[?#]|$)/i.test(media.src);
  return (
    <span
      data-calendar-media={display}
      className={clsx(
        'relative shrink-0 overflow-hidden rounded bg-newSettings',
        display === 'month'
          ? 'h-5 w-5 mobile:hidden'
          : display === 'week'
          ? 'h-8 w-8'
          : 'h-14 w-14'
      )}
    >
      {videoFile ? (
        <video
          className="h-full w-full object-cover"
          src={`${media.src.split('#')[0]}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          aria-hidden
        />
      ) : (
        <img
          className="h-full w-full object-cover"
          src={media.src}
          alt=""
          loading="lazy"
          decoding="async"
        />
      )}
      {media.video && (
        <span
          aria-hidden
          className="absolute inset-0 grid place-items-center bg-black/20 text-white"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
            <path d="M9 6.8v10.4L18 12 9 6.8Z" />
          </svg>
        </span>
      )}
    </span>
  );
};

export const CalendarItem: FC<{
  date: dayjs.Dayjs;
  isBeforeNow: boolean;
  editPost: () => void;
  duplicatePost: () => void;
  copyToChannel: () => void;
  copyDebugJson?: () => void;
  deletePost: () => void;
  statistics: () => void;
  missingRelease?: () => void;
  openPost: () => void;
  integrations: Integrations[];
  state: State;
  display: 'day' | 'week' | 'month';
  showTime?: boolean;
  post: Post & {
    integration: Integration;
    format?: PostFormat;
    isTrialReel?: boolean;
    remoteDeletionSupported?: boolean;
    mediaPreview?: { src: string; video: boolean } | null;
    tags: {
      tag: Tags;
    }[];
  };
}> = memo((props) => {
  const t = useT();
  const { canWrite } = useProfilePermissions();
  const {
    editPost,
    statistics,
    duplicatePost,
    copyToChannel,
    copyDebugJson,
    post,
    date,
    isBeforeNow,
    state,
    display,
    deletePost,
    showTime,
    missingRelease,
    openPost,
  } = props;
  const formatLabel =
    post.format === 'story'
      ? t('story', 'Story')
      : post.format === 'video'
      ? t('video', 'Video')
      : post.format === 'carousel'
      ? t('carousel', 'Carousel')
      : t('feed', 'Feed');
  const remoteDeleted = Boolean((post as any).remoteDeleted);
  const overdueDraft =
    state === 'DRAFT' && fromUtc(post.publishDate).isBefore(newDayjs());
  const { disableXAnalytics } = useVariables();
  const modals = useModals();
  // Revisao unificada na pagina /p/:id (post na integra + aprovar/comentar). O
  // Visualizador nao recebe ?share (sem botao de compartilhar link); a agencia
  // recebe, para tambem gerar o link externo.
  const user = useUser();
  const showCreationMethodBadge =
    user?.impersonate &&
    post.creationMethod &&
    post.creationMethod !== 'UNKNOWN';
  const preview = () => {
    modals.openModal({
      id: `post-preview-${post.id}`,
      title: t('preview_post', 'Preview post'),
      fullScreen: true,
      size: '80vw',
      height: '80vh',
      withCloseButton: true,
      children: (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            role="group"
            aria-label={t('post_actions', 'Post actions')}
            className="flex shrink-0 flex-wrap gap-1 border-b border-newTableBorder p-2"
          >
            {renderActionItems(false)}
          </div>
          <PostPreviewFrame postId={post.id} share={canWrite} />
        </div>
      ),
    });
  };
  const openComposer = (action: () => void) => {
    modals.closeById(`post-preview-${post.id}`);
    action();
  };
  const fetchRemote = useFetch();
  const toastRemote = useToaster();
  const [deletingRemote, setDeletingRemote] = useState(false);
  const deletingRemoteRef = useRef(false);
  const deleteRemote = async () => {
    if (deletingRemoteRef.current) return;
    deletingRemoteRef.current = true;
    setDeletingRemote(true);
    try {
      const read = await fetchRemote(`/posts/${post.id}/remote-deletion`);
      if (!read.ok) throw new Error();
      const info = await read.json();
      if (!info.supported) {
        toastRemote.show(
          t(
            'remote_delete_unsupported',
            'This connection does not support deletion from the network.'
          ),
          'warning'
        );
        return;
      }
      if (info.status !== 'not_requested') {
        toastRemote.show(
          info.status === 'deleted'
            ? t(
                'remote_delete_done',
                'Deleted from the network. Local history retained.'
              )
            : t(
                'remote_delete_unknown',
                'Deletion is unconfirmed. Check the network; do not resend.'
              ),
          'warning'
        );
        return;
      }
      if (
        !(await deleteDialog(
          t(
            'remote_delete_confirm',
            'Permanently delete this publication from the network? The entire carousel will be deleted. This cannot be undone.'
          ) +
            `\n${post.integration.name}\n${
              info.remoteId
            }\n${postContentPlainText(post.content).slice(0, 200)}`
        ))
      )
        return;
      const response = await fetchRemote(`/posts/${post.id}/delete-remote`, {
        method: 'POST',
        body: JSON.stringify({
          version: info.version,
          confirmRemoteId: info.remoteId,
        }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        toastRemote.show(
          failure?.code === 'INSTAGRAM_DELETE_PERMISSION_REQUIRED' ||
            failure?.code === 'FACEBOOK_USER_TOKEN_REQUIRED' ||
            failure?.code === 'INSTAGRAM_DELETE_ACCESS_REQUIRED'
            ? t(
                'remote_delete_permission',
                'Reconnect through Facebook Login with instagram_manage_contents approved. No deletion was confirmed.'
              )
            : t(
                'remote_delete_failed',
                'Could not confirm deletion. Read the current status before retrying.'
              ),
          'warning'
        );
        return;
      }
      const result = await response.json();
      toastRemote.show(
        result.status === 'deleted'
          ? t(
              'remote_delete_done',
              'Deleted from the network. Local history retained.'
            )
          : t(
              'remote_delete_unknown',
              'Deletion is unconfirmed. Check the network; do not resend.'
            ),
        'warning'
      );
    } catch {
      toastRemote.show(
        t(
          'remote_delete_failed',
          'Could not confirm deletion. Read the current status before retrying.'
        ),
        'warning'
      );
    } finally {
      deletingRemoteRef.current = false;
      setDeletingRemote(false);
    }
  };
  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toastRemote.show(t('post_action_copied', 'Copied.'), 'success');
    } catch {
      toastRemote.show(
        t('post_action_copy_failed', 'Could not copy. Try again.'),
        'warning'
      );
    }
  };
  const copyPostLink = async () => {
    const id = encodeURIComponent(post.id);
    try {
      // A transferred post can still be previewed by its team, but its
      // old public ID-only link no longer works for external reviewers.
      const response = await fetchRemote(`/public/posts/${id}`);
      if (!response.ok) throw new Error();
      const preview = await response.json();
      if (!Array.isArray(preview)) throw new Error();
      if (preview.length) {
        return copyText(`${window.location.origin}/p/${id}`);
      }
      toastRemote.show(
        t(
          'post_action_review_only',
          'Sharing this post requires a client review link.'
        ),
        'warning'
      );
      if (canWrite) openReviewLinks();
    } catch {
      toastRemote.show(
        t('post_action_copy_failed', 'Could not copy. Try again.'),
        'warning'
      );
    }
  };
  const [actionPosition, setActionPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const actionButton = useRef<HTMLButtonElement>(null);
  const actionPopup = useRef<HTMLDivElement>(null);
  const openActions = () => {
    if (actionPosition) {
      setActionPosition(null);
      return;
    }
    const rect = actionButton.current?.getBoundingClientRect();
    if (rect)
      setActionPosition({
        x: Math.max(8, Math.min(rect.right - 232, window.innerWidth - 240)),
        y: rect.bottom + 4,
      });
  };
  useLayoutEffect(() => {
    if (!actionPosition || !actionPopup.current) return;
    const rect = actionPopup.current.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) {
      setActionPosition({
        ...actionPosition,
        y: Math.max(8, window.innerHeight - rect.height - 8),
      });
      return;
    }
    // Scrolling on focus would trigger the global scroll listener and close
    // this portal immediately when opening it from a scrolled calendar/list.
    actionPopup.current.querySelector('button')?.focus({ preventScroll: true });
  }, [actionPosition]);
  useEffect(() => {
    if (!actionPosition) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (
        !actionPopup.current?.contains(target) &&
        !actionButton.current?.contains(target)
      )
        setActionPosition(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setActionPosition(null);
        actionButton.current?.focus({ preventScroll: true });
      }
    };
    const resize = () => setActionPosition(null);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('scroll', outside, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', resize);
    };
  }, [actionPosition]);
  const renderActionItems = (includePreview = true) => (
    <>
      {editOriginal && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          title={t(
            'post_edit_original_description',
            'Edit this publication on the original platform, if editing is available there. Saving in the composer would not update the published post.'
          )}
          onClick={openPost}
        >
          {t('post_edit_original', 'Edit on original platform')}
        </button>
      )}
      {editable && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={() => openComposer(editPost)}
        >
          {t('edit_post', 'Edit post')}
        </button>
      )}
      {editable && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={() => openComposer(editPost)}
        >
          {t('post_action_change_date', 'Change date and time')}
        </button>
      )}
      {canWrite && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={() => openComposer(duplicatePost)}
        >
          {t('duplicate_post', 'Duplicate post')}
        </button>
      )}
      {canWrite && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={() => openComposer(copyToChannel)}
        >
          {t('post_action_copy_channel', 'Copy to another network')}
        </button>
      )}
      {includePreview && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={preview}
        >
          {t('preview_post', 'Preview post')}
        </button>
      )}
      <button
        type="button"
        role={includePreview ? 'menuitem' : undefined}
        className="p-2 text-start hover:bg-newColColor"
        onClick={() => copyText(postContentPlainText(post.content))}
      >
        {t('post_action_copy_caption', 'Copy caption')}
      </button>
      <button
        type="button"
        role={includePreview ? 'menuitem' : undefined}
        className="p-2 text-start hover:bg-newColColor"
        onClick={copyPostLink}
      >
        {t('post_action_copy_link', 'Copy post link')}
      </button>
      {canWrite && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={openReviewLinks}
        >
          {t('client_review_links', 'Client review links')}
        </button>
      )}
      {post.releaseURL?.startsWith('http') && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={openPost}
        >
          {t('posts_sync_view_original', 'View original publication')}
        </button>
      )}
      {post.releaseURL?.startsWith('https://') && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={() => copyText(post.releaseURL!)}
        >
          {t('post_action_copy_network_link', 'Copy network link')}
        </button>
      )}
      {post.releaseId &&
        !(post.integration.providerIdentifier === 'x' && disableXAnalytics) && (
          <button
            type="button"
            role={includePreview ? 'menuitem' : undefined}
            className="p-2 text-start hover:bg-newColColor"
            onClick={post.releaseId === 'missing' ? missingRelease : statistics}
          >
            {t('statistics', 'Statistics')}
          </button>
        )}
      {copyDebugJson && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start hover:bg-newColColor"
          onClick={copyDebugJson}
        >
          {t('copy_debug_json', 'Copy Debug JSON')}
        </button>
      )}
      {canWrite &&
        state === 'PUBLISHED' &&
        post.releaseId &&
        !remoteDeleted &&
        post.remoteDeletionSupported && (
          <button
            type="button"
            role={includePreview ? 'menuitem' : undefined}
            disabled={deletingRemote}
            className="p-2 text-start text-red-500 hover:bg-newColColor disabled:opacity-50"
            onClick={deleteRemote}
          >
            {t('delete_from_network', 'Delete from network')}
          </button>
        )}
      {canWrite && (
        <button
          type="button"
          role={includePreview ? 'menuitem' : undefined}
          className="p-2 text-start text-red-500 hover:bg-newColColor"
          onClick={deletePost}
        >
          {t('remove_from_postiz', 'Remove from Mali Posts')}
        </button>
      )}
    </>
  );
  const renderActions = () =>
    actionPosition &&
    createPortal(
      <div
        ref={actionPopup}
        id={`post-actions-${post.id}`}
        role="menu"
        aria-label={t('post_actions', 'Post actions')}
        className="fixed z-[10000] flex w-[232px] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)] flex-col overflow-y-auto rounded-lg border border-newTableBorder bg-newBgColorInner p-1 text-sm text-textColor shadow-xl"
        style={{ left: actionPosition.x, top: actionPosition.y }}
        onClick={(event) => {
          event.stopPropagation();
          setActionPosition(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Tab') {
            setActionPosition(null);
            actionButton.current?.focus({ preventScroll: true });
            return;
          }
          const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
          if (!keys.includes(event.key)) return;
          event.preventDefault();
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              'button:not(:disabled)'
            )
          );
          const current = items.indexOf(
            document.activeElement as HTMLButtonElement
          );
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
              ? items.length - 1
              : (current +
                  (event.key === 'ArrowDown' ? 1 : -1) +
                  items.length) %
                items.length;
          items[next]?.focus({ preventScroll: true });
        }}
      >
        {renderActionItems()}
      </div>,
      document.body
    );
  const editable =
    canWrite &&
    !post.importedFromPlatform &&
    state !== 'PUBLISHED' &&
    !post.releaseId;
  const editOriginal =
    canWrite &&
    !editable &&
    !remoteDeleted &&
    (state === 'PUBLISHED' || post.importedFromPlatform || !!post.releaseId) &&
    /^https?:\/\//i.test(post.releaseURL || '');
  const activate = editable ? editPost : preview;
  const openReviewLinks = useCallback(() => {
    modals.openModal({
      id: `review-links-${post.id}`,
      title: t('client_review_links', 'Links de revisão do cliente'),
      size: 640,
      children: <ReviewLinksModal postId={post.id} />,
    });
  }, [post.id, modals, t]);
  const reviewStatus: 'APPROVAL' | 'CHANGE_REQUEST' | null =
    (post as any)?.comments?.[0]?.kind ?? null;
  const [{ opacity }, dragRef] = useDrag(
    () => ({
      type: 'post',
      canDrag: () => !post.importedFromPlatform,
      item: {
        id: post.id,
        interval: !!post.intervalInDays,
        date,
      },
      collect: (monitor) => ({
        opacity: monitor.isDragging() ? 0 : 1,
      }),
    }),
    [post.importedFromPlatform]
  );
  return (
    <div
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setActionPosition({
          x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)),
          y: Math.max(8, event.clientY),
        });
      }}
      // @ts-ignore
      ref={dragRef}
      data-calendar-card={display}
      className={clsx(
        'w-full min-w-0 flex h-full flex-1 flex-col group',
        display === 'month' && '!h-[36px] !flex-row items-center',
        'relative',
        (state === 'ERROR' || overdueDraft) &&
          'rounded-[10px] ring-2 ring-red-500',
        state === 'PUBLISHED' &&
          !remoteDeleted &&
          'rounded-[10px] ring-2 ring-green-500'
      )}
      style={{
        opacity,
      }}
    >
      {remoteDeleted && (
        <span className="absolute -top-3 start-1 z-20 rounded bg-newBgColorInner px-1 text-xs">
          {t('remote_deleted_label', 'Deleted from network')}
        </span>
      )}
      {overdueDraft && (
        <span
          role="img"
          aria-label={t('overdue_draft', 'Not published')}
          title={t(
            'overdue_draft_help',
            'This draft is past its date. Edit and reschedule it to publish.'
          )}
          className="absolute -top-[6px] -start-[6px] z-20 w-[20px] h-[20px] rounded-full bg-red-500 flex items-center justify-center text-white text-[14px] font-bold"
        >
          ×
        </span>
      )}
      {state === 'ERROR' && (
        <div
          className={clsx(
            'absolute -top-[6px] -start-[6px] z-20 w-[18px] h-[18px] rounded-full bg-red-500 flex items-center justify-center text-white text-[11px] font-bold cursor-pointer',
            display === 'month' && 'mobile:hidden'
          )}
          data-tooltip-id="tooltip"
          data-tooltip-class-name="!max-w-[400px] break-words"
          data-tooltip-content={
            post.error || 'An error occurred while publishing this post'
          }
        >
          !
        </div>
      )}
      {state === 'PUBLISHED' && !remoteDeleted && (
        <div
          role="img"
          aria-label={t('published', 'Published')}
          className={clsx(
            'absolute -top-[6px] -start-[6px] z-20 w-[18px] h-[18px] rounded-full bg-green-500 flex items-center justify-center text-white text-[11px] font-bold',
            display === 'month' && 'mobile:hidden'
          )}
        >
          ✓
        </div>
      )}
      {showCreationMethodBadge && display !== 'month' && (
        <div className="absolute -bottom-[4px] -right-[4px] z-10">
          <CreationMethodBadge
            creationMethod={post.creationMethod}
            ringColor="var(--new-bgColor)"
          />
        </div>
      )}
      <div
        className={clsx(
          'text-white text-[11px] max-h-[24px] h-[24px] min-h-[24px] w-full rounded-tr-[10px] rounded-tl-[10px] flex items-center justify-center gap-[6px] px-[5px] bg-btnPrimary',
          display === 'month' &&
            '!w-auto !h-full !min-h-0 order-2 !bg-transparent mobile:!flex'
        )}
        style={{
          backgroundColor: post?.tags?.[0]?.tag?.color,
        }}
      >
        <div
          className={clsx(
            post?.tags?.[0]?.tag?.color ? 'text-shadow-tags' : '',
            'group-hover:hidden cursor-pointer',
            display === 'month' && 'hidden'
          )}
        >
          {post.tags.map((p) => p.tag.name).join(', ')}
        </div>
        <button
          type="button"
          aria-label={t('post_actions', 'Post actions')}
          aria-haspopup="menu"
          aria-expanded={Boolean(actionPosition)}
          aria-controls={actionPosition ? `post-actions-${post.id}` : undefined}
          ref={actionButton}
          onClick={(event) => {
            event.stopPropagation();
            openActions();
          }}
          className="ms-auto shrink-0 rounded px-2 text-xl leading-6 focus-visible:ring-2 focus-visible:ring-white"
        >
          ⋯
        </button>
        {renderActions()}
      </div>
      {reviewStatus && (
        <div
          className="absolute -top-[6px] -right-[6px] z-20 w-[16px] h-[16px] rounded-full flex items-center justify-center text-white text-[10px] cursor-pointer"
          style={{
            backgroundColor:
              reviewStatus === 'APPROVAL' ? '#22c55e' : '#f59e0b',
          }}
          data-tooltip-id="tooltip"
          data-tooltip-content={
            reviewStatus === 'APPROVAL'
              ? t('review_approved', 'Aprovado')
              : t('review_changes_requested', 'Alterações solicitadas')
          }
          onClick={(e) => {
            e.stopPropagation();
            preview();
          }}
        >
          {reviewStatus === 'APPROVAL' ? '✓' : '!'}
        </div>
      )}
      <div
        role="button"
        tabIndex={0}
        aria-label={
          editable
            ? t('edit_post', 'Edit post')
            : t('preview_post', 'Preview post')
        }
        onClick={activate}
        onKeyDown={(event) => {
          if (
            event.key === 'ContextMenu' ||
            (event.shiftKey && event.key === 'F10')
          ) {
            event.preventDefault();
            openActions();
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate();
          }
        }}
        className={clsx(
          'gap-[5px] w-full flex h-full flex-1 rounded-br-[10px] rounded-bl-[10px] p-[8px] text-[14px] bg-newColColor',
          'relative',
          display === 'month' &&
            '!p-1 !rounded-[10px] !text-[11px] mobile:justify-center'
        )}
      >
        <div className={clsx('relative min-w-[20px]')}>
          <img
            className="w-[20px] h-[20px] rounded-[8px]"
            src={post.integration.picture! || '/no-picture.jpg'}
          />
          <img
            className="w-[12px] h-[12px] rounded-[8px] absolute z-10 top-[10px] end-0 border border-fifth"
            src={getPlatformIconPath(
              post.integration?.providerIdentifier || ''
            )}
          />
        </div>
        <CalendarMediaThumb
          media={post.mediaPreview || null}
          display={display}
        />
        {post.isTrialReel === true && (
          <span className="shrink-0 self-start rounded border border-current px-1 text-[10px] font-semibold leading-[16px] text-textColor">
            {t('trial_reel_badge', 'Trial Reel')}
          </span>
        )}
        <div
          className={clsx(
            'w-full min-w-0 flex-1 flex flex-col min-h-[40px]',
            display === 'month' && '!min-h-0 mobile:hidden'
          )}
        >
          <div className={clsx('text-start', display === 'month' && 'sr-only')}>
            {post.importedFromPlatform && (
              <span
                className="block truncate text-[10px] leading-[14px]"
                title={t(
                  'posts_sync_imported',
                  'Published on the social platform'
                )}
                aria-label={t(
                  'posts_sync_imported',
                  'Published on the social platform'
                )}
              >
                {t('posts_sync_imported_short', 'Imported')}
              </span>
            )}
            {state === 'DRAFT' && (
              <span
                className={clsx(
                  'block text-[11px] font-semibold',
                  overdueDraft ? 'text-red-500' : 'text-textItemBlur'
                )}
              >
                {overdueDraft
                  ? t('overdue_draft', 'Not published')
                  : t('draft', 'Draft')}
              </span>
            )}
          </div>
          <div className="w-full min-w-0">
            <div
              className={clsx(
                'truncate text-[10px] text-textItemBlur',
                display === 'month' && 'sr-only'
              )}
            >
              {formatLabel}
              {display === 'day' ? ` · ${post.integration.name}` : ''}
            </div>
            <div
              className={clsx(
                'text-start',
                display === 'day' ? 'line-clamp-3' : 'truncate'
              )}
            >
              {stripHtmlValidation('none', post.content, false, true, false) ||
                t('no_content', 'no content')}
            </div>
          </div>
        </div>
        {(showTime || display === 'month') && (
          <div className="text-textColor/50 text-[12px] whitespace-nowrap flex items-center">
            {fromUtc(post.publishDate).format(
              isUSCitizen() ? 'hh:mm A' : 'HH:mm'
            )}
          </div>
        )}
      </div>
    </div>
  );
});
const DebugJsonModal: FC<{ post: any }> = ({ post }) => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const { closeCurrent } = useModals();

  const copyPostId = useCallback(() => {
    copy(post.id);
    toaster.show(t('post_id_copied', 'Post ID copied to clipboard'), 'success');
    closeCurrent();
  }, [post, toaster, t, closeCurrent]);

  const copyJson = useCallback(async () => {
    try {
      const data = await (
        await fetch(`/posts/group/${post.group}/debug-export`)
      ).json();
      copy(JSON.stringify(data, null, 2));
      toaster.show(
        t('debug_json_copied', 'Debug JSON copied to clipboard'),
        'success'
      );
      closeCurrent();
    } catch {
      toaster.show(
        t('debug_json_copy_failed', 'Failed to copy debug data'),
        'warning'
      );
    }
  }, [fetch, post, toaster, t, closeCurrent]);

  return (
    <div className="flex flex-col gap-[16px] p-[16px]">
      <div className="text-textColor text-[14px]">
        {t('debug_choose_copy', 'Choose what you want to copy')}
      </div>
      <div className="flex gap-[10px]">
        <Button onClick={copyPostId}>
          {t('copy_post_id', 'Copy post id')}
        </Button>
        <Button secondary onClick={copyJson}>
          {t('copy_debug_json', 'Copy Debug JSON')}
        </Button>
      </div>
    </div>
  );
};
const CopyDebug = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('copy_debug_json', 'Copy Debug JSON')}
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
};
const Duplicate = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('duplicate_post', 'Duplicate Post')}
    >
      <path
        d="M27 5H9C8.46957 5 7.96086 5.21071 7.58579 5.58579C7.21071 5.96086 7 6.46957 7 7V9H5C4.46957 9 3.96086 9.21071 3.58579 9.58579C3.21071 9.96086 3 10.4696 3 11V25C3 25.5304 3.21071 26.0391 3.58579 26.4142C3.96086 26.7893 4.46957 27 5 27H23C23.5304 27 24.0391 26.7893 24.4142 26.4142C24.7893 26.0391 25 25.5304 25 25V23H27C27.5304 23 28.0391 22.7893 28.4142 22.4142C28.7893 22.0391 29 21.5304 29 21V7C29 6.46957 28.7893 5.96086 28.4142 5.58579C28.0391 5.21071 27.5304 5 27 5ZM23 11V13H5V11H23ZM23 25H5V15H23V25ZM27 21H25V11C25 10.4696 24.7893 9.96086 24.4142 9.58579C24.0391 9.21071 23.5304 9 23 9H9V7H27V21Z"
        fill="currentColor"
      />
    </svg>
  );
};
const ReviewShare = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('share_for_review', 'Share for review')}
    >
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  );
};
const Preview = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('preview_post', 'Preview Post')}
    >
      <path
        d="M30.9137 15.595C30.87 15.4963 29.8112 13.1475 27.4575 10.7937C24.3212 7.6575 20.36 6 16 6C11.64 6 7.67874 7.6575 4.54249 10.7937C2.18874 13.1475 1.12499 15.5 1.08624 15.595C1.02938 15.7229 1 15.8613 1 16.0012C1 16.1412 1.02938 16.2796 1.08624 16.4075C1.12999 16.5062 2.18874 18.8538 4.54249 21.2075C7.67874 24.3425 11.64 26 16 26C20.36 26 24.3212 24.3425 27.4575 21.2075C29.8112 18.8538 30.87 16.5062 30.9137 16.4075C30.9706 16.2796 31 16.1412 31 16.0012C31 15.8613 30.9706 15.7229 30.9137 15.595ZM16 24C12.1525 24 8.79124 22.6012 6.00874 19.8438C4.86704 18.7084 3.89572 17.4137 3.12499 16C3.89551 14.5862 4.86686 13.2915 6.00874 12.1562C8.79124 9.39875 12.1525 8 16 8C19.8475 8 23.2087 9.39875 25.9912 12.1562C27.1352 13.2912 28.1086 14.5859 28.8812 16C27.98 17.6825 24.0537 24 16 24ZM16 10C14.8133 10 13.6533 10.3519 12.6666 11.0112C11.6799 11.6705 10.9108 12.6075 10.4567 13.7039C10.0026 14.8003 9.88377 16.0067 10.1153 17.1705C10.3468 18.3344 10.9182 19.4035 11.7573 20.2426C12.5965 21.0818 13.6656 21.6532 14.8294 21.8847C15.9933 22.1162 17.1997 21.9974 18.2961 21.5433C19.3924 21.0892 20.3295 20.3201 20.9888 19.3334C21.6481 18.3467 22 17.1867 22 16C21.9983 14.4092 21.3657 12.884 20.2408 11.7592C19.1159 10.6343 17.5908 10.0017 16 10ZM16 20C15.2089 20 14.4355 19.7654 13.7777 19.3259C13.1199 18.8864 12.6072 18.2616 12.3045 17.5307C12.0017 16.7998 11.9225 15.9956 12.0768 15.2196C12.2312 14.4437 12.6122 13.731 13.1716 13.1716C13.731 12.6122 14.4437 12.2312 15.2196 12.0769C15.9956 11.9225 16.7998 12.0017 17.5307 12.3045C18.2616 12.6072 18.8863 13.1199 19.3259 13.7777C19.7654 14.4355 20 15.2089 20 16C20 17.0609 19.5786 18.0783 18.8284 18.8284C18.0783 19.5786 17.0609 20 16 20Z"
        fill="currentColor"
      />
    </svg>
  );
};
const OpenPost = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('open_post', 'Open Post')}
    >
      <path
        d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26Zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.08 16Zm2.95-8H5.08a7.99 7.99 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8ZM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96ZM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2Zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56ZM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38Z"
        fill="currentColor"
      />
    </svg>
  );
};
export const Statistics = () => {
  const t = useT();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="15"
      height="15"
      viewBox="0 0 32 32"
      fill="none"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('post_statistics', 'Post Statistics')}
    >
      <path
        d="M28 25H27V5C27 4.73478 26.8946 4.48043 26.7071 4.29289C26.5196 4.10536 26.2652 4 26 4H19C18.7348 4 18.4804 4.10536 18.2929 4.29289C18.1054 4.48043 18 4.73478 18 5V10H12C11.7348 10 11.4804 10.1054 11.2929 10.2929C11.1054 10.4804 11 10.7348 11 11V16H6C5.73478 16 5.48043 16.1054 5.29289 16.2929C5.10536 16.4804 5 16.7348 5 17V25H4C3.73478 25 3.48043 25.1054 3.29289 25.2929C3.10536 25.4804 3 25.7348 3 26C3 26.2652 3.10536 26.5196 3.29289 26.7071C3.48043 26.8946 3.73478 27 4 27H28C28.2652 27 28.5196 26.8946 28.7071 26.7071C28.8946 26.5196 29 26.2652 29 26C29 25.7348 28.8946 25.4804 28.7071 25.2929C28.5196 25.1054 28.2652 25 28 25ZM20 6H25V25H20V6ZM13 12H18V25H13V12ZM7 18H11V25H7V18Z"
        fill="currentColor"
      />
    </svg>
  );
};

export const DeletePost = () => {
  const t = useT();
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      data-tooltip-id="tooltip"
      data-tooltip-content={t('delete_post', 'Delete Post')}
    >
      <path
        d="M15 10V18H9V10H15ZM14 4H9.9L8.9 5H6V7H18V5H15L14 4ZM17 8H7V18C7 19.1 7.9 20 9 20H15C16.1 20 17 19.1 17 18V8Z"
        fill="currentColor"
      />
    </svg>
  );
};

export const SetSelectionModal: FC<{
  sets: any[];
  onSelect: (set: any) => void;
  onContinueWithoutSet: () => void;
}> = ({ sets, onSelect, onContinueWithoutSet }) => {
  const t = useT();

  return (
    <div className="flex flex-col gap-4">
      <div className="text-lg font-medium">
        {t('choose_set_or_continue', 'Choose a set or continue without one')}
      </div>

      <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
        {sets.map((set) => (
          <div
            key={set.id}
            onClick={() => onSelect(set)}
            className="p-3 border border-tableBorder rounded-lg cursor-pointer hover:transition-colors"
          >
            <div className="font-medium">{set.name}</div>
            {set.description && (
              <div className="text-sm text-gray-400 mt-1">
                {set.description}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="flex gap-2 pt-2 border-t border-tableBorder">
        <button
          onClick={onContinueWithoutSet}
          className="flex-1 px-4 py-2 text-textColor rounded-lg hover:transition-colors"
        >
          {t('continue_without_set', 'Continue without set')}
        </button>
      </div>
    </div>
  );
};
