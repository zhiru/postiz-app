import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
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
  assert.equal(parts[0].text.length, 825);
  assert.equal(parts[1].text, 'text');
  const data = JSON.parse(inferenceBody(parts));
  assert(!data.tools);
  assert.equal(data.max_tokens, 360);
  assert.equal(data.messages[1].role, 'user');
  assert.equal(
    data.messages[1].content,
    JSON.stringify({ fontes: parts.map((x) => x.text) }),
  );
});

test('a long page retains the start and late constraints under the shared CPU budget', () => {
  const text =
    'A marca faz cadernos. ' +
    'Agenda de notícias. '.repeat(390) +
    'Público: estudantes. Não prometa frete grátis.';
  const inputs = Array.from({ length: 6 }, (_, i) => ({
    name: 'doc' + i,
    content: text,
  }));
  const evidence = excerpts(inputs);
  assert.equal(evidence.length, 6);
  assert(evidence.reduce((n, v) => n + v.text.length, 0) <= 1650);
  for (const part of evidence) {
    assert(part.shortened);
    assert.match(part.text, /^A marca faz cadernos\./);
    assert.match(part.text, /Público: estudantes\./);
    assert.match(part.text, /Não prometa frete grátis\.$/);
    assert.equal(part.text.match(/Agenda de notícias/g)?.length, 1);
  }
  const [long] = excerpts([
    {
      name: 'long',
      content:
        'Oficina Sol ' + 'Detalhes '.repeat(220) + '. Não prometa prazo.',
    },
  ]);
  assert.match(long.text, /^Oficina Sol/);
  assert.match(long.text, /Não prometa prazo\.$/);
  assert.throws(() => suggestions({ targetAudience: 'Everyone' }), {
    status: 422,
  });
});

test('a shortened introduction preserves a later prohibition, never part of one', async () => {
  const store = {} as StudioRepository;
  const payload = (content: string) => ({
    ...input,
    sources: [{ name: 'demo', content }],
  });
  const result = await analyzeBrand(
    store,
    scope,
    payload('Oficina Sol ' + 'Detalhes '.repeat(220) + '. Não prometa prazo.'),
    async () => empty(),
  );
  assert.equal(result.values.contentRestrictions, 'Não prometa prazo.');
  const multiline = await analyzeBrand(
    store,
    scope,
    payload(
      'Manual da oficina\r\n' +
        'Detalhes '.repeat(240) +
        '\nNão use fotos de clientes.',
    ),
    async () => empty(),
  );
  assert.equal(
    multiline.values.contentRestrictions,
    'Não use fotos de clientes.',
  );
  await assert.rejects(
    analyzeBrand(
      store,
      scope,
      payload('Não use ' + 'dados '.repeat(320) + 'sem autorização.'),
      async () => assert.fail('clipped restriction'),
    ),
    { status: 400 },
  );
});

test('an interrupted analysis releases the slot and keeps a retry available', async (t) => {
  const controller = new AbortController();
  const store = {} as StudioRepository;
  const source = {
    ...input,
    sources: [{ name: 'exemplo', content: 'Oficina fictícia de bicicletas.' }],
  };
  const clock = t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    assert.equal(ms, 58000);
    return controller.signal;
  });
  let calls = 0;
  const stub = t.mock.method(
    http,
    'request',
    (options: { signal: AbortSignal }, respond: (r: EventEmitter) => void) => {
      const req = Object.assign(new EventEmitter(), {
        end() {
          if (++calls === 1) {
            options.signal.addEventListener(
              'abort',
              () => req.emit('error', new Error('aborted')),
              { once: true },
            );
            return;
          }
          const res = Object.assign(new EventEmitter(), { statusCode: 200 });
          respond(res);
          const content = JSON.stringify({
            ...empty(),
            brandDescription: 'Oficina',
          });
          res.emit(
            'data',
            Buffer.from(
              JSON.stringify({
                choices: [{ finish_reason: 'stop', message: { content } }],
              }),
            ),
          );
          res.emit('end');
        },
      });
      return req;
    },
  );
  syncBuiltinESMExports();
  try {
    const first = analyzeBrand(store, scope, source);
    await assert.rejects(analyzeBrand(store, scope, source), { status: 409 });
    const failure = assert.rejects(first, { status: 422 });
    controller.abort();
    await failure;
    const retry = await analyzeBrand(store, scope, source);
    assert.equal(retry.values.brandDescription, 'Oficina');
    assert.equal(calls, 2);
  } finally {
    clock.mock.restore();
    stub.mock.restore();
    syncBuiltinESMExports();
  }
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
