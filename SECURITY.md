# Security

## Reporting a problem

Please report security issues privately, using GitHub's **"Report a vulnerability"** button on this
repository's **Security** tab. If that is not available, open an ordinary issue that says only that
you have a security report and would like a private way to send it. Do not put details in a public
issue.

Useful reports say which version or release-file SHA-256 you looked at, what you expected and what
happened, and how to reproduce it.

## What DealCleared Match is for

Two parties, A (who starts) and B, each hold a secret (an *entry*). A's page makes a random deal
reference (three words and two digits) that names the check and travels in the invite.
They want to learn whether their entries are equal, and nothing more, without a trusted third party
and without any server.

## Threat model

### Parties and positions

| Who | Trusted for | Not trusted for |
|---|---|---|
| The other party | Taking part in the run | Their entry being honest; finishing the run; keeping to the run limit |
| The chat app, mail app, share sheet or anything else that carries a message | Connecting you to the right person | Confidentiality or integrity of the messages |
| Anything pasted, dropped, opened, scanned or arriving in a link | Nothing | Being a message at all: it is treated as hostile input |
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
   as Same. Each side also shows a check code: the first 80 bits of a SHA-256 hash of the four
   blocks, each in its one canonical form (the core re-encodes every block it decodes, and refuses
   any text in front of a block). Any alteration, or a go-between running separate sessions with
   each side, makes the codes differ, provided the two people compare the codes over a channel the
   go-between does not control (limit 4).
   *Why 80 bits.* A go-between running two sessions controls its own messages in each, so it can
   try many versions of them, each costing it at least a SHA-256 hash (in practice a fresh Secure
   Comparator message, which costs elliptic-curve work), and look for a pair of sessions whose codes
   agree. If it could vary both codes freely, that search is a birthday search: about 2^(n/2) tries
   per side for an n-bit code. The old 48-bit code over the text as received allowed exactly that,
   by adding text in front of the blocks (2^24 hashes per side, reported by the red team as about 32
   seconds on one core; section 7 of `docs/SECURITY-REVIEW.md`). With canonical blocks, the honest side's last message fixes one
   code, so the go-between must hit an 80-bit target with the other: about 2^80 tries, and even a
   birthday search would need 2^40 Secure Comparator runs per side, all within the minutes a check
   is open. 20 hex characters in five groups is still short enough to read aloud. The test suite flips one bit in each byte of every block (896
   cases, each with a valid copy-paste checksum) and checks that neither side ever reports Same. It
   also checks that, with equal entries, every tampered run that finishes on both sides shows
   different check codes, and that a two-session relay is exposed. If Secure Comparator rejects a
   block, the run fails closed with no result.
6. **No network.** The page makes no network connections. The Content-Security-Policy
   (`default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`, with the one
   inline script and style allowed only by SHA-256 hash) means the browser blocks any attempt. Each
   theme also allows `font-src data:` for its embedded, hash-pinned font; nothing else may use a
   `data:` URL. The tests confirm this statically, against the policy of both release files, and by
   running each released script with all network functions trapped. The browser test requires zero
   requests on every sending and receiving route. The routes themselves are not connections made by
   the page: Copy uses the clipboard; Share and Email hand the text to the device's share sheet or
   mail app (a `mailto:` address; the page refuses to open any address that is not `mailto:` or a
   `blob:` file it has just made); a link is only ever put on the clipboard or drawn as a QR code;
   a file is a local download; the camera is a device, read on the device.
   **Share links.** A link is `https://dealcleared.com/match#m=…`. Browsers do not send the part
   after `#` to any server. The page reads it, then removes it from the address bar and from that
   history entry before doing anything else, and makes no request. A link holds what a message
   holds (a step of the comparison and, on steps 1 and 2, a sealed fingerprint), never an entry.
7. **Supply chain.** Nothing is installed or downloaded to make a release file. The third-party
   code is wasm-themis 0.15.0 (the comparison) and jsQR 1.4.0 (reads QR codes from pixels; it has no
   network code, which a test checks), each vendored unchanged with pinned SHA-256s
   (`vendor/README.md`). The other third-party files are the two embedded fonts, Geist and Source
   Sans 3, vendored unchanged and hash-pinned. The build refuses to run if any vendored file differs
   from its pin. The page checks the WebAssembly hash before running it. Both release files are
   reproducible byte for byte, and their SHA-256s are published. Development tools (TypeScript and
   ESLint) are pinned in `package-lock.json` and never enter a release file.
8. **Hostile input changes nothing.** Everything brought into the page (a paste, a dropped or
   opened file, a link, a QR code) goes through one function. Text over 8,192 characters, files
   over 16 KB, pictures over 30 MB and link fragments over 700 characters are refused unread. A link
   must be canonical base64url of exactly the bytes its flags imply. What is left is parsed by the
   same strict parser as a pasted message, and only a message of the step the check is waiting for,
   for this check and this run, moves anything on. The page writes untrusted text only as text
   (never as markup), so a message, file, picture or link cannot add anything to the page. A link or
   message that arrives while a check is in progress is either that check's next message, or is
   refused in one sentence, or waits for a press: it never replaces the check silently.
   **Leaving the page.** From the moment a buyer is typed or chosen until the result is shown, the
   page asks the browser to confirm before leaving (`beforeunload`). The browser decides whether it
   actually asks: current browsers show it only after the person has clicked or typed in the page,
   and may skip it for the Back button (Safari's engine in particular did in the client
   simulation). Closing, reloading or Back can therefore lose a check without a question; the
   page then says, when a later message is brought in, that the page holding the check was closed or
   refreshed and that a new check is needed. Nothing is used up by that. The tests paste, drop, open and link markup, oversized and broken
   input, and several hundred random links, and require the page to be unchanged afterwards.
9. **The camera.** "Scan a QR code" asks the browser for video only, never sound, and only when
   pressed. Frames are drawn to a canvas in memory, read by jsQR on the device, and cleared; nothing
   is recorded, stored or sent. The camera is released when a code is read, on Stop, when the
   receiving card closes, when the page is left, and after two minutes.
10. **Themes cannot change behaviour.** A theme may set only colour tokens, radius, shadow, font and
   the logo slot. The build refuses anything else in a theme, and a test checks that the two release
   files are identical apart from that layer (same markup, same script byte for byte).

### What is not protected (by design or by nature)

1. **Dishonest input.** A party can enter a guess (for example, a buyer they suspect the other side
   has) instead of their real entry. No equality test can prevent this. Mitigations: each guess
   needs a live run with the other side; one run per deal reference plus one agreed retry; and
   sealed fingerprints, exchanged inside messages 1 and 2 before either side can learn the result,
   make the entry provable afterwards. Because the page makes the reference, anyone can start a new
   check with a new reference: the page cannot limit how many checks someone starts with you. Each
   one arrives as a new invite that says it is a new check, and needs you to take part.
2. **Sealed fingerprints prove only what is opened.** A fingerprint is
   `SHA-256(LP("dealcleared-match-commit-v1") ‖ LP(deal) ‖ LP(entry) ‖ LP(32-byte random nonce))`. It is
   hiding (the nonce stops anyone guessing the entry from it) and binding (SHA-256). But:
   - a party can refuse to reveal their opening, and that refusal is itself the signal;
   - the opening (the page calls it the proof file) exists only in the page's memory. It is saved
     only if the person presses "Download my proof file" under Details before closing the page.
     Someone who did not save it cannot prove their entry later;
   - the published page compares the same entry it sealed, but someone running a *modified* page
     could seal one value and compare another. Fingerprints help in a dispute between people using
     the published page; they are not a cryptographic proof that the compared value equals the
     sealed one.
3. **Fairness.** B learns the result when processing block 3, before sending block 4, and could stop
   there so that A never sees the result. A then knows B stopped. Agree to share results.
4. **Denial and false "Different".** Someone who controls the chat can make a run fail, or make
   one or both sides see Different when the entries are equal. The check codes then differ, so this
   is detected only if the two sides compare codes over a channel that person does not control (a
   phone call is better than the same chat). The same holds for a go-between running two sessions:
   if it also carries the codes, it can read each side the code that side expects. Users are told to compare codes and to treat any
   mismatch as a failed check. Someone who controls the chat can also pose as the other party and
   test one guess per run; comparing check codes over an independent channel exposes that too.
   Doing so (or replaying a whole earlier exchange up to block 3) also **uses up a run** of the deal
   for the victim, so such a person can exhaust the run limit and lock a party out of a deal without
   learning anything. A stale or replayed block 1 alone does not count: a run is counted only when a
   side is about to learn or reveal the result (block 2 for the side that starts, block 3 for the
   other), after Secure Comparator has accepted it.
5. **The run limit is a policy aid.** It is stored in the browser's `localStorage`, per deal
   reference. A party can clear it or use another browser. It stops honest mistakes and makes a
   second run a deliberate act; the real limit is that every run needs the other side live. Besides
   the run counter, `localStorage` holds only the run numbers of checks started in this browser that
   are still open, so another tab can tell an invite is your own; each is removed when its check
   ends and ignored after a day. Recognising your own invite works only within one browser.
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
- The check code is computed in the core, inside `Session`, over the canonical encoding of each
  decoded block (`encodeMessage(decodeMessage(text))`), never over text a caller passes in, and
  `decodeMessage` refuses anything but whitespace before or after the block. Friendly reading of
  anything a chat or mail app puts before or after a message (a name, a signature, a footer, a
  quoted reply) happens before the core (`parseChatMessage`, `extractBlock`), and only the block
  itself, ending at its 8-character `chk`, goes on; so no caller (the page, a transport, the MCP
  server) can make the code depend on extra text.
- The trap-based no-network test runs each released script's core and Themis parts in a Node `vm`
  sandbox. The user interface is exercised by the browser test, which also checks for zero requests
  and zero policy violations on every route. For this version it was run in Chromium, Firefox and
  WebKit (see the README's Browsers section for what each engine's test build can and cannot show).
- Normalisation of international domain names uses the browser's standard URL parser (UTS #46) for
  the punycode conversion, and a small RFC 3492 decoder (`punycodeDecodeLabel` in `src/core.js`)
  only to show the Unicode form and to refuse invalid `xn--` labels. Both sides should use a current
  browser. The read-back shows both forms.
- Entries, nonces and openings exist only in page memory. Openings are only written to disk when the
  user clicks "Download my proof file (private)" under Details.
- A share link opened in a new tab cannot continue a check held in another tab, because a check lives
  only in its page's memory and the pages do not talk to each other. The new tab says so and offers
  the message to copy across.
- Camera access from a page opened from disk (`file://`) depends on the browser. Where it is refused
  the page says so, and reading a QR code from a photo needs no permission.
- `Content-Security-Policy` keeps `media-src 'none'` and `img-src 'none'`: the camera view is a live
  stream attached to an element the script creates, and a photo is decoded from the chosen file's
  bytes; neither loads a URL.
