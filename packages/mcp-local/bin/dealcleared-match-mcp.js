#!/usr/bin/env node
// @ts-check
'use strict';
/**
 * DealCleared Match local MCP server (stdio). Run it on your own machine, for example:
 *   npx --yes /path/to/dealcleared/packages/mcp-local
 * It reads JSON-RPC messages on stdin and writes replies on stdout. It makes no network calls.
 */
const { serve } = require('../lib/server.js');

serve(process.stdin, process.stdout, { home: process.env.DEALCLEARED_MATCH_HOME }).catch((e) => {
  process.stderr.write(`dealcleared-match-mcp: ${e && e.stack ? e.stack : e}\n`);
  process.exit(1);
});
