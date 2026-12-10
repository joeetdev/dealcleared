# Backlog

Things found during the 1.3.0 acceptance run that are not on `docs/ACCEPTANCE.md`. They do not hold the
release. Each has the step that shows it.

## The page

1. **The "You both started a check" notice is styled as an error.** It is an expected situation and the page
   now resolves it, so it should read as guidance, not as a red error box. Show it: both parties press "Start a
   check", then each pastes the other's invite.
2. **Camera refusal advice in some browsers.** Where the browser refuses the camera (seen in the WebKit test
   build), the page suggests allowing the camera for this page. On some devices that cannot be done; "QR code
   from a photo" is the route that always works and should lead. Show it: WebKit, "I've received a check",
   "Scan a QR code".
3. **A later-step link opened in a new tab cannot continue a check held in another tab.** The new tab says so and
   offers to copy the message. Passing it between tabs would need cross-tab messaging, which the no-network design
   rules out today. Show it: open a step 2, 3 or 4 share link in a new tab of the browser holding the check.
4. **Share links from the downloaded file open the hosted copy.** This is stated on the page and in the README
   (limit F7). A link format that stays inside a downloaded file would remove the limit. SECURITY.md does not yet
   mention it.

## Not yet exercised

5. A real camera reading a real QR code, on a physical phone, and in Safari itself. The test engines' cameras
   cannot be shown a picture outside Chromium.
6. The native share sheet (headless browsers have none).

## The site (dealcleared.com)

7. **Cloudflare Web Analytics is injected into the site pages.** The site's own CSP blocks it, so nothing is
   collected, but every page logs a CSP error and the privacy notice does not mention it. `/match` is not
   affected. Fix: turn off Web Analytics for dealcleared.com in the Cloudflare dashboard (the API tokens in use
   cannot reach that setting).
8. **WebKit logs a refused stylesheet hash** on `/match` and on the site pages, with no visible loss of styling.
   Find which stylesheet it is and either hash it or remove it.
