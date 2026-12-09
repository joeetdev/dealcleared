# DealCleared Match

**Find out whether you and another party hold the same secret, without either of you revealing it.**

Two people each have a secret, for example the website of the buyer they are each talking to. They
want to know one thing only: *is it the same buyer?* DealCleared Match answers **Same** or
**Different**, and nothing else. There is no server and no third party. It is a single web page that
runs on your own computer, works offline, and you pass short blocks of text to each other over any
chat app or email.

Website: <https://dealcleared.com>. Maintained by Ellul Solutions.

## Release files

There are two release files. They are the same page with the same code; only the look differs
(see [Themes](#themes)). Use either.

| File | Look | SHA-256 |
|---|---|---|
| `dealcleared-match.html` | DealCleared (neutral, the default) | `55cb5299ec150d35dc26e289b1c2cbf4cd8d1fc0b5fbf3adb1eee28d0ad2b62f` |
| `dealcleared-match-ellul.html` | Ellul Solutions | `c55c4c3223adbd2b621955fe2550a2a03bc28ecd62478fa5ba491c661aa5c483` |

Both hashes are also in [`SHA256SUMS`](SHA256SUMS).

## How to use it safely

1. **Download** the release file you want from this repository,
   <https://github.com/joeetdev/dealcleared>.
2. **Check its SHA-256** against `SHA256SUMS` (both parties should do this):
   - **Windows:** `certutil -hashfile dealcleared-match.html SHA256`
   - **macOS:** `shasum -a 256 dealcleared-match.html`
   - **Linux:** `sha256sum dealcleared-match.html` (or `sha256sum -c SHA256SUMS` with both files
     in the same folder)

   The result must match exactly.
3. **Open it offline.** Double-click the file. It opens from your own disk and works with no internet
   connection.

**Hosted copy.** <https://dealcleared.com/match> serves the identical `dealcleared-match.html`. You
can check it the same way: save it with `curl -o dealcleared-match.html https://dealcleared.com/match`
and compare its SHA-256 with `SHA256SUMS`. (A browser's "Save page as" may change the file, so use a
download tool.) A hosted copy is only as trustworthy as whoever hosts it, and it could be changed
between your check and your next visit. For the strongest assurance, use a checked file from your own
disk.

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
tool from Cossack Labs (Apache-2.0). DealCleared Match does not invent any cryptography of its own.
It adds the page, the checks on what you type, the sealed fingerprints and the message labelling.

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
  a buyer they suspect you have, to test whether you do. The page cannot know what someone
  *should* have typed. What it does:
  - **Every check needs you, live.** Nobody can test guesses on their own or offline. Each guess
    needs a full check with you taking part, and you can see each one happen.
  - **One check per deal**, plus at most one retry you both agree to (see below).
  - **Sealed fingerprints** let each side show later what it entered. Each side posts a fingerprint
    before the check. If there is a dispute, a side can reveal its *opening*, and anyone can confirm
    what that fingerprint was sealed over. Someone who entered a guess must either show it or
    refuse to open their fingerprint. (A fingerprint shows what was sealed. It cannot prove that a
    modified copy of the page compared the same thing, which is one more reason for both sides to
    use a checked release file.)
- **The run limit is a reminder, not a lock.** The page counts checks per deal reference in your own
  browser, warns before a second run, and refuses a third. But someone could use another browser or
  clear their data. The real protection is that every check needs the other side to take part
  live. If someone asks for repeated checks, you can simply say no.
- **The other side sees the result a moment before you do**, if they did not start the check. They
  could stop before sending the last block. Agree in the chat that you will both share what you see.
- **You need to know who you are talking to.** The page trusts the chat to connect you to the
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
  ignored. Anything containing `@` (an email address) is refused.
- **International domain names** (with accents or non-Latin letters) are compared in their standard
  `xn--` form. The page shows both forms, for example `bücher.example (xn--bcher-kva.example)`,
  because letters from different alphabets can look identical. Invalid `xn--` names are refused. A
  few rare characters (such as `ß` or the Greek final `ς`) have been converted differently by older
  browsers. If your domain has such characters, use current browsers on both sides, or agree to type
  the `xn--` form the page shows.
- **Simple entries are easier to guess.** A choice from a short list (see "fields" below) has fewer
  possibilities than a website address. The one-check limit matters more there.

## Before you start: agree these in the chat

- the **deal reference** (letters, digits, `-` and `_`, no spaces, for example `DEAL-001`);
- **who starts** (sends the first block). Exactly one of you picks "I start"; if you both wait,
  nothing happens;
- **what you are comparing**: a website domain, or choices from a list. If a list, check that you
  both see the same *list fingerprint* on the page.

## Step by step

1. **Open the page.** Download a release file, check its SHA-256 (see
   [How to use it safely](#how-to-use-it-safely)), and double-click it.
2. **The deal.** Enter the deal reference, choose who starts, and choose what you are comparing.
3. **Your entry.**
   - *Website domain:* type it twice. The two must match. Capitals, `https://`, `www.`, and anything
     after the first `/` are ignored, so `https://www.Example.com/about` counts as `example.com`.
     Only the domain is compared, and the page tells you what it ignored. International names are
     shown in both their Unicode and their `xn--` form.
   - *Choices from a list:* pick from each drop-down.
   - The page reads it back: "You are checking: example.com". Tick to confirm, then **Seal it**.
4. **Sealed fingerprints.**
   - Copy your fingerprint (it starts `DEALCLEARED-COMMIT-V1|`) and post it in the chat.
   - **Download your proof file** (also called the *opening*) and keep it somewhere private. Never
     post it in the chat: it contains your entry. Only share it if you later need to prove what you
     entered. The page lets you continue only after you have downloaded it.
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

## Browsers

The page needs a browser with WebAssembly, Web Crypto (`crypto.subtle`) and Content-Security-Policy
support, which every current mainstream browser has. What has actually been tested:

- **Automated, in all three browser engines:** the end-to-end test (`test/browser/e2e.js`) runs every
  scenario in **Chromium** (the engine of Chrome and Edge), **Firefox** and **WebKit** (the engine of
  Safari) through Playwright, for both release files, at phone (390px) and desktop (1280px) widths,
  and once more as a phone with touch input (a Pixel 7 profile in Chromium, an iPhone 15 profile in
  WebKit, a touch-enabled 390px window in Firefox). Last run: Chromium 158, Firefox 155 and WebKit
  26.6, 14 of 14 tests each.
- **What that does not cover:** the branded Chrome, Edge and Safari apps themselves, and physical
  phones and tablets. They use these same engines, but the test drives the engines, not the shipped
  apps on real devices. A trial check with a colleague on your own devices is the final check.
- In a private window the page cannot remember earlier checks, so the run limit is not tracked
  there (the page says so).

## Themes

The two release files differ only in their *theme layer*: colour tokens, radius, shadow, font, and
the logo shown at the top. The page's markup, script and behaviour are identical, and a test checks
this byte for byte.

- `dealcleared-match.html`: the neutral DealCleared look, with light and dark colour schemes ("Ink and
  Signal") and the Geist font (Vercel, SIL Open Font License 1.1), vendored from the official npm
  package and embedded in the file, never loaded from a server. It contains no third-party branding.
- `dealcleared-match-ellul.html`: the Ellul Solutions look, light scheme only, using the Source Sans 3
  font (Adobe, SIL Open Font License 1.1), which is vendored from the official release and embedded
  in the file, never loaded from a server.

Both meet WCAG 2.1 AA colour contrast (checked by a test for every colour pair the page uses) and
are laid out for phones and desktops.

## How to verify it yourself

You do not need to take our word for any of this.

1. **Read the code.** Everything that is ours is in `src/`, and it is short. Start with
   [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
   - `src/core.js`: checking and normalising entries, sealed fingerprints, block format, run limit,
     and the comparison steps;
   - `src/themis.js`: loads Themis without any network access;
   - `src/transport.js`: how blocks get between you (copy and paste);
   - `src/ui.js`, `src/page.html`, `src/style.css`: the page;
   - `src/themes/`: the two theme layers;
   - `scripts/build.js`: puts it all into the release files.
2. **Check the third-party files.** `vendor/wasm-themis-0.15.0/` holds wasm-themis **0.15.0**,
   copied unchanged from the official npm package, and `vendor/source-sans-3.052R/` holds the
   Source Sans 3 font and its licence, copied unchanged from Adobe's official release, and
   `vendor/geist-1.9.2/` holds the Geist font and its licence, copied unchanged from the npm
   package `geist` 1.9.2.
   [`vendor/README.md`](vendor/README.md) gives the download addresses, checksums and the commands
   to compare every file yourself. The WebAssembly file's SHA-256 is
   `74b8879f39f07bf84924b5307adf40f054dcfa8ed0679ab37da038a3a00d1988`. The page checks this itself
   before running it, and refuses to start if it differs; the status line at the top says it was checked.
3. **Run it offline.** Disconnect from the internet and open the file. It works. The page also
   carries a strict Content-Security-Policy (`default-src 'none'; connect-src 'none'`), so the
   browser itself blocks any attempt by the page to connect anywhere. In your browser's developer
   tools, the Network tab shows only the page itself being opened.
4. **Run the tests.** You need [Node.js](https://nodejs.org) 20 or later and nothing else (the tests
   use no third-party packages):

   ```sh
   node test/run.js
   ```

   It should end with `ALL 102 TESTS PASSED`. The runner checks that each test file ran the expected
   number of tests, not just that nothing crashed. The tests cover:
   - same entries give Same, different give Different, across spelling variants;
   - different deal references never match;
   - sealed fingerprints verify, and altered openings fail;
   - damaged, altered, reordered, replayed or foreign blocks are rejected. Altering one bit in any
     byte of any block never makes different entries show as Same, and always changes the check
     codes when both sides finish;
   - a go-between running two separate checks is exposed by the check codes;
   - the run limit;
   - the two release files differ only in the theme layer, the neutral one never mentions the
     other theme's brand, and every colour pair meets WCAG AA;
   - international names show both forms, and invalid punycode is refused;
   - the local MCP server: two real server processes complete Same and Different matches, and the
     run limit, openings and refusals work as in the page;
   - `docs/API.md` matches the code, and its example runs;
   - no network use: our code contains no network calls, the pages' security policy blocks them,
     and the script from each release file is run (its core and Themis parts; the user interface
     needs a browser) with every network function replaced by a trap that records any call. There
     must be none. The MCP server is run the same way, as a real process with every Node networking
     API trapped.

   With [Playwright](https://playwright.dev) installed, `node test/browser/e2e.js` also plays full
   checks through the real pages as two people, and checks the layout at phone and desktop sizes.
   It confirms matching check codes, no network requests and no security-policy violations. It
   exits with an error if Playwright is missing, unless you set `DCM_E2E_SKIP=1` to skip it on
   purpose. Set `DCM_BROWSERS=chromium,firefox,webkit` to choose browser engines.
5. **Rebuild it.** `node scripts/build.js --check` rebuilds both release files from the sources and
   confirms they are byte-for-byte identical to the published files. `node scripts/build.js` writes
   them, plus `SHA256SUMS`. The build uses no timestamps and no downloads, so the same sources always
   give the same files.

## Technical summary (for reviewers)

- **Comparison:** Themis Secure Comparator (wasm-themis 0.15.0), a zero-knowledge protocol based on
  the Socialist Millionaire Protocol over Ed25519. Four messages: the side that starts sends steps
  1 and 3; the other side sends 2 and 4. Message sizes are fixed (192, 352, 256 and 96 bytes) and
  checked exactly.
- **Compared value:** `LP("dealcleared-match-secret-v1") ‖ LP(deal reference) ‖ LP(canonical entry)`,
  where `LP(x)` is a 4-byte big-endian length followed by the UTF-8 bytes of `x`. Binding the deal
  reference means the same entry under different deal references never compares as Same.
- **Canonical entry:** `domain:<normalised ASCII domain>`, or
  `fields:<schema id>@<version>#<schema fingerprint>;<field>=<value>;…` in schema order.
- **Sealed fingerprint:**
  `SHA-256(LP("dealcleared-match-commit-v1") ‖ LP(deal) ‖ LP(canonical entry) ‖ LP(nonce))` with a
  fresh 32-byte random nonce. Posted as `DEALCLEARED-COMMIT-V1|<deal>|<64 hex>`.
- **Blocks:** `DEALCLEARED|v1|<deal>|run=<16 hex>|step=<n>/4|<base64url>|chk=<8 hex>`. `chk` is a
  truncated SHA-256 that catches copy-paste damage. It is not a security feature: Secure Comparator
  protects the content. The run number is chosen by the side that starts and binds the four blocks
  together. Whitespace is ignored, so line-wrapping in chat is harmless.
- **Check code:** the first 12 hex characters of
  `SHA-256(LP("dealcleared-match-check-code-v1") ‖ LP(block 1) ‖ … ‖ LP(block 4))`, over the blocks
  as sent and received (whitespace removed).
- **Run counting:** a run counts at the last block a side receives before it can learn or reveal
  the result: block 2 for the side that starts, block 3 for the other side, and only after Secure
  Comparator has accepted that block. A mistaken paste, an unanswered start, or a stale or replayed
  block 1 does not use up a check. (The limit is still checked, without counting, as soon as the
  first valid block arrives, so a missing retry agreement is caught early.)
- **Storage:** only deal references and times of runs are kept, in the browser's `localStorage`.
  Entries, openings and nonces are never stored by the page.

See [`SECURITY.md`](SECURITY.md) for the threat model, [`docs/API.md`](docs/API.md) for the core
API, and [`docs/SECURITY-REVIEW.md`](docs/SECURITY-REVIEW.md) for the independent reviews and how
their findings were closed.

## Using it from an AI assistant (local MCP server)

[`packages/mcp-local`](packages/mcp-local) is a small MCP server that runs on your own machine and
lets an AI assistant run a match for you, using the same core code. Your entry stays on your
machine, but it is visible to your own AI assistant. Read its README before using it. The public
`dealcleared.com/mcp` never runs a match.

## Extension point

There is one deliberate extension point: the **transport** (`src/transport.js`), which moves blocks
between the two sides. The default in the page is manual copy and paste; the MCP server uses the
same interface to hand blocks to the assistant. Any transport only ever carries the same opaque
blocks, so it cannot see entries or change results. Because the page's security policy forbids
network connections, a networked transport would have to be a separate build with its own policy,
published and verified separately.

## Development

The tests and the build need nothing but Node.js. Type checking and linting are development-only
tools, pinned in `package-lock.json`, and are never part of a release file:

```sh
npm ci              # installs the pinned development tools only
npm run typecheck   # tsc --noEmit over the JSDoc types
npm run lint        # ESLint, zero warnings allowed
npm run check:hosted  # fetches https://dealcleared.com/match: same SHA-256 as SHA256SUMS, strict CSP header
```

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Themis is © Cossack Labs
Limited, also Apache-2.0. Source Sans 3 is © Adobe, under the SIL Open Font License 1.1
(`vendor/source-sans-3.052R/OFL.txt`). Geist is © Vercel, under the SIL Open Font License 1.1
(`vendor/geist-1.9.2/OFL.txt`).
