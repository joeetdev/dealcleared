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

A fresh reviewer, which had not built any of 1.1.0, attacked the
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

## 5. Closing what was previously untested

After section 4, four things were still listed as untested. Each was then checked.

### 5.1 Firefox and WebKit

Firefox 155 and WebKit 26.6 were installed for the same Playwright version and the whole browser
test was run in all three engines. Every engine is now required by default.

- **WebKit:** passed first time.
- **Firefox:** six tests failed at first. All six came from the test harness, not the page.
  - In Firefox, typing into a window that is not in front goes to whatever element has focus there.
    Two automated "people" in two windows hit this; a person typing into the window in front of them
    does not. The harness now brings each party's window to the front and clicks or taps into a box
    before typing, as a person would.
  - The keyboard test now starts from the page heading, not from `blur()`.
- **Phones:** a seventh test was added: a full check on a phone with touch input (a Pixel 7 profile
  in Chromium, an iPhone 15 profile in WebKit, and a touch-enabled 390px window in Firefox, which
  has no mobile mode).

Result: 14 of 14 in each engine. The branded Chrome, Edge and Safari apps and physical devices use
these engines but were not driven directly.

### 5.2 The hosted copy (acceptance B2 and B3)

- **Not live:** `dealcleared.com` is delegated to Cloudflare but has no A, AAAA or CNAME record, so
  nothing is served yet and nothing can be checked.
- **Checker ready:** `scripts/check-hosted.js` (`npm run check:hosted`) checks a hosted copy. It
  fetches `/match` and requires the body's SHA-256 to equal `SHA256SUMS` and a strict
  Content-Security-Policy *header*. Its logic is tested against the real release file, a one-byte
  change, a missing or weak header, the wrong file and a 404.
- **Still open:** run the checker once the deployment is live.

### 5.3 A non-technical user (acceptance A7)

A separate agent that had not built the page played two non-technical users. It used only the text
on the page, in Chromium (1280px and 390px), Firefox and WebKit, with both themes.

- **What worked:** both reached the right result and matching check codes in every run.
- **What it found:** what happens when people make mistakes. Each finding below was fixed, and the
  browser test "guidance for common mistakes" (or the test named in the row) checks the fix.

| # | Finding | Severity | Fix |
|---|---|---|---|
| 5.3.1 | A link to a page on a shared site (a social network page, say) was accepted with only a general note, so every buyer on that site would match. | Blocker | The domain step tells people to enter the buyer's own website and never a page on a shared site. The ignored path is shown as a red warning naming the risk. The confirmation tick-box now reads "this is the buyer's own website (not a shared site …)". There is no built-in list of real platform domains, because the project rule forbids real company names in the product. If the owner approves one, each listed domain could get a specific warning. |
| 5.3.2 | If both people chose "The other side starts", both waited for ever. | Blocker | Step 1 says that exactly one of you picks "I start". The waiting text says what to do if nothing arrives. |
| 5.3.3 | During a check the page still showed "already checked once… one retry", a greyed retry tick-box and a greyed start button. | Major | While a check runs the page shows only the blocks and "Check in progress". |
| 5.3.4 | After "Different", nothing said how to retry. | Major | The result explains the retry. |
| 5.3.5 | A used-up deal was refused only at the comparison step. | Major | It is refused in step 1. The start and wait lines are removed when the limit is reached. Test: "a third run … is refused, already in step 1". |
| 5.3.6 | "Start over" mid-check had no confirmation, and the other side saw "Out of order". | Major | "Start over" mid-check asks "Stop this check?". The other side sees "This is the first block of a new check. If the other side pressed Start over…". |
| 5.3.7 | Reloading the page (common on phones) silently lost a check. | Major | The browser warns before leaving mid-check, and the page says to keep it open. |
| 5.3.8 | "Out of order: expected step 4, but this is step 2" was jargon. | Major | It now reads "This is an older block that you have already used. Paste the newest block…: it says step 4 of 4." Test: `protocol.test.js`. |
| 5.3.9 | Different deal references were named, with no fix offered. | Major | The page says how to agree one. |
| 5.3.10 | A block or fingerprint copied with a chat-app prefix ("Alex: …") was refused. | Major | Text before the block or fingerprint is ignored. Several blocks pasted at once are refused. Test: `protocol.test.js`. (Changed in 1.3.0, finding 7.1: the page and the MCP server still ignore such text, but they strip it before the core, and the core itself now refuses it.) |
| 5.3.11 | The check-code step was vague ("read", "relayed"). | Major | It now reads: "If both codes and both results match, the result is genuine. If not, … treat the check as failed." |
| 5.3.12 | Fingerprint errors used "DEAL-001" and "64 characters", even for an empty box. | Minor | An empty box gets its own message. The other messages no longer cite an example reference. |
| 5.3.13 | The placeholder "DEAL-001" looked pre-filled. | Minor | Placeholders now describe what to type. |
| 5.3.14 | "I have saved my opening" could be ticked without downloading anything, and "opening" was jargon. | Minor | The file is now called the "proof file (opening)" and is marked private. Its tick-box works only after the download. The record is described as safe to share. |
| 5.3.15 | New blocks and the result could appear off-screen. | Minor | Both are scrolled into view. |
| 5.3.16 | "Only the starter has to tick the retry box." | Not reproduced | The other side's page refuses a second run without its own tick (checked). The agent likely used a fresh browser profile; the run limit is per browser by design. |
| 5.3.17 | The status line and some labels were jargon. **The international-domain note told people to "confirm the xn-- form with the other side", which would reveal the domain.** | Minor (the last part: Major) | Plain status line and labels. The note now says to check the address yourself and not to post it in the chat. The test checks that the old sentence is gone. |
| 5.3.18 | Tick-boxes were small tap targets on phones. | Minor | They are now 22px. |

A real user test with people is still worth doing before launch. This walkthrough stands in for one
but does not replace it.

### 5.4 Outside this repository

These were not done here, and why:

- **The public `dealcleared.com/mcp` and the site (acceptance C3–C5 and D):** they are not in this
  repository.
- **Publishing `dealcleared-match-mcp` to npm:** this needs the owner's npm account, and it is an
  outward action for the owner to take.

## 6. The one-message flow, sharing and receiving (1.2.0)

Version 1.2.0 changed how a person uses the page, not the comparison. This section records what
changed, what was found while building it, and what has **not** been independently reviewed.

**Status: built and tested by its builder. No independent review or red team has looked at 1.2.0
yet.** Sections 1 to 5 describe earlier versions. The acceptance criteria in `docs/ACCEPTANCE.md`
are to be judged against this version by a session that did not build it.

### 6.1 What changed

- Two buttons, "Start a check" and "I've received a check". The deal reference is generated
  (three random words and two digits) and never typed.
- One message per step, carrying the block and, on steps 1 and 2, the sender's sealed fingerprint.
  The page reads the step from whatever comes in.
- Six ways to send (copy, share sheet, email, link, QR code, file) and four to receive (paste,
  file, link, QR code by camera or from a photo).
- A second third-party code file, jsQR 1.4.0, vendored and hash-pinned, to read QR codes.
- The result large, with its check code; everything technical under Details.
- The neutral theme's colours: ink, paper, signal lime and deep teal, nothing pastel.

### 6.2 What this changes in the threat model

| Change | Effect | Where it is stated or tested |
|---|---|---|
| The page makes the reference, so anyone can open a new check. | The per-reference run limit no longer bounds how many guesses a determined party can ask you to take part in. Each still needs you live, and each arrives as a new invite that says it is a new check. | README "What it cannot prevent"; SECURITY, not protected 1. |
| Fingerprints travel inside messages 1 and 2. | They are exchanged before either side can learn the result (the responder learns it from message 3). A message 1 or 2 without a fingerprint for the same reference is refused. | `flow.test.js`. |
| The proof file is no longer forced on the person. | Someone who does not press "Download my proof file" cannot prove their entry later. | README; SECURITY, not protected 2. |
| Share links. | The message is in the fragment, which is not sent to a server; the page removes it from the address bar and the history entry first, and makes no request. | SECURITY 6; browser test "share link"; `flow.test.js`. |
| Input now arrives from files, links, pictures and a camera. | One entry point, size caps, strict link decoding, the same strict parser, text never written as markup. | SECURITY 8; `flow.test.js` "anything brought in is treated as hostile"; browser test "hostile input is only ever text". |
| The camera. | Video only, on demand, read on the device, nothing kept, released when done. | SECURITY 9; browser test "QR code by camera". |
| More third-party code (jsQR, about 250 KB of JavaScript). | Pinned by hash, checked to contain no network API, `eval` or access to the page; the policy would block a connection anyway. It does parse hostile pictures, and has not been fuzzed by us. | `build.test.js`, `no-network.test.js`; listed below as not reviewed. |

### 6.3 Found and fixed while building

| # | Finding | Severity | Fix | Test |
|---|---|---|---|---|
| 6.3.1 | Pressing Enter in the buyer box moved to the read-back, and the same key press then pressed "Yes, that is right": the entry was confirmed without being seen. (Present before 1.2.0 too; the keyboard was never tested through a whole check.) | Medium | The key press is consumed. | Browser test: a whole check by keyboard alone. |
| 6.3.2 | A file dropped on the page outside the box made the browser open the file in place of the page, losing the check. | Medium | Drops anywhere on the page are handled by the page. | Browser tests "file" and "QR code" (dropped on the body). |
| 6.3.3 | A notice ("Step 2 of 4 received.") was drawn over the QR code, so the code could not be read while it showed. | Low | Opening the QR code hides the notice, and notices move to the top of the screen while a QR code is open. | Browser test "QR code", phone size. |
| 6.3.4 | A QR code that could not be read from a picture at one size could be read at another (about 1 in 12 screenshots at 4 pixels per module). | Low | A picture is read at up to five sizes; the camera alternates between two. | Browser tests "QR code" and "offline". |
| 6.3.5 | The first link format (the message text, base64url) gave QR codes of version 21. | Low | Links pack the message as bytes: versions 8 to 16. | `flow.test.js`. |
| 6.3.6 | A message of an earlier run of the same check was refused with wording about "blocks" and "runs". | Low | "That message is from an earlier try of this check." | Browser test "wrong messages are refused in plain words". |
| 6.3.7 | The README published SHA-256 values of an older build, so the test that requires them failed. | Low | The README was rewritten for this version and carries the current values. | `build.test.js`. |
| 6.3.8 | Two assertions in the old browser test could not fail (a `.catch` that swallowed a whole check, and a pattern that matches anything). | Low | Replaced by the new tests. | The browser test's exact count per engine. |
| 6.3.9 | "Copied" was unreadable while the pointer rested on the button: the hover rule was the more specific one, so the green text sat on the accent colour (3.74:1 on the second theme's yellow). Found by the first WebKit run. | Low | The pressed state keeps its own colours under the pointer. | Browser test "the colours measured in the page", which now measures with the pointer on the button and after transitions have ended; `theme.test.js`. |
| 6.3.10 | In WebKit's Linux build a camera attached to the view the moment it opened sometimes never showed a picture (more often than not with the test camera), so no code could ever be read. | Low | The page waited for the view to start playing before it began reading, and in that case the wait never ended. It no longer waits, and a camera view with no picture after 1.5 seconds is attached again, which starts it (8 of 8 with the test camera, 4 of them by attaching again). | Browser test "QR code by camera" in WebKit (frames must arrive). |

### 6.4 Not tested, not reviewed

- **The camera on a physical device.** Reading a code from camera frames is tested with Chromium's
  test camera only; Firefox's and WebKit's test cameras cannot show a code (section 6.5).
- **Physical phones**, the branded browser apps, and real share sheets and mail apps.
- **A non-technical user** has not walked through this version (section 5.3 was the old flow).
- **jsQR against hostile pictures.** It is pinned and cannot reach the network or the page's data,
  but its parsing of crafted images has not been fuzzed here.
- **The local MCP server against the page.** The MCP tools still take the fingerprint and the block
  as separate text; the page now sends and expects them in one message. Each side's text contains
  what the other needs, but a check between the page and the MCP server is not tested.
  (Closed in 1.3.0: section 7, finding 7.4.)
- **The hosted copy** (section 5.2) is still to be checked once it serves this version.

### 6.5 Firefox and WebKit for this version (10 December 2026)

Firefox 155 and WebKit 26.6 were installed and the browser test was run in all three engines for
the first time on this version: 30 of 30 in each, 90 in all. The first run failed 6 tests in Firefox
and 7 in WebKit. Two causes were in the page (6.3.9 and 6.3.10). The rest were in the test, and each
engine now has a branch that says in the test's name what it exercises:

- **Firefox, a paste made by a script.** Firefox gives a paste event built by a script an empty
  clipboard, so four tests waited for a paste that never arrived. In Firefox the test now copies the
  text with the keyboard in a scratch window and presses Control+V in the page: a real paste.
- **Firefox, the active window.** Its headless build activates a window only when it is opened or
  clicked. Until then Enter on a button and Tab do nothing there, and after the last control Tab
  does not come round to the top. The keyboard test clicks once on an empty corner when it switches
  windows, and uses Shift+Tab where Tab stops.
- **WebKit, pictures of the page.** The test tool adds a `<style>` element before it takes a
  picture, and the page's policy refuses it. The test now requires exactly that refusal (one console
  line and one `style-src-elem` violation per picture, nothing else) and reports how many there were.
- **WebKit, the camera.** The test expected a sentence the page does not say. Without permission the
  page says "The camera was not allowed. Allow it, or use "QR code from a photo" instead."; the test
  checks that, then allows the camera and checks that it opens, shows frames and closes.
- **WebKit, offline.** The tool's offline switch fails every read of a Blob or File in WebKit, even
  one made in the page's memory. The test proves that first, then carries each QR code as its
  decoded link. A picture is read back offline in Chromium and Firefox, and online in WebKit.

Not exercised: a code read from camera frames outside Chromium; a picture read back offline in
WebKit; the clipboard read back after Copy outside Chromium; Safari itself (WebKit here is the
Linux build), and any physical device.

## 7. Red team of 1.2.0, and the fix round (1.3.0)

An independent red team, which built none of it, attacked 1.2.0 against `docs/ACCEPTANCE.md` as a
hostile counterparty, a hostile relay and a curious third party. Its findings, verified here before
they were fixed:

| # | Finding | Severity | Fix | Test |
|---|---|---|---|---|
| 7.1 | **A relay running two sessions could forge matching check codes** on the transport and MCP paths (acceptance B5). `Session.receive` put the text it was given (only whitespace removed) into the transcript the check code is hashed over, and `decodeMessage` ignored any text before `DEALCLEARED\|`. The code was 48 bits. A relay could put text of its choosing in front of each block it passed on and vary it until both sides' codes agreed: a birthday search of about 2^24 hashes per side, reported by the red team as 32 seconds on one core. The page was not exposed (it passes only the parsed block), but `runOverTransport` passed the received text and the MCP server passed the assistant's `block` argument unchanged. | High | Fixed in the core, for every caller: `Session.receive` stores `encodeMessage(decodeMessage(text))`, the one canonical form of the block, so text around a block can never reach the check code; `decodeMessage` now refuses any text but whitespace in front of a block (`extra-text`). The friendly reading of chat prefixes and whole page messages moved in front of the core (`parseChatMessage` on the page, the new `extractBlock` in the MCP server). The check code is now 80 bits (20 hex characters in five groups, label `dealcleared-match-check-code-v2`); `SECURITY.md` protection 5 gives the reasoning. | `protocol.test.js`: "the check code is computed over canonical blocks only", "a two-session relay that adds text of its choosing … still shows mismatched codes", "transport path: junk in front is refused by the core"; `mcp.test.js`: "text in front of a block cannot change the code, and a two-session relay is exposed" (four real server processes, the relay's two sessions both say Same, the codes differ). Removing the core fix and the MCP server's extraction fails these tests. |
| 7.2 | The README and SECURITY stated the relay guarantee without condition and did not give the size of the check code (acceptance E1). | Low | Both now give the size (80 bits) and the condition: the codes must be compared over a channel the relay does not control, because a relay that carries the codes can read each side the code it expects. | Wording; the size is checked by `protocol.test.js` (`CHECK_CODE_HEX` is 20, the code has five groups) and in every browser check. |
| 7.3 | On the hosted page, "Scan a QR code" could not work in Chrome and Edge: `dealcleared.com/match` is served with `Permissions-Policy: camera=()`, so the browser refuses the camera at once without asking, and the page then said "The camera was not allowed. Allow it, …", advice the person cannot follow. Firefox and this WebKit build do not apply that header. | Medium | The page asks the browser first whether the page may use the camera at all (`document.permissionsPolicy` or `featurePolicy`, where the browser has it) and, if not, says "This copy of the page cannot use the camera. Use "QR code from a photo" instead: a photo or screenshot of their code works." Every other refusal now names the photo route first, and no message tells the person to allow something they cannot. The header itself belongs to the site, not to this repository; the change asked for is `camera=(self)` on the `/match` response only. | Browser test "the hosted page and the camera", in every engine: the page served at `https://dealcleared.com/match` with each header. |
| 7.4 | A check between the page and the MCP server had never been run. Run now, it would not have worked properly: the page's message carries its sentence and fingerprint in front of the block, the MCP server handed all of it to the core, and the old core hashed that text into the code, so even an honest check gave different codes. | Medium | The MCP server reads whole page messages (recording the page's fingerprint, refusing a different list) and returns `send_this_message`, a whole message the page takes. `their_commitment` may be left out where the page's message carries it; a step that needs a fingerprint is refused without one. | `mcp.test.js`: "interoperates with the page", both ways round, Same and Different, matching codes; browser test "the page and the local MCP server complete a check together", in every engine, with the real page. |

Everything else in sections 3 and 6.4 still stands. Test counts after the fix round: `npm test` 118
of 118; the browser test 32 of 32 in each of Chromium, Firefox and WebKit, 96 in all.

## 8. Client simulation of 1.2.0, folded into the fix round (1.3.0)

An independent client simulation played two people through every build (the hosted page, both
downloaded files) in Chromium, Firefox and WebKit at 390px and 1280px, against release `0ea9d62`.
Each finding was checked again on this branch before it was fixed.

| # | Finding | Severity | Outcome | Test |
|---|---|---|---|---|
| F1 | **Both started, both switched: a dead end.** When both pressed Start, both were offered "Use their check instead". If both pressed it (the natural thing), neither was the starter any more, every later message was refused as "for another check", and nothing said what to do. | High | **Fixed.** Both pages settle it the same way from the two invites alone: the check whose run number is lower is kept. Only the page whose invite lost offers "Answer their check" (with the buyer already entered); the other says "Keep yours: they will answer your invite, so wait for their reply." and its button only clears the box. If a both-switched state still arises (one side on an older copy), the page says exactly that, and that both should press Cancel and let one person start. No run is used up. | Browser test "both started (client simulation F1)", every engine: both press the button each is offered, a stray reply to the dropped invite gets the both-switched sentence, the check finishes, and the dropped invite is never counted. `flow.test.js` checks the rule in the source. |
| F2 | **Text after a message was refused.** A signature, "Sent from my iPhone", a `--` block or a quoted reply below the message gave "Part of the message is missing or changed", every time: a dead end, and a wrong message. The page's own Email route invites signatures. | High | **Fixed** in the reading in front of the core, not in the core. `findBlock` (behind `parseChatMessage` and `extractBlock`) ends the block at its 8-character `chk`, so anything after a complete block is left out, as text before it already was; lines quoted with `>` are an older message and are not read unless nothing else holds a block. The core still refuses any extra text before or after a block and stores only the canonical block, so finding 7.1 stays closed. "Missing or changed" now appears only when the block itself is cut short or altered. | `flow.test.js` "text after a message …" (signature, `--` and Outlook footers, text glued to the end, a quoted reply below, a forwarded message, a cut-off and an altered block, and the core refusing trailing text); browser test "client simulation F2", every engine: a whole check with an iPhone signature, an Outlook footer, a quoted reply below and an Android footer. |
| F3 | The hosted page's camera message told Chrome and Edge users to allow a camera they could not (the site sent `camera=()`). | Medium | **Fixed** (finding 7.3 for the wording). The site now serves `/match` with `camera=(self)`, deployed with this release; README "Browsers" states both cases. | Browser test "the hosted page and the camera", every engine. |
| F4 | **Your own invite in another tab.** The starter opened their invite link in a second tab of the same browser; that tab played the other side, used up a try (1 of 2), and stopped; the real reply was then refused as "already used". | Medium | **Fixed.** While a check started in this browser is open, its run number is kept in `localStorage` (removed when the check ends, ignored after a day). Another tab that receives that invite, as a link or a paste, says "This is your own invite. Send it to the other person." and offers nothing to open. No try is used, and the real reply works. Recognising your own invite works only within one browser (SECURITY, limit 5). | Browser test "client simulation F4", every engine. |
| F5 | (a) The last message brought into a finished check said the check "is not open on this page". (b) After a refresh, the starter bringing the reply into "I've received a check" was told "This is not an invite". (c) `example.com/` (only a trailing slash) gave the shared-site warning. | Low | **Fixed.** (a) "This check is already finished. Its result is shown on this page." (b) "This is a reply, not an invite. If you started this check, the page that held it was closed or refreshed, so it cannot continue. Start a new check together." (c) The warning, and the MCP server's note, need something other than `/`, `?`, `#` to have been dropped. | Browser test "client simulation F5 and F9", every engine. |
| F6 | At 390px a notice ("Step 3 of 4 received.") covered the Copy link and QR buttons on the result screen; in WebKit one covered Try again. | Low | **Fixed.** A notice is placed where it covers no control (the bottom, else the top, else in the page above the current step), lets taps through, is hidden when the screen changes, and is moved or taken away if the page scrolls under it. | Every whole check in the browser test (all routes, both sizes, every engine) asserts after steps 3 and 4 and at the result that no notice covers a control. |
| F7 | Copy link and the QR code from the offline file make `https://dealcleared.com/match#m=…` links, which an offline person cannot open and which move an online person to the hosted copy. | Low | **Stated and recorded.** From the file, "Link copied" now says the link opens the online copy and that someone using their own downloaded file pastes the link or the message into it; the QR panel says the same. README "Sending and receiving" says so. The link format is unchanged: the page's own scanner and paste box read it in any copy. | Wording only. |
| F8 | WebKit, neutral theme, dark scheme: "Our codes match" measured 3.30:1 with the pointer on it. The background was part-way through its colour transition when the scheme changed. | Low | **Fixed** for the class: buttons no longer animate any colour (only the lift), so no colour is ever measured or seen part-way, under the pointer or between schemes. "Copied" already kept its colours under the pointer (6.3.9). | The browser contrast test now hovers the pressed "Our codes match", switches the colour scheme, and measures at once with no wait, both ways, in both themes. |
| F9 | Back mid-check left with no question in Chromium and WebKit before the reply was sent, and silently in WebKit afterwards, while SECURITY said "Leaving the page mid-check asks first." | Low | **Fixed and stated.** The page now asks from the moment a buyer is typed or chosen, not only once it is sealed. SECURITY protection 8 now says exactly when the page asks and that the browser decides whether to show it (only after a click or key press, and often not for Back), and what the page says afterwards. | Browser test "client simulation F5 and F9": nothing to lose on the first screen, a question once a buyer is typed, none once the result is shown. |
| F10a | "Our codes match" said "Good. The result is genuine." whatever channel the codes were compared over. | Low | **Fixed.** "Good. If you compared the codes by phone, or another way the person passing the messages cannot change, the result is genuine." | Browser test "the result is shown big …". |

F10b to F10d concern the site, not this repository.

Test counts after both rounds: `npm test` 119 of 119; the browser test 35 of 35 in each of Chromium,
Firefox and WebKit, 105 in all.
