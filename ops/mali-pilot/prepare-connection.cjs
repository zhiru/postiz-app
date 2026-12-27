'use strict';

// Offline only. Create a candidate vault beside a private copy and leave
// deployment, operator approval and rollback to the release procedure.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { eligible } = require('./connection-exchange.cjs');
const { seal } = require('./provision-stories.cjs');
const { unseal } = require('./reader.cjs');
const { privateFiles } = require('./transfer.cjs');

const purposes = {
  reader: 'pilot/read/v1',
  channels: 'studio/channels/v1',
  publisher: 'pilot/read/v1',
};
function rotate(kind, accounts, candidate, policy, now = Date.now()) {
  assert(Object.hasOwn(purposes, kind));
  const { binding: b, subject, token, app, expiresAt, issuedAt } = candidate;
  const { a, config } = eligible(policy, b);
  assert(
    a.subject === subject &&
      config.clientId === app &&
      token &&
      issuedAt <= now &&
      issuedAt > now - 86400000 &&
      expiresAt > now + 300000,
  );
  const current = accounts.filter(
    (x) =>
      x.org === b.org && x.channel === b.channel && x.profile === b.profile,
  );
  assert(current.length === 1);
  const [prior] = current;
  assert(prior.subject === subject);
  const next = { ...prior, expiresAt };
  if (b.provider === 'instagram') {
    assert(prior.provider === 'instagram' && candidate.pageId === a.pageId);
    if (kind === 'channels') {
      assert(
        candidate.page &&
          prior.pageId === candidate.pageId &&
          prior.app === app,
      );
      next.page = candidate.page;
    } else {
      assert(prior.username === a.username);
      if (kind === 'publisher') assert(prior.operators?.includes(b.operator));
    }
    next.token = token;
  } else {
    assert(kind === 'reader' && prior.clientId === app && candidate.refresh);
    assert(
      prior.provider === (b.provider === 'gmb' ? 'googleSetup' : b.provider),
    );
    if (b.provider === 'gmb')
      assert(
        prior.location === candidate.location &&
          candidate.location === a.location,
      );
    next.clientSecret = config.clientSecret;
    next.refresh = candidate.refresh;
    delete next.token;
    if (b.provider === 'x') {
      delete next.secret;
      next.authorization = 'oauth2';
      next.token = token;
    }
  }
  return accounts.map((old) => (old === prior ? next : old));
}

function prepare(dir, kind, proof) {
  const io = privateFiles(dir);
  const purpose = purposes[kind];
  assert(Object.hasOwn(purposes, kind));
  const read = (name) => {
    const file = join(dir, name);
    const s = fs.lstatSync(file);
    assert(
      s.isFile() &&
        s.nlink === 1 &&
        !(s.mode & 0o077) &&
        s.uid === process.getuid() &&
        s.size > 0 &&
        s.size <= 16 * 1024 * 1024,
    );
    return fs.readFileSync(file);
  };
  const blob = read('candidate.bin');
  assert(createHash('sha256').update(blob).digest('hex') === proof);
  const candidate = unseal(read('candidate-key'), blob, 'studio/reconnect/v1');
  const k = read(kind + '.key');
  const accounts = unseal(k, read(kind + '.vault'), purpose);
  const next = rotate(kind, accounts, candidate, io.read('providers.json'));
  const [, updated] = seal(next, k, purpose);
  assert.deepEqual(unseal(k, updated, purpose), next);
  fs.writeFileSync(join(dir, kind + '.next'), updated, {
    mode: 0o600,
    flag: 'wx',
    flush: true,
  });
}

if (require.main === module) {
  process.umask(0o077);
  try {
    assert(process.argv.length === 5);
    prepare(...process.argv.slice(2));
    console.log('Cópia preparada. O arquivo ativo permanece intacto.');
  } catch {
    console.error('Preparação recusada.');
    process.exitCode = 1;
  }
}
module.exports = { rotate };
