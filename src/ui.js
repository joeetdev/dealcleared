// @ts-check
'use strict';
/**
 * Browser user interface. All state lives in memory in this page. Only the run counter
 * (deal references and times, never secrets) is written to localStorage.
 */

const core = require('./core.js');
const { loadThemis, THEMIS_VERSION } = require('./themis.js');
const { ManualTransport, runOverTransport } = require('./transport.js');

/**
 * @typedef {import('./core.js').Role} Role
 * @typedef {{
 *   dealRef: string,
 *   role: Role,
 *   mode: string,
 *   schema: import('./core.js').Schema,
 *   canonical: string|null,
 *   readback: string,
 *   readbackNote: string,
 *   checkCode: string|null,
 *   commitment: import('./core.js').Commitment|null,
 *   theirCommitment: string|null,
 *   session: import('./core.js').Session|null,
 *   transport: ManualTransport|null,
 *   result: import('./core.js').Result|null,
 *   finishedAt: Date|null
 * }} UiState
 */

/**
 * A value the page flow guarantees is set by now (for example, the commitment after sealing).
 * @template T
 * @param {T|null|undefined} v
 * @returns {T}
 */
function must(v) {
  if (v == null) throw new Error('Internal error: a step was skipped. Please start over.');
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
  /** @type {(id: string, msg?: string) => void} */
  const setError = (id, msg) => {
    const el = $(id);
    el.textContent = msg || '';
    show(el, !!msg);
  };
  /** @type {(name: string) => string|null} */
  const radio = (name) => {
    const el = /** @type {HTMLInputElement|null} */ (doc.querySelector(`input[name="${name}"]:checked`));
    return el ? el.value : null;
  };

  const ledger = new core.RunLedger();
  /** @type {import('./themis.js').Themis|null} */
  let themis = null;
  let state = freshState();

  /** @returns {UiState} */
  function freshState() {
    return {
      dealRef: '',
      role: 'initiator', // always chosen again in step 1 before it is used
      mode: 'domain',
      schema: core.parseSchema(core.DEFAULT_SCHEMA),
      canonical: null,
      readback: '',
      readbackNote: '',
      checkCode: null,
      commitment: null,
      theirCommitment: null,
      session: null,
      transport: null,
      result: null,
      finishedAt: null,
    };
  }

  /* ------------------------------------------------------------ helpers */

  /** @param {string} filename @param {string} text */
  function download(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = win.URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url; // offline-ok: blob: URL of a file created in this page, for a local download
    a.download = filename;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 10000);
  }

  /** @param {string} textareaId @param {HTMLButtonElement} button */
  async function copyFrom(textareaId, button) {
    const ta = $(textareaId);
    let ok = false;
    try {
      if (win.navigator.clipboard && win.navigator.clipboard.writeText) {
        await win.navigator.clipboard.writeText(ta.value);
        ok = true;
      }
    } catch (e) {
      ok = false;
    }
    if (!ok) {
      ta.focus();
      ta.select();
      try {
        ok = doc.execCommand('copy');
      } catch (e) {
        ok = false;
      }
    }
    const old = button.textContent;
    button.textContent = ok ? 'Copied' : 'Select and copy';
    win.setTimeout(() => {
      button.textContent = old;
    }, 1500);
  }

  /** @param {string} s */
  function fileSafe(s) {
    return s.replace(/[^A-Za-z0-9_-]/g, '_');
  }

  /** @param {string} id @param {boolean} locked */
  function lockSection(id, locked) {
    for (const el of $(id).querySelectorAll('input, select, textarea, button')) {
      if (el.id === 'reset') continue;
      if (locked) {
        el.dataset.wasDisabled = el.disabled ? '1' : '';
        el.disabled = true;
      } else {
        el.disabled = el.dataset.wasDisabled === '1';
      }
    }
  }

  /* ------------------------------------------------------- 1: the deal */

  $('deal-next').addEventListener('click', () => {
    const d = core.normaliseDealRef($('deal-ref').value);
    if (!d.ok) return setError('deal-error', d.error);
    const role = radio('role');
    if (!role) return setError('deal-error', 'Choose who starts. Agree this with the other side in the chat.');
    const mode = radio('mode') || 'domain';
    const used = ledger.status(d.value);
    if (used.refused) {
      return setError(
        'deal-error',
        `Deal ${d.value} has already been checked ${used.runs} times in this browser, which is the limit (one check and one agreed retry). Agree a new deal reference only if this is genuinely a different deal.`
      );
    }
    setError('deal-error', '');
    state.dealRef = d.value;
    state.role = role === 'responder' ? 'responder' : 'initiator';
    state.mode = mode;
    $('deal-ref').value = d.value;
    lockSection('sec-deal', true);
    show($('entry-domain'), mode === 'domain');
    show($('entry-fields'), mode === 'fields');
    if (mode === 'fields') renderFields();
    show($('sec-entry'));
    show($('sec-reset'));
    (mode === 'domain' ? $('domain-1') : $('sec-entry')).focus();
  });

  /* ------------------------------------------------------ 2: the entry */

  async function renderFields() {
    const box = $('fields-selects');
    box.textContent = '';
    for (const f of state.schema.fields) {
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
      sel.addEventListener('change', hideReadback);
      box.appendChild(label);
      box.appendChild(sel);
    }
    $('schema-title').textContent = state.schema.title;
    $('schema-fp').textContent = await core.schemaFingerprint(state.schema);
    if (!$('schema-json').value) $('schema-json').value = JSON.stringify(core.DEFAULT_SCHEMA, null, 2);
  }

  $('schema-apply').addEventListener('click', () => {
    try {
      state.schema = core.parseSchema($('schema-json').value);
      setError('schema-error', '');
      hideReadback();
      renderFields();
    } catch (e) {
      setError('schema-error', e.message);
    }
  });

  function hideReadback() {
    show($('readback'), false);
    $('readback-ok').checked = false;
    $('entry-seal').disabled = true;
    state.canonical = null;
  }
  for (const id of ['domain-1', 'domain-2']) $(id).addEventListener('input', hideReadback);
  $('readback-ok').addEventListener('change', () => {
    $('entry-seal').disabled = !$('readback-ok').checked;
  });

  $('entry-check').addEventListener('click', async () => {
    hideReadback();
    if (state.mode === 'domain') {
      const a = core.normaliseDomain($('domain-1').value);
      if (!a.ok) return setError('entry-error', a.error);
      const b = core.normaliseDomain($('domain-2').value);
      if (!b.ok) return setError('entry-error', 'Second entry: ' + b.error);
      if (a.value !== b.value) return setError('entry-error', 'The two entries do not match. Please type the domain carefully in both boxes.');
      state.canonical = core.domainSecret(a.value);
      state.readback = core.displayDomain(a);
      const notes = [];
      if (a.dropped) {
        notes.push(
          `We ignored "${a.dropped}": only ${a.value} is compared. If ${a.value} is a shared site (a social network, marketplace, listings site or webmail), ` +
            `every buyer on it would count as the Same. In that case, start over and enter the buyer's own website instead.`
        );
      }
      if (a.international) {
        notes.push(
          `This is an international domain name. It is shown as ${a.unicode} and compared in its standard form, ${a.value}. ` +
            'Letters from other alphabets can look identical (for example Latin "a" and Cyrillic "а"), so check carefully that this is the address you mean. Do not post it in the chat.'
        );
      }
      state.readbackNote = notes.join(' ');
    } else {
      /** @type {Record<string, string>} */
      const values = {};
      for (const sel of $('fields-selects').querySelectorAll('select')) values[sel.dataset.field] = sel.value;
      const r = await core.normaliseFields(state.schema, values);
      if (!r.ok) return setError('entry-error', r.error);
      state.canonical = r.value;
      state.readback = r.readback;
      state.readbackNote = '';
    }
    setError('entry-error', '');
    $('readback-value').textContent = state.readback;
    $('readback-deal').textContent = state.dealRef;
    $('readback-note').textContent = state.readbackNote;
    $('readback-note').className = state.mode === 'domain' && /We ignored/.test(state.readbackNote) ? 'note warn' : 'note';
    show($('readback-note'), !!state.readbackNote);
    show($('readback'));
    $('readback-ok').focus();
  });

  $('entry-seal').addEventListener('click', async () => {
    if (!state.canonical || !$('readback-ok').checked) return;
    state.commitment = await core.createCommitment(state.dealRef, state.canonical);
    $('my-commit').value = must(state.commitment).line;
    // The typed entry is no longer needed; the read-back still shows what is being checked.
    $('domain-1').value = '';
    $('domain-2').value = '';
    lockSection('sec-entry', true);
    show($('sec-seal'));
    $('my-commit').focus();
  });

  /* ------------------------------------------------- 3: fingerprints */

  $('my-commit-copy').addEventListener('click', (/** @type {MouseEvent} */ e) => copyFrom('my-commit', /** @type {HTMLButtonElement} */ (e.currentTarget)));
  $('opening-download').addEventListener('click', () => {
    download(`dealcleared-proof-PRIVATE-${fileSafe(state.dealRef)}.txt`, core.formatOpening(must(state.commitment)));
    $('opening-saved').disabled = false;
  });

  $('seal-next').addEventListener('click', () => {
    if (!$('opening-saved').checked) return setError('seal-error', 'Download your proof file first, keep it somewhere safe, and tick the box to confirm.');
    let theirs;
    try {
      theirs = core.parseCommitment($('their-commit').value);
    } catch (e) {
      return setError('seal-error', e.message);
    }
    if (theirs.dealRef !== state.dealRef) {
      return setError(
        'seal-error',
        `That fingerprint is for deal ${theirs.dealRef}, but you are checking deal ${state.dealRef}. Agree one reference in the chat; whoever typed it differently presses "Start over" and seals again.`
      );
    }
    if (theirs.commitment === must(state.commitment).commitment) {
      return setError('seal-error', 'That is your own fingerprint. Paste the one the other side posted.');
    }
    setError('seal-error', '');
    state.theirCommitment = core.formatCommitment(theirs.dealRef, theirs.commitment);
    $('their-commit').value = state.theirCommitment;
    lockSection('sec-seal', true);
    $('my-commit-copy').disabled = false;
    $('opening-download').disabled = false;
    showCompare();
  });

  /* ---------------------------------------------------- 4: compare */

  function refreshLimit() {
    const st = ledger.status(state.dealRef);
    let text;
    if (!st.storageAvailable) {
      text = 'This browser is not letting the page remember earlier checks, so the one-check limit cannot be tracked here. Please keep to it yourselves.';
    } else if (st.runs === 0) {
      text = `Deal ${state.dealRef}: no checks run in this browser yet.`;
    } else if (st.refused) {
      text = `Deal ${state.dealRef} has already been checked ${st.runs} times in this browser. No more checks are allowed for this deal.`;
    } else {
      text = `Deal ${state.dealRef} has already been checked once in this browser. One retry is allowed, only if you both agree.`;
    }
    $('limit-status').textContent = text;
    show($('retry-row'), st.needsRetryConsent);
    return st;
  }

  function showCompare() {
    show($('sec-compare'));
    const st = refreshLimit();
    if (st.refused) {
      $('compare-intro').textContent = 'No more checks are allowed for this deal in this browser.';
      show($('compare-start'), false);
      return;
    }
    if (state.role === 'initiator') {
      $('compare-intro').textContent = 'When the other side is ready, start the comparison. You will send two blocks and receive two.';
      show($('compare-start'));
      $('compare-start').disabled = false;
    } else {
      $('compare-intro').textContent =
        'Wait for the other side to send the first block, then paste it below. You will receive two blocks and send two. ' +
        'Nothing arriving? Check in the chat that exactly one of you chose "I start". If you both chose "The other side starts", one of you presses "Start over" and picks "I start".';
      show($('compare-start'), false);
      beginRun();
    }
  }

  $('compare-start').addEventListener('click', () => beginRun());

  /** While a check runs, show only the blocks: no counts, retry box or start button. */
  function inProgress() {
    show($('compare-start'), false);
    show($('retry-row'), false);
    $('limit-status').textContent = 'Check in progress. Keep this page open until you see the result.';
  }

  /** @param {string} text */
  function addProgress(text) {
    const li = doc.createElement('li');
    li.textContent = text;
    $('progress').appendChild(li);
  }

  async function beginRun() {
    if (state.session) return;
    setError('compare-error', '');
    let retryAgreed = $('retry-agreed').checked;
    if (state.role === 'initiator') {
      try {
        ledger.assertAllowed(state.dealRef, { retryAgreed });
      } catch (e) {
        return setError('compare-error', e.message);
      }
      $('compare-start').disabled = true;
      $('retry-agreed').disabled = true;
      inProgress();
    }
    state.session = new core.Session({
      role: state.role,
      dealRef: state.dealRef,
      canonicalSecret: must(state.canonical),
      createComparator: must(themis).createComparator,
    });
    /** @type {((text: string) => void) | null} */
    let pending = null;
    state.transport = new ManualTransport({
      show: (block, info) => {
        $('out-block').value = block;
        $('out-label').textContent = `Send this block to the other side (step ${info.step} of ${info.totalSteps})`;
        show($('out-box'));
        $('out-box').scrollIntoView({ block: 'center' });
      },
      ask: (info) =>
        new Promise((resolve) => {
          $('in-label').textContent = `Paste the other side's block (step ${info.expectStep} of ${info.totalSteps})`;
          $('in-block').value = '';
          $('in-block').disabled = false;
          $('in-submit').disabled = false;
          show($('in-box'));
          pending = resolve;
        }),
      error: (message) => {
        setError('compare-error', message);
        $('in-block').value = '';
      },
      clear: () => {
        pending = null;
        show($('in-box'), false);
      },
    });
    $('in-submit').onclick = () => {
      if (!pending) return;
      setError('compare-error', '');
      const r = pending;
      pending = null;
      $('in-submit').disabled = true;
      r($('in-block').value);
    };
    try {
      const result = await runOverTransport(state.session, state.transport, {
        // Check the limit as soon as the other side's first valid block arrives (records nothing),
        // then record the run only when this side is about to learn or reveal the result.
        beforeFirstIncoming: async () => {
          retryAgreed = $('retry-agreed').checked;
          ledger.assertAllowed(state.dealRef, { retryAgreed });
          $('retry-agreed').disabled = true;
          inProgress();
        },
        countRun: async () => {
          ledger.begin(state.dealRef, { retryAgreed });
        },
        onProgress: (ev) => addProgress(ev.type === 'sent' ? `Step ${ev.step}: block ready to send.` : `Step ${ev.step}: block received and checked.`),
      });
      await showResult(result);
    } catch (e) {
      const message = e.message || String(e);
      setError('compare-error', message);
      if (e.code === 'limit' || e.code === 'retry-consent') {
        if (state.session) state.session._destroy();
        state.session = null;
        refreshLimit();
        $('retry-agreed').disabled = false;
        if (state.role === 'initiator') {
          $('compare-start').disabled = ledger.status(state.dealRef).refused;
          addProgress('The run was not counted. Tick the retry box if you both agree, then start again.');
        } else if (e.code === 'retry-consent') {
          addProgress('Tick the retry box if you both agree, then paste the first block again.');
          beginRun();
          setError('compare-error', message); // beginRun clears errors; keep this one visible
        }
      } else if (e.code === 'both-started') {
        if (state.session) state.session._destroy();
        addProgress('This run was not counted.');
      } else {
        addProgress('The run stopped without a result.');
      }
    }
  }

  /* ------------------------------------------------------ 5: result */

  /** @param {import('./core.js').Result} result */
  async function showResult(result) {
    state.result = result;
    state.checkCode = await must(state.session).checkCode();
    $('check-code').textContent = state.checkCode;
    state.finishedAt = new Date();
    const el = $('result-value');
    el.textContent = result === 'same' ? 'Same' : 'Different';
    el.className = 'result ' + result;
    $('result-explain').textContent =
      result === 'same'
        ? 'You both entered the same value for this deal.'
        : 'You entered different values for this deal. Nothing else about the other entry has been revealed.';
    if (state.role === 'responder') {
      $('result-explain').textContent += ' Send the last block above to the other side so they see the result too.';
    }
    $('result-explain').textContent +=
      ' Now tell each other your check code and your result, ideally by phone. If both codes and both results match, the result is genuine. If not, someone changed or intercepted the blocks on the way: treat the check as failed.';
    const st = ledger.status(state.dealRef);
    $('result-retry').textContent =
      st.storageAvailable && st.runs >= core.MAX_RUNS_PER_DEAL
        ? 'This was the last check allowed for this deal.'
        : 'If one of you made a typo, agree in the chat, then both press "Start over" and tick "Both parties have agreed to a retry" when you compare. You get one retry.';
    $('limit-status').textContent = 'This check is finished.';
    show($('sec-result'));
    $('sec-result').scrollIntoView({ block: 'start' });
    $('result-value').focus();
  }

  $('record-download').addEventListener('click', () => {
    const lines = [
      'DEALCLEARED-RECORD-V1',
      `deal: ${state.dealRef}`,
      `run: ${state.session ? state.session.runId : ''}`,
      `role: ${state.role}`,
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

  $('out-copy').addEventListener('click', (/** @type {MouseEvent} */ e) => copyFrom('out-block', /** @type {HTMLButtonElement} */ (e.currentTarget)));

  /* ---------------------------------------------------------- reset */

  /** A check has been sealed or started and has no result yet. */
  const checkInProgress = () => !!state.commitment && !state.result;

  // Warn before the page is closed or reloaded mid-check: the posted fingerprint would be lost.
  win.addEventListener('beforeunload', (e) => {
    if (checkInProgress()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  $('reset').addEventListener('click', () => {
    if (state.session && !state.result && !win.confirm('Stop this check? The other side will have to start over too.')) return;
    if (state.transport) state.transport.close();
    // Wipe the comparator (it holds the compared value in WebAssembly memory) and every trace of
    // the entry in the page: the inputs, the read-back and any chosen list values.
    if (state.session) state.session._destroy();
    state = freshState();
    $('fields-selects').textContent = '';
    for (const id of ['sec-deal', 'sec-entry', 'sec-seal', 'sec-compare']) {
      lockSection(id, false);
      for (const el of $(id).querySelectorAll('input, select, textarea, button')) el.disabled = false;
    }
    for (const id of ['domain-1', 'domain-2', 'my-commit', 'their-commit', 'out-block', 'in-block', 'verify-commit', 'verify-opening', 'verify-file']) {
      $(id).value = '';
    }
    for (const id of ['readback-value', 'readback-deal', 'readback-note', 'result-value', 'result-explain', 'result-retry', 'check-code', 'verify-result', 'limit-status']) {
      $(id).textContent = '';
    }
    for (const id of ['readback-ok', 'opening-saved', 'retry-agreed']) $(id).checked = false;
    $('opening-saved').disabled = true; // until the proof file is downloaded again
    // Back to the defaults, so a fresh choice of who starts is made each time.
    for (const el of doc.querySelectorAll('input[name="role"]')) /** @type {HTMLInputElement} */ (el).checked = false;
    /** @type {HTMLInputElement} */ (doc.querySelector('input[name="mode"][value="domain"]')).checked = true;
    $('entry-seal').disabled = true;
    $('progress').textContent = '';
    for (const id of ['deal-error', 'entry-error', 'seal-error', 'compare-error']) setError(id, '');
    for (const id of ['sec-entry', 'sec-seal', 'sec-compare', 'sec-result', 'sec-reset', 'readback', 'out-box', 'in-box', 'retry-row']) {
      show($(id), false);
    }
    $('deal-ref').focus();
  });

  /* --------------------------------------------------------- verify */

  $('verify-file').addEventListener('change', () => {
    const f = $('verify-file').files[0];
    if (!f) return;
    if (f.size > 64 * 1024) {
      $('verify-result').textContent = 'That file is too large to be an opening.';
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
        out.textContent = `Valid. For deal ${r.dealRef}, this fingerprint was sealed over: ${core.describeSecret(must(r.secret))}`;
      } else {
        out.className = 'error';
        out.textContent = 'Not valid. ' + r.reason;
      }
    } catch (e) {
      out.className = 'error';
      out.textContent = e.message;
    }
  });

  /* ----------------------------------------------------------- boot */

  lockSection('sec-deal', true);
  (async () => {
    const status = $('lib-status');
    try {
      const b64 = $('libthemis-wasm').textContent.replace(/\s+/g, '');
      const bin = win.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      themis = await loadThemis(bytes);
      status.textContent = 'Ready. This page works offline: nothing you type here leaves your computer. (Its cryptography library was checked against its published fingerprint.)';
      status.title = `Themis Secure Comparator (wasm-themis ${themis.version}) loaded, SHA-256 checked.`;
      status.className = 'status ok';
      lockSection('sec-deal', false);
      $('deal-ref').focus();
    } catch (e) {
      status.textContent = 'Cannot start: ' + (e.message || String(e));
      status.className = 'status bad';
    }
  })();
}

module.exports = { start };
