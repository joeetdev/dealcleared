#!/usr/bin/env node
'use strict';
/**
 * Optional end-to-end test in a real browser (Chromium via Playwright, if installed).
 * Not part of `npm test`, because it needs a browser. Run with: npm run test:browser
 *
 * Opens the released index.html twice from disk (file://), as two parties, plays a full
 * check through the user interface, and asserts:
 *   - the expected result (Same / Different) on both sides;
 *   - zero network requests other than loading the page itself;
 *   - zero Content-Security-Policy violations and zero page errors;
 *   - the run limit refuses a third run.
 */
const path = require('path');
const assert = require('assert');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (e) {
  console.log('NOT RUN: Playwright is not installed, so the browser test did not run.');
  process.exit(1);
}

const PAGE = 'file://' + path.resolve(__dirname, '../../index.html');
let passed = 0;
let failed = 0;

async function newParty(browser, name, log) {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  // A request counts as having left the page unless Chromium reports it as blocked by the CSP.
  page.on('request', (r) => {
    if (r.url() !== PAGE) log.requests.push(r);
  });
  page.on('requestfailed', (r) => {
    if (r.failure() && r.failure().errorText === 'csp') log.blocked.add(r);
  });
  page.on('response', (r) => {
    if (r.url() !== PAGE) log.responses.push(`${name}: ${r.status()} ${r.url()}`);
  });
  page.on('websocket', (w) => log.responses.push(`${name}: websocket ${w.url()}`));
  page.on('pageerror', (e) => log.errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(`${name} console: ${m.text()}`);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window.__cspViolations = window.__cspViolations || []).push(e.violatedDirective + ' ' + e.blockedURI);
    });
  });
  await page.goto(PAGE);
  await page.waitForSelector('#lib-status.ok', { timeout: 30000 });
  return { context, page, name };
}

async function setup(p, { deal, role, domain }) {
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
  const opening = require('fs').readFileSync(await dl.path(), 'utf8');
  await p.page.check('#opening-saved');
  return { commit: await p.page.inputValue('#my-commit'), opening };
}

async function exchange(a, b, { retry = false } = {}) {
  if (retry) await a.page.check('#retry-agreed');
  await a.page.click('#compare-start');
  const pass = async (from, to) => {
    const block = await from.page.inputValue('#out-block');
    await to.page.waitForSelector('#in-box:not([hidden])');
    await to.page.fill('#in-block', block);
    await to.page.click('#in-submit');
  };
  if (retry) await b.page.check('#retry-agreed');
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

async function fullCheck(browser, log, { deal, domainA, domainB, reuse }) {
  const a = reuse ? reuse.a : await newParty(browser, 'A', log);
  const b = reuse ? reuse.b : await newParty(browser, 'B', log);
  if (reuse) {
    await a.page.click('#reset');
    await b.page.click('#reset');
  }
  const ca = await setup(a, { deal, role: 'initiator', domain: domainA });
  const cb = await setup(b, { deal, role: 'responder', domain: domainB });
  await a.page.fill('#their-commit', cb.commit);
  await a.page.click('#seal-next');
  await b.page.fill('#their-commit', ca.commit);
  await b.page.click('#seal-next');
  return { a, b, ca, cb };
}

async function t(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n     ') : e}`);
  }
}

(async () => {
  const browser = await chromium.launch();
  const log = { requests: [], blocked: new Set(), responses: [], errors: [] };
  const escaped = () => log.requests.filter((r) => !log.blocked.has(r)).map((r) => `${r.method()} ${r.url()}`);
  let parties;

  await t('same domain (different spellings) gives Same on both sides', async () => {
    parties = await fullCheck(browser, log, { deal: 'E2E-001', domainA: 'https://www.Example.com/', domainB: 'example.com' });
    const [ra, rb] = await exchange(parties.a, parties.b);
    assert.strictEqual(ra, 'Same');
    assert.strictEqual(rb, 'Same');
  });

  await t('the downloaded opening verifies against the posted fingerprint in the page', async () => {
    const { a, ca } = parties;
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

  await t('agreed retry on the same deal, different domains, gives Different', async () => {
    const p = await fullCheck(browser, log, { deal: 'E2E-001', domainA: 'example.com', domainB: 'example.org', reuse: parties });
    const [ra, rb] = await exchange(p.a, p.b, { retry: true });
    assert.strictEqual(ra, 'Different');
    assert.strictEqual(rb, 'Different');
  });

  await t('a third run of the same deal is refused', async () => {
    await fullCheck(browser, log, { deal: 'E2E-001', domainA: 'example.com', domainB: 'example.com', reuse: parties });
    assert.ok(await parties.a.page.isDisabled('#compare-start'), 'start button should be disabled');
    const status = await parties.a.page.textContent('#limit-status');
    assert.match(status, /No more checks/);
  });

  await t('no network requests were made by either party', async () => {
    assert.strictEqual(log.requests.length, 0, 'no request should even be attempted during a check');
    assert.deepStrictEqual(log.responses, []);
  });

  await t('no Content-Security-Policy violations and no page errors', async () => {
    for (const p of [parties.a, parties.b]) {
      const v = await p.page.evaluate(() => window.__cspViolations || []);
      assert.deepStrictEqual(v, []);
    }
    assert.deepStrictEqual(log.errors, []);
  });

  await t('fetch, XHR, WebSocket and sendBeacon are all blocked by the page policy', async () => {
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
      out.connectViolations = (window.__cspViolations || []).filter((v) => v.startsWith('connect-src')).length;
      return out;
    });
    console.log('     probe:', JSON.stringify(r));
    assert.strictEqual(r.fetch, 'blocked');
    assert.strictEqual(r.xhr, 'blocked');
    assert.strictEqual(r.connectViolations, 4, 'fetch, XHR, WebSocket and beacon should each be stopped by connect-src');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepStrictEqual(escaped(), [], 'every attempted request must be blocked by the CSP');
    assert.deepStrictEqual(log.responses, [], 'nothing may come back from the network');
  });

  await browser.close();
  const total = passed + failed;
  console.log(`\nbrowser tests: ${total} | passed: ${passed} | failed: ${failed}`);
  const EXPECTED = 7;
  if (total !== EXPECTED || failed !== 0) {
    console.log(`EXPECTED ${EXPECTED} passing browser tests.`);
    process.exit(1);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
