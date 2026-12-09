# Security reviews

This file records the independent reviews of DealCleared Match (first released as "blindmatch"),
what each found, and how each finding was closed. The threat model is in
[`SECURITY.md`](../SECURITY.md). Severity: **High** (a security claim is false), **Medium** (a
claim is overstated or a user can be misled), **Low** (hardening, wording, test quality).

## 1. First review (blindmatch 1.0.0)

An independent reviewer that had not built the tool attacked it as a hostile counterparty, a hostile
relay and a curious third party. Fixed in commit `818e881`.

| # | Finding | Severity | How it was closed |
|---|---|---|---|
| 1.1 | Someone relaying messages could run two separate checks, one with each party, and neither party could tell. | Medium | Both sides now show a **check code**, a hash of the four blocks as each side sent and received them. A relay or any alteration gives different codes. Tested by a two-session relay test and by flipping one bit in every byte of every block. |
| 1.2 | Tampering could make the two sides see different results, with no way to tell why. | Medium | The check codes (1.1) expose it; users are told to treat any mismatch as a failed check. |
| 1.3 | An email address was accepted as a domain, and many people share an email domain. | Medium | Input containing `@` is refused. |
| 1.4 | Paths were silently dropped, so `example.com/shop-a` and `example.com/shop-b` looked like a precise check. | Medium | The read-back shows what was ignored, and README and SECURITY state that only the domain is compared. |
| 1.5 | A run was counted when the start button was pressed, so an unanswered start or a mistaken paste used up the deal. | Low | A run was then counted when the first *valid* block from the other side arrived. (Refined in 1.1.0, see 4.1.) |
| 1.6 | Both sides pressing "I start" gave a confusing error. | Low | Detected and reported as a clash; no run is used. |
| 1.7 | The responder's retry-consent message disappeared. | Low | Kept visible. |
| 1.8 | Entries stayed in the page after sealing and after "Start over". | Low | Cleared. |
| 1.9 | Some tests could pass without checking anything, and the browser test reported success when it could not run. | Low | Replaced; the browser test fails when it cannot run. |
| 1.10 | README and SECURITY overstated some guarantees (network, fingerprints, browsers). | Low | Reworded. |

Items the first review left open as Low, closed in this release (1.1.0):

| # | Item | How it was closed |
|---|---|---|
| 1.11 | International domains: the warning showed only the converted form, so look-alike letters from another alphabet were invisible; punycode typed directly was not flagged. | The read-back and the MCP `prepare` reply show both forms, e.g. `bücher.example (xn--bcher-kva.example)`, for Unicode and `xn--` input alike. Every `xn--` label must decode (RFC 3492), decode to non-ASCII, and convert back to exactly the same ASCII form; otherwise it is refused. Tests: `normalise.test.js` (RFC 3492 vectors, NFD punycode refused, Cyrillic look-alike shown) and the browser test. |
| 1.12 | Browser support was described as "current Chrome, Edge, Firefox and Safari", but only Chromium was tested. | README "Browsers" says exactly what is tested and what is not. Since section 5, that is all three engines (Chromium, Firefox, WebKit) at phone and desktop sizes plus a touch-driven phone run; the branded apps on physical devices are not. |
| 1.13 | Tests that could pass vacuously. | No `|| true` anywhere; every Node test file's test count is checked by the runner; the browser test exits non-zero when Playwright or a required browser is missing unless `DCM_E2E_SKIP=1` is set explicitly, and requires an exact count per engine. Negative controls prove the network traps and the "no Ellul" check fire. |

## 2. Changes in 1.1.0 that the re-review had to cover

- Renamed to DealCleared Match; protocol labels changed from `blindmatch-…`/`BLINDMATCH` to
  `dealcleared-match-…`/`DEALCLEARED` (a deliberate, incompatible change: old and new blocks cannot
  be mixed, and old blocks are refused with a clear message).
- Two release files from one page: `dealcleared-match.html` (neutral) and
  `dealcleared-match-ellul.html` (Ellul Solutions theme layer, with the Source Sans 3 font embedded
  under `font-src data:`).
- GitHub Pages hosting and `.nojekyll` removed. The hosted copy is at https://dealcleared.com/match.
- JSDoc types (`tsc --noEmit`) and ESLint as development-only tools with a lockfile.
- `packages/mcp-local`, a local MCP server reusing the core.

## 3. Limits that cannot be closed

These are inherent to a private equality test between two people, or outside the page's control.
They are stated in README and SECURITY and are not counted as open findings.

- **Dishonest input.** A party can enter a guess. Each guess costs a live run with the other party;
  runs are limited; sealed fingerprints make the entry provable afterwards if opened.
- **Fairness.** The responder learns the result one message before the initiator and can stop.
- **Denial.** Whoever controls the chat can make a run fail or show Different; check codes expose it
  only if compared over a channel that person does not control.
- **The run limit is a policy aid**, kept in the browser (or, for MCP, in a local file).
- **Domain granularity.** Buyers who share a domain cannot be told apart.
- **Old browsers' IDNA** may convert a few characters differently, giving an honest Different.
- **Low-entropy lists** can be learned over many deals.
- **Authentication** of the other party is left to the chat.
- **The user's own device**, extensions and the browser itself are trusted.
- **Hosted copies** are only as trustworthy as the host at the moment of each visit; check the
  SHA-256 and use a local copy for the strongest assurance.
- **WebAssembly timing** in browsers is outside our control.
- **The local MCP server**: the entry is visible to the user's own AI assistant, and the assistant
  decides what to send. The tools never return the opening and tell the assistant to send only
  fingerprints and blocks, but cannot force it.

## 4. Re-review of 1.1.0

A fresh reviewer (Claude Opus, `claude-opus-5-5`), which had not built any of 1.1.0, attacked the
final state (commit `cb291d6`) as a hostile counterparty, a hostile relay and a curious third party:
both release files, the build, the core protocol, the MCP package, and every claim in the docs
against the code. It reproduced all four findings below. Each fix has a test that fails if the fix
is removed (checked by reverting each fix and running its test).

| # | Finding | Severity | How it was closed | Test |
|---|---|---|---|---|
| 4.1 | **A stale but valid block 1 used up the responder's run.** The responder accepted any valid block 1 for the deal and counted the run at once; the real initiator then rejected the responder's replies, so no comparison happened, yet the run was spent. Done twice, a relay could lock a party out of a deal. The README's "a mistaken paste does not use up a check" was true only for the side that starts. | Medium | A run is now counted at `COUNT_STEP` for each side: the last block it receives before it can learn or reveal the result (block 2 for the initiator, block 3 for the responder), and only after Secure Comparator has accepted that block (`Session.receive(text, {beforeReveal})`, `runOverTransport` hook `countRun`). The early hook only *checks* the limit. The page and the MCP server both record runs only in `countRun`. README, SECURITY (limit 4), ARCHITECTURE, API and the MCP README now say exactly this, including the remaining, inherent case: someone who poses as the other party, or replays a whole earlier exchange up to block 3, does use up a run (Themis accepts many altered or replayed messages and simply yields Different), which is part of the documented "denial" limit. | `run-limit.test.js`: "a stale or replayed block cannot use up the responder's run" (fails if the run is recorded at the first block). |
| 4.2 | **One malformed MCP request crashed the server.** A `tools/call` whose `name` was an object with a non-callable `toString` threw while building the error text; the rejection was unhandled and Node exited, losing every deal and run in progress. | Medium | `name` must be a string (error `-32602` otherwise), non-object `params` and `arguments` are refused, and every request is handled inside a `try/catch` that answers `-32603` instead of exiting. | `mcp.test.js`: "initialize and tools/list…" sends four malformed requests and then checks that a deal prepared earlier is still there. |
| 4.3 | **`theme.id` was written unescaped into the stylesheet.** An id such as `x */ … /*` escaped the CSS comment and injected rules (the reviewer made a Different result display as "Same" through CSS alone). The build accepted it, so SECURITY's "Themes cannot change behaviour … the build refuses anything else" was false. Reachable only by whoever edits a theme file. | Medium | The build refuses a theme id that is not `[a-z0-9-]{1,32}` and an output name that is not `[a-z0-9-]+.html`. | `theme.test.js`: "the base stylesheet uses theme tokens only, and the theme layer is checked" (comment-escape id and `../` output name must throw). |
| 4.4 | **Placeholder text in the neutral dark scheme was 4.05:1**, below WCAG AA, and the contrast test did not check placeholders, so "every colour pair the page uses" was overstated. | Low | Placeholders use `--muted` at full opacity, and `muted` on `field-bg` is now one of the checked pairs (neutral dark: 8.0:1). | `theme.test.js`: the WCAG test includes the pair; the stylesheet test requires the `::placeholder` rule. |

Found while fixing these (not by the reviewer):

| # | Finding | Severity | How it was closed |
|---|---|---|---|
| 4.5 | If a test awaited a promise that never settles, Node's event loop emptied and `node test/run.js` **exited with code 0** after running only part of the suite, without printing a summary. | Low | The runner sets a failing exit code if the process exits before the suite has reported. `build.test.js` ("tests and scripts cannot pass vacuously") requires that guard. |
| 4.6 | The MCP test client waited forever when a server process had already died. | Low | Outstanding requests are answered with an error when the server exits, and `close()` returns at once for a dead process (and kills a hung one after 10 s). |

The reviewer also checked, and found no problem with: byte-identical rebuilds, `SHA256SUMS`, the
pinned Themis and font hashes, the MCP package's core copy; the CSP of both files (fetch, XHR,
WebSocket and beacon all blocked); the absence of "Ellul" from the neutral file; domain
normalisation (`@`, paths, ports, trailing dots, `www.`, IDN and punycode) agreeing between Node
and Chromium on 49 cases; the MCP server's line-size limit, batch refusal, no-network trap, safe
opening file names and the opening never reaching the assistant; layout at 390 and 1280 px with
maximum-length input; and "Start over" leaving no entry behind.
