import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defer, firstValueFrom } from 'rxjs';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  MaliProfileScope,
  ProfileAccessGuard,
  WorkspaceBrandInterceptor,
} from '../../../services/auth/profile-access/profile-access.guard.ts';
import { brandFilter, inBrand } from './active-brand.ts';
import { PostsRepository } from '../posts/posts.repository.ts';
import { MediaRepository } from '../media/media.repository.ts';

class Workspace {}
MaliProfileScope('workspace-brand')(Workspace);

function request(profileId?: string, role = 'ADMIN') {
  const req = {
    headers: { showprofile: profileId },
    cookies: { showprofile: 'alpha' },
    method: 'GET',
    org: { id: 'org', users: [{ role }] },
    user: { id: 'actor' },
  };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getClass: () => Workspace,
    getHandler: () => request,
  } as unknown as ExecutionContext;
}

const guard = new ProfileAccessGuard(new Reflector(), {
  getEffectiveProfileRole: async (_: string, id: string) =>
    ['alpha', 'beta'].includes(id) ? 'OWNER' : null,
  getProfileById: async (organizationId: string, id: string) => ({ organizationId, id }),
} as any);

describe('Active brand in the workspace', () => {
  it('rejects missing or inaccessible selections and does not promote a workspace user', async () => {
    for (const ctx of [request(), request('foreign'), request('alpha', 'USER')]) {
      await assert.rejects(guard.canActivate(ctx), ForbiddenException);
    }
    assert.throws(() => new WorkspaceBrandInterceptor().intercept(request('alpha'), {
      handle: () => { throw new Error('must not run'); },
    }), ForbiddenException);
  });

  it('keeps simultaneous subscriptions, counts, searches and direct lookups separate', async () => {
    const read = async (name: string) => {
      const ctx = request(name);
      assert.ok(await guard.canActivate(ctx));
      return firstValueFrom(new WorkspaceBrandInterceptor().intercept(ctx, {
        handle: () => defer(async () => {
          await new Promise<void>((resolve) => setImmediate(resolve));
          const queries: Record<string, any>[] = [];
          const capture = async ({ where }: any) => { queries.push(where); return []; };
          const count = async (args: any) => { await capture(args); return 0; };
          const model = { findFirst: capture, findUnique: capture, findMany: capture, count };
          const media = new MediaRepository({ model: { media: model } } as any);
          const posts: PostsRepository = Object.assign(
            Object.create(PostsRepository.prototype),
            { _post: { model: { post: model } } }
          );
          await media.getMedia('org', 1, 'image');
          assert.equal(queries.length, 2);
          for (const where of queries) assert.equal(where.profileId, name);
          queries.length = 0;
          await posts.getPostsList('org', { integrations: ['other-channel'] } as any);
          await posts.getPosts('org', { startDate: '2026-01-01', endDate: '2026-01-30' } as any);
          await posts.searchPosts('org', { keywords: 'query' } as any);
          await posts.getPostById('other-post', 'org');
          assert.equal(queries.length, 6);
          for (const where of queries) {
            assert.equal(where.profileId, name);
            assert.equal(where.integration.profileId, name);
          }
          assert.deepEqual(queries[0].integration.id, { in: ['other-channel'] });
          return brandFilter().profileId;
        }),
      }));
    };
    assert.deepEqual(await Promise.all(['alpha', 'beta'].map(read)), ['alpha', 'beta']);
    assert.deepEqual(brandFilter(), {});
  });

  it('also scopes nested replies and media, but still detects foreign file IDs', async () => {
    const where = { profileId: 'alpha', integration: { profileId: 'alpha' } };
    const post = {
      findUnique: async (args: any) => {
        assert.deepEqual(args.include.childrenPost.where, where);
        return null;
      },
      findFirst: async (args: any) => {
        assert.deepEqual(args.select.childrenPost.where, where);
        return null;
      },
    };
    const posts: PostsRepository = Object.assign(Object.create(PostsRepository.prototype), {
      _post: { model: { post } },
    });
    const media = new MediaRepository({ model: { media: {
      findMany: async (args: any) => {
        assert.equal(args.where.profileId, 'alpha');
        return [];
      },
      count: async (args: any) => {
        assert.deepEqual(args.where, { id: { in: ['other-image'] } });
        return 1;
      },
    } } } as any);
    await inBrand('alpha', async () => {
      await posts.getPost('post', true, 'org');
      await posts.getPostTimeline('post', 'org');
      assert.deepEqual(await media.getMediaByIds(['other-image']), []);
      assert.equal(await media.countExistingMediaIds(['other-image']), 1);
    });
  });

  it('does not change an unscoped worker query or accept an edit across brands', async () => {
    const posts: PostsRepository = Object.assign(Object.create(PostsRepository.prototype), {
      _post: { model: { post: {
        findFirst: async () => null,
        findUnique: async ({ where }: any) => {
          assert.deepEqual(where, { id: 'post' });
          return { organizationId: 'org', profileId: 'beta' };
        },
      } } },
    });
    await posts.getPostById('post');
    await assert.rejects(inBrand('alpha', () => posts.createOrUpdatePost(
      'draft', 'org', '2026-01-01', { value: [{ id: 'post' }] } as any, [], 'WEB'
    )), /Post not found/);
    assert.deepEqual(brandFilter(), {});
  });
});
