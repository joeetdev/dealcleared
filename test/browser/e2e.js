#!/usr/bin/env node
'use strict';
/**
 * End-to-end test in real browsers through Playwright. Not part of `npm test`, because it needs a
 * browser. Run with: npm run test:browser
 *
 * For each browser engine, opens the released pages from disk (file://) as two parties and plays
 * full checks through the user interface. Every way of sending and of receiving a message is played
 * as a whole check, twice: in a desktop window 1280px wide with a mouse, and in a phone window 390px
 * wide with touch. The routes: Copy and Paste (the button, the box, and a paste anywhere on the
 * page), the system share sheet (and its absence), Email (the mailto: contents of all four messages),
 * a share link (a new tab, the address bar of the open check, and pasted as text), a QR code (decoded
 * by an independent decoder, read back by the page from a picture, and read by the page from a
 * camera), and a file (opened and dropped). It asserts:
 *   - the expected result (Same / Different) and matching check codes on both sides;
 *   - the step shown ("Step n of 4") at every turn, worked out by the page from what came in;
 *   - zero network requests other than loading the page itself, on every route;
 *   - zero Content-Security-Policy violations and zero page errors;
 *   - the run limit allows one try again and refuses a third run; both-started is resolved;
 *   - hostile, damaged, foreign, replayed and out-of-order input is refused in plain words and
 *     never changes the page; a link never destroys a check that is in progress;
 *   - "Cancel" leaves no entry in the page or its storage;
 *   - both themes lay out without horizontal scrolling at 390px and 1280px, every control has an
 *     accessible name, a whole check can be done by keyboard, and the colours measured in the page
 *     meet WCAG AA in every theme and colour scheme.
 *
 * Environment:
 *   DCM_BROWSERS=chromium,firefox,webkit  engines to run (default: all three). Every engine listed is
 *                                         required: one that cannot start fails the run.
 *   DCM_E2E_SKIP=1                        skip on purpose (exit 0). Without it, a missing Playwright
 *                                         or a missing required browser is a failure (exit 1).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

if (process.env.DCM_E2E_SKIP === '1') {
  console.log('SKIPPED: DCM_E2E_SKIP=1 was set, so the browser test did not run.');
  process.exit(0);
}

let playwright;
try {
  playwright = require('playwright');
} catch (e) {
  console.log('FAILED: Playwright is not installed, so the browser test could not run. Set DCM_E2E_SKIP=1 to skip it on purpose.');
  process.exit(1);
}
const jsQR = require('jsqr');
const core = require('../../src/core.js');
const { encodeQr } = require('../../src/qr.js');
const { themis } = require('../helpers.js');
const { McpClient } = require('../mcp-client.js');

const ROOT = path.resolve(__dirname, '../..');
const NEUTRAL = 'dealcleared-match.html';
const ELLUL = 'dealcleared-match-ellul.html';
const url = (f) => 'file://' + path.join(ROOT, f);
const LINK_BASE = 'https://dealcleared.com/match#m=';

const explicit = process.env.DCM_BROWSERS ? process.env.DCM_BROWSERS.split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENGINES = explicit || ['chromium', 'firefox', 'webkit'];

/** Tests per engine; the run fails unless exactly this many ran and passed in every engine used. */
const EXPECTED_PER_ENGINE = 35;

/**
 * The two sizes every sending and receiving route is played at. The phone is 390px wide with touch
 * (and a mobile browser profile where the engine has one: Firefox has no mobile mode).
 */
const SIZES = (engine) => [
  { id: 'desktop 1280', touch: false, context: { viewport: { width: 1280, height: 900 } } },
  {
    id: 'phone 390 touch',
    touch: true,
    context:
      engine === 'firefox'
        ? { viewport: { width: 390, height: 844 }, hasTouch: true }
        : { ...playwright.devices[engine === 'webkit' ? 'iPhone 15' : 'Pixel 7'], viewport: { width: 390, height: 844 } },
  },
];

let passed = 0;
let failed = 0;
const summary = [];

function newLog() {
  return { requests: [], blocked: new Set(), responses: [], errors: [], dialogs: [] };
}

/**
 * Open a release file as one party.
 * @param {any} browser @param {string} name @param {ReturnType<typeof newLog>} log @param {string} file
 * @param {{touch?: boolean, context?: object}|null} [size] default: desktop 1280
 * @param {{clipboard?: boolean, share?: boolean|null, hash?: string, context?: object, camera?: boolean}} [opts]
 */
async function newParty(browser, name, log, file, size = null, opts = {}) {
  const sz = size || { touch: false, context: { viewport: { width: 1280, height: 900 } } };
  const context = await browser.newContext(Object.assign({ acceptDownloads: true }, sz.context, opts.context || {}));
  if (opts.clipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  if (opts.camera) await context.grantPermissions(['camera']);
  const page = await context.newPage();
  const self = url(file);
  page.on('request', (r) => {
    if (r.url().split('#')[0] !== self) log.requests.push(r);
  });
  page.on('requestfailed', (r) => {
    if (r.failure() && /csp|blocked|content security/i.test(r.failure().errorText)) log.blocked.add(r);
  });
  page.on('response', (r) => {
    if (r.url().split('#')[0] !== self) log.responses.push(`${name}: ${r.status()} ${r.url()}`);
  });
  page.on('websocket', (w) => log.responses.push(`${name}: websocket ${w.url()}`));
  page.on('pageerror', (e) => log.errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => {
    log.dialogs.push(`${d.type()}: ${d.message()}`);
    d.accept();
  });
  page.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(`${name} console: ${m.text()}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = /** @type {any} */ (window);
      (w.__cspViolations = w.__cspViolations || []).push(e.violatedDirective + ' ' + e.blockedURI);
    });
    // Record the URLs the page hands to a link it clicks (mailto: and blob:) instead of following
    // a mailto: address, which would open a mail app.
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      const w = /** @type {any} */ (window);
      (w.__opened = w.__opened || []).push(this.href);
      if (!this.href.startsWith('mailto:')) click.call(this);
    };
  });
  if (opts.share === true) {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'share', {
        configurable: true,
        value: async (/** @type {any} */ d) => {
          /** @type {any} */ (window).__shared = d;
        },
      });
    });
  } else if (opts.share === false) {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: undefined });
    });
  }
  await page.goto(opts.hash ? self + opts.hash : self);
  await page.waitForSelector('#lib-status.ok', { timeout: 30000 });
  /** Press a control the way this party does: a tap on the phone, a click on the desktop. */
  const press = (/** @type {string} */ sel) => (sz.touch ? page.tap(sel) : page.click(sel));
  return { context, page, name, touch: !!sz.touch, press, log, engine: browser.browserType().name() };
}

/** Bring a party's window to the front before acting in it, as a person would. */
async function front(p) {
  await p.page.bringToFront();
  return p;
}

/** The current outgoing message (it sits behind "Show the message"). */
const out = (p) => p.page.evaluate(() => /** @type {HTMLTextAreaElement} */ (document.querySelector('#out-msg')).value);
const visible = (p, sel) => p.page.waitForSelector(`${sel}:not([hidden])`);
const text = (p, sel) => p.page.textContent(sel);
const heading = (p, title) => p.page.waitForFunction((t) => document.querySelector('#h-send').textContent === t && !document.querySelector('#view-send').hidden, title);
const stepShown = (p) => text(p, '#progress-text');
/** The share link of the current outgoing message, worked out by the page's own core. */
const linkOf = (p) =>
  p.page.evaluate((base) => base + /** @type {any} */ (window).dealclearedMatch.core.messageToFragment(/** @type {HTMLTextAreaElement} */ (document.querySelector('#out-msg')).value), LINK_BASE);

/** Type the buyer and confirm it in the read-back. */
async function enter(p, domain) {
  await visible(p, '#view-entry');
  await p.press('#domain');
  await p.page.fill('#domain', domain);
  await p.press('#entry-check');
  await visible(p, '#view-confirm');
  await p.press('#entry-confirm');
}

/** Start a check; returns the invite. */
async function start(p, domain) {
  await front(p);
  await p.press('#go-start');
  assert.strictEqual(await stepShown(p), 'Step 1 of 4: enter the buyer');
  await enter(p, domain);
  await heading(p, 'Send the invite');
  assert.strictEqual(await stepShown(p), 'Step 1 of 4: send the invite');
  return out(p);
}

/** Put a message into the box (it moves on by itself once the whole message is in). */
async function deliver(p, message) {
  await front(p);
  await visible(p, '#view-paste');
  await p.press('#in-msg');
  await p.page.fill('#in-msg', message);
}

/** Receive an invite through the box and answer it; returns the reply. */
async function receive(p, invite, domain) {
  await front(p);
  await p.press('#go-receive');
  assert.strictEqual(await stepShown(p), 'Step 1 of 4: bring in the invite');
  await deliver(p, invite);
  await enter(p, domain);
  await heading(p, 'Send your reply');
  return out(p);
}

/** A notice on screen never covers a control, a field or the QR code (client simulation F6). */
async function assertToastClear(p, label) {
  // Measured as a person sees it: once the page in front has drawn a frame (a page in the background
  // draws none, so anything the page does after a scroll has not happened yet there).
  await p.page.bringToFront();
  await p.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
  const covered = await p.page.evaluate(() => {
    const t = document.getElementById('toast');
    if (!t || t.hidden || t.classList.contains('inline')) return [];
    const r = t.getBoundingClientRect();
    const out = [];
    for (const el of document.querySelectorAll('button, a[href], input, textarea, select, summary, label.button, #out-qr-svg')) {
      if (el.classList.contains('sr-only')) continue;
      const e = el.getBoundingClientRect();
      if (e.width === 0 || e.height === 0 || e.bottom <= 0 || e.top >= window.innerHeight) continue;
      if (e.left < r.right && e.right > r.left && e.top < r.bottom && e.bottom > r.top) out.push(el.id || el.tagName);
    }
    return out;
  });
  assert.deepStrictEqual(covered, [], `${label}: the notice covers a control`);
}

/**
 * A whole check between two parties. `route(from, to, step)` moves each message (default: the box).
 * `openInvite(a)` may instead return the party that opened the invite (a new tab from a link).
 * Asserts the step shown at every turn, that both sides show the same check code, and returns the
 * two results and the responder.
 */
async function check(a, b, { domainA, domainB, route = null, openInvite = null }) {
  const move = route || (async (from, to) => deliver(to, await out(from)));
  await start(a, domainA);
  if (openInvite) {
    b = await openInvite(a);
  } else {
    await front(b);
    await b.press('#go-receive');
    await move(a, b, 1);
  }
  await visible(b, '#view-entry');
  assert.strictEqual(await stepShown(b), 'Step 2 of 4: enter the buyer', 'the page read step 1 from what came in');
  await enter(b, domainB);
  await heading(b, 'Send your reply');
  assert.strictEqual(await stepShown(b), 'Step 2 of 4: send your reply');
  await move(b, a, 2);
  await heading(a, 'Send this back');
  assert.strictEqual(await stepShown(a), 'Step 3 of 4: send this back');
  await assertToastClear(a, 'step 3');
  await move(a, b, 3);
  await visible(b, '#view-result');
  await heading(b, 'Send this last message');
  assert.strictEqual(await stepShown(b), 'Step 4 of 4: send the last message');
  await assertToastClear(b, 'step 4');
  await move(b, a, 4);
  await visible(a, '#view-result');
  await assertToastClear(a, 'result');
  assert.strictEqual(await stepShown(a), 'Step 4 of 4: done');
  const codes = [await text(a, '#check-code'), await text(b, '#check-code')];
  assert.match(codes[0], /^[0-9A-F]{4}(-[0-9A-F]{4}){4}$/, 'an 80-bit check code in five groups');
  assert.strictEqual(codes[0], codes[1], 'both sides must show the same check code');
  return [await text(a, '#result-value'), await text(b, '#result-value'), b];
}

async function t(engine, name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   [${engine}] ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL [${engine}] ${name}\n     ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n     ') : e}`);
  }
}

/** No horizontal scrolling, and every visible control fits inside the viewport. */
async function assertLayout(page, label) {
  const r = await page.evaluate(() => {
    const doc = document.documentElement;
    const o = { scroll: doc.scrollWidth, width: window.innerWidth, overflow: [] };
    for (const el of document.querySelectorAll('input:not(.sr-only), textarea, select, button, label.button, h1, h2, .brand, .readback, section, svg, video, details')) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      if (box.left < -1 || box.right > window.innerWidth + 1) o.overflow.push(`${el.tagName}#${el.id || el.className}: ${box.left}-${box.right}`);
    }
    return o;
  });
  assert.ok(r.scroll <= r.width, `${label}: page scrolls sideways (${r.scroll} > ${r.width})`);
  assert.deepStrictEqual(r.overflow, [], `${label}: elements overflow the viewport`);
}

/** Decode the QR code the page drew, from its SVG path, with an independent decoder. */
async function decodeShownQr(p) {
  const { d, view } = await p.page.evaluate(() => ({
    d: document.querySelector('#out-qr-svg path').getAttribute('d'),
    view: document.querySelector('#out-qr-svg').getAttribute('viewBox'),
  }));
  const n = Number(view.split(' ')[2]);
  const s = 4;
  const w = n * s;
  const px = new Uint8ClampedArray(w * w * 4).fill(255);
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) {
      const o = ((y * s + dy) * w + x * s + dx) * 4;
      px[o] = px[o + 1] = px[o + 2] = 0;
    }
  }
  const r = jsQR(px, w, w);
  assert.ok(r, 'the QR code could not be decoded');
  return r.data;
}

/** Drop a file anywhere on the page (on the body, not on the box). */
async function dropFile(p, name, type, bytes) {
  const dt = await p.page.evaluateHandle(
    ([n, ty, b64]) => {
      const bin = atob(b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const d = new DataTransfer();
      d.items.add(new File([u], n, { type: ty }));
      return d;
    },
    [name, type, Buffer.from(bytes).toString('base64')]
  );
  await p.page.dispatchEvent('body', 'dragover', { dataTransfer: dt });
  await p.page.dispatchEvent('body', 'drop', { dataTransfer: dt });
}

/**
 * Make a party's window the active one, so that it takes the keyboard. Chromium and WebKit treat
 * every test window as active. Firefox's headless build activates a window only when it is opened
 * or clicked, and until then Tab, Enter on a button and a paste do nothing in it; so there the
 * window is clicked once, in its top left corner where there is no control. (A person does this by
 * switching windows.) The click takes the focus off whatever had it.
 */
async function activate(p) {
  await p.page.bringToFront();
  if (p.engine !== 'firefox') return;
  await p.page.evaluate(() => window.scrollTo(0, 0));
  const hit = await p.page.evaluate(() => {
    const el = document.elementFromPoint(2, 2);
    return el ? el.tagName : '';
  });
  assert.match(hit, /^(HTML|BODY|MAIN)$/, 'the corner clicked to activate the window holds no control');
  await p.page.mouse.click(2, 2);
}

/** The one message WebKit logs, and the one violation it reports, when Playwright's screenshot is refused its style element. */
const TOOL_STYLE_REFUSED = "console: Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.";
const TOOL_STYLE_VIOLATION = 'style-src-elem inline';
/** How many times the page's policy refused the screenshot tool's style element (WebKit only), for the summary. */
let toolStylesRefused = 0;

/**
 * A picture of one element as the engine really painted it: what a camera or a screenshot would hold.
 *
 * In WebKit, Playwright's screenshot first adds an empty <style> element to the page, and the page's
 * Content-Security-Policy refuses it (style-src has hashes only). That refusal is the policy working
 * against the test tool, not something the page did. So around each picture this accounts for exactly
 * that: one console message and one style-src-elem violation from this party, no more and nothing
 * else, and takes those two entries out so that the "no errors, no violations" checks stay strict.
 * Chromium and Firefox add no element, and there nothing at all may appear.
 */
async function shoot(p, sel) {
  const violations = () => p.page.evaluate(() => (/** @type {any} */ (window).__cspViolations || []).slice());
  const mine = `${p.name} ${TOOL_STYLE_REFUSED}`;
  const errorsBefore = p.log.errors.filter((e) => e === mine).length;
  const vBefore = await violations();
  const shot = await p.page.locator(sel).screenshot();
  const vAfter = await violations(); // also a round trip: the console message has arrived by now
  const added = vAfter.slice(vBefore.length);
  const logged = p.log.errors.filter((e) => e === mine).length - errorsBefore;
  if (p.engine === 'webkit') {
    assert.deepStrictEqual(added, [TOOL_STYLE_VIOLATION], 'the screenshot tool\'s style element, and only that, was refused');
    assert.strictEqual(logged, 1, 'one console message for the refused style element');
    await p.page.evaluate((n) => {
      /** @type {any} */ (window).__cspViolations.splice(n, 1);
    }, vBefore.length);
    p.log.errors.splice(p.log.errors.lastIndexOf(mine), 1);
    toolStylesRefused++;
  } else {
    assert.deepStrictEqual(added, [], 'taking a picture changes nothing in the page');
    assert.strictEqual(logged, 0);
  }
  return shot;
}

/**
 * A paste anywhere on the page (not in the box).
 *
 * Chromium and WebKit: the clipboard event a real paste makes, built in the page with the text in it.
 * Firefox gives an event built by a script an empty clipboard, whatever it was built with, so there
 * the paste is a real one: the text is copied with the keyboard in a scratch window of the same
 * browser, and Control+V is pressed in the party's window with the focus on `sel`.
 */
async function pasteAnywhere(p, message, sel = 'body') {
  if (p.engine === 'firefox') {
    const scratch = await p.context.newPage();
    await scratch.setContent('<!doctype html><title>scratch</title><textarea id="t"></textarea>');
    await scratch.fill('#t', message);
    await scratch.focus('#t');
    await scratch.keyboard.press('Control+A');
    await scratch.keyboard.press('Control+C');
    await scratch.close();
    await activate(p);
    if (sel !== 'body') await p.page.focus(sel);
    const at = await p.page.evaluate(() => (document.activeElement && document.activeElement.id) || 'body');
    assert.strictEqual(at, sel === 'body' ? 'body' : sel.replace(/^#/, ''), 'the focus is where the paste is meant to land');
    await p.page.keyboard.press('Control+V');
    return;
  }
  await p.page.evaluate(
    ([m, s]) => {
      const d = new DataTransfer();
      d.setData('text/plain', m);
      document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    },
    [message, sel]
  );
}

/**
 * A video file for Chromium's fake camera: a still picture of the QR code of `content`, white
 * border included, in the plain Y4M format.
 */
function qrVideo(content, file) {
  const q = encodeQr(content, { ecl: 'L' });
  const W = 1280;
  const H = 720;
  const s = Math.floor(600 / (q.size + 8));
  const x0 = Math.floor((W - q.size * s) / 2);
  const y0 = Math.floor((H - q.size * s) / 2);
  const Y = Buffer.alloc(W * H, 235);
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) {
    if (!q.modules[y][x]) continue;
    for (let dy = 0; dy < s; dy++) Y.fill(16, (y0 + y * s + dy) * W + x0 + x * s, (y0 + y * s + dy) * W + x0 + (x + 1) * s);
  }
  const UV = Buffer.alloc((W * H) / 2, 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, UV]);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame, frame]));
}

/* ------------------------------------------------------------- contrast */

/**
 * Measure, in the live page, the contrast of every visible piece of text against the background
 * actually painted behind it. Returns the failures (below 4.5:1, or 3:1 for large text).
 */
async function contrastFailures(page) {
  return page.evaluate(() => {
    const parse = (/** @type {string} */ c) => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m) return null;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const lum = (/** @type {{r: number, g: number, b: number}} */ c) => {
      const f = (/** @type {number} */ v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const bgOf = (/** @type {Element|null} */ el) => {
      for (let e = el; e; e = e.parentElement) {
        const c = parse(getComputedStyle(e).backgroundColor);
        if (c && c.a >= 0.99) return c;
        if (c && c.a > 0.01) return null; // a translucent layer: not measured here
      }
      return parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
    };
    const bad = [];
    let measured = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent.trim() || el.closest('script, style, noscript, svg')) continue;
      const box = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (box.width === 0 || box.height === 0 || cs.visibility === 'hidden' || el.closest('[hidden], .sr-only')) continue;
      if (el.closest('button:disabled')) continue; // disabled controls are exempt (WCAG 1.4.3)
      if (el.closest('details:not([open])') && !el.closest('summary')) continue;
      const fg = parse(cs.color);
      const bg = bgOf(el);
      if (!fg || !bg) continue;
      const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (hi + 0.05) / (lo + 0.05);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      measured++;
      if (ratio < (large ? 3 : 4.5)) bad.push(`${el.tagName}#${el.id || el.className} "${n.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}:1`);
    }
    return { bad, measured };
  });
}

/** A small PNG (8-bit grey) of a QR code of `content`, for the page's "QR code from a photo". */
function qrPng(content) {
  const zlib = require('zlib');
  const q = encodeQr(content, { ecl: 'L' });
  const s = 6;
  const n = (q.size + 8) * s;
  const raw = Buffer.alloc((n + 1) * n, 255);
  for (let y = 0; y < n; y++) {
    raw[y * (n + 1)] = 0;
    for (let x = 0; x < n; x++) {
      const my = Math.floor(y / s) - 4;
      const mx = Math.floor(x / s) - 4;
      if (my >= 0 && mx >= 0 && my < q.size && mx < q.size && q.modules[my][mx]) raw[y * (n + 1) + 1 + x] = 0;
    }
  }
  const table = Array.from({ length: 256 }, (_, i) => {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0);
  ihdr.writeUInt32BE(n, 4);
  ihdr[8] = 8; // bit depth; colour type 0 (grey), compression, filter and interlace stay 0
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function runEngine(engine, browser) {
  const log = newLog();
  const escaped = () => log.requests.filter((r) => !log.blocked.has(r)).map((r) => `${r.method()} ${r.url()}`);
  const canClip = engine === 'chromium';
  let parties;
  const T = (name, fn) => t(engine, name, fn);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dcm-e2e-'));
  /** Close parties and check their log: no page error, no dialog, no request. */
  const done = async (l, ...ps) => {
    assert.deepStrictEqual(l.errors, []);
    assert.deepStrictEqual(l.dialogs, [], 'no dialog should have opened');
    assert.strictEqual(l.requests.length, 0, 'no network request: ' + l.requests.map((r) => r.url()).join(', '));
    assert.deepStrictEqual(l.responses, []);
    for (const p of ps) {
      const v = await p.page.evaluate(() => /** @type {any} */ (window).__cspViolations || []);
      assert.deepStrictEqual(v, [], 'no Content-Security-Policy violation');
      await p.context.close();
    }
  };

  await T('the first screen offers two choices only, and nothing technical outside Details', async () => {
    const a = await newParty(browser, 'A', log, NEUTRAL);
    const b = await newParty(browser, 'B', log, NEUTRAL);
    parties = { a, b };
    const buttons = await a.page.$$eval('#view-home button', (els) => els.map((e) => e.textContent.trim()));
    assert.deepStrictEqual(buttons, ['Start a checkI will send the invite', "I've received a checkSomeone sent me an invite"]);
    assert.strictEqual(await a.page.isVisible('#progress'), false);
    assert.strictEqual(await a.page.evaluate(() => /** @type {HTMLDetailsElement} */ (document.querySelector('#details')).open), false);
    const seen = await a.page.evaluate(() => document.body.innerText);
    assert.ok(!/SHA-256|[Ff]ingerprint|DEALCLEARED[|-]|[0-9a-f]{32}|[Ww]asm|run=/.test(seen), 'technical text is visible on the first screen');
    // No deal reference box anywhere: the reference is never typed.
    assert.strictEqual(await a.page.locator('input:not([type]), input[type="text"]').count(), 1, 'the only text box is the buyer');
  });

  await T('same buyer in different spellings gives Same; the reference is generated; the step is shown at every turn', async () => {
    const { a, b } = parties;
    const invite = await start(a, 'https://www.Example.com/');
    assert.match(invite, /^DealCleared check\. Open dealcleared\.com\/match, choose "I've received a check" and paste this whole message\.\n/);
    assert.ok(!/example/i.test(invite), 'the entry never appears in a message');
    const ref = await text(a, '#d-ref');
    assert.match(ref, /^[a-z]+-[a-z]+-[a-z]+-\d{2}$/, 'a generated reference: three words and two digits');
    assert.ok(invite.includes(ref.toUpperCase()));
    await a.page.click('#reset');
    assert.strictEqual(log.dialogs.length, 1, 'cancelling a check in progress asks first');
    log.dialogs.length = 0;
    const [ra, rb] = await check(a, b, { domainA: 'https://www.Example.com/', domainB: ' EXAMPLE.com. ' });
    assert.deepStrictEqual([ra, rb], ['Same', 'Same']);
    // A different check gets a different reference.
    assert.notStrictEqual(await text(a, '#d-ref'), ref);
  });

  await T('the result is shown big with its check code; fingerprints, run counts and hashes sit behind Details', async () => {
    const { a, b } = parties;
    for (const p of [a, b]) {
      await front(p);
      const r = await p.page.evaluate(() => {
        const el = document.querySelector('#result-value');
        const d = /** @type {HTMLDetailsElement} */ (document.querySelector('#details'));
        return { size: parseFloat(getComputedStyle(el).fontSize), open: d.open, seen: document.body.innerText, focus: document.activeElement && document.activeElement.id };
      });
      assert.ok(r.size >= 48, `the result is ${r.size}px`);
      assert.strictEqual(r.open, false);
      assert.ok(/\bSame\b/.test(r.seen) && /Read this code to each other/.test(r.seen));
      assert.ok(!/SHA-256|[Ff]ingerprint|DEALCLEARED[|-]|[0-9a-f]{32}|[Ww]asm|run=|Tries used/.test(r.seen), 'technical text is visible outside Details');
      assert.strictEqual(r.focus, 'result-value', 'the result is announced: it takes the focus');
    }
    assert.strictEqual(await text(a, '#result-explain'), 'You both entered the same buyer.');
    await a.page.click('#codes-differ');
    assert.strictEqual(await text(a, '#codes-warn'), 'Something went wrong. Do not trust this result.');
    assert.strictEqual(await a.page.isVisible('#codes-warn'), true);
    await a.page.click('#codes-match');
    assert.strictEqual(await a.page.isVisible('#codes-warn'), false);
    assert.strictEqual(await a.page.isVisible('#codes-ok'), true);
    assert.strictEqual(
      await text(a, '#codes-ok'),
      'Good. If you compared the codes by phone, or another way the person passing the messages cannot change, the result is genuine.'
    );
    // Details: the facts are there once opened.
    await a.page.click('#details summary');
    assert.match(await text(a, '#my-commit'), /^DEALCLEARED-COMMIT-V1\|[A-Z0-9-]+\|[0-9a-f]{64}$/);
    assert.match(await text(a, '#their-commit'), /^DEALCLEARED-COMMIT-V1\|[A-Z0-9-]+\|[0-9a-f]{64}$/);
    assert.strictEqual(await text(a, '#d-runs'), '1 of 2');
    assert.strictEqual(await text(a, '#d-step'), '4 of 4');
    assert.match(await a.page.innerText('#details'), /WebAssembly SHA-256\s+74b8879f39f07bf84924b5307adf40f054dcfa8ed0679ab37da038a3a00d1988/);
    await a.page.click('#details summary');
  });

  await T('Different, then exactly one Try again on the same reference, then a third run is refused on both sides', async () => {
    const { a, b } = parties;
    for (const p of [a, b]) {
      await front(p);
      await p.page.click('#new-check');
    }
    assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.org' })).slice(0, 2), ['Different', 'Different']);
    assert.strictEqual(await text(a, '#result-explain'), 'You entered different buyers. Nothing else was revealed.');
    const ref = await text(a, '#d-ref');
    assert.strictEqual(await a.page.isVisible('#retry'), true);
    assert.strictEqual(await b.page.isVisible('#retry'), false, 'only the side that started offers Try again');
    await front(a);
    await a.page.click('#retry');
    assert.match(await text(a, '#entry-note'), /^Last try of check /);
    await enter(a, 'example.org');
    await heading(a, 'Send the invite');
    const invite2 = await out(a);
    assert.ok(invite2.includes(ref.toUpperCase()), 'the same reference');
    // B is still on its finished check: the new invite asks before it replaces anything.
    await front(b);
    await pasteAnywhere(b, invite2);
    await visible(b, '#view-link');
    assert.match(await text(b, '#link-text'), /Opening it closes the finished check on this page\.$/);
    assert.strictEqual(await text(b, '#result-value'), 'Different', 'the finished check is still there');
    await b.page.click('#link-use');
    assert.match(await text(b, '#entry-note'), /This is the last try\. Continuing means you agree\.$/);
    await enter(b, 'example.org');
    await heading(b, 'Send your reply');
    await deliver(a, await out(b));
    await heading(a, 'Send this back');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    await deliver(a, await out(b));
    await visible(a, '#view-result');
    assert.strictEqual(await text(a, '#result-value'), 'Same');
    assert.strictEqual(await a.page.isVisible('#retry'), false, 'no third run is offered');
    assert.strictEqual(await text(a, '#done-text'), 'This check is finished.');
    // A third invite of this reference is refused on the receiving side too.
    await front(b);
    await b.page.click('#new-check');
    await b.page.click('#go-receive');
    await deliver(b, invite2);
    assert.strictEqual(await text(b, '#in-error'), 'This check has already been tried twice. Ask them to start a new check.');
    assert.strictEqual(await text(b, '#in-error-action'), 'Back to start');
    const runs = await a.page.evaluate((r) => JSON.parse(localStorage.getItem('dealcleared-match.runs.v1'))[r].count, ref.toUpperCase());
    assert.strictEqual(runs, 2);
    await b.page.click('#in-error-action');
  });

  await T('both started (client simulation F1): both pages settle it the same way, both press the button each is offered, the check finishes, no run is used up', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const ia = await start(a, 'example.com');
    const ib = await start(b, 'example.com');
    // Each brings in the other's invite, as two people who both started would.
    await deliver(a, ib);
    await deliver(b, ia);
    const runOf = (m) => /\|run=([0-9a-f]{16})\|/.exec(m)[1];
    // The check with the lower run number is used: the same rule on both pages, from the two invites alone.
    const [keeper, switcher, keptInvite, droppedInvite] = runOf(ia) < runOf(ib) ? [a, b, ia, ib] : [b, a, ib, ia];
    assert.strictEqual(await text(switcher, '#in-error'), 'You both started a check. Use theirs: press the button to answer it with the buyer you already entered.');
    assert.strictEqual(await text(switcher, '#in-error-action'), 'Answer their check');
    assert.strictEqual(await text(keeper, '#in-error'), 'You both started a check. Keep yours: they will answer your invite, so wait for their reply.');
    assert.strictEqual(await text(keeper, '#in-error-action'), 'Keep my check');
    assert.strictEqual(await out(keeper), keptInvite, 'nothing changes until a button is pressed');
    assert.strictEqual(await out(switcher), droppedInvite);
    // Both press the button they are offered. The keeper's only clears the box: its check stays open.
    await front(keeper);
    await keeper.page.click('#in-error-action');
    assert.strictEqual(await keeper.page.isVisible('#in-error-box'), false);
    assert.strictEqual(await out(keeper), keptInvite);
    assert.strictEqual(await stepShown(keeper), 'Step 1 of 4: send the invite');
    await front(switcher);
    await switcher.page.click('#in-error-action');
    await heading(switcher, 'Send your reply');
    const reply = await out(switcher);
    // A reply to the dropped invite from someone else (as if the other side had switched too, with an
    // older copy of the page) is named for what it is, and changes nothing.
    const d = await newParty(browser, 'D', glog, NEUTRAL);
    const strayReply = await receive(d, droppedInvite, 'example.com');
    await deliver(switcher, strayReply);
    assert.match(await text(switcher, '#in-error'), /^You both switched to the other one's check, so neither check can finish\./);
    assert.strictEqual(await out(switcher), reply);
    // The real exchange finishes.
    await deliver(keeper, reply);
    await heading(keeper, 'Send this back');
    await deliver(switcher, await out(keeper));
    await visible(switcher, '#view-result');
    await deliver(keeper, await out(switcher));
    await visible(keeper, '#view-result');
    assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Same', 'Same']);
    assert.strictEqual(await text(a, '#check-code'), await text(b, '#check-code'));
    // The dropped invite was never counted, and the shared check counted once on each side.
    const ref = (m) => /\|([A-Z0-9-]+)\|run=/.exec(m)[1];
    for (const p of [a, b]) {
      const runs = await p.page.evaluate(() => JSON.parse(localStorage.getItem('dealcleared-match.runs.v1') || '{}'));
      assert.strictEqual(runs[ref(droppedInvite)], undefined);
      assert.strictEqual(runs[ref(keptInvite)].count, 1);
    }
    await done(glog, a, b, d);
  });

  await T('client simulation F2: a signature, a mail footer or a quoted reply after a message is left out, and the check finishes', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const bring = async (p, message) => {
      await deliver(p, message);
      if ((await p.page.isVisible('#view-paste')) && (await p.page.inputValue('#in-msg')) === message) await p.press('#in-submit');
    };
    const quote = (m) => m.split('\n').map((l) => '> ' + l).join('\n');
    const invite = await start(a, 'example.com');
    await front(b);
    await b.press('#go-receive');
    // A cut-off invite is still refused as damaged, signature or not.
    await bring(b, invite.slice(0, -3) + '\n\nSent from my iPhone');
    assert.match(await text(b, '#in-error'), /missing or changed/);
    await b.press('#in-error-action');
    await bring(b, invite + '\n\nKind regards,\nSam Broker\nSent from my iPhone');
    await enter(b, 'https://www.example.com/');
    await heading(b, 'Send your reply');
    const reply = await out(b);
    await bring(a, reply + '\n\n-- \nSam Broker\nAcme Data Ltd | +44 20 0000 0000\nSent from Outlook for iOS');
    await heading(a, 'Send this back');
    await bring(b, 'Here is the next one.\n\n' + (await out(a)) + '\n\nOn Tue, A <a@example.com> wrote:\n' + quote(reply));
    await visible(b, '#view-result');
    await heading(b, 'Send this last message');
    await bring(a, (await out(b)) + '\nGet Outlook for Android');
    await visible(a, '#view-result');
    assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Same', 'Same']);
    assert.strictEqual(await text(a, '#check-code'), await text(b, '#check-code'));
    await done(glog, a, b);
  });

  await T('client simulation F4: the starter opening their own invite in another tab is told so, no try is used, and the real reply still works', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const invite = await start(a, 'example.com');
    const link = await linkOf(a);
    const ref = core.displayDealRef((await core.parseChatMessage(invite)).dealRef);
    // A second tab of the starter's own browser opens the invite's link.
    const self = await a.context.newPage();
    const selfRequests = [];
    self.on('request', (r) => {
      if (r.url().split('#')[0] !== url(NEUTRAL)) selfRequests.push(r.url());
    });
    await self.goto(url(NEUTRAL) + link.slice(link.indexOf('#')));
    await self.waitForSelector('#lib-status.ok', { timeout: 30000 });
    await self.waitForSelector('#view-link:not([hidden])');
    assert.strictEqual(await self.textContent('#h-link'), 'This is your own invite');
    assert.match(await self.textContent('#link-text'), /^You started this check in this browser\. Send it to the other person/);
    assert.strictEqual(await self.isVisible('#link-use'), false);
    // Pasted into "I've received a check" there, it is refused the same way.
    await self.click('#link-dismiss');
    await self.click('#go-receive');
    await self.fill('#in-msg', invite);
    await self.waitForSelector('#in-error-box:not([hidden])');
    assert.strictEqual(await self.textContent('#in-error'), 'This is your own invite. Send it to the other person: they open it on their own device.');
    assert.deepStrictEqual(selfRequests, []);
    await self.close();
    // No try was used, and the real other side's reply moves the check on.
    assert.strictEqual(await a.page.evaluate(() => localStorage.getItem('dealcleared-match.runs.v1')), null);
    const reply = await receive(b, invite, 'example.com');
    await deliver(a, reply);
    await heading(a, 'Send this back');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    await deliver(a, await out(b));
    await visible(a, '#view-result');
    assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Same', 'Same']);
    assert.strictEqual(await text(a, '#d-runs'), '1 of 2');
    // Once the check has a result, nothing about it is kept for recognising invites.
    assert.strictEqual(await a.page.evaluate(() => localStorage.getItem('dealcleared-match.started.v1')), null);
    assert.ok(ref.length > 0);
    await done(glog, a, b);
  });

  await T('client simulation F5 and F9: plain words for a finished check and a refreshed page; a bare trailing slash gives no warning; leaving asks once a buyer is typed', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const leavingAsks = (p) =>
      p.page.evaluate(() => {
        const e = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(e);
        return e.defaultPrevented;
      });
    await front(a);
    assert.strictEqual(await leavingAsks(a), false, 'nothing to lose on the first screen');
    await a.press('#go-start');
    await a.page.fill('#domain', 'example.com/');
    assert.strictEqual(await leavingAsks(a), true, 'a typed buyer would be lost');
    await a.press('#entry-check');
    await visible(a, '#view-confirm');
    assert.strictEqual(await a.page.isVisible('#readback-note'), false, 'a bare trailing slash is not a path: no shared-site warning');
    await a.press('#entry-confirm');
    await heading(a, 'Send the invite');
    const invite = await out(a);
    const reply = await receive(b, invite, 'example.com');
    await deliver(a, reply);
    await heading(a, 'Send this back');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    const last = await out(b);
    await deliver(a, last);
    await visible(a, '#view-result');
    assert.strictEqual(await leavingAsks(a), false, 'nothing to lose once the result is shown');
    // The last message again, on the finished page: it says the check is finished.
    await front(a);
    await pasteAnywhere(a, last);
    await a.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('This check is already finished'));
    // A page refreshed mid-check: the starter brings the reply into "I've received a check".
    const c = await newParty(browser, 'C', glog, NEUTRAL);
    const d = await newParty(browser, 'D', glog, NEUTRAL);
    const invite2 = await start(c, 'example.com');
    const reply2 = await receive(d, invite2, 'example.com');
    await front(c);
    await c.page.reload();
    await c.page.waitForSelector('#lib-status.ok', { timeout: 30000 });
    glog.dialogs.length = 0; // the browser may ask before the reload; that is the point of F9
    await c.press('#go-receive');
    await deliver(c, reply2);
    await visible(c, '#in-error-box');
    assert.strictEqual(
      await text(c, '#in-error'),
      'This is a reply, not an invite. If you started this check, the page that held it was closed or refreshed, so it cannot continue. Start a new check together.'
    );
    assert.strictEqual(await text(c, '#in-error-action'), 'Back to start');
    await done(glog, a, b, c, d);
  });

  await T('wrong messages are refused in plain words: junk, own, used, later, cut off, another check, an earlier try, two at once, too long', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const c = await newParty(browser, 'C', glog, NEUTRAL);
    const err = (p) => text(p, '#in-error');
    const tryIt = async (p, message, want) => {
      await deliver(p, message);
      if (!(await p.page.isVisible('#in-error-box'))) await p.page.click('#in-submit');
      await visible(p, '#in-error-box');
      const got = await err(p);
      if (want instanceof RegExp) assert.match(got, want);
      else assert.strictEqual(got, want);
      assert.strictEqual(await text(p, '#in-error-action'), 'Clear and try again');
      await p.page.click('#in-error-action');
      assert.strictEqual(await p.page.inputValue('#in-msg'), '');
    };
    await front(a);
    await a.page.click('#go-start');
    await a.page.fill('#domain', 'https://social.example/examplebuyer');
    await a.page.click('#entry-check');
    assert.strictEqual(await a.page.getAttribute('#readback-note', 'class'), 'note warn');
    assert.match(await text(a, '#readback-note'), /every buyer on it would count as the Same/);
    await a.page.click('#entry-change');
    await a.page.fill('#domain', 'someone@example.com');
    await a.page.click('#entry-check');
    assert.strictEqual(await a.page.isVisible('#entry-error'), true, 'an email address is refused');
    await enter(a, 'example.com');
    await heading(a, 'Send the invite');
    const invite = await out(a);
    await tryIt(a, 'hello, here it is', 'That is not a DealCleared message. Copy their whole message and paste it again.');
    await tryIt(a, invite, 'That is your own message. Send it to them, then bring in what they send back.');
    await tryIt(a, invite + '\n' + invite, 'That holds more than one message. Paste only their newest message.');
    await tryIt(a, 'x'.repeat(9000), 'That is too long to be a check message. Paste only the message they sent.');
    // B takes the invite; a chat-app name in front does no harm.
    await front(b);
    await b.page.click('#go-receive');
    await tryIt(b, invite.replace(/step=1\/4/, 'step=3/4'), /missing or changed/);
    await deliver(b, 'Alex, 10:02: ' + invite);
    assert.match(await text(b, '#entry-note'), /^This is a new check: [a-z]+-[a-z]+-[a-z]+-\d{2}\.$/);
    await enter(b, 'example.net');
    await heading(b, 'Send your reply');
    const reply = await out(b);
    await tryIt(b, invite, 'You have already used that message. Bring in their newest one.');
    await tryIt(b, reply, 'That is your own message. Send it to them, then bring in what they send back.');
    // A: a cut-off reply, a reply with one character changed, then a message of another check.
    await tryIt(a, reply.slice(0, reply.length - 30), /missing or changed/);
    await tryIt(a, reply.replace(/([A-Za-z0-9_-])(\|chk=)/, (m, ch, rest) => (ch === 'A' ? 'B' : 'A') + rest), /missing or changed/);
    const other = await start(c, 'example.com');
    await front(c);
    await c.page.click('#reset');
    const d2 = await newParty(browser, 'D', glog, NEUTRAL);
    const otherReply = await receive(d2, other, 'example.com');
    await tryIt(a, otherReply, /^This message is for another check \([a-z]+-[a-z]+-[a-z]+-\d{2}\)\. Bring in the message for [a-z-]+\d{2}\.$/);
    // The real reply moves A on; then the same reply again is refused as used, and B refuses a later step.
    await deliver(a, reply);
    await heading(a, 'Send this back');
    const third = await out(a);
    await tryIt(a, reply, 'You have already used that message. Bring in their newest one.');
    // An earlier try of the same check: same reference, another run.
    const th = await themis();
    const refUp = /\|([A-Z0-9-]+)\|run=/.exec(invite)[1];
    const S = new core.Session({ role: 'responder', dealRef: refUp, canonicalSecret: 'domain:example.com', createComparator: th.createComparator });
    const I = new core.Session({ role: 'initiator', dealRef: refUp, canonicalSecret: 'domain:example.com', createComparator: th.createComparator });
    const stale = await I.receive((await S.receive(await I.start())).outgoing);
    const stale4 = await S.receive(stale.outgoing);
    await tryIt(a, core.formatChatMessage({ block: stale4.outgoing }), 'That message is from an earlier try of this check. Bring in their newest message.');
    await tryIt(b, core.formatChatMessage({ block: stale.outgoing }), 'That message is from an earlier try of this check. Bring in their newest message.');
    // After all of that the check still completes, and nothing was counted twice.
    await deliver(b, third);
    await visible(b, '#view-result');
    await deliver(a, await out(b));
    await visible(a, '#view-result');
    assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Different', 'Different']);
    assert.strictEqual(await text(a, '#check-code'), await text(b, '#check-code'));
    assert.deepStrictEqual(glog.dialogs, ['confirm: Stop this check? The other person will have to start again too.']);
    glog.dialogs.length = 0;
    await done(glog, a, b, c, d2);
  });

  await T('hostile input is only ever text: markup, oversized and broken files, pictures and links change nothing', async () => {
    const glog = newLog();
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script><svg onload=alert(3)>';
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const shape = () =>
      b.page.evaluate(() => ({ scripts: document.scripts.length, bad: document.querySelectorAll('img, iframe, object, embed, link, form, a').length, title: document.title }));
    const before = await shape();
    await front(b);
    await b.page.click('#go-receive');
    const refused = async (want) => {
      await visible(b, '#in-error-box');
      assert.strictEqual(await text(b, '#in-error'), want);
      await b.page.click('#in-error-action');
    };
    await b.page.fill('#in-msg', evil);
    await b.page.click('#in-submit');
    await refused('That is not a DealCleared message. Copy their whole message and paste it again.');
    await b.page.fill('#in-msg', `DEALCLEARED|v1|${evil}|run=0000000000000000|step=1/4|AAAA|chk=00000000`);
    await refused('Part of the message is missing or changed. Copy their whole message again and paste it.');
    await pasteAnywhere(b, 'https://dealcleared.com/match#m=' + 'A'.repeat(5000));
    await refused('That link is not complete. Ask them to send the message again.');
    await pasteAnywhere(b, 'https://dealcleared.com/match#m=AQEAAAAAAAAAAAAA');
    await refused('That link is not complete. Ask them to send the message again.');
    // Files: far too large, not a picture, a picture with no QR code, a QR code that is not ours.
    await b.page.setInputFiles('#in-file', { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(1024 * 1024, 0x41) });
    await refused('That file is too large to be a check message.');
    await b.page.setInputFiles('#in-file', { name: 'evil.txt', mimeType: 'text/plain', buffer: Buffer.from(evil) });
    await refused('That is not a DealCleared message. Copy their whole message and paste it again.');
    await b.page.setInputFiles('#in-photo', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from(evil + 'not a picture at all') });
    await refused('That file is not a picture this browser can read. Use a photo or screenshot of the QR code.');
    await b.page.setInputFiles('#in-photo', { name: 'blank.png', mimeType: 'image/png', buffer: await shoot(b, '#in-label') });
    await refused('No QR code was found in that picture. Take it closer and straight on, then try again.');
    await b.page.setInputFiles('#in-photo', { name: 'other.png', mimeType: 'image/png', buffer: qrPng('https://example.com/' + evil) });
    await refused('That is not a DealCleared message. Copy their whole message and paste it again.');
    await dropFile(b, 'evil.png', 'image/png', qrPng('https://dealcleared.com/match#m=' + evil));
    await refused('That link is not complete. Ask them to send the message again.');
    assert.deepStrictEqual(await shape(), before, 'nothing was added to the page');
    // Links that are not messages: the card says so, and the address bar is cleaned every time.
    for (const hash of ['#m=', '#m=%3Cscript%3Ealert(1)%3C/script%3E', '#m=' + 'A'.repeat(5000), '#m=AQEAAAAAAAAAAAAA', '#m=!!!!']) {
      const x = await newParty(browser, 'X', glog, NEUTRAL, null, { hash });
      await visible(x, '#view-link');
      assert.strictEqual(await text(x, '#h-link'), 'This link is not complete');
      assert.strictEqual(await x.page.isVisible('#link-use'), false);
      assert.ok(!(await x.page.evaluate(() => location.href)).includes('#'), 'the fragment is taken out of the address bar');
      await x.page.click('#link-dismiss');
      assert.strictEqual(await x.page.isVisible('#view-home'), true);
      await x.context.close();
    }
    // The page that took all of that still runs a whole check.
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    await front(b);
    await b.page.click('#reset');
    assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.com' })).slice(0, 2), ['Same', 'Same']);
    await done(glog, a, b);
  });

  await T('a link never destroys a check: it is treated as a paste, or it asks first', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL, null, { clipboard: canClip });
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const c = await newParty(browser, 'C', glog, NEUTRAL);
    const hashOf = async (p) => (await linkOf(p)).slice(LINK_BASE.length - 3);
    /** As if the person pasted the link into the address bar of the tab that holds the check. */
    const addressBar = async (p, hash) => {
      await front(p);
      await p.page.evaluate((h) => {
        location.hash = h;
      }, hash);
      await p.page.waitForFunction(() => !location.href.includes('#m='));
    };
    await start(c, 'example.org');
    const foreign = await hashOf(c);
    // While typing the buyer: nothing moves, and what was typed stays.
    await front(a);
    await a.page.click('#go-start');
    await a.page.fill('#domain', 'example.com');
    await addressBar(a, foreign);
    assert.strictEqual(await a.page.isVisible('#view-entry'), true);
    assert.strictEqual(await a.page.inputValue('#domain'), 'example.com');
    assert.match(await text(a, '#toast'), /^Finish this step first\./);
    await a.page.click('#entry-check');
    await a.page.click('#entry-confirm');
    await heading(a, 'Send the invite');
    const invite = await out(a);
    assert.strictEqual(await a.page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    }), true, 'leaving a check in progress asks first');
    // Someone else's invite arrives as a link in this tab: one sentence, one button, nothing lost.
    await addressBar(a, foreign);
    assert.match(await text(a, '#in-error'), /^You both started a check\. (Use theirs|Keep yours): /);
    assert.strictEqual(await out(a), invite, 'the check in progress is untouched');
    await a.page.click('#in-error-box'); // not the button
    // B answers; B's reply opened in a NEW tab cannot continue A's check, and says where to take it.
    const reply = await receive(b, invite, 'example.com');
    const replyHash = await hashOf(b);
    const n = await newParty(browser, 'N', glog, NEUTRAL, null, { hash: replyHash, clipboard: canClip });
    await visible(n, '#view-link');
    assert.strictEqual(await text(n, '#h-link'), 'This message belongs to a check you already have open');
    assert.match(await text(n, '#link-text'), /^It is step 2 of 4 of check [a-z]+-[a-z]+-[a-z]+-\d{2}\. Copy it here, go back to the tab or window where that check is open, and paste it there\./);
    assert.strictEqual(await n.page.isVisible('#link-use'), false);
    assert.strictEqual(await n.page.isVisible('#link-copy'), true);
    assert.ok(!(await n.page.evaluate(() => location.href)).includes('#'));
    if (canClip) {
      await n.page.click('#link-copy');
      await n.page.waitForFunction(() => /^Copied\./.test(document.querySelector('#toast').textContent));
      const copied = await n.page.evaluate(() => navigator.clipboard.readText());
      assert.strictEqual((await core.parseChatMessage(copied)).block, (await core.parseChatMessage(reply)).block);
    }
    await n.page.click('#link-dismiss');
    // The same link in A's own tab is simply the next message.
    await addressBar(a, replyHash);
    await heading(a, 'Send this back');
    assert.strictEqual(await stepShown(a), 'Step 3 of 4: send this back');
    // Mid-check, a new invite by link: it says what opening it would do, and waits.
    await addressBar(a, foreign);
    assert.strictEqual(await text(a, '#in-error'), 'This is a new check from them. Opening it ends the check on this page.');
    assert.strictEqual(await text(a, '#in-error-action'), 'Open the new check');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    await addressBar(a, await hashOf(b));
    await visible(a, '#view-result');
    assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Same', 'Same']);
    assert.strictEqual(await text(a, '#check-code'), await text(b, '#check-code'));
    // A finished check and a new invite: the card asks, "Not now" leaves the result in place.
    await addressBar(a, foreign);
    await visible(a, '#view-link');
    assert.strictEqual(await text(a, '#h-link'), 'You have received a check');
    assert.match(await text(a, '#link-text'), /Opening it closes the finished check on this page\.$/);
    await a.page.click('#link-dismiss');
    assert.strictEqual(await a.page.isVisible('#view-link'), false);
    assert.strictEqual(await text(a, '#result-value'), 'Same');
    assert.strictEqual(await a.page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    }), false);
    await done(glog, a, b, c, n);
  });

  /* ------------------------------------------- every route, at both sizes */

  for (const size of SIZES(engine)) {
    const at = `[${size.id}]`;
    const pair = async (l, optsA = {}, optsB = optsA) => [await newParty(browser, 'A', l, NEUTRAL, size, optsA), await newParty(browser, 'B', l, NEUTRAL, size, optsB)];
    const width = async (p) => assert.strictEqual(await p.page.evaluate(() => window.innerWidth), size.context.viewport.width);

    await T(`${at} Copy and Paste: the Copy button, the Paste button, the box, and a paste anywhere on the page`, async () => {
      const l = newLog();
      const [a, b] = await pair(l, { clipboard: canClip });
      await width(a);
      const route = async (from, to, step) => {
        await front(from);
        const message = await out(from);
        await from.press('#out-copy');
        await from.page.waitForFunction(() => /^(Copied|Select it and copy)$/.test(document.querySelector('#out-copy').textContent));
        if (canClip) {
          assert.strictEqual(await text(from, '#out-copy'), 'Copied');
          assert.strictEqual(await from.page.evaluate(() => navigator.clipboard.readText()), message, 'the clipboard holds exactly the message');
        } else if ((await text(from, '#out-copy')) !== 'Copied') {
          // No clipboard access in this engine's test profile: the message opens, selected, to copy by hand.
          assert.strictEqual(await from.page.evaluate(() => /** @type {HTMLDetailsElement} */ (document.querySelector('#out-raw')).open), true);
        }
        await front(to);
        await visible(to, '#view-paste');
        if (step % 2 === 1 && canClip) {
          await to.page.evaluate((m) => navigator.clipboard.writeText(m), message); // the other person's clipboard
          await to.press('#in-clipboard');
        } else if (step === 2) {
          await pasteAnywhere(to, message); // not in the box: on the page
        } else {
          await deliver(to, message);
        }
      };
      assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'www.example.com', route })).slice(0, 2), ['Same', 'Same']);
      // A paste on the first screen is taken as the invite it is; a paste of a message into the buyer box is not typed in.
      const [c, d] = await pair(l);
      const invite = await start(c, 'example.com');
      await front(d);
      await pasteAnywhere(d, invite);
      await visible(d, '#view-entry');
      assert.match(await text(d, '#entry-note'), /^This is a new check: /);
      await pasteAnywhere(d, invite, '#domain');
      assert.strictEqual(await d.page.inputValue('#domain'), '');
      assert.match(await text(d, '#toast'), /^Finish this step first\./);
      await c.context.close();
      await d.context.close();
      await done(l, a, b);
    });

    await T(`${at} the system share sheet carries every message; the button is not shown where there is none`, async () => {
      const l = newLog();
      const [a, b] = await pair(l, { share: true });
      const route = async (from, to) => {
        await front(from);
        assert.strictEqual(await from.page.isVisible('#out-share'), true);
        await from.press('#out-share');
        const shared = await from.page.evaluate(() => /** @type {any} */ (window).__shared);
        assert.deepStrictEqual(shared, { title: 'DealCleared check', text: await out(from) });
        await deliver(to, shared.text);
      };
      assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.org', route })).slice(0, 2), ['Different', 'Different']);
      const [c] = [await newParty(browser, 'C', l, NEUTRAL, size, { share: false })];
      await start(c, 'example.com');
      assert.strictEqual(await c.page.evaluate(() => typeof navigator.share), 'undefined');
      assert.strictEqual(await c.page.isVisible('#out-share'), false);
      for (const id of ['out-copy', 'out-email', 'out-link', 'out-qr', 'out-file']) assert.strictEqual(await c.page.isVisible('#' + id), true, id);
      await c.context.close();
      await done(l, a, b);
    });

    await T(`${at} Email: a mailto: address with the subject and the whole message, for all four messages`, async () => {
      const l = newLog();
      const [a, b] = await pair(l);
      let n = 0;
      const route = async (from, to, step) => {
        await front(from);
        await from.press('#out-email');
        const opened = await from.page.evaluate(() => /** @type {any} */ (window).__opened);
        const m = /^mailto:\?subject=([^&]*)&body=(.*)$/.exec(opened[opened.length - 1]);
        assert.ok(m, opened[opened.length - 1]);
        assert.strictEqual(decodeURIComponent(m[1]), 'DealCleared check: your turn');
        const body = decodeURIComponent(m[2]);
        assert.match(
          body,
          step === 1
            ? /^Here is my DealCleared check message\. Open dealcleared\.com\/match, choose "I've received a check" and paste everything below\.\n\n/
            : /^Here is my DealCleared check message\. Open dealcleared\.com\/match in the check you have open and paste everything below\.\n\n/
        );
        assert.ok(body.includes(await out(from)));
        assert.ok(!/example\.(com|org)/.test(body), 'the buyer is never in an email');
        assert.ok(opened[opened.length - 1].length < 2000, 'short enough for mail apps');
        n++;
        await deliver(to, body); // the person pastes the whole email text
      };
      assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.com', route })).slice(0, 2), ['Same', 'Same']);
      assert.strictEqual(n, 4);
      await done(l, a, b);
    });

    await T(`${at} share link: opens the invite in a new tab, continues in the open check, and never stays in the address bar`, async () => {
      const l = newLog();
      const a = await newParty(browser, 'A', l, NEUTRAL, size, { clipboard: canClip });
      const copyLink = async (from) => {
        await front(from);
        const link = await linkOf(from);
        assert.ok(link.startsWith(LINK_BASE) && /^[A-Za-z0-9_-]+$/.test(link.slice(LINK_BASE.length)));
        assert.ok(link.length < 700, `a link is ${link.length} characters`);
        assert.strictEqual(await from.page.isVisible('#out-link'), true, 'a link is offered for every message');
        await from.press('#out-link');
        await from.page.waitForFunction(() => /link/i.test(document.querySelector('#toast').textContent));
        if (canClip) assert.strictEqual(await from.page.evaluate(() => navigator.clipboard.readText()), link);
        return link;
      };
      let b;
      const openInvite = async (from) => {
        const link = await copyLink(from);
        b = await newParty(browser, 'B', l, NEUTRAL, size, { hash: link.slice(link.indexOf('#')), clipboard: canClip });
        assert.strictEqual(await b.page.evaluate(() => location.hash), '', 'the fragment is taken out of the address bar at once');
        assert.ok(!(await b.page.evaluate(() => location.href)).includes('#'));
        assert.strictEqual(await b.page.evaluate(() => history.length), await from.page.evaluate(() => history.length), 'no history entry was added');
        await visible(b, '#view-link');
        assert.strictEqual(await text(b, '#h-link'), 'You have received a check');
        assert.match(await text(b, '#link-text'), /^Someone sent you the invite for check [a-z]+-[a-z]+-[a-z]+-\d{2}\.$/);
        await b.press('#link-use');
        return b;
      };
      const route = async (from, to, step) => {
        const link = await copyLink(from);
        await front(to);
        if (step === 3) {
          await deliver(to, 'Here you go: ' + link); // the link pasted as text, as it arrives in a chat
        } else {
          await to.page.evaluate((h) => {
            location.hash = h;
          }, link.slice(link.indexOf('#')));
          await to.page.waitForFunction(() => !location.href.includes('#'));
        }
      };
      assert.deepStrictEqual((await check(a, null, { domainA: 'example.com', domainB: 'example.com', route, openInvite })).slice(0, 2), ['Same', 'Same']);
      await done(l, a, b);
    });

    await T(`${at} QR code: every message drawn on the page decodes to its link, and the page reads it back from a picture`, async () => {
      const l = newLog();
      const [a, b] = await pair(l);
      const route = async (from, to, step) => {
        await front(from);
        await from.press('#out-qr');
        await visible(from, '#out-qr-box');
        assert.strictEqual(await from.page.getAttribute('#out-qr', 'aria-expanded'), 'true');
        assert.strictEqual(await decodeShownQr(from), await linkOf(from), 'an independent decoder reads the link from the code');
        await assertLayout(from.page, `${at} QR`);
        const shot = await shoot(from, '#out-qr-svg'); // what a camera or a screenshot would hold
        await front(to);
        await visible(to, '#view-paste');
        if (step === 2) await dropFile(to, 'photo.png', 'image/png', shot);
        else await to.page.setInputFiles(step === 3 ? '#in-file' : '#in-photo', { name: 'photo.png', mimeType: 'image/png', buffer: shot });
      };
      assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'EXAMPLE.com', route })).slice(0, 2), ['Same', 'Same']);
      await done(l, a, b);
    });

    // What each engine's test camera can show decides what is exercised, and the name says which.
    const cameraTest = {
      chromium: 'the page opens the camera, reads the code on the device and closes the camera',
      firefox: 'the page opens the camera and Stop closes it (the test camera shows no code, so no code is read from it); then the code is read from a photo',
      webkit: 'refused without permission in plain words; allowed, the camera opens and Stop closes it (the test camera shows no code, so no code is read from it); then the code is read from a photo',
    }[engine];
    await T(`${at} QR code by camera: ${cameraTest}`, async () => {
      const l = newLog();
      // Party A is played here in Node with the same core, so that its invite can be put in front of the camera.
      const th = await themis();
      const ref = core.generateDealRef();
      const A = new core.Session({ role: 'initiator', dealRef: ref, canonicalSecret: 'domain:example.com', createComparator: th.createComparator });
      const invite = core.formatChatMessage({ block: await A.start(), commitmentLine: (await core.createCommitment(ref, 'domain:example.com')).line });
      const film = path.join(tmp, `invite-${size.touch ? 'phone' : 'desktop'}.y4m`);
      qrVideo(LINK_BASE + core.messageToFragment(invite), film);
      let cam = null;
      let b;
      if (engine === 'chromium') {
        cam = await playwright.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${film}`] });
        b = await newParty(cam, 'B', l, NEUTRAL, size, { camera: true });
      } else if (engine === 'firefox') {
        cam = await playwright.firefox.launch({ firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } });
        b = await newParty(cam, 'B', l, NEUTRAL, size);
      } else {
        b = await newParty(browser, 'B', l, NEUTRAL, size);
      }
      try {
        await b.press('#go-receive');
        assert.strictEqual(await b.page.isVisible('#in-scan'), true);
        if (engine === 'webkit') {
          // Not allowed yet: the page says so in plain words, names the other route, and opens nothing.
          await b.press('#in-scan');
          await b.page.waitForFunction(() => document.querySelector('#toast').textContent !== '');
          assert.strictEqual(await text(b, '#toast'), 'The camera was not allowed here. Use "QR code from a photo" instead, or allow the camera for this page in your browser and try again.');
          assert.strictEqual(await b.page.locator('video').count(), 0);
          assert.strictEqual(await b.page.isVisible('#scan-box'), false);
          assert.strictEqual(await b.page.getAttribute('#in-scan', 'aria-expanded'), 'false');
          assert.strictEqual(await text(b, '#in-scan'), 'Scan a QR code');
          await b.context.grantPermissions(['camera']); // the person allows it
        }
        await b.press('#in-scan');
        if (engine === 'chromium') {
          // The film shows the invite: the page reads it, moves on, and lets the camera go.
          await visible(b, '#view-entry');
          assert.strictEqual(await text(b, '#entry-note'), `This is a new check: ${ref.toLowerCase()}.`);
          assert.strictEqual(await b.page.locator('video').count(), 0, 'the camera view is removed');
        } else {
          // Firefox's and WebKit's test cameras show a moving pattern, not a code, and cannot be given a
          // picture: the camera opens, real frames arrive, nothing is found, and Stop closes it. Reading a
          // code from camera frames is exercised in Chromium only; here the code then comes from a photo.
          await visible(b, '#scan-box');
          assert.strictEqual(await b.page.getAttribute('#in-scan', 'aria-expanded'), 'true');
          assert.strictEqual(await text(b, '#in-scan'), 'Stop the camera');
          await b.page.waitForFunction(() => {
            const v = document.querySelector('video');
            return v && v.readyState >= 2 && v.videoWidth > 0;
          });
          await assertLayout(b.page, `${at} camera`);
          await b.press('#scan-stop');
          assert.strictEqual(await b.page.locator('video').count(), 0);
          assert.strictEqual(await b.page.isVisible('#scan-box'), false);
          assert.strictEqual(await text(b, '#in-scan'), 'Scan a QR code');
          assert.strictEqual(await b.page.isVisible('#view-paste'), true, 'nothing was read from the test pattern');
          await b.page.setInputFiles('#in-photo', { name: 'invite.png', mimeType: 'image/png', buffer: qrPng(LINK_BASE + core.messageToFragment(invite)) });
          await visible(b, '#view-entry');
          assert.strictEqual(await text(b, '#entry-note'), `This is a new check: ${ref.toLowerCase()}.`);
        }
        await enter(b, 'https://example.com/');
        await heading(b, 'Send your reply');
        const r3 = await A.receive((await core.parseChatMessage(await out(b))).block);
        await deliver(b, core.formatChatMessage({ block: r3.outgoing }));
        await visible(b, '#view-result');
        const r5 = await A.receive((await core.parseChatMessage(await out(b))).block);
        assert.deepStrictEqual([r5.result, await text(b, '#result-value')], ['same', 'Same']);
        assert.strictEqual(await A.checkCode(), await text(b, '#check-code'));
        await done(l, b);
      } finally {
        if (cam) await cam.close();
      }
    });

    await T(`${at} file: save each message as a file, then open it or drop it anywhere on the other page`, async () => {
      const l = newLog();
      const [a, b] = await pair(l);
      const route = async (from, to, step) => {
        await front(from);
        const [dl] = await Promise.all([from.page.waitForEvent('download'), from.press('#out-file')]);
        assert.match(dl.suggestedFilename(), new RegExp(`^dealcleared-[a-z]+-[a-z]+-[a-z]+-\\d\\d-step${step}\\.txt$`));
        const file = await dl.path();
        assert.strictEqual(fs.readFileSync(file, 'utf8'), (await out(from)) + '\n');
        await front(to);
        await visible(to, '#view-paste');
        if (step % 2 === 1) await to.page.setInputFiles('#in-file', file);
        else await dropFile(to, dl.suggestedFilename(), 'text/plain', fs.readFileSync(file));
      };
      assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.org', route })).slice(0, 2), ['Different', 'Different']);
      await done(l, a, b);
    });
  }

  /* --------------------------------------- the page and the local MCP server */

  await T('the page and the local MCP server complete a check together, each way round, with matching check codes', async () => {
    const l = newLog();
    const M = new McpClient();
    try {
      await M.init();
      // The page starts; the server responds to the page's whole invite (its fingerprint is inside).
      const a = await newParty(browser, 'A', l, NEUTRAL);
      const invite = await start(a, 'https://www.example.com/');
      const ref = (await core.parseChatMessage(invite)).dealRef;
      const pm = await M.ok('prepare', { deal_ref: ref, entry: 'example.com' });
      const s2 = await M.ok('respond', { deal_ref: ref, block: invite });
      await deliver(a, s2.send_this_message);
      await heading(a, 'Send this back');
      const s4 = await M.ok('take_block', { deal_ref: ref, block: await out(a) });
      assert.ok(s4.finished);
      await deliver(a, s4.send_this_message);
      await visible(a, '#view-result');
      const ra = await M.ok('result', { deal_ref: ref });
      assert.deepStrictEqual([await text(a, '#result-value'), ra.result], ['Same', 'Same']);
      assert.strictEqual(await text(a, '#check-code'), ra.check_code);
      const pageFp = /** @type {{dealRef: string, commitment: string}} */ ((await core.parseChatMessage(invite)).commitment);
      assert.strictEqual(ra.their_fingerprint, core.formatCommitment(ref, pageFp.commitment));
      assert.ok(s2.send_this_message.includes(pm.sealed_fingerprint));
      // The server starts with no fingerprint from the page; the page's fingerprint comes in its reply.
      const b = await newParty(browser, 'B', l, NEUTRAL);
      const ref2 = core.generateDealRef();
      await M.ok('prepare', { deal_ref: ref2, entry: 'example.org' });
      const s1 = await M.ok('start', { deal_ref: ref2 });
      const reply = await receive(b, s1.send_this_message, 'example.com');
      const s3 = await M.ok('take_block', { deal_ref: ref2, block: reply });
      await deliver(b, s3.send_this_message);
      await visible(b, '#view-result');
      await heading(b, 'Send this last message');
      const s5 = await M.ok('take_block', { deal_ref: ref2, block: await out(b) });
      assert.ok(s5.finished);
      const rb = await M.ok('result', { deal_ref: ref2 });
      assert.deepStrictEqual([await text(b, '#result-value'), rb.result], ['Different', 'Different']);
      assert.strictEqual(await text(b, '#check-code'), rb.check_code);
      assert.notStrictEqual(ra.check_code, rb.check_code);
      await done(l, a, b);
    } finally {
      await M.close();
    }
    assert.deepStrictEqual(M.trapHits(), [], 'the MCP server used the network');
  });

  /* ------------------------------------------- the camera under a site's policy */

  // dealcleared.com/match is served with "Permissions-Policy: camera=()". Only Chromium applies that
  // header; the test name says what each engine shows.
  const policyTest = {
    chromium: 'served with camera=(), the camera is refused in plain words that name the photo route; with camera=(self) it opens',
    firefox: 'Firefox does not apply the Permissions-Policy header: served with camera=() or camera=(self), the camera opens',
    webkit: 'this WebKit build does not apply the Permissions-Policy header: served with camera=() or camera=(self), the camera opens',
  }[engine];
  await T(`the hosted page and the camera: ${policyTest}`, async () => {
    const body = fs.readFileSync(path.join(ROOT, NEUTRAL));
    const HOSTED = 'https://dealcleared.com/match';
    for (const policy of ['camera=()', 'camera=(self)']) {
      let cam = null;
      if (engine === 'chromium') cam = await playwright.chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
      else if (engine === 'firefox') cam = await playwright.firefox.launch({ firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } });
      const br = cam || browser;
      const context = await br.newContext();
      try {
        if (engine !== 'firefox') await context.grantPermissions(['camera'], { origin: 'https://dealcleared.com' });
        const requests = [];
        const errors = [];
        await context.route('**/*', (r) => {
          if (r.request().url() === HOSTED) {
            return r.fulfill({ status: 200, body, headers: { 'content-type': 'text/html; charset=utf-8', 'permissions-policy': `${policy}, microphone=(), geolocation=()` } });
          }
          return r.abort();
        });
        const page = await context.newPage();
        page.on('request', (r) => {
          if (r.url() !== HOSTED) requests.push(r.url());
        });
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(HOSTED);
        await page.waitForSelector('#lib-status.ok', { timeout: 30000 });
        await page.click('#go-receive');
        await page.click('#in-scan');
        await page.waitForFunction(() => document.querySelector('#toast').textContent !== '' || document.querySelector('video'));
        if (engine === 'chromium' && policy === 'camera=()') {
          assert.strictEqual(
            await page.textContent('#toast'),
            'This copy of the page cannot use the camera. Use "QR code from a photo" instead: a photo or screenshot of their code works.'
          );
          assert.strictEqual(await page.locator('video').count(), 0);
          assert.strictEqual(await page.isVisible('#scan-box'), false);
          assert.strictEqual(await page.getAttribute('#in-scan', 'aria-expanded'), 'false');
          assert.strictEqual(await page.isVisible('label[for="in-photo"]'), true, 'the photo route is on screen');
        } else {
          assert.strictEqual(await page.locator('video').count(), 1, `${policy}: the camera opens`);
          await page.click('#scan-stop');
          assert.strictEqual(await page.locator('video').count(), 0);
        }
        assert.deepStrictEqual(requests, [], 'no request beyond the page itself');
        assert.deepStrictEqual(errors, []);
      } finally {
        await context.close();
        if (cam) await cam.close();
      }
    }
  });

  /* ------------------------------------------------------- the rest */

  await T('"Cancel" leaves no entry anywhere in the page or its storage, in website and list mode', async () => {
    const { a } = parties;
    await front(a);
    if (await a.page.isVisible('#reset')) await a.page.click('#reset');
    await a.page.click('#details summary');
    await a.page.check('#use-list');
    await a.page.click('#go-start');
    await a.page.waitForSelector('#field-region');
    await a.page.selectOption('#field-region', 'north');
    await a.page.selectOption('#field-sector', 'media');
    await a.page.selectOption('#field-size', '1000+');
    await a.page.click('#entry-check');
    assert.match(await text(a, '#readback-value'), /media/);
    await a.page.click('#entry-confirm');
    await heading(a, 'Send the invite');
    assert.match(await out(a), /\nDEALCLEARED-KIND\|LIST\|[0-9a-f]{16}\n/);
    await a.page.click('#reset');
    await a.page.uncheck('#use-list');
    assert.strictEqual(await a.page.locator('#fields-selects select').count(), 0, 'list choices must be removed');
    const left = await a.page.evaluate(() => {
      const values = [...document.querySelectorAll('input, textarea, select')]
        .filter((el) => el.id !== 'schema-json')
        .map((el) => /** @type {HTMLInputElement} */ (el).value);
      return { text: document.body.innerText, values: values.join('\n'), storage: JSON.stringify(Object.assign({}, localStorage, sessionStorage)) };
    });
    for (const where of ['values', 'storage']) {
      assert.ok(!/example\.(com|org)|\bmedia\b|1000\+|north/.test(left[where]), `entry left in ${where}`);
    }
    assert.ok(!/example\.(com|org)|\bmedia\b|1000\+|DEALCLEARED\|v1|COMMIT-V1\|[A-Z]/.test(left.text.replace(/like example\.com/g, '')), 'entry or message left in the page');
    assert.match(left.storage, /^\{"dealcleared-match\.runs\.v1":/, 'only the run counter is stored');
    assert.deepStrictEqual(Object.keys(JSON.parse(left.storage)), ['dealcleared-match.runs.v1']);
    log.dialogs.length = 0;
  });

  await T('no network requests were made by either party', async () => {
    assert.strictEqual(log.requests.length, 0, 'no request should even be attempted during a check');
    assert.deepStrictEqual(log.responses, []);
  });

  await T('no Content-Security-Policy violations and no page errors; fetch, XHR, WebSocket and sendBeacon blocked', async () => {
    for (const p of [parties.a, parties.b]) {
      const v = await p.page.evaluate(() => /** @type {any} */ (window).__cspViolations || []);
      assert.deepStrictEqual(v, []);
    }
    assert.deepStrictEqual(log.errors, []);
    const r = await parties.a.page.evaluate(async () => {
      const o = {};
      try {
        await fetch('https://example.com/');
        o.fetch = 'allowed';
      } catch (e) {
        o.fetch = 'blocked';
      }
      try {
        const x = new XMLHttpRequest();
        x.open('GET', 'https://example.com/', false);
        x.send();
        o.xhr = 'allowed';
      } catch (e) {
        o.xhr = 'blocked';
      }
      try {
        new WebSocket('wss://example.com/');
      } catch (e) {
        /* blocked */
      }
      navigator.sendBeacon('https://example.com/', 'x');
      await new Promise((res) => setTimeout(res, 500));
      o.connectViolations = (/** @type {any} */ (window).__cspViolations || []).filter((v) => v.startsWith('connect-src')).length;
      return o;
    });
    console.log('     probe:', JSON.stringify(r));
    assert.strictEqual(r.fetch, 'blocked');
    assert.strictEqual(r.xhr, 'blocked');
    if (engine === 'chromium') assert.strictEqual(r.connectViolations, 4);
    else assert.ok(r.connectViolations >= 3);
    await new Promise((res) => setTimeout(res, 300));
    assert.deepStrictEqual(escaped(), [], 'every attempted request must be blocked by the CSP');
  });

  // Playwright's "offline" switch in WebKit also fails every read of a Blob or File, even one made in
  // the page's own memory (a browser that is merely offline does not do that). So in WebKit no picture
  // can be handed to an offline page by this tool: there the code drawn offline is read by the
  // independent decoder and its link is pasted, and the test first proves that Blob reads really are
  // what the tool breaks. Reading a picture back is exercised online, in the QR code tests above.
  const offlineTest =
    engine === 'webkit'
      ? 'a whole check runs from the file; each QR code drawn offline is decoded independently and its link pasted (this tool\'s offline switch breaks every Blob read in WebKit, so no picture is read back offline here)'
      : 'a whole check runs from the file, QR code included';
  await T(`offline: with the network switched off, ${offlineTest}`, async () => {
    const l = newLog();
    const a = await newParty(browser, 'A', l, NEUTRAL);
    const b = await newParty(browser, 'B', l, NEUTRAL);
    /** Can this page read a Blob it has just made in memory? */
    const blobReads = (p) =>
      p.page.evaluate(
        () =>
          new Promise((res) => {
            const r = new FileReader();
            r.onload = () => res(r.result === 'in memory');
            r.onerror = () => res(false);
            r.readAsText(new Blob(['in memory'], { type: 'text/plain' }));
          })
      );
    assert.deepStrictEqual([await blobReads(a), await blobReads(b)], [true, true], 'online, a page reads its own Blob');
    await a.context.setOffline(true);
    await b.context.setOffline(true);
    for (const p of [a, b]) assert.strictEqual(await p.page.evaluate(() => navigator.onLine), false, 'the page is offline');
    const picturesWork = [await blobReads(a), await blobReads(b)];
    if (engine === 'webkit') {
      assert.deepStrictEqual(picturesWork, [false, false], 'if Blob reads now work offline in WebKit, use the picture route here as in the other engines');
      // Each failed probe logged one line; those two lines are the probe's, and nothing else may be there.
      const line = 'console: Failed to load resource: WebKit encountered an internal error';
      assert.deepStrictEqual(l.errors, [`A ${line}`, `B ${line}`]);
      l.errors.length = 0;
    } else {
      assert.deepStrictEqual(picturesWork, [true, true]);
    }
    let pictures = 0;
    let links = 0;
    const route = async (from, to) => {
      await front(from);
      await from.press('#out-qr');
      await visible(from, '#out-qr-box');
      const link = await linkOf(from);
      assert.strictEqual(await decodeShownQr(from), link, 'the code drawn offline holds the link');
      if (engine === 'webkit') {
        await deliver(to, link);
        links++;
        return;
      }
      const shot = await shoot(from, '#out-qr-svg');
      await front(to);
      await to.page.setInputFiles('#in-photo', { name: 'photo.png', mimeType: 'image/png', buffer: shot });
      pictures++;
    };
    assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'example.com', route })).slice(0, 2), ['Same', 'Same']);
    assert.deepStrictEqual([pictures, links], engine === 'webkit' ? [0, 4] : [4, 0]);
    await done(l, a, b);
  });

  await T('the second theme runs the same check: Same, matching codes, its own font, no requests', async () => {
    const elog = newLog();
    const a = await newParty(browser, 'A', elog, ELLUL);
    const b = await newParty(browser, 'B', elog, ELLUL);
    assert.deepStrictEqual((await check(a, b, { domainA: 'example.com', domainB: 'EXAMPLE.com/x' })).slice(0, 2), ['Same', 'Same']);
    assert.strictEqual(await a.page.evaluate(() => document.fonts.check('16px "Source Sans 3"')), true, 'embedded font available');
    const n = await newParty(browser, 'N', elog, NEUTRAL);
    assert.strictEqual(await n.page.evaluate(() => document.fonts.check('16px "Geist"')), true, 'embedded font available');
    assert.ok(!/ellul/i.test(await n.page.content()), 'the neutral page names no other brand');
    await done(elog, a, b, n);
  });

  await T('both themes fit 390px and 1280px at every step, with the QR code, the message and Details open', async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      for (const size of SIZES(engine)) {
        const vlog = newLog();
        const a = await newParty(browser, 'A', vlog, file, size);
        const b = await newParty(browser, 'B', vlog, file, size);
        const label = `${file} @${size.id}`;
        await assertLayout(a.page, label + ' start');
        const layoutRoute = async (from, to) => {
          await front(from);
          await from.press('#out-qr');
          await from.press('#out-raw summary');
          await assertLayout(from.page, label + ' send');
          const m = await out(from);
          await front(to);
          await assertLayout(to.page, label + ' receive');
          await deliver(to, m);
        };
        await check(a, b, { domainA: 'a-rather-long-subdomain-name-for-a-buyer.example.com', domainB: 'example.com', route: layoutRoute });
        await assertLayout(a.page, label + ' result');
        await assertLayout(b.page, label + ' result (B)');
        await front(a);
        await a.press('#details summary');
        await assertLayout(a.page, label + ' details');
        await done(vlog, a, b);
      }
    }
  });

  const keyboardTest =
    engine === 'firefox'
      ? 'a whole check can be done by keyboard inside the page (switching between the two test windows takes one click on an empty corner in Firefox)'
      : 'a whole check can be done by keyboard alone';
  await T(`every control has an accessible name, errors are announced, and ${keyboardTest}`, async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      const klog = newLog();
      const a = await newParty(browser, 'A', klog, file);
      const b = await newParty(browser, 'B', klog, file);
      const unnamed = await a.page.evaluate(() => {
        const o = [];
        for (const el of document.querySelectorAll('input, textarea, select, button, summary, svg[role="img"]')) {
          const e = /** @type {HTMLInputElement} */ (el);
          const named = (e.labels && e.labels.length > 0 && e.labels[0].textContent.trim()) || el.getAttribute('aria-label') || (/^(BUTTON|SUMMARY)$/.test(el.tagName) && el.textContent.trim());
          // Buttons whose words are filled in when their step is reached.
          if (!named && !['out-copy', 'in-error-action'].includes(el.id)) o.push(el.id || el.outerHTML.slice(0, 60));
        }
        for (const id of ['entry-error', 'in-error-box', 'home-error', 'codes-warn']) if (document.getElementById(id).getAttribute('role') !== 'alert') o.push(id + ' is not an alert');
        for (const id of ['lib-status', 'progress-text', 'result-value', 'toast']) if (document.getElementById(id).getAttribute('role') !== 'status') o.push(id + ' is not a status');
        if (document.documentElement.lang !== 'en-GB') o.push('lang');
        return o;
      });
      assert.deepStrictEqual(unnamed, [], `${file}: controls without a name or role`);
      const focus = (p) => p.page.evaluate(() => document.activeElement && document.activeElement.id);
      const tabTo = async (p, id) => {
        // Tab forwards; where Tab stops moving (Firefox's headless build has no toolbar for the focus to
        // pass through after the last control, so it does not come round to the top), Shift+Tab backwards.
        for (const k of ['Tab', 'Shift+Tab']) {
          for (let i = 0, was = null; i < 40; i++) {
            const at = await p.page.evaluate(() => {
              const el = document.activeElement;
              return el ? el.id || el.tagName + ':' + el.textContent.trim().slice(0, 20) : '';
            });
            if (at === id) return;
            if (at === was) break;
            was = at;
            await p.page.keyboard.press(k);
          }
        }
        assert.fail(`${file}: ${id} was not reached with Tab or Shift+Tab`);
      };
      const key = (p, k) => p.page.keyboard.press(k);
      // A: the first choice has the focus; Enter, type, Enter, Enter.
      await front(a);
      assert.strictEqual(await focus(a), 'go-start');
      if (engine === 'firefox') {
        // Switching to this window takes one click in Firefox (see activate); Tab then finds the first choice again.
        await activate(a);
        await tabTo(a, 'go-start');
      }
      await key(a, 'Enter');
      await a.page.waitForFunction(() => document.activeElement.id === 'domain');
      await a.page.keyboard.type('example.com');
      await key(a, 'Enter');
      await a.page.waitForFunction(() => document.activeElement.id === 'entry-confirm');
      await key(a, 'Enter');
      await heading(a, 'Send the invite');
      await a.page.waitForFunction(() => document.activeElement.id === 'out-copy');
      assert.notStrictEqual(await text(a, '#out-copy'), '');
      // B: Tab to the second choice; the box has the focus; the message goes in with the keyboard.
      await activate(b);
      await tabTo(b, 'go-receive');
      await key(b, 'Enter');
      await b.page.waitForFunction(() => document.activeElement.id === 'in-msg');
      await b.page.keyboard.insertText(await out(a));
      await b.page.waitForFunction(() => document.activeElement.id === 'domain');
      await b.page.keyboard.type('example.com');
      await key(b, 'Enter');
      await b.page.waitForFunction(() => document.activeElement.id === 'entry-confirm');
      await key(b, 'Enter');
      await heading(b, 'Send your reply');
      for (const [from, to] of [[b, a], [a, b], [b, a]]) {
        const m = await out(from);
        await activate(to);
        await tabTo(to, 'in-msg');
        const was = await out(to);
        await to.page.keyboard.insertText(m);
        await to.page.waitForFunction((x) => /** @type {HTMLTextAreaElement} */ (document.querySelector('#out-msg')).value !== x || !document.querySelector('#view-result').hidden, was);
      }
      await visible(a, '#view-result');
      await a.page.waitForFunction(() => document.activeElement.id === 'result-value');
      assert.deepStrictEqual([await text(a, '#result-value'), await text(b, '#result-value')], ['Same', 'Same']);
      // An error takes the focus to its one button; Ctrl/Cmd+Enter continues from the box.
      await front(b);
      await b.page.click('#new-check');
      await b.page.click('#go-receive');
      await b.page.keyboard.type('nonsense');
      await key(b, engine === 'webkit' ? 'Meta+Enter' : 'Control+Enter');
      await visible(b, '#in-error-box');
      assert.match(await text(b, '#in-error'), /not a DealCleared message/);
      assert.strictEqual(await focus(b), 'in-error-action');
      // Every focusable control shows a focus ring.
      await tabTo(b, 'in-scan');
      const ring = await b.page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
      assert.notStrictEqual(ring, 'none');
      await done(klog, a, b);
    }
  });

  await T('the colours measured in the page meet WCAG AA at every state, in both themes and both colour schemes', async () => {
    let total = 0;
    for (const file of [NEUTRAL, ELLUL]) {
      for (const colorScheme of ['light', 'dark']) {
        for (const size of SIZES(engine)) {
          const clog = newLog();
          const mk = (n) => newParty(browser, n, clog, file, size, { context: { colorScheme }, share: true });
          const a = await mk('A');
          const b = await mk('B');
          const label = `${file} ${colorScheme} @${size.id}`;
          const measure = async (p, state) => {
            // Colours are measured once they have settled, not part of the way through a transition.
            await p.page.evaluate(() => Promise.all(document.getAnimations().map((x) => x.finished.catch(() => null))));
            const r = await contrastFailures(p.page);
            assert.deepStrictEqual(r.bad, [], `${label}, ${state}`);
            assert.ok(r.measured >= 5, `${label}, ${state}: only ${r.measured} texts measured`);
            total += r.measured;
          };
          if (file === NEUTRAL) {
            const bg = await a.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
            assert.strictEqual(bg, colorScheme === 'dark' ? 'rgb(11, 13, 16)' : 'rgb(245, 244, 239)', 'ink in the dark, paper in the light');
          }
          await measure(a, 'first screen');
          await front(a);
          await a.press('#go-start');
          await a.page.fill('#domain', 'someone@example.com');
          await a.press('#entry-check');
          await measure(a, 'entry with an error');
          await a.page.fill('#domain', 'social.example/buyer');
          await a.press('#entry-check');
          await measure(a, 'read-back with a warning');
          await a.press('#entry-confirm');
          await heading(a, 'Send the invite');
          await a.press('#out-qr');
          await a.press('#out-raw summary');
          await a.page.fill('#in-msg', 'nonsense');
          await a.press('#in-submit');
          await visible(a, '#in-error-box');
          await a.press('#out-copy');
          await a.page.waitForFunction(() => /^(Copied|Select it and copy)$/.test(document.querySelector('#out-copy').textContent));
          if (!size.touch) {
            // The pointer is still resting on the button that was just pressed ("Copied" under the pointer was unreadable once).
            await a.page.hover('#out-copy');
            assert.strictEqual(await a.page.evaluate(() => document.querySelector('#out-copy').matches(':hover')), true);
          }
          await measure(a, 'send and receive, QR code, an error and a notice');
          await a.press('#in-error-action');
          await a.press('#reset');
          clog.dialogs.length = 0;
          for (const [x, y, want] of [['example.com', 'example.com', 'Same'], ['example.com', 'example.org', 'Different']]) {
            const r = await check(a, b, { domainA: x, domainB: y });
            assert.strictEqual(r[0], want);
            for (const p of [a, b]) {
              await front(p);
              await p.press('#codes-match');
              await measure(p, `${want}, codes match`);
              if (!size.touch) {
                // Client simulation F8: the pointer resting on the pressed button while the colour scheme
                // changes. Measured at once, with no wait for transitions: no colour may pass through a mix.
                await p.page.hover('#codes-match');
                const other = colorScheme === 'dark' ? 'light' : 'dark';
                await p.page.emulateMedia({ colorScheme: other });
                const now = await contrastFailures(p.page);
                assert.deepStrictEqual(now.bad, [], `${label}, ${want}, codes match under the pointer, switched to ${other}`);
                await p.page.emulateMedia({ colorScheme });
                const back = await contrastFailures(p.page);
                assert.deepStrictEqual(back.bad, [], `${label}, ${want}, codes match under the pointer, back to ${colorScheme}`);
                total += now.measured + back.measured;
              }
              await p.press('#codes-differ');
              await p.press('#details summary');
              await measure(p, `${want}, codes differ, Details open`);
              await p.press('#details summary');
              await p.press('#new-check');
            }
          }
          await done(clog, a, b);
        }
      }
    }
    assert.ok(total > 2000, `only ${total} texts were measured in all`);
  });

  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  for (const f of [NEUTRAL, ELLUL]) {
    if (!fs.existsSync(path.join(ROOT, f))) {
      console.log(`FAILED: ${f} is missing. Run node scripts/build.js first.`);
      process.exit(1);
    }
  }
  let ran = 0;
  let problems = 0;
  for (const engine of ENGINES) {
    if (!playwright[engine]) {
      console.log(`FAILED: unknown browser engine "${engine}"`);
      process.exit(1);
    }
    let browser;
    try {
      browser = await playwright[engine].launch();
    } catch (e) {
      const line = String(e && e.message).split('\n')[0];
      console.log(`FAILED: ${engine} could not be started: ${line}`);
      summary.push(`${engine}: FAILED (could not be started)`);
      problems++;
      continue;
    }
    const before = { passed, failed };
    await runEngine(engine, browser);
    await browser.close();
    ran++;
    const p = passed - before.passed;
    const f = failed - before.failed;
    summary.push(`${engine} ${browser.version()}: ${p} passed, ${f} failed of ${EXPECTED_PER_ENGINE}`);
    if (engine === 'webkit') {
      summary.push(`  webkit: ${toolStylesRefused} pictures were taken; each time the page's Content-Security-Policy refused the screenshot tool's style element, and nothing else`);
    }
    if (p + f !== EXPECTED_PER_ENGINE || f !== 0) problems++;
  }
  console.log('\n' + summary.join('\n'));
  console.log(`browser tests: ${passed + failed} | passed: ${passed} | failed: ${failed} | engines run: ${ran}`);
  if (ran === 0 || problems !== 0) {
    console.log(`BROWSER TESTS FAILED (expected ${EXPECTED_PER_ENGINE} passing tests in every engine that ran)`);
    process.exit(1);
  }
  console.log(`ALL BROWSER TESTS PASSED in ${ran} engine(s)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
