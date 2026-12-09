'use strict';
const assert = require('assert');
const { test } = require('./harness.js');
const core = require('../src/core.js');
const { MemoryStorage, themis, transportPair } = require('./helpers.js');
const { runOverTransport } = require('../src/transport.js');

const code = (c) => (e) => e instanceof core.MatchError && e.code === c;

test('the first run of a deal is allowed and recorded', () => {
  const l = new core.RunLedger(new MemoryStorage());
  assert.deepStrictEqual(l.status('DEAL-001'), { runs: 0, max: 2, allowed: true, needsRetryConsent: false, refused: false, storageAvailable: true });
  const st = l.begin('DEAL-001');
  assert.strictEqual(st.runs, 1);
});

test('a second run is refused without an agreed retry, and nothing is recorded', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('DEAL-001');
  assert.throws(() => l.begin('DEAL-001'), code('retry-consent'));
  assert.strictEqual(l.runs('DEAL-001'), 1);
  assert.strictEqual(l.status('DEAL-001').needsRetryConsent, true);
});

test('a second run is allowed when both parties agreed a retry', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('DEAL-001');
  assert.strictEqual(l.begin('DEAL-001', { retryAgreed: true }).runs, 2);
});

test('a third run is always refused, even with agreement', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('DEAL-001');
  l.begin('DEAL-001', { retryAgreed: true });
  assert.throws(() => l.begin('DEAL-001', { retryAgreed: true }), code('limit'));
  assert.throws(() => l.begin('DEAL-001'), code('limit'));
  assert.strictEqual(l.runs('DEAL-001'), 2);
  assert.strictEqual(l.status('DEAL-001').refused, true);
  assert.strictEqual(core.MAX_RUNS_PER_DEAL, 2);
});

test('limits are counted per deal reference', () => {
  const l = new core.RunLedger(new MemoryStorage());
  l.begin('DEAL-001');
  l.begin('DEAL-001', { retryAgreed: true });
  assert.strictEqual(l.begin('DEAL-002').runs, 1);
  assert.strictEqual(l.runs('DEAL-001'), 2);
});

test('the count persists across page loads (same storage)', () => {
  const s = new MemoryStorage();
  new core.RunLedger(s).begin('DEAL-001');
  assert.throws(() => new core.RunLedger(s).begin('DEAL-001'), code('retry-consent'));
});

/** The hooks the page (src/ui.js) and the MCP server use: check early, record at COUNT_STEP. */
function pageHooks(ledger, deal, retryAgreed) {
  return {
    beforeFirstIncoming: async () => {
      ledger.assertAllowed(deal, { retryAgreed });
    },
    countRun: async () => {
      ledger.begin(deal, { retryAgreed });
    },
  };
}

/** Run a whole check over the transport interface, counting runs the way the page does. */
async function ledgerRun(storeA, storeB, { deal = 'DEAL-001', secret = 'domain:example.com', retryAgreed = false } = {}) {
  const t = await themis();
  const mk = (role) => new core.Session({ role, dealRef: deal, canonicalSecret: secret, createComparator: t.createComparator });
  const A = mk('initiator');
  const B = mk('responder');
  const la = new core.RunLedger(storeA);
  const lb = new core.RunLedger(storeB);
  la.assertAllowed(deal, { retryAgreed });
  const tp = transportPair();
  return Promise.all([
    runOverTransport(A, tp.a, pageHooks(la, deal, retryAgreed)),
    runOverTransport(B, tp.b, pageHooks(lb, deal, retryAgreed)),
  ]);
}

test('a full check stores only deal references, counts and times, never the entry', async () => {
  const sa = new MemoryStorage();
  const sb = new MemoryStorage();
  assert.deepStrictEqual(await ledgerRun(sa, sb), ['same', 'same']);
  for (const s of [sa, sb]) {
    const dump = s.dump();
    assert.ok(!dump.includes('example'), dump);
    const stored = JSON.parse(s.getItem(core.LEDGER_KEY));
    assert.deepStrictEqual(Object.keys(stored), ['DEAL-001']);
    assert.deepStrictEqual(Object.keys(stored['DEAL-001']).sort(), ['at', 'count']);
    assert.strictEqual(stored['DEAL-001'].count, 1);
  }
  await assert.rejects(ledgerRun(sa, sb), code('retry-consent'));
  assert.deepStrictEqual(await ledgerRun(sa, sb, { retryAgreed: true }), ['same', 'same']);
  await assert.rejects(ledgerRun(sa, sb, { retryAgreed: true }), code('limit'));
});

test('starting a run that never gets a reply does not use up a check', async () => {
  const t = await themis();
  const s = new core.RunLedger(new MemoryStorage());
  const A = new core.Session({ role: 'initiator', dealRef: 'DEAL-001', canonicalSecret: 'domain:example.com', createComparator: t.createComparator });
  const tp = transportPair();
  s.assertAllowed('DEAL-001');
  runOverTransport(A, tp.a, pageHooks(s, 'DEAL-001', false));
  await new Promise((r) => setTimeout(r, 50));
  tp.a.inject('rubbish'); // an invalid paste is not counted either
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(s.runs('DEAL-001'), 0);
  A._destroy();
});

test('unavailable storage is reported, not fatal', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
  const l = new core.RunLedger(broken);
  assert.strictEqual(l.available, false);
  assert.strictEqual(l.status('DEAL-001').storageAvailable, false);
  assert.strictEqual(l.begin('DEAL-001').runs, 0);
  assert.strictEqual(new core.RunLedger(null).available, false);
});

test('corrupted storage is treated as empty without crashing', () => {
  const s = new MemoryStorage();
  s.setItem(core.LEDGER_KEY, '{not json');
  assert.strictEqual(new core.RunLedger(s).runs('DEAL-001'), 0);
  s.setItem(core.LEDGER_KEY, JSON.stringify({ 'DEAL-001': { count: -3 } }));
  assert.strictEqual(new core.RunLedger(s).runs('DEAL-001'), 0);
  s.setItem(core.LEDGER_KEY, '[1,2]');
  assert.strictEqual(new core.RunLedger(s).begin('DEAL-001').runs, 1);
});

test('a stale or replayed block cannot use up the responder\'s run (re-review finding 4.1)', async () => {
  const t = await themis();
  const deal = 'DEAL-050';
  const mk = (role, secret = 'domain:example.com') => new core.Session({ role, dealRef: deal, canonicalSecret: secret, createComparator: t.createComparator });
  // An earlier, complete run between other sessions gives the relay a valid old transcript.
  const oldA = mk('initiator');
  const oldB = mk('responder');
  const old1 = await oldA.start();
  const old2 = await oldB.receive(old1);
  const old3 = await oldA.receive(old2.outgoing);
  await oldB.receive(old3.outgoing);
  // The victim (responder) is fed the stale block 1, then the stale block 3 of the same old run.
  const ledger = new core.RunLedger(new MemoryStorage());
  const B = mk('responder');
  const tp = transportPair();
  const done = runOverTransport(B, tp.b, pageHooks(ledger, deal, false)).then(
    () => 'finished',
    (e) => e.code
  );
  tp.b.inject(old1);
  await new Promise((r) => setTimeout(r, 50));
  assert.strictEqual(B.state, 'waiting', 'the stale block 1 was accepted as a block');
  assert.strictEqual(ledger.runs(deal), 0, 'a stale block 1 must not count the run');
  // (Sending a matching block 3 as well amounts to running the whole check, as someone posing as
  // the other party can; that is counted, and is the documented "denial" limit.)
  B._destroy(); // the user presses "Start over"; the abandoned run never resolves, and is not awaited
  void done;
  // A real run still counts exactly once on each side.
  const storeA = new MemoryStorage();
  const la = new core.RunLedger(storeA);
  assert.deepStrictEqual(await ledgerRun(storeA, ledger.storage, { deal }), ['same', 'same']);
  assert.deepStrictEqual([la.runs(deal), ledger.runs(deal)], [1, 1]);
  // The page and the MCP server record a run only in countRun, never earlier.
  for (const f of ['src/ui.js', 'packages/mcp-local/lib/match.js']) {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8');
    const begins = [...src.matchAll(/ledger\.begin\(/g)].length;
    assert.strictEqual(begins, 1, f);
    assert.match(src, /countRun: async \(\) => \{\s*(this\.)?ledger\.begin\(/, `${f} must record the run in countRun`);
  }
});
