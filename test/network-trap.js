'use strict';
/**
 * Preloaded (node --require) into the local MCP server by the tests. Replaces every way a Node
 * program can reach the network with a trap that writes "NETWORK-TRAP <what>" to stderr and
 * throws. The tests require zero trap lines after full matches, and check that the trap fires
 * when something does use the network.
 */
const Module = require('module');

const NET_MODULES = ['net', 'tls', 'http', 'https', 'http2', 'dgram', 'dns', 'dns/promises', 'undici', 'ws', 'child_process', 'cluster', 'worker_threads', 'inspector'];

/** @param {string} what */
function hit(what) {
  process.stderr.write(`NETWORK-TRAP ${what}\n`);
  throw new Error(`network access attempted: ${what}`);
}

// 1. Any require() of a networking module (or one that could start a process or thread that does).
const originalLoad = /** @type {any} */ (Module)._load;
/** @type {any} */ (Module)._load = function (request, parent, isMain) {
  const name = String(request).replace(/^node:/, '');
  if (NET_MODULES.includes(name)) hit(`require(${name})`);
  return originalLoad.apply(this, arguments);
};

// 2. The functions on those modules, in case code reached them without require() (e.g. via
//    process.binding or a module loaded before this trap).
for (const name of ['net', 'tls', 'http', 'https', 'http2', 'dgram', 'dns']) {
  const m = originalLoad(name, null, false);
  for (const fn of Object.keys(m)) {
    if (typeof m[fn] === 'function' && /^(connect|createConnection|request|get|createSocket|lookup|lookupService|resolve\w*)$/.test(fn)) {
      try {
        m[fn] = () => hit(`${name}.${fn}`);
      } catch (e) {
        /* read-only export: covered by the require trap */
      }
    }
  }
}

// 3. Web-style globals.
for (const g of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) {
  Object.defineProperty(globalThis, g, {
    configurable: true,
    get() {
      return () => hit(g);
    },
  });
}

if (process.env.DCM_TRAP_SELFTEST === '1') {
  // Used by the tests to prove the trap works.
  try {
    globalThis.fetch('https://example.com/');
  } catch (e) {
    /* recorded */
  }
  try {
    require('https');
  } catch (e) {
    /* recorded */
  }
}
