'use strict';
/**
 * The one-message-at-a-time flow's core pieces: generated references, chat messages that carry the
 * block and (steps 1 and 2) the sealed fingerprint, a full check driven through chat messages only,
 * and the in-house QR encoder decoded by an independent decoder (jsQR, a development tool only).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('./harness.js');
const core = require('../src/core.js');
const { encodeQr, qrPath } = require('../src/qr.js');
const { themis, MemoryStorage, ROOT } = require('./helpers.js');

const D = 'domain:example.com';

test('a generated reference is three built-in words and two digits, valid and random', () => {
  assert.strictEqual(core.REF_WORDS.length, 256);
  assert.strictEqual(new Set(core.REF_WORDS).size, 256, 'no repeated word');
  for (const w of core.REF_WORDS) assert.match(w, /^[a-z]{2,9}$/);
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const r = core.generateDealRef();
    assert.match(r, /^[A-Z]+-[A-Z]+-[A-Z]+-\d{2}$/);
    const n = core.normaliseDealRef(r);
    assert.ok(n.ok && n.value === r);
    seen.add(r);
  }
  assert.ok(seen.size >= 199, 'references repeat far too often');
  // Deterministic with a given source of bytes, and the digits use rejection sampling (no bias).
  const bytes = [[0, 1, 255], [250], [199]];
  const r = core.generateDealRef((n) => new Uint8Array(/** @type {number[]} */ (bytes.shift()).slice(0, n)));
  assert.strictEqual(r, `${core.REF_WORDS[0]}-${core.REF_WORDS[1]}-${core.REF_WORDS[255]}-99`.toUpperCase());
  assert.strictEqual(core.displayDealRef('MAPLE-RIVER-COBALT-42'), 'maple-river-cobalt-42');
  // The reference comes only from random bytes: the code reads no input for it.
  assert.ok(!/generateDealRef\([^)]*value/.test(fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8')));
});

test('a chat message carries the block and, on steps 1 and 2, the sender\'s fingerprint for the same deal', async () => {
  const t = await themis();
  const ref = core.generateDealRef();
  const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
  const c = await core.createCommitment(ref, D);
  const block = await A.start();
  const msg = core.formatChatMessage({ block, commitmentLine: c.line });
  assert.match(msg.split('\n')[0], /^DealCleared check\. Open dealcleared\.com\/match/);
  // A chat app may wrap lines and put a name in front: still read.
  const wrapped = 'Alex, 10:02: ' + msg.replace(/(.{40})/g, '$1\n');
  const p = await core.parseChatMessage(wrapped);
  assert.deepStrictEqual([p.step, p.dealRef, p.commitment && p.commitment.commitment, p.listFingerprint], [1, ref, c.commitment, null]);
  assert.strictEqual(p.block, block);
  // The entry never appears in a message.
  assert.ok(!msg.includes('example.com'));
  // Without the fingerprint, or with one for another deal, step 1 is refused in plain words.
  await assert.rejects(core.parseChatMessage(block), (e) => e.code === 'no-commitment' && /whole message/.test(e.message));
  const other = await core.createCommitment('OTHER-REF-01', D);
  await assert.rejects(core.parseChatMessage(core.formatChatMessage({ block, commitmentLine: other.line })), /missing or changed/);
  // Damage, junk and two messages at once.
  await assert.rejects(core.parseChatMessage(msg.replace(/.(\|chk=)/, 'A$1')), /missing or changed/);
  await assert.rejects(core.parseChatMessage('hello there'), /not a DealCleared message/);
  await assert.rejects(core.parseChatMessage(msg + '\n' + msg), /more than one message/);
  // The list marker rides along when the check compares list choices.
  const fp = await core.schemaFingerprint(core.parseSchema(core.DEFAULT_SCHEMA));
  const lm = await core.parseChatMessage(core.formatChatMessage({ block, commitmentLine: c.line, listFingerprint: fp }));
  assert.strictEqual(lm.listFingerprint, fp);
  A._destroy();
});

test('a full check through chat messages only gives Same and Different, with matching check codes', async () => {
  const t = await themis();
  for (const [x, y, want] of [[D, D, 'same'], [D, 'domain:example.net', 'different']]) {
    const ref = core.generateDealRef();
    const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: x, createComparator: t.createComparator });
    const B = new core.Session({ role: 'responder', dealRef: ref, canonicalSecret: y, createComparator: t.createComparator });
    const ca = await core.createCommitment(ref, x);
    const cb = await core.createCommitment(ref, y);
    const m1 = await core.parseChatMessage(core.formatChatMessage({ block: await A.start(), commitmentLine: ca.line }));
    const r2 = await B.receive(m1.block);
    const m2 = await core.parseChatMessage(core.formatChatMessage({ block: /** @type {string} */ (r2.outgoing), commitmentLine: cb.line }));
    assert.strictEqual(/** @type {any} */ (m2.commitment).commitment, cb.commitment);
    const r3 = await A.receive(m2.block);
    const m3 = await core.parseChatMessage(core.formatChatMessage({ block: /** @type {string} */ (r3.outgoing) }));
    const r4 = await B.receive(m3.block);
    const m4 = await core.parseChatMessage(core.formatChatMessage({ block: /** @type {string} */ (r4.outgoing) }));
    const r5 = await A.receive(m4.block);
    assert.deepStrictEqual([r5.result, r4.result], [want, want]);
    assert.strictEqual(await A.checkCode(), await B.checkCode());
  }
});

test('the reference is bound into every block: a block of another reference is refused', async () => {
  const t = await themis();
  const A = new core.Session({ role: 'initiator', dealRef: 'MAPLE-RIVER-COBALT-42', canonicalSecret: D, createComparator: t.createComparator });
  const B = new core.Session({ role: 'responder', dealRef: 'OAK-LAKE-STONE-07', canonicalSecret: D, createComparator: t.createComparator });
  const m1 = await A.start();
  assert.match(m1, /\|MAPLE-RIVER-COBALT-42\|/);
  await assert.rejects(B.receive(m1), (e) => e.code === 'wrong-deal');
  // The same entry under two references never compares as equal.
  assert.notDeepStrictEqual(core.comparedSecretBytes('A-B-C-01', D), core.comparedSecretBytes('A-B-C-02', D));
  A._destroy();
  B._destroy();
});

test('the run limit is per reference: two runs of one reference, and a new reference starts afresh', () => {
  const l = new core.RunLedger(new MemoryStorage());
  const ref = core.generateDealRef();
  l.begin(ref);
  assert.throws(() => l.assertAllowed(ref), (e) => e.code === 'retry-consent');
  l.begin(ref, { retryAgreed: true });
  assert.throws(() => l.assertAllowed(ref, { retryAgreed: true }), (e) => e.code === 'limit');
  // A starter can open a new reference; it is a new check the other side sees arrive as a new invite.
  const fresh = core.generateDealRef();
  assert.notStrictEqual(fresh, ref);
  assert.strictEqual(l.status(fresh).runs, 0);
  // Only references and times are stored.
  assert.ok(!/example/.test(JSON.stringify(l._read())));
});

test('the QR encoder round-trips through an independent decoder at every size a message needs', () => {
  const jsQR = require('jsqr');
  const render = (/** @type {{size: number, modules: boolean[][]}} */ q, s = 3) => {
    const n = (q.size + 8) * s;
    const px = new Uint8ClampedArray(n * n * 4).fill(255);
    for (let y = 0; y < q.size; y++) {
      for (let x = 0; x < q.size; x++) {
        if (!q.modules[y][x]) continue;
        for (let dy = 0; dy < s; dy++) {
          for (let dx = 0; dx < s; dx++) {
            const o = (((y + 4) * s + dy) * n + (x + 4) * s + dx) * 4;
            px[o] = px[o + 1] = px[o + 2] = 0;
          }
        }
      }
    }
    return /** @type {any} */ (jsQR)(px, n, n);
  };
  const lens = [1, 17, 100, 271, 500, 700, 900, 1400];
  for (const ecl of /** @type {const} */ (['L', 'M'])) {
    for (const len of lens) {
      const text = Array.from({ length: len }, (_, i) => 'DEALCLEARED|v1-_ab9'[i % 19]).join('');
      const q = encodeQr(text, { ecl });
      assert.strictEqual(q.size, q.version * 4 + 17);
      const r = render(q);
      assert.ok(r, `${ecl} ${len}: not decoded`);
      assert.strictEqual(r.data, text, `${ecl} ${len}`);
    }
  }
  assert.throws(() => encodeQr('x'.repeat(3000)), RangeError);
  const p = qrPath(encodeQr('hello'));
  assert.strictEqual(p.viewBox, '0 0 29 29');
  assert.match(p.d, /^(M\d+ \d+h1v1h-1z)+$/);
});

test('a real step 2 message (the longest) fits a QR code and decodes byte for byte', async () => {
  const jsQR = require('jsqr');
  const t = await themis();
  const ref = 'BRAMBLE-SAPPHIRE-THUNDER-99';
  const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
  const B = new core.Session({ role: 'responder', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
  const r2 = await B.receive(await A.start());
  const fp = await core.schemaFingerprint(core.parseSchema(core.DEFAULT_SCHEMA));
  const msg = core.formatChatMessage({ block: /** @type {string} */ (r2.outgoing), commitmentLine: (await core.createCommitment(ref, D)).line, listFingerprint: fp });
  const q = encodeQr(msg);
  assert.ok(q.version <= 25, `version ${q.version}`);
  const s = 3;
  const n = (q.size + 8) * s;
  const px = new Uint8ClampedArray(n * n * 4).fill(255);
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.modules[y][x]) for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
    const o = (((y + 4) * s + dy) * n + (x + 4) * s + dx) * 4;
    px[o] = px[o + 1] = px[o + 2] = 0;
  }
  const r = /** @type {any} */ (jsQR)(px, n, n);
  assert.strictEqual(r.data, msg);
  assert.strictEqual((await core.parseChatMessage(r.data)).step, 2);
  A._destroy();
  B._destroy();
});

test('the page offers every sharing route and none of them is a network call', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8');
  const page = fs.readFileSync(path.join(ROOT, 'src/page.html'), 'utf8');
  for (const id of ['out-copy', 'out-share', 'out-email', 'out-link', 'out-qr', 'out-file', 'in-clipboard', 'in-file', 'in-scan', 'drop']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // Share is the system share sheet and is hidden where unsupported; scanning only with an on-device detector.
  assert.match(ui, /show\(\$\('out-share'\), typeof win\.navigator\.share === 'function'\)/);
  assert.match(ui, /show\(\$\('in-scan-label'\), typeof Detector === 'function'\)/);
  // Email is a mailto: address; the only URLs the page hands to the browser are blob: and mailto:.
  assert.match(ui, /'mailto:\?subject=' \+ encodeURIComponent\('DealCleared check: your turn'\)/);
  // A link carries the message after "#" only, and the page takes it out of the address bar at once.
  assert.match(ui, /const LINK_BASE = 'https:\/\/dealcleared\.com\/match#m=';/);
  assert.match(ui, /win\.history\.replaceState\(null, '', win\.location\.pathname \+ win\.location\.search\)/);
  // The camera is never opened by the page: a photo is picked with the system picker.
  assert.ok(!/getUserMedia/.test(ui));
});

test('the page shows the person a new check as a new check', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8');
  assert.match(ui, /`This is a new check: \$\{shown\(\)\}\.`/);
  assert.match(ui, /They want to try check \$\{shown\(\)\} again\. This is the last try\./);
  assert.match(ui, /'You both started a check\. Only one of you should\.', 'Use their check instead'/);
});
