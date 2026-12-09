#!/usr/bin/env node
'use strict';
/**
 * End-to-end test in real browsers through Playwright. Not part of `npm test`, because it needs a
 * browser. Run with: npm run test:browser
 *
 * For each browser engine, opens the released pages from disk (file://) as two parties, plays full
 * checks through the user interface, and asserts:
 *   - the expected result (Same / Different) and matching check codes on both sides;
 *   - zero network requests other than loading the page itself;
 *   - zero Content-Security-Policy violations and zero page errors;
 *   - the run limit refuses a third run, and "Start over" leaves no entry in the page;
 *   - both themes lay out without horizontal scrolling at phone (390px) and desktop (1280px) width,
 *     and every control has an accessible name.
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

const ROOT = path.resolve(__dirname, '../..');
const NEUTRAL = 'dealcleared-match.html';
const ELLUL = 'dealcleared-match-ellul.html';
const url = (f) => 'file://' + path.join(ROOT, f);

const explicit = process.env.DCM_BROWSERS ? process.env.DCM_BROWSERS.split(',').map((s) => s.trim()).filter(Boolean) : null;
const ENGINES = explicit || ['chromium', 'firefox', 'webkit'];
// Every engine listed is required. To run fewer on purpose, name them in DCM_BROWSERS.

/** Tests per engine; the run fails unless exactly this many ran and passed in every engine used. */
const EXPECTED_PER_ENGINE = 14;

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

async function newParty(browser, name, log, file, viewport = { width: 1280, height: 900 }, profile = null) {
  const context = await browser.newContext(Object.assign({ acceptDownloads: true }, profile || { viewport }));
  const page = await context.newPage();
  const self = url(file);
  page.on('request', (r) => {
    if (r.url() !== self) log.requests.push(r);
  });
  page.on('requestfailed', (r) => {
    if (r.failure() && /csp|blocked|content security/i.test(r.failure().errorText)) log.blocked.add(r);
  });
  page.on('response', (r) => {
    if (r.url() !== self) log.responses.push(`${name}: ${r.status()} ${r.url()}`);
  });
  page.on('websocket', (w) => log.responses.push(`${name}: websocket ${w.url()}`));
  page.on('pageerror', (e) => log.errors.push(`${name}: ${e.message}`));
  page.on('dialog', (d) => d.accept()); // "Stop this check?" on Start over mid-check
  page.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(`${name} console: ${m.text()}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = /** @type {any} */ (window);
      (w.__cspViolations = w.__cspViolations || []).push(e.violatedDirective + ' ' + e.blockedURI);
    });
  });
  await page.goto(self);
  await page.waitForSelector('#lib-status.ok', { timeout: 30000 });
  return { context, page, name };
}

/**
 * Bring a party's window to the front before acting in it, as a person would. (In Firefox, typing
 * into a window that is not in front goes to whatever element has focus there.)
 */
async function front(p) {
  await p.page.bringToFront();
  return p;
}

async function setup(p, { deal, role, domain }) {
  await front(p);
  await p.page.fill('#deal-ref', deal);
  await p.page.check(`input[name=role][value=${role}]`);
  await p.page.check('input[name=mode][value=domain]');
  await p.page.click('#deal-next');
  await p.page.fill('#domain-1', domain);
  await p.page.fill('#domain-2', domain);
  await p.page.click('#entry-check');
  await p.page.check('#readback-ok');
  await p.page.click('#entry-seal');
  const [dl] = await Promise.all([p.page.waitForEvent('download'), p.page.click('#opening-download')]);
  const opening = fs.readFileSync(await dl.path(), 'utf8');
  await p.page.check('#opening-saved');
  return { commit: await p.page.inputValue('#my-commit'), opening };
}

async function exchange(a, b, { retry = false } = {}) {
  await front(a);
  if (retry) await a.page.check('#retry-agreed');
  await a.page.click('#compare-start');
  const pass = async (from, to) => {
    const block = await from.page.inputValue('#out-block');
    await front(to);
    await to.page.waitForSelector('#in-box:not([hidden])');
    await to.page.click('#in-block'); // into the box first, as a person would
    await to.page.fill('#in-block', block);
    await to.page.click('#in-submit');
  };
  if (retry) {
    await front(b);
    await b.page.check('#retry-agreed');
  }
  await pass(a, b); // 1
  await b.page.waitForFunction(() => document.querySelector('#out-label').textContent.includes('step 2'));
  await pass(b, a); // 2
  await a.page.waitForFunction(() => document.querySelector('#out-label').textContent.includes('step 3'));
  await pass(a, b); // 3
  await b.page.waitForSelector('#sec-result:not([hidden])');
  await pass(b, a); // 4
  await a.page.waitForSelector('#sec-result:not([hidden])');
  const codes = [await a.page.textContent('#check-code'), await b.page.textContent('#check-code')];
  assert.match(codes[0], /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.strictEqual(codes[0], codes[1], 'both sides must show the same check code');
  return [await a.page.textContent('#result-value'), await b.page.textContent('#result-value')];
}

async function fullCheck(browser, log, { deal, domainA, domainB, reuse, file = NEUTRAL }) {
  const a = reuse ? reuse.a : await newParty(browser, 'A', log, file);
  const b = reuse ? reuse.b : await newParty(browser, 'B', log, file);
  if (reuse) {
    await (await front(a)).page.click('#reset');
    await (await front(b)).page.click('#reset');
  }
  const ca = await setup(a, { deal, role: 'initiator', domain: domainA });
  const cb = await setup(b, { deal, role: 'responder', domain: domainB });
  await front(a);
  await a.page.fill('#their-commit', cb.commit);
  await a.page.click('#seal-next');
  await front(b);
  await b.page.fill('#their-commit', ca.commit);
  await b.page.click('#seal-next');
  return { a, b, ca, cb };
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
    const out = { scroll: doc.scrollWidth, width: window.innerWidth, overflow: [] };
    for (const el of document.querySelectorAll('input, textarea, select, button, h1, h2, .brand, .readback, section')) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) continue;
      if (box.left < -1 || box.right > window.innerWidth + 1) out.overflow.push(`${el.tagName}#${el.id || el.className}: ${box.left}-${box.right}`);
    }
    return out;
  });
  assert.ok(r.scroll <= r.width, `${label}: page scrolls sideways (${r.scroll} > ${r.width})`);
  assert.deepStrictEqual(r.overflow, [], `${label}: elements overflow the viewport`);
}

async function runEngine(engine, browser) {
  const log = newLog();
  const escaped = () => log.requests.filter((r) => !log.blocked.has(r)).map((r) => `${r.method()} ${r.url()}`);
  let parties;
  const T = (name, fn) => t(engine, name, fn);

  await T('same domain (different spellings) gives Same on both sides', async () => {
    parties = await fullCheck(browser, log, { deal: 'E2E-001', domainA: 'https://www.Example.com/', domainB: 'example.com' });
    const [ra, rb] = await exchange(parties.a, parties.b);
    assert.strictEqual(ra, 'Same');
    assert.strictEqual(rb, 'Same');
  });

  await T('the downloaded opening verifies against the posted fingerprint in the page', async () => {
    const { a, ca } = parties;
    await front(a);
    await a.page.click('#h-verify');
    await a.page.fill('#verify-commit', ca.commit);
    await a.page.fill('#verify-opening', ca.opening);
    await a.page.click('#verify-run');
    const txt = await a.page.textContent('#verify-result');
    assert.ok(txt.startsWith('Valid.'), txt);
    await a.page.fill('#verify-opening', ca.opening.replace('example.com', 'example.net'));
    await a.page.click('#verify-run');
    assert.ok((await a.page.textContent('#verify-result')).startsWith('Not valid.'));
  });

  await T('agreed retry on the same deal, different domains, gives Different', async () => {
    const p = await fullCheck(browser, log, { deal: 'E2E-001', domainA: 'example.com', domainB: 'example.org', reuse: parties });
    const [ra, rb] = await exchange(p.a, p.b, { retry: true });
    assert.strictEqual(ra, 'Different');
    assert.strictEqual(rb, 'Different');
  });

  await T('a third run of the same deal is refused, already in step 1', async () => {
    for (const p of [parties.a, parties.b]) {
      await front(p);
      await p.page.click('#reset');
      await p.page.fill('#deal-ref', 'E2E-001');
      await p.page.check(`input[name=role][value=${p === parties.a ? 'initiator' : 'responder'}]`);
      await p.page.click('#deal-next');
      assert.match(await p.page.textContent('#deal-error'), /already been checked 2 times/);
      assert.strictEqual(await p.page.isVisible('#sec-entry'), false, 'no entry may be asked for a used-up deal');
    }
  });

  await T('guidance for common mistakes (from the non-technical walkthrough)', async () => {
    const glog = newLog();
    const a = await newParty(browser, 'A', glog, NEUTRAL);
    const b = await newParty(browser, 'B', glog, NEUTRAL);
    // Both choose "The other side starts": the waiting text says what to do.
    for (const p of [a, b]) {
      await front(p);
      await p.page.fill('#deal-ref', 'E2E-GUIDE');
      await p.page.check('input[name=role][value=responder]');
      await p.page.click('#deal-next');
      // A link to a page on a shared site: the ignored path is shown as a warning.
      await p.page.fill('#domain-1', 'https://social.example/examplebuyer');
      await p.page.fill('#domain-2', 'social.example/examplebuyer');
      await p.page.click('#entry-check');
      assert.strictEqual(await p.page.getAttribute('#readback-note', 'class'), 'note warn');
      assert.match(await p.page.textContent('#readback-note'), /every buyer on it would count as the Same/);
      assert.match(await p.page.textContent('label:has(#readback-ok)'), /not a shared site/);
      // The international-domain note must never tell people to post the domain.
      assert.ok(!/confirm the xn-- form with the other side/.test(await p.page.textContent('body')));
      await p.page.check('#readback-ok');
      await p.page.click('#entry-seal');
      // The proof file must be downloaded before it can be ticked as saved.
      assert.strictEqual(await p.page.isDisabled('#opening-saved'), true);
      await Promise.all([p.page.waitForEvent('download'), p.page.click('#opening-download')]);
      assert.strictEqual(await p.page.isDisabled('#opening-saved'), false);
      await p.page.check('#opening-saved');
    }
    const ca = await a.page.inputValue('#my-commit');
    const cb = await b.page.inputValue('#my-commit');
    for (const [p, theirs] of [[a, cb], [b, ca]]) {
      await front(p);
      await p.page.click('#their-commit');
      await p.page.fill('#their-commit', theirs);
      await p.page.click('#seal-next');
      assert.match(await p.page.textContent('#compare-intro'), /exactly one of you chose "I start"/);
    }
    // A starts over and chooses "I start": confirmation is asked only while a run is open.
    await front(a);
    let asked = 0;
    a.page.on('dialog', () => asked++);
    await a.page.click('#reset');
    assert.strictEqual(asked, 1, 'Start over mid-check asks for confirmation');
    await setup(a, { deal: 'E2E-GUIDE', role: 'initiator', domain: 'example.com' });
    await front(a);
    await a.page.click('#their-commit');
    await a.page.fill('#their-commit', cb);
    await a.page.click('#seal-next');
    await a.page.click('#compare-start');
    // During the check only the blocks show: no start button, retry box or run count.
    assert.strictEqual(await a.page.isVisible('#compare-start'), false);
    assert.strictEqual(await a.page.isVisible('#retry-row'), false);
    assert.match(await a.page.textContent('#limit-status'), /Check in progress/);
    // B's page is still waiting from before; it gets the first block, which B pastes as is,
    // with a chat-app name in front.
    const block1 = await a.page.inputValue('#out-block');
    await front(b);
    await b.page.click('#in-block');
    await b.page.fill('#in-block', 'Alex: ' + block1);
    await b.page.click('#in-submit');
    await b.page.waitForFunction(() => document.querySelector('#out-label').textContent.includes('step 2'));
    // Pasting the old block 1 again: a plain message naming the step to paste.
    await b.page.fill('#in-block', block1);
    await b.page.click('#in-submit');
    assert.match(await b.page.textContent('#compare-error'), /older block/);
    // Finish: the result is scrolled into view and says how to retry.
    const pass = async (from, to) => {
      const blk = await from.page.inputValue('#out-block');
      await front(to);
      await to.page.click('#in-block');
      await to.page.fill('#in-block', blk);
      await to.page.click('#in-submit');
    };
    await pass(b, a);
    await a.page.waitForFunction(() => document.querySelector('#out-label').textContent.includes('step 3'));
    await pass(a, b);
    await b.page.waitForSelector('#sec-result:not([hidden])');
    await pass(b, a);
    await a.page.waitForSelector('#sec-result:not([hidden])');
    for (const p of [a, b]) {
      assert.strictEqual(await p.page.textContent('#result-value'), 'Different');
      assert.match(await p.page.textContent('#result-retry'), /You get one retry/);
      assert.match(await p.page.textContent('#result-explain'), /If both codes and both results match, the result is genuine/);
      const inView = await p.page.evaluate(() => {
        const r = document.getElementById('result-value').getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      });
      assert.ok(inView, 'the result is scrolled into view');
    }
    assert.deepStrictEqual(glog.errors, []);
    assert.strictEqual(glog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('"Start over" leaves no entry anywhere in the page or its storage', async () => {
    const { a } = parties;
    await front(a);
    if (await a.page.isVisible('#reset')) await a.page.click('#reset');
    // Also in list mode: make choices, check them, then start over.
    await a.page.fill('#deal-ref', 'E2E-FIELDS');
    await a.page.check('input[name=role][value=initiator]');
    await a.page.check('input[name=mode][value=fields]');
    await a.page.click('#deal-next');
    await a.page.waitForSelector('#field-region');
    await a.page.selectOption('#field-region', 'north');
    await a.page.selectOption('#field-sector', 'media');
    await a.page.selectOption('#field-size', '1000+');
    await a.page.click('#entry-check');
    assert.match(await a.page.textContent('#readback-value'), /media/);
    await a.page.click('#reset');
    assert.strictEqual(await a.page.locator('#fields-selects select').count(), 0, 'list choices must be removed');
    assert.strictEqual(await a.page.isChecked('input[name=mode][value=domain]'), true, 'mode is back to the default');
    assert.strictEqual(await a.page.isChecked('input[name=role][value=initiator]'), false, 'who starts must be chosen again');
    const left = await a.page.evaluate(() => {
      // The list definition (#schema-json) holds the options, not anyone's entry.
      const values = [...document.querySelectorAll('input, textarea, select')]
        .filter((el) => el.id !== 'schema-json')
        .map((el) => /** @type {HTMLInputElement} */ (el).value);
      return { text: document.body.innerText, values: values.join('\n'), storage: JSON.stringify(Object.assign({}, localStorage)) };
    });
    for (const where of ['text', 'values', 'storage']) {
      assert.ok(!/example\.(com|org)|\bmedia\b|1000\+/.test(left[where]), `entry left in ${where}`);
    }
  });

  await T('international entries show both the Unicode and the xn-- form', async () => {
    const { a } = parties;
    await front(a);
    await a.page.fill('#deal-ref', 'E2E-IDN');
    await a.page.check('input[name=role][value=initiator]');
    await a.page.click('#deal-next');
    await a.page.fill('#domain-1', 'xn--bcher-kva.example');
    await a.page.fill('#domain-2', 'bücher.example');
    await a.page.click('#entry-check');
    assert.strictEqual(await a.page.textContent('#readback-value'), 'bücher.example (xn--bcher-kva.example)');
    assert.match(await a.page.textContent('#readback-note'), /xn--bcher-kva\.example/);
    await a.page.fill('#domain-1', 'xn--abc.example');
    await a.page.fill('#domain-2', 'xn--abc.example');
    await a.page.click('#entry-check');
    assert.match(await a.page.textContent('#entry-error'), /invalid international/);
    await a.page.click('#reset');
  });

  await T('no network requests were made by either party', async () => {
    assert.strictEqual(log.requests.length, 0, 'no request should even be attempted during a check');
    assert.deepStrictEqual(log.responses, []);
  });

  await T('no Content-Security-Policy violations and no page errors', async () => {
    for (const p of [parties.a, parties.b]) {
      const v = await p.page.evaluate(() => /** @type {any} */ (window).__cspViolations || []);
      assert.deepStrictEqual(v, []);
    }
    assert.deepStrictEqual(log.errors, []);
  });

  await T('fetch, XHR, WebSocket and sendBeacon are all blocked by the page policy', async () => {
    const r = await parties.a.page.evaluate(async () => {
      const out = {};
      try {
        await fetch('https://example.com/');
        out.fetch = 'allowed';
      } catch (e) {
        out.fetch = 'blocked';
      }
      try {
        const x = new XMLHttpRequest();
        x.open('GET', 'https://example.com/', false);
        x.send();
        out.xhr = 'allowed';
      } catch (e) {
        out.xhr = 'blocked';
      }
      try {
        new WebSocket('wss://example.com/');
        out.ws = 'created';
      } catch (e) {
        out.ws = 'blocked';
      }
      // sendBeacon returns true when it queues the beacon; CSP then blocks the send itself,
      // which shows up as a violation and as the absence of any request.
      out.beacon = navigator.sendBeacon('https://example.com/', 'x') ? 'queued' : 'refused';
      await new Promise((r) => setTimeout(r, 500));
      out.connectViolations = (/** @type {any} */ (window).__cspViolations || []).filter((v) => v.startsWith('connect-src')).length;
      return out;
    });
    console.log('     probe:', JSON.stringify(r));
    assert.strictEqual(r.fetch, 'blocked');
    assert.strictEqual(r.xhr, 'blocked');
    // Chromium reports all four; other engines may not report the beacon as a violation.
    if (engine === 'chromium') assert.strictEqual(r.connectViolations, 4, 'fetch, XHR, WebSocket and beacon should each be stopped by connect-src');
    else assert.ok(r.connectViolations >= 3, 'fetch, XHR and WebSocket should each be stopped by connect-src');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepStrictEqual(escaped(), [], 'every attempted request must be blocked by the CSP');
    assert.deepStrictEqual(log.responses, [], 'nothing may come back from the network');
  });

  await T('the Ellul Solutions build runs the same check: Same, matching codes, no requests', async () => {
    const elog = newLog();
    const p = await fullCheck(browser, elog, { deal: 'E2E-ELLUL', domainA: 'example.com', domainB: 'EXAMPLE.com/x', file: ELLUL });
    const [ra, rb] = await exchange(p.a, p.b);
    assert.deepStrictEqual([ra, rb], ['Same', 'Same']);
    assert.strictEqual(await p.a.page.evaluate(() => document.fonts.check('16px "Source Sans 3"')), true, 'embedded font available');
    assert.match(await p.a.page.evaluate(() => getComputedStyle(document.body).fontFamily), /Source Sans 3/);
    assert.strictEqual(elog.requests.length, 0);
    assert.deepStrictEqual(elog.errors, []);
    for (const q of [p.a, p.b]) assert.deepStrictEqual(await q.page.evaluate(() => /** @type {any} */ (window).__cspViolations || []), []);
    await p.a.context.close();
    await p.b.context.close();
  });

  await T('both themes fit phone (390px) and desktop (1280px) widths at every step', async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
        const vlog = newLog();
        const a = await newParty(browser, 'A', vlog, file, viewport);
        const b = await newParty(browser, 'B', vlog, file, viewport);
        const label = `${file} @${viewport.width}`;
        await assertLayout(a.page, label + ' start');
        const ca = await setup(a, { deal: 'E2E-LAYOUT-' + viewport.width, role: 'initiator', domain: 'a-rather-long-subdomain-name.example.com' });
        const cb = await setup(b, { deal: 'E2E-LAYOUT-' + viewport.width, role: 'responder', domain: 'example.com' });
        await front(a);
        await a.page.fill('#their-commit', cb.commit);
        await a.page.click('#seal-next');
        await front(b);
        await b.page.fill('#their-commit', ca.commit);
        await b.page.click('#seal-next');
        await assertLayout(a.page, label + ' sealed');
        await exchange(a, b);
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
    const tapParty = async (name) => newParty(browser, name, plog, NEUTRAL, undefined, PHONE[engine]);
    const a = await tapParty('A');
    const b = await tapParty('B');
    // Drive it with taps instead of clicks where a person would tap.
    for (const p of [a, b]) {
      await front(p);
      // A person taps into a box before typing (and Firefox needs that to direct the typing).
      const type = async (sel, text) => {
        await p.page.tap(sel);
        await p.page.fill(sel, text);
      };
      await type('#deal-ref', 'E2E-PHONE');
      await p.page.tap(`input[name=role][value=${p === a ? 'initiator' : 'responder'}]`);
      await p.page.tap('#deal-next');
      await type('#domain-1', 'example.com');
      await type('#domain-2', 'example.com');
      await p.page.tap('#entry-check');
      await p.page.tap('#readback-ok');
      await p.page.tap('#entry-seal');
      await Promise.all([p.page.waitForEvent('download'), p.page.tap('#opening-download')]);
      await p.page.tap('#opening-saved');
      await assertLayout(p.page, `${engine} phone ${p.name}`);
    }
    const ca = await a.page.inputValue('#my-commit');
    const cb = await b.page.inputValue('#my-commit');
    await front(a);
    await a.page.tap('#their-commit');
    await a.page.fill('#their-commit', cb);
    await a.page.tap('#seal-next');
    await front(b);
    await b.page.tap('#their-commit');
    await b.page.fill('#their-commit', ca);
    await b.page.tap('#seal-next');
    assert.deepStrictEqual(await exchange(a, b), ['Same', 'Same']);
    await assertLayout(a.page, `${engine} phone result`);
    assert.deepStrictEqual(plog.errors, []);
    assert.strictEqual(plog.requests.length, 0);
    await a.context.close();
    await b.context.close();
  });

  await T('every control has an accessible name and can be reached by keyboard', async () => {
    for (const file of [NEUTRAL, ELLUL]) {
      const p = await newParty(browser, 'K', newLog(), file);
      const unnamed = await p.page.evaluate(() => {
        const out = [];
        for (const el of document.querySelectorAll('input, textarea, select, button')) {
          const e = /** @type {HTMLInputElement} */ (el);
          const named = (e.labels && e.labels.length > 0) || e.getAttribute('aria-label') || (el.tagName === 'BUTTON' && el.textContent.trim());
          if (!named) out.push(el.id || el.outerHTML.slice(0, 60));
        }
        return out;
      });
      assert.deepStrictEqual(unnamed, [], `${file}: controls without a label`);
      // Keyboard: click the page heading (as a person would, to start at the top), then Tab must
      // reach the deal reference and then the role choice.
      await front(p);
      await p.page.click('h1');
      const seen = [];
      for (let i = 0; i < 6; i++) {
        await p.page.keyboard.press('Tab');
        seen.push(await p.page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.getAttribute('name'))));
      }
      assert.ok(seen.includes('deal-ref'), `${file}: deal reference not reachable by Tab: ${seen.join(',')}`);
      assert.ok(seen.includes('role'), `${file}: role choice not reachable by Tab: ${seen.join(',')}`);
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
      console.log('       Install it with the same Playwright version (npx playwright install --with-deps ' + engine + '), or leave it out of DCM_BROWSERS on purpose.');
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
