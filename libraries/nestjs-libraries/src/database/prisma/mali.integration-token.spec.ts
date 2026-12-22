import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { EncryptionService } from '@gitroom/nestjs-libraries/crypto/encryption.service';
import { readStoredIntegrationToken } from './prisma.service';

test('reads legacy Mali and native PostQueen encrypted channel tokens', () => {
  const oldJwt = process.env.JWT_SECRET;
  const oldKey = process.env.ENCRYPTION_KEY;
  process.env.JWT_SECRET = 'isolated-test-session-key';
  process.env.ENCRYPTION_KEY = 'isolated-test-mali-key';
  try {
    const oldToken = `enc:v1:${new EncryptionService().encrypt('mali-fixture')}`;
    const newToken = AuthService.encryptToken('postqueen-fixture');
    assert.equal(readStoredIntegrationToken(oldToken), 'mali-fixture');
    assert.equal(readStoredIntegrationToken(newToken), 'postqueen-fixture');
    assert.equal(readStoredIntegrationToken('unencrypted-fixture'), 'unencrypted-fixture');
  } finally {
    if (oldJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = oldJwt;
    if (oldKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = oldKey;
  }
});
