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
| 1.5 | A run was counted when the start button was pressed, so an unanswered start or a mistaken paste used up the deal. | Low | A run is counted only when the first *valid* block from the other side arrives. |
| 1.6 | Both sides pressing "I start" gave a confusing error. | Low | Detected and reported as a clash; no run is used. |
| 1.7 | The responder's retry-consent message disappeared. | Low | Kept visible. |
| 1.8 | Entries stayed in the page after sealing and after "Start over". | Low | Cleared. |
| 1.9 | Some tests could pass without checking anything, and the browser test reported success when it could not run. | Low | Replaced; the browser test fails when it cannot run. |
| 1.10 | README and SECURITY overstated some guarantees (network, fingerprints, browsers). | Low | Reworded. |

Items the first review left open as Low, closed in this release (1.1.0):

| # | Item | How it was closed |
|---|---|---|
| 1.11 | International domains: the warning showed only the converted form, so look-alike letters from another alphabet were invisible; punycode typed directly was not flagged. | The read-back and the MCP `prepare` reply show both forms, e.g. `bücher.example (xn--bcher-kva.example)`, for Unicode and `xn--` input alike. Every `xn--` label must decode (RFC 3492), decode to non-ASCII, and convert back to exactly the same ASCII form; otherwise it is refused. Tests: `normalise.test.js` (RFC 3492 vectors, NFD punycode refused, Cyrillic look-alike shown) and the browser test. |
| 1.12 | Browser support was described as "current Chrome, Edge, Firefox and Safari", but only Chromium was tested. | README "Browsers" now says exactly what is tested (Chromium, automatically, at phone and desktop sizes) and what is not (Firefox, Safari/WebKit, Edge, real devices). |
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

Pending: to be filled in with the findings of a fresh reviewer that did not build 1.1.0.
