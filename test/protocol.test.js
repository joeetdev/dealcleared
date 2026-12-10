'use strict';
const assert = require('assert');
const { test } = require('./harness.js');
const core = require('../src/core.js');
const { themis, runPair, transportPair } = require('./helpers.js');
const { runOverTransport } = require('../src/transport.js');

const D = 'domain:example.com';
const expectCode = (code) => (e) => e instanceof core.MatchError && e.code === code;

async function pair(secretA = D, secretB = D, deal = 'DEAL-001') {
  const t = await themis();
  return {
    A: new core.Session({ role: 'initiator', dealRef: deal, canonicalSecret: secretA, createComparator: t.createComparator }),
    B: new core.Session({ role: 'responder', dealRef: deal, canonicalSecret: secretB, createComparator: t.createComparator }),
  };
}

/** Re-encode a block with changes, recomputing the check code (an attacker can always do this). */
async function reencode(text, change) {
  const m = await core.decodeMessage(text);
  const next = change(Object.assign({}, m, { payload: new Uint8Array(m.payload) }));
  return core.encodeMessage(next);
}

test('the same secret gives Same on both sides', async () => {
  const r = await runPair({ secretA: D, secretB: D });
  assert.deepStrictEqual([r.a, r.b], ['same', 'same']);
});

test('different secrets give Different on both sides', async () => {
  const r = await runPair({ secretA: D, secretB: 'domain:example.org' });
  assert.deepStrictEqual([r.a, r.b], ['different', 'different']);
});

test('normalisation variants compare as Same (e.g. https://www.Example.com/ and example.com)', async () => {
  const pairs = [
    ['https://www.Example.com/', 'example.com'],
    ['WWW.EXAMPLE.COM', 'http://example.com/path?x=1'],
    ['bücher.example', 'https://www.xn--bcher-kva.example/'],
  ];
  for (const [x, y] of pairs) {
    const a = core.domainSecret(core.normaliseDomain(x).value);
    const b = core.domainSecret(core.normaliseDomain(y).value);
    const r = await runPair({ secretA: a, secretB: b });
    assert.deepStrictEqual([r.a, r.b], ['same', 'same'], `${x} vs ${y}`);
  }
});

test('near-miss domains compare as Different', async () => {
  for (const other of ['example.co', 'examp1e.com', 'shop.example.com', 'example.com.example']) {
    const r = await runPair({ secretA: D, secretB: core.domainSecret(core.normaliseDomain(other).value) });
    assert.deepStrictEqual([r.a, r.b], ['different', 'different'], other);
  }
});

test('different deal references never match, even with the same secret', async () => {
  const t = await themis();
  for (const [d1, d2] of [['DEAL-001', 'DEAL-002'], ['DEAL-001', 'DEAL-0010'], ['A', 'B']]) {
    const A = t.createComparator();
    const B = t.createComparator();
    A.append(core.comparedSecretBytes(d1, D));
    B.append(core.comparedSecretBytes(d2, D));
    const m4 = B.proceed(A.proceed(B.proceed(A.begin())));
    A.proceed(m4);
    assert.strictEqual(A.compareEqual(), false, `${d1} vs ${d2}`);
    assert.strictEqual(B.compareEqual(), false, `${d1} vs ${d2}`);
    A.destroy();
    B.destroy();
  }
});

test('a block for another deal is rejected without spoiling the run', async () => {
  const { A, B } = await pair();
  const { A: X } = await pair(D, D, 'DEAL-999');
  const foreign = await X.start();
  await assert.rejects(B.receive(foreign), expectCode('wrong-deal'));
  const m1 = await A.start();
  const r2 = await B.receive(m1);
  const r3 = await A.receive(r2.outgoing);
  const r4 = await B.receive(r3.outgoing);
  const r5 = await A.receive(r4.outgoing);
  assert.deepStrictEqual([r5.result, r4.result], ['same', 'same']);
});

test('out-of-order blocks are rejected', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  const r2 = await B.receive(m1);
  const r3 = await A.receive(r2.outgoing);
  // Responder already handled step 1; giving it step 1 again (a replay) is out of order.
  await assert.rejects(B.receive(m1), expectCode('order'));
  // A fresh responder must start with step 1, not step 3.
  const { B: B2 } = await pair();
  await assert.rejects(B2.receive(r3.outgoing), expectCode('order'));
  // A fresh initiator that started must get step 2, not step 4.
  const r4 = await B.receive(r3.outgoing);
  const { A: A2 } = await pair();
  await A2.start();
  await assert.rejects(A2.receive(r4.outgoing), expectCode('order'));
});

test('your own block pasted back is rejected', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  await assert.rejects(A.receive(m1), expectCode('own-message'));
  const r2 = await B.receive(m1);
  await assert.rejects(B.receive(r2.outgoing), expectCode('own-message'));
});

test('a block from another run of the same deal is rejected', async () => {
  const one = await pair();
  const two = await pair();
  const m1a = await one.A.start();
  const m1b = await two.A.start();
  const r2a = await one.B.receive(m1a);
  const r2b = await two.B.receive(m1b);
  await assert.rejects(one.A.receive(r2b.outgoing), expectCode('wrong-run'));
  const r3a = await one.A.receive(r2a.outgoing);
  assert.ok(r3a.outgoing);
});

test('copy-paste damage is caught by the check code', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  const parts = m1.split('|');
  const p = parts[5];
  parts[5] = p.slice(0, 10) + (p[10] === 'A' ? 'B' : 'A') + p.slice(11);
  await assert.rejects(B.receive(parts.join('|')), expectCode('checksum'));
  assert.strictEqual(B.state, 'new');
});

/**
 * Run a check, flipping one bit of the payload of one step (with a valid check code).
 * Returns each side's result ('same', 'different' or 'stopped') and check code.
 */
async function tamperedRun(secretA, secretB, step, pos) {
  const { A, B } = await pair(secretA, secretB);
  const flip = async (s, text) =>
    s === step
      ? reencode(text, (m) => {
          m.payload[pos] ^= 0x01;
          return m;
        })
      : text;
  try {
    const r2 = await B.receive(await flip(1, await A.start()));
    const r3 = await A.receive(await flip(2, r2.outgoing));
    const r4 = await B.receive(await flip(3, r3.outgoing));
    await A.receive(await flip(4, r4.outgoing));
  } catch (e) {
    assert.ok(e instanceof core.MatchError && e.code === 'protocol', String(e));
  }
  const out = (S) => (S.state === 'done' ? S.result : 'stopped');
  return { a: out(A), b: out(B), codeA: await A.checkCode(), codeB: await B.checkCode() };
}

test('tampering with any byte of any block never makes different entries look Same', async () => {
  let runs = 0;
  const tally = {};
  for (const step of [1, 2, 3, 4]) {
    for (let pos = 0; pos < core.STEP_PAYLOAD_BYTES[step]; pos++) {
      const { a, b } = await tamperedRun(D, 'domain:example.org', step, pos);
      runs++;
      assert.notStrictEqual(a, 'same', `step ${step} byte ${pos}: initiator reported Same`);
      assert.notStrictEqual(b, 'same', `step ${step} byte ${pos}: responder reported Same`);
      tally[`${a}/${b}`] = (tally[`${a}/${b}`] || 0) + 1;
    }
  }
  assert.strictEqual(runs, 192 + 352 + 256 + 96);
  console.log(`     ${runs} tampered runs with different entries: ${JSON.stringify(tally)}`);
});

test('tampering with equal entries never shows Same on both sides, and the check codes always differ', async () => {
  let runs = 0;
  const tally = {};
  for (const step of [1, 2, 3, 4]) {
    for (let pos = 0; pos < core.STEP_PAYLOAD_BYTES[step]; pos += 3) {
      const r = await tamperedRun(D, D, step, pos);
      runs++;
      assert.ok(!(r.a === 'same' && r.b === 'same'), `step ${step} byte ${pos}: tampering went unnoticed`);
      // Whenever both sides finish (even if both say Different), reading out the check codes exposes it.
      if (r.codeA && r.codeB) assert.notStrictEqual(r.codeA, r.codeB, `step ${step} byte ${pos}: check codes matched`);
      tally[`${r.a}/${r.b}`] = (tally[`${r.a}/${r.b}`] || 0) + 1;
    }
  }
  assert.strictEqual(runs, 64 + 118 + 86 + 32);
  console.log(`     ${runs} tampered runs with equal entries: ${JSON.stringify(tally)}`);
});

test('an honest run gives both sides the same check code', async () => {
  const r = await runPair({ secretA: D, secretB: 'domain:example.net' });
  const a = await r.A.checkCode();
  assert.match(a, /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/);
  assert.strictEqual(core.CHECK_CODE_HEX, 20, 'the check code shows 80 bits');
  assert.strictEqual(a, await r.B.checkCode());
  const again = await runPair({ secretA: D, secretB: D });
  assert.notStrictEqual(await again.A.checkCode(), a, 'codes are per run');
});

test('a relay running two separate sessions is exposed by the check codes', async () => {
  // Mallory sits between A and B (for example, the person passing messages on) and runs one
  // session with each, entering a guess. Even when the guess is right and both see "Same",
  // A and B see different check codes.
  const { A, B: MtoA } = await pair(D, D);
  const { A: MtoB, B } = await pair(D, D);
  const r2 = await MtoA.receive(await A.start());
  const r3 = await A.receive(r2.outgoing);
  const r4 = await MtoA.receive(r3.outgoing);
  const r5 = await A.receive(r4.outgoing);
  const s2 = await B.receive(await MtoB.start());
  const s3 = await MtoB.receive(s2.outgoing);
  const s4 = await B.receive(s3.outgoing);
  await MtoB.receive(s4.outgoing);
  assert.deepStrictEqual([r5.result, s4.result], ['same', 'same']);
  assert.notStrictEqual(await A.checkCode(), await B.checkCode());
});

test('finding R1: the check code is computed over canonical blocks only; text around a block cannot reach it', async () => {
  const { A, B } = await pair(D, D);
  const sent = [];
  // Line-wrapped and spaced blocks (as chat apps do) are read; junk in front is refused by the core.
  const wrap = (b) => '  ' + b.replace(/(.{37})/g, '$1\n ') + '\n\n';
  const deliver = async (to, block) => {
    sent.push(block);
    await assert.rejects(to.receive('XYZZY' + block), expectCode('extra-text'));
    await assert.rejects(to.receive('note: ' + wrap(block)), expectCode('extra-text'));
    return to.receive(wrap(block));
  };
  const r2 = await deliver(B, await A.start());
  const r3 = await deliver(A, r2.outgoing);
  const r4 = await deliver(B, r3.outgoing);
  const r5 = await deliver(A, r4.outgoing);
  assert.deepStrictEqual([r5.result, r4.result], ['same', 'same']);
  // Both transcripts are exactly the four canonical blocks the two sides produced.
  assert.deepStrictEqual(A.transcript, sent);
  assert.deepStrictEqual(B.transcript, sent);
  for (const b of sent) assert.strictEqual(await core.encodeMessage(await core.decodeMessage(b)), b, 'canonical form');
  assert.strictEqual(await A.checkCode(), await B.checkCode());
  // Even a caller that bypasses check() and hands receive() a decodable variant gets the canonical form:
  // receive() re-encodes what it decoded, so the stored entry never depends on the input text.
  const { A: A2, B: B2 } = await pair(D, D);
  const m1 = await A2.start();
  await B2.receive(m1.split('|').join(' |\t'));
  assert.deepStrictEqual(B2.transcript, [m1, B2.transcript[1]]);
  assert.ok(!/\s/.test(B2.transcript.join('')));
});

test('finding R1: a two-session relay that adds text of its choosing to forwarded blocks still shows mismatched codes', async () => {
  // The relay runs one session with A and one with B and forwards blocks with junk it chooses in front,
  // which is how it ground the old 48-bit code into a match. The core refuses the junk outright; even
  // through the friendly layer (extractBlock, as the MCP package and the page use), the junk never
  // reaches the transcript, so no choice of junk changes either code, and the codes differ.
  const viaRelay = (n, b) => core.extractBlock(`relay ${n}: ` + 'Q'.repeat(n) + ' ' + b);
  const { A, B: MtoA } = await pair(D, D);
  const { A: MtoB, B } = await pair(D, D);
  const a1 = await A.start();
  await assert.rejects(MtoA.receive('junk' + a1), expectCode('extra-text'));
  const r2 = await MtoA.receive(viaRelay(1, a1));
  const r3 = await A.receive(viaRelay(2, r2.outgoing));
  const r4 = await MtoA.receive(viaRelay(3, r3.outgoing));
  const r5 = await A.receive(viaRelay(4, r4.outgoing));
  const s2 = await B.receive(viaRelay(5, await MtoB.start()));
  const s3 = await MtoB.receive(viaRelay(6, s2.outgoing));
  const s4 = await B.receive(viaRelay(7, s3.outgoing));
  await MtoB.receive(viaRelay(8, s4.outgoing));
  assert.deepStrictEqual([r5.result, s4.result], ['same', 'same']);
  // Each side's transcript is exactly the canonical blocks of its own session with the relay.
  assert.deepStrictEqual(A.transcript, MtoA.transcript);
  assert.deepStrictEqual(B.transcript, MtoB.transcript);
  for (const t of A.transcript.concat(B.transcript)) assert.ok(t.startsWith('DEALCLEARED|v1|'), 'no relay text in a transcript');
  const codeA = await A.checkCode();
  const codeB = await B.checkCode();
  assert.strictEqual(codeA, await MtoA.checkCode());
  assert.strictEqual(codeB, await MtoB.checkCode());
  assert.notStrictEqual(codeA, codeB);
  assert.match(codeA, /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/);
});

test('finding R1, transport path: junk in front is refused by the core, the run carries on, and both codes match', async () => {
  const { A, B } = await pair(D, D);
  /** @type {any} */
  let tp = null;
  // A relay that first passes each block with text of its own in front, then the block line-wrapped.
  tp = transportPair((step, text) => {
    (step % 2 ? tp.b : tp.a).inject(`Relay ${step}: ` + text);
    return text.replace(/(.{50})/g, '$1\n');
  });
  const [ra, rb] = await Promise.all([runOverTransport(A, tp.a), runOverTransport(B, tp.b)]);
  assert.deepStrictEqual([ra, rb], ['same', 'same']);
  assert.deepStrictEqual([tp.errors.a.length, tp.errors.b.length], [2, 2]);
  for (const m of tp.errors.a.concat(tp.errors.b)) assert.match(m, /other text in front of the block/);
  assert.deepStrictEqual(A.transcript, B.transcript);
  assert.ok(!/\s|Relay/.test(A.transcript.join('')));
  assert.strictEqual(await A.checkCode(), await B.checkCode());
});

test('if both sides choose "I start", the clash is reported clearly', async () => {
  const { A } = await pair();
  const { A: A2 } = await pair();
  await A.start();
  const other = await A2.start();
  await assert.rejects(A.receive(other), expectCode('both-started'));
});

test('a full run over the transport interface, with mistakes pasted along the way', async () => {
  const { A, B } = await pair(D, D);
  const tp = transportPair();
  const counted = { a: 0, b: 0 };
  tp.b.inject('not a block'); // a stray paste before the real first block
  const [ra, rb] = await Promise.all([
    runOverTransport(A, tp.a, { beforeFirstIncoming: async () => counted.a++ }),
    runOverTransport(B, tp.b, { beforeFirstIncoming: async () => counted.b++ }),
  ]);
  assert.deepStrictEqual([ra, rb], ['same', 'same']);
  assert.deepStrictEqual(counted, { a: 1, b: 1 });
  assert.strictEqual(tp.errors.b.length, 1);
  assert.strictEqual(await A.checkCode(), await B.checkCode());
});

test('wrong protocol, wrong version and non-DealCleared text are rejected', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  await assert.rejects(B.receive(m1.replace('|v1|', '|v2|')), expectCode('version'));
  await assert.rejects(B.receive('hello there'), expectCode('not-dealcleared'));
  await assert.rejects(B.receive(''), expectCode('empty'));
});

test('truncated, padded or wrongly sized blocks are rejected', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  await assert.rejects(B.receive(m1.slice(0, -5)), (e) => e.code === 'malformed' || e.code === 'checksum');
  await assert.rejects(B.receive(m1 + '|extra'), expectCode('malformed'));
  const shorter = await reencode(m1, (m) => Object.assign(m, { payload: m.payload.slice(0, 100) }));
  await assert.rejects(B.receive(shorter), expectCode('malformed'));
  const longer = await reencode(m1, (m) => Object.assign(m, { payload: new Uint8Array(300) }));
  await assert.rejects(B.receive(longer), expectCode('malformed'));
  assert.strictEqual(B.state, 'new');
});

test('spaces and line breaks added by a chat app are ignored', async () => {
  const wrap = (s) => s.replace(/(.{37})/g, '$1\n  ');
  const r = await runPair({ secretA: D, secretB: D, tamper: (step, text) => (step % 2 ? wrap(text) : ' ' + text + '\n') });
  assert.deepStrictEqual([r.a, r.b], ['same', 'same']);
});

test('finished and failed runs refuse further blocks; roles are enforced', async () => {
  const r = await runPair({ secretA: D, secretB: D });
  await assert.rejects(r.A.receive(r.blocks[3]), expectCode('state'));
  await assert.rejects(r.B.receive(r.blocks[2]), expectCode('state'));
  const { A, B } = await pair();
  await assert.rejects(B.start(), expectCode('role'));
  await assert.rejects(A.receive(r.blocks[1]), expectCode('state'));
  await A.start();
  await assert.rejects(A.start(), expectCode('state'));
});

test('block sizes do not depend on the length of the secret', async () => {
  const short = await runPair({ secretA: 'domain:a.example', secretB: 'domain:a.example' });
  const long = await runPair({ secretA: 'domain:' + 'a'.repeat(60) + '.example', secretB: 'domain:b.example' });
  const sizes = (r) => r.blocks.map((b) => b.length);
  assert.deepStrictEqual(sizes(short), sizes(long));
  for (const b of long.blocks) assert.ok(!b.includes('aaaa'), 'no plaintext in blocks');
});

test('chat-app prefixes are stripped before the core and refused by it, several blocks are refused, and mistakes get plain messages (walkthrough)', async () => {
  const { A, B } = await pair();
  const m1 = await A.start();
  // "Alex: " or a time in front, as chat apps add when copying: the core refuses it in plain words
  // and nothing changes (finding R1); the friendly layer in front of the core strips it.
  await assert.rejects(B.receive('Alex, 10:42: ' + m1), (e) => e.code === 'extra-text' && /in front of the block/.test(e.message));
  assert.deepStrictEqual([B.state, B.transcript.length], ['new', 0]);
  assert.strictEqual(core.extractBlock('Alex, 10:42: ' + m1), m1);
  assert.throws(() => core.extractBlock('Alex: hello'), expectCode('not-dealcleared'));
  assert.throws(() => core.extractBlock(m1 + '\n' + m1), expectCode('several'));
  const r2 = await B.receive(core.extractBlock('Alex, 10:42: ' + m1));
  assert.ok(r2.outgoing);
  // Two blocks pasted at once are refused, not guessed at.
  await assert.rejects(A.receive(r2.outgoing + '\n' + m1), expectCode('several'));
  const r3 = await A.receive(r2.outgoing);
  // An older block gets a plain message naming the step to paste.
  await assert.rejects(B.receive(m1), (e) => e.code === 'order' && /older block/.test(e.message) && /step 3 of 4/.test(e.message));
  // A first block from a new check (the other side pressed Start over) is named as such.
  const { A: A2 } = await pair();
  await assert.rejects(B.receive(await A2.start()), (e) => e.code === 'new-run' && /Start over/.test(e.message));
  const r4 = await B.receive(r3.outgoing);
  assert.strictEqual((await A.receive(r4.outgoing)).result, 'same');
  // Fingerprints: a prefix is ignored; an empty box gets its own message; no example reference.
  const c = await core.createCommitment('DEAL-001', D);
  assert.strictEqual(core.parseCommitment('Sam: ' + c.line).commitment, c.commitment);
  assert.throws(() => core.parseCommitment('  '), (e) => /Paste the other side/.test(e.message));
  assert.throws(() => core.parseCommitment(c.line.slice(0, -3)), (e) => e.code === 'bad-commitment' && !/DEAL-001|64 characters/.test(e.message));
});
