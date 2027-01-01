import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { inBrand } from '../profiles/active-brand.ts';
import { PostsRepository } from './posts.repository.ts';

const from = '2027-01-01T03:00:00.000Z';
const until = '2027-01-02T03:00:00.000Z';

function spy() {
  let find: any;
  let count: any;
  const repository: PostsRepository = Object.assign(Object.create(PostsRepository.prototype), {
    _post: { model: { post: {
      findMany: async (q: any) => { find = q; return []; },
      count: async (q: any) => { count = q; return 27; },
    } } },
  });
  return { repository, queries: () => ({ find, count }) };
}

describe('Publications result window', () => {
  it('filters before counting and paging, with a stable tie break in both orders', async () => {
    for (const order of ['asc', 'desc'] as const) {
      const { repository, queries } = spy();
      const res = await inBrand('alpha', () => repository.getPostsList('org', {
        from, until, integrations: ['ch'], state: 'draft', order, page: 2, limit: 12,
      }));
      const { find, count } = queries();
      assert.equal(res.total, 27);
      assert.equal(find.skip, 24);
      assert.equal(find.take, 12);
      assert.deepEqual(find.orderBy, [{ publishDate: order }, { id: order }]);
      assert.deepEqual(find.where, count.where);
      assert.equal(find.where.profileId, 'alpha');
      assert.equal(find.where.integration.profileId, 'alpha');
      assert.equal(find.where.integration.organizationId, 'org');
      assert.deepEqual(find.where.integration.id, { in: ['ch'] });
      assert.equal(find.where.state, 'DRAFT');
      assert.ok(find.where.AND.some((c: any) => c.OR?.[0].organizationId === 'org'));
      const date = find.where.AND.find((c: any) => c.publishDate).publishDate;
      assert.deepEqual(date, { gte: new Date(from), lt: new Date(until) });
    }
  });

  it('keeps the upcoming cutoff, handles a single bound and rejects reversed intervals', async () => {
    const { repository, queries } = spy();
    for (const args of [{ from: until, until: from }, { from, until: from }])
      await assert.rejects(repository.getPostsList('org', args), BadRequestException);
    assert.equal(queries().find, undefined);
    await repository.getPostsList('org', { until, state: 'scheduled' });
    const { find } = queries();
    assert.equal(find.where.state, 'QUEUE');
    assert.ok(find.where.publishDate.gte instanceof Date);
    assert.deepEqual(find.where.AND.find((c: any) => c.publishDate).publishDate, { lt: new Date(until) });
    await repository.getPostsList('org', { state: 'all' });
    assert.equal(queries().find.where.publishDate, undefined);
    assert.equal(queries().find.where.AND.length, 1);
  });
});
