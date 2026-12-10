// @ts-check
'use strict';
/**
 * Minimal MCP server over stdio: newline-delimited JSON-RPC 2.0, no dependencies, no network.
 * Implements initialize, ping, tools/list and tools/call. Nothing is ever written to stdout except
 * JSON-RPC messages; diagnostics go to stderr.
 */
const { MatchService, ToolError, PACKAGE_VERSION } = require('./match.js');

const SERVER_NAME = 'dealcleared-match-local';
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_LINE = 256 * 1024;

const SAFETY =
  'Never send the user\'s entry, or their opening file, to anyone. Only the sealed fingerprint and the blocks go to the other side.';

const dealRef = { type: 'string', description: 'The deal reference both sides agreed, e.g. DEAL-001 (letters, digits, "-" and "_").' };
const theirCommitment = { type: 'string', description: 'The other side\'s sealed fingerprint, as they posted it (DEALCLEARED-COMMIT-V1|...).' };
const block = {
  type: 'string',
  description:
    'The block the other side sent (DEALCLEARED|v1|...), or their whole message if they use the DealCleared page. Only the block itself is ever used for the check code.',
};
const retryAgreed = { type: 'boolean', description: 'Set true only if BOTH sides agreed to a retry of this deal (the second and last run allowed).' };

const TOOLS = [
  {
    name: 'prepare',
    description:
      'Step 1. Seal the user\'s entry for a deal: a website domain (entry) or choices from a list (fields). Returns what will be checked, ' +
      'the sealed fingerprint to post to the other side, and where the private opening was saved on this machine. ' +
      'Confirm the read-back with the user before going on. ' + SAFETY,
    inputSchema: {
      type: 'object',
      properties: {
        deal_ref: dealRef,
        entry: { type: 'string', description: 'The website domain to check, e.g. example.com. Paths, "www." and capitals are ignored.' },
        fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'For list mode: field id to chosen option.' },
        schema: { type: 'object', description: 'For list mode: the list both sides agreed. Defaults to the built-in example list.' },
      },
      required: ['deal_ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'start',
    description:
      'Step 2, for the side that starts. Records the other side\'s sealed fingerprint and creates block 1. ' +
      'Send the returned block to the other side (send_this_message if they use the DealCleared page), then pass their reply to take_block. ' +
      'their_commitment may be left out only when the other side uses the DealCleared page: their fingerprint then arrives in their reply. ' + SAFETY,
    inputSchema: {
      type: 'object',
      properties: { deal_ref: dealRef, their_commitment: theirCommitment, retry_agreed: retryAgreed },
      required: ['deal_ref'],
      additionalProperties: false,
    },
  },
  {
    name: 'respond',
    description:
      'Step 2, for the side that does not start. Records the other side\'s sealed fingerprint, takes their first block (step 1) ' +
      'and returns block 2 to send back. their_commitment may be left out when block is a whole message from the DealCleared page, which carries it. ' + SAFETY,
    inputSchema: {
      type: 'object',
      properties: { deal_ref: dealRef, their_commitment: theirCommitment, block, retry_agreed: retryAgreed },
      required: ['deal_ref', 'block'],
      additionalProperties: false,
    },
  },
  {
    name: 'take_block',
    description:
      'Step 3. Pass in the next block the other side sent. Returns the block to send back, if any, and whether the check has finished. ' +
      'A damaged or wrong block is rejected without ending the run: ask the other side to send it again.',
    inputSchema: { type: 'object', properties: { deal_ref: dealRef, block }, required: ['deal_ref', 'block'], additionalProperties: false },
  },
  {
    name: 'result',
    description:
      'Step 4. The result (Same or Different), the check code, both sealed fingerprints and a record of the check. ' +
      'The user must read the check code to the other side (ideally by phone): if the codes differ, treat the check as failed.',
    inputSchema: { type: 'object', properties: { deal_ref: dealRef }, required: ['deal_ref'], additionalProperties: false },
  },
  {
    name: 'verify_commitment',
    description:
      'Check an opening against a sealed fingerprint, for example when the other side reveals their opening after a dispute. ' +
      'Returns whether it is valid and what the fingerprint was sealed over.',
    inputSchema: {
      type: 'object',
      properties: {
        commitment: { type: 'string', description: 'The sealed fingerprint as posted before the check.' },
        opening: { type: 'string', description: 'The opening text (DEALCLEARED-OPENING-V1 ...).' },
        opening_path: { type: 'string', description: 'Or: the path of an opening file on this machine.' },
      },
      required: ['commitment'],
      additionalProperties: false,
    },
  },
];

/**
 * @param {MatchService} service
 * @param {any} msg
 * @returns {Promise<object|null>} the reply, or null for notifications
 */
async function handle(service, msg) {
  const isRequest = msg && typeof msg === 'object' && 'id' in msg && msg.id !== null;
  /** @param {object} result */
  const ok = (result) => (isRequest ? { jsonrpc: '2.0', id: msg.id, result } : null);
  /** @param {number} code @param {string} message */
  const fail = (code, message) => (isRequest ? { jsonrpc: '2.0', id: msg.id, error: { code, message } } : null);
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return { jsonrpc: '2.0', id: msg && msg.id != null ? msg.id : null, error: { code: -32600, message: 'Invalid request' } };
  }
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params && msg.params.protocolVersion;
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: PACKAGE_VERSION },
        instructions:
          'DealCleared Match, local. Runs a private Same/Different check between the user and another party. ' +
          'Order: prepare, then start (if this side starts) or respond, then take_block for each block, then result. ' +
          SAFETY +
          ' This server makes no network connections; you carry the blocks between the two sides.',
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
      const name = params.name;
      if (typeof name !== 'string') return fail(-32602, 'params.name must be a string');
      const args = params.arguments == null ? {} : params.arguments;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return fail(-32602, `Unknown tool: ${name.slice(0, 64)}`);
      if (typeof args !== 'object' || Array.isArray(args)) return fail(-32602, 'arguments must be an object');
      const allowed = Object.keys(tool.inputSchema.properties);
      const extra = Object.keys(args).filter((k) => !allowed.includes(k));
      if (extra.length) return ok(toolError(`Unknown argument(s): ${extra.join(', ')}`));
      const missing = tool.inputSchema.required.filter((k) => args[k] == null);
      if (missing.length) return ok(toolError(`Missing argument(s): ${missing.join(', ')}`));
      try {
        const result = await /** @type {any} */ (service)[name](args);
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false });
      } catch (e) {
        if (e instanceof ToolError) return ok(toolError(e.message));
        process.stderr.write(`dealcleared-match-mcp: ${e && /** @type {Error} */ (e).stack ? /** @type {Error} */ (e).stack : e}\n`);
        return ok(toolError('Internal error. No result was produced.'));
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

/** @param {string} message */
function toolError(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/**
 * Serve MCP over a pair of streams until the input ends. Requests are handled one at a time, in
 * order, so a match never sees two blocks at once.
 * @param {NodeJS.ReadableStream} input
 * @param {NodeJS.WritableStream} output
 * @param {{home?: string}} [opts]
 */
async function serve(input, output, opts = {}) {
  const service = new MatchService(opts);
  /** @param {object|null} reply */
  const write = (reply) => {
    if (reply) output.write(JSON.stringify(reply) + '\n');
  };
  let buffer = '';
  let chain = Promise.resolve();
  /** @param {string} line */
  const onLine = (line) => {
    if (!line.trim()) return;
    chain = chain.then(async () => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (e) {
        write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        return;
      }
      if (Array.isArray(msg)) {
        write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches are not supported' } });
        return;
      }
      // One bad message must never take down the server (and every deal in progress with it).
      try {
        write(await handle(service, msg));
      } catch (e) {
        process.stderr.write(`dealcleared-match-mcp: ${e && /** @type {Error} */ (e).stack ? /** @type {Error} */ (e).stack : e}\n`);
        write({ jsonrpc: '2.0', id: typeof msg.id === 'string' || typeof msg.id === 'number' ? msg.id : null, error: { code: -32603, message: 'Internal error' } });
      }
    });
  };
  input.setEncoding('utf8');
  await new Promise((resolve, reject) => {
    input.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE && !buffer.includes('\n')) {
        buffer = '';
        write({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Message too large' } });
        return;
      }
      let i;
      while ((i = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        onLine(line);
      }
    });
    input.on('end', () => {
      if (buffer.trim()) onLine(buffer);
      chain.then(resolve, reject);
    });
    input.on('error', reject);
  });
}

module.exports = { serve, handle, TOOLS, SERVER_NAME };
