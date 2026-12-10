// @ts-check
'use strict';
/**
 * The match logic behind the MCP tools. It drives the unchanged DealCleared Match core
 * (core/src/core.js, core/src/transport.js, core/src/themis.js are byte-identical copies of the
 * repository's src/ files) through the same Transport interface the page uses. The assistant is the
 * "chat": it carries blocks between the two parties.
 *
 * Everything stays on this machine. The only files written are, in the data folder:
 *   runs.json                 the run counter (deal references and times only, never an entry)
 *   openings/<deal>-<id>.txt  the private opening for a sealed fingerprint (mode 0600)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../core/src/core.js');
const { loadThemis, THEMIS_VERSION } = require('../core/src/themis.js');
const { runOverTransport } = require('../core/src/transport.js');

const PACKAGE_VERSION = require('../package.json').version;
const WASM_PATH = path.join(__dirname, '..', 'core', 'vendor', 'wasm-themis-0.15.0', 'libthemis.wasm');

/** A tool error the assistant should show to the user. */
class ToolError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ToolError';
  }
}

/**
 * localStorage-compatible storage backed by one JSON file, written atomically.
 * Used only for the run counter.
 */
class FileStorage {
  /** @param {string} file */
  constructor(file) {
    this.file = file;
  }
  /** @returns {Record<string, string>} */
  _all() {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) {
      return {};
    }
  }
  /** @param {Record<string, string>} all */
  _save(all) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  /** @param {string} k */
  getItem(k) {
    const all = this._all();
    return Object.prototype.hasOwnProperty.call(all, k) ? String(all[k]) : null;
  }
  /** @param {string} k @param {string} v */
  setItem(k, v) {
    const all = this._all();
    all[k] = String(v);
    this._save(all);
  }
  /** @param {string} k */
  removeItem(k) {
    const all = this._all();
    delete all[k];
    this._save(all);
  }
}

/**
 * Transport for tool calls: outgoing blocks are collected for the tool result; incoming blocks are
 * delivered by the next tool call. Implements the interface in core/src/transport.js.
 */
class ToolTransport {
  constructor() {
    this.id = 'mcp-local';
    this.label = 'MCP tool calls (your assistant passes the blocks)';
    /** @type {{block: string, step: number}[]} */
    this.outbox = [];
    /** @type {string[]} */
    this.errors = [];
    this.closed = false;
    /** @type {{resolve: (t: string) => void, reject: (e: Error) => void, expectStep: number} | null} */
    this.pending = null;
    /** @type {(() => void) | null} */
    this.waiter = null;
  }
  /** @param {string} block @param {{step: number}} info */
  async send(block, info) {
    if (this.closed) throw new Error('transport closed');
    this.outbox.push({ block, step: info.step });
  }
  /** @param {{expectStep: number}} info @returns {Promise<string>} */
  receive(info) {
    if (this.closed) return Promise.reject(new Error('transport closed'));
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject, expectStep: info.expectStep };
      this._signal();
    });
  }
  /** @param {string} message */
  reportError(message) {
    this.errors.push(message);
  }
  close() {
    this.closed = true;
    if (this.pending) {
      const p = this.pending;
      this.pending = null;
      p.reject(new Error('transport closed'));
    }
    this._signal();
  }
  _signal() {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w();
    }
  }
  /**
   * Resolves once the run is waiting for the next incoming block, or has ended.
   * @returns {Promise<void>}
   */
  idle() {
    if (this.pending || this.closed) return Promise.resolve();
    return new Promise((r) => {
      this.waiter = () => r();
    });
  }
  /** @param {string} text */
  deliver(text) {
    if (!this.pending) throw new ToolError('This run is not waiting for a block from the other side.');
    const p = this.pending;
    this.pending = null;
    p.resolve(text);
  }
}

/**
 * @typedef {{
 *   session: import('../core/src/core.js').Session,
 *   transport: ToolTransport,
 *   settled: Promise<void>,
 *   result: 'same'|'different'|null,
 *   error: Error|null,
 *   role: 'initiator'|'responder',
 *   checkCode: string|null,
 *   finishedAt: string|null
 * }} Run
 * @typedef {{
 *   dealRef: string,
 *   canonical: string,
 *   readback: string,
 *   commitment: {dealRef: string, canonicalSecret: string, nonceHex: string, commitment: string, line: string},
 *   listFingerprint: string|null,
 *   openingPath: string,
 *   theirCommitment: string|null,
 *   run: Run|null
 * }} Deal
 */

class MatchService {
  /** @param {{home?: string}} [opts] */
  constructor(opts = {}) {
    this.home = path.resolve(opts.home || path.join(os.homedir(), '.dealcleared-match'));
    this.ledger = new core.RunLedger(new FileStorage(path.join(this.home, 'runs.json')));
    /** @type {Map<string, Deal>} */
    this.deals = new Map();
    /** @type {Promise<{createComparator: () => any, wasmSha256: string}> | null} */
    this._themis = null;
  }

  themis() {
    if (!this._themis) this._themis = loadThemis(new Uint8Array(fs.readFileSync(WASM_PATH)));
    return this._themis;
  }

  /** @param {unknown} v @returns {string} */
  _deal(v) {
    const d = core.normaliseDealRef(v);
    if (!d.ok) throw new ToolError(d.error);
    return d.value;
  }

  /** @param {string} dealRef @returns {Deal} */
  _get(dealRef) {
    const deal = this.deals.get(dealRef);
    if (!deal) throw new ToolError(`Nothing is prepared for deal ${dealRef}. Call prepare first.`);
    return deal;
  }

  /** @param {Deal} deal */
  _abandon(deal) {
    if (deal.run) {
      deal.run.transport.close();
      deal.run.session._destroy();
      deal.run = null;
    }
  }

  /**
   * Seal an entry for a deal. Saves the private opening to a local file and returns the sealed
   * fingerprint to post. Replaces anything prepared earlier for the same deal.
   * @param {{deal_ref: unknown, entry?: unknown, fields?: unknown, schema?: unknown}} args
   */
  async prepare(args) {
    const dealRef = this._deal(args.deal_ref);
    let canonical;
    let readback;
    /** @type {string|null} */
    let listFingerprint = null;
    const notes = [];
    if (args.fields != null) {
      if (args.entry != null) throw new ToolError('Give either entry (a website domain) or fields, not both.');
      if (typeof args.fields !== 'object' || Array.isArray(args.fields)) throw new ToolError('fields must be an object of field id to chosen option.');
      let schema;
      try {
        schema = core.parseSchema(args.schema == null ? core.DEFAULT_SCHEMA : /** @type {any} */ (args.schema));
      } catch (e) {
        throw new ToolError(/** @type {Error} */ (e).message);
      }
      const r = await core.normaliseFields(schema, /** @type {Record<string, string>} */ (args.fields));
      if (!r.ok) throw new ToolError(r.error);
      canonical = r.value;
      readback = r.readback;
      listFingerprint = r.fingerprint;
      notes.push(`List fingerprint ${r.fingerprint}: check that the other side sees the same one.`);
    } else {
      const d = core.normaliseDomain(args.entry);
      if (!d.ok) throw new ToolError(d.error);
      canonical = core.domainSecret(d.value);
      readback = core.displayDomain(d);
      if (/[^/?#\\]/.test(d.dropped)) notes.push(`Ignored "${d.dropped}". Only the domain is compared, so two buyers on one shared platform would count as the Same.`);
      if (d.international) {
        notes.push(`International domain: shown as ${d.unicode}, compared as ${d.value}. Letters from other alphabets can look identical; if in doubt, confirm the xn-- form with the other side.`);
      }
    }
    const old = this.deals.get(dealRef);
    if (old) this._abandon(old);
    const commitment = await core.createCommitment(dealRef, canonical);
    const dir = path.join(this.home, 'openings');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const openingPath = path.join(dir, `${dealRef}-${commitment.commitment.slice(0, 12)}.txt`);
    fs.writeFileSync(openingPath, core.formatOpening(commitment), { mode: 0o600, flag: 'wx' });
    this.deals.set(dealRef, { dealRef, canonical, readback, commitment, listFingerprint, openingPath, theirCommitment: null, run: null });
    return {
      deal_ref: dealRef,
      you_are_checking: readback,
      notes,
      sealed_fingerprint: commitment.line,
      opening_saved_to: openingPath,
      next:
        'Show the user what they are checking and get their confirmation. Then post ONLY the sealed_fingerprint to the other side. ' +
        'Never send the entry or the opening file to anyone. Get the other side\'s sealed fingerprint, then call start (if this side starts) or respond (when the first block arrives). ' +
        'Against someone using the DealCleared page, their fingerprint arrives inside their message instead, and send_this_message is what to send them.',
    };
  }

  /**
   * @param {Deal} deal
   * @param {unknown} theirs
   */
  _acceptTheirs(deal, theirs) {
    let c;
    try {
      c = core.parseCommitment(theirs);
    } catch (e) {
      throw new ToolError(/** @type {Error} */ (e).message);
    }
    if (c.dealRef !== deal.dealRef) throw new ToolError(`That fingerprint is for deal ${c.dealRef}, but this is deal ${deal.dealRef}.`);
    if (c.commitment === deal.commitment.commitment) throw new ToolError('That is your own sealed fingerprint. Use the one the other side posted.');
    const line = core.formatCommitment(c.dealRef, c.commitment);
    if (deal.theirCommitment && deal.run && deal.theirCommitment !== line) {
      throw new ToolError('That sealed fingerprint is not the one the other side gave earlier in this run. Treat the check as failed and start again with prepare.');
    }
    deal.theirCommitment = line;
  }

  /**
   * Friendly reading of what the assistant passes as the other side's block: a bare block, a block
   * with a chat-app prefix, or a whole message from the DealCleared page (its sentence, the sealed
   * fingerprint line on steps 1 and 2, a list marker in list mode, then the block). Only the block
   * goes on to the core, which keeps nothing but its canonical encoding for the check code, so text
   * around a block can never change the check code. A fingerprint inside a page message is recorded
   * as theirs. Text that holds no block is passed on unchanged, so the core refuses it as usual.
   * @param {Deal} deal
   * @param {string} text
   * @returns {Promise<string>}
   */
  async _incoming(deal, text) {
    if (!/DEALCLEARED-COMMIT-V1|DEALCLEARED-KIND/.test(text.replace(/\s+/g, ''))) {
      try {
        return core.extractBlock(text);
      } catch (e) {
        return text;
      }
    }
    let m;
    try {
      m = await core.parseChatMessage(text);
    } catch (e) {
      throw new ToolError(/** @type {Error} */ (e).message);
    }
    if (m.listFingerprint !== null && m.listFingerprint !== deal.listFingerprint) {
      throw new ToolError(
        deal.listFingerprint
          ? `Their message compares a different list (fingerprint ${m.listFingerprint}, yours ${deal.listFingerprint}). Agree the same list first.`
          : 'Their message compares choices from a list, but this side prepared a website domain. Agree what you are checking first.'
      );
    }
    if (m.commitment) this._acceptTheirs(deal, core.formatCommitment(m.commitment.dealRef, m.commitment.commitment));
    return m.block;
  }

  /**
   * The whole message to send, for the DealCleared page or any chat: one sentence, this side's
   * sealed fingerprint on steps 1 and 2 (and the list marker in list mode), then the block.
   * @param {Deal} deal
   * @param {string} block
   * @param {number} step
   */
  _message(deal, block, step) {
    const early = step <= 2;
    return core.formatChatMessage({
      block,
      commitmentLine: early ? deal.commitment.line : null,
      listFingerprint: early ? deal.listFingerprint : null,
    });
  }

  /**
   * @param {Deal} deal
   * @param {'initiator'|'responder'} role
   * @param {boolean} retryAgreed
   */
  async _begin(deal, role, retryAgreed) {
    if (deal.run && !deal.run.result) {
      throw new ToolError(`A run for deal ${deal.dealRef} is already in progress. To abandon it, call prepare again.`);
    }
    if (deal.run && deal.run.result) {
      throw new ToolError(`Deal ${deal.dealRef} already has a result. To run it again (only if both sides agree), call prepare again first.`);
    }
    const t = await this.themis();
    const session = new core.Session({ role, dealRef: deal.dealRef, canonicalSecret: deal.canonical, createComparator: t.createComparator });
    const transport = new ToolTransport();
    /** @type {Run} */
    const run = { session, transport, settled: Promise.resolve(), result: null, error: null, role, checkCode: null, finishedAt: null };
    run.settled = runOverTransport(session, transport, {
      beforeFirstIncoming: async () => {
        this.ledger.assertAllowed(deal.dealRef, { retryAgreed });
      },
      countRun: async () => {
        this.ledger.begin(deal.dealRef, { retryAgreed });
      },
    }).then(
      async (r) => {
        run.result = r;
        run.checkCode = await session.checkCode();
        run.finishedAt = new Date().toISOString();
      },
      (e) => {
        run.error = e;
      }
    );
    deal.run = run;
    return run;
  }

  /**
   * Wait until the run needs the next block or has ended, and describe what happened.
   * @param {Deal} deal
   */
  async _report(deal) {
    const run = /** @type {Run} */ (deal.run);
    await run.transport.idle();
    if (run.transport.closed) await run.settled;
    const out = run.transport.outbox.splice(0);
    const rejected = run.transport.errors.splice(0);
    if (run.error) {
      const e = /** @type {any} */ (run.error);
      deal.run = null;
      run.session._destroy();
      const hint =
        e.code === 'retry-consent'
          ? ' If both sides agree to a retry, call the same tool again with retry_agreed: true.'
          : e.code === 'both-started'
            ? ' Agree with the other side who starts, then both call prepare again.'
            : ' No result was produced. This run is over.';
      throw new ToolError((e.message || String(e)) + hint);
    }
    /** @type {Record<string, unknown>} */
    const res = { deal_ref: deal.dealRef };
    if (rejected.length) res.rejected = rejected;
    if (out.length) {
      const last = out[out.length - 1];
      res.send_this_block = last.block;
      res.send_this_message = this._message(deal, last.block, last.step);
      res.step = last.step;
    }
    if (run.result) {
      res.finished = true;
      res.next = out.length
        ? 'Send send_this_block to the other side so they see the result too, then call result.'
        : 'The check is finished. Call result.';
    } else if (run.transport.pending) {
      res.waiting_for_step = run.transport.pending.expectStep;
      res.next = out.length
        ? `Send send_this_block to the other side exactly as it is (or send_this_message if they use the DealCleared page). When their reply (step ${run.transport.pending.expectStep}) arrives, call take_block with it.`
        : `Waiting for the other side's block (step ${run.transport.pending.expectStep}). Call take_block with it.`;
    }
    return res;
  }

  /** @param {{deal_ref: unknown, their_commitment?: unknown, retry_agreed?: unknown}} args */
  async start(args) {
    const deal = this._get(this._deal(args.deal_ref));
    if (deal.run && !deal.run.result) {
      throw new ToolError(`A run for deal ${deal.dealRef} is already in progress. To abandon it, call prepare again.`);
    }
    // Against the page, their fingerprint arrives inside their reply (step 2), before this side can
    // learn the result (step 4); take_block refuses step 2 if no fingerprint is known by then.
    if (args.their_commitment != null) this._acceptTheirs(deal, args.their_commitment);
    else deal.theirCommitment = null;
    const retryAgreed = args.retry_agreed === true;
    try {
      this.ledger.assertAllowed(deal.dealRef, { retryAgreed });
    } catch (e) {
      throw new ToolError(/** @type {Error} */ (e).message + (/** @type {any} */ (e).code === 'retry-consent' ? ' Call start again with retry_agreed: true only if both sides agree.' : ''));
    }
    await this._begin(deal, 'initiator', retryAgreed);
    return this._report(deal);
  }

  /** @param {{deal_ref: unknown, their_commitment?: unknown, block: unknown, retry_agreed?: unknown}} args */
  async respond(args) {
    const deal = this._get(this._deal(args.deal_ref));
    if (typeof args.block !== 'string') throw new ToolError('block must be the text of the first block the other side sent.');
    if (deal.run && !deal.run.result) {
      throw new ToolError(`A run for deal ${deal.dealRef} is already in progress. To abandon it, call prepare again.`);
    }
    deal.theirCommitment = null;
    if (args.their_commitment != null) this._acceptTheirs(deal, args.their_commitment);
    const block = await this._incoming(deal, args.block);
    if (!deal.theirCommitment) {
      throw new ToolError('The other side\'s sealed fingerprint is missing. Pass their_commitment, or their whole message if it carries a DEALCLEARED-COMMIT-V1 line.');
    }
    const run = await this._begin(deal, 'responder', args.retry_agreed === true);
    await run.transport.idle();
    run.transport.deliver(block);
    return this._report(deal);
  }

  /** @param {{deal_ref: unknown, block: unknown}} args */
  async take_block(args) {
    const deal = this._get(this._deal(args.deal_ref));
    if (!deal.run) throw new ToolError(`No run is in progress for deal ${deal.dealRef}. Call start or respond first.`);
    if (deal.run.result) throw new ToolError(`The check for deal ${deal.dealRef} is already finished. Call result.`);
    if (typeof args.block !== 'string') throw new ToolError('block must be the text the other side sent.');
    const block = await this._incoming(deal, args.block);
    const pending = deal.run.transport.pending;
    if (!deal.theirCommitment && pending && pending.expectStep === 2) {
      throw new ToolError('The other side\'s sealed fingerprint is missing. Pass their whole message (it carries a DEALCLEARED-COMMIT-V1 line), or call start again with their_commitment.');
    }
    deal.run.transport.deliver(block);
    return this._report(deal);
  }

  /** @param {{deal_ref: unknown}} args */
  async result(args) {
    const deal = this._get(this._deal(args.deal_ref));
    const run = deal.run;
    if (!run || !run.result) throw new ToolError(`There is no result yet for deal ${deal.dealRef}.`);
    const t = await this.themis();
    const record = [
      'DEALCLEARED-RECORD-V1',
      `deal: ${deal.dealRef}`,
      `run: ${run.session.runId}`,
      `role: ${run.role}`,
      `result: ${run.result === 'same' ? 'Same' : 'Different'}`,
      `check code: ${run.checkCode}`,
      `my fingerprint: ${deal.commitment.line}`,
      `their fingerprint: ${deal.theirCommitment}`,
      `finished: ${run.finishedAt}`,
      `tool: dealcleared-match-mcp ${PACKAGE_VERSION} (core ${core.TOOL_VERSION}), wasm-themis ${THEMIS_VERSION}, wasm sha256 ${t.wasmSha256}`,
      '',
    ].join('\n');
    return {
      deal_ref: deal.dealRef,
      result: run.result === 'same' ? 'Same' : 'Different',
      check_code: run.checkCode,
      my_fingerprint: deal.commitment.line,
      their_fingerprint: deal.theirCommitment,
      record,
      next:
        'Tell the user the result and the check code. The user and the other side must read their check codes to each other, ideally by phone. ' +
        'If the codes or the results differ, a block was changed or relayed on the way: treat the check as failed.',
    };
  }

  /** @param {{commitment: unknown, opening?: unknown, opening_path?: unknown}} args */
  async verify_commitment(args) {
    let text = args.opening;
    if (text == null && typeof args.opening_path === 'string') {
      const st = fs.statSync(args.opening_path);
      if (!st.isFile() || st.size > 64 * 1024) throw new ToolError('That is not an opening file.');
      text = fs.readFileSync(args.opening_path, 'utf8');
    }
    if (typeof text !== 'string') throw new ToolError('Give the opening text, or opening_path to an opening file.');
    try {
      const r = await core.verifyOpening(args.commitment, text);
      return r.valid
        ? { valid: true, deal_ref: r.dealRef, sealed_over: core.describeSecret(/** @type {string} */ (r.secret)) }
        : { valid: false, reason: r.reason };
    } catch (e) {
      throw new ToolError(/** @type {Error} */ (e).message);
    }
  }
}

module.exports = { MatchService, ToolError, ToolTransport, FileStorage, PACKAGE_VERSION };
