'use strict';
const assert = require('assert');
const { test } = require('./harness.js');
const core = require('../src/core.js');
const { MemoryStorage, runPair } = require('./helpers.js');

const code = (c) => (e) => e instanceof core.BlindmatchError && e.code === c;

test('the first run of a deal is allowed and recorded', () => {
  const l = new core.RunLedger(new MemoryStorage());
  assert.deepStrictEqual(l.status('SFT-001'), { runs: 0, max: 2, allowed: true, needsRetryConsent: false, refused: false, storageAvailable: true });
  const st = l.begin('SFT-001');
  assert.strictEqual(st.runs, 1);
});

test('a second run is refused without an agreed retry, and nothing is recorded', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('SFT-001');
  assert.throws(() => l.begin('SFT-001'), code('retry-consent'));
  assert.strictEqual(l.runs('SFT-001'), 1);
  assert.strictEqual(l.status('SFT-001').needsRetryConsent, true);
});

test('a second run is allowed when both parties agreed a retry', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('SFT-001');
  assert.strictEqual(l.begin('SFT-001', { retryAgreed: true }).runs, 2);
});

test('a third run is always refused, even with agreement', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('SFT-001');
  l.begin('SFT-001', { retryAgreed: true });
  assert.throws(() => l.begin('SFT-001', { retryAgreed: true }), code('limit'));
  assert.throws(() => l.begin('SFT-001'), code('limit'));
  assert.strictEqual(l.runs('SFT-001'), 2);
  assert.strictEqual(l.status('SFT-001').refused, true);
  assert.strictEqual(core.MAX_RUNS_PER_DEAL, 2);
});

test('limits are counted per deal reference', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('SFT-001');
  l.begin('SFT-001', { retryAgreed: true });
  assert.strictEqual(l.begin('SFT-002').runs, 1);
  assert.strictEqual(l.runs('SFT-001'), 2);
});

test('the count persists across page loads (same storage)', () => {
  const s = new MemoryStorage();
  new core.RunLedger(s).begin('SFT-001');
  assert.throws(() => new core.RunLedger(s).begin('SFT-001'), code('retry-consent'));
});

test('the ledger never stores a secret, only deal references and times', async () => {
  const s = new MemoryStorage();
  const l = new core.RunLedger(s);
  l.begin('SFT-001');
  await runPair({ secretA: 'domain:example.com', secretB: 'domain:example.com' });
  const dump = s.dump();
  assert.ok(!dump.includes('example'), dump);
  const stored = JSON.parse(s.getItem(core.LEDGER_KEY));
  assert.deepStrictEqual(Object.keys(stored), ['SFT-001']);
  assert.deepStrictEqual(Object.keys(stored['SFT-001']).sort(), ['at', 'count']);
});

test('unavailable storage is reported, not fatal', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  const l = new core.RunLedger(broken);
  assert.strictEqual(l.available, false);
  assert.strictEqual(l.status('SFT-001').storageAvailable, false);
  assert.strictEqual(l.begin('SFT-001').runs, 0);
  assert.strictEqual(new core.RunLedger(null).available, false);
});

test('corrupted storage is treated as empty without crashing', () => {
  const s = new MemoryStorage();
  s.setItem(core.LEDGER_KEY, '{not json');
  assert.strictEqual(new core.RunLedger(s).runs('SFT-001'), 0);
  s.setItem(core.LEDGER_KEY, JSON.stringify({ 'SFT-001': { count: -3 } }));
  assert.strictEqual(new core.RunLedger(s).runs('SFT-001'), 0);
  s.setItem(core.LEDGER_KEY, '[1,2]');
  assert.strictEqual(new core.RunLedger(s).begin('SFT-001').runs, 1);
});
