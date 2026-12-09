'use strict';
/** Minimal test harness: no dependencies. Each test file registers tests; run.js runs them. */
const registry = [];
let currentFile = null;

function test(name, fn) {
  registry.push({ file: currentFile, name, fn });
}

function setFile(f) {
  currentFile = f;
}

module.exports = { test, registry, setFile };
