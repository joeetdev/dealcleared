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

test('international input is flagged and shown in both forms; invalid punycode is rejected', () => {
  const u = core.normaliseDomain('bücher.example');
  assert.deepStrictEqual([u.international, u.value, u.unicode], [true, 'xn--bcher-kva.example', 'bücher.example']);
  assert.strictEqual(core.displayDomain(u), 'bücher.example (xn--bcher-kva.example)');
  // Typed directly as punycode: also flagged, and the Unicode form is recovered for display.
  const p = core.normaliseDomain('XN--BCHER-KVA.example');
  assert.deepStrictEqual([p.international, p.value, p.unicode], [true, 'xn--bcher-kva.example', 'bücher.example']);
  // Look-alike letters from another alphabet: both forms are shown, so the difference is visible.
  const cyr = core.normaliseDomain('еxample.com'); // first letter is Cyrillic
  assert.ok(cyr.ok && cyr.international && cyr.value.startsWith('xn--'));
  assert.notStrictEqual(core.displayDomain(cyr), 'example.com');
  assert.ok(core.displayDomain(cyr).includes(cyr.value));
  // Plain ASCII: one form.
  const a = core.normaliseDomain('example.com');
  assert.deepStrictEqual([a.international, core.displayDomain(a)], [false, 'example.com']);
  // Invalid punycode: not decodable, decodes to plain ASCII, or not the standard form.
  for (const bad of ['xn--zz.com', 'shop.xn--.com', 'xn--abc.com', 'xn--a.com', 'xn--99999999999.com', 'xn--bcher-kva9.example']) rejects(bad);
  // Valid punycode of a decomposed (NFD) name decodes, but is not the standard form, so it is refused.
  assert.strictEqual(core.punycodeDecodeLabel('bucher-xyd'), 'bu\u0308cher');
  rejects('xn--bucher-xyd.example');
});

test('the punycode decoder matches RFC 3492 examples and refuses malformed input', () => {
  assert.strictEqual(core.punycodeDecodeLabel('bcher-kva'), 'bücher');
  assert.strictEqual(core.punycodeDecodeLabel('mnchen-3ya'), 'münchen');
  assert.strictEqual(core.punycodeDecodeLabel('ls8h'), '\u{1F4A9}');
  assert.strictEqual(core.punycodeDecodeLabel('ihqwcrb4cv8a8dqg056pqjye'), '他们为什么不说中文'); // RFC 3492 7.1 (B)
  assert.strictEqual(core.punycodeDecodeLabel('egbpdaj6bu4bxfgehfvwxn'), 'ليهمابتكلموشعربي؟'); // RFC 3492 7.1 (A)
  for (const bad of ['', 'zz', '9999999999999', 'ab~c', 'a'.repeat(60), 'ü-abc']) assert.strictEqual(core.punycodeDecodeLabel(bad), null, bad);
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
  assert.deepStrictEqual(core.normaliseDealRef('  deal-001 '), { ok: true, value: 'DEAL-001' });
  assert.deepStrictEqual(core.normaliseDealRef('Deal_42'), { ok: true, value: 'DEAL_42' });
});

test('invalid deal references are rejected', () => {
  for (const s of ['', '   ', 'DEAL 001', 'DEAL|001', 'DEAL/001', '-DEAL', 'DEAL-', 'A'.repeat(65), 'DEAL.001', 'ÄBC']) {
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
  const a = core.comparedSecretBytes('DEAL-001', 'domain:example.com');
  const b = core.comparedSecretBytes('DEAL-002', 'domain:example.com');
  assert.notDeepStrictEqual(Buffer.from(a), Buffer.from(b));
});

test('compared bytes follow the documented layout', () => {
  const lp = (s) => {
    const b = Buffer.from(s, 'utf8');
    const l = Buffer.alloc(4);
    l.writeUInt32BE(b.length);
    return Buffer.concat([l, b]);
  };
  const expected = Buffer.concat([lp('dealcleared-match-secret-v1'), lp('DEAL-001'), lp('domain:example.com')]);
  assert.deepStrictEqual(Buffer.from(core.comparedSecretBytes('DEAL-001', 'domain:example.com')), expected);
});
