'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');
const { build, sumsFor, mcpCoreFiles, OUTS } = require('../scripts/build.js');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const read = (p) => fs.readFileSync(path.join(ROOT, p));

test('every vendored file (Themis, the QR reader and the fonts) matches its pinned SHA-256', () => {
  for (const [sums, dir, n] of [['vendor/wasm-themis-0.15.0.sha256', 'vendor/wasm-themis-0.15.0', 7], ['vendor/source-sans-3.052R.sha256', 'vendor/source-sans-3.052R', 2], ['vendor/geist-1.9.2.sha256', 'vendor/geist-1.9.2', 2], ['vendor/jsqr-1.4.0.sha256', 'vendor/jsqr-1.4.0', 2]]) {
    const lines = read(sums).toString().trim().split('\n');
    assert.strictEqual(lines.length, n, sums);
    for (const l of lines) {
      const [hash, file] = l.split('  ');
      assert.strictEqual(sha(read(dir + '/' + file)), hash, file);
    }
    assert.deepStrictEqual(fs.readdirSync(path.join(ROOT, dir)).sort(), lines.map((l) => l.split('  ')[1]).sort(), `${dir} holds only pinned files`);
  }
});

test('the pinned version and hashes are recorded consistently', () => {
  const { THEMIS_VERSION, THEMIS_WASM_SHA256 } = require('../src/themis.js');
  assert.strictEqual(THEMIS_VERSION, '0.15.0');
  assert.strictEqual(sha(read('vendor/wasm-themis-0.15.0/libthemis.wasm')), THEMIS_WASM_SHA256);
  const vendorDoc = read('vendor/README.md').toString();
  assert.ok(vendorDoc.includes('https://registry.npmjs.org/wasm-themis/-/wasm-themis-0.15.0.tgz'));
  assert.ok(vendorDoc.includes('639906e621af6ee98b1ed0ca47bc81470c708f9d2201ef1040384313cfdf2eba'));
  const readme = read('README.md').toString();
  assert.ok(readme.includes(THEMIS_WASM_SHA256), 'README must state the wasm hash');
  assert.ok(readme.includes('0.15.0'));
  // The QR reader (jsQR 1.4.0): pinned like Themis, recorded in vendor/README.md and NOTICE, and the
  // release files hold exactly the pinned file.
  const jsqr = read('vendor/jsqr-1.4.0/jsQR.js');
  assert.strictEqual(sha(jsqr), 'bc40c8a15196236b2314db0856f72ca0b49980cd5413b8c852a7349f5fee0859');
  assert.ok(vendorDoc.includes('https://registry.npmjs.org/jsqr/-/jsqr-1.4.0.tgz'));
  assert.ok(vendorDoc.includes('b5299b37917a1fe7a8cab9dd5cc6b8accf82663add80abe5bf7761a921cc6602'));
  assert.ok(vendorDoc.includes(sha(jsqr)));
  assert.match(read('NOTICE').toString(), /jsQR[\s\S]*version 1\.4\.0[\s\S]*Apache License, Version 2\.0/);
  assert.match(read('vendor/jsqr-1.4.0/LICENSE').toString(), /Apache License\s+Version 2\.0/);
  // The development copy the tests decode with is the same published package.
  assert.strictEqual(Buffer.compare(jsqr, read('node_modules/jsqr/dist/jsQR.js')), 0);
  const { JSQR_VERSION } = require('../scripts/build.js');
  assert.strictEqual(JSQR_VERSION, '1.4.0');
  for (const f of OUTS) {
    const page = read(f).toString('utf8');
    assert.strictEqual(page.split(jsqr.toString('utf8')).length, 2, `${f} holds the pinned jsQR exactly once`);
    assert.ok(page.includes('QR reader jsQR 1.4.0 (Apache-2.0)'));
  }
});

test('rebuilding gives byte-identical release files', () => {
  const r = build();
  assert.deepStrictEqual(OUTS, ['dealcleared-match.html', 'dealcleared-match-ellul.html']);
  for (const p of r.pages) {
    assert.strictEqual(Buffer.compare(p.html, read(p.out)), 0, `${p.out} is not what the sources build; run node scripts/build.js`);
  }
});

test('each release file has its own SHA-256 in SHA256SUMS and the README', () => {
  const pages = OUTS.map((out) => ({ out, sha256: sha(read(out)) }));
  assert.strictEqual(read('SHA256SUMS').toString(), sumsFor(pages));
  assert.strictEqual(read('SHA256SUMS').toString().trim().split('\n').length, 2);
  const readme = read('README.md').toString();
  for (const p of pages) assert.ok(readme.includes(p.sha256) && readme.includes(p.out), `README must publish the ${p.out} SHA-256`);
});

test('the build is deterministic', () => {
  const a = build();
  const b = build();
  for (let i = 0; i < a.pages.length; i++) {
    assert.strictEqual(a.pages[i].sha256, b.pages[i].sha256);
    assert.strictEqual(Buffer.compare(a.pages[i].html, b.pages[i].html), 0);
  }
});

test('the MCP package uses the core unchanged (byte-identical copies)', () => {
  const files = mcpCoreFiles();
  assert.ok(files.length >= 10);
  for (const [dest, bytes] of files) {
    assert.strictEqual(Buffer.compare(read(dest), bytes), 0, `${dest} differs from its source; run node scripts/build.js`);
  }
});

test('no GitHub Pages, no .nojekyll, no index.html left over', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, '.nojekyll')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'index.html')));
  const docs = ['README.md', 'SECURITY.md', 'NOTICE', 'docs/ARCHITECTURE.md', 'docs/API.md', 'docs/SECURITY-REVIEW.md', 'packages/mcp-local/README.md'];
  for (const d of docs) {
    if (!fs.existsSync(path.join(ROOT, d))) continue;
    const t = read(d).toString();
    if (d === 'docs/SECURITY-REVIEW.md') continue; // records the removal itself
    assert.ok(!/github pages|nojekyll|SFT-0/i.test(t), `${d} still mentions GitHub Pages, .nojekyll or SFT-`);
  }
});

test('no runtime dependencies; dev tools pinned in the lockfile and absent from releases; no CI workflows', () => {
  const pkg = JSON.parse(read('package.json').toString());
  for (const k of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) {
    assert.ok(!pkg[k] || Object.keys(pkg[k]).length === 0, `${k} must be empty`);
  }
  // Development tools only, each pinned to an exact version and recorded in package-lock.json.
  const dev = pkg.devDependencies || {};
  assert.deepStrictEqual(Object.keys(dev).sort(), ['@eslint/js', '@types/node', 'eslint', 'globals', 'jsqr', 'typescript']);
  const lock = JSON.parse(read('package-lock.json').toString());
  assert.strictEqual(lock.lockfileVersion, 3);
  for (const [name, version] of Object.entries(dev)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name} must be pinned exactly`);
    const entry = lock.packages[`node_modules/${name}`];
    assert.ok(entry && entry.version === version && entry.dev === true && /^sha512-/.test(entry.integrity), `${name} in package-lock.json`);
  }
  for (const [k, entry] of Object.entries(lock.packages)) if (k) assert.strictEqual(entry.dev, true, `${k} must be a dev-only package`);
  assert.ok(pkg.scripts.typecheck.includes('tsc --noEmit') && pkg.scripts.lint.includes('--max-warnings 0'));
  // The release files are built only from src/ and vendor/: no development package can reach them.
  const { MODULES } = require('../scripts/build.js');
  for (const m of MODULES) assert.ok(/^(src|vendor)\//.test(m), m);
  for (const f of OUTS) {
    const page = read(f).toString('latin1');
    for (const name of Object.keys(dev)) assert.ok(!page.includes(`node_modules/${name}`), `${f} references ${name}`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, '.github', 'workflows')), '.github/workflows must not exist');
});

test('tests and scripts cannot pass vacuously', () => {
  const pkg = JSON.parse(read('package.json').toString());
  const files = ['package.json', 'test/run.js', 'test/browser/e2e.js', 'packages/mcp-local/package.json']
    .concat(fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.js')).map((f) => 'test/' + f));
  for (const f of files) {
    const t = read(f).toString();
    // Built from pieces so that this file's own source does not match.
    const vacuous = new RegExp(['\\|\\|\\s*tr' + 'ue\\b', '\\|\\|\\s*exit ' + '0', ';\\s*exit ' + '0', '--passWith' + 'NoTests'].join('|'));
    assert.ok(!vacuous.test(t), `${f} has a way to pass without testing`);
  }
  for (const [name, cmd] of Object.entries(pkg.scripts)) assert.ok(!/\|\||;/.test(cmd), `npm script ${name} chains commands`);
  // The browser test exits 0 without running only when DCM_E2E_SKIP=1 is set explicitly.
  const e2e = read('test/browser/e2e.js').toString();
  assert.strictEqual((e2e.match(/process\.exit\(0\)/g) || []).length, 1);
  assert.ok(/if \(process\.env\.DCM_E2E_SKIP === '1'\) \{\s*console\.log\('SKIPPED[^']*'\);\s*process\.exit\(0\);/.test(e2e));
  // The runner fails if the process exits before the suite has reported (re-review 4.5).
  assert.match(read('test/run.js').toString(), /process\.on\('exit'[\s\S]*if \(!finished\)[\s\S]*process\.exitCode = 1/);
  // Every test file is registered with an expected count in the runner.
  const runner = read('test/run.js').toString();
  for (const f of fs.readdirSync(path.join(ROOT, 'test')).filter((x) => x.endsWith('.test.js'))) assert.ok(runner.includes(`'${f}':`), `${f} is not in test/run.js`);
});

test('the hosted-copy checker (scripts/check-hosted.js) accepts only the exact file with a strict CSP header', () => {
  const { evaluate } = require('../scripts/check-hosted.js');
  const sums = read('SHA256SUMS').toString();
  const body = read('dealcleared-match.html');
  const page = body.toString('utf8');
  const metaCsp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page)[1];
  const good = { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': metaCsp }, body };
  assert.strictEqual(evaluate(good, sums, 'dealcleared-match.html').ok, true);
  // One changed byte, a missing or weak CSP header, or the wrong file: each fails.
  const changed = Buffer.from(body);
  changed[changed.length - 2] ^= 1;
  assert.strictEqual(evaluate(Object.assign({}, good, { body: changed }), sums, 'dealcleared-match.html').ok, false);
  assert.strictEqual(evaluate(Object.assign({}, good, { headers: { 'content-type': 'text/html' } }), sums, 'dealcleared-match.html').ok, false);
  const weak = metaCsp.replace("connect-src 'none'", 'connect-src https://example.com');
  assert.strictEqual(evaluate(Object.assign({}, good, { headers: { 'content-type': 'text/html', 'content-security-policy': weak } }), sums, 'dealcleared-match.html').ok, false);
  assert.strictEqual(evaluate(good, sums, 'dealcleared-match-ellul.html').ok, false);
  assert.strictEqual(evaluate(Object.assign({}, good, { status: 404 }), sums, 'dealcleared-match.html').ok, false);
});
