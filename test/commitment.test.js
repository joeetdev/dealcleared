'use strict';
const assert = require('assert');
const crypto = require('crypto');
const { test } = require('./harness.js');
const core = require('../src/core.js');

const DEAL = 'DEAL-001';
const SECRET = 'domain:example.com';

test('a fresh commitment verifies against its opening', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  assert.match(c.line, /^DEALCLEARED-COMMIT-V1\|DEAL-001\|[0-9a-f]{64}$/);
  const r = await core.verifyOpening(c.line, core.formatOpening(c));
  assert.strictEqual(r.valid, true);
  assert.strictEqual(r.secret, SECRET);
});

test('each commitment uses a fresh 32-byte nonce', async () => {
  const a = await core.createCommitment(DEAL, SECRET);
  const b = await core.createCommitment(DEAL, SECRET);
  assert.strictEqual(a.nonceHex.length, 64);
  assert.notStrictEqual(a.nonceHex, b.nonceHex);
  assert.notStrictEqual(a.commitment, b.commitment);
});

test('an opening with a different secret fails', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const tampered = core.formatOpening(Object.assign({}, c, { canonicalSecret: 'domain:example.org' }));
  const r = await core.verifyOpening(c.line, tampered);
  assert.strictEqual(r.valid, false);
});

test('an opening with a changed nonce fails', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const flipped = (c.nonceHex[0] === '0' ? '1' : '0') + c.nonceHex.slice(1);
  const r = await core.verifyOpening(c.line, core.formatOpening(Object.assign({}, c, { nonceHex: flipped })));
  assert.strictEqual(r.valid, false);
});

test('an opening for a different deal fails', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const other = await core.createCommitment('DEAL-002', SECRET);
  const r = await core.verifyOpening(c.line, core.formatOpening(Object.assign({}, other, { nonceHex: c.nonceHex })));
  assert.strictEqual(r.valid, false);
  // Same nonce and secret, but the fingerprint line names another deal:
  const r2 = await core.verifyOpening(core.formatCommitment('DEAL-002', c.commitment), core.formatOpening(c));
  assert.strictEqual(r2.valid, false);
});

test('a tampered fingerprint fails', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const last = c.commitment.slice(-1) === 'a' ? 'b' : 'a';
  const r = await core.verifyOpening(core.formatCommitment(DEAL, c.commitment.slice(0, -1) + last), core.formatOpening(c));
  assert.strictEqual(r.valid, false);
});

test('commitment matches the documented formula, computed independently', async () => {
  const nonce = crypto.randomBytes(32);
  const lp = (b) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    return Buffer.concat([l, b]);
  };
  const expected = crypto
    .createHash('sha256')
    .update(Buffer.concat([lp(Buffer.from('dealcleared-match-commit-v1')), lp(Buffer.from(DEAL)), lp(Buffer.from(SECRET)), lp(nonce)]))
    .digest('hex');
  assert.strictEqual(await core.computeCommitment(DEAL, SECRET, new Uint8Array(nonce)), expected);
  await assert.rejects(core.computeCommitment(DEAL, SECRET, new Uint8Array(31)), (e) => e.code === 'bad-nonce');
});

test('fingerprint lines survive chat line-wrapping and reject malformed input', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const wrapped = c.line.slice(0, 30) + '\n  ' + c.line.slice(30);
  assert.deepStrictEqual(core.parseCommitment(wrapped), { dealRef: DEAL, commitment: c.commitment });
  for (const bad of ['', 'hello', c.line.slice(0, -1), c.line + '0', c.line.replace('V1', 'V2'), 'DEALCLEARED-COMMIT-V1|deal-001|' + c.commitment]) {
    assert.throws(() => core.parseCommitment(bad), (e) => e.code === 'bad-commitment', bad);
  }
});

test('malformed openings are rejected', () => {
  const nonce = 'ab'.repeat(32);
  const bad = [
    '',
    'deal: DEAL-001\nsecret: domain:example.com\nnonce: ' + nonce,
    'DEALCLEARED-OPENING-V1\ndeal: DEAL-001\nsecret: domain:example.com',
    'DEALCLEARED-OPENING-V1\ndeal: DEAL-001\nsecret: domain:example.com\nnonce: 1234',
    'DEALCLEARED-OPENING-V1\ndeal: DEAL-001\ndeal: DEAL-002\nsecret: domain:example.com\nnonce: ' + nonce,
    'DEALCLEARED-OPENING-V1\nrubbish\nnonce: ' + nonce,
  ];
  for (const b of bad) assert.throws(() => core.parseOpening(b), (e) => e.code === 'bad-opening', b);
});

test('opening round-trips, including Windows line endings', async () => {
  const c = await core.createCommitment(DEAL, SECRET);
  const text = core.formatOpening(c).replace(/\n/g, '\r\n');
  const o = core.parseOpening(text);
  assert.deepStrictEqual(o, { dealRef: DEAL, canonicalSecret: SECRET, nonceHex: c.nonceHex, commitment: c.commitment });
  assert.strictEqual((await core.verifyOpening(c.line, text)).valid, true);
});
