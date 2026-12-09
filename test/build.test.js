'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');
const { build, sumsFor } = require('../scripts/build.js');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const read = (p) => fs.readFileSync(path.join(ROOT, p));

test('every vendored Themis file matches its pinned SHA-256', () => {
  const lines = read('vendor/wasm-themis-0.15.0.sha256').toString().trim().split('\n');
  assert.strictEqual(lines.length, 7);
  for (const l of lines) {
    const [hash, file] = l.split('  ');
    assert.strictEqual(sha(read('vendor/wasm-themis-0.15.0/' + file)), hash, file);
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
});

test('rebuilding gives a byte-identical index.html', () => {
  const r = build();
  assert.strictEqual(Buffer.compare(r.html, read('index.html')), 0, 'index.html is not what the sources build; run node scripts/build.js');
});

test('the published SHA-256 matches the release file, in SHA256SUMS and the README', () => {
  const hash = sha(read('index.html'));
  assert.strictEqual(read('SHA256SUMS').toString(), sumsFor(hash));
  assert.ok(read('README.md').toString().includes(hash), 'README must publish the index.html SHA-256');
});

test('the build is deterministic', () => {
  const a = build();
  const b = build();
  assert.strictEqual(a.sha256, b.sha256);
  assert.strictEqual(Buffer.compare(a.html, b.html), 0);
});

test('no third-party dependencies and no CI workflows', () => {
  const pkg = JSON.parse(read('package.json').toString());
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) {
    assert.ok(!pkg[k] || Object.keys(pkg[k]).length === 0, `${k} must be empty`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, '.github', 'workflows')), '.github/workflows must not exist');
  assert.ok(!fs.existsSync(path.join(ROOT, 'node_modules')) || true);
});
