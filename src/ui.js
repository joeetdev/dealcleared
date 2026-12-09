// @ts-check
'use strict';
/**
 * Browser user interface: one message at a time.
 *
 *   Start a check:          type the buyer, confirm, send the invite (1), paste their reply (2),
 *                           send message 3, paste message 4, see the result.
 *   I have received a check: paste the invite (1), type the buyer, confirm, send the reply (2),
 *                           paste message 3, see the result, send message 4.
 *
 * The deal reference is generated here from random words (core.generateDealRef), never typed. The
 * sealed fingerprints travel inside messages 1 and 2. All state lives in memory in this page. Only
 * the run counter (deal references and times, never an entry) is written to localStorage.
 * Every way of sending hands text to an app the person chooses; the page itself sends nothing.
 */

const core = require('./core.js');
const { loadThemis, THEMIS_VERSION } = require('./themis.js');
const { encodeQr, qrPath } = require('./qr.js');

/**
 * @typedef {import('./core.js').Role} Role
 * @typedef {Awaited<ReturnType<typeof core.parseChatMessage>>} Parsed
 */

/** The address a "Share as link" link opens. The message rides after "#", which is never sent. */
const LINK_BASE = 'https://dealcleared.com/match#m=';
const SVG_NS = 'http://www.w3.org/2000/svg';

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

/** @param {string} s */
function toB64Url(s) {
  return core.toBase64Url(new TextEncoder().encode(s));
}

/** @param {string} s */
function fromB64Url(s) {
  return new TextDecoder('utf-8', { fatal: true }).decode(core.fromBase64Url(s));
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
  const VIEWS = ['view-home', 'view-entry', 'view-confirm', 'view-result', 'view-send', 'view-paste', 'view-done', 'link-confirm'];
  /** Show exactly these views, in page order. @param {string[]} ids */
  const views = (ids) => {
    for (const id of VIEWS) show($(id), ids.includes(id));
  };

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
      /** @type {Parsed|null} the invite a receiver pasted, waiting for the entry */
      invite: /** @type {Parsed|null} */ (null),
      /** @type {import('./core.js').Session|null} */
      session: /** @type {import('./core.js').Session|null} */ (null),
      /** the step of the next message this side expects to paste */
      expect: 0,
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
    show(t);
    t.classList.remove('in');
    void t.offsetWidth;
    t.classList.add('in');
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => show(t, false), 2200);
  }

  /** @param {number} step 0 hides the bar @param {string} [text] */
  function progress(step, text) {
    show($('progress'), step > 0);
    $('progress-fill').style.width = `${(step / 4) * 100}%`;
    $('progress-text').textContent = step > 0 ? `Step ${step} of 4${text ? ': ' + text : ''}` : '';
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
    const ta = $('out-msg');
    const old = ta.value;
    ta.value = text;
    ta.focus();
    ta.select();
    let ok;
    try {
      ok = doc.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    ta.value = old;
    return ok;
  }

  /** @param {string} s */
  function fileSafe(s) {
    return s.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
  }

  const shown = () => core.displayDealRef(state.dealRef);

  function refreshDetails() {
    $('d-ref').textContent = state.dealRef ? shown() : 'none yet';
    $('my-commit').textContent = state.commitment ? state.commitment.line : 'none yet';
    $('their-commit').textContent = state.theirCommitment || 'none yet';
    $('opening-download').disabled = !state.commitment;
    $('record-download').disabled = !state.result;
    $('use-list').disabled = !!state.role;
  }

  /* ----------------------------------------------------- the two paths */

  function goHome() {
    if (state.session) state.session._destroy();
    state = fresh();
    wipeInputs();
    views(['view-home']);
    progress(0);
    show($('reset'), false);
    refreshDetails();
    $('go-start').focus();
  }

  function wipeInputs() {
    for (const id of ['domain', 'out-msg', 'in-msg', 'in-file', 'in-scan']) $(id).value = '';
    $('fields-selects').textContent = '';
    for (const id of ['readback-value', 'readback-note', 'result-value', 'result-explain', 'check-code', 'entry-error', 'done-text']) $(id).textContent = '';
    for (const id of ['entry-error', 'readback-note', 'in-error-box', 'codes-ok', 'codes-warn', 'out-qr-box', 'entry-note']) show($(id), false);
    $('out-qr-svg').textContent = '';
    $('out-qr').setAttribute('aria-expanded', 'false');
  }

  /** Start a check with a fresh random reference. @param {{retry?: boolean}} [o] */
  async function startCheck(o = {}) {
    if (!o.retry) {
      const keepMode = $('use-list').checked;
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
    progress(1, 'enter the buyer');
    refreshDetails();
    (state.mode === 'domain' ? $('domain') : $('view-entry')).focus();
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
      if (a.dropped) {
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
    if (e.key === 'Enter') $('entry-check').click();
  });
  $('entry-change').addEventListener('click', () => {
    state.canonical = null;
    views(['view-entry']);
    $('domain').focus();
  });

  $('entry-confirm').addEventListener('click', async () => {
    try {
      await afterEntry();
    } catch (e) {
      stopWith(e);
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
    1: ['Send the invite', 'Send this to the other person. Paste their reply below.', 'Copy invite'],
    2: ['Send your reply', 'Send this back to them. Then paste their next message below.', 'Copy reply'],
    3: ['Send this back', 'Send this to them. Then paste their last message below.', 'Copy message'],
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
    show($('out-share'), typeof win.navigator.share === 'function');
    // A link opens a new page, so it suits the invite only: later steps belong to the page already open.
    show($('out-link'), step === 1);
    show($('out-qr-box'), false);
    $('out-qr-svg').textContent = '';
    $('out-qr').setAttribute('aria-expanded', 'false');
    if (step === 4) {
      views(['view-result', 'view-send', 'view-done']);
      progress(4, 'send the last message');
    } else {
      askPaste();
      views(['view-send', 'view-paste']);
      progress(step, step === 1 ? 'send the invite' : step === 2 ? 'send your reply' : 'send this back');
    }
    win.requestAnimationFrame(() => $('out-copy').focus());
  }

  const mailBody = () =>
    'Here is my DealCleared check message. Open dealcleared.com/match' +
    (state.outStep === 1 ? ', choose "I have received a check"' : ' in the check you have open') +
    ' and paste everything below.\n\n' +
    state.outgoing +
    '\n';

  /** The mailto: address for the current message (also read by the tests). */
  const mailto = () =>
    'mailto:?subject=' + encodeURIComponent('DealCleared check: your turn') + '&body=' + encodeURIComponent(mailBody());

  /** The share link for the current message: the message rides in the fragment only. */
  const shareLink = () => LINK_BASE + toB64Url(state.outgoing);

  $('out-copy').addEventListener('click', async () => {
    const ok = await copyText(state.outgoing);
    const b = $('out-copy');
    const old = b.textContent;
    b.textContent = ok ? 'Copied' : 'Select it and copy';
    b.classList.toggle('done', ok);
    toast(ok ? 'Copied. Paste it into your chat or email.' : 'Select the message above and copy it.');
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
    $('out-email').dataset.mailto = mailto();
    openUrl(mailto());
  });

  $('out-link').addEventListener('click', async () => {
    const ok = await copyText(shareLink());
    toast(ok ? 'Link copied. It opens this check on their side.' : 'Could not copy the link. Use Copy instead.');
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
    const p = qrPath(encodeQr(state.outgoing, { ecl: 'L' }));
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
    show(box);
    $('out-qr').setAttribute('aria-expanded', 'true');
  });

  $('out-file').addEventListener('click', () => {
    download(`dealcleared-${fileSafe(state.dealRef)}-step${state.outStep}.txt`, state.outgoing + '\n');
    toast('File saved. Send it to them. They can drop it onto their page.');
  });

  /* ------------------------------------------------------- receiving */

  const PASTE_COPY = {
    1: ['Paste the invite', 'Paste the whole message they sent you.'],
    2: ['Paste their reply', 'When they reply, paste their whole message here.'],
    3: ['Paste their next message', 'When it arrives, paste their whole message here.'],
    4: ['Paste their last message', 'Paste it to see the result.'],
  };

  function askPaste() {
    const [label, hint] = PASTE_COPY[/** @type {1|2|3|4} */ (state.expect)];
    $('in-label').textContent = label;
    $('in-hint').textContent = hint;
    $('in-msg').value = '';
    show($('in-error-box'), false);
    if (state.expect === 1) {
      views(['view-paste']);
      progress(1, 'paste the invite');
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
    if ($('view-paste').hidden) views(['view-paste']);
  }

  const clearPaste = () => {
    $('in-msg').value = '';
    show($('in-error-box'), false);
    $('in-msg').focus();
  };

  let busy = false;
  /** Read what is in the paste box and move the check on. */
  async function submitPaste() {
    if (busy) return;
    const text = $('in-msg').value;
    if (!text.trim()) {
      $('in-msg').focus();
      return toast('Paste their message into the box first.');
    }
    busy = true;
    try {
      await handleMessage(text);
    } finally {
      busy = false;
    }
  }

  /** @param {string} text */
  async function handleMessage(text) {
    /** @type {Parsed} */
    let m;
    try {
      m = await core.parseChatMessage(text);
    } catch (e) {
      return pasteError(e.message, 'Clear and paste again', clearPaste);
    }
    show($('in-error-box'), false);
    if (state.role === 'responder' && state.expect === 1) return receivedInvite(m);
    const s = state.session;
    if (!s) return pasteError('There is no check open on this page. Press Cancel and start again.', 'Back to start', goHome);
    // A new invite in the middle of a check.
    if (m.step === 1 && m.runId !== s.runId) {
      if (state.role === 'initiator' && state.expect === 2) {
        return pasteError('You both started a check. Only one of you should.', 'Use their check instead', () => switchToTheirs(m));
      }
      return pasteError('This is a new check from them.', 'Open the new check', () => {
        receiveCheck();
        receivedInvite(m);
      });
    }
    if (m.dealRef !== state.dealRef) {
      return pasteError(`This message is for another check (${core.displayDealRef(m.dealRef)}). Paste the message for ${shown()}.`, 'Clear and paste again', clearPaste);
    }
    if (core.STEP_SENDER[m.step] === state.role) {
      return pasteError('That is your own message. Send it to them, then paste what they send back.', 'Clear and paste again', clearPaste);
    }
    if (m.step < state.expect) return pasteError('You have already used that message. Paste their newest one.', 'Clear and paste again', clearPaste);
    if (m.step > state.expect) return pasteError('That message is from a later step. Paste the one they sent before it.', 'Clear and paste again', clearPaste);
    if (m.step === 2) {
      const theirs = must(m.commitment);
      if (theirs.commitment === must(state.commitment).commitment) return pasteError('That is your own message. Paste what they sent.', 'Clear and paste again', clearPaste);
      state.theirCommitment = core.formatCommitment(theirs.dealRef, theirs.commitment);
    }
    let r;
    try {
      r = await s.receive(m.block, hooks);
    } catch (e) {
      if (s.state !== 'failed' && e instanceof core.MatchError) return pasteError(e.message, 'Clear and paste again', clearPaste);
      return stopWith(e);
    }
    refreshDetails();
    if (r.result) await showResult(r.result);
    if (r.outgoing) {
      state.expect = m.step + 2;
      sendMessage(core.formatChatMessage({ block: r.outgoing }), m.step + 1);
    } else if (state.role === 'initiator') {
      views(['view-result', 'view-done']);
      progress(4, 'done');
    }
  }

  /** @param {Parsed} m */
  function receivedInvite(m) {
    if (m.step !== 1) {
      return pasteError('This is not an invite. Paste the first message they sent, or start a check yourself.', 'Clear and paste again', clearPaste);
    }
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
    if (state.session) state.session._destroy();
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
  // Auto-advance when a whole message has been pasted.
  $('in-msg').addEventListener('input', () => {
    if (/chk=[0-9a-f]{8}\s*$/.test($('in-msg').value)) submitPaste();
  });

  $('in-clipboard').addEventListener('click', async () => {
    try {
      const text = await win.navigator.clipboard.readText();
      if (!text) return toast('The clipboard is empty. Copy their message first.');
      $('in-msg').value = text;
      submitPaste();
    } catch (e) {
      toast('The browser did not allow reading the clipboard. Paste into the box instead.');
    }
  });

  /** @param {File} f */
  function readFile(f) {
    if (f.size > 16 * 1024) return pasteError('That file is too large to be a check message.', 'OK', clearPaste);
    const reader = new win.FileReader();
    reader.onload = () => {
      $('in-msg').value = String(reader.result);
      submitPaste();
    };
    reader.readAsText(f);
  }
  $('in-file').addEventListener('change', () => {
    const f = $('in-file').files[0];
    if (f) readFile(f);
    $('in-file').value = '';
  });
  const drop = $('drop');
  drop.addEventListener('dragover', (/** @type {DragEvent} */ e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (/** @type {DragEvent} */ e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f) readFile(f);
  });

  // Scanning a QR code from a photo, only where the browser can do it on the device.
  const Detector = /** @type {any} */ (win).BarcodeDetector;
  show($('in-scan-label'), typeof Detector === 'function');
  $('in-scan').addEventListener('change', async () => {
    const f = $('in-scan').files[0];
    $('in-scan').value = '';
    if (!f) return;
    try {
      const codes = await new Detector({ formats: ['qr_code'] }).detect(await win.createImageBitmap(f));
      if (!codes.length) return toast('No QR code found in that photo. Try again closer.');
      $('in-msg').value = codes[0].rawValue;
      submitPaste();
    } catch (e) {
      toast('Could not read a QR code here. Paste the message instead.');
    }
  });

  /* ------------------------------------------------------- result */

  /** @param {import('./core.js').Result} result */
  async function showResult(result) {
    state.result = result;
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
    if (state.session) state.session._destroy();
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
    if (state.session) state.session._destroy();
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

  const inProgress = () => !!state.commitment && !state.result;
  win.addEventListener('beforeunload', (e) => {
    if (inProgress()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  $('reset').addEventListener('click', () => {
    if (state.session && !state.result && !win.confirm('Stop this check? The other person will have to start again too.')) return;
    for (const id of ['verify-commit', 'verify-opening', 'verify-file']) $(id).value = '';
    $('verify-result').textContent = '';
    goHome();
  });

  $('go-start').addEventListener('click', () => startCheck());
  $('go-receive').addEventListener('click', receiveCheck);

  /* ------------------------------------------------- opened from a link */

  /** @type {string|null} */
  let linked = null;
  {
    const h = String(win.location.hash || '');
    if (h.startsWith('#m=')) {
      try {
        linked = fromB64Url(h.slice(3));
      } catch (e) {
        linked = null;
      }
      // Take the message out of the address bar and history at once.
      win.history.replaceState(null, '', win.location.pathname + win.location.search);
    }
  }
  $('link-use').addEventListener('click', () => {
    const text = linked;
    linked = null;
    receiveCheck();
    $('in-msg').value = text || '';
    submitPaste();
  });
  $('link-dismiss').addEventListener('click', () => {
    linked = null;
    goHome();
  });

  /* ---------------------------------------------------------- boot */

  for (const b of [$('go-start'), $('go-receive'), $('link-use')]) b.disabled = true;
  views(linked ? ['link-confirm'] : ['view-home']);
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
      if (!linked) $('go-start').focus();
    } catch (e) {
      status.textContent = 'Cannot start: ' + (e.message || String(e));
      status.className = 'status bad';
    }
  })();
}

module.exports = { start, LINK_BASE };
