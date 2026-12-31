import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  analyzeBrand,
  excerpts,
  inferenceBody,
  suggestions,
} from './brand-analysis';
import { brandInput } from '../../../dtos/studio/studio.dto';
import type { StudioRepository } from './studio.repository';

const profileId = 'client';
const scope = { profileId, organizationId: 'tenant' };
const input = {
  action: 'analyze-brand' as const,
  profileId,
  documents: [],
  sources: [],
  posts: false,
};
const empty = () =>
  Object.fromEntries(
    JSON.parse(
      inferenceBody([]),
    ).response_format.json_schema.schema.required.map((k: string) => [k, '']),
  );

test('only eight text values are allowed, without missing facts or commands', () => {
  assert.deepEqual(
    suggestions({
      ...empty(),
      brandDescription: ' Brand ',
      contentRestrictions: 'Não informado',
    }),
    { brandDescription: 'Brand' },
  );
  assert.throws(() => suggestions({ ...empty(), publish: true }));
  assert.throws(() => suggestions({ toneOfVoice: 'Casual' }));
  assert.throws(() => suggestions({ ...empty(), examplePosts: ['A'] }));
  const parts = excerpts([
    { name: 'x', content: 'z'.repeat(19999) },
    { name: 'y', content: 'text' },
  ]);
  assert(parts[0].shortened);
  assert.equal(parts[0].text.length, 2250);
  assert.equal(parts[1].text, 'text');
  const data = JSON.parse(inferenceBody(parts));
  assert(!data.tools);
  assert.equal(data.messages[1].role, 'user');
  assert.equal(
    data.messages[1].content,
    JSON.stringify({ fontes: parts.map((x) => x.text) }),
  );
});

test('source requests reject credentials, destinations, wrong scope and excessive context', async () => {
  for (const payload of [
    { ...input, token: 'private' },
    { ...input, organizationId: 'other' },
    { ...input, sources: [{ name: 'demo', content: 'a'.repeat(16001) }] },
    { ...input, documents: ['bad'] },
    {
      action: 'preview-page',
      profileId,
      url: 'https://site.invalid',
      method: 'post',
    },
    {
      action: 'review-policy',
      profileId,
      rule: 'CLIENT',
      revision: null,
      reviewerId: 'r',
      finalId: null,
      enabled: true,
    },
  ])
    assert(!brandInput.safeParse(payload).success);
  const never = async () => assert.fail('must stop before inference');
  const fake = {} as StudioRepository;
  await assert.rejects(analyzeBrand(fake, scope, input, never), {
    status: 400,
  });
  await assert.rejects(
    analyzeBrand(
      fake,
      scope,
      { ...input, documents: Array(6).fill(randomUUID()), posts: true },
      never,
    ),
    { status: 400 },
  );
});
test('recent posts are published, current and scoped; explicit restrictions are preserved verbatim', async () => {
  const store = {
    read: {
      post: {
        findMany: async ({ where, take }: any) => {
          assert.equal(where.organizationId, scope.organizationId);
          assert.equal(where.integration.profileId, profileId);
          assert.equal(where.integration.organizationId, scope.organizationId);
          assert.equal(where.state, 'PUBLISHED');
          assert.equal(where.deletedAt, null);
          assert.equal(where.remoteDeletedAt, null);
          assert.equal(take, 5);
          return [
            {
              content:
                'Venda de cadernos. É proibido prometer entrega imediata.',
            },
          ];
        },
      },
    },
  } as unknown as StudioRepository;
  const result = await analyzeBrand(
    store,
    scope,
    { ...input, posts: true },
    async () => empty(),
  );
  assert.deepEqual(result.values, {
    contentRestrictions: 'É proibido prometer entrega imediata.',
  });
});
