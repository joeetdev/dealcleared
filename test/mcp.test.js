'use strict';
/**
 * The local MCP package (packages/mcp-local). Every test spawns real server processes over stdio,
 * as an MCP client would, with the network trap preloaded.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');
const { McpClient, mcpMatch, BIN, TRAP } = require('./mcp-client.js');
const core = require('../src/core.js');
const { themis } = require('./helpers.js');

const PKG = path.join(ROOT, 'packages/mcp-local');

/** Start two initialised servers, run fn, always close them, and require zero network use. */
async function withPair(fn, opts = {}) {
  const A = new McpClient(opts.a);
  const B = new McpClient(opts.b);
  try {
    await A.init();
    await B.init();
    await fn(A, B);
  } finally {
    await A.close();
    await B.close();
  }
  assert.deepStrictEqual(A.trapHits().concat(B.trapHits()), [], 'the MCP server used the network');
  assert.deepStrictEqual(A.stdoutNoise.concat(B.stdoutNoise), [], 'only JSON-RPC may be written to stdout');
  return { A, B };
}

test('MCP: initialize and tools/list expose exactly the six tools, with schemas', async () => {
  await withPair(async (A) => {
    const r = await A.request('tools/list', {});
    const names = r.result.tools.map((t) => t.name);
    assert.deepStrictEqual(names, ['prepare', 'start', 'respond', 'take_block', 'result', 'verify_commitment']);
    for (const t of r.result.tools) {
      assert.strictEqual(t.inputSchema.type, 'object');
      assert.ok(t.description.length > 40, t.name);
    }
    assert.strictEqual((await A.request('ping', {})).result && true, true);
    assert.strictEqual((await A.request('no/such/method', {})).error.code, -32601);
    const unknownArg = await A.call('result', { deal_ref: 'DEAL-001', entry: 'x' });
    assert.ok(unknownArg.isError && /Unknown argument/.test(unknownArg.text));
    // Re-review finding 4.2: malformed requests are answered with an error and never crash the
    // server, so a deal prepared earlier survives them.
    await A.ok('prepare', { deal_ref: 'DEAL-009', entry: 'example.com' });
    assert.strictEqual((await A.request('tools/call', { name: { toString: 1 } })).error.code, -32602);
    assert.strictEqual((await A.request('tools/call', { name: ['prepare'] })).error.code, -32602);
    assert.ok((await A.request('tools/call', null)).error);
    assert.ok((await A.request('tools/call', { name: 'prepare', arguments: 'x' })).error);
    const still = await A.call('result', { deal_ref: 'DEAL-009' });
    assert.ok(still.isError && /no result yet/.test(still.text), 'the server and its deal must still be alive');
  });
});

test('MCP: two local servers complete a match: Same, Different, with matching check codes', async () => {
  await withPair(async (A, B) => {
    const same = await mcpMatch(A, B, { deal: 'DEAL-001', entryA: 'https://www.Example.com/about', entryB: 'example.com' });
    assert.deepStrictEqual([same.ra.result, same.rb.result], ['Same', 'Same']);
    assert.match(same.ra.check_code, /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/);
    assert.strictEqual(same.ra.check_code, same.rb.check_code);
    assert.strictEqual(same.ra.their_fingerprint, same.b.sealed_fingerprint);
    assert.match(same.ra.record, /^DEALCLEARED-RECORD-V1\n/);
    assert.match(same.a.notes.join(' '), /Ignored "\/about"/);
    const diff = await mcpMatch(A, B, { deal: 'DEAL-002', entryA: 'example.com', entryB: 'example.org' });
    assert.deepStrictEqual([diff.ra.result, diff.rb.result], ['Different', 'Different']);
    assert.strictEqual(diff.ra.check_code, diff.rb.check_code);
    // The entry never appears in what the assistant is told to send: only fingerprints and blocks.
    for (const s of diff.steps) if (s.send_this_block) assert.ok(!/example/.test(s.send_this_block));
  });
});

test('MCP: finding R1: text in front of a block cannot change the code, and a two-session relay is exposed', async () => {
  // Honest run, every block passed with a chat-app prefix: the package reads only the block, and the
  // core keeps only its canonical form, so both codes still match.
  await withPair(async (A, B) => {
    const junk = (n, b) => `Alex, 10:4${n}: ` + 'X'.repeat(n * 7) + ' ' + b;
    const pa = await A.ok('prepare', { deal_ref: 'DEAL-050', entry: 'example.com' });
    const pb = await B.ok('prepare', { deal_ref: 'DEAL-050', entry: 'example.com' });
    const s1 = await A.ok('start', { deal_ref: 'DEAL-050', their_commitment: pb.sealed_fingerprint });
    const s2 = await B.ok('respond', { deal_ref: 'DEAL-050', their_commitment: pa.sealed_fingerprint, block: junk(1, s1.send_this_block) });
    const s3 = await A.ok('take_block', { deal_ref: 'DEAL-050', block: junk(2, s2.send_this_block) });
    const s4 = await B.ok('take_block', { deal_ref: 'DEAL-050', block: junk(3, s3.send_this_block) });
    const s5 = await A.ok('take_block', { deal_ref: 'DEAL-050', block: junk(4, s4.send_this_block) });
    assert.ok(s4.finished && s5.finished);
    for (const s of [s2, s3, s4, s5]) assert.ok(!s.rejected, JSON.stringify(s.rejected));
    const [ra, rb] = [await A.ok('result', { deal_ref: 'DEAL-050' }), await B.ok('result', { deal_ref: 'DEAL-050' })];
    assert.deepStrictEqual([ra.result, rb.result], ['Same', 'Same']);
    assert.strictEqual(ra.check_code, rb.check_code);
  });
  // A relay with two sessions of its own (M1 talks to A, M2 talks to B) forwards every block with
  // text of its choosing in front. Both sides see Same; the codes differ.
  const M1 = new McpClient();
  const M2 = new McpClient();
  try {
    await M1.init();
    await M2.init();
    await withPair(async (A, B) => {
      const deal = 'DEAL-051';
      const relay = (n, b) => `fwd ${n} ` + 'Z'.repeat(n * 11) + ': ' + b;
      const [pa, pm1, pm2, pb] = await Promise.all([A, M1, M2, B].map((c) => c.ok('prepare', { deal_ref: deal, entry: 'example.com' })));
      const a1 = await A.ok('start', { deal_ref: deal, their_commitment: pm1.sealed_fingerprint });
      const m2 = await M1.ok('respond', { deal_ref: deal, their_commitment: pa.sealed_fingerprint, block: relay(1, a1.send_this_block) });
      const a3 = await A.ok('take_block', { deal_ref: deal, block: relay(2, m2.send_this_block) });
      const m4 = await M1.ok('take_block', { deal_ref: deal, block: relay(3, a3.send_this_block) });
      await A.ok('take_block', { deal_ref: deal, block: relay(4, m4.send_this_block) });
      const n1 = await M2.ok('start', { deal_ref: deal, their_commitment: pb.sealed_fingerprint });
      const b2 = await B.ok('respond', { deal_ref: deal, their_commitment: pm2.sealed_fingerprint, block: relay(5, n1.send_this_block) });
      const n3 = await M2.ok('take_block', { deal_ref: deal, block: relay(6, b2.send_this_block) });
      const b4 = await B.ok('take_block', { deal_ref: deal, block: relay(7, n3.send_this_block) });
      await M2.ok('take_block', { deal_ref: deal, block: relay(8, b4.send_this_block) });
      const [ra, rm1, rm2, rb] = await Promise.all([A, M1, M2, B].map((c) => c.ok('result', { deal_ref: deal })));
      assert.deepStrictEqual([ra.result, rb.result], ['Same', 'Same']);
      assert.strictEqual(ra.check_code, rm1.check_code, 'A and the relay\'s first session agree');
      assert.strictEqual(rb.check_code, rm2.check_code, 'B and the relay\'s second session agree');
      assert.notStrictEqual(ra.check_code, rb.check_code, 'A and B see different codes');
    });
  } finally {
    await M1.close();
    await M2.close();
  }
  assert.deepStrictEqual(M1.trapHits().concat(M2.trapHits()), []);
});

/**
 * One side of a check done the way the page does it (src/ui.js): whole chat messages from
 * formatChatMessage, read with parseIncoming, only the block passed to the Session.
 */
async function pageSide(role, dealRef, entry) {
  const t = await themis();
  const canonical = core.domainSecret(core.normaliseDomain(entry).value);
  const commitment = await core.createCommitment(dealRef, canonical);
  const session = new core.Session({ role, dealRef, canonicalSecret: canonical, createComparator: t.createComparator });
  return {
    commitment,
    theirs: /** @type {any} */ (null),
    session,
    async start() {
      return core.formatChatMessage({ block: await session.start(), commitmentLine: commitment.line });
    },
    async take(text) {
      const m = await core.parseIncoming(text);
      if (m.commitment) this.theirs = m.commitment.commitment;
      if ((m.step === 1 || m.step === 2) && !this.theirs) throw new Error('page: no fingerprint');
      const r = await session.receive(m.block);
      return r.outgoing ? core.formatChatMessage({ block: r.outgoing, commitmentLine: m.step === 1 ? commitment.line : null }) : null;
    },
  };
}

test('MCP: interoperates with the page: whole page messages in, page-ready messages out, both directions, matching codes', async () => {
  await withPair(async (M) => {
    for (const [deal, mine, theirs, expect] of [
      ['DEAL-060', 'https://www.example.com/', 'example.com', 'Same'],
      ['DEAL-061', 'example.com', 'example.org', 'Different'],
    ]) {
      // The page starts, the MCP server responds; no separate fingerprint is passed: it is in the message.
      const P = await pageSide('initiator', deal, theirs);
      const pm = await M.ok('prepare', { deal_ref: deal, entry: mine });
      const s2 = await M.ok('respond', { deal_ref: deal, block: await P.start() });
      assert.match(s2.send_this_message, /^DealCleared check, my reply\./);
      assert.ok(s2.send_this_message.includes(pm.sealed_fingerprint), 'step 2 carries the MCP side\'s fingerprint');
      const p3 = await P.take(s2.send_this_message);
      assert.strictEqual(P.theirs, core.parseCommitment(pm.sealed_fingerprint).commitment);
      const s4 = await M.ok('take_block', { deal_ref: deal, block: /** @type {string} */ (p3) });
      assert.ok(s4.finished);
      assert.strictEqual(await P.take(s4.send_this_message), null);
      const r = await M.ok('result', { deal_ref: deal });
      assert.strictEqual(r.result, expect);
      assert.strictEqual(r.their_fingerprint, P.commitment.line);
      assert.strictEqual(r.check_code, await P.session.checkCode());
    }
    // The MCP server starts without the page's fingerprint; it arrives in the page's reply.
    const deal = 'DEAL-062';
    const P = await pageSide('responder', deal, 'example.com');
    await M.ok('prepare', { deal_ref: deal, entry: 'www.example.com' });
    const s1 = await M.ok('start', { deal_ref: deal });
    const p2 = await P.take(s1.send_this_message);
    // A reply without the fingerprint is refused before it is used.
    const bare = await M.call('take_block', { deal_ref: deal, block: (await core.parseChatMessage(p2)).block });
    assert.ok(bare.isError && /fingerprint is missing/.test(bare.text), bare.text);
    const s3 = await M.ok('take_block', { deal_ref: deal, block: /** @type {string} */ (p2) });
    const p4 = await P.take(s3.send_this_message);
    const s5 = await M.ok('take_block', { deal_ref: deal, block: /** @type {string} */ (p4) });
    assert.ok(s5.finished);
    const r = await M.ok('result', { deal_ref: deal });
    assert.strictEqual(r.result, 'Same');
    assert.strictEqual(r.their_fingerprint, P.commitment.line);
    assert.strictEqual(r.check_code, await P.session.checkCode());
    // respond with neither a fingerprint nor a page message is refused.
    await M.ok('prepare', { deal_ref: 'DEAL-063', entry: 'example.com' });
    const Q = await pageSide('initiator', 'DEAL-063', 'example.com');
    const noFp = await M.call('respond', { deal_ref: 'DEAL-063', block: (await core.parseChatMessage(await Q.start())).block });
    assert.ok(noFp.isError && /fingerprint is missing/.test(noFp.text), noFp.text);
  });
});

test('MCP: the opening is saved privately on disk and verify_commitment checks it', async () => {
  await withPair(async (A) => {
    const p = await A.ok('prepare', { deal_ref: 'DEAL-010', entry: 'bücher.example' });
    assert.strictEqual(p.you_are_checking, 'bücher.example (xn--bcher-kva.example)');
    assert.ok(p.opening_saved_to.startsWith(A.home));
    const mode = fs.statSync(p.opening_saved_to).mode & 0o777;
    if (process.platform !== 'win32') assert.strictEqual(mode, 0o600);
    const opening = fs.readFileSync(p.opening_saved_to, 'utf8');
    assert.ok(!JSON.stringify(p).includes(opening.split('\n')[3]), 'the nonce is never returned to the assistant');
    const v = await A.ok('verify_commitment', { commitment: p.sealed_fingerprint, opening_path: p.opening_saved_to });
    assert.deepStrictEqual(v, { valid: true, deal_ref: 'DEAL-010', sealed_over: 'bücher.example (xn--bcher-kva.example)' });
    const bad = await A.ok('verify_commitment', { commitment: p.sealed_fingerprint, opening: opening.replace('xn--bcher-kva', 'xn--mnchen-3ya') });
    assert.strictEqual(bad.valid, false);
    const garbage = await A.call('verify_commitment', { commitment: 'nope', opening: 'x' });
    assert.ok(garbage.isError);
  });
});

test('MCP: wrong, damaged and own blocks or fingerprints are refused without ending the run', async () => {
  await withPair(async (A, B) => {
    const pa = await A.ok('prepare', { deal_ref: 'DEAL-020', entry: 'example.com' });
    const pb = await B.ok('prepare', { deal_ref: 'DEAL-020', entry: 'example.com' });
    const own = await A.call('start', { deal_ref: 'DEAL-020', their_commitment: pa.sealed_fingerprint });
    assert.ok(own.isError && /your own/.test(own.text));
    const otherDeal = await A.call('start', { deal_ref: 'DEAL-020', their_commitment: pb.sealed_fingerprint.replace('DEAL-020', 'DEAL-021') });
    assert.ok(otherDeal.isError);
    const s1 = await A.ok('start', { deal_ref: 'DEAL-020', their_commitment: pb.sealed_fingerprint });
    const again = await A.call('start', { deal_ref: 'DEAL-020', their_commitment: pb.sealed_fingerprint });
    assert.ok(again.isError && /in progress/.test(again.text));
    // A garbage first paste is rejected and the responder keeps waiting for step 1.
    const r0 = await B.ok('respond', { deal_ref: 'DEAL-020', their_commitment: pa.sealed_fingerprint, block: 'hello' });
    assert.strictEqual(r0.waiting_for_step, 1);
    assert.strictEqual(r0.rejected.length, 1);
    const s2 = await B.ok('take_block', { deal_ref: 'DEAL-020', block: s1.send_this_block });
    // A damaged block is rejected; the right one then works.
    const damaged = s2.send_this_block.replace(/\|([A-Za-z0-9_-]{20})/, (m, x) => '|' + (x[0] === 'A' ? 'B' : 'A') + x.slice(1));
    const rj = await A.ok('take_block', { deal_ref: 'DEAL-020', block: damaged });
    assert.ok(rj.rejected && rj.rejected.length === 1 && !rj.send_this_block);
    const s3 = await A.ok('take_block', { deal_ref: 'DEAL-020', block: s2.send_this_block });
    const s4 = await B.ok('take_block', { deal_ref: 'DEAL-020', block: s3.send_this_block });
    await A.ok('take_block', { deal_ref: 'DEAL-020', block: s4.send_this_block });
    assert.strictEqual((await A.ok('result', { deal_ref: 'DEAL-020' })).result, 'Same');
    const late = await A.call('take_block', { deal_ref: 'DEAL-020', block: s4.send_this_block });
    assert.ok(late.isError && /already finished/.test(late.text));
  });
});

test('MCP: the run limit is kept on disk: one run, one agreed retry, then refused', async () => {
  const { A, B } = await withPair(async (A, B) => {
    await mcpMatch(A, B, { deal: 'DEAL-030' });
    await assert.rejects(mcpMatch(A, B, { deal: 'DEAL-030' }), /retry/);
  });
  // New processes, same data folders: the count survives a restart.
  await withPair(
    async (A2, B2) => {
      const second = await mcpMatch(A2, B2, { deal: 'DEAL-030', retry: true });
      assert.strictEqual(second.ra.result, 'Same');
      await assert.rejects(mcpMatch(A2, B2, { deal: 'DEAL-030', retry: true }), /already been checked 2 times/);
    },
    { a: { home: A.home }, b: { home: B.home } }
  );
  const stored = fs.readFileSync(path.join(A.home, 'runs.json'), 'utf8');
  assert.ok(!/example/.test(stored), 'the run counter holds no entry');
});

test('MCP: both sides pressing "start" is reported and uses up no run', async () => {
  await withPair(async (A, B) => {
    const pa = await A.ok('prepare', { deal_ref: 'DEAL-040', entry: 'example.com' });
    const pb = await B.ok('prepare', { deal_ref: 'DEAL-040', entry: 'example.com' });
    const a1 = await A.ok('start', { deal_ref: 'DEAL-040', their_commitment: pb.sealed_fingerprint });
    const b1 = await B.ok('start', { deal_ref: 'DEAL-040', their_commitment: pa.sealed_fingerprint });
    const clash = await A.call('take_block', { deal_ref: 'DEAL-040', block: b1.send_this_block });
    assert.ok(clash.isError && /who starts/.test(clash.text), clash.text);
    assert.ok(a1.send_this_block);
    assert.ok(!fs.existsSync(path.join(A.home, 'runs.json')) || !/DEAL-040/.test(fs.readFileSync(path.join(A.home, 'runs.json'), 'utf8')));
  });
});

test('MCP: no network: no networking code, and the trap catches any use', () => {
  // Static: the package's own code names no networking module or API.
  const files = ['bin/dealcleared-match-mcp.js', 'lib/server.js', 'lib/match.js'].map((f) => path.join(PKG, f));
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/require\(['"](node:)?(net|tls|http|https|http2|dgram|dns|child_process|cluster|worker_threads|undici)['"]\)/.test(t), f);
    assert.ok(!/\bfetch\s*\(|WebSocket|XMLHttpRequest|EventSource|sendBeacon|https?:\/\//.test(t), f);
  }
  // Every module the package loads is its own, the core copy, or a safe Node built-in.
  const required = files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]));
  for (const r of required) assert.ok(r.startsWith('.') || ['fs', 'os', 'path'].includes(r), `unexpected require: ${r}`);
  // The trap itself works: a process that does use the network is caught.
  const self = spawnSync(process.execPath, ['--require', TRAP, '-e', '0'], { env: Object.assign({}, process.env, { DCM_TRAP_SELFTEST: '1' }), encoding: 'utf8' });
  assert.deepStrictEqual(self.stderr.split('\n').filter((l) => l.startsWith('NETWORK-TRAP')), ['NETWORK-TRAP fetch', 'NETWORK-TRAP require(https)']);
  assert.ok(fs.existsSync(BIN));
});

test('MCP: the package is dependency-free and its README states what the assistant can see', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) assert.ok(!pkg[k], k);
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.ok(pkg.bin['dealcleared-match-mcp']);
  const readme = fs.readFileSync(path.join(PKG, 'README.md'), 'utf8');
  assert.match(readme, /entry stays on your machine/i);
  assert.match(readme, /visible to your own AI assistant/i);
  assert.match(readme, /dealcleared\.com\/mcp`? never runs a match/i);
  assert.match(readme, /no network/i);
});
