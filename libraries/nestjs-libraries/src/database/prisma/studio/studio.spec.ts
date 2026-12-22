import { test } from 'node:test';
import { StudioSocialService } from './studio-social.service';
import { ReviewLinksRepository } from '../review-links/review-links.repository';
import {
  StudioControlService,
  canReadConnections,
} from './studio-control.service';
import assert from 'node:assert/strict';
import {
  reviewCode,
  guardReview,
  localFile,
  localReviewMedia,
  reviewVersion,
} from '../review-links/review-links.service';
import { scopedReviewWhere } from '../review-links/review-links.repository';
import {
  clientInput,
  controlInput,
  socialInput,
  reportInput,
  linkInput,
  credentialsInput,
} from '../../../dtos/studio/studio.dto';
import {
  rowsToCsv,
  postFormat,
  dayInBrazil,
  countMetrics,
} from './studio-report.service';
import { shouldCopy, templateCaption } from './studio-repost.service';
import { extractPassages, rankedPassages } from './studio-brand.service';
import { isDestinationCompatible } from '../repost/repost.matrix';

test('guest actions are separate from scheduling and cannot pick a profile', () => {
  const a = {
    action: 'respond',
    id: '2c1a0950-6a22-4153-8fd3-d31a2e48fb61',
    code: reviewCode(),
    kind: 'APPROVAL',
    name: 'A',
    email: 'a@example.test',
    note: '',
  };
  assert.ok(clientInput.safeParse(a).success);
  for (const body of [
    { ...a, profileId: 'other' },
    { ...a, kind: 'REVISE' },
    { ...a, simulate: true },
    { ...a, kind: 'CHANGE_REQUEST' },
  ])
    assert.ok(!clientInput.safeParse(body).success);
  assert.ok(
    !linkInput.safeParse({
      action: 'issue',
      postId: 'abc',
      days: 366,
      comment: true,
      approve: false,
    }).success,
  );
  assert.throws(() =>
    guardReview('APPROVAL', { allowComment: true, allowApprove: false }),
  );
  assert.throws(() =>
    guardReview('COMMENT', { allowComment: false, allowApprove: true }),
  );
  assert.doesNotThrow(() =>
    guardReview('CHANGE_REQUEST', { allowComment: false, allowApprove: true }),
  );
});
test('guest media is restricted to local, supported uploads', () => {
  const origin = 'https://example.test';
  assert.equal(
    localFile(origin + '/uploads/pilot/01.jpg', origin),
    '/uploads/pilot/01.jpg',
  );
  for (const name of [
    '//unrelated.test/v.mp4',
    'https://other.test/uploads/pilot/01.jpg',
    '/uploads/pilot/../01.jpg',
    '/uploads/pilot/01.svg',
    '/uploads/pilot/x.jpg#abc',
  ])
    assert.equal(localFile(name, origin), null);
});
test('approval is scoped and bound to one post version', () => {
  const item = {
    id: '1',
    content: 'A',
    group: 'grupo',
    integrationId: 'canal',
    integration: { profile: 'Mali' },
    image: '[]',
    publishDate: new Date(),
    comments: [],
    settings: null,
    title: null,
  } as any;
  assert.notEqual(
    reviewVersion(item),
    reviewVersion({ ...item, content: 'B' }),
  );
  assert.notEqual(
    reviewVersion(item),
    reviewVersion({ ...item, comments: [{ reviewEdition: 2 }] }),
  );
  assert.deepEqual(scopedReviewWhere('org', 'a').integration, {
    profileId: 'a',
    organizationId: 'org',
    deletedAt: null,
  });
});
test('invite and channel operations reject arbitrary provider or elevation', () => {
  assert.ok(
    !controlInput.safeParse({
      action: 'invite',
      email: 'x@example.test',
      role: 'SUPERADMIN',
      sendEmail: true,
    }).success,
  );
  assert.ok(
    !controlInput.safeParse({
      action: 'connect',
      account: 'ftp://example.test',
    }).success,
  );
  assert.ok(
    !credentialsInput.safeParse({
      action: 'save',
      provider: 'Meta',
      kind: 'TEXT',
      secret: 'not-for-a-sandbox',
    }).success,
  );
  assert.ok(!socialInput.safeParse({ action: 'delete', postId: 'p' }).success);
});
test('export matches the filtered scope and escapes spreadsheet operators', () => {
  const csv = rowsToCsv([
    ['=1+2', 'x;y', 'teste "legal"', '\t@sum(1)', '-7', 3],
  ]);
  assert.match(csv, /'=1\+2/);
  assert.match(csv, /"x;y"/);
  assert.match(csv, /""legal""/);
  assert.match(csv, /'\t@sum/);
  assert.ok(
    !reportInput.safeParse({ from: '2026-12-26', to: '2026-12-21' }).success,
  );
  assert.equal(dayInBrazil(new Date('2026-12-22T02:59:00Z')), '2026-12-21');
  assert.equal(postFormat('{"post_type":"reel"}', '[]'), 'reel');
  assert.equal(
    countMetrics({ likes: 45, comments: 2, saves: 1, shares: 5 }).engagement,
    53,
  );
});
test('repost checks eligibility and does not treat hashtags as substrings', () => {
  const rule = {
    filterIncludeVideos: true,
    filterIncludeImages: false,
    filterHashtag: '#Mali',
    filterMaxDurationSeconds: 45,
  };
  assert.equal(
    shouldCopy(rule, { caption: 'É #mali!', video: true, duration: 30 }),
    true,
  );
  assert.equal(
    shouldCopy(rule, { caption: '#MaliExtra', video: true, duration: 30 }),
    false,
  );
  assert.equal(
    shouldCopy(rule, { caption: '#mali', video: true, duration: 47 }),
    false,
  );
  assert.equal(
    shouldCopy(rule, { caption: '#mali', video: false, duration: 0 }),
    false,
  );
  assert.equal(
    templateCaption('Novo · {caption}', 'Conteúdo'),
    'Novo · Conteúdo',
  );
  assert.equal(
    isDestinationCompatible('INSTAGRAM_POST', 'facebook', 'INSTAGRAM_POST'),
    false,
  );
});
test('local knowledge search is accent-insensitive and tied to supplied passages', () => {
  const docs = [
    {
      filename: 'loja.md',
      localText: 'A revisão do pedido é feita pelo gerente.',
    },
    { filename: 'erp.txt', localText: 'Integração com o estoque.' },
  ];
  assert.ok(extractPassages('a'.repeat(2800)).length > 1);
  const found = rankedPassages('revisao', docs);
  assert.equal(found.length, 1);
  assert.equal(found[0].filename, 'loja.md');
  assert.deepEqual(rankedPassages('inexistente', docs), []);
});

test('local history keeps slide positions and rejects remote and malformed paths', () => {
  const image = JSON.stringify([
    { path: '/uploads/2024/04/01/gallery.jpg', alt: 'First' },
    { path: 'https://cdn.example.test/private.mp4' },
    { path: '/uploads/2024/04/01/video.mp4' },
  ]);
  const files = localReviewMedia({ image });
  assert.deepEqual(
    files.map((f) => f.path),
    ['/uploads/2024/04/01/gallery.jpg', null, '/uploads/2024/04/01/video.mp4'],
  );
  assert.equal(files[2].video, true);
  assert.equal(files[0].alt, 'First');
  assert.equal(localReviewMedia({ image: 'bad' })[0].path, null);
  assert.equal(localReviewMedia({ image: '[]' }).length, 0);
});
test('account checks cannot set tenant, token, method, endpoint or opt into a charge by coercion', () => {
  const read = { action: 'inspect-account', id: 'test-account' };
  assert.ok(controlInput.safeParse(read).success);
  assert.ok(controlInput.safeParse({ ...read, allowCost: true }).success);
  for (const extra of [
    { method: 'POST' },
    { token: 'fixture' },
    { profileId: 'another' },
    { url: 'https://other.example.test' },
    { id: '../other' },
    { allowCost: 'true' },
  ]) {
    assert.equal(controlInput.safeParse({ ...read, ...extra }).success, false);
  }
});
test('account reads require the isolated pilot and a brand manager', async () => {
  const flags = ['MALI_PILOT', 'MALI_STUDIO_LOCAL', 'MALI_CONNECTION_READER'];
  const saved = flags.map((k) => process.env[k]);
  const owner = {
    role: 'OWNER',
    organizationId: 'org',
    profileId: 'brand',
    orgRole: 'USER',
    userId: 'user',
  } as const;
  const body = { action: 'inspect-account', id: 'unknown' } as const;
  const scopes: unknown[] = [];
  const control = new StudioControlService(
    {
      channel: async (scope: unknown, id: string) => {
        scopes.push([scope, id]);
        return { id, internalId: 'pilot' };
      },
    } as any,
    {} as any,
  );
  try {
    for (const k of flags) process.env[k] = 'true';
    assert(canReadConnections(owner));
    assert(canReadConnections({ ...owner, role: 'MANAGER' }));
    await assert.rejects(
      control.run({ ...owner, role: 'EDITOR' }, body),
      /Forbidden/,
    );
    assert(!canReadConnections({ ...owner, role: 'VIEWER' }));
    for (const k of flags) {
      process.env[k] = 'false';
      assert(!canReadConnections(owner));
      await assert.rejects(control.run(owner, body), /Forbidden/);
      process.env[k] = 'true';
    }
    assert.deepEqual(scopes.at(-1), [owner, 'unknown']);
    const offline = new StudioControlService(
      {
        channel: async () => ({ id: 'id', internalId: 'studio-local-demo' }),
      } as any,
      {} as any,
    );
    await assert.rejects(offline.run(owner, body), /Forbidden/);
  } finally {
    flags.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
  }
});

test('a local path from another brand stays unavailable in the published carousel', async () => {
  const flags = ['MALI_PILOT', 'MALI_STUDIO_LOCAL'];
  const saved = flags.map((k) => process.env[k]);
  try {
    for (const key of flags) process.env[key] = 'true';
    const scope = { organizationId: 'org', profileId: 'this-brand' };
    const good = '/uploads/2025/02/04/good.jpg',
      other = '/uploads/2025/02/04/other.mp4';
    const data = {
      image: JSON.stringify([
        { path: good },
        { path: other, alt: 'other brand' },
      ]),
      integration: { name: 'fixture' },
      externalId: 'import-1',
      importedFromPlatform: true,
    };
    const repo = {
      read: {
        post: { findMany: async () => [data] },
        media: {
          findMany: async ({ where }: any) => {
            assert.equal(where.organizationId, scope.organizationId);
            assert.deepEqual(where.OR, [{ profileId: scope.profileId }]);
            assert.equal(where.status, 'ready');
            assert.equal(where.deletedAt, null);
            return [{ path: good }];
          },
        },
      },
    } as any;
    const service = new StudioSocialService(
      repo,
      {} as any,
      {} as any,
      {} as any,
      new ReviewLinksRepository(repo),
    );
    const list = await service.published(scope);
    assert.equal(list[0].media?.[0].path, good);
    assert.deepEqual(list[0].media?.[1], { path: null, alt: '', video: false });
    assert(!JSON.stringify(list).includes('other brand'));
  } finally {
    flags.forEach((k, i) => {
      if (saved[i] === undefined) delete process.env[k];
      else process.env[k] = saved[i];
    });
  }
});
