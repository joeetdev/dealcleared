'use strict';
const assert = require('assert');
const { test } = require('./harness.js');
const core = require('../src/core.js');

const norm = (s) => {
  const r = core.normaliseDomain(s);
  assert.ok(r.ok, `expected "${s}" to be accepted: ${r.error}`);
  return r.value;
};
const rejects = (s) => {
  const r = core.normaliseDomain(s);
  assert.ok(!r.ok, `expected "${s}" to be rejected, got ${r.value}`);
  assert.ok(typeof r.error === 'string' && r.error.length > 0);
};

const EXAMPLE_VARIANTS = [
  'example.com',
  'Example.COM',
  '  https://www.Example.com/  ',
  'http://example.com',
  'www.example.com',
  'WWW.EXAMPLE.COM',
  'https://www.example.com/path/to/page?q=1#top',
  'example.com/',
  'example.com.',
  'https://www.example.com:8443/x',
  '//example.com',
  'HTTPS://WWW.EXAMPLE.COM/',
  'example.com:443',
  'ftp://example.com',
];

test('every spelling variant of example.com normalises to "example.com"', () => {
  for (const v of EXAMPLE_VARIANTS) assert.strictEqual(norm(v), 'example.com', v);
});

test('normalisation is idempotent', () => {
  for (const v of EXAMPLE_VARIANTS.concat(['shop.example.co.uk', 'bücher.example'])) {
    const once = norm(v);
    assert.strictEqual(norm(once), once);
  }
});

test('anything with "@" (an email address or user name) is rejected', () => {
  for (const s of ['bob@example.com', 'https://user@www.example.com/', 'user:pass@example.com']) rejects(s);
});

test('the dropped path is reported so the read-back can show it', () => {
  assert.strictEqual(core.normaliseDomain('https://www.Example.com/Shop-A?x=1').dropped, '/Shop-A?x=1');
  assert.strictEqual(core.normaliseDomain('example.com').dropped, '');
  assert.strictEqual(core.normaliseDomain('example.com/').dropped, '/');
});

test('international input is flagged, and invalid punycode is rejected', () => {
  assert.strictEqual(core.normaliseDomain('bücher.example').international, true);
  assert.strictEqual(core.normaliseDomain('xn--bcher-kva.example').international, false);
  rejects('xn--zz.com');
  rejects('shop.xn--.com');
});

test('subdomains other than one leading www. are kept', () => {
  assert.strictEqual(norm('shop.example.com'), 'shop.example.com');
  assert.strictEqual(norm('www2.example.com'), 'www2.example.com');
  assert.strictEqual(norm('www.www.example.com'), 'www.example.com');
  assert.notStrictEqual(norm('shop.example.com'), norm('example.com'));
});

test('international domain names become punycode', () => {
  assert.strictEqual(norm('bücher.example'), 'xn--bcher-kva.example');
  assert.strictEqual(norm('BÜCHER.example'), 'xn--bcher-kva.example');
  assert.strictEqual(norm('https://www.bücher.example/seite'), 'xn--bcher-kva.example');
  assert.strictEqual(norm('xn--bcher-kva.example'), 'xn--bcher-kva.example');
});

test('decomposed and composed Unicode give the same result', () => {
  assert.strictEqual(norm('bücher.example'), norm('bücher.example'));
});

test('things that are not domains are rejected', () => {
  for (const s of ['', '   ', 'example', 'exa mple.com', 'example..com', '-example.com', 'example-.com', 'example.c', 'example.123', 'http://', 'exa_mple.com', '192.168.0.1', 'example.com\u0000', '.com']) {
    rejects(s);
  }
});

test('over-long labels and names are rejected', () => {
  rejects('a'.repeat(64) + '.com');
  assert.ok(core.normaliseDomain('a'.repeat(63) + '.com').ok);
  const long = Array(64).fill('abc').join('.') + '.com'; // 259 characters
  rejects(long);
});

test('non-string input is handled safely', () => {
  rejects(null);
  rejects(undefined);
  rejects(12345);
});

test('deal reference is trimmed and upper-cased', () => {
  assert.deepStrictEqual(core.normaliseDealRef('  sft-001 '), { ok: true, value: 'SFT-001' });
  assert.deepStrictEqual(core.normaliseDealRef('Deal_42'), { ok: true, value: 'DEAL_42' });
});

test('invalid deal references are rejected', () => {
  for (const s of ['', '   ', 'SFT 001', 'SFT|001', 'SFT/001', '-SFT', 'SFT-', 'A'.repeat(65), 'SFT.001', 'ÄBC']) {
    assert.strictEqual(core.normaliseDealRef(s).ok, false, s);
  }
  assert.strictEqual(core.normaliseDealRef('A'.repeat(64)).ok, true);
});

test('canonical domain secret and read-back', () => {
  assert.strictEqual(core.domainSecret('example.com'), 'domain:example.com');
  assert.strictEqual(core.describeSecret('domain:example.com'), 'example.com');
});

test('compared bytes are length-prefixed, so field boundaries cannot be shifted', () => {
  const a = core.comparedSecretBytes('AB', 'domain:c.example');
  const b = core.comparedSecretBytes('A', 'Bdomain:c.example');
  assert.notDeepStrictEqual(Buffer.from(a), Buffer.from(b));
});

test('compared bytes bind the deal reference', () => {
  const a = core.comparedSecretBytes('SFT-001', 'domain:example.com');
  const b = core.comparedSecretBytes('SFT-002', 'domain:example.com');
  assert.notDeepStrictEqual(Buffer.from(a), Buffer.from(b));
});

test('compared bytes follow the documented layout', () => {
  const lp = (s) => {
    const b = Buffer.from(s, 'utf8');
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    return Buffer.concat([l, b]);
  };
  const expected = Buffer.concat([lp('blindmatch-secret-v1'), lp('SFT-001'), lp('domain:example.com')]);
  assert.deepStrictEqual(Buffer.from(core.comparedSecretBytes('SFT-001', 'domain:example.com')), expected);
});
