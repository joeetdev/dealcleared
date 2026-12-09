# DealCleared Match

**Find out whether you and another party hold the same secret, without either of you revealing it.**

Two people each have a secret, for example the website of the buyer they are each talking to. They
want to know one thing only: *is it the same buyer?* DealCleared Match answers **Same** or **Different**,
and nothing else. There is no server and no third party. It is a single web page that runs on your
own computer, works offline, and you pass short blocks of text to each other over any chat app or
email.

Release file: `index.html`, SHA-256:

```
80925ee9444484904f66b22e597ca94d169e3139d4b525cdbd40c5b20150235b
```

(also in [`SHA256SUMS`](SHA256SUMS); see [Check you have the published version](#check-you-have-the-published-version)).

---

## What it does

1. You both agree a **deal reference** in the chat, for example `DEAL-001`.
2. You each type your secret into your own copy of the page. It never leaves your computer.
3. You each post a **sealed fingerprint** in the chat. It does not reveal your entry, but it lets you
   prove later what you entered.
4. The page gives you short blocks of text to copy into the chat, and you paste in the blocks the
   other side sends. There are four blocks in total, two each way.
5. Each page then shows **Same** or **Different**, and a short **check code**. You read your check
   codes to each other. If they match, nobody changed or redirected the blocks on the way.

The comparison is done by **Themis Secure Comparator**, an established, open-source cryptographic
tool from Cossack Labs (Apache-2.0). DealCleared Match does not invent any cryptography of its own. It
adds the page, the checks on what you type, the sealed fingerprints and the message labelling.

## What it reveals

- To you and the other side: **only whether your two entries are the same or different** for this
  deal. If they are different, you learn nothing else about the other entry: not its length, not its
  first letter, not how close it was.
- To anyone reading the chat: the blocks reveal nothing about either entry. (Assume they can see
  what you write in the chat yourselves, including any result you announce.)
- Nothing is sent anywhere by the page. It makes no network connections, and the page's security
  policy tells the browser to block any attempt (see
  [How to verify it yourself](#how-to-verify-it-yourself)). Your browser's own services (for example
  spell-check or autofill) are outside the page's control. The page turns them off for its entry
  boxes.

## What it cannot prevent

Please read this section. These limits apply to *any* yes/no check of this kind, not only to
DealCleared Match.

- **The other side could enter a guess instead of their real buyer.** For example, they could type
  a buyer they suspect you have, to test whether you do. DealCleared Match cannot know what someone
  *should* have typed. What it does:
  - **Every check needs you, live.** Nobody can test guesses on their own or offline. Each guess
    needs a full check with you taking part, and you can see each one happen.
  - **One check per deal**, plus at most one retry you both agree to (see below).
  - **Sealed fingerprints** let each side show later what it entered. Each side posts a fingerprint
    before the check. If there is a dispute, a side can reveal its *opening*, and anyone can confirm
    what that fingerprint was sealed over. Someone who entered a guess must either show it or
    refuse to open their fingerprint. (A fingerprint shows what was sealed. It cannot prove that a
    modified copy of the page compared the same thing, which is one more reason for both sides to
    use the published file.)
- **The run limit is a reminder, not a lock.** The page counts checks per deal reference in your own
  browser, warns before a second run, and refuses a third. But someone could use another browser or
  clear their data. The real protection is that every check needs the other side to take part
  live. If someone asks for repeated checks, you can simply say no.
- **The other side sees the result a moment before you do**, if they did not start the check. They
  could stop before sending the last block. Agree in the chat that you will both share what you see.
- **You need to know who you are talking to.** DealCleared Match trusts the chat to connect you to the
  right person.
- **Someone who can change messages in your chat** could spoil a check. They could make it fail,
  make one side see Different, or even make both of you see Different when your entries are the
  same. They cannot make two different entries show as Same unless they already know or correctly
  guess one of the entries. **Read your check codes to each other**: any change to the blocks, or a
  go-between running separate checks with each of you, gives different codes. If the codes or the
  results differ, treat the check as failed. Comparing codes on a phone call is stronger than in
  the same chat.
- **Only the domain is compared.** `example.com/shop-a` and `example.com/shop-b` both count as
  `example.com`. If buyers might share a website or platform domain (a marketplace, a social
  network, a webmail provider), a domain check cannot tell them apart. The page shows what it
  ignored. Email addresses are refused.
- **International domain names** (with accents or non-Latin letters) are converted to a standard
  form. A few rare characters (such as `ß` or the Greek final `ς`) have been converted differently by
  older browsers. If your domain has such characters, use current browsers on both sides, or agree
  to type the `xn--` form the page shows.
- **Simple entries are easier to guess.** A choice from a short list (see "fields" below) has fewer
  possibilities than a website address. The one-check limit matters more there.

## Before you start: agree these in the chat

- the **deal reference** (letters, digits, `-` and `_`, no spaces, for example `DEAL-001`);
- **who starts** (sends the first block);
- **what you are comparing**: a website domain, or choices from a list. If a list, check that you
  both see the same *list fingerprint* on the page.

## Step by step

1. **Open the page.** Either open the hosted copy, or (best) download `index.html`, check its SHA-256
   (below), and double-click it. It works with no internet connection.
2. **The deal.** Enter the deal reference, choose who starts, and choose what you are comparing.
3. **Your entry.**
   - *Website domain:* type it twice. The two must match. Capitals, `https://`, `www.`, and anything
     after the first `/` are ignored, so `https://www.Example.com/about` counts as `example.com`.
     Only the domain is compared, and the page tells you what it ignored. International names are
     converted to their standard form automatically.
   - *Choices from a list:* pick from each drop-down.
   - The page reads it back: "You are checking: example.com". Tick to confirm, then **Seal it**.
4. **Sealed fingerprints.**
   - Copy your fingerprint (it starts `BLINDMATCH-COMMIT-V1|`) and post it in the chat.
   - **Download your opening** and keep it somewhere private. Only share it if you later need to
     prove what you entered.
   - Paste the other side's fingerprint from the chat.
5. **Compare.** The person who starts clicks **Start the comparison**. Then, in turn:
   - copy the block the page shows you and send it in the chat;
   - paste the block the other side sends you and click **Use this block**.

   Each block is labelled with the deal reference and its step (1 to 4). The page rejects blocks
   that are damaged, out of order, for a different deal or run, or your own. If that happens, just
   paste the right block.
6. **Result.** Each page shows **Same** or **Different** and a check code such as `4F2A-91C0-7B3E`.
   If you did not start, send the last block so the other side sees the result too. Then read your
   check codes to each other. They must match, and so must your results. You can download a record
   of the check: it contains the deal, both fingerprints, the result and the check code, but not
   your entry.

**Retry.** If something went wrong (for example, a typo), you may run the deal **once more**, only if
you both agree. Each of you ticks "Both parties have agreed to a retry". A third run of the same
deal is refused.

**Verify a fingerprint.** At the bottom of the page, "Verify a sealed fingerprint" checks an
opening against a posted fingerprint.

## Check you have the published version

The release file is `index.html`. Its SHA-256 is published at the top of this page and in
`SHA256SUMS`. To check your copy:

- **Windows:** `certutil -hashfile index.html SHA256`
- **macOS:** `shasum -a 256 index.html`
- **Linux:** `sha256sum index.html`

The result must match exactly. Both parties should check. A hosted copy is only as trustworthy as
whoever hosts it, so for the strongest assurance download the file, check it, and open it from your
own disk.

## How to verify it yourself

You do not need to take our word for any of this.

1. **Read the code.** Everything that is ours is in `src/`, and it is short:
   - `src/core.js`: checking and normalising entries, sealed fingerprints, block format, run limit,
     and the comparison steps;
   - `src/themis.js`: loads Themis without any network access;
   - `src/transport.js`: how blocks get between you (copy and paste);
   - `src/ui.js`, `src/page.html`, `src/style.css`: the page;
   - `scripts/build.js`: puts it all into the single `index.html`.
2. **Check the cryptography library.** `vendor/wasm-themis-0.15.0/` holds wasm-themis **0.15.0**,
   copied unchanged from the official npm package. [`vendor/README.md`](vendor/README.md) gives the
   download address, the package checksum and the commands to compare every file yourself. The
   WebAssembly file's SHA-256 is
   `74b8879f39f07bf84924b5307adf40f054dcfa8ed0679ab37da038a3a00d1988`. The page checks this itself
   before running it, and says so at the top.
3. **Run it offline.** Disconnect from the internet and open the file. It works. The page also
   carries a strict Content-Security-Policy (`default-src 'none'; connect-src 'none'`), so the
   browser itself blocks any attempt by the page to connect anywhere. In your browser's developer
   tools, the Network tab shows only the page itself being opened.
4. **Run the tests.** You need [Node.js](https://nodejs.org) 20 or later and nothing else (there are
   no third-party packages):

   ```sh
   node test/run.js
   ```

   It should end with `ALL 80 TESTS PASSED`. The runner checks that each test file ran the expected
   number of tests, not just that nothing crashed. The tests cover:
   - same entries give Same, different give Different, across spelling variants;
   - different deal references never match;
   - sealed fingerprints verify, and altered openings fail;
   - damaged, altered, reordered, replayed or foreign blocks are rejected. Altering one bit in any
     byte of any block never makes different entries show as Same, and always changes the check
     codes when both sides finish;
   - a go-between running two separate checks is exposed by the check codes;
   - the run limit;
   - no network use: our code contains no network calls, the page's security policy blocks them,
     and the script from the released `index.html` is run (its core and Themis parts; the user
     interface needs a browser) with every network function replaced by a trap that records any
     call. There must be none.

   With [Playwright](https://playwright.dev) installed, `node test/browser/e2e.js` also plays a full
   check through the real page in Chromium, as two people. It confirms matching check codes, no
   network requests and no security-policy violations.
5. **Rebuild it.** `node scripts/build.js --check` rebuilds `index.html` from the sources and confirms
   it is byte-for-byte identical to the published file. `node scripts/build.js` writes it, plus
   `SHA256SUMS`. The build uses no timestamps and no downloads, so the same sources always give the
   same file.

## Hosting

`index.html` is self-contained. It works:

- **as a downloaded file**, opened straight from your disk (`file://`). It is written for current
  versions of Chrome, Edge, Firefox and Safari (16 or later). The automated browser test runs in
  Chromium. In a private window the page cannot remember earlier checks;
- **as a hosted page** at https://dealcleared.com/match, which serves the identical file. Check it
  the same way: download it and compare its SHA-256 with the one above.

## Technical summary (for reviewers)

- **Comparison:** Themis Secure Comparator (wasm-themis 0.15.0), a zero-knowledge protocol based on
  the Socialist Millionaire Protocol over Ed25519. Four messages: the side that starts sends steps
  1 and 3; the other side sends 2 and 4. Message sizes are fixed (192, 352, 256 and 96 bytes) and
  checked exactly.
- **Compared value:** `LP("blindmatch-secret-v1") ‖ LP(deal reference) ‖ LP(canonical entry)`, where
  `LP(x)` is a 4-byte big-endian length followed by the UTF-8 bytes of `x`. Binding the deal reference
  means the same entry under different deal references never compares as Same.
- **Canonical entry:** `domain:<normalised domain>`, or
  `fields:<schema id>@<version>#<schema fingerprint>;<field>=<value>;…` in schema order.
- **Sealed fingerprint:** `SHA-256(LP("blindmatch-commit-v1") ‖ LP(deal) ‖ LP(canonical entry) ‖ LP(nonce))`
  with a fresh 32-byte random nonce. Posted as `BLINDMATCH-COMMIT-V1|<deal>|<64 hex>`.
- **Blocks:** `BLINDMATCH|v1|<deal>|run=<16 hex>|step=<n>/4|<base64url>|chk=<8 hex>`. `chk` is a
  truncated SHA-256 that catches copy-paste damage. It is not a security feature: Secure Comparator
  protects the content. The run number is chosen by the side that starts and binds the four blocks
  together. Whitespace is ignored, so line-wrapping in chat is harmless.
- **Check code:** the first 12 hex characters of
  `SHA-256(LP("blindmatch-check-code-v1") ‖ LP(block 1) ‖ … ‖ LP(block 4))`, over the blocks as sent
  and received (whitespace removed).
- **Run counting:** a run counts when the first valid block arrives from the other side, so a
  mistaken paste or an unanswered start does not use up a check.
- **Storage:** only deal references and times of runs are kept, in the browser's `localStorage`.
  Entries, openings and nonces are never stored by the page.

See [`SECURITY.md`](SECURITY.md) for the threat model.

## Extension point

There is one deliberate extension point: the **transport** (`src/transport.js`), which moves blocks
between the two sides. The only transport here, and the default, is manual copy and paste. Any other
transport only ever carries the same opaque blocks, so it cannot see entries or change results.
Because this page's security policy forbids network connections, a networked transport would have
to be a separate build with its own policy, published and verified separately.

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Themis is © Cossack Labs Limited,
also Apache-2.0.
