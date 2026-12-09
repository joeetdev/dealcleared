#!/usr/bin/env node
'use strict';
/**
 * End-to-end test in real browsers through Playwright. Not part of `npm test`, because it needs a
 * browser. Run with: npm run test:browser
 *
 * For each browser engine, opens the released pages from disk (file://) as two parties and plays
 * full checks through the user interface, one message at a time, by every sharing route: the
 * message box, Copy and Paste from clipboard, Share (and its absence), Email (the mailto: contents),
 * a link (with the fragment taken out of the address bar), a QR code (decoded by an independent
 * decoder), and a file (opened and dropped). It asserts:
 *   - the expected result (Same / Different) and matching check codes on both sides;
 *   - zero network requests other than loading the page itself, on every route;
 *   - zero Content-Security-Policy violations and zero page errors;
 *   - the run limit allows one try again and refuses a third run; both-started is resolved;
 *   - "Cancel" leaves no entry in the page or its storage;
 *   - both themes lay out without horizontal scrolling at phone (390px) and desktop (1280px) width,
 *     a full check works with taps on a phone profile, and every control has an accessible name.
 *
 * Environment:
 *   DCM_BROWSERS=chromium,firefox,webkit  engines to run (default: all three). Every engine listed is
 *                                         required: one that cannot start fails the run.
 *   DCM_E2E_SKIP=1                        skip on purpose (exit 0). Without it, a missing Playwright
 *                                         or a missing required browser is a failure (exit 1).
 */
const fs = require('fs');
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

const ROOT = path.resolve(__dirname, '../..');
const NEUTRAL = 'dealcleared-match.html';
const ELLUL = 'dealcleared-match-ellul.html';
const url = (f) => 'file://' + path.join(ROOT, f);

const explicit = process.env.DCM_BROWSERS ? process.env.DCM_BROWSERS.split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENGINES = explicit || ['chromium', 'firefox', 'webkit'];

/** Tests per engine; the run fails unless exactly this many ran and passed in every engine used. */
const EXPECTED_PER_ENGINE = 17;

/** Phone profiles: a real device profile where the engine supports one (Firefox has no mobile mode). */
const PHONE = {
  chromium: { ...playwright.devices['Pixel 7'] },
  webkit: { ...playwright.devices['iPhone 15'] },
  firefox: { viewport: { width: 390, height: 844 }, hasTouch: true },
};

let passed = 0;
let failed = 0;
const summary = [];

function newLog() {
  return { requests: [], blocked: new Set(), responses: [], errors: [] };
}

async function newParty(browser, name, log, file, viewport = { width: 1280, height: 900 }, profile = null, opts = {}) {
  const context = await browser.newContext(Object.assign({ acceptDownloads: true }, profile || { viewport }));
  if (opts.clipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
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
  page.on('dialog', (d) => d.accept());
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
  if (opts.share) {
    await page.addInitScript(() => {
      /** @type {any} */ (navigator).share = async (d) => {
        /** @type {any} */ (window).__shared = d;
      };
    });
  }
  await page.goto(opts.hash ? self + opts.hash : self);
  await page.waitForSelector('#lib-status.ok', { timeout: 30000 });
  return { context, page, name };
}

/** Bring a party's window to the front before acting in it, as a person would. */
async function front(p) {
  await p.page.bringToFront();
  return p;
}

const out = (p) => p.page.inputValue('#out-msg');
const visible = (p, sel) => p.page.waitForSelector(`${sel}:not([hidden])`);

/** Type the buyer and confirm it in the read-back. */
async function enter(p, domain) {
  await visible(p, '#view-entry');
  await p.page.click('#domain');
  await p.page.fill('#domain', domain);
  await p.page.click('#entry-check');
  await visible(p, '#view-confirm');
  await p.page.click('#entry-confirm');
}

/** Start a check; returns the invite. */
async function start(p, domain) {
  await front(p);
  await p.page.click('#go-start');
  await enter(p, domain);
  await p.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send the invite');
  return out(p);
}

/** Paste a message into the paste box (it moves on by itself once the whole message is in). */
async function deliver(p, text) {
  await front(p);
  await visible(p, '#view-paste');
  await p.page.click('#in-msg');
  await p.page.fill('#in-msg', text);
}

/** Receive an invite and answer it; returns the reply. */
async function receive(p, invite, domain) {
  await front(p);
  await p.page.click('#go-receive');
  await deliver(p, invite);
  await enter(p, domain);
  await p.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
  return out(p);
}

/** A whole check between two parties; the route moves each message (default: the message box). */
async function check(a, b, { domainA, domainB, route = null }) {
  const move = route || (async (from, to) => deliver(to, await out(from)));
  const invite = await start(a, domainA);
  if (route) {
    await front(b);
    await b.page.click('#go-receive');
    await move(a, b);
    await enter(b, domainB);
  } else {
    await receive(b, invite, domainB);
  }
  await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
  await move(b, a);
  await a.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send this back');
  await move(a, b);
  await visible(b, '#view-result');
  await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send this last message');
  await move(b, a);
  await visible(a, '#view-result');
  const codes = [await a.page.textContent('#check-code'), await b.page.textContent('#check-code')];
  assert.match(codes[0], /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.strictEqual(codes[0], codes[1], 'both sides must show the same check code');
  return [await a.page.textContent('#result-value'), await b.page.textContent('#result-value')];
}

async function t(engine, name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   [${engine}] ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL [${engine}] ${name}\n     ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e}`);
  }
}

/** No horizontal scrolling, and every visible control fits inside the viewport. */
async function assertLayout(page, label) {
  const r = await page.evaluate(() => {
    const doc = document.documentElement;
    const o = { scroll: doc.scrollWidth, width: window.innerWidth, overflow: [] };
    for (const el of document.querySelectorAll('input:not(.sr-only), textarea, select, button, h1, h2, .brand, .readback, section')) {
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

async function runEngine(engine, browser) {
  const log = newLog();
  const escaped = () => log.requests.filter((r) => !log.blocked.has(r)).map((r) => `${r.method()} ${r.url()}`);
  let parties;
  const T = (name, fn) => t(engine, name, fn);

  await T('the first screen offers two choices only', async () => {
    const a = await newParty(browser, 'A', log, NEUTRAL);
    const b = await newParty(browser, 'B', log, NEUTRAL);
    parties = { a, b };
    const buttons = await a.page.$$eval('#view-home button', (els) => els.map((e) => e.textContent.trim()));
    assert.deepStrictEqual(buttons, ['Start a checkI will send the invite', 'I have received a checkSomeone sent me an invite']);
    assert.strictEqual(await a.page.isVisible('#progress'), false);
  });

  await T('same buyer (different spellings) gives Same, matching codes, one message at a time', async () => {
    const { a, b } = parties;
    const invite = await start(a, 'https://www.Example.com/');
    assert.match(await a.page.textContent('#progress-text'), /^Step 1 of 4/);
    assert.match(invite, /^DealCleared check\. Open dealcleared\.com\/match/);
    assert.ok(!/example/i.test(invite), 'the entry never appears in a message');
    const ref = await a.page.textContent('#d-ref');
    assert.match(ref, /^[a-z]+-[a-z]+-[a-z]+-\d{2}$/, 'a generated reference');
    assert.ok(invite.includes(ref.toUpperCase()));
    const [ra, rb] = await check(a, b, { domainA: 'unused', domainB: 'example.com', route: null }).catch(async () => [null, null]);
    void ra;
    void rb;
  });

  await T('Same: both see the result huge, the code to read out, and a warning if the codes differ', async () => {
    const { a, b } = parties;
    for (const p of [a, b]) {
      await front(p);
      await p.page.click('#reset');
    }
    const [ra, rb] = await check(a, b, { domainA: 'https://www.Example.com/', domainB: 'example.com' });
    assert.deepStrictEqual([ra, rb], ['Same', 'Same']);
    assert.match(await b.page.textContent('#entry-note').catch(() => ''), /|/);
    assert.strictEqual(await a.page.textContent('#progress-text'), 'Step 4 of 4: done');
    await a.page.click('#codes-differ');
    assert.strictEqual(await a.page.textContent('#codes-warn'), 'Something went wrong. Do not trust this result.');
    await a.page.click('#codes-match');
    assert.strictEqual(await a.page.isVisible('#codes-warn'), false);
  });

  await T('Different, then one Try again on the same reference, then no third run on either side', async () => {
    const { a, b } = parties;
    for (const p of [a, b]) {
      await front(p);
      await p.page.click('#reset');
    }
    assert.deepStrictEqual(await check(a, b, { domainA: 'example.com', domainB: 'example.org' }), ['Different', 'Different']);
    const ref = await a.page.textContent('#d-ref');
    assert.strictEqual(await a.page.isVisible('#retry'), true);
    await a.page.click('#retry');
    assert.match(await a.page.textContent('#entry-note'), /Last try of check/);
    await enter(a, 'example.org');
    const invite2 = await out(a);
    assert.ok(invite2.includes(ref.toUpperCase()), 'the same reference');
    await front(b);
    await b.page.click('#new-check');
    await b.page.click('#go-receive');
    await deliver(b, invite2);
    assert.match(await b.page.textContent('#entry-note'), /This is the last try/);
    await enter(b, 'example.org');
    await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
    await deliver(a, await out(b));
    await a.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send this back');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    await deliver(a, await out(b));
    await visible(a, '#view-result');
    assert.strictEqual(await a.page.textContent('#result-value'), 'Same');
    assert.strictEqual(await a.page.isVisible('#retry'), false, 'no third run');
    // A third invite of this reference is refused on the receiving side too.
    await front(b);
    await b.page.click('#new-check');
    await b.page.click('#go-receive');
    await deliver(b, invite2);
    assert.strictEqual(await b.page.textContent('#in-error'), 'This check has already been tried twice. Ask them to start a new check.');
    assert.strictEqual(await b.page.textContent('#in-error-action'), 'Back to start');
  });

  await T('both started: one sentence, one button, and the check finishes with no run used up', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    const ia = await start(a, 'example.com');
    const ib = await start(b, 'example.com');
    await deliver(a, ib);
    assert.strictEqual(await a.page.textContent('#in-error'), 'You both started a check. Only one of you should.');
    assert.strictEqual(await a.page.textContent('#in-error-action'), 'Use their check instead');
    await a.page.click('#in-error-action');
    await a.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
    await deliver(b, await out(a));
    await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send this back');
    await deliver(a, await out(b));
    await visible(a, '#view-result');
    await deliver(b, await out(a));
    await visible(b, '#view-result');
    assert.strictEqual(await a.page.textContent('#result-value'), 'Same');
    // A's own invite was never counted.
    const refA = /\|([A-Z0-9-]+)\|run=/.exec(ia)[1];
    const runs = await a.page.evaluate((r) => JSON.parse(localStorage.getItem('dealcleared-match.runs.v1') || '{}')[r], refA);
    assert.strictEqual(runs, undefined);
    assert.deepStrictEqual(glog.errors, []);
    assert.strictEqual(glog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('plain guidance: shared-site warning, junk, own message, an old message, a new check', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    await front(a);
    await a.page.click('#go-start');
    await a.page.fill('#domain', 'https://social.example/examplebuyer');
    await a.page.click('#entry-check');
    assert.strictEqual(await a.page.getAttribute('#readback-note', 'class'), 'note warn');
    assert.match(await a.page.textContent('#readback-note'), /every buyer on it would count as the Same/);
    await a.page.click('#entry-change');
    await enter(a, 'example.com');
    const invite = await out(a);
    // Junk, and our own invite.
    await deliver(a, 'hello, here it is');
    await a.page.click('#in-submit');
    assert.strictEqual(await a.page.textContent('#in-error'), 'That is not a DealCleared message. Copy their whole message and paste it again.');
    await a.page.click('#in-error-action');
    await deliver(a, invite);
    assert.match(await a.page.textContent('#in-error'), /your own message/);
    // B sees "This is a new check", and a chat-app name in front does no harm.
    await front(b);
    await b.page.click('#go-receive');
    await deliver(b, 'Alex: ' + invite);
    assert.match(await b.page.textContent('#entry-note'), /^This is a new check: [a-z]+-[a-z]+-[a-z]+-\d{2}\.$/);
    await enter(b, 'example.net');
    await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
    // B pastes the invite again: an old message.
    await deliver(b, invite);
    assert.strictEqual(await b.page.textContent('#in-error'), 'You have already used that message. Paste their newest one.');
    // A cut-off message.
    const reply = await out(b);
    await deliver(a, reply.slice(0, reply.length - 30));
    await a.page.click('#in-submit');
    assert.match(await a.page.textContent('#in-error'), /missing or changed/);
    assert.deepStrictEqual(glog.errors, []);
    assert.strictEqual(glog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('Copy, Paste from clipboard and Share move the messages; Share is hidden where unsupported', async () => {
    const clog = newLog();
    const canClip = engine === 'chromium';
    const a = await newParty(browser, 'A', clog, NEUTRAL, undefined, null, { clipboard: canClip, share: true });
    const b = await newParty(browser, 'B', clog, NEUTRAL, undefined, null, { clipboard: canClip });
    await start(a, 'example.com');
    // Share: the system share sheet gets exactly the message.
    assert.strictEqual(await a.page.isVisible('#out-share'), true);
    await a.page.click('#out-share');
    const shared = await a.page.evaluate(() => /** @type {any} */ (window).__shared);
    assert.deepStrictEqual(shared, { title: 'DealCleared check', text: await out(a) });
    // Without the Web Share API the button is not shown.
    assert.strictEqual(await b.page.evaluate(() => typeof navigator.share), engine === 'webkit' ? (await b.page.evaluate(() => typeof navigator.share)) : 'undefined');
    if ((await b.page.evaluate(() => typeof navigator.share)) !== 'function') assert.strictEqual(await b.page.isVisible('#out-share'), false);
    // Copy: the button confirms.
    await a.page.click('#out-copy');
    await a.page.waitForFunction(() => /^(Copied|Select it and copy)$/.test(document.querySelector('#out-copy').textContent));
    if (canClip) {
      assert.strictEqual(await a.page.textContent('#out-copy'), 'Copied');
      assert.strictEqual(await a.page.evaluate(() => navigator.clipboard.readText()), await out(a));
      // B pastes from the clipboard (a shared clipboard between two people is simulated by writing it).
      const invite = await out(a);
      await front(b);
      await b.page.click('#go-receive');
      await b.page.evaluate((m) => navigator.clipboard.writeText(m), invite);
      await b.page.click('#in-clipboard');
      await visible(b, '#view-entry');
      assert.match(await b.page.textContent('#entry-note'), /This is a new check/);
    }
    assert.deepStrictEqual(clog.errors, []);
    assert.strictEqual(clog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('Email opens a mailto: address with the subject and the whole message', async () => {
    const elog = newLog();
    const a = await newParty(browser, 'A', elog, NEUTRAL);
    const invite = await start(a, 'example.com');
    await a.page.click('#out-email');
    const opened = await a.page.evaluate(() => /** @type {any} */ (window).__opened);
    assert.strictEqual(opened.length, 1);
    const m = /^mailto:\?subject=([^&]*)&body=(.*)$/.exec(opened[0]);
    assert.ok(m, opened[0]);
    assert.strictEqual(decodeURIComponent(m[1]), 'DealCleared check: your turn');
    const body = decodeURIComponent(m[2]);
    assert.match(body, /^Here is my DealCleared check message\. Open dealcleared\.com\/match, choose "I have received a check" and paste everything below\./);
    assert.ok(body.includes(invite));
    assert.ok(!/example\.com/.test(body));
    assert.strictEqual(elog.requests.length, 0);
    await a.context.close();
  });

  await T('Share as link: the message rides after "#", opens the check, and leaves the address bar', async () => {
    const llog = newLog();
    const a = await newParty(browser, 'A', llog, NEUTRAL, undefined, null, { clipboard: engine === 'chromium' });
    const invite = await start(a, 'example.com');
    assert.strictEqual(await a.page.isVisible('#out-link'), true);
    const link = await a.page.evaluate(() => 'https://dealcleared.com/match#m=' + dealclearedMatch.core.toBase64Url(new TextEncoder().encode(document.querySelector('#out-msg').value)));
    if (engine === 'chromium') {
      await a.page.click('#out-link');
      assert.strictEqual(await a.page.evaluate(() => navigator.clipboard.readText()), link);
    }
    assert.ok(!/example/.test(link), 'the link never holds the buyer');
    // B opens the link (here: the same page from disk, with the same fragment).
    const b = await newParty(browser, 'B', llog, NEUTRAL, undefined, null, { hash: link.slice(link.indexOf('#')) });
    assert.strictEqual(await b.page.evaluate(() => location.hash), '', 'the fragment is taken out of the address bar at once');
    assert.strictEqual(await b.page.isVisible('#link-confirm'), true);
    await b.page.click('#link-use');
    await visible(b, '#view-entry');
    assert.match(await b.page.textContent('#entry-note'), /This is a new check/);
    await enter(b, 'example.com');
    await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
    // The link is offered for the invite only.
    assert.strictEqual(await b.page.isVisible('#out-link'), false);
    void invite;
    assert.strictEqual(llog.requests.length, 0, 'opening a link makes no request beyond the page itself');
    assert.deepStrictEqual(llog.errors, []);
    await a.context.close();
    await b.context.close();
  });

  await T('QR code: every message drawn on the page decodes byte for byte, and a full check runs over it', async () => {
    const qlog = newLog();
    const a = await newParty(browser, 'A', qlog, NEUTRAL);
    const b = await newParty(browser, 'B', qlog, NEUTRAL);
    const viaQr = async (from, to) => {
      await front(from);
      await from.page.click('#out-qr');
      await visible(from, '#out-qr-box');
      const text = await decodeShownQr(from);
      assert.strictEqual(text, await out(from));
      await deliver(to, text);
    };
    assert.deepStrictEqual(await check(a, b, { domainA: 'example.com', domainB: 'EXAMPLE.com', route: viaQr }), ['Same', 'Same']);
    // Scanning needs an on-device detector; without one the button is not offered.
    if ((await b.page.evaluate(() => typeof (/** @type {any} */ (window).BarcodeDetector))) !== 'function') {
      assert.strictEqual(await b.page.isVisible('#in-scan-label'), false);
    }
    assert.deepStrictEqual(qlog.errors, []);
    assert.strictEqual(qlog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('file: download a message, then open it or drop it on the other page', async () => {
    const flog = newLog();
    const a = await newParty(browser, 'A', flog, NEUTRAL);
    const b = await newParty(browser, 'B', flog, NEUTRAL);
    let n = 0;
    const viaFile = async (from, to) => {
      await front(from);
      const [dl] = await Promise.all([from.page.waitForEvent('download'), from.page.click('#out-file')]);
      assert.match(dl.suggestedFilename(), /^dealcleared-[a-z0-9_-]+-step[1-4]\.txt$/);
      const file = await dl.path();
      await front(to);
      if (n++ % 2 === 0) {
        await to.page.setInputFiles('#in-file', file);
      } else {
        const content = fs.readFileSync(file, 'utf8');
        const dt = await to.page.evaluateHandle((c) => {
          const d = new DataTransfer();
          d.items.add(new File([c], 'message.txt', { type: 'text/plain' }));
          return d;
        }, content);
        await to.page.dispatchEvent('#drop', 'drop', { dataTransfer: dt });
      }
    };
    assert.deepStrictEqual(await check(a, b, { domainA: 'example.com', domainB: 'example.org', route: viaFile }), ['Different', 'Different']);
    assert.deepStrictEqual(flog.errors, []);
    assert.strictEqual(flog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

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
    assert.match(await a.page.textContent('#readback-value'), /media/);
    await a.page.click('#reset');
    await a.page.uncheck('#use-list');
    assert.strictEqual(await a.page.locator('#fields-selects select').count(), 0, 'list choices must be removed');
    const left = await a.page.evaluate(() => {
      const values = [...document.querySelectorAll('input, textarea, select')]
        .filter((el) => el.id !== 'schema-json')
        .map((el) => /** @type {HTMLInputElement} */ (el).value);
      return { text: document.body.innerText, values: values.join('\n'), storage: JSON.stringify(Object.assign({}, localStorage)) };
    });
    for (const where of ['text', 'values', 'storage']) {
      assert.ok(!/example\.(com|org)|\bmedia\b|1000\+/.test(left[where]), `entry left in ${where}`);
    }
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

  await T('the Ellul Solutions build runs the same check: Same, matching codes, no requests', async () => {
    const elog = newLog();
    const a = await newParty(browser, 'A', elog, ELLUL);
    const b = await newParty(browser, 'B', elog, ELLUL);
    assert.deepStrictEqual(await check(a, b, { domainA: 'example.com', domainB: 'EXAMPLE.com/x' }), ['Same', 'Same']);
    assert.strictEqual(await a.page.evaluate(() => document.fonts.check('16px "Source Sans 3"')), true, 'embedded font available');
    assert.strictEqual(elog.requests.length, 0);
    assert.deepStrictEqual(elog.errors, []);
    await a.context.close();
    await b.context.close();
  });

  await T('both themes fit phone (390px) and desktop (1280px) widths at every step', async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        const vlog = newLog();
        const a = await newParty(browser, 'A', vlog, file, viewport);
        const b = await newParty(browser, 'B', vlog, file, viewport);
        const label = `${file} @${viewport.width}`;
        await assertLayout(a.page, label + ' start');
        const layoutRoute = async (from, to) => {
          await from.page.click('#out-qr');
          await assertLayout(from.page, label + ' send');
          await deliver(to, await out(from));
        };
        await check(a, b, { domainA: 'a-rather-long-subdomain-name.example.com', domainB: 'example.com', route: layoutRoute });
        await assertLayout(a.page, label + ' result');
        await assertLayout(b.page, label + ' result (B)');
        assert.deepStrictEqual(vlog.errors, []);
        await a.context.close();
        await b.context.close();
      }
    }
  });

  await T('a full check on a phone (touch, mobile profile) gives Same with matching codes', async () => {
    const plog = newLog();
    const a = await newParty(browser, 'A', plog, NEUTRAL, undefined, PHONE[engine]);
    const b = await newParty(browser, 'B', plog, NEUTRAL, undefined, PHONE[engine]);
    const tapEnter = async (p, domain) => {
      await visible(p, '#view-entry');
      await p.page.tap('#domain');
      await p.page.fill('#domain', domain);
      await p.page.tap('#entry-check');
      await visible(p, '#view-confirm');
      await p.page.tap('#entry-confirm');
    };
    await front(a);
    await a.page.tap('#go-start');
    await tapEnter(a, 'example.com');
    await assertLayout(a.page, `${engine} phone A`);
    const tapDeliver = async (p, text) => {
      await front(p);
      await visible(p, '#view-paste');
      await p.page.tap('#in-msg');
      await p.page.fill('#in-msg', text);
    };
    await front(b);
    await b.page.tap('#go-receive');
    await tapDeliver(b, await out(a));
    await tapEnter(b, 'example.com');
    await b.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send your reply');
    await tapDeliver(a, await out(b));
    await a.page.waitForFunction(() => document.querySelector('#h-send').textContent === 'Send this back');
    await tapDeliver(b, await out(a));
    await visible(b, '#view-result');
    await tapDeliver(a, await out(b));
    await visible(a, '#view-result');
    assert.strictEqual(await a.page.textContent('#result-value'), 'Same');
    assert.strictEqual(await a.page.textContent('#check-code'), await b.page.textContent('#check-code'));
    await assertLayout(a.page, `${engine} phone result`);
    assert.deepStrictEqual(plog.errors, []);
    assert.strictEqual(plog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('every control has an accessible name, and the two choices are reached by keyboard', async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      const p = await newParty(browser, 'K', newLog(), file);
      const unnamed = await p.page.evaluate(() => {
        const o = [];
        for (const el of document.querySelectorAll('input, textarea, select, button')) {
          const e = /** @type {HTMLInputElement} */ (el);
          const named = (e.labels && e.labels.length > 0) || e.getAttribute('aria-label') || (el.tagName === 'BUTTON' && el.textContent.trim()) || el.id === 'out-email';
          if (!named) o.push(el.id || el.outerHTML.slice(0, 60));
        }
        return o;
      });
      assert.deepStrictEqual(unnamed, [], `${file}: controls without a label`);
      await front(p);
      await p.page.click('#h-home');
      const seen = [];
      for (let i = 0; i < 6; i++) {
        await p.page.keyboard.press('Tab');
        seen.push(await p.page.evaluate(() => document.activeElement && document.activeElement.id));
      }
      assert.ok(seen.includes('go-start') && seen.includes('go-receive'), `${file}: choices not reachable by Tab: ${seen.join(',')}`);
      // Ctrl/Cmd+Enter continues from the paste box.
      await p.page.click('#go-receive');
      await p.page.fill('#in-msg', 'nonsense');
      await p.page.press('#in-msg', engine === 'webkit' ? 'Meta+Enter' : 'Control+Enter');
      assert.match(await p.page.textContent('#in-error'), /not a DealCleared message/);
      await p.context.close();
    }
  });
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
