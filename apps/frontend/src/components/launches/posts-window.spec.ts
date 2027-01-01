import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { newDayjs, setUserTimezone } from '../layout/set.timezone.tsx';
import { listBounds, listSize, validListDay } from './posts-window.ts';

describe('Publication windows', () => {
  afterEach(() => setUserTimezone(null));

  it('uses the local midnight and an exclusive end even across years', () => {
    setUserTimezone('America/Sao_Paulo');
    const now = newDayjs('2027-01-01T02:15:00Z');
    const bounds = (r: Parameters<typeof listBounds>[0]) => listBounds(r, now);
    assert.deepEqual(bounds('all'), {});
    assert.deepEqual(bounds('past'), { until: '2026-12-31T03:00:00.000Z' });
    assert.deepEqual(bounds('tomorrow'), {
      from: '2027-01-01T03:00:00.000Z',
      until: '2027-01-02T03:00:00.000Z',
    });
    assert.deepEqual(bounds('day:2027-01-01'), bounds('tomorrow'));
    assert.equal(bounds('yesterday').until, bounds('today').from);
    assert.equal(bounds('week').from, '2026-12-28T03:00:00.000Z');
    assert.equal(bounds('pastWeek').until, bounds('week').from);
    assert.equal(bounds('next3').until, '2027-01-03T03:00:00.000Z');
    assert.equal(bounds('next7').until, '2027-01-07T03:00:00.000Z');
    assert.equal(bounds('month').until, bounds('nextMonth').from);
    assert.equal(bounds('nextMonth').until, '2027-02-01T03:00:00.000Z');
  });

  it('spans both a 23 and a 25 hour day in the selected time zone', () => {
    setUserTimezone('America/New_York');
    for (const [day, hours] of [['2026-03-08', 23], ['2026-11-01', 25]] as const) {
      const { from, until } = listBounds('today', newDayjs(day));
      assert.equal(Date.parse(until!) - Date.parse(from!), hours * 3600_000);
    }
  });

  it('recomputes local midnight when daylight savings skips the previous one', () => {
    setUserTimezone('America/Sao_Paulo');
    const now = newDayjs('2018-11-04T17:00:00Z');
    assert.deepEqual(listBounds('day:2018-11-04', now), {
      from: '2018-11-04T03:00:00.000Z',
      until: '2018-11-05T02:00:00.000Z',
    });
    assert.equal(listBounds('tomorrow', now).from, '2018-11-05T02:00:00.000Z');
    assert.equal(listBounds('yesterday', now).from, '2018-11-03T03:00:00.000Z');
    assert.equal(listBounds('week', now).from, '2018-10-29T03:00:00.000Z');
  });

  it('validates deep links and bounds stored page sizes', () => {
    assert.equal(validListDay('2028-02-29'), '2028-02-29');
    for (const invalid of ['2027-02-29', '2027-06-31', 'today', '', null])
      assert.equal(validListDay(invalid), null);
    for (const n of [0, NaN, 100, -1, 9999]) assert.equal(listSize(n), 12);
    for (const n of [6, 12, 24, 48]) assert.equal(listSize(n), n);
  });
});
