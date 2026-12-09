// @ts-check
'use strict';
/**
 * Transport: how the comparison blocks travel between the two parties.
 *
 * This is the single extension point in DealCleared Match. The default, and the only transport in this
 * repository, is ManualTransport: the page shows a block for the user to copy into any chat, and
 * waits for the user to paste the reply. Nothing is sent anywhere by the page itself.
 *
 * A transport only moves opaque blocks. It never sees the secret, the opening or the nonce, and it
 * cannot change the result: every block is checked by the Session (src/core.js) and by Themis
 * Secure Comparator, whichever transport carried it.
 *
 * Interface (all methods required):
 *
 *   id: string                      short identifier, e.g. "manual"
 *   label: string                   shown to the user
 *   send(block, info): Promise<void>
 *       Deliver one outgoing block. info = { dealRef, step, totalSteps }.
 *   receive(info): Promise<string>
 *       Resolve with the next incoming block text. info = { dealRef, expectStep, totalSteps }.
 *       May be called again after reportError() if the block was rejected.
 *   reportError(message, info): void
 *       Tell the transport the last received block was rejected, and why.
 *   close(): void
 *       Stop waiting and release resources (the run finished, failed or was abandoned).
 *
 * Note for any other transport: this page's Content-Security-Policy sets connect-src 'none', so a
 * networked transport cannot run inside this file as published. It would have to be a separate
 * build with its own policy, published and verified separately.
 */

/**
 * @typedef {{dealRef: string, step: number, totalSteps: number}} SendInfo
 * @typedef {{dealRef: string, expectStep: number, totalSteps: number}} ReceiveInfo
 * @typedef {{
 *   id: string,
 *   label: string,
 *   send(block: string, info: SendInfo): Promise<void>,
 *   receive(info: ReceiveInfo): Promise<string>,
 *   reportError(message: string, info: ReceiveInfo): void,
 *   close(): void
 * }} Transport
 * @typedef {{
 *   beforeFirstIncoming?: (msgText: string) => Promise<void>,
 *   countRun?: () => Promise<void>,
 *   onProgress?: (event: {type: 'sent'|'received', step: number}) => void
 * }} RunHooks
 */

/**
 * Copy-paste transport. The UI supplies the DOM-specific parts:
 *   show(block, info)      display an outgoing block for the user to copy
 *   ask(info)              Promise<string> resolving with the text the user pastes
 *   error(message, info)   display why a pasted block was rejected
 *   clear()                tidy up when closed
 */
class ManualTransport {
  /**
   * @param {{
   *   show: (block: string, info: SendInfo) => void,
   *   ask: (info: ReceiveInfo) => Promise<string>,
   *   error: (message: string, info: ReceiveInfo) => void,
   *   clear?: () => void
   * }} parts
   */
  constructor({ show, ask, error, clear }) {
    this.id = 'manual';
    this.label = 'Copy and paste (any chat)';
    this._show = show;
    this._ask = ask;
    this._error = error;
    this._clear = clear || (() => {});
    this._closed = false;
  }
  /** @param {string} block @param {SendInfo} info */
  async send(block, info) {
    if (this._closed) throw new Error('transport closed');
    this._show(block, info);
  }
  /** @param {ReceiveInfo} info @returns {Promise<string>} */
  async receive(info) {
    if (this._closed) throw new Error('transport closed');
    return this._ask(info);
  }
  /** @param {string} message @param {ReceiveInfo} info */
  reportError(message, info) {
    if (!this._closed) this._error(message, info);
  }
  close() {
    this._closed = true;
    this._clear();
  }
}

/**
 * Check that an object implements the Transport interface.
 * @param {any} t
 * @returns {Transport}
 */
function assertTransport(t) {
  const ok =
    t &&
    typeof t.id === 'string' &&
    typeof t.label === 'string' &&
    typeof t.send === 'function' &&
    typeof t.receive === 'function' &&
    typeof t.reportError === 'function' &&
    typeof t.close === 'function';
  if (!ok) throw new TypeError('Not a valid DealCleared Match transport.');
  return t;
}

/**
 * Drive one run over a transport until it produces a result or fails.
 *
 * @param {import('./core.js').Session} session
 * @param {Transport} transport
 * @param {RunHooks} [hooks]
 *   beforeFirstIncoming(msgText): called once, when the first valid incoming block arrives and
 *        before it reaches the comparator. Use it to check the run limit early; it records nothing.
 *        May throw to stop.
 *   countRun(): called once, when Secure Comparator has accepted the block at COUNT_STEP for this
 *        side (step 2 for the initiator, step 3 for the responder), before the result can be learned
 *        or revealed. Use it to record the run. May throw to stop; the run then fails closed.
 *   onProgress(event): { type: 'sent'|'received', step }
 * @returns {Promise<'same'|'different'>}
 */
async function runOverTransport(session, transport, hooks = {}) {
  const core = require('./core.js');
  assertTransport(transport);
  const total = core.TOTAL_STEPS;
  const progress = hooks.onProgress || (() => {});
  try {
    if (session.role === 'initiator') {
      const first = await session.start();
      await transport.send(first, { dealRef: session.dealRef, step: 1, totalSteps: total });
      progress({ type: 'sent', step: 1 });
    }
    let firstIncoming = true;
    for (;;) {
      const expectStep = session.expectStep;
      const text = await transport.receive({ dealRef: session.dealRef, expectStep, totalSteps: total });
      let r;
      try {
        if (firstIncoming && hooks.beforeFirstIncoming) {
          // Check the block fully before the run is counted, so a mistaken paste costs nothing.
          await session.check(text);
          await hooks.beforeFirstIncoming(text);
        }
        r = await session.receive(text, { beforeReveal: hooks.countRun });
        firstIncoming = false;
      } catch (e) {
        if (session.state === 'failed' || !(e instanceof core.MatchError) || e.code === 'limit' || e.code === 'retry-consent' || e.code === 'both-started') throw e;
        transport.reportError(e.message, { dealRef: session.dealRef, expectStep, totalSteps: total });
        continue;
      }
      progress({ type: 'received', step: expectStep });
      if (r.outgoing) {
        await transport.send(r.outgoing, { dealRef: session.dealRef, step: expectStep + 1, totalSteps: total });
        progress({ type: 'sent', step: expectStep + 1 });
      }
      if (r.result) return r.result;
    }
  } finally {
    transport.close();
  }
}

module.exports = { ManualTransport, assertTransport, runOverTransport };
