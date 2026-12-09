# Acceptance criteria: DealCleared Match, end to end

Fixed on 9 December 2026, before any client test or red team ran. The tests are judged against this list
and nothing else. There is one fix round, then only the failed criteria are re-checked, and then the
release is complete. Anything found that is not on this list goes into `docs/BACKLOG.md` and does not
hold the release.

## How it is tested

- **Two simulated clients.** Two separate browser profiles (party A and party B) on two machines'
  worth of isolation, run in Chromium, Firefox and WebKit where available, at 390px and 1280px wide.
- **Builds tested:** the hosted page at https://dealcleared.com/match, and the downloaded
  `dealcleared-match.html` and `dealcleared-match-ellul.html` opened offline.
- **The red team** is a session that built none of it. It attacks the same targets as a hostile
  counterparty, a hostile relay (the person passing messages) and a curious third party.

## Severity and what it means

- **Critical or High:** must be fixed in the fix round.
- **Medium:** fixed, or stated plainly as a limit in README and SECURITY with its reason.
- **Low:** recorded in `docs/SECURITY-REVIEW.md`.

## A. The client journey (both parties, every build)

- A1. Same entry gives **Same** on both sides. Different entries give **Different** on both sides.
- A2. Format variants of one domain (scheme, `www.`, case, trailing slash or dot, spaces) give **Same**.
- A3. A real typo can be corrected with exactly one agreed retry. A third run is refused on both sides.
- A4. If both parties press "I start", the clash is reported clearly and no run is used up.
- A5. Both sides see the same check code on an untampered run.
- A6. It works fully offline (network disabled) from the downloaded file.
- A7. A non-technical user can finish a check from the on-page instructions alone, with no error
  message that is wrong or unclear.
- A8. It is usable and readable at 390px and 1280px, by keyboard, with screen-reader labels, and at
  WCAG AA contrast in both themes.

## B. Security (red team)

- B1. No offline guessing: from everything one party receives, it cannot test a guess without the other
  party taking part live.
- B2. No network: zero requests from the Match page, hosted or downloaded, and a CSP that blocks all
  connections, sent as a header on the hosted page.
- B3. The hosted `/match` is byte-identical to the repo's `dealcleared-match.html`, and its SHA-256
  matches `SHA256SUMS`.
- B4. Replayed, reordered, truncated, foreign-deal and foreign-run blocks are rejected.
- B5. A relay running two separate sessions (a man in the middle) is exposed by mismatched check codes.
- B6. Tampering with any block in transit is either rejected or shows mismatched check codes. It
  never shows Same on both sides for different entries.
- B7. The run limit holds as documented, and its limits (clearing storage, another browser) are stated.
- B8. After "Start over" or closing, no entry remains in the page, storage or downloads, except the
  opening file the user chooses to save.
- B9. Normalisation cannot make two different buyers Same: `@`, paths, ports and IDN forms are
  refused, warned or normalised as documented.
- B10. The release files' Themis and font hashes match the pinned values, and the build rebuilds
  byte-identical.
- B11. The neutral file contains no "Ellul" in any form.

## C. MCP

- C1. Two copies of the local MCP package complete a full match (Same and Different) between them.
- C2. The local MCP package makes no network call.
- C3. The public `dealcleared.com/mcp` never runs a match and refuses anything that looks like a buyer
  name or a match block.
- C4. `verify_release` answers correctly for the published hashes and refuses others.
- C5. An enquiry through `/mcp` is held until the enquirer confirms by email.

## D. The site

- D1. No page except `/privacy` and `/terms` names Ellul Solutions.
- D2. A test enquiry through `/contact` reaches the OS and is read back, marked as a test.
- D3. DMARC is `p=reject` and SPF is `-all` on dealcleared.com.
- D4. robots.txt and the zone let search engines and AI crawlers in.

## E. Honesty

- E1. Every claim in the README, SECURITY and the site is backed by a test or stated as a limit with
  its reason.
