'use strict';
const fs = require('fs');
const path = require('path');
const core = require('../src/core.js');
const { loadThemis } = require('../src/themis.js');

const ROOT = path.resolve(__dirname, '..');
let themisPromise = null;

function themis() {
  if (!themisPromise) {
    const wasm = new Uint8Array(fs.readFileSync(path.join(ROOT, 'vendor/wasm-themis-0.15.0/libthemis.wasm')));
    themisPromise = loadThemis(wasm);
  }
  return themisPromise;
}

/** Run a full four-step check between two in-memory parties. Returns both results. */
async function runPair({ dealA = 'DEAL-001', dealB = dealA, secretA, secretB, tamper } = {}) {
  const t = await themis();
  const A = new core.Session({ role: 'initiator', dealRef: dealA, canonicalSecret: secretA, createComparator: t.createComparator });
  const B = new core.Session({ role: 'responder', dealRef: dealB, canonicalSecret: secretB, createComparator: t.createComparator });
  const pass = async (step, text) => (tamper ? tamper(step, text) : text);
  const m1 = await A.start();
  const r2 = await B.receive(await pass(1, m1));
  const r3 = await A.receive(await pass(2, r2.outgoing));
  const r4 = await B.receive(await pass(3, r3.outgoing));
  const r5 = await A.receive(await pass(4, r4.outgoing));
  return { a: r5.result, b: r4.result, A, B, blocks: [m1, r2.outgoing, r3.outgoing, r4.outgoing] };
}

/** In-memory Storage with the same interface as window.localStorage. */
class MemoryStorage {
  constructor() {
    this.m = new Map();
  }
  getItem(k) {
    return this.m.has(k) ? this.m.get(k) : null;
  }
  setItem(k, v) {
    this.m.set(k, String(v));
  }
  removeItem(k) {
    this.m.delete(k);
  }
  dump() {
    return JSON.stringify([...this.m]);
  }
}

/**
 * Two connected in-memory transports implementing the Transport interface, for driving
 * runOverTransport between two parties without any UI. `intercept(step, text)` may alter blocks.
 */
function transportPair(intercept = (step, text) => text) {
  const queues = { a: [], b: [] };
  const waiters = { a: [], b: [] };
  const errors = { a: [], b: [] };
  const deliver = (to, text) => {
    if (waiters[to].length) waiters[to].shift()(text);
    else queues[to].push(text);
  };
  const make = (me, other) => ({
    id: 'memory',
    label: 'In-memory test transport',
    async send(block, info) {
      deliver(other, await intercept(info.step, block));
    },
    receive() {
      return queues[me].length ? Promise.resolve(queues[me].shift()) : new Promise((r) => waiters[me].push(r));
    },
    reportError(message) {
      errors[me].push(message);
    },
    close() {},
    inject(text) {
      deliver(me, text);
    },
  });
  return { a: make('a', 'b'), b: make('b', 'a'), errors };
}

module.exports = { ROOT, themis, runPair, MemoryStorage, transportPair };
