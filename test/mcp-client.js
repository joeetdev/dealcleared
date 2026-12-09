'use strict';
/**
 * Test helper: spawns the local MCP server as a child process (as an MCP client would, over stdio)
 * and talks JSON-RPC to it. Optionally preloads the network trap (test/network-trap.js), which
 * records any network use on stderr.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'packages/mcp-local/bin/dealcleared-match-mcp.js');
const TRAP = path.join(__dirname, 'network-trap.js');

class McpClient {
  /** @param {{home?: string, trap?: boolean}} [opts] */
  constructor(opts = {}) {
    this.home = opts.home || fs.mkdtempSync(path.join(os.tmpdir(), 'dcm-mcp-'));
    const args = opts.trap === false ? [BIN] : ['--require', TRAP, BIN];
    this.proc = spawn(process.execPath, args, {
      env: Object.assign({}, process.env, { DEALCLEARED_MATCH_HOME: this.home }),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.stderr = '';
    this.stdoutNoise = [];
    this.nextId = 1;
    /** @type {Map<number, (msg: any) => void>} */
    this.waiting = new Map();
    let buf = '';
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let msg;
        try {
          msg = JSON.parse(line);
        } catch (e) {
          this.stdoutNoise.push(line);
          continue;
        }
        const w = this.waiting.get(msg.id);
        if (w) {
          this.waiting.delete(msg.id);
          w(msg);
        } else this.stdoutNoise.push(line);
      }
    });
    // If the server dies, answer every outstanding request with an error at once.
    this.proc.on('close', () => {
      for (const [id, w] of this.waiting) w({ jsonrpc: '2.0', id, error: { code: -1, message: 'server exited' } });
      this.waiting.clear();
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (c) => {
      this.stderr += c;
    });
  }
  /** @param {string} method @param {object} [params] */
  request(method, params) {
    const id = this.nextId++;
    const p = new Promise((resolve, reject) => {
      if (this.proc.exitCode !== null) return reject(new Error(`server exited before ${method}; stderr: ${this.stderr}`));
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}; stderr: ${this.stderr}`)), 30000);
      this.waiting.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return p;
  }
  /** @param {string} method @param {object} [params] */
  notify(method, params) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }
  async init() {
    const r = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    this.notify('notifications/initialized');
    return r;
  }
  /** Call a tool; returns {isError, data, text}. */
  async call(name, args) {
    const r = await this.request('tools/call', { name, arguments: args });
    if (r.error) throw new Error(`JSON-RPC error: ${r.error.message}`);
    const text = r.result.content[0].text;
    return { isError: r.result.isError === true, data: r.result.structuredContent, text };
  }
  /** Call a tool that must succeed. */
  async ok(name, args) {
    const r = await this.call(name, args);
    if (r.isError) throw new Error(`${name} failed: ${r.text}`);
    return r.data;
  }
  /** Close stdin and wait for the server to exit (at most 10 s; a server that already died is fine). */
  async close() {
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) return;
    const exited = new Promise((r) => this.proc.once('close', r));
    this.proc.stdin.end();
    const timer = setTimeout(() => this.proc.kill('SIGKILL'), 10000);
    await exited;
    clearTimeout(timer);
  }
  /** Network-trap lines written by test/network-trap.js. */
  trapHits() {
    return this.stderr.split('\n').filter((l) => l.startsWith('NETWORK-TRAP'));
  }
}

/**
 * A full match between two MCP servers, with the test acting as both assistants and the chat.
 * @returns {Promise<{a: any, b: any, ra: any, rb: any}>}
 */
async function mcpMatch(A, B, { deal = 'DEAL-001', entryA = 'example.com', entryB = 'example.com', retry = false } = {}) {
  const pa = await A.ok('prepare', { deal_ref: deal, entry: entryA });
  const pb = await B.ok('prepare', { deal_ref: deal, entry: entryB });
  const extra = retry ? { retry_agreed: true } : {};
  const s1 = await A.ok('start', Object.assign({ deal_ref: deal, their_commitment: pb.sealed_fingerprint }, extra));
  const s2 = await B.ok('respond', Object.assign({ deal_ref: deal, their_commitment: pa.sealed_fingerprint, block: s1.send_this_block }, extra));
  const s3 = await A.ok('take_block', { deal_ref: deal, block: s2.send_this_block });
  const s4 = await B.ok('take_block', { deal_ref: deal, block: s3.send_this_block });
  const s5 = await A.ok('take_block', { deal_ref: deal, block: s4.send_this_block });
  if (!s4.finished || !s5.finished) throw new Error('match did not finish');
  return { a: pa, b: pb, ra: await A.ok('result', { deal_ref: deal }), rb: await B.ok('result', { deal_ref: deal }), steps: [s1, s2, s3, s4, s5] };
}

module.exports = { McpClient, mcpMatch, BIN, TRAP };
