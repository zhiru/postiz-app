'use strict';

// Run one phase at a time inside a private, isolated operations container.
// No connection strings, content or raw Prisma errors on the command line.
const fs = require('node:fs');
const { join } = require('node:path');
const { capture, reconcile } = require('./transition-data.cjs');
const assert = require('node:assert/strict');

function privateFiles(dir) {
  assert(dir && dir !== '/' && fs.realpathSync(dir) === dir);
  const parent = fs.statSync(dir);
  assert(
    parent.isDirectory() &&
      !(parent.mode & 0o077) &&
      parent.uid === process.getuid(),
  );
  const { O_NOFOLLOW, O_RDONLY } = fs.constants;
  return {
    read(name) {
      const fd = fs.openSync(join(dir, name), O_NOFOLLOW | O_RDONLY);
      try {
        const st = fs.fstatSync(fd);
        assert(
          st.isFile() &&
            st.nlink === 1 &&
            st.uid === process.getuid() &&
            !(st.mode & 0o077) &&
            st.size < 128 * 1024 * 1024,
        );
        return JSON.parse(fs.readFileSync(fd, 'utf8'));
      } finally {
        fs.closeSync(fd);
      }
    },
    write(name, value) {
      fs.writeFileSync(join(dir, name), JSON.stringify(value), {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
    },
  };
}

async function run(args, db) {
  const [command, dir, fingerprint] = args;
  assert(['capture', 'plan', 'apply'].includes(command));
  assert(args.length === (command === 'apply' ? 3 : 2));
  const io = privateFiles(dir);
  if (command === 'capture') {
    const data = await capture(db, io.read('scope.json'));
    io.write('snapshot.json', data);
    return {
      captured: data.posts.length,
      digest: require('./transition-data.cjs').digest(data),
    };
  }
  if (command === 'apply') assert(/^[a-f0-9]{64}$/.test(fingerprint));
  const data = io.read('snapshot.json');
  assert.deepEqual(data.spec, io.read('scope.json'));
  const {
    stats,
    links,
    gaps,
    fingerprint: expected,
  } = await reconcile(db, data, fingerprint);
  // An interrupted disk write cannot change the live link map. Repeat the
  // plan to recreate it in a fresh private directory after checking results.
  if (command === 'apply') {
    // Only the index belongs in the gateway's read-only mount.
    if (gaps.length) io.write('missing-media.json', gaps);
    io.write('index.json', links);
  }
  return { command, stats, fingerprint: expected };
}

function database(readOnly) {
  const { PrismaPg } = require('@prisma/adapter-pg');
  const { PrismaClient } = require(
    process.cwd() +
      '/apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/generated/client',
  );
  assert(process.env.DATABASE_URL);
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 10000,
      options: readOnly ? '-c default_transaction_read_only=on' : undefined,
    }),
    log: [],
  });
}

if (require.main === module) {
  process.umask(0o077);
  const args = process.argv.slice(2);
  const dbRole = args[0] === 'capture' ? 'source' : 'target';
  assert.equal(process.env.MALI_TRANSFER_ROLE, dbRole);
  const client = database(dbRole === 'source' || args[0] === 'plan');
  run(args, client)
    .then((summary) => console.log(JSON.stringify(summary)))
    .catch((e) => {
      console.error(
        /^[a-z-]{4,55}$/.test(e.message) ? e.message : 'transfer-refused',
      );
      process.exitCode = 1;
    })
    .finally(() => client.$disconnect());
}
module.exports = { privateFiles, database, run };
