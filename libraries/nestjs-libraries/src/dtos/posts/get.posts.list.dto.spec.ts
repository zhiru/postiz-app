import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { GetPostsListDto } from './get.posts.list.dto.ts';

// What GET /posts/list accepts, read the way the global ValidationPipe
// (transform: true) reads a query string.
const read = (query: Record<string, unknown>) => {
  const dto = plainToInstance(GetPostsListDto, query);
  const failed = validateSync(dto).map((error) => error.property);
  return { dto, failed };
};

describe('GetPostsListDto channel filter', () => {
  it('reads comma-separated channel ids', () => {
    const { dto, failed } = read({ integrations: 'ch-1,ch-2' });
    assert.deepEqual(failed, []);
    assert.deepEqual(dto.integrations, ['ch-1', 'ch-2']);
  });

  // A repeated `integrations=` arrives as an array. String() joins it with
  // commas before the split, so it reads like the comma form (no 500).
  it('reads a repeated parameter, each entry split on commas', () => {
    const { dto, failed } = read({ integrations: ['ch-1', 'ch-2,ch-3', ''] });
    assert.deepEqual(failed, []);
    assert.deepEqual(dto.integrations, ['ch-1', 'ch-2', 'ch-3']);
  });

  it('filters on nothing when the parameter is empty or missing', () => {
    assert.deepEqual(read({ integrations: '' }).dto.integrations, []);
    assert.deepEqual(read({ integrations: ',,' }).dto.integrations, []);
    const { dto, failed } = read({});
    assert.deepEqual(failed, []);
    assert.equal(dto.integrations, undefined);
  });
});

describe('GET /posts/list boundaries', () => {
  it('keeps the panel probe and accepts a UTC window and a page', () => {
    assert.deepEqual(read({ limit: '1' }).failed, []);
    const { dto, failed } = read({
      from: '2027-01-01T03:00:00.000Z',
      until: '2027-01-02T03:00:00.000Z',
      page: '2', limit: '12',
    });
    assert.deepEqual(failed, []);
    assert.equal(dto.page, 2);
    assert.equal(dto.limit, 12);
  });

  it('rejects partial integers, unbounded pages and ambiguous or invalid dates', () => {
    for (const page of ['-1', '5x', '0.5', '2e3', '999999999999', ['0','1']])
      assert.deepEqual(read({ page }).failed, ['page']);
    for (const limit of ['0', '48posts', '101', '-3', '2.5'])
      assert.deepEqual(read({ limit }).failed, ['limit']);
    for (const from of ['tomorrow', '2027-03-01T00:00:00', '2027-02-29T00:00:00Z', '2027-01-01'])
      assert.deepEqual(read({ from, until: from }).failed.sort(), ['from','until']);
  });
});
