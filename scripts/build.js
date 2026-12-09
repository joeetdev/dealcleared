#!/usr/bin/env node
'use strict';
/**
 * Reproducible build of the single-file release page, index.html.
 *
 *   node scripts/build.js           build index.html and SHA256SUMS
 *   node scripts/build.js --check   rebuild in memory and confirm the committed files are identical
 *
 * No dependencies, no network, no timestamps: the same sources always give the same bytes.
 * The build refuses to run if any vendored Themis file differs from its pinned SHA-256.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const VENDOR_DIR = 'vendor/wasm-themis-0.15.0';
const VENDOR_SUMS = 'vendor/wasm-themis-0.15.0.sha256';
const OUT = 'index.html';
const SUMS = 'SHA256SUMS';

/** Modules included in the page, in a fixed order. */
const MODULES = [
  'src/main.js',
  'src/core.js',
  'src/themis.js',
  'src/transport.js',
  'src/ui.js',
  `${VENDOR_DIR}/libthemis.js`,
  `${VENDOR_DIR}/context.js`,
  `${VENDOR_DIR}/utils.js`,
  `${VENDOR_DIR}/themis_error.js`,
  `${VENDOR_DIR}/secure_comparator.js`,
];

const read = (p) => fs.readFileSync(path.join(ROOT, p));
const sha256hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sha256b64 = (str) => crypto.createHash('sha256').update(Buffer.from(str, 'utf8')).digest('base64');

function verifyVendor() {
  const lines = read(VENDOR_SUMS).toString('utf8').trim().split('\n');
  const checked = [];
  for (const line of lines) {
    const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!m) throw new Error(`Bad line in ${VENDOR_SUMS}: ${line}`);
    const actual = sha256hex(read(`${VENDOR_DIR}/${m[2]}`));
    if (actual !== m[1]) throw new Error(`Vendored file ${m[2]} has SHA-256 ${actual}, expected ${m[1]}. Refusing to build.`);
    checked.push(m[2]);
  }
  return checked;
}

function bundle() {
  const parts = [];
  parts.push('(function () {');
  parts.push('var defs = Object.create(null);');
  for (const id of MODULES) {
    const src = read(id).toString('utf8');
    parts.push(`defs[${JSON.stringify(id)}] = function (module, exports, require) {\n${src}\n};`);
  }
  parts.push(`var cache = Object.create(null);
function resolve(from, req) {
  if (req.charAt(0) !== '.') throw new Error('blindmatch: module "' + req + '" is not available in the browser');
  var segs = from.split('/'); segs.pop();
  var reqSegs = req.split('/');
  for (var i = 0; i < reqSegs.length; i++) {
    var s = reqSegs[i];
    if (s === '..') segs.pop(); else if (s !== '.' && s !== '') segs.push(s);
  }
  var id = segs.join('/');
  if (!/\\.js$/.test(id)) id += '.js';
  if (!defs[id]) throw new Error('blindmatch: unknown module ' + id);
  return id;
}
function load(id) {
  if (cache[id]) return cache[id].exports;
  var m = { exports: {} };
  cache[id] = m;
  defs[id].call(m.exports, m, m.exports, function (req) { return load(resolve(id, req)); });
  return m.exports;
}
load('src/main.js');
})();`);
  return parts.join('\n');
}

function wrap(str, width) {
  const out = [];
  for (let i = 0; i < str.length; i += width) out.push(str.slice(i, i + width));
  return out.join('\n');
}

function build() {
  const vendorFiles = verifyVendor();
  const pkg = JSON.parse(read('package.json').toString('utf8'));
  const core = require(path.join(ROOT, 'src/core.js'));
  const themis = require(path.join(ROOT, 'src/themis.js'));
  if (pkg.version !== core.TOOL_VERSION) throw new Error(`package.json version ${pkg.version} != core TOOL_VERSION ${core.TOOL_VERSION}`);

  const style = read('src/style.css').toString('utf8');
  const script = bundle();
  for (const [name, text] of [['script', script], ['style', style]]) {
    if (/<\/(script|style)|<!--|<script/i.test(text)) throw new Error(`The ${name} contains a sequence that cannot be inlined in HTML.`);
  }
  const wasm = read(`${VENDOR_DIR}/libthemis.wasm`);
  if (sha256hex(wasm) !== themis.THEMIS_WASM_SHA256) throw new Error('libthemis.wasm does not match THEMIS_WASM_SHA256 in src/themis.js');

  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${sha256b64(script)}' 'wasm-unsafe-eval'`,
    `style-src 'sha256-${sha256b64(style)}'`,
    "img-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

  const values = {
    CSP: csp,
    STYLE: style,
    SCRIPT: script,
    WASM_B64: '\n' + wrap(wasm.toString('base64'), 120) + '\n',
    VERSION: pkg.version,
    THEMIS_VERSION: themis.THEMIS_VERSION,
    THEMIS_WASM_SHA256: themis.THEMIS_WASM_SHA256,
  };
  let html = read('src/page.html').toString('utf8');
  // Split/join (not String.replace) so "$" sequences in the inserted text are kept literally.
  for (const [k, v] of Object.entries(values)) {
    const token = `{{${k}}}`;
    const n = html.split(token).length - 1;
    if (n !== 1) throw new Error(`Template token ${token} appears ${n} times, expected 1`);
    html = html.split(token).join(v);
  }
  if (/\{\{[A-Z_]+\}\}/.test(html)) throw new Error('Unfilled template token in page.html');
  const out = Buffer.from(html, 'utf8');
  return { html: out, sha256: sha256hex(out), csp, vendorFiles, modules: MODULES.slice() };
}

function sumsFor(hash) {
  return `${hash}  ${OUT}\n`;
}

if (require.main === module) {
  const r = build();
  if (process.argv.includes('--check')) {
    const committed = fs.existsSync(path.join(ROOT, OUT)) ? read(OUT) : Buffer.alloc(0);
    const sums = fs.existsSync(path.join(ROOT, SUMS)) ? read(SUMS).toString('utf8') : '';
    const same = Buffer.compare(committed, r.html) === 0;
    const sumsOk = sums === sumsFor(r.sha256);
    console.log(`rebuilt   ${OUT} sha256 ${r.sha256}`);
    console.log(`committed ${OUT} sha256 ${sha256hex(committed)}`);
    console.log(same ? 'index.html: identical' : 'index.html: DIFFERENT');
    console.log(sumsOk ? 'SHA256SUMS: matches' : 'SHA256SUMS: DOES NOT MATCH');
    process.exit(same && sumsOk ? 0 : 1);
  }
  fs.writeFileSync(path.join(ROOT, OUT), r.html);
  fs.writeFileSync(path.join(ROOT, SUMS), sumsFor(r.sha256));
  console.log(`vendored files verified: ${r.vendorFiles.length}`);
  console.log(`wrote ${OUT} (${r.html.length} bytes)`);
  console.log(`sha256 ${r.sha256}`);
}

module.exports = { build, sumsFor, MODULES, OUT, SUMS };
