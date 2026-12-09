#!/usr/bin/env node
// @ts-check
'use strict';
/**
 * Check a hosted copy of the page (acceptance B2 and B3):
 *   - the body is byte-identical to the release file: its SHA-256 matches SHA256SUMS;
 *   - the response carries a Content-Security-Policy *header* that blocks every connection.
 *
 *   node scripts/check-hosted.js                                   checks https://dealcleared.com/match
 *   node scripts/check-hosted.js <url> [release-file-name]
 *
 * Exit code: 0 all checks pass, 1 a check failed, 2 the URL could not be fetched.
 * This is a maintainer tool. It is the only network code in the repository, and it is never part of
 * a release file or of the MCP package.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_URL = 'https://dealcleared.com/match';
const DEFAULT_FILE = 'dealcleared-match.html';

/**
 * Pure check of a fetched response against SHA256SUMS. Exported for the tests.
 * @param {{status: number, headers: Record<string, string|string[]|undefined>, body: Buffer}} res
 * @param {string} sums contents of SHA256SUMS
 * @param {string} file release file the URL should serve
 * @returns {{ok: boolean, lines: string[]}}
 */
function evaluate(res, sums, file) {
  /** @type {string[]} */
  const lines = [];
  let ok = true;
  /** @param {boolean} good @param {string} text */
  const report = (good, text) => {
    lines.push(`${good ? 'ok  ' : 'FAIL'} ${text}`);
    if (!good) ok = false;
  };
  const m = new RegExp(`^([0-9a-f]{64})  ${file.replace(/[.]/g, '\\.')}$`, 'm').exec(sums);
  if (!m) return { ok: false, lines: [`FAIL ${file} is not listed in SHA256SUMS`] };
  report(res.status === 200, `HTTP status ${res.status}`);
  const actual = crypto.createHash('sha256').update(res.body).digest('hex');
  report(actual === m[1], `body SHA-256 ${actual} ${actual === m[1] ? 'matches' : 'does NOT match'} SHA256SUMS (${m[1]}) for ${file}`);
  const h = (/** @type {string} */ k) => {
    const v = res.headers[k];
    return Array.isArray(v) ? v.join(', ') : v || '';
  };
  report(/^text\/html\b/i.test(h('content-type')), `Content-Type: ${h('content-type') || '(none)'}`);
  const csp = h('content-security-policy');
  const d = Object.fromEntries(
    csp
      .split(';')
      .map((s) => s.trim().split(/\s+/))
      .filter((a) => a[0])
      .map(([k, ...v]) => [k.toLowerCase(), v])
  );
  report(csp !== '', `Content-Security-Policy header ${csp ? 'present' : 'MISSING (the page carries one in a <meta> tag, but B2 requires the header too)'}`);
  if (csp) {
    report(JSON.stringify(d['connect-src']) === JSON.stringify(["'none'"]), `header connect-src is 'none' (got ${JSON.stringify(d['connect-src'] || null)})`);
    report(JSON.stringify(d['default-src']) === JSON.stringify(["'none'"]), `header default-src is 'none' (got ${JSON.stringify(d['default-src'] || null)})`);
    report(!/unsafe-inline|'unsafe-eval'|\*|https?:/i.test(csp), 'header allows no inline script, eval, wildcard or remote origin');
  }
  return { ok, lines };
}

/**
 * @param {string} url
 * @param {number} [redirects]
 * @returns {Promise<{status: number, headers: Record<string, string|string[]|undefined>, body: Buffer, url: string}>}
 */
function get(url, redirects = 3) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'dealcleared-check-hosted' }, timeout: 20000 }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && loc && redirects > 0) {
        res.resume();
        resolve(get(new URL(loc, url).toString(), redirects - 1));
        return;
      }
      /** @type {Buffer[]} */
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks), url }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}

if (require.main === module) {
  const url = process.argv[2] || DEFAULT_URL;
  const file = process.argv[3] || DEFAULT_FILE;
  const sums = fs.readFileSync(path.join(ROOT, 'SHA256SUMS'), 'utf8');
  get(url).then(
    (res) => {
      console.log(`checked ${res.url}`);
      const r = evaluate(res, sums, file);
      for (const l of r.lines) console.log(l);
      console.log(r.ok ? 'HOSTED COPY OK' : 'HOSTED COPY FAILED');
      process.exit(r.ok ? 0 : 1);
    },
    (e) => {
      console.log(`UNREACHABLE: ${url}: ${e && e.message}`);
      process.exit(2);
    }
  );
}

module.exports = { evaluate, DEFAULT_URL, DEFAULT_FILE };
