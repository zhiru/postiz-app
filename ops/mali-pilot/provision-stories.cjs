'use strict';
// Offline operator tool. Run alongside the existing reader vault, never
// behind HTTP. Input contains confirmed identifiers only. Direct stdout
// to a private pipe owned by the deployment operator, never to a log.
const fs = require('node:fs');
const { randomBytes, createCipheriv } = require('node:crypto');
const assert = require('node:assert/strict');
function splitAccounts(accounts, policy) {
  const contains = (a, b) =>
    a.org === b.org &&
    a.profile === b.profile &&
    a.channel === b.channel &&
    a.username === b.username &&
    a.provider === 'instagram';
  const real = policy.live.map((row) => {
    const matches = accounts.filter((a) => contains(a, row));
    assert(
      matches.length === 1 &&
        /^[0-9]{5,28}$/.test(matches[0].subject) &&
        matches[0].token,
    );
    assert(
      Array.isArray(row.operators) &&
        row.operators.length &&
        row.operators.every(
          (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,90}$/.test(v),
        ),
    );
    const { org, profile, channel, username, provider, subject, token } =
      matches[0];
    return {
      org,
      profile,
      channel,
      username,
      provider,
      subject,
      token,
      operators: row.operators,
      ...(row.feedOnly === true ? { feedOnly: true } : {}),
    };
  });
  const review = accounts.filter((a) =>
    policy.review.some((x) => contains(a, x)),
  );
  assert(
    review.length === policy.review.length &&
      new Set(review.map((a) => a.channel)).size === review.length,
  );
  assert(
    real.length && new Set(real.map((a) => a.subject)).size === real.length,
  );
  assert(
    real.every(
      (a) =>
        !review.some(
          (b) =>
            a.subject === b.subject ||
            a.channel === b.channel ||
            (a.profile === b.profile && a.username === b.username),
        ),
    ),
  );
  const readable = accounts.filter((a) => !review.includes(a));
  assert(
    !readable.some((a) =>
      review.some(
        (b) =>
          a.channel === b.channel ||
          (a.provider === 'instagram' && a.subject === b.subject),
      ),
    ),
  );
  return [real, readable];
}
function seal(data, key = randomBytes(32), purpose = 'pilot/read/v1') {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const blob = Buffer.concat([
    iv,
    cipher.update(JSON.stringify(data)),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return [key, blob];
}
if (require.main === module) {
  try {
    assert(!process.stdout.isTTY && process.env.PRIVATE_PIPE === '1');
    const { unseal } = require('./connection-reader.cjs');
    const vault = unseal(
      fs.readFileSync('/run/read-key'),
      fs.readFileSync('/run/read-accounts'),
    );
    const policy = JSON.parse(fs.readFileSync(0, 'utf8'));
    const result = splitAccounts(vault, policy).map((rows) => {
      const [k, b] = seal(rows);
      assert.deepEqual(unseal(k, b), rows);
      return [k.toString('base64'), b.toString('base64'), rows.length];
    });
    process.stdout.write(JSON.stringify(result));
  } catch {
    process.exitCode = 1;
  }
}
module.exports = { splitAccounts, seal };
