'use strict';
const assert = require('assert');
const { test } = require('./harness.js');
const core = require('../src/core.js');
const { runPair } = require('./helpers.js');

const S = core.DEFAULT_SCHEMA;

test('the example schema is valid', () => {
  const s = core.parseSchema(S);
  assert.strictEqual(s.fields.length, 3);
  assert.ok(core.parseSchema(JSON.stringify(S)));
});

test('canonical form follows schema order, whatever order the values arrive in', async () => {
  const a = await core.normaliseFields(S, { region: 'north', sector: 'retail', size: '50-249' });
  const b = await core.normaliseFields(S, { size: '50-249', sector: 'retail', region: 'north' });
  assert.ok(a.ok && b.ok);
  assert.strictEqual(a.value, b.value);
  assert.match(a.value, /^fields:example-buyer-profile@1#[0-9a-f]{16};region=north;sector=retail;size=50-249$/);
  assert.strictEqual(a.readback, 'Region: north, Sector: retail, Company size: 50-249');
});

test('a missing value is rejected', async () => {
  const r = await core.normaliseFields(S, { region: 'north', sector: 'retail' });
  assert.strictEqual(r.ok, false);
});

test('a value that is not one of the options is rejected', async () => {
  const r = await core.normaliseFields(S, { region: 'North', sector: 'retail', size: '50-249' });
  assert.strictEqual(r.ok, false);
});

test('fingerprint ignores labels and titles but changes with ids, versions and options', async () => {
  const base = await core.schemaFingerprint(core.parseSchema(S));
  const relabelled = JSON.parse(JSON.stringify(S));
  relabelled.title = 'Other title';
  relabelled.fields[0].label = 'Area';
  assert.strictEqual(await core.schemaFingerprint(core.parseSchema(relabelled)), base);
  const more = JSON.parse(JSON.stringify(S));
  more.fields[0].options.push('central');
  assert.notStrictEqual(await core.schemaFingerprint(core.parseSchema(more)), base);
  const v2 = Object.assign({}, JSON.parse(JSON.stringify(S)), { version: 2 });
  assert.notStrictEqual(await core.schemaFingerprint(core.parseSchema(v2)), base);
});

test('the same choices under different schemas give different canonical values', async () => {
  const more = JSON.parse(JSON.stringify(S));
  more.fields[1].options.push('energy');
  const vals = { region: 'north', sector: 'retail', size: '50-249' };
  const a = await core.normaliseFields(S, vals);
  const b = await core.normaliseFields(more, vals);
  assert.notStrictEqual(a.value, b.value);
});

test('malformed schemas are rejected', () => {
  const bad = [
    'not json',
    '[]',
    { id: 'Bad Id', version: 1, fields: [{ id: 'a', options: ['x', 'y'] }] },
    { id: 'ok', version: 0, fields: [{ id: 'a', options: ['x', 'y'] }] },
    { id: 'ok', version: 1, fields: [] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: ['x', 'y'] }, { id: 'a', options: ['x', 'y'] }] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: ['x', 'x'] }] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: ['x'] }] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: ['x;y', 'z'] }] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: ['x=y', 'z'] }] },
    { id: 'ok', version: 1, fields: [{ id: 'a', options: [' x', 'z'] }] },
  ];
  for (const b of bad) assert.throws(() => core.parseSchema(b), (e) => e.code === 'bad-schema', JSON.stringify(b));
});

test('fields entries compare as Same when equal and Different when one field differs', async () => {
  const a = await core.normaliseFields(S, { region: 'east', sector: 'media', size: '1000+' });
  const b = await core.normaliseFields(S, { region: 'east', sector: 'media', size: '1000+' });
  const c = await core.normaliseFields(S, { region: 'east', sector: 'media', size: '250-999' });
  const same = await runPair({ secretA: a.value, secretB: b.value });
  assert.deepStrictEqual([same.a, same.b], ['same', 'same']);
  const diff = await runPair({ secretA: a.value, secretB: c.value });
  assert.deepStrictEqual([diff.a, diff.b], ['different', 'different']);
});
