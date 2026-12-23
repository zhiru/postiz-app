import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TokenPayload } from 'google-auth-library';
import { intendedReviewer, matchesPilotMember, boundReviewer, matchesSsoMember, pilotLoginEnabled } from './pilot-google.controller.ts';

test('a pilot login requires the current browser, a recent verified ID and this client', () => {
  const nonce = 'a'.repeat(64);
  const current: TokenPayload = {
    email: 'reviewer@example.test', email_verified: true, nonce, iat: 990, exp: 2000,
    iss: 'https://accounts.google.com', aud: 'fixture', sub: '42',
  };
  const check = (claims?: TokenPayload) => intendedReviewer(claims, nonce, 'fixture', 1000);
  assert.ok(check(current));
  assert.ok(!check());
  for (const change of [
    { nonce: undefined }, { nonce: 'b'.repeat(64) }, { email_verified: false },
    { email: '' }, { sub: '' }, { aud: 'other' }, { azp: 'other' },
    { iat: 600 }, { iat: 1100 }, { exp: 1000 },
  ]) assert.equal(check({ ...current, ...change }), false);
});

test('a verified Google identity cannot create, reactivate or switch pilot members', () => {
  const user = {
    id: 'member', providerId: '42', email: 'reviewer@example.test',
    activated: true, deletedAt: null, isSuperAdmin: false,
  };
  const claims: TokenPayload = {
    email: 'Reviewer@example.test', email_verified: true, sub: '42',
    aud: 'fixture', iss: 'accounts.google.com', iat: 500, exp: 1200,
  };
  assert.equal(matchesPilotMember(user, claims, 'member'), true);
  for (const change of [
    { id: 'other' }, { email: 'other@example.test' }, { providerId: 'other' },
    { providerId: null }, { activated: false }, { deletedAt: new Date() },
    { isSuperAdmin: true },
  ]) assert.equal(matchesPilotMember({ ...user, ...change }, claims, 'member'), false);
});

test('SSO requires a unique enrolled subject and the verified email for that subject', () => {
  const binding = {
    sub: 'workspace-id', email: 'work@example.test', localEmail: 'local@example.test', userId: 'member',
  };
  const id = { sub: binding.sub, email: binding.email };
  assert.equal(boundReviewer([binding], id), binding);
  for (const different of [{sub: 'different'}, {email: 'other@example.test'}, {sub: ''}, {email: ''}]) {
    assert.equal(boundReviewer([binding], { ...id, ...different }), undefined);
  }
  assert.equal(boundReviewer([], id), undefined);
  assert.equal(boundReviewer([binding, binding], id), undefined);
  assert.equal(boundReviewer([binding, {...binding, sub: 'other'}], id), undefined);
  const user = { id: 'member', email: binding.localEmail, activated: true, isSuperAdmin: false, deletedAt: null };
  assert.ok(matchesSsoMember(user, binding));
  for (const different of [{id: 'other'}, {email: id.email}, {activated: false}, {deletedAt: new Date()}, {isSuperAdmin: true}]) {
    assert.ok(!matchesSsoMember({ ...user, ...different }, binding));
  }
});

test('an isolated pilot supports either login method independently and still requires the reader', () => {
  const reader = { MALI_CONNECTION_READER: 'true' };
  const sso = { PILOT_MALI_SSO: 'true' };
  const google = { PILOT_GOOGLE_CLIENT_ID: 'example', PILOT_GOOGLE_REVIEWER: 'member' };
  assert.equal(pilotLoginEnabled({ ...reader, ...sso }), true);
  assert.equal(pilotLoginEnabled({ ...reader, ...google }), true);
  assert.equal(pilotLoginEnabled({ ...reader, ...sso, ...google }), true);
  assert.equal(pilotLoginEnabled(reader), false);
  assert.equal(pilotLoginEnabled({ ...reader, PILOT_GOOGLE_CLIENT_ID: 'example' }), false);
  assert.equal(pilotLoginEnabled({ ...sso, ...google }), false);
});
