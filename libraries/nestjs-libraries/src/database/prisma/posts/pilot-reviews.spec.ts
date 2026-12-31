import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { PilotReviewDto } from '../../../dtos/comments/pilot-review.dto';
import { binding, PilotReviewsService } from './pilot-reviews.service';
import { pilotAsset, pilotBatch, PilotReviewsRepository } from './pilot-reviews.repository';
import type { PilotDraft } from './pilot-reviews.repository';

function sandbox(reel = false, catalog?: Map<string, string | null>) {
  process.env.MALI_PILOT_BATCH = 'hml-fixture';
  process.env.MALI_PILOT_PROFILE = 'profile';
  const post: PilotDraft & { reviewLinks: { id: string }[] } = {
    reviewLinks: [],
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
    brandReviewPlan: null,
    integration: { profile: 'fixture', name: 'Canal de teste', providerIdentifier: 'instagram', clientProfile: null },
    comments: [],
  };
  const writes: Record<string, unknown>[] = [];
  let conflict = false;
  const validate = (query: any) => {
    assert.equal(query.where.organizationId, 'org');
    assert.equal(query.where.profileId, 'profile');
    assert.equal(query.where.integration.organizationId, 'org');
    assert.equal(query.where.integration.profileId, 'profile');
    assert.equal(query.where.integration.deletedAt, null);
    if (catalog) {
      assert.ok(!('batchId' in query.where));
      assert.equal(query.where.remoteDeletedAt, null);
      assert.equal(query.where.publishClaim, null);
      assert.deepEqual(query.where.integration.NOT, {
        internalId: { startsWith: 'hml-' },
      });
      assert.deepEqual(query.where.integration.token, { not: 'pilot-offline' });
    } else {
      assert.equal(query.where.batchId, 'hml-fixture');
      assert.equal(query.where.integration.internalId, 'hml-fixture');
      assert.equal(query.where.integration.token, 'pilot-offline');
    }
    assert.equal(query.where.integration.disabled, false);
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
    media: {
      findMany({ where }: any) {
        assert.ok(catalog);
        assert.equal(where.organizationId, 'org');
        assert.deepEqual(where.OR, [{ profileId: 'profile' }]);
        assert.equal(where.status, 'ready');
        assert.equal(where.deletedAt, null);
        return [...catalog]
          .filter(([path]) => where.path.in.includes(path))
          .map(([path, thumbnail]) => ({ path, thumbnail }));
      },
    },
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
    service,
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
  it('reviews migrated and native drafts only while their brand owns all files', async (t) => {
    const env = {
      MALI_PRODUCTION: 'true',
      MALI_PILOT: 'false',
      FRONTEND_URL: 'https://review.example',
    };
    for (const [key, value] of Object.entries(env)) {
      const previous = process.env[key];
      t.after(() => {
        if (previous === undefined) delete process.env[key];
        else process.env[key] = previous;
      });
      process.env[key] = value;
    }
    const video = '/uploads/pilot/reel.mp4';
    const cover = '/uploads/pilot/capa.jpg';
    const photo = '/uploads/2026/01/05/slide.jpg';
    const catalog = new Map<string, string | null>([
      [video, env.FRONTEND_URL + cover],
      [photo.slice('/uploads/'.length), null],
    ]);
    const foreign = '/uploads/2026/01/05/other.jpg';
    const files = new Set([video, cover, photo, foreign]);
    t.mock.method(fs, 'lstat', async (path: string) => ({
      size: 1,
      isFile: () => files.has(path),
    }));
    t.mock.method(fs, 'realpath', async (path: string) => path);

    const { service, post, get, act, writes } = sandbox(true, catalog);
    assert.equal((await get()).media[0].thumbnail, cover);
    post.image = JSON.stringify([{ path: video, thumbnail: photo }]);
    assert.equal((await get()).media[0].thumbnail, undefined);
    // Matching strings on a video do not prove ownership of another upload.
    catalog.set(video, foreign);
    post.image = JSON.stringify([{ path: video, thumbnail: foreign }]);
    assert.equal((await get()).media[0].thumbnail, undefined);
    catalog.set(video, photo);
    post.image = JSON.stringify([{ path: video, thumbnail: photo }]);
    assert.equal((await get()).media[0].thumbnail, photo);
    post.image = JSON.stringify([{ path: env.FRONTEND_URL + photo }]);
    post.title = null;
    const native = await get();
    assert.equal(native.title, post.content);
    assert.equal(native.media[0].path, photo);
    assert.equal(native.canSimulate, false);
    await assert.rejects(
      act('APPROVAL', { simulate: true }),
      ForbiddenException,
    );
    await act('APPROVAL');
    assert.equal((await get()).decision, 'APPROVAL');
    assert.deepEqual(writes, []);

    post.reviewLinks.push({ id: 'invite' });
    assert.equal((await get()).decision, 'PENDING');
    await assert.rejects(act('APPROVAL'), ConflictException);
    const guest = post.comments[0];
    guest.reviewLinkId = 'invite';
    guest.reviewLink = { studioVersion: binding(post) };
    guest.userId = null;
    assert.equal((await get()).decision, 'APPROVAL');
    await assert.rejects(act('APPROVAL'), ConflictException);
    assert.equal(post.comments.length, 1);

    const replay = () =>
      service.decide('org', 'profile', 'user', 'MANAGER', post.id, {
        kind: 'APPROVAL',
        version: native.version,
        sequence: native.sequence,
      });
    files.delete(photo);
    await assert.rejects(get(), BadRequestException);
    await assert.rejects(replay(), BadRequestException);
    files.add(photo);
    catalog.clear();
    await assert.rejects(get(), BadRequestException);
    await assert.rejects(replay(), BadRequestException);
    assert.equal(post.comments.length, 1);
  });

  it('isolates each brand from the original pilot and other brands', async () => {
    sandbox();
    assert.equal(pilotBatch('profile'), 'hml-fixture');
    assert.equal(pilotBatch('two'), 'hml-fixture-two');
    assert.equal(pilotBatch(''), null);
    const asset = '812e56fe-0708-43ca-b230-e9747a91deda.png';
    const photo = '/uploads/pilot/brand-two-' + asset;
    const sibling = '/uploads/pilot/brand-two-extra-' + asset;
    assert.ok(pilotAsset(sibling, 'two-extra'));
    assert.ok(!pilotAsset(sibling, 'two'));
    assert.ok(pilotAsset(photo, 'two'));
    assert.ok(!pilotAsset(photo, 'profile'));
    assert.ok(!pilotAsset(photo, 'three'));
    assert.ok(!pilotAsset('/uploads/pilot/reel.mp4', 'two'));
    assert.ok(!pilotAsset('/uploads/pilot/brand-two-../slide.jpg', 'two'));
    const queries: any[] = [];
    const post = {
      findMany: async (q: unknown) => { queries.push(q); return []; },
      findFirst: async (q: unknown) => { queries.push(q); return null; },
    };
    const client = { model: { post, $transaction: (run: Function) => run({ post }) } };
    const service = new PilotReviewsService(
      new PilotReviewsRepository(client as never, client as never),
    );
    await service.list('org', 'two', 'Reviewer', 'MANAGER');
    await assert.rejects(
      service.decide('org', 'two', 'reviewer', 'MANAGER', 'not-this-brand',
        { kind: 'APPROVAL', sequence: 0, version: 'other' } as PilotReviewDto),
      NotFoundException,
    );
    assert.equal(queries.length, 2);
    for (const { where } of queries) {
      assert.equal(where.profileId, 'two');
      assert.equal(where.integration.profileId, 'two');
      assert.equal(where.batchId, 'hml-fixture-two');
      assert.equal(where.integration.internalId, where.batchId);
      assert.equal(where.integration.token, 'pilot-offline');
      assert.equal(where.state, 'DRAFT');
    }
  });

  it('keeps valid drafts visible when another draft has unreadable or cross-brand media', async () => {
    const { post } = sandbox();
    const service = new PilotReviewsService({
      list: async () => ({
        posts: [
          { ...post, id: 'unreadable', image: '{' },
          {
            ...post,
            id: 'foreign',
            image: JSON.stringify([
              { path: '/uploads/pilot/brand-other-01.jpg' },
            ]),
          },
          post,
        ],
      }),
    } as never);
    const batch = await service.list('org', 'profile', 'Reviewer', 'MANAGER');
    assert.ok(batch.unavailable);
    assert.deepEqual(batch.posts.map((p) => p.id), [post.id]);
  });

  it('exposes only a local cover from the same pilot as the reel', async () => {
    const { get, post } = sandbox(true);
    assert.equal((await get()).media[0].thumbnail, '/uploads/pilot/capa.jpg');
    for (const [thumbnail, expected] of [
      ['/uploads/pilot/capa.jpg', '/uploads/pilot/capa.jpg'],
      ['/uploads/pilot/brand-another-01.jpg', undefined],
      ['/uploads/pilot/not-a-cover.mp4', undefined],
      ['https://other.example/uploads/pilot/capa.jpg', undefined],
    ]) {
      const [video] = JSON.parse(post.image);
      post.image = JSON.stringify([{ ...video, thumbnail }]);
      const { media } = await get();
      assert.equal(media[0].path, '/uploads/pilot/reel.mp4');
      assert.equal(Reflect.get(media[0], 'thumbnail'), expected);
    }
  });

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
