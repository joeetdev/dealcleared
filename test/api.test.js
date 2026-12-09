'use strict';
/** docs/API.md matches the code, and the core is importable unchanged in Node. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { test } = require('./harness.js');
const { ROOT } = require('./helpers.js');

const doc = fs.readFileSync(path.join(ROOT, 'docs/API.md'), 'utf8');
const MODULES = { 'src/core.js': require('../src/core.js'), 'src/themis.js': require('../src/themis.js'), 'src/transport.js': require('../src/transport.js'), 'src/qr.js': require('../src/qr.js') };

test('docs/API.md documents every export of the core, and names nothing that does not exist', () => {
  const documented = new Set([...doc.matchAll(/`(?:new )?([A-Za-z_][A-Za-z0-9_]*)(?:\(|`)/g)].map((m) => m[1]));
  for (const [file, mod] of Object.entries(MODULES)) {
    for (const name of Object.keys(mod)) assert.ok(documented.has(name), `${file} exports ${name}, which docs/API.md does not mention`);
  }
  // Every function listed in a bullet ("- `name(") is a real export of one of the modules.
  const all = Object.assign({}, ...Object.values(MODULES));
  const listed = [...doc.matchAll(/^- `([A-Za-z_][A-Za-z0-9_]*)\(/gm)].map((m) => m[1]);
  assert.ok(listed.length >= 20);
  for (const name of listed) assert.strictEqual(typeof all[name], 'function', `docs/API.md lists ${name}(), which is not exported`);
  assert.strictEqual(MODULES['src/core.js'].TOOL_VERSION, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.ok(doc.includes(`"${MODULES['src/core.js'].TOOL_VERSION}"`), 'docs/API.md gives the current version');
});

test('the core runs unchanged in a fresh Node process: the example in docs/API.md works', () => {
  const m = /## Example: a complete check in Node\s+```js\n([\s\S]*?)```/.exec(doc);
  assert.ok(m, 'example not found');
  const r = spawnSync(process.execPath, ['-e', m[1]], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim(), 'same same true');
  // And the three modules load with no browser globals at all.
  const bare = spawnSync(process.execPath, ['-e', "for (const f of ['./src/core.js','./src/themis.js','./src/transport.js']) require(f); console.log(typeof document, typeof window)"], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(bare.stdout.trim(), 'undefined undefined', bare.stderr);
});
