import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PilotReviewDto } from '../../../dtos/comments/pilot-review.dto';
import { PilotReviewsService } from './pilot-reviews.service';
import { PilotReviewsRepository } from './pilot-reviews.repository';
import type { PilotDraft } from './pilot-reviews.repository';

function sandbox(reel = false) {
  process.env.MALI_PILOT_BATCH = 'hml-fixture';
  const post: PilotDraft = {
    id: 'draft',
    group: 'group',
    title: 'Teste',
    content: 'Legenda original',
    settings: '{}',
    integrationId: 'channel',
    publishDate: new Date(Date.now() + 86400000),
    updatedAt: new Date(),
    image: JSON.stringify(
      reel
        ? [{ path: '/uploads/pilot/reel.mp4', durationSeconds: 37 }]
        : [
            { path: '/uploads/pilot/01.jpg' },
            { path: '/uploads/pilot/02.jpg' },
          ],
    ),
    integration: { profile: 'fixture', name: 'Canal de teste' },
    comments: [],
  };
  const writes: Record<string, unknown>[] = [];
  let conflict = false;
  const validate = (query: any) => {
    assert.equal(query.where.organizationId, 'org');
    assert.equal(query.where.profileId, 'profile');
    assert.equal(query.where.batchId, 'hml-fixture');
    assert.equal(query.where.integration.internalId, 'hml-fixture');
    assert.equal(query.where.state, 'DRAFT');
    assert.equal(query.where.releaseURL, null);
    assert.equal(query.where.releaseId, null);
    assert.equal(query.where.publishedAt, null);
    assert.equal(query.where.deletedAt, null);
    assert.equal(query.where.parentPostId, null);
    assert.equal(query.select.comments.where.organizationId, 'org');
    assert.equal(query.select.comments.take, undefined);
  };
  const tx = {
    post: {
      findMany(query: any) {
        validate(query);
        return [post];
      },
      findFirst(query: any) {
        validate(query);
        return query.where.id === post.id ? post : null;
      },
      update({ data, where }: any) {
        assert.deepEqual(Object.keys(data), ['content']);
        assert.equal(where.updatedAt, post.updatedAt);
        writes.push(data);
        post.content = data.content;
      },
    },
    comments: {
      create({ data }: any) {
        if (conflict)
          throw Object.assign(new Error('serializable retry'), {
            code: 'P2034',
          });
        post.comments.unshift({
          ...data,
          user: { name: 'Revisora' },
          createdAt: new Date(),
        });
      },
    },
  };
  const prisma = {
    model: {
      ...tx,
      $transaction: async (run: any, config: any) => {
        assert.equal(config.isolationLevel, 'Serializable');
        return run(tx);
      },
    },
  };
  const service = new PilotReviewsService(
    new PilotReviewsRepository(prisma as never, prisma as never),
  );
  const get = async () =>
    (await service.list('org', 'profile', 'Revisora', 'MANAGER')).posts[0];
  const act = async (
    kind: PilotReviewDto['kind'],
    opts: Partial<PilotReviewDto> = {},
    role: 'EDITOR' | 'VIEWER' | 'MANAGER' | 'OWNER' = 'MANAGER',
    id = 'draft',
  ) => {
    const { version, sequence } = await get();
    return service.decide('org', 'profile', 'user', role, id, {
      kind,
      version,
      sequence,
      ...opts,
    });
  };
  return {
    post,
    act,
    get,
    writes,
    fail: () => {
      conflict = true;
    },
  };
}

describe('PostQueen pilot review', () => {
  it('accepts a native upload URL only on this pilot and returns its local path', async () => {
    const previous = process.env.FRONTEND_URL;
    try {
      process.env.FRONTEND_URL = 'https://hml.test';
      const { get, post } = sandbox();
      const files = JSON.parse(post.image);
      files[0].path = 'https://hml.test/uploads/pilot/01.jpg';
      post.image = JSON.stringify(files);
      assert.deepEqual(
        (await get()).media.map((m) => m.path),
        ['/uploads/pilot/01.jpg', '/uploads/pilot/02.jpg'],
      );
      for (const invalid of [
        'https://another.test/uploads/pilot/01.jpg',
        'https://hml.test.example/uploads/pilot/01.jpg',
        'https://hml.test/uploads/uploads/pilot/01.jpg',
        '/uploads/pilot/other/01.jpg',
      ]) {
        files[0].path = invalid;
        post.image = JSON.stringify(files);
        await assert.rejects(get(), BadRequestException);
      }
    } finally {
      if (previous === undefined) delete process.env.FRONTEND_URL;
      else process.env.FRONTEND_URL = previous;
    }
  });

  it('records a simulation once and never changes publishing fields', async () => {
    const { get, act, post, writes } = sandbox();
    await act('APPROVAL', { simulate: true });
    assert.equal((await get()).simulatedFor, post.publishDate);
    const duplicate = await act('APPROVAL', { simulate: true, sequence: 0 });
    assert.equal(duplicate.alreadyRecorded, true);
    assert.equal((await get()).sequence, 1);
    assert.equal(writes.length, 0);
    await act('CHANGE_REQUEST', {
      comment: 'Revise a segunda imagem.',
      position: 1,
    });
    const current = await get();
    assert.equal(current.simulatedFor, null);
    assert.equal(current.history[0].position, 'Lâmina 2');
    assert.equal(current.decision, 'CHANGE_REQUEST');
  });
  it('does not lose an approval after 100 comments', async () => {
    const { get, act } = sandbox();
    await act('APPROVAL', { simulate: true });
    for (let i = 0; i < 101; i++)
      await act('COMMENT', { comment: 'Mensagem ' + i, position: 0 });
    assert.equal((await get()).decision, 'APPROVAL');
    assert.equal((await get()).sequence, 102);
  });
  it('rejects an outdated review and invalidates approvals after changing and restoring a caption', async () => {
    const { act, get, writes } = sandbox();
    const initial = await get();
    await act('APPROVAL', { simulate: true });
    await assert.rejects(
      act('REVISE', { comment: 'Legenda nova', sequence: 0 }),
      ConflictException,
    );
    await act('REVISE', { comment: 'Legenda nova' });
    assert.equal((await get()).decision, 'PENDING');
    await act('REVISE', { comment: initial.caption });
    const current = await get();
    assert.equal(current.edition, 3);
    assert.notEqual(current.version, initial.version);
    assert.equal(current.decision, 'PENDING');
    assert.equal(writes.length, 2);
    await assert.rejects(
      act('APPROVAL', { version: initial.version }),
      ConflictException,
    );
  });
  it('respects profile roles and missing drafts', async () => {
    const { act } = sandbox();
    await assert.rejects(
      act('COMMENT', { comment: 'x' }, 'VIEWER'),
      ForbiddenException,
    );
    await assert.rejects(
      act('APPROVAL', { simulate: true }, 'EDITOR'),
      ForbiddenException,
    );
    await assert.rejects(
      act('REVISE', { comment: 'novo' }, 'EDITOR'),
      ForbiddenException,
    );
    await assert.rejects(
      act('APPROVAL', {}, 'MANAGER', 'missing'),
      NotFoundException,
    );
    await act('APPROVAL', {}, 'EDITOR');
  });
  it('rejects blank requests, invalid media positions and simulations in the past', async () => {
    const { act, get, post } = sandbox();
    await assert.rejects(
      act('CHANGE_REQUEST', { comment: '   ' }),
      BadRequestException,
    );
    await assert.rejects(
      act('COMMENT', { comment: 'x', position: 2 }),
      BadRequestException,
    );
    await assert.rejects(
      act('COMMENT', { comment: 'x', simulate: true }),
      BadRequestException,
    );
    post.publishDate = new Date(0);
    assert.equal((await get()).canSimulate, false);
    await assert.rejects(
      act('APPROVAL', { simulate: true }),
      BadRequestException,
    );
    await act('APPROVAL');
    const movie = sandbox(true);
    await movie.act('COMMENT', { comment: 'Ajustar', position: 13 });
    assert.equal((await movie.get()).history[0].position, '0:13');
    await assert.rejects(
      movie.act('COMMENT', { comment: 'x', position: 70 }),
      BadRequestException,
    );
  });
  it('returns a conflict when two reviewers save the same sequence', async () => {
    const { act, fail } = sandbox();
    fail();
    await assert.rejects(
      act('APPROVAL', { simulate: true }),
      ConflictException,
    );
  });
});
