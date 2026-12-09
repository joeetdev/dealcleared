// @ts-check
'use strict';
/**
 * Loads the vendored, unmodified wasm-themis 0.15.0 without any network access.
 *
 * Upstream's initialize() downloads libthemis.wasm. Instead, we hand Emscripten the
 * WebAssembly bytes directly through its documented `wasmBinary` option, after checking
 * their SHA-256 against the pinned value. Nothing is fetched.
 */

const { sha256, toHex, MatchError } = require('./core.js');

const THEMIS_VERSION = '0.15.0';
const THEMIS_WASM_SHA256 = '74b8879f39f07bf84924b5307adf40f054dcfa8ed0679ab37da038a3a00d1988';

/** @typedef {{version: string, wasmSha256: string, createComparator: () => import('./core.js').Comparator}} Themis */

/** @type {Themis|null} */
let loaded = null;

/**
 * @param {Uint8Array} wasmBytes contents of vendor/wasm-themis-0.15.0/libthemis.wasm
 * @returns {Promise<Themis>}
 */
async function loadThemis(wasmBytes) {
  if (loaded) return loaded;
  const digest = toHex(await sha256(wasmBytes));
  if (digest !== THEMIS_WASM_SHA256) {
    throw new MatchError('themis-hash', `The Themis WebAssembly does not match the pinned SHA-256 (got ${digest}). Refusing to run.`);
  }
  const factory = require('../vendor/wasm-themis-0.15.0/libthemis.js');
  /** @type {{libthemis?: unknown}} */
  const context = require('../vendor/wasm-themis-0.15.0/context.js').default;
  const lib = await new Promise((resolve, reject) => {
    // The Emscripten factory returns a promise that resolves to the initialised module.
    factory({
      wasmBinary: wasmBytes,
      // Never used, because wasmBinary is provided. Returns a non-URL so that any unexpected
      // attempt to load a file would fail rather than reach a server.
      locateFile: () => 'dealcleared-match-offline:no-external-files',
      print: () => {},
      printErr: () => {},
      onAbort: (/** @type {unknown} */ what) => reject(new MatchError('themis-abort', 'Themis failed to start: ' + what)),
    }).then(resolve, reject);
  });
  context.libthemis = lib;
  const { SecureComparator } = require('../vendor/wasm-themis-0.15.0/secure_comparator.js');
  loaded = Object.freeze({
    version: THEMIS_VERSION,
    wasmSha256: digest,
    createComparator: () => new SecureComparator(),
  });
  return loaded;
}

module.exports = { loadThemis, THEMIS_VERSION, THEMIS_WASM_SHA256 };
