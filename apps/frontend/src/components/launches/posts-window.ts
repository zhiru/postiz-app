import type { Dayjs } from 'dayjs';
import { newDayjs } from '../layout/set.timezone';
import type { ListRangeFilter, ListStateFilter } from './calendar.context';

/** Calendar cell → Posts tab. Scheduled is still upcoming-only (API gte now). */
export function listStateForSeeAll(
  date: Dayjs,
  states: Array<string | undefined> = [],
  now: Dayjs = newDayjs()
): ListStateFilter {
  const unique = new Set(states.map((s) => s?.toUpperCase()).filter(Boolean));
  if (unique.size === 0 && date.endOf('day').isBefore(now)) return 'published';
  if (unique.size !== 1) return 'all';
  if (unique.has('PUBLISHED')) return 'published';
  if (unique.has('DRAFT')) return 'draft';
  // Today's queue can include a delivery already in progress. The Scheduled
  // query only contains future times, so it cannot represent that whole day.
  if (unique.has('QUEUE') && date.startOf('day').isAfter(now)) return 'scheduled';
  return 'all';
}

export const pageSizes = [6, 12, 24, 48];
export const listSize = (size: number) => pageSizes.includes(size) ? size : 12;

export function validListDay(day: string | null) {
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    newDayjs(day).format('YYYY-MM-DD') === day ? day : null;
}

// Use local calendar days, then convert both bounds to UTC. Adding a fixed
// number of milliseconds at a DST boundary would skip or duplicate an hour.
export function listBounds(
  range: ListRangeFilter,
  now: Dayjs
): { from?: string; until?: string } {
  const span = (start: Dayjs, days = 1) => ({
    // Midnight itself can be skipped, so normalize both bounds independently.
    from: start.startOf('day').utc().toISOString(),
    until: start.add(days, 'day').startOf('day').utc().toISOString(),
  });
  const today = now.startOf('day');
  switch (range) {
    case 'all': return {};
    case 'today': return span(today);
    case 'yesterday': return span(today.subtract(1, 'day'));
    case 'tomorrow': return span(today.add(1, 'day'));
    case 'next3': return span(today, 3);
    case 'next7': return span(today, 7);
    case 'past': return { until: today.utc().toISOString() };
    case 'week':
    case 'pastWeek': {
      const monday = today.subtract((today.day() + 6) % 7, 'day');
      return span(range === 'week' ? monday : monday.subtract(7, 'day'), 7);
    }
    case 'month':
    case 'nextMonth': {
      const month = today.startOf('month').add(range === 'nextMonth' ? 1 : 0, 'month');
      return span(month, month.daysInMonth());
    }
    default: {
      const day = validListDay(range.slice(4));
      return day ? span(newDayjs(day).startOf('day')) : {};
    }
  }
}
