// @ts-check
'use strict';
/**
 * Entry point of the page bundle. Exposes the modules on globalThis.dealclearedMatch (so they can be
 * inspected in the browser console and exercised by the tests) and starts the UI when there is
 * a document.
 */
const core = require('./core.js');
const themis = require('./themis.js');
const transport = require('./transport.js');
const qr = require('./qr.js');

globalThis.dealclearedMatch = Object.freeze({ version: core.TOOL_VERSION, core, themis, transport, qr });

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  const boot = () => require('./ui.js').start(document, window);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
