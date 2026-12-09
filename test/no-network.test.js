'use strict';
/**
 * The page must make no network connections. Three layers of checks:
 *  1. Static: our own code contains no network API at all, and no external URL.
 *  2. Policy: both released pages carry a strict CSP (connect-src 'none', default-src
 *     'none'), whose hashes match exactly the inline script and style.
 *  3. Runtime: each released page's script is executed with every network API replaced by a
 *     trap, two full checks are run, and the traps must record zero calls.
 * The vendored Emscripten loader contains known, unreachable network code paths; their exact
 * counts are pinned so any change is noticed (the file itself is also hash-pinned).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');

const OUR_FILES = [
  'src/core.js', 'src/themis.js', 'src/transport.js', 'src/qr.js', 'src/ui.js', 'src/main.js', 'src/page.html', 'src/style.css',
  'src/themes/index.js', 'src/themes/neutral.js', 'src/themes/ellul.js',
];
const FORBIDDEN = [
  /\bfetch\s*\(/,
  /XMLHttpRequest/,
  /WebSocket/,
  /sendBeacon/,
  /EventSource/,
  /importScripts/,
  /RTCPeerConnection/,
  /\bnew\s+Worker\b/,
  /SharedWorker/,
  /serviceWorker/,
  /WebTransport/,
  /\.src\s*=/,
  /\.href\s*=/,
  /window\.open\s*\(/,
  /location\s*\.\s*(assign|replace|reload|href)/,
  /document\.cookie/,
  /\bpostMessage\s*\(/,
];
const URL_RE = /\b(?:https?|wss?|ftp):\/\/([A-Za-z0-9.-]+)/g;
/** URLs whose host is not a reserved example domain (RFC 2606), e.g. example.com, x.example. */
function externalUrls(text) {
  const out = [];
  for (const m of text.matchAll(URL_RE)) {
    const host = m[1].toLowerCase();
    if (!/(^|\.)example\.(com|net|org)$|\.example$/.test(host)) out.push(m[0]);
  }
  return out;
}

const readText = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const RELEASES = ['dealcleared-match.html', 'dealcleared-match-ellul.html'];

function inlineBlocks(page) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(page);
  const style = /<style>([\s\S]*?)<\/style>/.exec(page);
  const wasm = /<script type="application\/octet-stream" id="libthemis-wasm">([\s\S]*?)<\/script>/.exec(page);
  return { script: script && script[1], style: style && style[1], wasm: wasm && wasm[1] };
}

test('our own code uses no network API', () => {
  // A line may be exempted only with an explicit "offline-ok:" justification; the exemptions are
  // counted so a new one cannot slip in unnoticed.
  const hits = [];
  const exemptions = [];
  for (const f of OUR_FILES) {
    readText(f)
      .split('\n')
      .forEach((line, i) => {
        for (const re of FORBIDDEN) {
          if (!re.test(line)) continue;
          if (/\/\/ offline-ok: /.test(line)) exemptions.push(`${f}:${i + 1}`);
          else hits.push(`${f}:${i + 1}: ${line.trim()}`);
        }
      });
  }
  assert.deepStrictEqual(hits, []);
  // The one exemption: the page hands a blob: URL (a local download) or a mailto: address (the
  // person's own mail app) to a link it clicks; openUrl refuses any other kind of URL.
  assert.strictEqual(exemptions.length, 1, 'expected exactly one exemption (the local download or mailto link): ' + exemptions.join(', '));
  assert.match(readText('src/ui.js'), /if \(!\/\^\(blob:\|mailto:\)\/\.test\(url\)\) throw/);
  // And the scanner itself works:
  assert.ok(FORBIDDEN.some((re) => re.test('navigator.sendBeacon(u)')));
  assert.ok(FORBIDDEN.some((re) => re.test('await fetch (u)')));
});

/**
 * The only addresses our code may contain, each named with its reason. Neither is ever loaded:
 *  - the share link's address, which the page only puts on the clipboard and into a QR code (the
 *    message rides after "#", which browsers never send to a server);
 *  - the SVG namespace, an identifier for document.createElementNS that is never fetched.
 */
const ALLOWED_URLS = { 'src/ui.js': ['https://dealcleared.com', 'http://www.w3.org'] };

test('our own code and page contain no external URL', () => {
  const hits = OUR_FILES.flatMap((f) => externalUrls(readText(f)).map((u) => `${f}: ${u}`));
  assert.deepStrictEqual(hits, Object.entries(ALLOWED_URLS).flatMap(([f, us]) => us.map((u) => `${f}: ${u}`)));
  // Each allowed address appears once, as a named constant.
  assert.strictEqual((readText('src/ui.js').match(/https:\/\/dealcleared\.com/g) || []).length, 1);
  assert.match(readText('src/ui.js'), /const LINK_BASE = 'https:\/\/dealcleared\.com\/match#m=';/);
  assert.match(readText('src/ui.js'), /const SVG_NS = 'http:\/\/www\.w3\.org\/2000\/svg';/);
  assert.deepStrictEqual(externalUrls('see https://www.Example.com/about'), []);
  assert.deepStrictEqual(externalUrls('see https://tracker.invalid/x'), ['https://tracker.invalid']);
});

test('the vendored Themis loader has exactly the known, unreachable network code paths', () => {
  const v = readText('vendor/wasm-themis-0.15.0/libthemis.js');
  const count = (re) => (v.match(re) || []).length;
  assert.deepStrictEqual(
    {
      fetch: count(/\bfetch\(/g),
      xhr: count(/XMLHttpRequest/g),
      websocket: count(/WebSocket/g),
      beacon: count(/sendBeacon/g),
      eventsource: count(/EventSource/g),
      eval: count(/\beval\(/g),
      newFunction: count(/new Function\b/g),
    },
    { fetch: 2, xhr: 8, websocket: 8, beacon: 0, eventsource: 0, eval: 0, newFunction: 0 }
  );
  // The vendored QR reader is pure arithmetic on pixels: no network API of any kind, no eval.
  const q = readText('vendor/jsqr-1.4.0/jsQR.js');
  for (const re of FORBIDDEN) assert.ok(!re.test(q), `jsQR.js matches ${re}`);
  assert.ok(!/\beval\(|new Function\b|\bdocument\b|\bnavigator\b|\blocalStorage\b|setTimeout|require\(/.test(q), 'jsQR.js touches nothing outside itself');
  // Its one address is in a comment (a reference for a line-drawing method) and is never loaded.
  assert.deepStrictEqual(externalUrls(q), ['http://en.wikipedia.org']);
  assert.match(q, /^\/\/ Uses a variant of http:\/\/en\.wikipedia\.org\/wiki\/Bresenham's_line_algorithm$/m);
  for (const f of ['context.js', 'utils.js', 'themis_error.js', 'secure_comparator.js']) {
    const t = readText('vendor/wasm-themis-0.15.0/' + f);
    for (const re of FORBIDDEN.slice(0, 11)) assert.ok(!re.test(t), `${f} matches ${re}`);
  }
});

test('both released pages carry a strict Content-Security-Policy', () => {
  for (const f of RELEASES) checkCsp(readText(f), f);
});

function checkCsp(page, f) {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page);
  assert.ok(m, 'CSP meta tag missing');
  const csp = m[1];
  const d = Object.fromEntries(csp.split(';').map((s) => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepStrictEqual(d['default-src'], ["'none'"]);
  assert.deepStrictEqual(d['connect-src'], ["'none'"]);
  assert.deepStrictEqual(d['form-action'], ["'none'"]);
  assert.deepStrictEqual(d['base-uri'], ["'none'"]);
  assert.deepStrictEqual(d['img-src'], ["'none'"]);
  assert.deepStrictEqual(d['frame-src'], ["'none'"]);
  assert.deepStrictEqual(d['worker-src'], ["'none'"]);
  assert.deepStrictEqual(d['object-src'], ["'none'"]);
  assert.strictEqual(d['script-src'].length, 2);
  assert.match(d['script-src'][0], /^'sha256-[A-Za-z0-9+/]{43}='$/);
  assert.strictEqual(d['script-src'][1], "'wasm-unsafe-eval'");
  // Both themes embed their vendored, hash-pinned font (the neutral Geist from 9 Dec 2026, the Ellul Source Sans 3), and
  // only as a data: URL, which loads nothing from any network; nothing else may use data: or blob:.
  assert.deepStrictEqual(d['font-src'], ['data:'], f);
  const withoutFont = csp.replace(/font-src [^;]+;/, '');
  assert.ok(!/unsafe-inline|'unsafe-eval'|\*|https?:|data:|blob:/.test(withoutFont), csp);
  // CSP must be the first thing in <head> after the charset, before any style or script.
  assert.ok(page.indexOf('Content-Security-Policy') < page.indexOf('<style>'), f);
}

test('CSP hashes match the only inline script and style, in both pages', () => {
  for (const f of RELEASES) checkHashes(readText(f));
});

function checkHashes(page) {
  const { script, style } = inlineBlocks(page);
  const h = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('base64');
  assert.ok(page.includes(`'sha256-${h(script)}'`));
  assert.ok(page.includes(`style-src 'sha256-${h(style)}'`));
  assert.strictEqual((page.match(/<script\b/g) || []).length, 2, 'one code script and one data block only');
  assert.strictEqual((page.match(/<style\b/g) || []).length, 1);
}

test('the page markup references no external resource, in both pages', () => {
  for (const f of RELEASES) {
    const page = readText(f);
    const { script, style, wasm } = inlineBlocks(page);
    const markup = page.replace(script, '').replace(style, '').replace(wasm, '');
    assert.ok(!/\b(src|href|action|srcset|poster|data|xlink:href|style)\s*=/i.test(markup), 'no src/href/action/style attributes');
    assert.ok(!/<(link|img|iframe|object|embed|base|form|audio|video|source|image|use|foreignObject|a)\b/i.test(markup), f);
    assert.deepStrictEqual(externalUrls(markup), []);
    // The only url() in the style is each theme's embedded font, as a data: URL.
    const urls = style.match(/url\([^)]*\)/g) || [];
    assert.strictEqual(urls.length, 1, f);
    for (const u of urls) assert.match(u, /^url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\)$/);
    assert.ok(!/@import/i.test(style));
  }
});

/** Build a sandbox in which every network API is a trap that records calls. */
function trappedSandbox() {
  const calls = [];
  const trap = (name) =>
    function () {
      calls.push(name);
      throw new Error(`network API ${name} called`);
    };
  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    URL,
    atob,
    btoa,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    fetch: trap('fetch'),
    XMLHttpRequest: trap('XMLHttpRequest'),
    WebSocket: trap('WebSocket'),
    EventSource: trap('EventSource'),
    RTCPeerConnection: trap('RTCPeerConnection'),
    Worker: trap('Worker'),
    importScripts: undefined,
    navigator: { sendBeacon: trap('sendBeacon'), userAgent: 'dealcleared-match-test', mediaDevices: { getUserMedia: trap('getUserMedia') }, share: trap('share') },
    localStorage: undefined,
  };
  sandbox.window = sandbox; // look like a browser window to the Emscripten loader
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, calls };
}

async function runReleasedPage(file) {
  const page = readText(file);
  const { script, wasm } = inlineBlocks(page);
  const { sandbox, calls } = trappedSandbox();
  vm.runInContext(script, sandbox, { filename: file });
  const bm = sandbox.dealclearedMatch;
  assert.ok(bm && bm.core && bm.themis, 'page did not expose its modules');
  const bytes = new Uint8Array(Buffer.from(wasm.replace(/\s+/g, ''), 'base64'));
  const t = await bm.themis.loadThemis(bytes);
  const run = async (x, y) => {
    const A = new bm.core.Session({ role: 'initiator', dealRef: 'NET-001', canonicalSecret: x, createComparator: t.createComparator });
    const B = new bm.core.Session({ role: 'responder', dealRef: 'NET-001', canonicalSecret: y, createComparator: t.createComparator });
    const r2 = await B.receive(await A.start());
    const r3 = await A.receive(r2.outgoing);
    const r4 = await B.receive(r3.outgoing);
    const r5 = await A.receive(r4.outgoing);
    return [r5.result, r4.result];
  };
  const same = await run('domain:example.com', 'domain:example.com');
  const diff = await run('domain:example.com', 'domain:example.net');
  // The sharing routes' own code, under the same traps: a reference, a chat message round trip and a QR code.
  const ref = bm.core.generateDealRef();
  const A2 = new bm.core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: 'domain:example.com', createComparator: t.createComparator });
  const cm = await bm.core.createCommitment(ref, 'domain:example.com');
  const msg = bm.core.formatChatMessage({ block: await A2.start(), commitmentLine: cm.line });
  const parsed = await bm.core.parseChatMessage('Alex: ' + msg);
  assert.strictEqual(parsed.step, 1);
  assert.strictEqual(parsed.commitment.commitment, cm.commitment);
  A2._destroy();
  const link = 'https://dealcleared.com/match#m=' + bm.core.messageToFragment(msg);
  assert.strictEqual((await bm.core.parseIncoming(link)).block, parsed.block);
  assert.ok(bm.qr.encodeQr(link).size > 21);
  assert.ok(bm.qr.encodeQr(msg).size > 21);
  const c = await bm.core.createCommitment('NET-001', 'domain:example.com');
  const v = await bm.core.verifyOpening(c.line, bm.core.formatOpening(c));
  return { same, diff, verified: v.valid, calls, sandbox, wasmSha: t.wasmSha256 };
}

test('both released pages run full checks with every network API trapped: zero calls', async () => {
  for (const f of RELEASES) await trappedRun(f);
});

async function trappedRun(f) {
  const r = await runReleasedPage(f);
  assert.deepStrictEqual(r.same, ['same', 'same']);
  assert.deepStrictEqual(r.diff, ['different', 'different']);
  assert.strictEqual(r.verified, true);
  assert.deepStrictEqual(r.calls, [], 'network APIs were called: ' + r.calls.join(', '));
  assert.strictEqual(r.calls.length, 0);
  // The traps are live: calling one is recorded.
  try {
    r.sandbox.fetch('https://example.com/');
  } catch (e) {
    /* expected */
  }
  assert.deepStrictEqual(r.calls, ['fetch']);
}

test('the released page loads the WebAssembly embedded in it, matching the pinned hash', async () => {
  const r = await runReleasedPage(RELEASES[0]);
  const pinned = fs.readFileSync(path.join(ROOT, 'vendor/wasm-themis-0.15.0.sha256'), 'utf8').match(/^([0-9a-f]{64}) {2}libthemis\.wasm$/m)[1];
  assert.strictEqual(r.wasmSha, pinned);
  assert.strictEqual(r.calls.length, 0);
});
