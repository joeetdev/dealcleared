# Core API

The core is three CommonJS files with no dependencies, no DOM and no network code. They run
unchanged in Node 20 or later and in browsers (`src/qr.js`, the QR drawing code, is a fourth file of
the same kind):

```js
const core = require('./src/core.js');                  // logic and the Session
const { loadThemis } = require('./src/themis.js');      // the comparator (needs the vendored Themis)
const { runOverTransport } = require('./src/transport.js');
```

`src/themis.js` requires `../vendor/wasm-themis-0.15.0/`, so keep that folder next to `src/` (as the
repository and `packages/mcp-local/core/` do). Types are given as JSDoc in the source and checked
with `tsc`.

A test (`test/api.test.js`) checks that every export listed here exists, that nothing exported is
missing from this page, and that the example below runs in a fresh Node process.

## Example: a complete check in Node

```js
const fs = require('fs');
const core = require('./src/core.js');
const { loadThemis } = require('./src/themis.js');

(async () => {
  const themis = await loadThemis(new Uint8Array(fs.readFileSync('vendor/wasm-themis-0.15.0/libthemis.wasm')));
  const deal = core.normaliseDealRef('deal-001').value;                      // "DEAL-001"
  const mine = core.domainSecret(core.normaliseDomain('https://www.Example.com/').value);
  const theirs = core.domainSecret(core.normaliseDomain('example.com').value);
  const A = new core.Session({ role: 'initiator', dealRef: deal, canonicalSecret: mine, createComparator: themis.createComparator });
  const B = new core.Session({ role: 'responder', dealRef: deal, canonicalSecret: theirs, createComparator: themis.createComparator });
  const b2 = await B.receive(await A.start());        // block 1 -> block 2
  const b3 = await A.receive(b2.outgoing);            // block 2 -> block 3
  const b4 = await B.receive(b3.outgoing);            // block 3 -> block 4, B has its result
  const end = await A.receive(b4.outgoing);           // A has its result
  console.log(end.result, b4.result, await A.checkCode() === await B.checkCode()); // same same true
})();
```

In real use the two sessions are on two machines, and the blocks travel through a transport.

## `src/core.js`

### Constants

| Export | Value |
|---|---|
| `TOOL_VERSION` | Version of the page and core, e.g. `"1.3.0"`. Equals `package.json` `version`. |
| `PROTOCOL`, `PROTOCOL_VERSION` | `"DEALCLEARED"`, `"v1"`: the first two fields of every block. |
| `NONCE_BYTES` | `32`: size of a fingerprint nonce. |
| `TOTAL_STEPS` | `4`: blocks per run. |
| `MAX_RUNS_PER_DEAL` | `2`: one run plus one agreed retry. |
| `LEDGER_KEY` | Storage key of the run counter. |
| `STEP_PAYLOAD_BYTES` | Exact Themis payload size per step: `{1: 192, 2: 352, 3: 256, 4: 96}`. |
| `STEP_SENDER` | Which role sends each step. |
| `COUNT_STEP` | `{initiator: 2, responder: 3}`: the incoming step at which a run is counted (see `Session.receive`). |
| `DEFAULT_SCHEMA` | The built-in example list for "fields" mode (invented values). |
| `INCOMING_MAX_CHARS` | `8192`: the longest text `parseIncoming` will look at (a whole message is under 1,000 characters). |
| `FRAGMENT_MAX_CHARS` | `700`: the longest share-link fragment `messageFromFragment` will read. |

### Errors

- `MatchError` (`name`, `code`, `message`). Thrown for every expected problem. `code` is a short
  string, for example `wrong-deal`, `order`, `own-message`, `wrong-run`, `checksum`, `malformed`,
  `both-started`, `limit`, `retry-consent`, `protocol` (the run is over), `bad-commitment`,
  `bad-opening`, `bad-schema`, `too-long`, `bad-link`, `not-dealcleared`, `no-commitment`, `several`.

### Bytes and hashing

- `toHex(bytes)`, `fromHex(hex)`: lowercase hexadecimal.
- `toBase64Url(bytes)`, `fromBase64Url(text)`: unpadded base64url; non-canonical input is refused.
- `sha256(bytes)`: `Promise<Uint8Array>`, via Web Crypto.
- `lengthPrefixed(fields)`: concatenates `LP(x)` for each string or byte array (4-byte big-endian
  length, then the bytes).

### Entries

- `normaliseDealRef(input)`: `{ok: true, value}` (trimmed, upper-case) or `{ok: false, error}`.
- `normaliseDomain(input)`: `{ok: true, value, unicode, dropped, international}` or
  `{ok: false, error}`. `value` is the ASCII form that is compared; `unicode` is for display;
  `dropped` is the path or query that was ignored; `international` is true for any `xn--` label.
- `punycodeDecodeLabel(label)`: RFC 3492 decoding of one label without `xn--`, or `null`.
- `displayDomain(d)`: `"bücher.example (xn--bcher-kva.example)"`, or just the ASCII form.
- `domainSecret(domain)`: `"domain:" + domain`.
- `describeSecret(canonical)`: human-readable form of a canonical secret.
- `parseSchema(objectOrJson)`: validated, frozen schema, or throws `MatchError('bad-schema')`.
- `schemaFingerprint(schema)`: `Promise<string>`, 16 hex characters both sides compare.
- `normaliseFields(schema, values)`: `Promise<{ok: true, value, readback, fingerprint} | {ok: false, error}>`.
- `comparedSecretBytes(dealRef, canonical)`: the exact bytes given to Secure Comparator.

### Deal references

- `REF_WORDS`: the 256 built-in words a reference is made from (one random byte picks one word).
- `generateDealRef(rand?)`: a new reference from three random words and two random digits, e.g.
  `"MAPLE-RIVER-COBALT-42"`, from `crypto.getRandomValues`. `rand(n)` may be passed in tests.
- `displayDealRef(ref)`: the lower-case form shown to people, e.g. `"maple-river-cobalt-42"`.

### Sealed fingerprints

- `createCommitment(dealRef, canonical)`: `Promise<{dealRef, canonicalSecret, nonceHex, commitment, line}>`.
  `line` is what is posted: `DEALCLEARED-COMMIT-V1|<deal>|<64 hex>`.
- `computeCommitment(dealRef, canonical, nonce)`: the hash itself.
- `formatCommitment(dealRef, hex)`, `parseCommitment(text)`.
- `formatOpening(commitment)`, `parseOpening(text)`: the private opening text.
- `verifyOpening(line, openingText)`: `Promise<{valid, reason, dealRef?, secret?}>`.

### Blocks

- `encodeMessage({dealRef, runId, step, payload})`: `Promise<string>`, one block.
- `decodeMessage(text)`: `Promise<{dealRef, runId, step, payload}>`; whitespace is ignored; any
  other text in front of the block is refused (`MatchError` code `extra-text`), and text after it as
  `malformed`; throws `MatchError`
  for anything malformed, damaged or wrongly sized. A decoded block re-encodes to exactly one text.
- `extractBlock(text)`: the friendly reading for text from a person or an agent: finds the one
  block (ignoring whitespace, anything in front such as a chat app's name and time, and anything
  after a complete block such as a signature, a mail footer or a quoted reply; lines quoted with `>`
  are not read unless nothing else holds a block) and returns it alone. Throws `not-dealcleared` when there is none and `several` when there are more. Its
  result still goes through `decodeMessage`, and `Session` keeps only the canonical form, so it
  cannot change the check code.
- `CHECK_CODE_HEX`: `20`, the hex characters (80 bits) shown in a check code.

### Chat messages

- `formatChatMessage({block, commitmentLine?, listFingerprint?})`: the text a person sends for one
  step: one plain sentence, then (steps 1 and 2) the sender's sealed fingerprint, then the block.
- `parseChatMessage(text)`: `Promise<{step, dealRef, runId, block, commitment, listFingerprint}>`.
  Finds the block anywhere in the pasted text, the same way as `extractBlock` (whitespace, a
  chat-app name in front and a signature or quoted reply after it are ignored), requires
  a fingerprint for the same deal on steps 1 and 2, and throws `MatchError` in plain words otherwise.

### Share links and incoming text

- `messageToFragment(text)`: the part of a share link after `#m=` for one chat message. The message
  packed as bytes (format, step and flags, run id, reference, the step's payload, and on steps 1 and
  2 the sealed fingerprint), as unpadded base64url. It never holds an entry. The longest is about
  620 characters; an invite with a generated reference is 318.
- `messageFromFragment(fragment)`: `Promise<string>`, the message text again (without its sentence
  for people). Strict: the size cap, canonical base64url, the exact length the flags imply, nothing
  left over; anything else throws `MatchError('bad-link')`. The text still has to pass
  `parseChatMessage`, so a link can do nothing a paste cannot.
- `parseIncoming(input)`: the one function the page uses to read anything pasted, dropped, opened,
  scanned or linked. Refuses non-strings and anything over `INCOMING_MAX_CHARS`; reads a share link
  if the text holds one (and no block); otherwise behaves as `parseChatMessage`.

### Run limit

- `new RunLedger(storage?)`: `storage` is any `localStorage`-like object (`getItem`, `setItem`,
  `removeItem`); default `globalThis.localStorage`; `null` means none. Methods: `available`,
  `runs(deal)`, `status(deal)`, `assertAllowed(deal, {retryAgreed})`, `begin(deal, {retryAgreed, now})`.
  Only deal references, counts and times are stored.

### Session

`new Session({role, dealRef, canonicalSecret, createComparator})`, where `role` is `'initiator'` or
`'responder'` and `createComparator` returns a fresh Themis `SecureComparator`.

| Member | Meaning |
|---|---|
| `start()` | Initiator only: `Promise<string>`, block 1. |
| `check(text)` | Fully validates an incoming block against this run without touching the comparator. |
| `receive(text, {beforeReveal})` | `Promise<{outgoing, result}>`: the reply block (or `null`) and, at the end, `'same'` or `'different'`. The optional `beforeReveal` is awaited once, at `COUNT_STEP[role]`, after Secure Comparator accepted the block and before anything depending on the result is released; if it throws, the run fails closed. |
| `checkCode()` | `Promise<string|null>`: `"XXXX-XXXX-XXXX-XXXX-XXXX"` (80 bits) once done: the first 20 hex characters of `SHA-256(LP("dealcleared-match-check-code-v2") ‖ LP(block 1) ‖ … ‖ LP(block 4))`, each block in its canonical encoding. |
| `role`, `dealRef`, `runId`, `state`, `expectStep`, `result`, `transcript` | Read-only state. `state` is `new`, `waiting`, `done` or `failed`. `transcript` holds the blocks in their canonical encoding (`receive` re-encodes what it decoded), never the text it was given. |
| `_destroy()` | Wipes the comparator. Called automatically when a run ends; call it to abandon a run. |

## `src/themis.js`

- `loadThemis(wasmBytes)`: `Promise<{version, wasmSha256, createComparator}>`. Refuses bytes whose
  SHA-256 is not the pinned one. Never fetches anything.
- `THEMIS_VERSION`, `THEMIS_WASM_SHA256`.

## `src/qr.js`

- `encodeQr(text, {ecl})`: `{version, size, modules}`, a QR code (byte mode, level `L` or `M`,
  versions 1 to 40, best of eight masks). Written for this project; the tests decode it with an
  independent decoder. The page draws the share link of each message with it (versions 8 to 16).
- `qrPath(qr)`: `{viewBox, d}`, an SVG path of the code with a four-module quiet zone.

## `src/transport.js`

- The `Transport` interface: `id`, `label`, `send(block, info)`, `receive(info)`,
  `reportError(message, info)`, `close()`.
- `ManualTransport`: a copy-and-paste transport (the reference implementation; the page itself
  drives a `Session` directly, one chat message at a time).
- `assertTransport(t)`: throws `TypeError` unless `t` implements the interface.
- `runOverTransport(session, transport, {beforeFirstIncoming, countRun, onProgress})`: drives one
  run until it ends; returns `'same'` or `'different'`. `beforeFirstIncoming` runs when the first
  valid incoming block arrives (use it to check a limit); `countRun` runs at `COUNT_STEP` (use it to
  record the run). Rejected blocks are reported through
  `transport.reportError` and the run waits for another; comparator failures end the run.
