#!/usr/bin/env node
'use strict';
/**
 * Runs every test file and checks COUNTS, not just the exit code: each file must run exactly the
 * number of tests listed below, and every one must pass. A test that silently fails to register
 * or run therefore fails the suite.
 */
const path = require('path');
const { registry, setFile } = require('./harness.js');

const EXPECTED = {
  'normalise.test.js': 18,
  'fields.test.js': 8,
  'commitment.test.js': 10,
  'protocol.test.js': 25,
  'run-limit.test.js': 11,
  'no-network.test.js': 8,
  'build.test.js': 10,
  'theme.test.js': 5,
  'mcp.test.js': 10,
  'api.test.js': 2,
  'flow.test.js': 12,
};

// If the event loop empties before the suite reports (for example, a test awaits a promise that
// never settles), Node would exit with code 0 having run only part of the suite. Never allow that.
let finished = false;
process.on('exit', (code) => {
  if (!finished) {
    console.log('TEST SUITE FAILED: the process exited before every test had run');
    process.exitCode = 1;
  } else if (code !== 0 && code !== 1) process.exitCode = 1;
});

(async () => {
  for (const f of Object.keys(EXPECTED)) {
    setFile(f);
    require(path.join(__dirname, f));
  }
  const counts = {};
  let passed = 0;
  let failed = 0;
  for (const t of registry) {
    counts[t.file] = counts[t.file] || { ran: 0, passed: 0 };
    counts[t.file].ran++;
    try {
      await t.fn();
      passed++;
      counts[t.file].passed++;
      console.log(`ok   [${t.file}] ${t.name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL [${t.file}] ${t.name}`);
      console.log('     ' + String((e && e.stack) || e).split('\n').slice(0, 4).join('\n     '));
    }
  }
  console.log('');
  let countProblems = 0;
  for (const [f, n] of Object.entries(EXPECTED)) {
    const c = counts[f] || { ran: 0, passed: 0 };
    const good = c.ran === n && c.passed === n;
    if (!good) countProblems++;
    console.log(`${good ? 'ok  ' : 'BAD '} ${f.padEnd(22)} expected ${n}, ran ${c.ran}, passed ${c.passed}`);
  }
  const expectedTotal = Object.values(EXPECTED).reduce((a, b) => a + b, 0);
  console.log(`\ntests: ${registry.length} | passed: ${passed} | failed: ${failed} | expected: ${expectedTotal}`);
  finished = true;
  if (failed === 0 && countProblems === 0 && passed === expectedTotal && registry.length === expectedTotal) {
    console.log(`ALL ${expectedTotal} TESTS PASSED`);
    process.exit(0);
  }
  console.log('TEST SUITE FAILED');
  process.exit(1);
})();
