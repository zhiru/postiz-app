import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, fromRow, submission } from './studio-instagram.media';
import { StudioInstagramService } from './studio-instagram.service';
import { ActorScope, StudioRepository } from './studio.repository';

const profile = 'demo';
const actor: ActorScope = {
  organizationId: 'team',
  userId: 'owner',
  profileId: profile,
  role: 'OWNER',
  orgRole: 'ADMIN',
};
const channel = { id: 'ig', handle: 'test.brand' };
const origin = 'https://assets.example.invalid';
const image = { id: 'photo', path: origin + '/uploads/2026/01/01/photo.png' };
const video = { id: 'video', path: origin + '/uploads/2026/01/01/movie.mp4' };
function request() {
  return {
    request: randomUUID(),
    profile,
    channel,
    when: 'now',
    confirmation: 'publish-instagram',
    images: [image],
    content: '<p>Hello &amp; welcome</p>',
    settings: { post_type: 'post' },
  };
}

test('production publishing needs a single explicit request with a supported format', () => {
  const single = submission.parse(request());
  assert.equal(
    submission.safeParse({ ...request(), images: Array(20).fill(image) })
      .success,
    true,
  );
  assert.equal(describe(single).caption, 'Hello & welcome');
  assert.equal(describe(single).kind, 'post');
  assert.equal(
    describe({ ...single, images: [image, video] }).kind,
    'carousel',
  );
  assert.equal(describe({ ...single, images: [video] }).kind, 'reel');
  assert.throws(() => describe({ ...single, settings: { post_type: 'reel' } }));
  for (const invalid of [
    { confirmation: 'draft' },
    { channel: { ...channel, token: 'no' } },
    { when: '2026-04-04T14:00' },
    { settings: { post_type: 'story' } },
    { images: [] },
    { images: Array(21).fill(image) },
    { images: [{ ...image, id: '../' }] },
    { publishClaim: 'forged' },
    { type: 'schedule' },
  ])
    assert.equal(
      submission.safeParse({ ...request(), ...invalid }).success,
      false,
    );
  assert.throws(() => fromRow({ content: '', image: '{}', settings: '{}' }));
});

test('no implicit publication from user data, inactive portal or wrong operator', async () => {
  const store = {} as StudioRepository;
  const api = new StudioInstagramService(store);
  const validate = async () => assert.fail('authorization must come first');
  const old = process.env.MALI_INSTAGRAM_DELIVERY;
  try {
    process.env.MALI_INSTAGRAM_DELIVERY = 'false';
    await api.drain();
    await assert.rejects(api.schedule(actor, request(), validate), {
      status: 403,
    });
    process.env.MALI_INSTAGRAM_DELIVERY = 'true';
    await assert.rejects(
      api.schedule({ ...actor, role: 'VIEWER' }, request(), validate),
      { status: 403 },
    );
  } finally {
    if (old === undefined) delete process.env.MALI_INSTAGRAM_DELIVERY;
    else process.env.MALI_INSTAGRAM_DELIVERY = old;
  }
});

test('queue binds the current brand, compares normalized duplicate submissions and rejects a pending review', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feed-suite-'));
  const before = process.env;
  process.env = {
    ...before,
    MALI_PRODUCTION: 'true',
    MALI_PILOT: 'false',
    MALI_COMPATIBILITY_PORT: 'true',
    MALI_INSTAGRAM_DELIVERY: 'true',
    FRONTEND_URL: origin,
    UPLOAD_DIRECTORY: dir,
    STORAGE_PROVIDER: 'local',
  };
  try {
    await mkdir(join(dir, '2026/01/01'), { recursive: true });
    await writeFile(join(dir, '2026/01/01/photo.png'), Buffer.alloc(50, 3));
    const copy = {
      ...image,
      id: 'copy',
      path: origin + '/uploads/2026/01/01/copy.png',
    };
    await writeFile(join(dir, '2026/01/01/copy.png'), Buffer.alloc(50, 3));
    const saved: any[] = [];
    const draft = {
      id: 'draft',
      state: 'DRAFT',
      publishClaim: null,
      content: request().content,
      comments: [],
      image: JSON.stringify([image]),
      settings: JSON.stringify({ post_type: 'post' }),
      reviewLinks: [
        { id: 'link', allowApprove: true, studioVersion: 'active' },
      ],
    };
    let policy: { rule: string } | null = null;
    const tx = {
      brandReviewPolicy: { findUnique: async () => policy },
      profileMember: { findFirst: async () => ({ role: 'OWNER' }) },
      userOrganization: { findFirst: async () => ({ role: 'ADMIN' }) },
      integration: { findFirst: async () => ({ profile: channel.handle }) },
      post: {
        findMany: async () => saved,
        findFirst: async () => draft,
        create: async ({ data }: any) => {
          saved.push(data);
        },
      },
    };
    const api = new StudioInstagramService({
      read: {
        media: {
          findMany: async ({ where }: any) => {
            assert.equal(where.profileId, profile);
            assert.equal(where.organizationId, 'team');
            return [
              { ...image, type: 'image' },
              { ...copy, type: 'image' },
            ];
          },
        },
      },
      atomic: async (run: any) => run(tx),
    } as unknown as StudioRepository);
    const revision = new Date().toISOString();
    api.options = async (_, postId) => ({
      brand: 'Demo',
      channel,
      profileId: profile,
      revision: postId ? revision : undefined,
    });
    const validate = async () => {};
    await assert.rejects(
      api.schedule(actor, { ...request(), profile: 'other' }, validate),
      { status: 403 },
    );
    await assert.rejects(api.calendar(actor, { id: draft.id }, 'delete'), {
      status: 400,
    });
    await assert.rejects(
      api.schedule(
        actor,
        { ...request(), postId: draft.id, revision },
        validate,
      ),
      { status: 409 },
    );
    await assert.rejects(
      api.schedule(
        actor,
        { ...request(), when: new Date(0).toISOString() },
        validate,
      ),
      { status: 400 },
    );
    for (const rule of ['CLIENT', 'OWNER', 'MANAGER', 'FLEX']) {
      policy = { rule };
      await assert.rejects(api.schedule(actor, request(), validate), { status: 409 });
      assert.equal(saved.length, 0);
    }
    policy = null;
    const result = await api.schedule(actor, request(), validate);
    assert.equal(result.state, 'QUEUE');
    assert.match(saved[0].publishClaim, /^ig1:pending:/);
    await assert.rejects(
      api.schedule(
        actor,
        { ...request(), images: [{ ...image, alt: '' }] },
        validate,
      ),
      { status: 409 },
    );
    const stamp = saved[0].publishClaim.split(':').pop();
    saved[0].publishClaim = null;
    await assert.rejects(
      api.schedule(
        actor,
        { ...request(), images: [{ ...image, alt: '' }] },
        validate,
      ),
      { status: 409 },
    );
    saved[0].state = 'PUBLISHED';
    saved[0].settings = JSON.stringify({
      post_type: 'post',
      __maliReceipt: stamp,
    });
    const reupload = { ...request(), images: [copy] };
    await assert.rejects(api.schedule(actor, reupload, validate), {
      status: 409,
    });
    assert.equal(saved.length, 1);
    const newCaption = await api.schedule(
      actor,
      {
        ...reupload,
        content: 'A different caption',
        settings: JSON.parse(saved[0].settings),
      },
      validate,
    );
    assert.equal(newCaption.state, 'QUEUE');
    assert.equal(JSON.parse(saved[1].settings).__maliReceipt, undefined);
  } finally {
    process.env = before;
    await rm(dir, { force: true, recursive: true });
  }
});
