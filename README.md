# DealCleared Match

**Find out whether you and another party hold the same secret, without either of you revealing it.**

Two people each have a secret, for example the website of the buyer they are each talking to. They
want to know one thing only: *is it the same buyer?* DealCleared Match answers **Same** or
**Different**, and nothing else. There is no server and no third party. It is a single web page that
runs on your own computer or phone and works offline. You send each other four short messages, two
each way, by any chat app or email.

Website: <https://dealcleared.com>.

## Release files

There are two release files. They are the same page with the same code; only the look differs
(see [Themes](#themes)). Use either.

| File | Look | SHA-256 |
|---|---|---|
| `dealcleared-match.html` | DealCleared (neutral, the default) | `a558035dae47cb953da244c63fe0c0d61d6dd50f5a10daae08405c59728b235e` |
| `dealcleared-match-ellul.html` | A second theme | `c60299b2e5f173d0f5425d7b2ebb472ea161ddab60ee61d8fbbebffcd8650270` |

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

**Hosted copy.** <https://dealcleared.com/match> is meant to serve the identical
`dealcleared-match.html`; `npm run check:hosted` checks that it does. You can check it yourself: save
it with `curl -o dealcleared-match.html https://dealcleared.com/match` and compare its SHA-256 with
`SHA256SUMS`. (A browser's "Save page as" may change the file, so use a download tool.) A hosted copy
is only as trustworthy as whoever hosts it, and it could be changed between your check and your next
visit. For the strongest assurance, use a checked file from your own disk.

---

## Step by step

The page opens on two buttons.

**The person who starts**

1. Press **Start a check**.
2. Type the buyer's website and press Continue. The page reads it back ("Is this right?"). Press
   **Yes, that is right**.
3. The page shows **Send the invite**. Send it to the other person any way you like (see
   [Sending and receiving](#sending-and-receiving)).
4. When their reply arrives, bring it into the same page. The page shows the next message to send
   back. Send it.
5. When their last message arrives, bring it in. The page shows **Same** or **Different**.

**The person who receives**

1. Press **I've received a check** and bring in the invite (or just open the invite link).
2. Type the buyer's website, check the read-back, and press **Yes, that is right**.
3. Send the reply the page shows.
4. Bring in their next message. The page shows **Same** or **Different**, and one last message to
   send so they see the result too.

You never choose which message you are pasting. The page reads the step from whatever comes in and
shows where you are: "Step 1 of 4" to "Step 4 of 4". A wrong message (your own, an old one, one from
another check) is refused with one plain sentence, and nothing is lost.

**The name of the check** is made by the page: three random words and two digits, such as
`maple-river-cobalt-42`. Nobody types it. It travels inside the invite.

**The result** is shown large, with a **check code** such as `4F2A-91C0-7B3E-0D5C-A817` (20
characters in five groups). Read your codes to each other, ideally on a phone call. If the codes
match and the results match, nobody changed the messages or ran a separate check with each of you
on the way (unless they could also change what you hear when you read the codes, see below).
Everything technical (the sealed fingerprints, the step, the number of tries used, the version and
hashes) is under **Details**.

**Try again.** If one of you made a typo, the person who started can press **Try again** once, after
you have agreed it. The other person is told it is the last try. A third try of the same check is
refused on both sides.

**If you both press "Start a check"**, the page says so when one invite meets the other. Both pages
settle it the same way from the two invites, so exactly one of you is told "Use theirs" (one button:
**Answer their check**, with the buyer you already entered) and the other is told "Keep yours" and
waits for the reply. No try is used up.

**Your own invite.** If you open your own invite in another tab or window of the same browser, the
page says it is your own invite and to send it to the other person. Nothing is used up, and their
real reply still works.

**Messages with extra text.** Anything a chat or mail app puts before or after the message (a name
and time, "On Tuesday Sam wrote:", a signature, "Sent from my iPhone", a quoted earlier message) is
left out when the message is read. Only a message that is itself cut short or changed is refused.

## Sending and receiving

Every message can leave the page in six ways. All of them hand the same text to an app you choose;
the page itself sends nothing.

| To send | What happens |
|---|---|
| **Copy** | Puts the message on your clipboard. Paste it into any chat or email. |
| **Share** | Opens your device's share sheet. Shown only on devices and browsers that have one. |
| **Email** | Opens your own mail app with the message in a new email (a `mailto:` address). |
| **Copy link** | Copies a link, `https://dealcleared.com/match#m=…`. The message is the part after `#`. The link always opens the online copy; from the downloaded file the page says so. Someone using their own downloaded file pastes the link or the message into it instead. |
| **QR code** | Draws a QR code of that link, on your device. |
| **Save as file** | Saves the message as a small text file. |

And it can come in four ways:

| To receive | What happens |
|---|---|
| **Paste** | Into the box, with the Paste button, or anywhere on the page. A pasted link works too. |
| **A file** | Open it, or drop it anywhere on the page. |
| **A link** | Opening an invite link shows "You have received a check" with one button. |
| **A QR code** | "Scan a QR code" uses the camera. "QR code from a photo" reads a photo or screenshot. |

What you should know about each:

- **A link never reaches a server.** Browsers do not send the part of an address after `#`. The page
  reads it and removes it from the address bar and the browser history entry at once. No fetch is
  made. A link holds a step of the comparison and a sealed fingerprint, never the buyer. (An app
  that shows a link preview fetches the page without the `#` part.)
- **A link opened in a new tab cannot continue a check that lives in another tab.** For the invite
  that is what you want. For later messages the page says so, and offers "Copy the message" to take
  back to the tab where your check is open. You can also paste the link into that tab, or scan the
  QR code from it.
- **A link or message that arrives while a check is in progress never replaces it silently.** It is
  either the next message of that check, or it is refused in one sentence, or the page asks first.
- **The camera** is used only while "Scan a QR code" is open, with video only and no sound. Pictures
  are read on your device by a QR reader inside the page (jsQR 1.4.0) and are not kept or sent. The
  camera closes when a code is read, when you press Stop, and by itself after two minutes.
- **If the camera cannot be opened** (some browsers do not allow it for a page opened from disk, and
  you may have said no), the page says so. "QR code from a photo" needs no camera permission.
- **Notices** ("Copied", "Step 2 of 4 received") never cover a button: they move to the top of the
  screen, or into the page above the current step, and go when the screen changes.
- **Email.** Every message is under 2,000 characters as a `mailto:` address (a test checks this). A
  mail app with a lower limit may cut it; the page then refuses the message as incomplete, and you
  can send it another way.

## What it reveals

- To you and the other side: **only whether your two entries are the same or different** for this
  check. If they are different, you learn nothing else about the other entry: not its length, not its
  first letter, not how close it was.
- To anyone reading the chat: the messages reveal nothing about either entry. (Assume they can see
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
    needs a full check with you taking part, and you can see each one arrive as a new invite.
  - **One run per check**, plus at most one try again you both agree to.
  - **Anyone can start a new check**, with a new name. The page cannot stop that; you can. If
    someone sends you invite after invite, say no.
  - **Sealed fingerprints** let each side show later what it entered. Each side's fingerprint
    travels inside its first message, before either side can learn the result. If there is a
    dispute, a side can reveal its *proof file*, and anyone can confirm what that fingerprint was
    sealed over. Someone who entered a guess must either show it or refuse to. (A fingerprint shows
    what was sealed. It cannot prove that a modified copy of the page compared the same thing, which
    is one more reason for both sides to use a checked release file.) The proof file is saved only
    if you press "Download my proof file" under Details before you close the page.
- **The run limit is a reminder, not a lock.** The page counts runs per check in your own browser
  and refuses a third. But someone could use another browser or clear their data. The real
  protection is that every run needs the other side to take part live.
- **The other side sees the result a moment before you do**, if they did not start the check. They
  could stop before sending the last message. Agree that you will both share what you see.
- **You need to know who you are talking to.** The page trusts the chat to connect you to the
  right person.
- **Someone who can change messages in your chat** could spoil a check. They could make it fail,
  make one side see Different, or even make both of you see Different when your entries are the
  same. They cannot make two different entries show as Same unless they already know or correctly
  guess one of the entries. **Read your check codes to each other**: any change to the messages, or a
  go-between running separate checks with each of you, gives different codes. The code is 80 bits,
  so a go-between cannot try its way to two matching codes in the time a check takes (see
  `SECURITY.md`). This holds only if the go-between cannot also change the codes as you read them
  out: if the same person carries the codes, they can read each of you the code you expect. Compare
  codes over a channel they do not control, such as a phone call; doing it in the same chat proves
  much less. If the codes or the results differ, treat the check as failed.
- **Only the domain is compared.** `example.com/shop-a` and `example.com/shop-b` both count as
  `example.com`. If buyers might share a website or platform domain (a marketplace, a social
  network, a webmail provider), a domain check cannot tell them apart. The page shows what it
  ignored. Anything containing `@` (an email address) is refused.
- **International domain names** (with accents or non-Latin letters) are compared in their standard
  `xn--` form. The page shows both forms, for example `bücher.example (xn--bcher-kva.example)`,
  because letters from different alphabets can look identical. Invalid `xn--` names are refused. A
  few rare characters (such as `ß` or the Greek final `ς`) have been converted differently by older
  browsers. If your domain has such characters, use current browsers on both sides.
- **Simple entries are easier to guess.** A choice from a short list (under Details, "Compare
  choices from a list") has fewer possibilities than a website address.

## Browsers

The page needs a browser with WebAssembly, Web Crypto (`crypto.subtle`) and Content-Security-Policy
support, which every current mainstream browser has. What has actually been tested:

- **Automated, for this version, in three engines:** Chromium 158 (the engine of Chrome and Edge),
  Firefox 155 and WebKit 26.6 (the engine of Safari, in its Linux build). The end-to-end test
  (`test/browser/e2e.js`) passes 35 of 35 in each, 105 in all. It plays whole checks through the real
  release files as two people. Every way of sending and receiving is played as a whole check twice:
  in a desktop window 1280px wide with a mouse, and in a phone window 390px wide with touch.
- **Where an engine's test build cannot do what Chromium's can, the test says so in the test's own
  name** and still checks what really happens:
  - **The camera.** Only Chromium's test camera can be given a picture, so only there is a real
    invite read from camera frames. Firefox's and WebKit's test cameras show a moving pattern: there
    the camera opens, frames arrive, nothing is read, Stop closes it, and the invite is then read
    from a photo. In WebKit the refusal is tested first (camera not allowed: one plain sentence, no
    camera view).
  - **The camera on the hosted page.** `dealcleared.com/match` is served with
    `Permissions-Policy: camera=(self)` from this release, so the page may ask for the camera there
    as it can in the downloaded file. (Until this release it was served with `camera=()`, which
    switched the camera off in Chrome and Edge.) If a host does switch the camera off, the page says
    plainly in Chrome and Edge that this copy cannot use the camera and points to "QR code from a
    photo"; Firefox and Safari's engine do not apply the header. The test serves the page under both
    headers: Chromium refuses under `camera=()` and opens the camera under `camera=(self)`; Firefox
    and this WebKit build open the camera under either.
  - **Offline in WebKit.** The test tool's offline switch also breaks every read of a file or
    picture in WebKit, which a browser that is merely offline does not do. So there the QR code drawn
    offline is read by an independent decoder and its link is pasted; the page reading a picture back
    is tested online in WebKit, and offline in Chromium and Firefox.
  - **The clipboard.** Reading the clipboard back after Copy is checked in Chromium only. In Firefox
    a paste is a real one (copied and pasted with the keyboard); in Chromium and WebKit it is the
    paste event with the text in it.
  - **Keyboard in Firefox.** Its headless build does not make a window active when the test switches
    to it, so the test clicks once on an empty corner; everything inside the page is done by keyboard.
- **The camera is not tested** on a physical phone, in Safari itself, or with a real code in front
  of a Firefox or WebKit camera.
- **What none of this covers:** the branded Chrome, Edge and Safari apps themselves, and physical
  phones and tablets. A trial check with a colleague on your own devices is the final check.
- In a private window the page cannot remember earlier checks, so the run limit is not tracked
  there.

## Themes

The two release files differ only in their *theme layer*: colour tokens, radius, shadow, font, and
the logo shown at the top. The page's markup, script and behaviour are identical, and a test checks
this byte for byte.

- `dealcleared-match.html`: the neutral DealCleared look, "Ink and Signal": ink `#0B0D10`, paper
  `#F5F4EF`, signal lime `#C6F135`, deep teal `#0F4C47`, 12px corners, light and dark colour schemes.
  Same is ink on lime; Different is a solid ink (or, in the dark, paper) block. It uses the Geist
  font (Vercel, SIL Open Font License 1.1), vendored from the official npm package and embedded in
  the file, never loaded from a server. It contains no third-party branding.
- `dealcleared-match-ellul.html`: a second look for one firm's own use, light scheme only, using the
  Source Sans 3 font (Adobe, SIL Open Font License 1.1), vendored and embedded the same way.

Both meet WCAG 2.1 AA colour contrast. One test checks every colour pair the stylesheet uses;
the browser test measures the colours actually painted, for every piece of text at every state.

## How to verify it yourself

You do not need to take our word for any of this.

1. **Read the code.** Everything that is ours is in `src/`, and it is short. Start with
   [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
   - `src/core.js`: checking and normalising entries, sealed fingerprints, message and link formats,
     run limit, and the comparison steps;
   - `src/themis.js`: loads Themis without any network access;
   - `src/qr.js`: draws QR codes;
   - `src/transport.js`: the transport interface used by the MCP server;
   - `src/ui.js`, `src/page.html`, `src/style.css`: the page;
   - `src/themes/`: the two theme layers;
   - `scripts/build.js`: puts it all into the release files.
2. **Check the third-party files.** There are four, each copied unchanged from its official release
   and pinned by SHA-256: `vendor/wasm-themis-0.15.0/` (Themis, the comparison),
   `vendor/jsqr-1.4.0/` (jsQR, reads QR codes from the camera or a photo),
   `vendor/geist-1.9.2/` and `vendor/source-sans-3.052R/` (the fonts).
   [`vendor/README.md`](vendor/README.md) gives the download addresses, checksums and the commands
   to compare every file yourself. The build refuses to run if any of them differs. The WebAssembly
   file's SHA-256 is `74b8879f39f07bf84924b5307adf40f054dcfa8ed0679ab37da038a3a00d1988`. The page
   checks this itself before running it, and refuses to start if it differs.
3. **Run it offline.** Disconnect from the internet and open the file. It works. The page also
   carries a strict Content-Security-Policy (`default-src 'none'; connect-src 'none'`), so the
   browser itself blocks any attempt by the page to connect anywhere. In your browser's developer
   tools, the Network tab shows only the page itself being opened.
4. **Run the tests.** You need [Node.js](https://nodejs.org) 20 or later. `npm ci` installs the
   pinned development tools (one of them, jsqr, is the independent decoder the tests check our QR
   codes with):

   ```sh
   npm ci
   node test/run.js
   ```

   It should end with `ALL 119 TESTS PASSED`. The runner checks that each test file ran the expected
   number of tests, not just that nothing crashed. The tests cover:
   - same entries give Same, different give Different, across spelling variants;
   - different check names never match;
   - sealed fingerprints verify, and altered proof files fail;
   - damaged, altered, reordered, replayed or foreign blocks are rejected. Altering one bit in any
     byte of any block never makes different entries show as Same, and always changes the check
     codes when both sides finish;
   - a go-between running two separate checks is exposed by the check codes, including one that
     adds text of its choosing to the messages it passes on: the core refuses text in front of a
     block, and the check code is computed only over each block's one canonical form, in the core,
     on the page, over the transport interface and through the MCP server;
   - the run limit;
   - generated names, messages, share links (packed, read back strictly, cut and altered ones
     refused) and QR codes (decoded by an independent decoder);
   - hostile input: oversized text, markup, and several hundred random links are refused in plain
     words and never read as anything but a message;
   - the two release files differ only in the theme layer, the neutral one never mentions the
     other theme's brand, and every colour pair meets WCAG AA;
   - international names show both forms, and invalid punycode is refused;
   - the local MCP server: two real server processes complete Same and Different matches, and the
     run limit, proof files and refusals work; it also completes checks with the page's messages,
     each way round, with matching check codes (in Node, and in the browser test with the real
     page);
   - `docs/API.md` matches the code, and its example runs;
   - no network use: our code contains no network calls, the vendored QR reader contains none, the
     pages' security policy blocks them, and the script from each release file is run (its core,
     link, QR and Themis parts; the user interface needs a browser) with every network function
     replaced by a trap that records any call. There must be none. The MCP server is run the same
     way, as a real process with every Node networking API trapped.

   With [Playwright](https://playwright.dev) installed, `node test/browser/e2e.js` plays whole
   checks through the real pages as two people: every sending and receiving route at 1280px and at
   390px with touch, the camera, wrong and hostile input, links arriving mid-check, the keyboard,
   measured colour contrast, and the layout. It requires zero network requests and zero
   security-policy violations throughout, and an exact count of passing tests in every engine. It
   exits with an error if Playwright or a listed browser is missing, unless you set `DCM_E2E_SKIP=1`
   to skip it on purpose. Set `DCM_BROWSERS=chromium,firefox,webkit` to choose browser engines.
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
- **Deal reference:** generated by the page, three words from a built-in list of 256 and two digits
  (about 1.7 billion names), from `crypto.getRandomValues` with rejection sampling for the digits.
- **Messages:** one per step: a plain sentence for the person, then (steps 1 and 2) the sender's
  sealed fingerprint, then the block. When reading a message, the page and the MCP server ignore
  whitespace and anything a chat or mail app puts before or after the message (lines quoted with
  `>` are an older message and are not read), and pass only the block to the core.
  Both fingerprints have therefore been exchanged before either side can learn the result.
- **Share links:** `https://dealcleared.com/match#m=<base64url>`, the message packed as bytes
  (format, step and flags, run id, reference, payload, fingerprint). Read strictly, then parsed by
  the same parser as a pasted message. At most 700 characters; QR versions 8 to 16.
- **Blocks:** `DEALCLEARED|v1|<deal>|run=<16 hex>|step=<n>/4|<base64url>|chk=<8 hex>`. `chk` is a
  truncated SHA-256 that catches copy-paste damage. It is not a security feature: Secure Comparator
  protects the content. The run number is chosen by the side that starts and binds the four blocks
  together. Whitespace is ignored, so line-wrapping in chat is harmless. Any other text before or
  after the block is refused by the core (`decodeMessage`).
- **Check code:** the first 20 hex characters (80 bits) of
  `SHA-256(LP("dealcleared-match-check-code-v2") ‖ LP(block 1) ‖ … ‖ LP(block 4))`, shown in five
  groups of four. Each block is taken in its one canonical form: the core re-encodes the block it
  decoded, so nothing a caller or a relay adds around a block can reach the hash. (Version 1.2.0 and
  earlier used 48 bits over the text as received; see `docs/SECURITY-REVIEW.md` section 7.)
- **Run counting:** a run counts at the last block a side receives before it can learn or reveal
  the result: block 2 for the side that starts, block 3 for the other side, and only after Secure
  Comparator has accepted that block. A mistaken paste, an unanswered start, or a stale or replayed
  block 1 does not use up a check. (The limit is still checked, without counting, as soon as the
  first valid block arrives, so a missing retry agreement is caught early.)
- **Storage:** only deal references and times of runs are kept, in the browser's `localStorage`,
  and, while a check started in this browser is open, its run number and start time (so that
  another tab can tell an invite is your own; removed when the check ends, ignored after a day).
  Entries, proof files, nonces, messages and camera pictures are never stored by the page.
- **Both started:** when an invite arrives at a page waiting for the reply to its own invite, both
  pages keep the check whose run number is lower (compared as text). Only the page whose invite
  lost offers to switch.

See [`SECURITY.md`](SECURITY.md) for the threat model, [`docs/API.md`](docs/API.md) for the core
API, and [`docs/SECURITY-REVIEW.md`](docs/SECURITY-REVIEW.md) for the independent reviews and how
their findings were closed.

## Using it from an AI assistant (local MCP server)

[`packages/mcp-local`](packages/mcp-local) is a small MCP server that runs on your own machine and
lets an AI assistant run a match for you, using the same core code. Your entry stays on your
machine, but it is visible to your own AI assistant. Read its README before using it. It takes
the page's whole messages and gives back a message the page can take (`send_this_message`), so a
check between the page and the MCP server works and is tested, each way round. The public
`dealcleared.com/mcp` never runs a match.

## Extension point

There is one deliberate extension point: the **transport** (`src/transport.js`), which moves blocks
between the two sides. The MCP server uses it to hand blocks to the assistant; the page moves its
messages by the sending and receiving routes above. Any transport only ever carries the same opaque
blocks, so it cannot see entries or change results. Because the page's security policy forbids
network connections, a networked transport would have to be a separate build with its own policy,
published and verified separately.

## Development

The build needs nothing but Node.js. The development tools (type checking, linting, and the QR
decoder the tests use) are pinned in `package-lock.json` and are never part of a release file:

```sh
npm ci              # installs the pinned development tools only
npm run typecheck   # tsc --noEmit over the JSDoc types
npm run lint        # ESLint, zero warnings allowed
npm run check:hosted  # fetches https://dealcleared.com/match: same SHA-256 as SHA256SUMS, strict CSP header
```

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Themis is © Cossack Labs
Limited, also Apache-2.0. jsQR is by Cosmo Wolfe and contributors, also Apache-2.0
(`vendor/jsqr-1.4.0/LICENSE`). Source Sans 3 is © Adobe, under the SIL Open Font License 1.1
(`vendor/source-sans-3.052R/OFL.txt`). Geist is © Vercel, under the SIL Open Font License 1.1
(`vendor/geist-1.9.2/OFL.txt`).
