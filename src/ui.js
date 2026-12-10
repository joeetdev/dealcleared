// @ts-check
'use strict';
/**
 * Browser user interface: one message at a time, and the page works out which one.
 *
 *   Start a check:        type the buyer, confirm, send the invite (1), bring in their reply (2),
 *                         send message 3, bring in message 4, see the result.
 *   I've received a check: bring in the invite (1), type the buyer, confirm, send the reply (2),
 *                         bring in message 3, see the result, send message 4.
 *
 * The deal reference is generated here from random words (core.generateDealRef), never typed. The
 * sealed fingerprints travel inside messages 1 and 2. All state lives in memory in this page. Only
 * the run counter (deal references and times, never an entry) is written to localStorage.
 *
 * Sending: every route (copy, the system share sheet, email, a link, a QR code, a file) hands the
 * same text to an app the person chooses; the page itself sends nothing.
 * Receiving: paste, a dropped or opened file, a share link, or a QR code read by the camera or from
 * a photo. Every route ends in the same function (incoming), which treats the text as hostile:
 * capped in size, parsed strictly by the core, shown only as text. The camera is a device API: its
 * pictures are read on this device by the vendored jsQR and are never kept or sent.
 */

const core = require('./core.js');
const { loadThemis, THEMIS_VERSION } = require('./themis.js');
const { encodeQr, qrPath } = require('./qr.js');
/** The vendored QR reader (jsQR 1.4.0, hash-pinned): pixels in, text out. */
const jsQR = /** @type {(data: Uint8ClampedArray, width: number, height: number, options?: {inversionAttempts?: string}) => ({data: string}|null)} */ (
  /** @type {unknown} */ (require('../vendor/jsqr-1.4.0/jsQR.js'))
);

/**
 * @typedef {import('./core.js').Role} Role
 * @typedef {Awaited<ReturnType<typeof core.parseChatMessage>>} Parsed
 */

/** The address a share link opens. The message rides after "#", which is never sent. */
const LINK_BASE = 'https://dealcleared.com/match#m=';
const SVG_NS = 'http://www.w3.org/2000/svg';
/** Size caps for anything brought in: a message file, and a photo of a QR code. */
const MAX_TEXT_FILE_BYTES = 16 * 1024;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
/** No picture is drawn larger than this on a side to be read. */
const MAX_READ_PIXELS = 3200;
/** A camera view that has shown no picture for this long is attached again. */
const SCAN_REATTACH_MS = 1500;
/** The camera closes by itself after this long without a code. */
const SCAN_TIMEOUT_MS = 120000;

/**
 * A value the page flow guarantees is set by now.
 * @template T
 * @param {T|null|undefined} v
 * @returns {T}
 */
function must(v) {
  if (v == null) throw new Error('Something went wrong. Press Cancel and start again.');
  return v;
}

/**
 * Start the page. Every element is looked up by id in page.html.
 * @param {Document} doc
 * @param {Window & typeof globalThis} win
 */
function start(doc, win) {
  /** @type {(id: string) => any} element by id (the ids are fixed in page.html) */
  const $ = (id) => doc.getElementById(id);
  /** @type {(el: HTMLElement, on?: boolean) => void} */
  const show = (el, on = true) => {
    el.hidden = !on;
  };
  const VIEWS = ['view-link', 'view-home', 'view-entry', 'view-confirm', 'view-result', 'view-send', 'view-paste', 'view-done'];
  /** Show exactly these views, in page order. @param {string[]} ids */
  const views = (ids) => {
    if (!ids.includes('view-paste')) stopScan();
    show($('toast'), false); // a notice belongs to the screen it was shown on
    for (const id of VIEWS) show($(id), ids.includes(id));
  };
  /** @param {string} id */
  const open = (id) => !$(id).hidden;

  const ledger = new core.RunLedger();
  /** @type {import('./themis.js').Themis|null} */
  let themis = null;
  let schema = core.parseSchema(core.DEFAULT_SCHEMA);
  let state = fresh();

  function fresh() {
    return {
      /** @type {Role|null} */
      role: /** @type {Role|null} */ (null),
      dealRef: '',
      retryAgreed: false,
      mode: 'domain',
      /** @type {string|null} */
      listFingerprint: /** @type {string|null} */ (null),
      /** @type {string|null} */
      canonical: /** @type {string|null} */ (null),
      /** @type {import('./core.js').Commitment|null} */
      commitment: /** @type {import('./core.js').Commitment|null} */ (null),
      /** @type {string|null} */
      theirCommitment: /** @type {string|null} */ (null),
      /** @type {Parsed|null} the invite a receiver brought in, waiting for the entry */
      invite: /** @type {Parsed|null} */ (null),
      /** @type {import('./core.js').Session|null} */
      session: /** @type {import('./core.js').Session|null} */ (null),
      /** the step of the next message this side expects to receive */
      expect: 0,
      /** the step shown to the person, 0 for none */
      step: 0,
      /** @type {import('./core.js').Result|null} */
      result: /** @type {import('./core.js').Result|null} */ (null),
      /** @type {string|null} */
      checkCode: /** @type {string|null} */ (null),
      /** @type {Date|null} */
      finishedAt: /** @type {Date|null} */ (null),
      outgoing: '',
      outStep: 0,
    };
  }

  /* ------------------------------------------------------------ helpers */

  /** @type {number|undefined} */
  let toastTimer;
  /** @param {string} text */
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('in', 'top', 'inline');
    if (t.parentNode !== doc.body) doc.body.appendChild(t); // a floating notice is measured where it floats
    show(t);
    // Never over a control or the QR code: try the bottom of the screen, then the top, and where both
    // would cover something (a phone screen full of buttons), show it in the page above the current step.
    if (coversSomething(t)) {
      t.classList.add('top');
      if (coversSomething(t)) {
        t.classList.remove('top');
        t.classList.add('inline');
        const first = VIEWS.map((id) => $(id)).find((el) => !el.hidden);
        if (first && first.parentNode) first.parentNode.insertBefore(t, first);
      }
    }
    void t.offsetWidth;
    t.classList.add('in');
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => show(t, false), 3200);
    // The page may still scroll (a control taking the focus): check again once it has settled.
    win.requestAnimationFrame(() => win.requestAnimationFrame(keepToastClear));
  }

  /**
   * A floating notice that has come to cover something (the page scrolled under it): move it to the
   * top, and if that covers something too, take it away. It was announced already (role="status").
   */
  function keepToastClear() {
    const t = $('toast');
    if (t.hidden || t.classList.contains('inline') || !coversSomething(t)) return;
    if (!t.classList.contains('top')) {
      t.classList.add('top');
      if (!coversSomething(t)) return;
    }
    show(t, false);
  }
  win.addEventListener('scroll', keepToastClear, { passive: true });
  win.addEventListener('resize', keepToastClear);

  /** Would this floating notice cover a visible control, a field or the QR code? @param {HTMLElement} t */
  function coversSomething(t) {
    const r = t.getBoundingClientRect();
    const vh = win.innerHeight || doc.documentElement.clientHeight;
    for (const el of doc.querySelectorAll('button, a[href], input, textarea, select, summary, label.button, #out-qr-svg, #check-code')) {
      if (el === t || t.contains(el)) continue;
      const e = el.getBoundingClientRect();
      if (e.width === 0 || e.height === 0 || e.bottom <= 0 || e.top >= vh) continue;
      if (/** @type {HTMLElement} */ (el).classList.contains('sr-only')) continue;
      if (e.left < r.right && e.right > r.left && e.top < r.bottom && e.bottom > r.top) return true;
    }
    return false;
  }

  /** @param {number} step 0 hides the bar @param {string} [text] */
  function progress(step, text) {
    state.step = step;
    show($('progress'), step > 0);
    $('progress-fill').style.width = `${(step / 4) * 100}%`;
    $('progress-text').textContent = step > 0 ? `Step ${step} of 4${text ? ': ' + text : ''}` : '';
    $('d-step').textContent = step > 0 ? `${step} of 4` : 'none yet';
  }

  /** @param {string} filename @param {string} text */
  function download(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    openUrl(win.URL.createObjectURL(blob), filename);
  }

  /**
   * Hand a URL to the browser: a blob: URL of a file made in this page (a local download) or a
   * mailto: address (the person's own mail app). Never a network address.
   * @param {string} url @param {string} [filename]
   */
  function openUrl(url, filename) {
    if (!/^(blob:|mailto:)/.test(url)) throw new Error('Not a local URL.');
    const a = doc.createElement('a');
    a.href = url; // offline-ok: only a blob: URL of a file made in this page, or a mailto: address
    if (filename) a.download = filename;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    if (url.startsWith('blob:')) win.setTimeout(() => win.URL.revokeObjectURL(url), 10000);
  }

  /** @param {string} text @returns {Promise<boolean>} */
  async function copyText(text) {
    try {
      if (win.navigator.clipboard && win.navigator.clipboard.writeText) {
        await win.navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* fall back below */
    }
    // The older way: select the text in a box and ask the browser to copy the selection.
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.readOnly = true;
    ta.className = 'sr-only';
    ta.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(ta);
    ta.select();
    let ok;
    try {
      ok = doc.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  /** @param {string} s */
  function fileSafe(s) {
    return s.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
  }

  const shown = () => core.displayDealRef(state.dealRef);

  function refreshDetails() {
    $('d-ref').textContent = state.dealRef ? shown() : 'none yet';
    $('d-runs').textContent = state.dealRef ? `${ledger.status(state.dealRef).runs} of ${core.MAX_RUNS_PER_DEAL}` : 'none yet';
    $('my-commit').textContent = state.commitment ? state.commitment.line : 'none yet';
    $('their-commit').textContent = state.theirCommitment || 'none yet';
    $('opening-download').disabled = !state.commitment;
    $('record-download').disabled = !state.result;
    $('use-list').disabled = !!state.role;
  }

  /* ------------------------------------- checks this browser has started */

  // While a check started here is open, its run number (never a reference or an entry) is kept in
  // localStorage, so another tab or window of this browser can tell that an invite is its own. It is
  // removed when the check ends (result, Cancel, Start over, a failure) and ignored after a day.
  const STARTED_KEY = 'dealcleared-match.started.v1';
  const STARTED_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  /** @returns {Record<string, number>} */
  function startedRuns() {
    try {
      const v = JSON.parse(win.localStorage.getItem(STARTED_KEY) || '{}');
      if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
      /** @type {Record<string, number>} */
      const out = {};
      for (const [k, t] of Object.entries(v)) if (/^[0-9a-f]{16}$/.test(k) && typeof t === 'number' && Date.now() - t < STARTED_MAX_AGE_MS) out[k] = t;
      return out;
    } catch (e) {
      return {};
    }
  }
  /** @param {Record<string, number>} all */
  function saveStarted(all) {
    try {
      if (Object.keys(all).length) win.localStorage.setItem(STARTED_KEY, JSON.stringify(all));
      else win.localStorage.removeItem(STARTED_KEY);
    } catch (e) {
      /* storage unavailable: the check works, own invites are just not recognised in other tabs */
    }
  }
  /** @param {string} runId */
  function markStarted(runId) {
    const all = startedRuns();
    all[runId] = Date.now();
    saveStarted(all);
  }
  /** @param {string|null} runId */
  function unmarkStarted(runId) {
    const all = startedRuns();
    if (runId && all[runId] !== undefined) {
      delete all[runId];
      saveStarted(all);
    } else if (win.localStorage && win.localStorage.getItem(STARTED_KEY) !== null) {
      saveStarted(all); // drop expired entries
    }
  }
  /** An invite this browser made, in this tab or another. @param {Parsed} m */
  const isOwnInvite = (m) => m.step === 1 && startedRuns()[m.runId] !== undefined;
  const OWN_INVITE = 'This is your own invite. Send it to the other person: they open it on their own device.';

  /** End the current run, if any: wipe its comparator and forget that it was started here. */
  function endSession() {
    if (!state.session) return;
    if (state.role === 'initiator') {
      try {
        unmarkStarted(state.session.runId);
      } catch (e) {
        /* ignore */
      }
    }
    state.session._destroy();
  }

  /* ----------------------------------------------------- the two paths */

  function goHome() {
    endSession();
    state = fresh();
    pendingLink = null;
    wipeInputs();
    views(['view-home']);
    progress(0);
    show($('reset'), false);
    refreshDetails();
    $('go-start').focus();
  }

  function wipeInputs() {
    for (const id of ['domain', 'out-msg', 'in-msg', 'in-file', 'in-photo']) $(id).value = '';
    $('fields-selects').textContent = '';
    for (const id of ['readback-value', 'readback-note', 'result-value', 'result-explain', 'check-code', 'entry-error', 'done-text', 'home-error']) $(id).textContent = '';
    for (const id of ['entry-error', 'readback-note', 'in-error-box', 'codes-ok', 'codes-warn', 'out-qr-box', 'entry-note', 'home-error']) show($(id), false);
    $('out-qr-svg').textContent = '';
    $('out-qr').setAttribute('aria-expanded', 'false');
    $('out-raw').open = false;
  }

  /** Start a check with a fresh random reference. @param {{retry?: boolean}} [o] */
  async function startCheck(o = {}) {
    if (!o.retry) {
      const keepMode = $('use-list').checked;
      endSession();
      state = fresh();
      state.mode = keepMode ? 'fields' : 'domain';
      for (let i = 0; i < 5; i++) {
        state.dealRef = core.generateDealRef();
        if (ledger.runs(state.dealRef) === 0) break;
      }
    }
    state.role = 'initiator';
    wipeInputs();
    show($('reset'));
    if (o.retry) {
      $('entry-note').textContent = `Last try of check ${shown()}. Type the buyer again, carefully.`;
      show($('entry-note'));
    }
    await showEntry();
  }

  function receiveCheck() {
    endSession();
    state = fresh();
    state.role = 'responder';
    state.expect = 1;
    wipeInputs();
    show($('reset'));
    askPaste();
  }

  /* ---------------------------------------------------------- the entry */

  async function showEntry() {
    if (state.mode === 'fields') {
      if (state.listFingerprint && state.listFingerprint !== (await core.schemaFingerprint(schema))) {
        return pasteError('This check compares choices from a list you do not have. Ask them for the list, then load it under Details.', 'Back to start', goHome);
      }
      renderFields();
    }
    show($('entry-domain'), state.mode === 'domain');
    show($('entry-fields'), state.mode === 'fields');
    $('h-entry').textContent = state.mode === 'domain' ? 'Which buyer?' : 'Your choices';
    views(['view-entry']);
    progress(state.role === 'responder' ? 2 : 1, state.mode === 'domain' ? 'enter the buyer' : 'make your choices');
    refreshDetails();
    (state.mode === 'domain' ? $('domain') : $('h-entry')).focus();
  }

  function renderFields() {
    const box = $('fields-selects');
    box.textContent = '';
    for (const f of schema.fields) {
      const label = doc.createElement('label');
      label.htmlFor = 'field-' + f.id;
      label.textContent = f.label;
      const sel = doc.createElement('select');
      sel.id = 'field-' + f.id;
      sel.dataset.field = f.id;
      const blank = doc.createElement('option');
      blank.value = '';
      blank.textContent = 'Choose…';
      sel.appendChild(blank);
      for (const o of f.options) {
        const opt = doc.createElement('option');
        opt.value = o;
        opt.textContent = o;
        sel.appendChild(opt);
      }
      box.appendChild(label);
      box.appendChild(sel);
    }
  }

  /** @param {string} msg */
  const entryError = (msg) => {
    $('entry-error').textContent = msg;
    show($('entry-error'), !!msg);
  };

  $('entry-check').addEventListener('click', async () => {
    entryError('');
    let readback;
    let note = '';
    if (state.mode === 'domain') {
      const a = core.normaliseDomain($('domain').value);
      if (!a.ok) return entryError(a.error);
      state.canonical = core.domainSecret(a.value);
      readback = core.displayDomain(a);
      if (/[^/?#\\]/.test(a.dropped)) {
        note = `Only ${a.value} is compared, not "${a.dropped}". If ${a.value} is a shared site (social network, marketplace or webmail), every buyer on it would count as the Same. Then change it to the buyer's own website.`;
      }
      if (a.international) {
        note += (note ? ' ' : '') + `International address: shown as ${a.unicode}, compared as ${a.value}. Letters from other alphabets can look the same, so check it carefully.`;
      }
    } else {
      /** @type {Record<string, string>} */
      const values = {};
      for (const sel of $('fields-selects').querySelectorAll('select')) values[sel.dataset.field] = sel.value;
      const r = await core.normaliseFields(schema, values);
      if (!r.ok) return entryError(r.error);
      state.canonical = r.value;
      readback = r.readback;
    }
    $('readback-value').textContent = readback;
    $('readback-note').textContent = note;
    $('readback-note').className = note && /every buyer/.test(note) ? 'note warn' : 'note';
    show($('readback-note'), !!note);
    views(['view-confirm']);
    $('entry-confirm').focus();
  });

  $('domain').addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Enter') return;
    // Without this the same key press would also press the button that takes the focus next,
    // and the read-back would be confirmed unseen.
    e.preventDefault();
    $('entry-check').click();
  });
  $('entry-change').addEventListener('click', () => {
    state.canonical = null;
    views(['view-entry']);
    (state.mode === 'domain' ? $('domain') : $('h-entry')).focus();
  });

  let confirming = false;
  $('entry-confirm').addEventListener('click', async () => {
    if (confirming) return;
    confirming = true;
    try {
      await afterEntry();
    } catch (e) {
      stopWith(e);
    } finally {
      confirming = false;
    }
  });

  /** The entry is confirmed: seal it and make the first message of this side. */
  async function afterEntry() {
    const canonical = must(state.canonical);
    state.commitment = await core.createCommitment(state.dealRef, canonical);
    $('domain').value = ''; // the typed entry is no longer needed
    state.session = new core.Session({ role: must(state.role), dealRef: state.dealRef, canonicalSecret: canonical, createComparator: must(themis).createComparator });
    if (state.role === 'initiator') {
      ledger.assertAllowed(state.dealRef, { retryAgreed: state.retryAgreed });
      const block = await state.session.start();
      markStarted(must(state.session.runId));
      state.listFingerprint = state.mode === 'fields' ? await core.schemaFingerprint(schema) : null;
      state.expect = 2;
      sendMessage(core.formatChatMessage({ block, commitmentLine: state.commitment.line, listFingerprint: state.listFingerprint }), 1);
    } else {
      const invite = must(state.invite);
      ledger.assertAllowed(state.dealRef, { retryAgreed: state.retryAgreed });
      const r = await state.session.receive(invite.block, hooks);
      state.theirCommitment = core.formatCommitment(state.dealRef, must(invite.commitment).commitment);
      state.expect = 3;
      sendMessage(core.formatChatMessage({ block: must(r.outgoing), commitmentLine: state.commitment.line, listFingerprint: invite.listFingerprint }), 2);
    }
    refreshDetails();
  }

  /** The run is recorded here, at the last block before this side can learn or reveal the result. */
  const hooks = {
    beforeReveal: async () => {
      await hooks.countRun();
    },
    countRun: async () => {
      ledger.begin(state.dealRef, { retryAgreed: state.retryAgreed });
    },
  };

  /* ------------------------------------------------------- sending */

  const SEND_COPY = {
    1: ['Send the invite', 'Send this to the other person, any way you like. When they answer, bring their reply in below.', 'Copy invite'],
    2: ['Send your reply', 'Send this back to them. When they answer, bring their message in below.', 'Copy reply'],
    3: ['Send this back', 'Send this to them. When they answer, bring their last message in below.', 'Copy message'],
    4: ['Send this last message', 'Send this to them so they see the result too.', 'Copy message'],
  };

  /** Show an outgoing message with its Send panel. @param {string} text @param {number} step */
  function sendMessage(text, step) {
    state.outgoing = text;
    state.outStep = step;
    const [title, instruction, copy] = SEND_COPY[/** @type {1|2|3|4} */ (step)];
    $('h-send').textContent = title;
    $('send-instruction').textContent = instruction;
    $('out-msg').value = text;
    $('out-copy').textContent = copy;
    // The system share sheet, only where the browser has one.
    show($('out-share'), typeof win.navigator.share === 'function');
    show($('out-qr-box'), false);
    $('out-qr-svg').textContent = '';
    $('out-qr').setAttribute('aria-expanded', 'false');
    $('out-raw').open = false;
    if (step === 4) {
      views(['view-result', 'view-send', 'view-done']);
      progress(4, 'send the last message');
    } else {
      askPaste();
      views(['view-send', 'view-paste']);
      progress(step, step === 1 ? 'send the invite' : step === 2 ? 'send your reply' : 'send this back');
      win.requestAnimationFrame(() => $('out-copy').focus());
    }
  }

  const mailBody = () =>
    'Here is my DealCleared check message. Open dealcleared.com/match' +
    (state.outStep === 1 ? ', choose "I\'ve received a check"' : ' in the check you have open') +
    ' and paste everything below.\n\n' +
    state.outgoing +
    '\n';

  /** The mailto: address for the current message (also read by the tests). */
  const mailto = () =>
    'mailto:?subject=' + encodeURIComponent('DealCleared check: your turn') + '&body=' + encodeURIComponent(mailBody());

  /** The share link for the current message: the message rides in the fragment only. */
  const shareLink = () => LINK_BASE + core.messageToFragment(state.outgoing);

  $('out-copy').addEventListener('click', async () => {
    const ok = await copyText(state.outgoing);
    const b = $('out-copy');
    const old = SEND_COPY[/** @type {1|2|3|4} */ (state.outStep)][2];
    b.textContent = ok ? 'Copied' : 'Select it and copy';
    b.classList.toggle('done', ok);
    if (!ok) {
      $('out-raw').open = true;
      $('out-msg').focus();
      $('out-msg').select();
    }
    toast(ok ? 'Copied. Paste it into your chat or email.' : 'Select the message and copy it.');
    win.setTimeout(() => {
      b.textContent = old;
      b.classList.remove('done');
    }, 1800);
  });

  $('out-share').addEventListener('click', async () => {
    try {
      await win.navigator.share({ title: 'DealCleared check', text: state.outgoing });
    } catch (e) {
      if (e && e.name !== 'AbortError') toast('Sharing did not work. Use Copy instead.');
    }
  });

  $('out-email').addEventListener('click', () => {
    openUrl(mailto());
  });

  $('out-link').addEventListener('click', async () => {
    const ok = await copyText(shareLink());
    toast(
      !ok
        ? 'Could not copy the link. Use Copy instead.'
        : win.location.protocol === 'file:'
          ? 'Link copied. It opens the online copy at dealcleared.com/match. If they use their own downloaded file, they paste the link or the message into it instead.'
          : 'Link copied. Send it to them: it opens this message on their side.'
    );
  });

  $('out-qr').addEventListener('click', () => {
    const box = $('out-qr-box');
    if (!box.hidden) {
      show(box, false);
      $('out-qr').setAttribute('aria-expanded', 'false');
      return;
    }
    const svg = $('out-qr-svg');
    svg.textContent = '';
    // The code holds the share link, so a phone camera opens it and the page's own scanner reads it.
    const p = qrPath(encodeQr(shareLink(), { ecl: 'L' }));
    svg.setAttribute('viewBox', p.viewBox);
    const bg = doc.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('class', 'qr-bg');
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', p.d);
    path.setAttribute('class', 'qr-fg');
    svg.appendChild(bg);
    svg.appendChild(path);
    show($('out-qr-file'), win.location.protocol === 'file:');
    show(box);
    show($('toast'), false);
    $('out-qr').setAttribute('aria-expanded', 'true');
  });

  $('out-file').addEventListener('click', () => {
    download(`dealcleared-${fileSafe(state.dealRef)}-step${state.outStep}.txt`, state.outgoing + '\n');
    toast('File saved. Send it to them. They can open it or drop it on their page.');
  });

  /* ------------------------------------------------------- receiving */

  const PASTE_COPY = {
    1: ['Bring in the invite', 'Paste the message or link they sent you, scan their QR code, or open their file.'],
    2: ['Then: their reply', 'When they reply, paste it here, scan it, or open their file. The page works out which step it is.'],
    3: ['Then: their next message', 'When it arrives, paste it here, scan it, or open their file.'],
    4: ['Then: their last message', 'Paste it here, scan it, or open their file to see the result.'],
  };

  function askPaste() {
    const [label, hint] = PASTE_COPY[/** @type {1|2|3|4} */ (state.expect)];
    $('in-label').textContent = label;
    $('in-hint').textContent = hint;
    $('in-msg').value = '';
    show($('in-error-box'), false);
    if (state.expect === 1) {
      views(['view-paste']);
      progress(1, 'bring in the invite');
      $('in-msg').focus();
    }
  }

  /**
   * One plain sentence and one button.
   * @param {string} text @param {string} action @param {() => void} fn
   */
  function pasteError(text, action, fn) {
    $('in-error').textContent = text;
    $('in-error-action').textContent = action;
    $('in-error-action').onclick = fn;
    show($('in-error-box'));
    if (!open('view-paste')) views(['view-paste']);
    $('in-error-action').focus();
  }

  const clearPaste = () => {
    $('in-msg').value = '';
    show($('in-error-box'), false);
    $('in-msg').focus();
  };

  /**
   * Say that something brought in cannot be used, wherever the person is: in the paste card's error
   * box when it is open, on the first screen otherwise, or as a short notice.
   * @param {string} text
   */
  function problem(text) {
    if (open('view-paste')) return pasteError(text, 'Clear and try again', clearPaste);
    if (open('view-home')) {
      $('home-error').textContent = text;
      return show($('home-error'));
    }
    toast(text);
  }

  let busy = false;
  /** Read what is in the paste box and move the check on. */
  function submitPaste() {
    const text = $('in-msg').value;
    if (!text.trim()) {
      $('in-msg').focus();
      return toast('Paste their message into the box first.');
    }
    return incoming(text);
  }

  /**
   * The one way in. Whatever was pasted, dropped, opened, scanned or linked arrives here as text
   * and is treated as hostile: the core caps and parses it, and only a well-formed message of the
   * step this check is waiting for moves anything on.
   * @param {unknown} raw
   */
  async function incoming(raw) {
    if (busy) return;
    if (!themis) return toast('Still getting ready. Try again in a moment.');
    busy = true;
    try {
      /** @type {Parsed} */
      let m;
      try {
        m = await core.parseIncoming(raw);
      } catch (e) {
        return problem(e instanceof core.MatchError ? e.message : 'That could not be read as a check message.');
      }
      show($('home-error'), false);
      if (open('view-paste')) return await handleMessage(m);
      if (open('view-entry') || open('view-confirm')) return toast('Finish this step first. Then bring in their message.');
      // No check is waiting for a message: the first screen, a link card, or a finished check.
      if (m.step !== 1) {
        if (state.result && state.session && m.dealRef === state.dealRef && m.runId === state.session.runId) {
          return problem('This check is already finished. Its result is shown on this page.');
        }
        return problem(
          'That message continues a check that is not open on this page. Go to the page where you started it and paste it there. If that page was closed or refreshed, the check cannot continue: start a new check together.'
        );
      }
      if (state.result && !open('view-home')) return offerLink(m);
      receiveCheck();
      receivedInvite(m);
    } finally {
      busy = false;
    }
  }

  const BOTH_STARTED_SWITCH = 'You both started a check. Use theirs: press the button to answer it with the buyer you already entered.';
  const BOTH_STARTED_KEEP = 'You both started a check. Keep yours: they will answer your invite, so wait for their reply.';

  /** @param {Parsed} m a well-formed message, while the paste card is open */
  async function handleMessage(m) {
    show($('in-error-box'), false);
    if (state.role === 'responder' && state.expect === 1) return receivedInvite(m);
    const s = state.session;
    if (!s) return pasteError('There is no check open on this page. Press Cancel and start again.', 'Back to start', goHome);
    // A new invite in the middle of a check: never acted on without a press.
    if (m.step === 1 && m.runId !== s.runId) {
      if (state.role === 'initiator' && state.expect === 2) {
        // Both started. Both pages settle it the same way, from the two invites alone: the check whose
        // run number is lower is used. So exactly one side is offered to switch, and the other is told
        // to keep its own check and wait. (Earlier both were offered to switch; if both did, neither
        // check could finish.)
        if (m.runId < must(s.runId)) {
          return pasteError(BOTH_STARTED_SWITCH, 'Answer their check', () => switchToTheirs(m));
        }
        return pasteError(BOTH_STARTED_KEEP, 'Keep my check', clearPaste);
      }
      return pasteError('This is a new check from them. Opening it ends the check on this page.', 'Open the new check', () => {
        receiveCheck();
        receivedInvite(m);
      });
    }
    if (m.dealRef !== state.dealRef) {
      if (state.role === 'responder' && m.step === 2) {
        // A reply to an invite of ours, while we answer theirs: both of you switched to the other's
        // check (possible only with an older copy of the page on one side). Neither can finish.
        return pasteError(
          'You both switched to the other one\'s check, so neither check can finish. Both press Cancel, agree who starts, and only that person starts a new check. No try has been used up.',
          'Back to start',
          goHome
        );
      }
      return pasteError(`This message is for another check (${core.displayDealRef(m.dealRef)}). Bring in the message for ${shown()}.`, 'Clear and try again', clearPaste);
    }
    if (core.STEP_SENDER[m.step] === state.role) {
      return pasteError('That is your own message. Send it to them, then bring in what they send back.', 'Clear and try again', clearPaste);
    }
    if (m.runId !== s.runId) {
      return pasteError('That message is from an earlier try of this check. Bring in their newest message.', 'Clear and try again', clearPaste);
    }
    if (m.step < state.expect) return pasteError('You have already used that message. Bring in their newest one.', 'Clear and try again', clearPaste);
    if (m.step > state.expect) return pasteError('That message is from a later step. Bring in the one they sent before it.', 'Clear and try again', clearPaste);
    if (m.step === 2) {
      const theirs = must(m.commitment);
      if (theirs.commitment === must(state.commitment).commitment) return pasteError('That is your own message. Bring in what they sent.', 'Clear and try again', clearPaste);
      state.theirCommitment = core.formatCommitment(theirs.dealRef, theirs.commitment);
    }
    let r;
    try {
      r = await s.receive(m.block, hooks);
    } catch (e) {
      if (s.state !== 'failed' && e instanceof core.MatchError) {
        return pasteError('That message does not fit this check. Bring in their newest message.', 'Clear and try again', clearPaste);
      }
      return stopWith(e);
    }
    $('in-msg').value = '';
    refreshDetails();
    if (r.result) await showResult(r.result);
    if (r.outgoing) {
      state.expect = m.step + 2;
      sendMessage(core.formatChatMessage({ block: r.outgoing }), m.step + 1);
      toast(`Step ${m.step} of 4 received.`);
    } else if (state.role === 'initiator') {
      views(['view-result', 'view-done']);
      progress(4, 'done');
    }
  }

  /** @param {Parsed} m */
  function receivedInvite(m) {
    if (m.step !== 1) {
      return pasteError(
        m.step === 2
          ? 'This is a reply, not an invite. If you started this check, the page that held it was closed or refreshed, so it cannot continue. Start a new check together.'
          : 'This message continues a check that is not open on this page. If the page that held it was closed or refreshed, the check cannot continue. Start a new check together.',
        'Back to start',
        goHome
      );
    }
    if (isOwnInvite(m)) return pasteError(OWN_INVITE, 'Clear and try again', clearPaste);
    const st = ledger.status(m.dealRef);
    if (st.refused) return pasteError('This check has already been tried twice. Ask them to start a new check.', 'Back to start', goHome);
    state.dealRef = m.dealRef;
    state.invite = m;
    state.retryAgreed = st.needsRetryConsent;
    state.mode = m.listFingerprint ? 'fields' : 'domain';
    state.listFingerprint = m.listFingerprint;
    $('in-msg').value = '';
    $('entry-note').textContent = st.needsRetryConsent
      ? `They want to try check ${shown()} again. This is the last try. Continuing means you agree.`
      : `This is a new check: ${shown()}.`;
    show($('entry-note'));
    showEntry();
  }

  /** Both started: drop our own invite and answer theirs with the entry already confirmed. @param {Parsed} m */
  async function switchToTheirs(m) {
    const canonical = state.canonical;
    const mode = state.mode;
    endSession();
    state = fresh();
    state.role = 'responder';
    state.mode = mode;
    state.expect = 1;
    receivedInvite(m);
    if (state.invite && canonical && mode === (m.listFingerprint ? 'fields' : 'domain')) {
      state.canonical = canonical;
      try {
        await afterEntry();
        toast('Switched to their check, with the buyer you already entered.');
      } catch (e) {
        stopWith(e);
      }
    }
  }

  $('in-submit').addEventListener('click', submitPaste);
  $('in-msg').addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitPaste();
    }
  });
  // Move on by itself when a whole message, or a whole link, has been pasted.
  $('in-msg').addEventListener('input', () => {
    if (/(chk=[0-9a-f]{8}|#m=[A-Za-z0-9_-]{40,})\s*$/.test($('in-msg').value)) submitPaste();
  });

  /** Looks like one of our messages or links (only used to decide whether a paste is for us). */
  const looksLikeOurs = (/** @type {string} */ t) => /DEALCLEARED\|v|#m=[A-Za-z0-9_-]{40}/.test(t);

  // A paste anywhere on the page: a check message is taken as one, wherever the cursor was.
  doc.addEventListener('paste', (/** @type {ClipboardEvent} */ e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    const text = e.clipboardData ? e.clipboardData.getData('text') : '';
    if (!text) return;
    const field = target && target.closest ? target.closest('input, textarea, select') : null;
    if (field && (field.id === 'in-msg' || field.closest('#details'))) return; // the box's own handling
    if (field && !looksLikeOurs(text)) return; // an ordinary paste into an ordinary box
    e.preventDefault();
    incoming(text);
  });

  $('in-clipboard').addEventListener('click', async () => {
    try {
      const text = await win.navigator.clipboard.readText();
      if (!text) return toast('The clipboard is empty. Copy their message first.');
      await incoming(text);
    } catch (e) {
      $('in-msg').focus();
      toast('The browser did not allow reading the clipboard. Paste into the box instead.');
    }
  });

  /* ---- files and photos */

  /** @type {HTMLCanvasElement|null} */
  let canvas = null;
  /**
   * Draw a picture at a given scale and look for a QR code in it, on this device.
   * @param {CanvasImageSource} source @param {number} sw @param {number} sh
   * @param {number} k the scale to draw it at @param {boolean} thorough also try light-on-dark codes
   * @returns {string|null}
   */
  function readQr(source, sw, sh, k, thorough) {
    const w = Math.round(sw * k);
    const h = Math.round(sh * k);
    if (!(w >= 21 && h >= 21 && w <= MAX_READ_PIXELS && h <= MAX_READ_PIXELS)) return null;
    canvas = canvas || doc.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h);
    ctx.clearRect(0, 0, w, h); // keep nothing of the picture
    const found = jsQR(px.data, w, h, { inversionAttempts: thorough ? 'attemptBoth' : 'dontInvert' });
    return found && typeof found.data === 'string' && found.data ? found.data : null;
  }

  /** @param {File} f a photo or screenshot of a QR code */
  async function readPhoto(f) {
    if (f.size > MAX_IMAGE_BYTES) return problem('That picture is too large. Take a closer photo of the QR code and try again.');
    let text = null;
    try {
      const bmp = await win.createImageBitmap(f);
      try {
        // A code that is not found at one size is often found at another, so several are tried.
        const fit = Math.min(1, 1600 / Math.max(bmp.width, bmp.height, 1));
        for (const k of [1, 1.5, 0.75, 2, 0.5]) {
          text = readQr(bmp, bmp.width, bmp.height, fit * k, true);
          if (text) break;
        }
      } finally {
        if (bmp.close) bmp.close();
      }
    } catch (e) {
      return problem('That file is not a picture this browser can read. Use a photo or screenshot of the QR code.');
    }
    if (!text) return problem('No QR code was found in that picture. Take it closer and straight on, then try again.');
    await incoming(text);
  }

  /** @param {File} f a message file, or a picture of a QR code */
  function readFile(f) {
    if (/^image\//.test(f.type)) return readPhoto(f);
    if (f.size > MAX_TEXT_FILE_BYTES) return problem('That file is too large to be a check message.');
    const reader = new win.FileReader();
    reader.onload = () => {
      incoming(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => problem('That file could not be read.');
    reader.readAsText(f);
  }
  for (const id of ['in-file', 'in-photo']) {
    $(id).addEventListener('change', () => {
      const f = $(id).files[0];
      $(id).value = '';
      if (f) (id === 'in-photo' ? readPhoto : readFile)(f);
    });
  }
  // A file dropped anywhere on the page is read here. (Unhandled, the browser would open it in place
  // of this page and the check would be lost.)
  const drop = $('drop');
  doc.addEventListener('dragover', (/** @type {DragEvent} */ e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  doc.addEventListener('dragleave', () => drop.classList.remove('over'));
  doc.addEventListener('drop', (/** @type {DragEvent} */ e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const dt = e.dataTransfer;
    if (!dt) return;
    if (dt.files && dt.files.length > 1) return problem('Drop one file at a time.');
    const f = dt.files && dt.files[0];
    if (f) return void readFile(f);
    const text = dt.getData('text');
    if (text) incoming(text);
  });

  /* ---- the camera */

  /** @type {{stream: MediaStream, video: HTMLVideoElement, timer: number, stopAt: number, attachedAt: number}|null} */
  let scan = null;

  function stopScan() {
    if (!scan) return;
    win.clearInterval(scan.timer);
    for (const t of scan.stream.getTracks()) t.stop();
    scan.video.srcObject = null;
    scan.video.remove();
    scan = null;
    show($('scan-box'), false);
    $('in-scan').setAttribute('aria-expanded', 'false');
    $('in-scan').textContent = 'Scan a QR code';
  }

  const CAMERA_OFF_HERE = 'This copy of the page cannot use the camera. Use "QR code from a photo" instead: a photo or screenshot of their code works.';
  const CAMERA_REFUSED = 'The camera was not allowed here. Use "QR code from a photo" instead, or allow the camera for this page in your browser and try again.';
  const CAMERA_UNAVAILABLE = 'No camera could be opened here. Use "QR code from a photo" instead: a photo or screenshot of their code works.';
  async function startScan() {
    if (scan) return stopScan();
    const media = win.navigator.mediaDevices;
    if (!media || typeof media.getUserMedia !== 'function') {
      return toast(CAMERA_UNAVAILABLE);
    }
    // A site can switch the camera off for a page with its Permissions-Policy header. The browser then
    // refuses at once, with no question to the person, so "allow it" would be wrong advice. Where the
    // browser can say so in advance (Chromium), say it plainly and point to the photo route.
    const policy = /** @type {any} */ (doc).permissionsPolicy || /** @type {any} */ (doc).featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function' && !policy.allowsFeature('camera')) {
      return toast(CAMERA_OFF_HERE);
    }
    /** @type {MediaStream} */
    let stream;
    try {
      stream = await media.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    } catch (e) {
      return toast(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? CAMERA_REFUSED : CAMERA_UNAVAILABLE);
    }
    if (!open('view-paste') || scan) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    const video = doc.createElement('video');
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-label', 'Camera view');
    video.srcObject = stream;
    $('scan-view').textContent = '';
    $('scan-view').appendChild(video);
    $('scan-hint').textContent = 'Hold the QR code in front of the camera.';
    show($('scan-box'));
    $('in-scan').setAttribute('aria-expanded', 'true');
    $('in-scan').textContent = 'Stop the camera';
    scan = { stream, video, timer: 0, stopAt: Date.now() + SCAN_TIMEOUT_MS, attachedAt: Date.now() };
    // Not waited for: where the view never starts, play() never settles either, and the loop below
    // (which attaches the camera again) would never begin.
    video.play().catch(() => {});
    let reading = false;
    let frames = 0;
    scan.timer = win.setInterval(async () => {
      if (!scan || reading || busy) return;
      if (Date.now() > scan.stopAt) {
        stopScan();
        return toast('The camera was closed. Press "Scan a QR code" to try again.');
      }
      if (video.readyState < 2 || !video.videoWidth) {
        // No picture yet. Some browsers (seen in WebKit on Linux) now and then never start showing a
        // camera that was attached the moment it opened; attaching it again does start it.
        if (Date.now() - scan.attachedAt > SCAN_REATTACH_MS) {
          scan.attachedAt = Date.now();
          video.srcObject = null;
          video.srcObject = stream;
          video.play().catch(() => {});
        }
        return;
      }
      reading = true;
      try {
        const side = Math.max(video.videoWidth, video.videoHeight, 1);
        // Alternate between two sizes: a code missed at one is often read at the other.
        const text = readQr(video, video.videoWidth, video.videoHeight, Math.min(1, ((frames++ % 2 ? 700 : 1000) / side)), false);
        if (!text) return;
        try {
          await core.parseIncoming(text);
        } catch (e) {
          // Some other QR code, or one read badly: say so and keep looking.
          $('scan-hint').textContent = 'That is not a check QR code. Show the one from their page.';
          return;
        }
        stopScan();
        await incoming(text);
      } finally {
        reading = false;
      }
    }, 250);
  }
  $('in-scan').addEventListener('click', startScan);
  $('scan-stop').addEventListener('click', stopScan);
  win.addEventListener('pagehide', stopScan);

  /* ------------------------------------------------------- result */

  /** @param {import('./core.js').Result} result */
  async function showResult(result) {
    state.result = result;
    if (state.role === 'initiator' && state.session) unmarkStarted(state.session.runId);
    state.checkCode = await must(state.session).checkCode();
    state.finishedAt = new Date();
    $('check-code').textContent = state.checkCode;
    const el = $('result-value');
    el.textContent = result === 'same' ? 'Same' : 'Different';
    el.className = 'result ' + result;
    $('result-explain').textContent = result === 'same' ? 'You both entered the same buyer.' : 'You entered different buyers. Nothing else was revealed.';
    show($('codes-ok'), false);
    show($('codes-warn'), false);
    const st = ledger.status(state.dealRef);
    const canRetry = state.role === 'initiator' && st.storageAvailable && !st.refused;
    show($('retry'), canRetry);
    $('done-text').textContent = canRetry
      ? 'Made a typo? Agree it with them, then press Try again. You get one more try.'
      : state.role === 'responder' && !st.refused
        ? 'Made a typo? The person who started can press Try again.'
        : 'This check is finished.';
    refreshDetails();
    win.requestAnimationFrame(() => el.focus());
  }

  $('codes-match').addEventListener('click', () => {
    show($('codes-ok'));
    show($('codes-warn'), false);
  });
  $('codes-differ').addEventListener('click', () => {
    show($('codes-warn'));
    show($('codes-ok'), false);
  });

  $('retry').addEventListener('click', () => {
    endSession();
    const ref = state.dealRef;
    const mode = state.mode;
    state = fresh();
    state.dealRef = ref;
    state.mode = mode;
    state.retryAgreed = true;
    startCheck({ retry: true });
  });
  $('new-check').addEventListener('click', goHome);

  /** A failure that ends the run: one sentence and one button. @param {any} e */
  function stopWith(e) {
    endSession();
    const text = e && e.code === 'limit' ? e.message : 'This check stopped without a result. Start a new check together.';
    views(['view-paste']);
    pasteError(text, 'Start a new check', goHome);
  }

  /* ------------------------------------------------------- details */

  $('opening-download').addEventListener('click', () => {
    download(`dealcleared-proof-PRIVATE-${fileSafe(state.dealRef)}.txt`, core.formatOpening(must(state.commitment)));
  });

  $('record-download').addEventListener('click', () => {
    const lines = [
      'DEALCLEARED-RECORD-V1',
      `deal: ${state.dealRef}`,
      `run: ${state.session ? state.session.runId : ''}`,
      `role: ${state.role === 'initiator' ? 'started the check' : 'received the check'}`,
      `result: ${state.result === 'same' ? 'Same' : 'Different'}`,
      `check code: ${state.checkCode}`,
      `my fingerprint: ${must(state.commitment).line}`,
      `their fingerprint: ${state.theirCommitment}`,
      `finished: ${must(state.finishedAt).toISOString()}`,
      `tool: DealCleared Match ${core.TOOL_VERSION}, wasm-themis ${THEMIS_VERSION}, wasm sha256 ${must(themis).wasmSha256}`,
      '',
    ];
    download(`dealcleared-record-${fileSafe(state.dealRef)}.txt`, lines.join('\n'));
  });

  async function showSchema() {
    $('schema-title').textContent = schema.title;
    $('schema-fp').textContent = await core.schemaFingerprint(schema);
    if (!$('schema-json').value) $('schema-json').value = JSON.stringify(core.DEFAULT_SCHEMA, null, 2);
  }
  $('schema-apply').addEventListener('click', () => {
    try {
      if ($('schema-json').value.length > 64 * 1024) throw new Error('That list is too large.');
      schema = core.parseSchema($('schema-json').value);
      $('schema-error').textContent = '';
      show($('schema-error'), false);
      showSchema();
      toast('List loaded.');
    } catch (e) {
      $('schema-error').textContent = e.message;
      show($('schema-error'));
    }
  });

  $('verify-file').addEventListener('change', () => {
    const f = $('verify-file').files[0];
    if (!f) return;
    if (f.size > 64 * 1024) {
      $('verify-result').textContent = 'That file is too large to be a proof file.';
      return;
    }
    const reader = new win.FileReader();
    reader.onload = () => {
      $('verify-opening').value = String(reader.result);
    };
    reader.readAsText(f);
  });

  $('verify-run').addEventListener('click', async () => {
    const out = $('verify-result');
    out.className = '';
    try {
      const r = await core.verifyOpening($('verify-commit').value, $('verify-opening').value);
      if (r.valid) {
        out.className = 'ok-text';
        out.textContent = `Valid. For check ${core.displayDealRef(must(r.dealRef))}, this fingerprint was sealed over: ${core.describeSecret(must(r.secret))}`;
      } else {
        out.className = 'error';
        out.textContent = 'Not valid. ' + r.reason;
      }
    } catch (e) {
      out.className = 'error';
      out.textContent = e.message;
    }
  });

  /* ---------------------------------------------------------- cancel */

  /** A check that would be lost: an entry is sealed and the result has not been reached. */
  const inProgress = () => !!state.commitment && !state.result;
  /** Leaving would lose something: a check in progress, or a buyer typed or chosen but not yet sealed. */
  const wouldLose = () =>
    inProgress() || (!!state.role && !state.result && (!!state.canonical || !!$('domain').value.trim() || ((open('view-entry') || open('view-confirm')) && state.mode === 'fields')));
  win.addEventListener('beforeunload', (e) => {
    if (wouldLose()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  $('reset').addEventListener('click', () => {
    if (inProgress() && !win.confirm('Stop this check? The other person will have to start again too.')) return;
    for (const id of ['verify-commit', 'verify-opening', 'verify-file']) $(id).value = '';
    $('verify-result').textContent = '';
    goHome();
  });

  $('go-start').addEventListener('click', () => startCheck());
  $('go-receive').addEventListener('click', receiveCheck);

  /* ------------------------------------------------- opened from a link */

  /** @type {{m: Parsed|null, text: string}|null} what a link brought, waiting for the person's press */
  let pendingLink = null;

  /**
   * Take a message out of the address bar: read "#m=…", then remove it from the address bar and
   * from this history entry at once. Nothing is fetched: the part after "#" never leaves the browser.
   * @returns {string|null} the fragment's message part, or null when the address carries none
   */
  function takeFragment() {
    const h = String(win.location.hash || '');
    if (!h.startsWith('#m=')) return null;
    win.history.replaceState(null, '', win.location.pathname + win.location.search);
    return h.slice(0, core.FRAGMENT_MAX_CHARS + 4);
  }

  /**
   * Show what a link (or a new invite arriving at a finished check) brought, and wait for a press.
   * Nothing on the page is changed until then.
   * @param {Parsed|null} m null when the link could not be read
   * @param {string} [text] the message as text, for "Copy the message"
   */
  function offerLink(m, text = '') {
    if (m && isOwnInvite(m)) {
      pendingLink = null;
      $('h-link').textContent = 'This is your own invite';
      $('link-text').textContent = 'You started this check in this browser. ' + OWN_INVITE.replace(/^This is your own invite\. /, '');
      show($('link-use'), false);
      show($('link-copy'), false);
      $('link-dismiss').textContent = 'Close';
      show($('view-link'));
      $('h-link').focus();
      return;
    }
    pendingLink = { m, text };
    const invite = !!m && m.step === 1;
    $('h-link').textContent = !m ? 'This link is not complete' : invite ? 'You have received a check' : 'This message belongs to a check you already have open';
    $('link-text').textContent = !m
      ? 'It could not be read as a check message. Ask them to send it again.'
      : invite
        ? `Someone sent you the invite for check ${core.displayDealRef(m.dealRef)}.` + (state.role ? ' Opening it closes the finished check on this page.' : '')
        : `It is step ${m.step} of 4 of check ${core.displayDealRef(m.dealRef)}. Copy it here, go back to the tab or window where that check is open, and paste it there. If you closed that page, ask them to start a new check.`;
    show($('link-use'), invite);
    show($('link-copy'), !!m && !invite);
    $('link-dismiss').textContent = invite ? 'Not now' : 'Close';
    show($('view-link'));
    $('h-link').focus();
  }

  /** The address bar brought a message: at page load, or later while the page is open. */
  async function fromAddressBar() {
    const frag = takeFragment();
    if (frag === null) return;
    if (!themis) return;
    // A check is waiting for a message on this page: treat the link exactly like a paste.
    if (open('view-paste') || open('view-entry') || open('view-confirm')) return incoming(frag);
    await offerFragment(frag);
  }

  /** Read a "#m=…" fragment strictly and show the link card for it. @param {string} frag */
  async function offerFragment(frag) {
    try {
      const text = await core.messageFromFragment(frag.slice(3));
      offerLink(await core.parseChatMessage(text), text);
    } catch (e) {
      offerLink(null);
    }
  }

  $('link-use').addEventListener('click', () => {
    const p = pendingLink;
    pendingLink = null;
    show($('view-link'), false);
    if (!p || !p.m || p.m.step !== 1) return;
    receiveCheck();
    receivedInvite(p.m);
  });
  $('link-copy').addEventListener('click', async () => {
    const ok = !!pendingLink && (await copyText(pendingLink.text));
    toast(ok ? 'Copied. Now paste it into the page where your check is open.' : 'Could not copy it. Go back to your check and use their link or message there.');
  });
  $('link-dismiss').addEventListener('click', () => {
    pendingLink = null;
    show($('view-link'), false);
    if (open('view-home')) $('go-start').focus();
  });
  win.addEventListener('hashchange', fromAddressBar);

  /* ---------------------------------------------------------- boot */

  // Read the address bar before anything else, so a message never stays in it.
  const bootFragment = takeFragment();
  for (const b of [$('go-start'), $('go-receive'), $('link-use')]) b.disabled = true;
  views(['view-home']);
  refreshDetails();
  showSchema();
  (async () => {
    const status = $('lib-status');
    try {
      const b64 = $('libthemis-wasm').textContent.replace(/\s+/g, '');
      const bin = win.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      themis = await loadThemis(bytes);
      status.textContent = 'Ready. Works offline. Nothing you type leaves this page.';
      status.title = `Themis Secure Comparator (wasm-themis ${themis.version}) loaded, SHA-256 checked.`;
      status.className = 'status ok';
      for (const b of [$('go-start'), $('go-receive'), $('link-use')]) b.disabled = false;
      if (bootFragment !== null) {
        await offerFragment(bootFragment);
      } else {
        $('go-start').focus();
      }
    } catch (e) {
      status.textContent = 'Cannot start: ' + (e.message || String(e));
      status.className = 'status bad';
    }
  })();
}

module.exports = { start, LINK_BASE };
