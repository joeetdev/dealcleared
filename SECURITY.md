# Security

## Reporting a problem

Please report security issues privately, using GitHub's **"Report a vulnerability"** button on this
repository's **Security** tab. If that is not available, open an ordinary issue that says only that
you have a security report and would like a private way to send it. Do not put details in a public
issue.

Useful reports say which version or release-file SHA-256 you looked at, what you expected and what
happened, and how to reproduce it.

## What DealCleared Match is for

Two parties, A (who starts) and B, each hold a secret (an *entry*) for an agreed deal reference.
They want to learn whether their entries are equal, and nothing more, without a trusted third party
and without any server.

## Threat model

### Parties and positions

| Who | Trusted for | Not trusted for |
|---|---|---|
| The other party | Taking part in the run | Their entry being honest; finishing the run; keeping to the run limit |
| The chat app | Connecting you to the right person | Confidentiality or integrity of the blocks |
| Whoever hosts the page (including dealcleared.com/match) | Nothing, if you check the SHA-256 and open it locally | Serving the published file, if you use a hosted copy unchecked |
| Your own browser and computer | Running the page as written; keeping your entry private | |

### What is protected

1. **Only equality is revealed.** Themis Secure Comparator is a zero-knowledge protocol, based on
   the Socialist Millionaire Protocol over Ed25519. Each side learns only whether the two inputs are
   equal. Block sizes are fixed and do not depend on the entry.
2. **No offline guessing.** The blocks do not let anyone, including the other party or the chat
   provider, test guesses offline. Each guess needs a full live run with the other party.
3. **Binding to the deal.** The compared value includes the deal reference with unambiguous length
   prefixes and a domain-separation label. The same entry under two deal references never compares
   equal, and blocks name their deal reference and are rejected under another.
4. **Binding to the run.** All four blocks carry a random run number chosen by A. Blocks from another
   run, out of order, replayed or echoed back are rejected before they reach the comparator.
5. **No false "Same" under tampering, and tampering is visible.** Someone who alters blocks in
   transit, without knowing or correctly guessing an entry, cannot make two different entries show
   as Same. Each side also shows a check code (a hash of the four blocks as it sent and received
   them). Any alteration, or a go-between running separate sessions with each side, makes the
   codes differ. The test suite flips one bit in each byte of every block (896
   cases, each with a valid copy-paste checksum) and checks that neither side ever reports Same. It
   also checks that, with equal entries, every tampered run that finishes on both sides shows
   different check codes, and that a two-session relay is exposed. If Secure Comparator rejects a
   block, the run fails closed with no result.
6. **No network.** The page makes no network connections. The Content-Security-Policy
   (`default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`, with the one
   inline script and style allowed only by SHA-256 hash) means the browser blocks any attempt. The
   Ellul Solutions theme also allows `font-src data:` for its embedded font; nothing else may use a
   `data:` URL. The tests confirm this statically, against the policy of both release files, and by
   running each released script with all network functions trapped.
7. **Supply chain.** No third-party packages in any release file. The only third-party code is
   wasm-themis 0.15.0, vendored unchanged with pinned SHA-256s (`vendor/README.md`); the only other
   third-party file is the Source Sans 3 font in the Ellul Solutions theme, also vendored unchanged
   and hash-pinned. The page checks the WebAssembly hash before running it. Both release files are
   reproducible byte for byte, and their SHA-256s are published. Development tools (TypeScript and
   ESLint) are pinned in `package-lock.json` and never enter a release file.
8. **Themes cannot change behaviour.** A theme may set only colour tokens, radius, shadow, font and
   the logo slot. The build refuses anything else in a theme, and a test checks that the two release
   files are identical apart from that layer (same markup, same script byte for byte).

### What is not protected (by design or by nature)

1. **Dishonest input.** A party can enter a guess (for example, a buyer they suspect the other side
   has) instead of their real entry. No equality test can prevent this. Mitigations: each guess
   needs a live run with the other side; one run per deal plus one agreed retry; and sealed
   fingerprints posted before the run make the entry provable afterwards.
2. **Sealed fingerprints prove only what is opened.** A fingerprint is
   `SHA-256(LP("dealcleared-match-commit-v1") ‖ LP(deal) ‖ LP(entry) ‖ LP(32-byte random nonce))`. It is
   hiding (the nonce stops anyone guessing the entry from it) and binding (SHA-256). But:
   - a party can refuse to reveal their opening, and that refusal is itself the signal;
   - the published page compares the same entry it sealed, but someone running a *modified* page
     could seal one value and compare another. Fingerprints help in a dispute between people using
     the published page; they are not a cryptographic proof that the compared value equals the
     sealed one.
3. **Fairness.** B learns the result when processing block 3, before sending block 4, and could stop
   there so that A never sees the result. A then knows B stopped. Agree to share results.
4. **Denial and false "Different".** Someone who controls the chat can make a run fail, or make
   one or both sides see Different when the entries are equal. The check codes then differ, so this
   is detected only if the two sides compare codes over a channel that person does not control (a
   phone call is better than the same chat). Users are told to compare codes and to treat any
   mismatch as a failed check. Someone who controls the chat can also pose as the other party and
   test one guess per run; comparing check codes over an independent channel exposes that too.
   Doing so (or replaying a whole earlier exchange up to block 3) also **uses up a run** of the deal
   for the victim, so such a person can exhaust the run limit and lock a party out of a deal without
   learning anything. A stale or replayed block 1 alone does not count: a run is counted only when a
   side is about to learn or reveal the result (block 2 for the side that starts, block 3 for the
   other), after Secure Comparator has accepted it.
5. **The run limit is a policy aid.** It is stored in the browser's `localStorage`, per deal
   reference. A party can clear it or use another browser. It stops honest mistakes and makes a
   second run a deliberate act; the real limit is that every run needs the other side live.
6. **Domain granularity.** Only the domain is compared. Buyers who share a domain (a marketplace,
   a social network or webmail) are indistinguishable. The page shows the part it ignored and
   refuses input containing "@".
7. **International names.** Punycode conversion uses the browser's URL parser (UTS #46,
   non-transitional in current browsers). Older transitional implementations map a few characters
   (ß, ς, ZWJ/ZWNJ) differently, which can give an honest Different. The page flags international
   input, whether typed in Unicode or as `xn--`, and shows both forms, because look-alike letters
   from other alphabets (homographs) can make two different names look the same. `xn--` labels that
   are not valid punycode, decode to plain ASCII, or are not the standard form are refused.
8. **Low-entropy entries.** Choices from short lists have few possible values. Each run still tests
   only one guess, but a party who runs many deals with you could learn your choices over time.
9. **Who you are talking to.** DealCleared Match does not authenticate the other party. It relies on the
   chat to connect you to the right person.
10. **Your own device.** Malware, browser extensions with page access, or a compromised browser can
   read what you type. Browser extensions are outside the page's control.
11. **Hosted copies.** A hosted copy (such as https://dealcleared.com/match) can be changed by
   whoever hosts it, and could differ between visits. Check the SHA-256 of a downloaded copy against
   `SHA256SUMS` and open it locally for the strongest assurance.
12. **Side channels.** Themis runs as WebAssembly inside the browser. Timing behaviour of WebAssembly
    in browsers is outside our control.
13. **The local MCP server and AI assistants.** When a match is run through
    `packages/mcp-local`, the entry stays on the user's machine but is visible to the user's own AI
    assistant (and to whoever operates that assistant). The server makes no network connections, but
    the assistant itself usually does. Users who cannot accept that should use the page instead.

## Implementation notes for reviewers

- Upstream `wasm-themis` downloads `libthemis.wasm` with `fetch` when initialised. DealCleared Match does not
  use that path. It calls the Emscripten factory directly with the `wasmBinary` option, after
  checking the bytes' SHA-256. The Emscripten loader still *contains* code for `fetch`,
  `XMLHttpRequest` and `WebSocket` (download fallback, lazy files and socket emulation). These paths
  are unreachable here and are blocked by the policy. Their exact counts are pinned in
  `test/no-network.test.js`.
- `Content-Security-Policy` needs `'wasm-unsafe-eval'` to compile WebAssembly. It does not allow
  JavaScript `eval`.
- The `chk` field in each block is a copy-paste checksum, not a MAC. Integrity in transit comes
  from Secure Comparator's own proofs plus the check code compared by the two people.
- The trap-based no-network test runs each released script's core and Themis parts in a Node `vm`
  sandbox. The user interface is exercised in Chromium by the optional browser test, which also
  checks for zero requests and zero policy violations. Firefox and WebKit have not been tested (see
  the README's Browsers section).
- Normalisation of international domain names uses the browser's standard URL parser (UTS #46) for
  the punycode conversion, and a small RFC 3492 decoder (`punycodeDecodeLabel` in `src/core.js`)
  only to show the Unicode form and to refuse invalid `xn--` labels. Both sides should use a current
  browser. The read-back shows both forms.
- Entries, nonces and openings exist only in page memory. Openings are only written to disk when the
  user clicks "Download my opening".
