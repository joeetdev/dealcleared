# Architecture

DealCleared Match answers one question for two parties: are our two entries equal? It reveals
nothing else. This document explains how the pieces fit. The threat model is in
[`SECURITY.md`](../SECURITY.md); the core API is in [`API.md`](API.md).

## The pieces

```
src/core.js         pure logic: normalising entries, fingerprints, block, message and link formats,
                    generated references, run limit, Session
src/themis.js       loads the vendored Themis WebAssembly from bytes (no fetch), checks its SHA-256
src/transport.js    the Transport interface, a manual transport, runOverTransport() (used by MCP)
src/qr.js           draws a QR code (our own encoder; no third-party code)
src/ui.js           the page: wires the DOM to the core (browser only)
src/main.js         entry point of the page bundle
src/page.html       page template with {{tokens}}
src/style.css       base layout; every colour, radius, shadow and font comes from the theme layer
src/themes/         the theme layer: neutral.js (default) and ellul.js, plus the token list
scripts/build.js    the reproducible build
vendor/             Themis (wasm-themis 0.15.0), the QR reader (jsQR 1.4.0), Geist and Source Sans 3,
                    all unchanged and hash-pinned
packages/mcp-local/ the local MCP server; core/ is a byte-identical copy made by the build
```

`core.js`, `themis.js`, `transport.js` and `qr.js` have no DOM and no network code. They run
unchanged in a browser and in Node 20 or later; the tests, the MCP server and the page all use the
same files.

## One check, end to end

1. **Normalise.** The entry becomes a *canonical secret*: `domain:<ASCII domain>` or
   `fields:<schema id>@<version>#<schema fingerprint>;<field>=<value>;…`. Domain normalisation
   strips the scheme, `www.`, the path and port, refuses `@`, converts international names to
   punycode with the platform's URL parser, and checks any `xn--` label with a small RFC 3492
   decoder (`punycodeDecodeLabel`) so the page can show both forms and refuse invalid punycode.
2. **Seal.** `createCommitment()` hashes the deal reference, the canonical secret and a fresh
   32-byte nonce. The *sealed fingerprint* is posted; the *opening* (secret and nonce) is kept.
3. **Compare.** Each side creates a `Session` with its role. The session hands
   `LP(label) ‖ LP(deal) ‖ LP(secret)` to Themis Secure Comparator, which runs the Socialist
   Millionaire Protocol in four messages. Each message is wrapped in a *block*:
   `DEALCLEARED|v1|<deal>|run=<id>|step=<n>/4|<payload>|chk=<8 hex>`.
   `Session.check()` rejects blocks that are damaged, for another deal or run, out of order or
   your own, *before* they reach the comparator, so a mistaken paste costs nothing.
4. **Count.** A run is recorded in the `RunLedger` (one run per deal reference, plus one agreed
   retry) at `COUNT_STEP` for each side, after Secure Comparator has accepted the block and before
   the side can learn or reveal the result: block 2 for the initiator (its reply, block 3, lets the
   responder learn the result), block 3 for the responder. The page does this through the
   `beforeReveal` option of `Session.receive`, and only *checks* the limit earlier (when the entry is
   confirmed, and when an invite arrives). The MCP server does the same through
   `runOverTransport()`'s `beforeFirstIncoming` and `countRun` hooks. A stale or replayed block 1
   therefore costs nothing; if recording fails, the run fails closed with no result.
5. **Result.** After the last message, the comparator says equal or not: **Same** or
   **Different**. Any error from the comparator fails the run closed, never Same. Both sides then
   show a *check code*, 80 bits of a hash of the four blocks in their canonical form. `Session`
   re-encodes every block it decodes and keeps only that, and `decodeMessage` refuses text in front
   of a block, so nothing a caller or a relay adds around a block reaches the code. Reading the codes
   to each other (over a channel the relay does not control) exposes tampering and two-session
   relays.

## The page: one message at a time

The page (`src/ui.js`) drives a `Session` directly. It opens on two buttons.

- **Start a check.** `generateDealRef()` makes the reference (three of 256 built-in words and two
  digits, from `crypto.getRandomValues`). The person types the entry and confirms the read-back. The
  page seals it, starts the session and shows message 1, the invite.
- **I've received a check.** The person brings in the invite; the reference comes from it. They type
  and confirm their entry, and the page shows message 2.

A *message* (`formatChatMessage`) is what a person sends for one step: a plain sentence, then on
steps 1 and 2 the sender's sealed fingerprint, then the block. So the fingerprints are exchanged
inside the check, before either side can learn the result, and nobody handles them by hand.

**Sending.** Each message has six routes, and all of them hand the same text to something the
person chooses: the clipboard, the system share sheet (`navigator.share`, offered only where it
exists), a `mailto:` address, a share link, a QR code of that link (`src/qr.js`, drawn as inline
SVG), and a text file (a `blob:` download). The page opens no address other than `mailto:` and its
own `blob:` files.

**A share link** is `https://dealcleared.com/match#m=` followed by `messageToFragment(message)`: the
message packed as bytes and base64url-encoded (318 characters for an invite, at most about 620), so
its QR code stays between versions 8 and 16.

**Receiving.** Every route ends in one function, `incoming(text)`:

```
paste (box, button, anywhere) ─┐
file opened or dropped ────────┤
link in the address bar ───────┼─► incoming(text) ─► core.parseIncoming ─► this check's next step?
QR code: camera frame ─────────┤        (size cap, strict link decoding, strict message parser)
QR code: photo or screenshot ──┘
```

`parseIncoming` caps the size, decodes a link if the text holds one (`messageFromFragment`, strict),
and hands the text to `parseChatMessage`. The page then compares the message with the check in hand:
its reference, run, sender and step. Only the step the check is waiting for goes to
`Session.receive`. Anything else gets one sentence and one button, and changes nothing. The step
shown ("Step n of 4") is therefore worked out from what came in, never chosen.

**A link in the address bar** is read at start-up and on `hashchange`, and removed with
`history.replaceState` before anything else. If a check is waiting for a message, the link is
treated exactly like a paste. If not, the page shows a card and waits for a press: an invite can be
opened; a later step belongs to a check in another tab, and can be copied across.

**Both started, and your own invite.** If an invite arrives while this page waits for the reply to
its own invite, both pages keep the check whose run number is lower, so only one side is offered
"Answer their check" and the other is told to keep its own. While a check started here is open, its
run number is kept in `localStorage` (and removed when the check ends), so another tab of the same
browser recognises the invite as its own and says so instead of answering it.

**Extra text around a message.** `parseChatMessage` (through the core's `findBlock`) leaves out
anything before the message and anything after a complete block (a signature, a footer, a quoted
reply), and passes only the block to `Session.receive`, whose core refuses any extra text.

**The camera and photos.** "Scan a QR code" calls `getUserMedia` (video only), attaches the stream
to a `<video>` element the script creates, and every quarter second draws a frame to an off-screen
canvas and gives the pixels to the vendored jsQR. A photo or dropped picture is decoded with
`createImageBitmap` from the file's bytes and read the same way at several sizes. No URL is loaded,
so `img-src 'none'` and `media-src 'none'` stay in the policy. Frames are cleared after reading.

## Transports

A transport only moves opaque blocks. The interface (`src/transport.js`) is `send`, `receive`,
`reportError` and `close`. There are two:

- `ManualTransport` in `src/transport.js`: shows a block to copy and waits for a paste. The page no
  longer uses it (it drives the `Session` itself, see above); it stays as the reference transport and
  is covered by the tests.
- `ToolTransport` in `packages/mcp-local/lib/match.js`: collects outgoing blocks for a tool reply and
  takes incoming blocks from the next tool call. The assistant carries them between the parties.

Neither can see an entry or change a result: every block is checked by the `Session` and by Themis,
whichever transport carried it.

## The build

`node scripts/build.js` produces two single-file pages and `SHA256SUMS`, and refreshes the MCP
package's copy of the core. In order:

1. Check every vendored file against its pinned SHA-256 (`vendor/*.sha256`). Refuse on any mismatch.
2. Bundle the modules (a tiny CommonJS loader, fixed order, no minifier) into one script. A module
   must be one of ours (`src/`) or a vendored file whose hash was just verified.
3. For each theme, build the *theme layer*: CSS custom properties from the theme's tokens (every
   token is required and must be `#rrggbb`), the radius, shadow and font stack (refused if they
   contain `;`, braces, `url(` and the like), and `@font-face` rules for vendored fonts embedded as
   `data:` URLs. The logo slot is checked to hold only inline SVG shapes and text.
4. Fill `src/page.html`: the Content-Security-Policy (script and style allowed only by SHA-256
   hash, `connect-src 'none'`, `img-src 'none'`, `media-src 'none'`, `font-src` is `'none'` or, for
   a theme with a vendored font, `data:`),
   the style (base plus theme layer), the logo slot, the script, and the WebAssembly as base64.
5. Write the pages and `SHA256SUMS`. No timestamps and no downloads, so the output is byte-identical
   on every machine. `--check` rebuilds in memory and compares.

The two release files are therefore identical apart from the theme layer, which a test checks by
replacing the layer with placeholders and comparing the rest byte for byte.

## The MCP server

`packages/mcp-local` is a stdio JSON-RPC server with no dependencies. `lib/server.js` implements the
MCP methods it needs (`initialize`, `ping`, `tools/list`, `tools/call`), handled one at a time.
`lib/match.js` keeps per-deal state in memory, runs `runOverTransport()` with a `ToolTransport`,
writes openings to `0600` files, and keeps the run counter in a JSON file via a
`localStorage`-compatible `FileStorage`. It never opens a network connection; a test runs two real
server processes against each other with every networking API trapped. It reads what the assistant
passes as the other side's block the way the page reads a paste: a bare block, a block with a chat
prefix (`extractBlock`), or a whole page message (`parseChatMessage`, whose fingerprint it records),
and passes only the block to the core. Each reply comes as `send_this_block` and as
`send_this_message`, a whole message the page can take, so the page and the server can check with
each other (tested in Node and in the browser test).

## Tests

`node test/run.js` runs every Node test file and checks the *count* of tests per file, so a test
that silently does not run fails the suite. `node test/browser/e2e.js` drives the real pages in
Chromium, Firefox and WebKit through Playwright (every engine listed is required; the default is
all three). It plays every sending and receiving route as a whole check at 1280px and at 390px with
touch, and requires an exact count of passing tests per engine. `npm run typecheck` and
`npm run lint` check the JSDoc types and the style; they are development-only.
