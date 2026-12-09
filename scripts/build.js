#!/usr/bin/env node
// @ts-check
'use strict';
/**
 * Reproducible build of the single-file release pages, one per theme:
 *
 *   dealcleared-match.html        neutral DealCleared look (the default)
 *   dealcleared-match-ellul.html  the second theme layer (src/themes/ellul.js)
 *
 *   node scripts/build.js           build both pages, SHA256SUMS and the MCP package's core copy
 *   node scripts/build.js --check   rebuild in memory and confirm the committed files are identical
 *
 * No dependencies, no network, no timestamps: the same sources always give the same bytes.
 * The build refuses to run if any vendored file differs from its pinned SHA-256.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TOKENS, THEMES } = require('../src/themes/index.js');

const ROOT = path.resolve(__dirname, '..');
const VENDOR_DIR = 'vendor/wasm-themis-0.15.0';
const VENDOR_SUMS = 'vendor/wasm-themis-0.15.0.sha256';
const FONT_DIR = 'vendor/source-sans-3.052R';
const FONT_SUMS = 'vendor/source-sans-3.052R.sha256';
const GEIST_DIR = 'vendor/geist-1.9.2';
const GEIST_SUMS = 'vendor/geist-1.9.2.sha256';
const JSQR_VERSION = '1.4.0';
const JSQR_DIR = `vendor/jsqr-${JSQR_VERSION}`;
const JSQR_SUMS = `vendor/jsqr-${JSQR_VERSION}.sha256`;
const SUMS = 'SHA256SUMS';
const OUTS = THEMES.map((t) => t.out);
/** Files the MCP package uses unchanged; copied byte for byte into packages/mcp-local/core/. */
const MCP_CORE_DIR = 'packages/mcp-local/core';
const MCP_CORE_FILES = [
  'LICENSE',
  'NOTICE',
  'src/core.js',
  'src/themis.js',
  'src/transport.js',
  `${VENDOR_DIR}/libthemis.js`,
  `${VENDOR_DIR}/libthemis.wasm`,
  `${VENDOR_DIR}/context.js`,
  `${VENDOR_DIR}/utils.js`,
  `${VENDOR_DIR}/themis_error.js`,
  `${VENDOR_DIR}/secure_comparator.js`,
  `${VENDOR_DIR}/LICENSE`,
];

/** Modules included in the page, in a fixed order. */
const MODULES = [
  'src/main.js',
  'src/core.js',
  'src/themis.js',
  'src/transport.js',
  'src/qr.js',
  'src/ui.js',
  `${VENDOR_DIR}/libthemis.js`,
  `${VENDOR_DIR}/context.js`,
  `${VENDOR_DIR}/utils.js`,
  `${VENDOR_DIR}/themis_error.js`,
  `${VENDOR_DIR}/secure_comparator.js`,
  `${JSQR_DIR}/jsQR.js`,
];

/** @type {(p: string) => Buffer} */
const read = (p) => fs.readFileSync(path.join(ROOT, p));
/** @type {(buf: Uint8Array) => string} */
const sha256hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
/** @type {(str: string) => string} */
const sha256b64 = (str) => crypto.createHash('sha256').update(Buffer.from(str, 'utf8')).digest('base64');

/**
 * @param {string} sumsFile
 * @param {string} dir
 * @returns {string[]} the files checked
 */
function verifySums(sumsFile, dir) {
  const lines = read(sumsFile).toString('utf8').trim().split('\n');
  const checked = [];
  for (const line of lines) {
    const m = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!m) throw new Error(`Bad line in ${sumsFile}: ${line}`);
    const actual = sha256hex(read(`${dir}/${m[2]}`));
    if (actual !== m[1]) throw new Error(`Vendored file ${m[2]} has SHA-256 ${actual}, expected ${m[1]}. Refusing to build.`);
    checked.push(`${dir}/${m[2]}`);
  }
  return checked;
}

function verifyVendor() {
  return verifySums(VENDOR_SUMS, VENDOR_DIR).concat(verifySums(FONT_SUMS, FONT_DIR), verifySums(GEIST_SUMS, GEIST_DIR), verifySums(JSQR_SUMS, JSQR_DIR));
}

/** @param {string[]} vendorChecked files whose hashes were verified */
function bundle(vendorChecked) {
  const parts = [];
  parts.push('(function () {');
  parts.push('var defs = Object.create(null);');
  for (const id of MODULES) {
    if (!vendorChecked.includes(id) && !id.startsWith('src/')) throw new Error(`Module ${id} is neither ours nor a verified vendored file`);
    const src = read(id).toString('utf8');
    parts.push(`defs[${JSON.stringify(id)}] = function (module, exports, require) {\n${src}\n};`);
  }
  parts.push(`var cache = Object.create(null);
function resolve(from, req) {
  if (req.charAt(0) !== '.') throw new Error('dealcleared: module "' + req + '" is not available in the browser');
  var segs = from.split('/'); segs.pop();
  var reqSegs = req.split('/');
  for (var i = 0; i < reqSegs.length; i++) {
    var s = reqSegs[i];
    if (s === '..') segs.pop(); else if (s !== '.' && s !== '') segs.push(s);
  }
  var id = segs.join('/');
  if (!/\\.js$/.test(id)) id += '.js';
  if (!defs[id]) throw new Error('dealcleared: unknown module ' + id);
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

/**
 * @param {string} str
 * @param {number} width
 */
function wrap(str, width) {
  const out = [];
  for (let i = 0; i < str.length; i += width) out.push(str.slice(i, i + width));
  return out.join('\n');
}

const COLOR_RE = /^#[0-9a-f]{6}$/;

/**
 * The theme layer as CSS: custom properties for each scheme, and @font-face rules for vendored
 * fonts embedded as data: URLs. Nothing else may differ between themes.
 * @param {import('../src/themes/index.js').Theme} theme
 * @param {string[]} vendorChecked files whose hashes were verified
 */
function themeCss(theme, vendorChecked) {
  /** @param {Record<string,string>} tokens */
  const vars = (tokens) => {
    const names = Object.keys(tokens);
    const missing = TOKENS.filter((k) => !names.includes(k));
    const extra = names.filter((k) => !TOKENS.includes(k));
    if (missing.length || extra.length) throw new Error(`Theme ${theme.id}: missing ${missing.join(',')} extra ${extra.join(',')}`);
    return TOKENS.map((k) => {
      if (!COLOR_RE.test(tokens[k])) throw new Error(`Theme ${theme.id}: ${k} must be #rrggbb`);
      return `--${k}: ${tokens[k]};`;
    }).join(' ');
  };
  // The id ends up in a CSS comment and the out name in SHA256SUMS: plain names only.
  if (typeof theme.id !== 'string' || !/^[a-z0-9-]{1,32}$/.test(theme.id)) throw new Error('Theme id must be lower-case letters, digits and "-"');
  if (typeof theme.out !== 'string' || !/^[a-z0-9-]{1,64}\.html$/.test(theme.out)) throw new Error(`Theme ${theme.id}: bad output file name`);
  for (const [k, v] of [['radius', theme.radius], ['shadow', theme.shadow], ['font', theme.font]]) {
    if (/[;{}<>\\]|url\(/i.test(v)) throw new Error(`Theme ${theme.id}: ${k} contains a character that is not allowed`);
  }
  const out = [];
  out.push(`/* theme: ${theme.id} */`);
  for (const f of theme.fonts) {
    if (!vendorChecked.includes(f.file) || !f.file.endsWith('.woff2')) throw new Error(`Theme ${theme.id}: font ${f.file} is not a verified vendored woff2`);
    if (!/^[A-Za-z0-9 ]+$/.test(f.family) || !/^\d{3}( \d{3})?$/.test(f.weight) || !/^(normal|italic)$/.test(f.style)) {
      throw new Error(`Theme ${theme.id}: bad font description`);
    }
    out.push(
      `@font-face { font-family: "${f.family}"; font-style: ${f.style}; font-weight: ${f.weight}; font-display: swap; ` +
        `src: url(data:font/woff2;base64,${read(f.file).toString('base64')}) format("woff2"); }`
    );
  }
  const schemes = theme.schemes.dark ? 'light dark' : 'light';
  out.push(`:root { color-scheme: ${schemes}; ${vars(theme.schemes.light)} --radius: ${theme.radius}; --shadow: ${theme.shadow}; --font: ${theme.font}; }`);
  if (theme.schemes.dark) out.push(`@media (prefers-color-scheme: dark) { :root { ${vars(theme.schemes.dark)} } }`);
  return out.join('\n') + '\n';
}

/**
 * Build one release page for one theme.
 * @param {import('../src/themes/index.js').Theme} theme
 * @param {{script: string, base: string, vendorChecked: string[]}} shared
 */
function buildTheme(theme, shared) {
  const themis = require(path.join(ROOT, 'src/themis.js'));
  const pkg = JSON.parse(read('package.json').toString('utf8'));
  const layer = themeCss(theme, shared.vendorChecked);
  const style = shared.base + layer;
  if (/<\/(script|style)|<!--|<script/i.test(style)) throw new Error('The style contains a sequence that cannot be inlined in HTML.');
  if (/<(script|style|link|img|iframe|object|embed|base|form|a|foreignObject|image|use)\b|\bon[a-z]+\s*=|\b(href|src|style)\s*=/i.test(theme.brand)) {
    throw new Error(`Theme ${theme.id}: the logo slot may hold only inline SVG shapes and text`);
  }
  const fontSrc = theme.fonts.length ? 'data:' : "'none'";
  const wasm = read(`${VENDOR_DIR}/libthemis.wasm`);
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${sha256b64(shared.script)}' 'wasm-unsafe-eval'`,
    `style-src 'sha256-${sha256b64(style)}'`,
    "img-src 'none'",
    `font-src ${fontSrc}`,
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
    BRAND: theme.brand,
    SCRIPT: shared.script,
    WASM_B64: '\n' + wrap(wasm.toString('base64'), 120) + '\n',
    VERSION: pkg.version,
    THEMIS_VERSION: themis.THEMIS_VERSION,
    JSQR_VERSION,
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
  return { id: theme.id, out: theme.out, html: out, sha256: sha256hex(out), csp, layer: { css: layer, brand: theme.brand, fontSrc } };
}

function build() {
  const vendorChecked = verifyVendor();
  const pkg = JSON.parse(read('package.json').toString('utf8'));
  const core = require(path.join(ROOT, 'src/core.js'));
  const themis = require(path.join(ROOT, 'src/themis.js'));
  if (pkg.version !== core.TOOL_VERSION) throw new Error(`package.json version ${pkg.version} != core TOOL_VERSION ${core.TOOL_VERSION}`);
  const base = read('src/style.css').toString('utf8');
  if (/url\(|@import/i.test(base)) throw new Error('src/style.css must not load anything');
  const script = bundle(vendorChecked);
  if (/<\/(script|style)|<!--|<script/i.test(script)) throw new Error('The script contains a sequence that cannot be inlined in HTML.');
  if (sha256hex(read(`${VENDOR_DIR}/libthemis.wasm`)) !== themis.THEMIS_WASM_SHA256) {
    throw new Error('libthemis.wasm does not match THEMIS_WASM_SHA256 in src/themis.js');
  }
  const pages = THEMES.map((t) => buildTheme(t, { script, base, vendorChecked }));
  return { pages, script, vendorFiles: vendorChecked, modules: MODULES.slice() };
}

/** @param {{out: string, sha256: string}[]} pages */
function sumsFor(pages) {
  return pages.map((p) => `${p.sha256}  ${p.out}\n`).join('');
}

/**
 * The MCP package's copy of the core: [destination, bytes] pairs.
 * @returns {[string, Buffer][]}
 */
function mcpCoreFiles() {
  return MCP_CORE_FILES.map((f) => /** @type {[string, Buffer]} */ ([`${MCP_CORE_DIR}/${f}`, read(f)]));
}

if (require.main === module) {
  const r = build();
  const mcp = mcpCoreFiles();
  if (process.argv.includes('--check')) {
    let ok = true;
    for (const p of r.pages) {
      const committed = fs.existsSync(path.join(ROOT, p.out)) ? read(p.out) : Buffer.alloc(0);
      const same = Buffer.compare(committed, p.html) === 0;
      ok = ok && same;
      console.log(`rebuilt   ${p.out} sha256 ${p.sha256}`);
      console.log(`committed ${p.out} sha256 ${sha256hex(committed)}`);
      console.log(`${p.out}: ${same ? 'identical' : 'DIFFERENT'}`);
    }
    const sums = fs.existsSync(path.join(ROOT, SUMS)) ? read(SUMS).toString('utf8') : '';
    const sumsOk = sums === sumsFor(r.pages);
    console.log(sumsOk ? 'SHA256SUMS: matches' : 'SHA256SUMS: DOES NOT MATCH');
    let mcpOk = true;
    for (const [dest, bytes] of mcp) {
      const p = path.join(ROOT, dest);
      if (!fs.existsSync(p) || Buffer.compare(fs.readFileSync(p), bytes) !== 0) {
        mcpOk = false;
        console.log(`${dest}: DIFFERENT from its source`);
      }
    }
    console.log(mcpOk ? 'MCP core copy: identical to sources' : 'MCP core copy: DIFFERENT');
    process.exit(ok && sumsOk && mcpOk ? 0 : 1);
  }
  for (const p of r.pages) {
    fs.writeFileSync(path.join(ROOT, p.out), p.html);
    console.log(`wrote ${p.out} (${p.html.length} bytes) sha256 ${p.sha256}`);
  }
  fs.writeFileSync(path.join(ROOT, SUMS), sumsFor(r.pages));
  for (const [dest, bytes] of mcp) {
    fs.mkdirSync(path.dirname(path.join(ROOT, dest)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, dest), bytes);
  }
  console.log(`vendored files verified: ${r.vendorFiles.length}; MCP core files copied: ${mcp.length}`);
}

module.exports = { build, sumsFor, mcpCoreFiles, themeCss, MODULES, OUTS, SUMS, MCP_CORE_DIR, MCP_CORE_FILES, JSQR_VERSION };
