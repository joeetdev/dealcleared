# Security

## Reporting a problem

Please report security issues privately, using GitHub's **"Report a vulnerability"** button on this
repository's **Security** tab. If that is not available, open an ordinary issue that says only that
you have a security report and would like a private way to send it. Do not put details in a public
issue.

Useful reports say which version or `index.html` SHA-256 you looked at, what you expected and what
happened, and how to reproduce it.

## What blindmatch is for

Two parties, A (who starts) and B, each hold a secret (an *entry*) for an agreed deal reference.
They want to learn whether their entries are equal, and nothing more, without a trusted third party
and without any server.

## Threat model

### Parties and positions

| Who | Trusted for | Not trusted for |
|---|---|---|
| The other party | Taking part in the run | Their entry being honest; finishing the run; keeping to the run limit |
| The chat (Slack etc.) | Connecting you to the right person | Confidentiality or integrity of the blocks |
| Whoever hosts the page | Nothing, if you check the SHA-256 and open it locally | Serving the published file, if you use a hosted copy unchecked |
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
5. **No false "Same" under tampering.** Someone who alters blocks in transit cannot make two
   different entries show as Same. The test suite flips one bit in each byte of every block (896
   cases, each with a valid check code) and checks that neither side ever reports Same. If Secure Comparator rejects a block, the run fails closed with no result.
6. **No network.** The page makes no network connections. The Content-Security-Policy
   (`default-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'`, with the one
   inline script and style allowed only by SHA-256 hash) means the browser blocks any attempt. The
   tests confirm this statically, against the policy, and by running the released script with all
   network functions trapped.
7. **Supply chain.** No third-party packages. The only third-party code is wasm-themis 0.15.0,
   vendored unchanged with pinned SHA-256s (`vendor/README.md`). The page checks the WebAssembly hash
   before running it. The release file is reproducible byte for byte, and its SHA-256 is published.

### What is not protected (by design or by nature)

1. **Dishonest input.** A party can enter a guess (for example, a buyer they suspect the other side
   has) instead of their real entry. No equality test can prevent this. Mitigations: each guess
   needs a live run with the other side; one run per deal plus one agreed retry; and sealed
   fingerprints posted before the run make the entry provable afterwards.
2. **Sealed fingerprints prove only what is opened.** A fingerprint is
   `SHA-256(LP("blindmatch-commit-v1") ‖ LP(deal) ‖ LP(entry) ‖ LP(32-byte random nonce))`. It is
   hiding (the nonce stops anyone guessing the entry from it) and binding (SHA-256). But:
   - a party can refuse to reveal their opening, and that refusal is itself the signal;
   - the published page compares the same entry it sealed, but someone running a *modified* page
     could seal one value and compare another. Fingerprints help in a dispute between people using
     the published page; they are not a cryptographic proof that the compared value equals the
     sealed one.
3. **Fairness.** B learns the result when processing block 3, before sending block 4, and could stop
   there so that A never sees the result. A then knows B stopped. Agree to share results.
4. **Result agreement under tampering.** Someone who alters blocks can make the two sides see
   different results (for example, one Same and one Different when the entries are equal), or make
   the run fail. They cannot produce Same for different entries. Users are told: if your results
   differ, treat the check as failed.
5. **The run limit is a policy aid.** It is stored in the browser's `localStorage`, per deal
   reference. A party can clear it or use another browser. It stops honest mistakes and makes a
   second run a deliberate act; the real limit is that every run needs the other side live.
6. **Low-entropy entries.** Choices from short lists have few possible values. Each run still tests
   only one guess, but a party who runs many deals with you could learn your choices over time.
7. **Who you are talking to.** blindmatch does not authenticate the other party. It relies on the
   chat to connect you to the right person.
8. **Your own device.** Malware, browser extensions with page access, or a compromised browser can
   read what you type. Browser extensions are outside the page's control.
9. **Hosted copies.** A hosted copy can be changed by whoever hosts it. Check the SHA-256 of a
   downloaded copy and open it locally for the strongest assurance.
10. **Side channels.** Themis runs as WebAssembly inside the browser. Timing behaviour of WebAssembly
    in browsers is outside our control.

## Implementation notes for reviewers

- Upstream `wasm-themis` downloads `libthemis.wasm` with `fetch` when initialised. blindmatch does not
  use that path. It calls the Emscripten factory directly with the `wasmBinary` option, after
  checking the bytes' SHA-256. The Emscripten loader still *contains* code for `fetch`,
  `XMLHttpRequest` and `WebSocket` (download fallback, lazy files and socket emulation). These paths
  are unreachable here and are blocked by the policy. Their exact counts are pinned in
  `test/no-network.test.js`.
- `Content-Security-Policy` needs `'wasm-unsafe-eval'` to compile WebAssembly. It does not allow
  JavaScript `eval`.
- The `chk` field in each block is a copy-paste checksum, not a MAC.
- Normalisation of international domain names uses the browser's standard URL parser (UTS #46) for
  the punycode conversion. Both sides should use a current browser. The read-back shows the
  converted form.
- Entries, nonces and openings exist only in page memory. Openings are only written to disk when the
  user clicks "Download my opening".
