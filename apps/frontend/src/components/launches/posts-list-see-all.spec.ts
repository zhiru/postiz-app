import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import dayjs from 'dayjs';
import { listStateForSeeAll } from './posts-window.ts';

const context = readFileSync(
  fileURLToPath(new URL('./calendar.context.tsx', import.meta.url)),
  'utf8',
);
const calendar = readFileSync(
  fileURLToPath(new URL('./calendar.tsx', import.meta.url)),
  'utf8',
);
const filters = readFileSync(
  fileURLToPath(new URL('./filters.tsx', import.meta.url)),
  'utf8',
);
const launches = readFileSync(
  fileURLToPath(new URL('./launches.component.tsx', import.meta.url)),
  'utf8',
);
const repo = readFileSync(
  fileURLToPath(
    new URL(
      '../../../../../libraries/nestjs-libraries/src/database/prisma/posts/posts.repository.ts',
      import.meta.url,
    ),
  ),
  'utf8',
);

describe('See all opens the matching Posts tab', () => {
  const now = dayjs('2026-09-16T12:00:00');

  it('sends a past published cell to Posted, not All/Scheduled', () => {
    assert.equal(
      listStateForSeeAll(dayjs('2026-09-14'), ['PUBLISHED', 'PUBLISHED'], now),
      'published',
    );
    assert.equal(listStateForSeeAll(dayjs('2026-09-14'), [], now), 'published');
  });

  it('keeps a future queue cell on Scheduled and mixed future on All', () => {
    assert.equal(
      listStateForSeeAll(dayjs('2026-09-20'), ['QUEUE', 'QUEUE'], now),
      'scheduled',
    );
    assert.equal(
      listStateForSeeAll(dayjs('2026-09-20'), ['QUEUE', 'DRAFT'], now),
      'all',
    );
  });

  it('includes in-flight, overdue and failed pieces when opening a day', () => {
    for (const day of ['2026-09-15', '2026-09-16']) {
      assert.equal(listStateForSeeAll(dayjs(day), ['QUEUE'], now), 'all');
      assert.equal(listStateForSeeAll(dayjs(day), ['PUBLISHED', 'QUEUE'], now), 'all');
      assert.equal(listStateForSeeAll(dayjs(day), ['ERROR'], now), 'all');
    }
    assert.equal(listStateForSeeAll(dayjs('2026-09-15'), ['DRAFT'], now), 'draft');
  });

  it('refreshes a saved page without replacing it with a false empty result', () => {
    assert.match(context, /globalMutate\(isPostsSwrKey\);/);
    assert.match(context, /settledKey !== listKey \|\| overrun/);
    assert.match(context, /useEffect\(\(\) => setListPage\(0\), \[display\]\)/);
  });

  it('wires See all and day headers through listStateForSeeAll', () => {
    assert.match(context, /import \{ .*listStateForSeeAll.* \} from '\.\/posts-window'/);
    assert.match(context, /listStateForSeeAll\(date, states\)/);
    assert.match(context, /setListStateRaw\(nextState\)/);
    assert.match(
      calendar,
      /openPostsForDay\(\s*getDate\.startOf\('day'\),\s*postList\.map\(\(p\) => p\.state\)/,
    );
    assert.match(calendar, /postStatesOnDay\(posts, day\.date\)/);
  });

  it('paints dated drafts on the calendar grid with a Draft label', () => {
    const getPosts = repo.slice(repo.indexOf('async getPosts('));
    const getPostsWhere = getPosts.slice(
      getPosts.indexOf('where: {'),
      getPosts.indexOf('select: {'),
    );
    assert.doesNotMatch(getPostsWhere, /state: \{ not: State\.DRAFT \}/);
    assert.doesNotMatch(getPostsWhere, /never paint drafts/);
    assert.doesNotMatch(context, /p.state !== 'DRAFT' && matchChannel/);
    assert.match(context, /return base.filter\(\(p\) => matchChannel\(p\)\)/);
    assert.match(calendar, /state === 'DRAFT' && \(/);
    assert.match(calendar, /t\('draft', 'Draft'\)/);
  });

  it('sends the chosen day to the server without resurrecting cached calendar rows', () => {
    assert.match(context, /listBounds\(filters\.display === 'list' \? listRange : 'all', currentHour\)/);
    assert.match(context, /order: listSort,[\s\S]*?\.\.\.bounds,/);
    assert.match(context, /keepPreviousData: false/);
    assert.doesNotMatch(context, /postInListRange|const dayRows/);
  });
});

describe('Posts list toolbar stays on screen', () => {
  it('keeps date + status + sort in a named toolbar', () => {
    assert.match(filters, /data-pq="posts-list-toolbar"/);
    assert.match(filters, /\['all', t\('all', 'All'\)\]/);
    assert.match(filters, /\['published', t\('posted', 'Posted'\)\]/);
  });

  it('does not let overflow-y-auto collapse the filters flex item', () => {
    assert.match(filters, /flex w-full shrink-0 select-none/);
    assert.doesNotMatch(
      filters,
      /containedColumn &&\s*'mx-auto max-w-\[860px\] overflow-y-auto/,
    );
  });

  it('scrolls the posts column under a shrink-0 Filters row', () => {
    assert.match(launches, /<div className="shrink-0">\s*<Filters \/>/);
    assert.match(
      launches,
      /isList\s*\?\s*'min-h-0 flex-1 flex-col overflow-y-auto/,
    );
    assert.doesNotMatch(
      launches,
      /isList &&\s*'overflow-y-auto scrollbar scrollbar-thumb-pqBorder scrollbar-track-pqInner'/,
    );
  });
});

describe('Posts All is mixed history, newest first', () => {
  it('does not hide past rows on All, only on Scheduled', () => {
    const list = repo.slice(repo.indexOf('async getPostsList('));
    assert.match(
      list,
      /stateFilter === 'scheduled'\s*\? \{ publishDate: \{ gte: dayjs\.utc\(\)\.toDate\(\) \} \}/,
    );
    assert.doesNotMatch(
      list,
      /stateFilter === 'published' \|\| stateFilter === 'draft'/,
    );
  });

  it('defaults the list to newest-first and sends order to the API', () => {
    assert.match(context, /useState<ListSortOrder>\('desc'\)/);
    assert.match(context, /order: listSort/);
    assert.match(context, /listSort: 'desc'/);
  });
});
