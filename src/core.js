// @ts-check
'use strict';
/**
 * DealCleared Match core: everything except the user interface and the Themis loader.
 *
 * Pure logic, no DOM, no network. Runs unchanged in browsers and in Node (>= 20).
 * Uses only standard platform APIs: TextEncoder, URL (for IDN to punycode),
 * crypto.getRandomValues and crypto.subtle.digest (SHA-256).
 *
 * The cryptographic comparison itself is done by Themis Secure Comparator, which is
 * passed in by the caller (see src/themis.js). This file never implements cryptography;
 * it only frames the input and the messages.
 */

const TOOL_VERSION = '1.3.0';
const PROTOCOL = 'DEALCLEARED';
const PROTOCOL_VERSION = 'v1';
const SECRET_DOMAIN = 'dealcleared-match-secret-v1';
const COMMIT_DOMAIN = 'dealcleared-match-commit-v1';
const COMMIT_PREFIX = 'DEALCLEARED-COMMIT-V1';
const OPENING_HEADER = 'DEALCLEARED-OPENING-V1';
const NONCE_BYTES = 32;
const RUN_ID_BYTES = 8;
const TOTAL_STEPS = 4;
const MAX_RUNS_PER_DEAL = 2;
const LEDGER_KEY = 'dealcleared-match.runs.v1';
/** Domain label of the check code hash. v2: computed over canonical blocks, 80 bits shown. */
const CHECK_CODE_DOMAIN = 'dealcleared-match-check-code-v2';
/** Hex characters of the check code: 20 characters, 80 bits. */
const CHECK_CODE_HEX = 20;

/**
 * Exact payload sizes (bytes) of the four Secure Comparator messages produced by the pinned
 * wasm-themis 0.15.0. Anything else is rejected before it reaches Themis.
 */
/** @type {Readonly<Record<number, number>>} */
const STEP_PAYLOAD_BYTES = Object.freeze({ 1: 192, 2: 352, 3: 256, 4: 96 });

/** Who sends which step. The initiator sends 1 and 3, the responder sends 2 and 4. */
/** @type {Readonly<Record<number, Role>>} */
const STEP_SENDER = Object.freeze({ 1: 'initiator', 2: 'responder', 3: 'initiator', 4: 'responder' });

/**
 * The incoming step at which each side's run is counted: the last block a side receives before it
 * can learn the result or reveal it to the other side. The initiator reveals the result by sending
 * step 3 (in reply to step 2); the responder learns it from step 3 and reveals it in step 4. Counting
 * happens only after Secure Comparator has accepted that block, so a stale, replayed or forged block
 * (which the comparator rejects or which never gets that far) costs nothing.
 * @type {Readonly<Record<Role, number>>}
 */
const COUNT_STEP = Object.freeze({ initiator: 2, responder: 3 });

/**
 * @typedef {'initiator'|'responder'} Role
 * @typedef {'same'|'different'} Result
 * @typedef {{ok: false, error: string}} Failure
 * @typedef {{id: string, label: string, options: readonly string[]}} SchemaField
 * @typedef {{id: string, version: number, title: string, fields: readonly SchemaField[]}} Schema
 * @typedef {{dealRef: string, canonicalSecret: string, nonceHex: string, commitment: string, line: string}} Commitment
 * @typedef {{dealRef: string, runId: string, step: number, payload: Uint8Array}} Message
 * @typedef {{getItem(k: string): string|null, setItem(k: string, v: string): void, removeItem(k: string): void}} StorageLike
 * @typedef {{runs: number, max: number, allowed: boolean, needsRetryConsent: boolean, refused: boolean, storageAvailable: boolean}} LedgerStatus
 * @typedef {{append(secret: Uint8Array): void, begin(): Uint8Array, proceed(msg: Uint8Array): Uint8Array|undefined,
 *   complete(): boolean, compareEqual(): boolean, destroy(): void}} Comparator
 *   The subset of Themis SecureComparator used here.
 */

class MatchError extends Error {
  /**
   * @param {string} code short machine-readable reason, e.g. "wrong-deal"
   * @param {string} message explanation for the user
   */
  constructor(code, message) {
    super(message);
    this.name = 'MatchError';
    this.code = code;
  }
}

/* ------------------------------------------------------------------ bytes */

/** @type {(s: string) => Uint8Array} */
const utf8 = (s) => new TextEncoder().encode(s);

/**
 * @param {Uint8Array[]} parts
 * @returns {Uint8Array}
 */
function concatBytes(parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * Unambiguous framing: each field is a 4-byte big-endian length followed by its bytes.
 * @param {(string|Uint8Array)[]} fields
 * @returns {Uint8Array}
 */
function lengthPrefixed(fields) {
  const parts = [];
  for (const f of fields) {
    const bytes = typeof f === 'string' ? utf8(f) : f;
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, bytes.length, false);
    parts.push(len, bytes);
  }
  return concatBytes(parts);
}

/**
 * @param {Uint8Array} bytes
 * @returns {string} lowercase hexadecimal
 */
function toHex(bytes) {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/**
 * @param {string} hex lowercase hexadecimal
 * @returns {Uint8Array}
 */
function fromHex(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-f]*$/.test(hex)) {
    throw new MatchError('bad-hex', 'Expected lowercase hexadecimal.');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {string} unpadded base64url
 */
function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * @param {string} s canonical unpadded base64url
 * @returns {Uint8Array}
 */
function fromBase64Url(s) {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) {
    throw new MatchError('bad-base64', 'The message contains characters that do not belong in it.');
  }
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // Reject non-canonical encodings so a given payload has exactly one valid text form.
  if (toBase64Url(out) !== s) {
    throw new MatchError('bad-base64', 'The message is not encoded correctly.');
  }
  return out;
}

/**
 * @param {number} n
 * @returns {Uint8Array}
 */
function randomBytes(n) {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}

/**
 * @param {Uint8Array} bytes
 * @returns {Promise<Uint8Array>}
 */
async function sha256(bytes) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new MatchError(
      'no-webcrypto',
      'This browser does not provide SHA-256 (Web Crypto). Open the page over https or as a local file in a current browser.'
    );
  }
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', /** @type {BufferSource} */ (bytes)));
}

/**
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {boolean}
 */
function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ------------------------------------------------------------- deal ref */

const DEAL_REF_RE = /^[A-Z0-9](?:[A-Z0-9_-]{0,62}[A-Z0-9])?$/;

/**
 * Deal reference: trimmed and upper-cased. Letters, digits, '-' and '_' only, 1 to 64 characters,
 * starting and ending with a letter or digit. (No spaces, so it survives copy-paste intact.)
 * @param {unknown} input
 * @returns {{ok: true, value: string} | Failure}
 */
function normaliseDealRef(input) {
  const v = String(input == null ? '' : input).trim().toUpperCase();
  if (!v) return { ok: false, error: 'Enter the deal reference you both agreed, for example DEAL-001.' };
  if (!DEAL_REF_RE.test(v)) {
    return {
      ok: false,
      error: 'A deal reference may use only letters, digits, "-" and "_" (no spaces), up to 64 characters.',
    };
  }
  return { ok: true, value: v };
}

/* --------------------------------------------------------------- domain */

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * Decode one punycode label (RFC 3492), without its "xn--" prefix. Returns null if it is not
 * valid punycode. Used only to show the user the Unicode form of an international name and to
 * refuse invalid "xn--" labels; the compared value is always the ASCII (xn--) form.
 * @param {string} input
 * @returns {string|null}
 */
function punycodeDecodeLabel(input) {
  const BASE = 36;
  const T_MIN = 1;
  const T_MAX = 26;
  const SKEW = 38;
  const DAMP = 700;
  const MAXINT = 0x7fffffff;
  /** @type {(delta: number, numPoints: number, first: boolean) => number} */
  const adapt = (delta, numPoints, first) => {
    delta = first ? Math.floor(delta / DAMP) : delta >> 1;
    delta += Math.floor(delta / numPoints);
    let k = 0;
    while (delta > ((BASE - T_MIN) * T_MAX) >> 1) {
      delta = Math.floor(delta / (BASE - T_MIN));
      k += BASE;
    }
    return k + Math.floor(((BASE - T_MIN + 1) * delta) / (delta + SKEW));
  };
  /** @type {(c: number) => number} */
  const digitOf = (c) => {
    if (c >= 0x30 && c <= 0x39) return c - 22; // 0-9 -> 26-35
    if (c >= 0x41 && c <= 0x5a) return c - 0x41; // A-Z -> 0-25
    if (c >= 0x61 && c <= 0x7a) return c - 0x61; // a-z -> 0-25
    return BASE;
  };
  if (typeof input !== 'string' || input.length === 0 || input.length > 59) return null;
  /** @type {number[]} */
  const output = [];
  const b = input.lastIndexOf('-');
  for (let j = 0; j < Math.max(b, 0); j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return null;
    output.push(c);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let idx = b > 0 ? b + 1 : 0; idx < input.length; ) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return null;
      const digit = digitOf(input.charCodeAt(idx++));
      if (digit >= BASE) return null;
      if (digit > Math.floor((MAXINT - i) / w)) return null;
      i += digit * w;
      const t = k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias;
      if (digit < t) break;
      if (w > Math.floor(MAXINT / (BASE - t))) return null;
      w *= BASE - t;
    }
    const len = output.length + 1;
    bias = adapt(i - oldi, len, oldi === 0);
    if (Math.floor(i / len) > MAXINT - n) return null;
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
    output.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...output);
}

/**
 * @typedef {{ok: true, value: string, dropped: string, international: boolean, unicode: string}} DomainOk
 */

/**
 * Deterministic domain normalisation.
 *  1. Unicode NFC, trim, lower-case.
 *  2. Remove a scheme ("https://", "http://", any "xyz://") or a leading "//".
 *  3. Remove everything from the first "/", "?" or "#" (path, query, fragment, trailing slash).
 *  4. Refuse anything containing "@". Remove any ":port".
 *  5. Remove trailing dots.
 *  6. Convert international names to punycode (IDNA, via the standard URL parser).
 *  7. Remove one leading "www.".
 *  8. Check it looks like a domain: at least two labels, each 1-63 of a-z, 0-9, "-" (not at the
 *     ends), total length at most 253, last label alphabetic or punycode.
 *  9. Every "xn--" label must be valid punycode that decodes to non-ASCII text, and the decoded
 *     name must convert back to exactly the same ASCII form. Otherwise the entry is refused.
 *
 * The result carries both forms: `value` (ASCII, what is compared) and `unicode` (for display).
 * @param {unknown} input
 * @returns {DomainOk|Failure}
 */
function normaliseDomain(input) {
  const original = String(input == null ? '' : input).normalize('NFC').trim();
  let s = original.toLowerCase();
  if (!s) return { ok: false, error: 'Enter a website domain, for example example.com.' };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^\/\//, '');
  const cut = s.search(/[/?#\\]/);
  // What was dropped after the host (path, query, fragment). Shown in the read-back, because two
  // different buyers on one shared platform (e.g. example.com/shop-a and example.com/shop-b)
  // have the same domain.
  const dropped = cut === -1 ? '' : original.replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '').replace(/^\/\//, '').slice(cut);
  if (cut !== -1) s = s.slice(0, cut);
  if (s.includes('@')) {
    return {
      ok: false,
      error: 'That contains "@", like an email address. Enter the website domain only (for example example.com). Note that many different people share an email domain.',
    };
  }
  s = s.replace(/:\d*$/, '');
  s = s.replace(/\.+$/, '');
  if (/[^\x21-\x7e]/.test(s)) {
    if (/\s/.test(s)) return { ok: false, error: 'A domain cannot contain spaces.' };
    let host;
    try {
      // The URL parser is used purely as a standard IDNA (UTS #46) converter. Nothing is fetched.
      host = new URL('http://' + s + '/').hostname;
    } catch (e) {
      return { ok: false, error: 'That does not look like a valid international domain name.' };
    }
    s = host.toLowerCase().replace(/\.+$/, '');
  }
  if (s.startsWith('www.')) s = s.slice(4);
  if (s.length > 253) return { ok: false, error: 'That domain is too long.' };
  const labels = s.split('.');
  if (labels.length < 2) {
    return { ok: false, error: 'A domain needs at least one dot, for example example.com.' };
  }
  for (const l of labels) {
    if (!LABEL_RE.test(l)) {
      return {
        ok: false,
        error: 'That does not look like a domain. Use letters, digits and hyphens, separated by dots, for example example.com.',
      };
    }
  }
  if (!TLD_RE.test(labels[labels.length - 1])) {
    return { ok: false, error: 'The last part of the domain (for example ".com") does not look right.' };
  }
  const invalidIdn = { ok: /** @type {const} */ (false), error: 'That domain contains an invalid international (xn--) part.' };
  const unicodeLabels = [];
  let international = false;
  for (const l of labels) {
    if (!l.startsWith('xn--')) {
      unicodeLabels.push(l);
      continue;
    }
    international = true;
    const decoded = punycodeDecodeLabel(l.slice(4));
    if (decoded === null || ![...decoded].some((ch) => /** @type {number} */ (ch.codePointAt(0)) > 0x7f)) return invalidIdn;
    unicodeLabels.push(decoded);
  }
  const unicode = unicodeLabels.join('.');
  if (international) {
    // The Unicode form must convert back to exactly the ASCII form we compare.
    let back;
    try {
      back = new URL('http://' + unicode + '/').hostname;
    } catch (e) {
      back = null;
    }
    if (back !== s) return invalidIdn;
  }
  return { ok: true, value: s, dropped, international, unicode };
}

/**
 * Text to show for a normalised domain: the Unicode form, and the xn-- form if it differs.
 * @param {{value: string, unicode: string}} d
 * @returns {string}
 */
function displayDomain(d) {
  return d.unicode && d.unicode !== d.value ? `${d.unicode} (${d.value})` : d.value;
}

/* --------------------------------------------------------------- fields */

/**
 * Example schema for "fields" mode, using invented values only. Both parties must use the same
 * schema; its fingerprint is shown so they can confirm that in chat, and it is bound into the
 * compared value, so different schemas can never produce "Same".
 */
const DEFAULT_SCHEMA = Object.freeze({
  id: 'example-buyer-profile',
  version: 1,
  title: 'Example buyer profile',
  fields: [
    { id: 'region', label: 'Region', options: ['north', 'south', 'east', 'west'] },
    { id: 'sector', label: 'Sector', options: ['retail', 'travel', 'finance', 'health', 'media'] },
    { id: 'size', label: 'Company size', options: ['1-49', '50-249', '250-999', '1000+'] },
  ],
});

const SCHEMA_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;
const FIELD_ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/;
const OPTION_RE = /^[A-Za-z0-9_.+-](?:[A-Za-z0-9 _.+-]{0,62}[A-Za-z0-9_.+-])?$/;

/**
 * Validate a schema (object or JSON text) and return a normalised, frozen copy.
 * @param {unknown} input a schema object, or its JSON text
 * @returns {Schema}
 */
function parseSchema(input) {
  /** @type {any} */
  let obj = input;
  if (typeof input === 'string') {
    try {
      obj = JSON.parse(input);
    } catch (e) {
      throw new MatchError('bad-schema', 'The schema is not valid JSON.');
    }
  }
  /** @type {(m: string) => never} */
  const fail = (m) => {
    throw new MatchError('bad-schema', m);
  };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail('The schema must be a JSON object.');
  if (typeof obj.id !== 'string' || !SCHEMA_ID_RE.test(obj.id)) {
    fail('Schema "id" must be lower-case letters, digits, "-" or "_".');
  }
  if (!Number.isInteger(obj.version) || obj.version < 1 || obj.version > 1e6) {
    fail('Schema "version" must be a whole number from 1.');
  }
  if (!Array.isArray(obj.fields) || obj.fields.length < 1 || obj.fields.length > 20) {
    fail('Schema "fields" must list between 1 and 20 fields.');
  }
  const seen = new Set();
  const fields = obj.fields.map((/** @type {any} */ f, /** @type {number} */ i) => {
    if (!f || typeof f !== 'object') fail(`Field ${i + 1} must be an object.`);
    if (typeof f.id !== 'string' || !FIELD_ID_RE.test(f.id)) {
      fail(`Field ${i + 1} needs an "id" of lower-case letters, digits, "-" or "_".`);
    }
    if (seen.has(f.id)) fail(`Field id "${f.id}" is used twice.`);
    seen.add(f.id);
    const label = f.label == null ? f.id : String(f.label);
    if (label.length > 80) fail(`Field "${f.id}" has a label longer than 80 characters.`);
    if (!Array.isArray(f.options) || f.options.length < 2 || f.options.length > 500) {
      fail(`Field "${f.id}" must have between 2 and 500 options.`);
    }
    const optSeen = new Set();
    const options = f.options.map((/** @type {unknown} */ o) => {
      if (typeof o !== 'string' || !OPTION_RE.test(o)) {
        fail(`Field "${f.id}" has an option that is not plain letters, digits, spaces or "_.+-".`);
      }
      if (optSeen.has(o)) fail(`Field "${f.id}" lists option "${o}" twice.`);
      optSeen.add(o);
      return o;
    });
    return Object.freeze({ id: f.id, label, options: Object.freeze(options) });
  });
  const title = obj.title == null ? obj.id : String(obj.title).slice(0, 120);
  return Object.freeze({ id: obj.id, version: obj.version, title, fields: Object.freeze(fields) });
}

/**
 * Canonical JSON of the parts of a schema that affect matching (not titles or labels).
 * @param {Schema} schema
 * @returns {string}
 */
function schemaCanonical(schema) {
  return JSON.stringify({
    id: schema.id,
    version: schema.version,
    fields: schema.fields.map((f) => ({ id: f.id, options: f.options })),
  });
}

/**
 * Short fingerprint (first 16 hex characters of SHA-256) so both sides can check they agree.
 * @param {Schema} schema
 * @returns {Promise<string>} 16 hexadecimal characters
 */
async function schemaFingerprint(schema) {
  return toHex(await sha256(utf8('dealcleared-match-schema-v1\n' + schemaCanonical(schema)))).slice(0, 16);
}

/**
 * Canonical form of a fields entry:
 *   fields:<schema id>@<version>#<schema fingerprint>;<field id>=<value>;...
 * Fields always appear in schema order. Every value must be one of the schema's options.
 * @param {unknown} schemaInput
 * @param {Record<string, string> | null | undefined} values field id to chosen option
 * @returns {Promise<{ok: true, value: string, readback: string, fingerprint: string} | Failure>}
 */
async function normaliseFields(schemaInput, values) {
  const schema = parseSchema(schemaInput);
  const parts = [];
  const readback = [];
  for (const f of schema.fields) {
    const v = values ? values[f.id] : undefined;
    if (v == null || v === '') return { ok: false, error: `Choose a value for "${f.label}".` };
    if (!f.options.includes(v)) return { ok: false, error: `"${v}" is not an option for "${f.label}".` };
    parts.push(`${f.id}=${v}`);
    readback.push(`${f.label}: ${v}`);
  }
  const fp = await schemaFingerprint(schema);
  return {
    ok: true,
    value: `fields:${schema.id}@${schema.version}#${fp};${parts.join(';')}`,
    readback: readback.join(', '),
    fingerprint: fp,
  };
}

/**
 * Canonical secret string for a domain entry.
 * @param {string} normalisedDomain
 * @returns {string}
 */
function domainSecret(normalisedDomain) {
  return 'domain:' + normalisedDomain;
}

/**
 * Human-readable read-back of a canonical secret string.
 * @param {string} canonical
 * @returns {string}
 */
function describeSecret(canonical) {
  if (canonical.startsWith('domain:')) {
    const d = normaliseDomain(canonical.slice(7));
    return d.ok && d.value === canonical.slice(7) ? displayDomain(d) : canonical.slice(7);
  }
  if (canonical.startsWith('fields:')) return canonical.slice(canonical.indexOf(';') + 1).split(';').join(', ');
  return canonical;
}

/**
 * The exact bytes handed to Secure Comparator. The deal reference is bound in, so the same
 * secret under two different deal references never compares as equal.
 * @param {string} dealRef
 * @param {string} canonicalSecret
 * @returns {Uint8Array}
 */
function comparedSecretBytes(dealRef, canonicalSecret) {
  return lengthPrefixed([SECRET_DOMAIN, dealRef, canonicalSecret]);
}

/* ---------------------------------------------------------- commitments */

/**
 * Sealed fingerprint (commitment):
 *   SHA-256( LP("dealcleared-match-commit-v1") || LP(deal ref) || LP(canonical secret) || LP(nonce) )
 * where LP(x) is a 4-byte big-endian length followed by x, and nonce is 32 random bytes.
 * @param {string} dealRef
 * @param {string} canonicalSecret
 * @param {Uint8Array} nonce 32 bytes
 * @returns {Promise<string>} 64 hexadecimal characters
 */
async function computeCommitment(dealRef, canonicalSecret, nonce) {
  if (!(nonce instanceof Uint8Array) || nonce.length !== NONCE_BYTES) {
    throw new MatchError('bad-nonce', 'The nonce must be exactly 32 bytes.');
  }
  return toHex(await sha256(lengthPrefixed([COMMIT_DOMAIN, dealRef, canonicalSecret, nonce])));
}

/**
 * @param {string} dealRef
 * @param {string} commitmentHex
 * @returns {string}
 */
function formatCommitment(dealRef, commitmentHex) {
  return `${COMMIT_PREFIX}|${dealRef}|${commitmentHex}`;
}

/**
 * Parse a posted fingerprint line, e.g. "DEALCLEARED-COMMIT-V1|DEAL-001|<64 hex>".
 * @param {unknown} text
 * @returns {{dealRef: string, commitment: string}}
 */
function parseCommitment(text) {
  let t = String(text == null ? '' : text).replace(/\s+/g, '');
  if (!t) throw new MatchError('bad-commitment', 'Paste the other side\'s sealed fingerprint from the chat first.');
  // A chat app may add a name or time in front when text is copied ("Alex: DEALCLEARED-…"). Ignore it.
  const at = t.indexOf(COMMIT_PREFIX + '|');
  if (at > 0) t = t.slice(at);
  const m = /^DEALCLEARED-COMMIT-V1\|([^|]+)\|([0-9a-fA-F]{64})$/.exec(t);
  if (!m) {
    throw new MatchError(
      'bad-commitment',
      'That is not a complete sealed fingerprint. Copy the whole line the other side posted: it starts with DEALCLEARED-COMMIT-V1| and has nothing after the long code.'
    );
  }
  const deal = normaliseDealRef(m[1]);
  if (!deal.ok || deal.value !== m[1]) throw new MatchError('bad-commitment', 'The fingerprint has an invalid deal reference.');
  return { dealRef: m[1], commitment: m[2].toLowerCase() };
}

/**
 * Create a commitment with a fresh 32-byte nonce.
 * @param {string} dealRef
 * @param {string} canonicalSecret
 * @returns {Promise<Commitment>}
 */
async function createCommitment(dealRef, canonicalSecret) {
  const nonce = randomBytes(NONCE_BYTES);
  const commitment = await computeCommitment(dealRef, canonicalSecret, nonce);
  return { dealRef, canonicalSecret, nonceHex: toHex(nonce), commitment, line: formatCommitment(dealRef, commitment) };
}

/**
 * The private "opening" a user keeps; revealing it later proves what they entered.
 * @param {Commitment} c
 * @returns {string}
 */
function formatOpening(c) {
  return [
    OPENING_HEADER,
    `deal: ${c.dealRef}`,
    `secret: ${c.canonicalSecret}`,
    `nonce: ${c.nonceHex}`,
    `commitment: ${c.commitment}`,
    '',
  ].join('\n');
}

/**
 * @param {unknown} text
 * @returns {{dealRef: string, canonicalSecret: string, nonceHex: string, commitment: string|null}}
 */
function parseOpening(text) {
  const lines = String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const bad = () => {
    throw new MatchError('bad-opening', 'That is not a DealCleared Match opening. It should start with DEALCLEARED-OPENING-V1.');
  };
  if (lines[0] !== OPENING_HEADER) bad();
  /** @type {Record<string, string>} */
  const kv = {};
  for (const l of lines.slice(1)) {
    const i = l.indexOf(':');
    if (i < 1) bad();
    const k = l.slice(0, i).trim();
    if (k in kv) bad();
    kv[k] = l.slice(i + 1).trim();
  }
  for (const k of ['deal', 'secret', 'nonce']) if (!(k in kv)) bad();
  if (!/^[0-9a-f]{64}$/.test(kv.nonce)) throw new MatchError('bad-opening', 'The nonce in the opening must be 64 hexadecimal characters.');
  return { dealRef: kv.deal, canonicalSecret: kv.secret, nonceHex: kv.nonce, commitment: kv.commitment || null };
}

/**
 * Verify an opening against a posted fingerprint line.
 * Returns { valid, reason, dealRef, secret }.
 * @param {unknown} commitmentLine
 * @param {unknown} openingText
 * @returns {Promise<{valid: boolean, reason: string, dealRef?: string, secret?: string}>}
 */
async function verifyOpening(commitmentLine, openingText) {
  const c = parseCommitment(commitmentLine);
  const o = parseOpening(openingText);
  if (o.dealRef !== c.dealRef) return { valid: false, reason: 'The deal references do not match.' };
  const recomputed = await computeCommitment(o.dealRef, o.canonicalSecret, fromHex(o.nonceHex));
  if (!bytesEqual(fromHex(recomputed), fromHex(c.commitment))) {
    return { valid: false, reason: 'The opening does not match this fingerprint.' };
  }
  return { valid: true, reason: 'The opening matches the fingerprint.', dealRef: o.dealRef, secret: o.canonicalSecret };
}

/* ------------------------------------------------------------- messages */

/**
 * Wire format of one copy-paste block (one line):
 *   DEALCLEARED|v1|<deal ref>|run=<16 hex>|step=<n>/4|<base64url payload>|chk=<8 hex>
 * chk is the first 8 hex characters of SHA-256 of everything before "|chk=". It catches
 * copy-paste damage; it is not a security feature (Secure Comparator protects the content).
 * All whitespace is ignored when reading, so line-wrapping by a chat app does no harm.
 * @param {Message} m
 * @returns {Promise<string>}
 */
async function encodeMessage(m) {
  const { dealRef, runId, step, payload } = m;
  const body = `${PROTOCOL}|${PROTOCOL_VERSION}|${dealRef}|run=${runId}|step=${step}/${TOTAL_STEPS}|${toBase64Url(payload)}`;
  const chk = toHex(await sha256(utf8(body))).slice(0, 8);
  return `${body}|chk=${chk}`;
}

/**
 * @param {unknown} text
 * @returns {Promise<Message>}
 */
async function decodeMessage(text) {
  const t = String(text == null ? '' : text).replace(/\s+/g, '');
  if (!t) throw new MatchError('empty', 'Paste the block the other side sent you.');
  const marker = PROTOCOL + '|v';
  const at = t.indexOf(marker);
  if (at !== -1 && t.indexOf(marker, at + 1) !== -1) {
    throw new MatchError('several', 'That contains more than one block. Paste only the newest block the other side sent.');
  }
  // Strict: nothing but whitespace may come before the block. Text in front used to be ignored here,
  // but a relay could then add text of its own choosing and change what the check code is computed
  // over (docs/SECURITY-REVIEW.md, finding R1). Friendly handling of chat-app prefixes belongs to the
  // caller, before core: parseChatMessage and extractBlock find the block and pass only the block.
  if (at > 0) {
    throw new MatchError('extra-text', 'There is other text in front of the block. Pass only the block itself: it starts with DEALCLEARED|v1|.');
  }
  const parts = t.split('|');
  if (parts[0] !== PROTOCOL) {
    throw new MatchError('not-dealcleared', 'That is not a DealCleared Match block. Copy the whole block the other side sent: it starts with DEALCLEARED|v1|.');
  }
  if (parts[1] !== PROTOCOL_VERSION) {
    throw new MatchError('version', `This block uses protocol "${parts[1]}". This page only understands ${PROTOCOL_VERSION}.`);
  }
  if (parts.length !== 7) throw new MatchError('malformed', 'The block is incomplete or damaged. Copy the whole block again.');
  const [, , dealRef, runPart, stepPart, payloadB64, chkPart] = parts;
  const deal = normaliseDealRef(dealRef);
  if (!deal.ok || deal.value !== dealRef) throw new MatchError('malformed', 'The block has an invalid deal reference.');
  const run = /^run=([0-9a-f]{16})$/.exec(runPart);
  if (!run) throw new MatchError('malformed', 'The block has an invalid run number.');
  const st = /^step=([1-4])\/4$/.exec(stepPart);
  if (!st) throw new MatchError('malformed', 'The block has an invalid step number.');
  const chk = /^chk=([0-9a-f]{8})$/.exec(chkPart);
  if (!chk) throw new MatchError('malformed', 'The block has an invalid check code.');
  const body = parts.slice(0, 6).join('|');
  const expected = toHex(await sha256(utf8(body))).slice(0, 8);
  if (expected !== chk[1]) {
    throw new MatchError('checksum', 'The block was damaged in copying (check code mismatch). Copy the whole block again.');
  }
  const step = Number(st[1]);
  const payload = fromBase64Url(payloadB64);
  if (payload.length !== STEP_PAYLOAD_BYTES[step]) {
    throw new MatchError('malformed', `Step ${step} should carry ${STEP_PAYLOAD_BYTES[step]} bytes but this carries ${payload.length}.`);
  }
  return { dealRef, runId: run[1], step, payload };
}

/**
 * Friendly reading of a block typed or pasted by a person or an agent: find the one block in the
 * text and return it alone, so a name or time a chat app puts in front ("Alex: DEALCLEARED|v1|...")
 * does no harm. Refuses no block and several blocks. The result still goes through decodeMessage,
 * and Session keeps only the canonical encoding, so this can never change the check code.
 * @param {unknown} text
 * @returns {string}
 */
function extractBlock(text) {
  const found = findBlock(text);
  if (!found) {
    if (!String(text == null ? '' : text).trim()) throw new MatchError('empty', 'Paste the block the other side sent you.');
    throw new MatchError('not-dealcleared', 'That is not a DealCleared Match block. Copy the whole block the other side sent: it starts with DEALCLEARED|v1|.');
  }
  return found.block;
}

/** The shape of a whole block once whitespace is removed; it ends with exactly 8 hex characters. */
const BLOCK_SHAPE = /^DEALCLEARED\|v[^|]*\|[^|]*\|run=[^|]*\|step=[^|]*\|[A-Za-z0-9_-]*\|chk=[0-9a-f]{8}/;

/**
 * Find the one block in text from a person, a chat app or a mail app, with all whitespace removed.
 * Anything before it (a name, a time, "On Tuesday Sam wrote:") and anything after a complete block
 * (a signature, "Sent from my iPhone", a quoted reply) is left out. Lines a mail app quotes (they
 * start with ">") are an older message and are not read, unless nothing else holds a block.
 * Throws "several" when more than one block is left. A block cut short is returned as it is, so that
 * decodeMessage refuses it as damaged. Returns null when there is no block at all.
 * @param {unknown} text
 * @returns {{head: string, block: string}|null}
 */
function findBlock(text) {
  const raw = String(text == null ? '' : text);
  const strip = (/** @type {string} */ x) => x.replace(/\s+/g, '');
  const marker = PROTOCOL + '|v';
  const lines = raw.split(/\r?\n/);
  let t = strip(lines.filter((l) => !/^\s*>/.test(l)).join('\n'));
  if (!t.includes(marker)) t = strip(lines.map((l) => l.replace(/^\s*(?:>\s*)+/, '')).join('\n'));
  const at = t.indexOf(marker);
  if (at === -1) return null;
  if (t.indexOf(marker, at + 1) !== -1) {
    throw new MatchError('several', 'That contains more than one block. Paste only the newest block the other side sent.');
  }
  const rest = t.slice(at);
  const whole = BLOCK_SHAPE.exec(rest);
  return { head: t.slice(0, at), block: whole ? whole[0] : rest };
}

/* --------------------------------------------------- deal references */

/**
 * The built-in word list for generated deal references: 256 short, plain words, so one random byte
 * picks one word with no bias.
 * @type {readonly string[]}
 */
const REF_WORDS = Object.freeze([
  'amber', 'anchor', 'apple', 'arch', 'arrow', 'aspen', 'atlas', 'autumn', 'badge', 'bamboo', 'banner', 'barley',
  'basil', 'beacon', 'beech', 'berry', 'birch', 'bison', 'blossom', 'bluff', 'bolt', 'bramble', 'brass', 'breeze',
  'brick', 'bridge', 'brook', 'bronze', 'cabin', 'cactus', 'canal', 'candle', 'canyon', 'cape', 'carbon', 'cargo',
  'cedar', 'cello', 'chalk', 'cherry', 'chess', 'cider', 'citrus', 'clay', 'cliff', 'clover', 'cobalt', 'comet',
  'copper', 'coral', 'cotton', 'crane', 'crater', 'creek', 'crest', 'crystal', 'cypress', 'daisy', 'delta', 'denim',
  'desert', 'dock', 'dolphin', 'drift', 'dune', 'eagle', 'echo', 'elder', 'elm', 'ember', 'emerald', 'engine',
  'fable', 'falcon', 'fern', 'ferry', 'field', 'fig', 'flint', 'forest', 'fossil', 'fountain', 'fox', 'frost',
  'garden', 'garnet', 'gate', 'glacier', 'glade', 'granite', 'grape', 'gravel', 'grove', 'gull', 'harbour',
  'harvest', 'hazel', 'heath', 'heron', 'hill', 'holly', 'honey', 'horizon', 'iris', 'island', 'ivory', 'jade',
  'jasmine', 'juniper', 'kayak', 'kettle', 'kite', 'lagoon', 'lake', 'lantern', 'larch', 'lark', 'laurel', 'lava',
  'lemon', 'lily', 'linen', 'lotus', 'lunar', 'maple', 'marble', 'meadow', 'mesa', 'mint', 'mist', 'moss',
  'mountain', 'needle', 'nest', 'nickel', 'north', 'nutmeg', 'oak', 'oasis', 'ocean', 'olive', 'onyx', 'opal',
  'orbit', 'orchard', 'otter', 'owl', 'paddle', 'palm', 'panda', 'paper', 'pebble', 'pepper', 'pier', 'pilot',
  'pine', 'planet', 'plum', 'polar', 'pond', 'poppy', 'prairie', 'quartz', 'quill', 'rain', 'raven', 'reed', 'reef',
  'ridge', 'river', 'robin', 'rocket', 'rose', 'ruby', 'saffron', 'sage', 'sail', 'salmon', 'sand', 'sapphire',
  'satin', 'shell', 'shore', 'silver', 'slate', 'sparrow', 'spruce', 'star', 'stone', 'storm', 'summit', 'sun',
  'swan', 'tango', 'teal', 'thistle', 'thunder', 'tide', 'timber', 'topaz', 'tower', 'trail', 'tulip', 'tundra',
  'valley', 'velvet', 'violet', 'walnut', 'wave', 'willow', 'wind', 'winter', 'wren', 'yacht', 'zephyr', 'basin',
  'canopy', 'cove', 'dawn', 'dusk', 'feather', 'glow', 'hollow', 'jetty', 'kestrel', 'marsh', 'moon', 'nova',
  'pearl', 'prism', 'quiet', 'rapid', 'seed', 'spark', 'spring', 'stream', 'tiger', 'torch', 'upland', 'vapour',
  'vista', 'wharf', 'wild', 'acorn', 'bay', 'cloud', 'dew', 'grain', 'hawk', 'inlet', 'knot', 'leaf', 'loom',
  'mango', 'meteor', 'oat',
]);

/**
 * A new deal reference: three random words and two random digits, e.g. "MAPLE-RIVER-COBALT-42".
 * Random from crypto.getRandomValues (randomBytes), never from user input. 256^3 x 100 is about
 * 1.7 billion references, so two checks almost never share one by chance.
 * @param {(n: number) => Uint8Array} [rand] source of random bytes (for tests; defaults to randomBytes)
 * @returns {string}
 */
function generateDealRef(rand = randomBytes) {
  const b = rand(3);
  if (!(b instanceof Uint8Array) || b.length !== 3 || REF_WORDS.length !== 256) throw new Error('Could not make a reference.');
  let n;
  // Rejection sampling: a byte under 200 maps evenly onto 00 to 99.
  do {
    n = rand(1)[0];
  } while (n >= 200);
  const words = [REF_WORDS[b[0]], REF_WORDS[b[1]], REF_WORDS[b[2]]];
  return `${words.join('-')}-${String(n % 100).padStart(2, '0')}`.toUpperCase();
}

/**
 * How a deal reference is shown to people: lower case, which reads more easily.
 * @param {string} dealRef
 * @returns {string}
 */
function displayDealRef(dealRef) {
  return String(dealRef).toLowerCase();
}

/* ------------------------------------------------------- chat messages */

const KIND_PREFIX = 'DEALCLEARED-KIND';

/**
 * The text a person copies into a chat. One message per step. It carries the block of that step,
 * and on steps 1 and 2 also the sender's sealed fingerprint, so the fingerprints are exchanged
 * inside the check and the person never handles them separately. Steps 1 and 2 both arrive before
 * either side can learn the result (the responder learns it from step 3, the initiator from step 4),
 * so each side has posted its fingerprint before it learns anything.
 *
 * Layout (all whitespace is ignored when reading, so a chat app may wrap the lines):
 *   one plain sentence for the person who receives it
 *   [DEALCLEARED-KIND|LIST|<schema fingerprint>]   only when the check compares list choices
 *   [DEALCLEARED-COMMIT-V1|<deal ref>|<64 hex>]    steps 1 and 2
 *   DEALCLEARED|v1|<deal ref>|run=...|step=<n>/4|...|chk=...
 *
 * @param {{block: string, commitmentLine?: string|null, listFingerprint?: string|null}} m
 * @returns {string}
 */
function formatChatMessage({ block, commitmentLine = null, listFingerprint = null }) {
  const step = /\|step=([1-4])\/4\|/.exec(block);
  if (!step) throw new MatchError('malformed', 'Internal error: not a block.');
  const n = Number(step[1]);
  const lead = {
    1: 'DealCleared check. Open dealcleared.com/match, choose "I\'ve received a check" and paste this whole message.',
    2: 'DealCleared check, my reply. Paste this whole message into your open check.',
    3: 'DealCleared check, step 3. Paste this whole message into your open check.',
    4: 'DealCleared check, last step. Paste this whole message into your open check to see the result.',
  }[n];
  const lines = [lead];
  if (listFingerprint) lines.push(`${KIND_PREFIX}|LIST|${listFingerprint}`);
  if (commitmentLine) lines.push(commitmentLine);
  lines.push(block);
  return lines.join('\n');
}

/**
 * Read a pasted chat message: find the block, and the sealed fingerprint and list marker if any.
 * Throws MatchError in plain words when it is not a usable message.
 * @param {unknown} text
 * @returns {Promise<{step: number, dealRef: string, runId: string, block: string,
 *   commitment: {dealRef: string, commitment: string}|null, listFingerprint: string|null}>}
 */
async function parseChatMessage(text) {
  if (!String(text == null ? '' : text).trim()) throw new MatchError('empty', 'Paste the message they sent you.');
  let found;
  try {
    found = findBlock(text);
  } catch (e) {
    throw new MatchError('several', 'That holds more than one message. Paste only their newest message.');
  }
  if (!found) {
    throw new MatchError('not-dealcleared', 'That is not a DealCleared message. Copy their whole message and paste it again.');
  }
  const { block, head } = found;
  let msg;
  try {
    msg = await decodeMessage(block);
  } catch (e) {
    if (e instanceof MatchError && e.code === 'several') {
      throw new MatchError('several', 'That holds more than one message. Paste only their newest message.');
    }
    throw new MatchError(e instanceof MatchError ? e.code : 'malformed', 'Part of the message is missing or changed. Copy their whole message again and paste it.');
  }
  /** @type {{dealRef: string, commitment: string}|null} */
  let commitment = null;
  const cm = [...head.matchAll(/DEALCLEARED-COMMIT-V1\|[A-Z0-9_-]{1,64}\|[0-9a-fA-F]{64}(?![0-9a-f])/g)];
  if (cm.length > 1) throw new MatchError('several', 'That holds more than one message. Paste only their newest message.');
  if (cm.length === 1) {
    commitment = parseCommitment(cm[0][0]);
    if (commitment.dealRef !== msg.dealRef) {
      throw new MatchError('malformed', 'Part of the message is missing or changed. Copy their whole message again and paste it.');
    }
  }
  const km = /DEALCLEARED-KIND\|LIST\|([0-9a-f]{16})/.exec(head);
  if ((msg.step === 1 || msg.step === 2) && !commitment) {
    throw new MatchError('no-commitment', 'Part of the message is missing. Copy their whole message, from the first line to the last, and paste it again.');
  }
  return { step: msg.step, dealRef: msg.dealRef, runId: msg.runId, block, commitment, listFingerprint: km ? km[1] : null };
}

/* --------------------------------------------------- links and incoming text */

/** The longest text the page will even look at: a whole message is under 1,000 characters. */
const INCOMING_MAX_CHARS = 8192;
/** The longest "#m=" fragment the page will read (the longest real one is about 620 characters). */
const FRAGMENT_MAX_CHARS = 700;
const FRAGMENT_FORMAT = 1;
const FRAG_HAS_COMMITMENT = 0x10;
const FRAG_HAS_LIST = 0x20;
const FRAG_LITERAL_REF = 0x40;

/**
 * A chat message as the part of a share link after "#m=". The same content as the message, packed
 * as bytes to keep links and QR codes small, then unpadded base64url:
 *
 *   1 byte   format (1)
 *   1 byte   step (1 to 4), plus flags: 0x10 sealed fingerprint follows, 0x20 list marker follows,
 *            0x40 the reference is spelled out rather than given as word numbers
 *   8 bytes  run id
 *   ref      three word numbers and the two digits (4 bytes), or a length byte and ASCII
 *   payload  the step's Secure Comparator bytes (fixed length per step)
 *   32 bytes sealed fingerprint (steps 1 and 2)
 *   8 bytes  list fingerprint (only when the check compares list choices)
 *
 * It holds a step of the comparison and, on steps 1 and 2, a sealed fingerprint. Never an entry.
 * @param {string} text a chat message from formatChatMessage
 * @returns {string}
 */
function messageToFragment(text) {
  const bad = () => new MatchError('malformed', 'Internal error: not a message.');
  const lines = String(text).split('\n').map((l) => l.trim());
  const block = /^DEALCLEARED\|v1\|([A-Z0-9_-]{1,64})\|run=([0-9a-f]{16})\|step=([1-4])\/4\|([A-Za-z0-9_-]+)\|chk=[0-9a-f]{8}$/.exec(lines[lines.length - 1] || '');
  if (!block) throw bad();
  const [, dealRef, runId, stepText, payloadB64] = block;
  const step = Number(stepText);
  const payload = fromBase64Url(payloadB64);
  if (payload.length !== STEP_PAYLOAD_BYTES[step]) throw bad();
  /** @type {Uint8Array|null} */
  let commitment = null;
  /** @type {Uint8Array|null} */
  let list = null;
  for (const l of lines.slice(0, -1)) {
    const c = /^DEALCLEARED-COMMIT-V1\|([A-Z0-9_-]{1,64})\|([0-9a-f]{64})$/.exec(l);
    if (c && c[1] === dealRef) commitment = fromHex(c[2]);
    const k = /^DEALCLEARED-KIND\|LIST\|([0-9a-f]{16})$/.exec(l);
    if (k) list = fromHex(k[1]);
  }
  const words = /^([A-Z]+)-([A-Z]+)-([A-Z]+)-(\d\d)$/.exec(dealRef);
  const idx = words ? [1, 2, 3].map((i) => REF_WORDS.indexOf(words[i].toLowerCase())) : [];
  const coded = idx.length === 3 && idx.every((i) => i >= 0);
  const ref = coded ? Uint8Array.from(idx.concat(Number(/** @type {RegExpExecArray} */ (words)[4]))) : concatBytes([Uint8Array.of(dealRef.length), utf8(dealRef)]);
  const flags = step | (commitment ? FRAG_HAS_COMMITMENT : 0) | (list ? FRAG_HAS_LIST : 0) | (coded ? 0 : FRAG_LITERAL_REF);
  return toBase64Url(
    concatBytes([Uint8Array.of(FRAGMENT_FORMAT, flags), fromHex(runId), ref, payload, commitment || new Uint8Array(0), list || new Uint8Array(0)])
  );
}

/**
 * The reverse of messageToFragment, strict: the size cap, canonical base64url, the exact length the
 * flags imply, and nothing left over. The result is ordinary message text, which then goes through
 * parseChatMessage like any pasted message, so a link can do nothing a paste cannot.
 * @param {unknown} fragment the text after "#m="
 * @returns {Promise<string>} message text
 */
async function messageFromFragment(fragment) {
  const bad = () => new MatchError('bad-link', 'That link is not complete. Ask them to send the message again.');
  const f = String(fragment == null ? '' : fragment);
  if (!f || f.length > FRAGMENT_MAX_CHARS || !/^[A-Za-z0-9_-]+$/.test(f)) throw bad();
  /** @type {Uint8Array} */
  let b;
  try {
    b = fromBase64Url(f);
  } catch (e) {
    throw bad();
  }
  if (b.length < 10 || b[0] !== FRAGMENT_FORMAT) throw bad();
  const flags = b[1];
  const step = flags & 0x0f;
  if (step < 1 || step > TOTAL_STEPS || flags & ~(0x0f | FRAG_HAS_COMMITMENT | FRAG_HAS_LIST | FRAG_LITERAL_REF)) throw bad();
  let at = 2;
  /** @param {number} n */
  const take = (n) => {
    if (at + n > b.length) throw bad();
    at += n;
    return b.subarray(at - n, at);
  };
  const runId = toHex(take(RUN_ID_BYTES));
  let dealRef;
  if (flags & FRAG_LITERAL_REF) {
    const raw = take(take(1)[0]);
    dealRef = '';
    for (const c of raw) dealRef += String.fromCharCode(c);
  } else {
    const r = take(4);
    if (r[3] > 99) throw bad();
    dealRef = `${REF_WORDS[r[0]]}-${REF_WORDS[r[1]]}-${REF_WORDS[r[2]]}-${String(r[3]).padStart(2, '0')}`.toUpperCase();
  }
  const d = normaliseDealRef(dealRef);
  if (!d.ok || d.value !== dealRef) throw bad();
  const payload = take(STEP_PAYLOAD_BYTES[step]);
  const lines = [];
  const commitment = flags & FRAG_HAS_COMMITMENT ? toHex(take(32)) : null;
  if (flags & FRAG_HAS_LIST) lines.push(`${KIND_PREFIX}|LIST|${toHex(take(8))}`);
  if (commitment) lines.push(formatCommitment(dealRef, commitment));
  if (at !== b.length) throw bad();
  lines.push(await encodeMessage({ dealRef, runId, step, payload }));
  return lines.join('\n');
}

/**
 * Read anything a person pasted, dropped, scanned or opened: a chat message, or a share link that
 * carries one after "#m=". Everything is treated as hostile: capped in size, parsed strictly, and
 * never interpreted as anything but a message.
 * @param {unknown} input
 * @returns {ReturnType<typeof parseChatMessage>}
 */
async function parseIncoming(input) {
  if (typeof input !== 'string') throw new MatchError('empty', 'Paste the message they sent you.');
  if (input.length > INCOMING_MAX_CHARS) {
    throw new MatchError('too-long', 'That is too long to be a check message. Paste only the message they sent.');
  }
  if (!input.includes(PROTOCOL + '|v')) {
    const link = /#m=([A-Za-z0-9_-]*)/.exec(input);
    if (link) return parseChatMessage(await messageFromFragment(link[1]));
  }
  return parseChatMessage(input);
}

/* ------------------------------------------------------------ run limit */

/**
 * @param {StorageLike | null | undefined} storage
 * @returns {StorageLike | null}
 */
function safeStorage(storage) {
  if (storage === null) return null;
  try {
    const s = storage || (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null);
    if (!s) return null;
    const probe = '__dealcleared_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch (e) {
    return null;
  }
}

/**
 * Policy aid: at most one run per deal reference in this browser, plus one retry that both
 * parties have agreed. Never more than MAX_RUNS_PER_DEAL in total. Only deal references and
 * times are stored; never a secret.
 *
 * This is not the security boundary. The real protection is that every run needs the other
 * party to take part live.
 */
class RunLedger {
  /** @param {StorageLike | null} [storage] defaults to globalThis.localStorage; null means no storage */
  constructor(storage) {
    this.storage = safeStorage(storage);
  }
  get available() {
    return this.storage !== null;
  }
  /** @returns {Record<string, {count?: number, at?: string[]}>} */
  _read() {
    if (!this.storage) return {};
    try {
      const v = JSON.parse(this.storage.getItem(LEDGER_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) {
      return {};
    }
  }
  /** @param {Record<string, {count?: number, at?: string[]}>} obj */
  _write(obj) {
    if (!this.storage) return;
    this.storage.setItem(LEDGER_KEY, JSON.stringify(obj));
  }
  /**
   * @param {string} dealRef
   * @returns {number}
   */
  runs(dealRef) {
    const e = this._read()[dealRef];
    const c = e && e.count;
    return typeof c === 'number' && Number.isInteger(c) && c > 0 ? c : 0;
  }
  /**
   * { runs, max, allowed, needsRetryConsent, refused, storageAvailable }
   * @param {string} dealRef
   * @returns {LedgerStatus}
   */
  status(dealRef) {
    const runs = this.runs(dealRef);
    return {
      runs,
      max: MAX_RUNS_PER_DEAL,
      allowed: runs < MAX_RUNS_PER_DEAL,
      needsRetryConsent: runs === 1,
      refused: runs >= MAX_RUNS_PER_DEAL,
      storageAvailable: this.available,
    };
  }
  /**
   * Throw MatchError if a new run of this deal is not allowed now. Records nothing.
   * @param {string} dealRef
   * @param {{retryAgreed?: boolean}} [opts]
   * @returns {LedgerStatus}
   */
  assertAllowed(dealRef, { retryAgreed = false } = {}) {
    const st = this.status(dealRef);
    if (st.refused) {
      throw new MatchError(
        'limit',
        `Deal ${dealRef} has already been checked ${st.runs} times in this browser. The limit is ${MAX_RUNS_PER_DEAL} (one check and one agreed retry).`
      );
    }
    if (st.needsRetryConsent && !retryAgreed) {
      throw new MatchError(
        'retry-consent',
        `Deal ${dealRef} has already been checked once. A second (final) run needs both parties to agree to a retry.`
      );
    }
    return st;
  }
  /**
   * Check the policy and, if allowed, record a new run. Throws MatchError if refused.
   * @param {string} dealRef
   * @param {{retryAgreed?: boolean, now?: Date}} [opts]
   * @returns {LedgerStatus}
   */
  begin(dealRef, { retryAgreed = false, now = new Date() } = {}) {
    const st = this.assertAllowed(dealRef, { retryAgreed });
    const all = this._read();
    const prev = all[dealRef] && Array.isArray(all[dealRef].at) ? all[dealRef].at : [];
    all[dealRef] = { count: st.runs + 1, at: prev.concat([now.toISOString()]).slice(-MAX_RUNS_PER_DEAL) };
    this._write(all);
    return this.status(dealRef);
  }
}

/* -------------------------------------------------------------- session */

/**
 * One comparison run between two parties, driving a Themis Secure Comparator.
 *
 *   initiator: start()          -> block 1
 *   responder: receive(block 1) -> block 2
 *   initiator: receive(block 2) -> block 3
 *   responder: receive(block 3) -> block 4, result
 *   initiator: receive(block 4) -> result
 *
 * Blocks that are malformed, for another deal or run, out of order, or our own are rejected
 * without touching the comparator, so the user can paste again. If Secure Comparator itself
 * rejects a block, the run is over and fails closed (never "Same").
 */
class Session {
  /**
   * @param {object} o
   * @param {'initiator'|'responder'} o.role
   * @param {string} o.dealRef        normalised deal reference
   * @param {string} o.canonicalSecret canonical secret string
   * @param {() => Comparator} o.createComparator returns a fresh Themis SecureComparator
   */
  constructor({ role, dealRef, canonicalSecret, createComparator }) {
    if (role !== 'initiator' && role !== 'responder') throw new MatchError('role', 'Unknown role.');
    const d = normaliseDealRef(dealRef);
    if (!d.ok || d.value !== dealRef) throw new MatchError('deal', 'Invalid deal reference.');
    if (typeof canonicalSecret !== 'string' || !canonicalSecret) throw new MatchError('secret', 'Missing secret.');
    this.role = role;
    this.dealRef = dealRef;
    /** @type {string|null} */
    this.runId = null;
    /** @type {'new'|'waiting'|'done'|'failed'} */
    this.state = 'new';
    this.expectStep = role === 'initiator' ? 2 : 1;
    /** @type {Result|null} */
    this.result = null;
    /** @type {string[]} the four blocks, in order, each in its one canonical encoding */
    this.transcript = [];
    /** @type {Comparator|null} */
    this.comparator = createComparator();
    this.comparator.append(comparedSecretBytes(dealRef, canonicalSecret));
  }

  /** @returns {Promise<string>} block 1 */
  async start() {
    if (this.role !== 'initiator') throw new MatchError('role', 'Only the side that starts can create the first block.');
    if (this.state !== 'new') throw new MatchError('state', 'This run has already started.');
    this.runId = toHex(randomBytes(RUN_ID_BYTES));
    const payload = this._guard(() => this._cmp().begin());
    this.state = 'waiting';
    const block = await encodeMessage({ dealRef: this.dealRef, runId: this.runId, step: 1, payload });
    this.transcript.push(block);
    return block;
  }

  /**
   * Fully check an incoming block against this run without touching the comparator.
   * Returns the decoded message, or throws MatchError (the user can paste again).
   * @param {unknown} text
   * @returns {Promise<Message>}
   */
  async check(text) {
    if (this.state === 'done') throw new MatchError('state', 'This run is finished.');
    if (this.state === 'failed') throw new MatchError('state', 'This run has failed. Start a new run if both of you agree.');
    if (this.role === 'initiator' && this.state === 'new') throw new MatchError('state', 'Start the run first.');
    const msg = await decodeMessage(text);
    if (msg.dealRef !== this.dealRef) {
      throw new MatchError('wrong-deal', `This block is for deal ${msg.dealRef}, but you are checking deal ${this.dealRef}.`);
    }
    if (this.role === 'initiator' && msg.step === 1 && msg.runId !== this.runId) {
      throw new MatchError(
        'both-started',
        'This is the first block of a different run: it looks as if you both chose "I start". Agree in the chat who starts, then both press "Start over".'
      );
    }
    if (STEP_SENDER[msg.step] === this.role) {
      throw new MatchError('own-message', `That is your own block (step ${msg.step}). Paste the block the other side sent you.`);
    }
    if (this.role === 'responder' && msg.step === 1 && this.runId !== null && msg.runId !== this.runId) {
      throw new MatchError(
        'new-run',
        'This is the first block of a new check. If the other side pressed "Start over", press "Start over" too and begin again together.'
      );
    }
    if (msg.step < this.expectStep) {
      throw new MatchError('order', `This is an older block that you have already used (step ${msg.step}). Paste the newest block the other side sent: it says step ${this.expectStep} of ${TOTAL_STEPS}.`);
    }
    if (msg.step !== this.expectStep) {
      throw new MatchError('order', `This block is from a later step (step ${msg.step}). Paste the block that says step ${this.expectStep} of ${TOTAL_STEPS}.`);
    }
    if (this.runId !== null && msg.runId !== this.runId) {
      throw new MatchError('wrong-run', 'This block belongs to a different run of this deal. Paste the block from the current run.');
    }
    return msg;
  }

  /**
   * Check code: a hash of all four blocks in their one canonical form, as this side sent and
   * decoded them. Both sides read it out to each other. If anyone changed, replaced or relayed
   * blocks through a second run, the two codes differ. 80 bits (20 hex characters in five groups),
   * so a relay cannot grind its own blocks until the two codes agree. Available once the run is done.
   * @returns {Promise<string|null>} e.g. "4F2A-91C0-7B3E-0D5C-A817", or null before the run is done
   */
  async checkCode() {
    if (this.state !== 'done' || this.transcript.length !== TOTAL_STEPS) return null;
    const h = toHex(await sha256(lengthPrefixed([CHECK_CODE_DOMAIN].concat(this.transcript))));
    const groups = [];
    for (let i = 0; i < CHECK_CODE_HEX; i += 4) groups.push(h.slice(i, i + 4));
    return groups.join('-').toUpperCase();
  }

  /**
   * Returns { outgoing: string|null, result: 'same'|'different'|null }.
   * @param {unknown} text
   * @param {{beforeReveal?: () => Promise<void> | void}} [opts] beforeReveal is called once, at
   *   COUNT_STEP[role], after Secure Comparator has accepted the block and before anything that
   *   depends on the result is released. If it throws, the run fails closed with no result.
   * @returns {Promise<{outgoing: string|null, result: Result|null}>}
   */
  async receive(text, opts = {}) {
    const msg = await this.check(text);
    if (this.runId === null) this.runId = msg.runId;
    // The transcript holds the canonical encoding of the decoded block, never the text as given, so
    // nothing a caller or a relay adds around a block can reach the check code.
    this.transcript.push(await encodeMessage(msg));
    const reply = this._guard(() => this._cmp().proceed(msg.payload));
    if (opts.beforeReveal && msg.step === COUNT_STEP[this.role]) {
      try {
        await opts.beforeReveal();
      } catch (e) {
        this._fail();
        throw e;
      }
    }
    let outgoing = null;
    const nextStep = msg.step + 1;
    if (nextStep <= TOTAL_STEPS) {
      if (!(reply instanceof Uint8Array) || reply.length !== STEP_PAYLOAD_BYTES[nextStep]) {
        this._fail();
        throw new MatchError('protocol', 'Secure Comparator produced an unexpected reply. The run has been stopped.');
      }
      outgoing = await encodeMessage({ dealRef: this.dealRef, runId: this.runId, step: nextStep, payload: reply });
      this.transcript.push(outgoing);
      this.expectStep = nextStep + 1;
    }
    if (nextStep >= TOTAL_STEPS) this._finish();
    if (this.state === 'waiting' || this.state === 'new') this.state = 'waiting';
    return { outgoing, result: this.result };
  }

  /**
   * The live comparator. Inside _guard and _finish, a destroyed one fails the run closed.
   * @returns {Comparator}
   */
  _cmp() {
    if (!this.comparator) throw new MatchError('state', 'This run has ended.');
    return this.comparator;
  }

  /**
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  _guard(fn) {
    try {
      return fn();
    } catch (e) {
      this._fail();
      throw new MatchError('protocol', 'Secure Comparator rejected the block, so this run has been stopped. No result was produced.');
    }
  }

  _finish() {
    let equal;
    try {
      if (!this._cmp().complete()) throw new Error('not complete');
      equal = this._cmp().compareEqual();
    } catch (e) {
      this._fail();
      throw new MatchError('protocol', 'The comparison did not complete. No result was produced.');
    }
    this.result = equal === true ? 'same' : 'different';
    this.state = 'done';
    this._destroy();
  }

  _fail() {
    this.state = 'failed';
    this.result = null;
    this._destroy();
  }

  _destroy() {
    if (this.comparator) {
      try {
        this.comparator.destroy();
      } catch (e) {
        /* ignore */
      }
      this.comparator = null;
    }
  }
}

module.exports = {
  TOOL_VERSION,
  PROTOCOL,
  PROTOCOL_VERSION,
  NONCE_BYTES,
  TOTAL_STEPS,
  MAX_RUNS_PER_DEAL,
  LEDGER_KEY,
  STEP_PAYLOAD_BYTES,
  STEP_SENDER,
  COUNT_STEP,
  DEFAULT_SCHEMA,
  MatchError,
  toHex,
  fromHex,
  toBase64Url,
  fromBase64Url,
  sha256,
  lengthPrefixed,
  normaliseDealRef,
  REF_WORDS,
  generateDealRef,
  displayDealRef,
  formatChatMessage,
  parseChatMessage,
  INCOMING_MAX_CHARS,
  FRAGMENT_MAX_CHARS,
  messageToFragment,
  messageFromFragment,
  parseIncoming,
  normaliseDomain,
  punycodeDecodeLabel,
  displayDomain,
  domainSecret,
  describeSecret,
  parseSchema,
  schemaFingerprint,
  normaliseFields,
  comparedSecretBytes,
  computeCommitment,
  createCommitment,
  formatCommitment,
  parseCommitment,
  formatOpening,
  parseOpening,
  verifyOpening,
  encodeMessage,
  decodeMessage,
  extractBlock,
  CHECK_CODE_HEX,
  RunLedger,
  Session,
};
