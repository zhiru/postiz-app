import { ReviewLinksService } from '../review-links/review-links.service';
import { ReviewLinksRepository } from '../review-links/review-links.repository';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkInput } from '../../../dtos/studio/studio.dto';
import { reviewPosition } from '../review-links/review-links.service';
import { binding, sameEdition, version } from '../posts/pilot-reviews.service';
import type { PilotDraft } from '../posts/pilot-reviews.repository';

test('a restored caption does not re-approve an old external review', () => {
  const draft = {
    id: 'sample',
    title: 'P',
    group: 'G',
    content: 'v1',
    image: '[]',
    integrationId: 'c',
    integration: { profile: 'a' },
    comments: [],
    updatedAt: new Date(1),
  } as unknown as PilotDraft;
  const restored = { ...draft, updatedAt: new Date(2) };
  const guest = {
    reviewVersion: version(draft),
    reviewLinkId: 'L',
    reviewLink: { studioVersion: binding(draft) },
  } as PilotDraft['comments'][number];
  assert.ok(sameEdition(draft, guest));
  assert.equal(version(draft), version(restored));
  assert.notEqual(binding(draft), binding(restored));
  assert.equal(sameEdition(restored, guest), false);
  const req = {
    action: 'issue',
    postId: 'demo',
    days: 2,
    comment: true,
    approve: true,
  };
  assert.ok(!linkInput.safeParse(req).success);
  assert.ok(linkInput.safeParse({ ...req, version: binding(draft) }).success);
});

test('a mixed carousel pins each timestamp to its clip, never to the cover', () => {
  const photo = { path: '/uploads/pilot/01.jpg', alt: 'P', video: false };
  const video = {
    path: '/uploads/pilot/reel.mp4',
    alt: 'V',
    video: true,
    duration: 37,
  };
  assert.equal(reviewPosition([photo, video], 10, 1), 'Lâmina 2 · 0:10');
  assert.equal(reviewPosition([video, photo], 1, 1), 'Lâmina 2');
  assert.equal(reviewPosition([video], 31, 0), '0:31');
  assert.equal(reviewPosition([photo, photo], 1), 'Lâmina 2');
  assert.throws(() => reviewPosition([photo, video], 38, 1));
  assert.throws(() => reviewPosition([photo, video], 1, 0));
  assert.throws(() => reviewPosition([photo, video], 0, 2));
});

test('an unavailable attachment hides the whole preview, not other drafts', async () => {
  const base = {
    integration: { name: 'Studio' },
    comments: [],
    reviewLinks: [],
    updatedAt: new Date(1),
  };
  const drafts = [
    {
      ...base,
      id: 'blocked',
      image: JSON.stringify([
        { path: '/uploads/pilot/01.jpg' },
        { path: '/uploads/pilot/missing.jpg' },
      ]),
    },
    { ...base, id: 'allowed', image: '[]' },
  ];
  const repo = {
    load: async () => drafts,
    mediaPaths: async () => new Set<string>(),
  } as unknown as ReviewLinksRepository;
  const service = new ReviewLinksService(repo);
  const [blocked, allowed] = await service.list({
    organizationId: 'org',
    profileId: 'brand',
  });
  assert.equal(blocked.available, false);
  assert.equal(blocked.cover, null);
  assert.deepEqual(blocked.media, []);
  assert.equal(allowed.available, true);
});

test('pilot and studio media scopes stay separate when a brand is added', async (t) => {
  const env = {
    MALI_PILOT_PROFILE: 'original',
    MALI_PILOT_BATCH: 'hml-example',
    FRONTEND_URL: 'https://preview.example',
  };
  for (const [key, value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    });
  }
  const own = '/uploads/pilot/brand-second-812e56fe-0708-43ca-b230-e9747a91deda.jpg';
  const other = '/uploads/pilot/brand-third-418bc961-c627-4bf9-b543-a614583072bb.jpg';
  const original = '/uploads/pilot/01.jpg';
  const shared = '/uploads/2026/01/01/photo.jpg';
  const repo = new ReviewLinksRepository({
    read: {
      media: {
        findMany: async ({ where }: { where: { OR: object[]; path: { in: string[] } } }) => {
          assert.deepEqual(where.OR, [{ profileId: 'second' }]);
          assert.ok(!where.path.in.includes(original));
          assert.ok(!where.path.in.includes(other));
          return [{ path: env.FRONTEND_URL + own }, { path: shared }];
        },
      },
    },
  } as never);
  const scope = { organizationId: 'org', profileId: 'second' };
  const result = await repo.mediaPaths(scope, [original, own, other, shared]);
  assert.deepEqual([...result], [own, shared]);
  await assert.rejects(repo.checkMedia(scope, [own, other]));
});
