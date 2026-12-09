# Architecture

DealCleared Match answers one question for two parties: are our two entries equal? It reveals
nothing else. This document explains how the pieces fit. The threat model is in
[`SECURITY.md`](../SECURITY.md); the core API is in [`API.md`](API.md).

## The pieces

```
src/core.js         pure logic: normalising entries, fingerprints, block format, run limit, Session
src/themis.js       loads the vendored Themis WebAssembly from bytes (no fetch), checks its SHA-256
src/transport.js    the Transport interface, the copy-and-paste transport, runOverTransport()
src/ui.js           the page: wires the DOM to the core (browser only)
src/main.js         entry point of the page bundle
src/page.html       page template with {{tokens}}
src/style.css       base layout; every colour, radius, shadow and font comes from the theme layer
src/themes/         the theme layer: neutral.js (default) and ellul.js, plus the token list
scripts/build.js    the reproducible build
vendor/             Themis (wasm-themis 0.15.0) and Source Sans 3, unchanged and hash-pinned
packages/mcp-local/ the local MCP server; core/ is a byte-identical copy made by the build
```

`core.js`, `themis.js` and `transport.js` have no DOM and no network code. They run unchanged in a
browser and in Node 20 or later; the tests, the MCP server and the page all use the same files.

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
4. **Count.** `runOverTransport()` calls the `beforeFirstIncoming` hook when the first valid block
   from the other side arrives (the page and the MCP server only *check* the run limit there), and
   the `countRun` hook at `COUNT_STEP` for this side, after Secure Comparator has accepted the block
   and before the side can learn or reveal the result: block 2 for the initiator (its reply, block 3,
   lets the responder learn the result), block 3 for the responder. That is where the run is
   recorded in the `RunLedger` (one run per deal, plus one agreed retry). A stale or replayed block 1
   therefore costs nothing; if recording fails, the run fails closed with no result.
5. **Result.** After the last message, the comparator says equal or not: **Same** or
   **Different**. Any error from the comparator fails the run closed, never Same. Both sides then
   show a *check code*, a hash of the four blocks as each side sent and received them. Reading the
   codes to each other exposes tampering and two-session relays.

## Transports

A transport only moves opaque blocks. The interface (`src/transport.js`) is `send`, `receive`,
`reportError` and `close`. There are two:

- `ManualTransport` in the page: shows a block to copy and waits for a paste.
- `ToolTransport` in `packages/mcp-local/lib/match.js`: collects outgoing blocks for a tool reply and
  takes incoming blocks from the next tool call. The assistant carries them between the parties.

Neither can see an entry or change a result: every block is checked by the `Session` and by Themis,
whichever transport carried it.

## The build

`node scripts/build.js` produces two single-file pages and `SHA256SUMS`, and refreshes the MCP
package's copy of the core. In order:

1. Check every vendored file against its pinned SHA-256 (`vendor/*.sha256`). Refuse on any mismatch.
2. Bundle the modules (a tiny CommonJS loader, fixed order, no minifier) into one script.
3. For each theme, build the *theme layer*: CSS custom properties from the theme's tokens (every
   token is required and must be `#rrggbb`), the radius, shadow and font stack (refused if they
   contain `;`, braces, `url(` and the like), and `@font-face` rules for vendored fonts embedded as
   `data:` URLs. The logo slot is checked to hold only inline SVG shapes and text.
4. Fill `src/page.html`: the Content-Security-Policy (script and style allowed only by SHA-256
   hash, `connect-src 'none'`, `font-src` is `'none'` or, for a theme with a vendored font, `data:`),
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
server processes against each other with every networking API trapped.

## Tests

`node test/run.js` runs every Node test file and checks the *count* of tests per file, so a test
that silently does not run fails the suite. `node test/browser/e2e.js` drives the real pages in
Chromium, Firefox and WebKit through Playwright (every engine is required). `npm run typecheck` and
`npm run lint` check the JSDoc types and the style; they are development-only.
