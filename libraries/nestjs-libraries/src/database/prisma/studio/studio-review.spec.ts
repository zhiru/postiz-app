import { ReviewLinksService } from '../review-links/review-links.service';
import type { ReviewLinksRepository } from '../review-links/review-links.repository';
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
