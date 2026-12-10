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
  assert.strictEqual(msg.split('\n')[0], 'DealCleared check. Open dealcleared.com/match, choose "I\'ve received a check" and paste this whole message.');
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
  await assert.rejects(core.parseChatMessage(msg.replace(/(.)(\|chk=)/, (m, ch, rest) => (ch === 'A' ? 'B' : 'A') + rest)), /missing or changed/);
  await assert.rejects(core.parseChatMessage('hello there'), /not a DealCleared message/);
  await assert.rejects(core.parseChatMessage(msg + '\n' + msg), /more than one message/);
  // The list marker rides along when the check compares list choices.
  const fp = await core.schemaFingerprint(core.parseSchema(core.DEFAULT_SCHEMA));
  const lm = await core.parseChatMessage(core.formatChatMessage({ block, commitmentLine: c.line, listFingerprint: fp }));
  assert.strictEqual(lm.listFingerprint, fp);
  A._destroy();
});

test('client simulation F2: text after a message (a signature, a mail footer, a quoted reply) is left out, and the core still gets only the block', async () => {
  const t = await themis();
  const ref = core.generateDealRef();
  const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
  const B = new core.Session({ role: 'responder', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
  const c = await core.createCommitment(ref, D);
  const block = await A.start();
  const msg = core.formatChatMessage({ block, commitmentLine: c.line });
  const quote = (m) => m.split('\n').map((l) => '> ' + l).join('\n');
  const variants = {
    signature: msg + '\n\nKind regards,\nSam Broker\nSent from my iPhone',
    dashes: msg + '\n\n-- \nSam Broker\nAcme Data Ltd | +44 20 0000 0000\nSent from Outlook for iOS',
    glued: msg + 'abcdef0123 Get Outlook for Android',
    'quoted reply below': msg + '\n\nOn Tue, Sam <sam@example.com> wrote:\n' + quote(msg),
    'quoted reply above and text in front': 'Here you go.\n\nOn Tue, Sam wrote:\n> earlier text\n\n' + msg + '\nThanks',
    'only quoted (forwarded)': 'Fwd:\n' + quote(msg) + '\nSent from my iPhone',
  };
  for (const [name, v] of Object.entries(variants)) {
    const p = await core.parseChatMessage(v);
    assert.strictEqual(p.block, block, name);
    assert.strictEqual(p.commitment && p.commitment.commitment, c.commitment, name);
    assert.strictEqual(core.extractBlock(v), block, name + ' (extractBlock)');
  }
  // A block that is itself cut short or altered is still refused as damaged, whatever follows it.
  await assert.rejects(core.parseChatMessage(msg.slice(0, -3) + '\nSent from my iPhone'), /missing or changed/);
  await assert.rejects(core.parseChatMessage(msg.replace(/(.)(\|chk=)/, (m, ch, rest) => (ch === 'A' ? 'B' : 'A') + rest) + '\n-- \nSam'), /missing or changed/);
  // Two current messages, neither quoted, are still refused.
  await assert.rejects(core.parseChatMessage(msg + '\nSent from my iPhone\n' + msg), /more than one message/);
  // The core itself is unchanged: text after the block is refused there, and only the block moves a run on.
  await assert.rejects(B.receive(block + 'SentfrommyiPhone'), (e) => e instanceof core.MatchError && e.code === 'malformed');
  assert.deepStrictEqual([B.state, B.transcript.length], ['new', 0]);
  const r2 = await B.receive((await core.parseChatMessage(variants.signature)).block);
  assert.deepStrictEqual(B.transcript, [block, r2.outgoing]);
  A._destroy();
  B._destroy();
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

test('the page offers every sharing and receiving route and none of them is a network call', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8');
  const page = fs.readFileSync(path.join(ROOT, 'src/page.html'), 'utf8');
  for (const id of ['out-copy', 'out-share', 'out-email', 'out-link', 'out-qr', 'out-file', 'in-msg', 'in-clipboard', 'in-file', 'in-photo', 'in-scan', 'drop']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // The two choices, in the owner's words, and no box for a deal reference.
  assert.match(page, />Start a check<span>/);
  assert.match(page, />I've received a check<span>/);
  assert.ok(!/id="deal/i.test(page));
  // Share is the system share sheet and is shown only where the browser has one.
  assert.match(ui, /show\(\$\('out-share'\), typeof win\.navigator\.share === 'function'\)/);
  // Email is a mailto: address; the only URLs the page hands to the browser are blob: and mailto:.
  assert.match(ui, /'mailto:\?subject=' \+ encodeURIComponent\('DealCleared check: your turn'\)/);
  // A link carries the message after "#" only, and the page takes it out of the address bar and
  // out of the history entry before it does anything else with it.
  assert.match(ui, /const LINK_BASE = 'https:\/\/dealcleared\.com\/match#m=';/);
  assert.match(ui, /win\.history\.replaceState\(null, '', win\.location\.pathname \+ win\.location\.search\);\n\s*return h\.slice/);
  assert.match(ui, /win\.addEventListener\('hashchange', fromAddressBar\)/);
  // The QR code holds that same link.
  assert.match(ui, /qrPath\(encodeQr\(shareLink\(\), \{ ecl: 'L' \}\)\)/);
  // The camera: video only, never sound; read on the device by the vendored reader; stopped when done.
  assert.match(ui, /getUserMedia\(\{ video: \{ facingMode: \{ ideal: 'environment' \} \}, audio: false \}\)/);
  assert.strictEqual((ui.match(/getUserMedia\(/g) || []).length, 1);
  assert.match(ui, /require\('\.\.\/vendor\/jsqr-1\.4\.0\/jsQR\.js'\)/);
  assert.match(ui, /for \(const t of scan\.stream\.getTracks\(\)\) t\.stop\(\);/);
  assert.ok(!/MediaRecorder|captureStream|toDataURL|toBlob/.test(ui), 'no picture is ever recorded or exported');
  // Everything brought in goes through one function, and nothing untrusted is ever written as markup.
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function/.test(ui));
  assert.strictEqual((ui.match(/core\.parseIncoming\(/g) || []).length, 2, 'the one way in, and the camera asking whether a code is ours');
  assert.ok(!/parseChatMessage\((?!text\))/.test(ui), 'the page reads messages only through parseIncoming or a decoded link');
});

test('a share link carries exactly the message, packed small, and is read strictly', async () => {
  const t = await themis();
  const fp = await core.schemaFingerprint(core.parseSchema(core.DEFAULT_SCHEMA));
  for (const ref of [core.generateDealRef(), 'DEAL-001', 'A', 'X'.repeat(64)]) {
    const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
    const B = new core.Session({ role: 'responder', dealRef: ref, canonicalSecret: D, createComparator: t.createComparator });
    const c = await core.createCommitment(ref, D);
    const b1 = await A.start();
    const r2 = await B.receive(b1);
    const r3 = await A.receive(/** @type {string} */ (r2.outgoing));
    const r4 = await B.receive(/** @type {string} */ (r3.outgoing));
    const msgs = [
      core.formatChatMessage({ block: b1, commitmentLine: c.line }),
      core.formatChatMessage({ block: /** @type {string} */ (r2.outgoing), commitmentLine: c.line, listFingerprint: fp }),
      core.formatChatMessage({ block: /** @type {string} */ (r3.outgoing) }),
      core.formatChatMessage({ block: /** @type {string} */ (r4.outgoing) }),
    ];
    for (const m of msgs) {
      const f = core.messageToFragment(m);
      assert.match(f, /^[A-Za-z0-9_-]+$/);
      assert.ok(f.length <= core.FRAGMENT_MAX_CHARS, `${f.length}`);
      assert.ok(!f.includes('example') && !Buffer.from(f, 'base64url').toString('latin1').includes('example'), 'never the entry');
      // The link reads back as exactly the message (minus its sentence for people), by the same parser.
      assert.strictEqual(await core.messageFromFragment(f), m.split('\n').slice(1).join('\n'));
      const link = 'https://dealcleared.com/match#m=' + f;
      assert.deepStrictEqual(await core.parseIncoming(link), await core.parseChatMessage(m));
      assert.deepStrictEqual(await core.parseIncoming('Here it is:\n' + link + '\n'), await core.parseChatMessage(m));
      // Any cut, any extra byte, any flipped bit: refused, or (a bit in the payload) still only a well-formed message.
      const bytes = core.fromBase64Url(f);
      await assert.rejects(core.messageFromFragment(core.toBase64Url(bytes.subarray(0, bytes.length - 1))), (e) => e.code === 'bad-link');
      await assert.rejects(core.messageFromFragment(core.toBase64Url(Uint8Array.from([...bytes, 0]))), (e) => e.code === 'bad-link');
      for (const i of [0, 1]) {
        const x = Uint8Array.from(bytes);
        x[i] ^= 0x80;
        await assert.rejects(core.messageFromFragment(core.toBase64Url(x)), (e) => e.code === 'bad-link');
      }
    }
    // A generated reference packs into four bytes: the invite link stays short.
    if (/^[A-Z]+-[A-Z]+-[A-Z]+-\d\d$/.test(ref)) {
      assert.strictEqual(core.messageToFragment(msgs[0]).length, 318);
      assert.strictEqual(core.messageToFragment(msgs[3]).length, 147);
      assert.ok(encodeQr('https://dealcleared.com/match#m=' + core.messageToFragment(msgs[1])).version <= 17, 'the longest link fits a modest QR code');
    }
    A._destroy();
    B._destroy();
  }
  assert.throws(() => core.messageToFragment('hello'), (e) => e.code === 'malformed');
});

test('anything brought in is treated as hostile: capped, strict, and refused in plain words', async () => {
  const plain = /^[A-Z][^<>{}|]*\.$/; // a plain sentence: no markup, no block internals
  const refuse = async (/** @type {unknown} */ input, /** @type {string} */ code) => {
    await assert.rejects(core.parseIncoming(input), (e) => e instanceof core.MatchError && e.code === code && plain.test(e.message), `${String(input).slice(0, 40)} -> ${code}`);
  };
  await refuse(undefined, 'empty');
  await refuse({ toString: () => 'x' }, 'empty');
  await refuse('', 'empty');
  await refuse('   \n ', 'empty');
  await refuse('x'.repeat(core.INCOMING_MAX_CHARS + 1), 'too-long');
  await refuse('<img src=x onerror=alert(1)>', 'not-dealcleared');
  await refuse('https://dealcleared.com/match', 'not-dealcleared');
  await refuse('https://dealcleared.com/match#m=', 'bad-link');
  await refuse('https://dealcleared.com/match#m=<script>', 'bad-link');
  await refuse('#m=' + 'A'.repeat(core.FRAGMENT_MAX_CHARS + 1), 'bad-link');
  await refuse('#m=A', 'bad-link');
  await refuse('#m=AQ', 'bad-link');
  await refuse('#m=' + core.toBase64Url(new Uint8Array(238)), 'bad-link'); // format 0
  await refuse('#m=' + core.toBase64Url(Uint8Array.from([1, 0x05, ...new Uint8Array(300)])), 'bad-link'); // step 5
  await refuse('#m=' + core.toBase64Url(Uint8Array.from([1, 0x81, ...new Uint8Array(204)])), 'bad-link'); // unknown flag
  await refuse('#m=' + core.toBase64Url(Uint8Array.from([1, 0x01, ...new Uint8Array(8), 0, 0, 0, 100, ...new Uint8Array(192)])), 'bad-link'); // digits 100
  await refuse('#m=' + core.toBase64Url(Uint8Array.from([1, 0x41, ...new Uint8Array(8), 3, 0x3c, 0x62, 0x3e, ...new Uint8Array(192)])), 'bad-link'); // ref "<b>"
  // A well-formed step 1 link without its sealed fingerprint is a message, and the parser refuses it as incomplete.
  await refuse('#m=' + core.toBase64Url(Uint8Array.from([1, 0x01, ...new Uint8Array(8), 0, 0, 0, 0, ...new Uint8Array(192)])), 'no-commitment');
  // Random bytes of every plausible length: always a MatchError in plain words, never anything else.
  let seen = 0;
  for (let i = 0; i < 300; i++) {
    const junk = new Uint8Array(require('crypto').randomBytes(1 + ((i * 7) % 480)));
    if (i % 3 === 0) junk[0] = 1;
    if (i % 6 === 0) junk[1] = [0x11, 0x12, 0x03, 0x04, 0x31, 0x51][(i / 6) % 6];
    try {
      const m = await core.parseIncoming('#m=' + core.toBase64Url(junk));
      assert.ok(m.step >= 1 && m.step <= 4); // possible only for a well-formed message
    } catch (e) {
      assert.ok(e instanceof core.MatchError && plain.test(e.message), String(e));
      seen++;
    }
  }
  assert.ok(seen >= 290);
});

test('the page shows the person a new check as a new check', () => {
  const ui = fs.readFileSync(path.join(ROOT, 'src/ui.js'), 'utf8');
  assert.match(ui, /`This is a new check: \$\{shown\(\)\}\.`/);
  assert.match(ui, /They want to try check \$\{shown\(\)\} again\. This is the last try\./);
  // Both started: both pages settle it from the two invites alone (the lower run number is used), so
  // exactly one side is offered to switch (client simulation F1).
  assert.match(ui, /if \(m\.runId < must\(s\.runId\)\) \{\n\s+return pasteError\(BOTH_STARTED_SWITCH, 'Answer their check'/);
  assert.match(ui, /return pasteError\(BOTH_STARTED_KEEP, 'Keep my check', clearPaste\);/);
  assert.match(ui, /'You both started a check\. Use theirs: press the button to answer it with the buyer you already entered\.'/);
  assert.match(ui, /'You both started a check\. Keep yours: they will answer your invite, so wait for their reply\.'/);
});
