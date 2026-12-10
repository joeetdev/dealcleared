# DealCleared Match: local MCP server

A small [MCP](https://modelcontextprotocol.io) server that runs **on your own machine** and lets your
own AI assistant run a DealCleared Match check for you: is the other party's entry (for example, a
buyer's website) the same as yours? The answer is only **Same** or **Different**.

It uses the same core code as the DealCleared Match page (`core/` holds byte-identical copies of the
repository's `src/core.js`, `src/themis.js`, `src/transport.js` and the vendored Themis files; a
test checks this), so the protocol, the checks on what you type, the sealed fingerprints, the check
codes and the run limit are exactly the same.

## Read this first: what stays where

- **Your entry stays on your machine.** The server makes **no network connections** at all. It only
  reads and writes JSON on its standard input and output, and writes two kinds of local file (see
  below). A test runs full matches with every network function trapped and requires zero calls.
- **But your entry is visible to your own AI assistant.** You give the entry to the assistant, the
  assistant passes it to this server, and the server's replies (for example "You are checking:
  example.com") go back to the assistant. Whoever runs your assistant (its provider, and any logs or
  memory it keeps) may therefore see your entry. If that is not acceptable for a deal, use the
  DealCleared Match page instead, where the entry never leaves your browser.
- **The other side only ever gets** your sealed fingerprint and your blocks (two of the four). Neither reveals your
  entry. Your *opening* (which does) is written to a file on your machine and is never put in a tool
  reply, so the assistant cannot paste it by mistake.
- **The public `dealcleared.com/mcp` never runs a match.** It is a separate, public service for
  information only. Matches run only here, locally, or in the page.

## Install and run

You need Node.js 20 or later. There are no dependencies to install.

From a checkout of the repository:

```sh
npx --yes ./packages/mcp-local        # runs the server on stdio (your MCP client normally does this)
```

Typical MCP client configuration (the exact file depends on your assistant):

```json
{
  "mcpServers": {
    "dealcleared-match": {
      "command": "npx",
      "args": ["--yes", "/path/to/dealcleared/packages/mcp-local"]
    }
  }
}
```

You can also pack it (`npm pack ./packages/mcp-local`) and point `npx` at the `.tgz`. Before you
rely on it, check out a tagged release and run `node test/run.js` in the repository root.

Data folder: `~/.dealcleared-match/` (set `DEALCLEARED_MATCH_HOME` to use another folder). It holds:

- `runs.json`: the run counter, with deal references and times only, never an entry;
- `openings/<deal>-<id>.txt`: your private openings, readable only by you (file mode 0600).

Licence: Apache-2.0, see `core/LICENSE` and `core/NOTICE` (copies of the repository's files).

## Tools

| Tool | What it does |
|---|---|
| `prepare` | Seals your entry for a deal: `deal_ref` and `entry` (a website domain), or `fields` (and optionally `schema`) for a list. Returns what will be checked (international names in both forms), the **sealed fingerprint** to post to the other side, and where your opening was saved. |
| `start` | For the side that starts: takes the other side's fingerprint (`their_commitment`) and returns block 1 to send. Against the page, the fingerprint may be left out: it arrives in their reply. |
| `respond` | For the other side: takes their fingerprint and their block 1, and returns block 2 to send. Against the page, pass their whole message as `block`: it carries their fingerprint. |
| `take_block` | Takes each next block (or the page's whole message) from the other side and returns the block to send back, if any. A damaged or wrong block is refused without ending the run. |
| `result` | **Same** or **Different**, the **check code**, both fingerprints and a record of the check. |
| `verify_commitment` | Checks an opening (text or file path) against a posted fingerprint, for example in a dispute. |

The flow: agree a deal reference and who starts, `prepare`, swap sealed fingerprints, `start` or
`respond`, pass blocks with `take_block` until it finishes, then `result`.

Every reply comes twice: `send_this_block` (the bare block, for another copy of this server) and
`send_this_message` (a whole message: a sentence, on steps 1 and 2 this side's fingerprint, then
the block). Whatever you pass in as `block` (a bare block, a block with a chat app's name in front,
or a whole message), only the block itself is used, and the check code is computed over its one
canonical form, so text around a block cannot change the code.

**Against someone using the page.** The page makes the deal reference itself and puts the
fingerprint and the block of steps 1 and 2 in one message. Pass their whole message to `respond` or
`take_block` (the deal reference is in it: `DEALCLEARED|v1|<reference>|…`), and send them
`send_this_message`. Tested both ways round, with Same and Different and matching check codes, in
Node and with the real page in Chromium, Firefox and WebKit.
**Read your check codes to each other** (80 bits, 20 characters in five groups), ideally by phone, not through whoever carries the blocks. If they differ, treat the check as failed.

## Limits

Everything in the repository's `README.md` ("What it cannot prevent") and `SECURITY.md` applies. In
addition:

- Your assistant sees your entry (above), and it decides what to send to the other side. The tools
  tell it to send only fingerprints and blocks, but they cannot force it to. Watch what it sends.
- The run limit is kept in your data folder. Deleting it, or using another folder or machine, resets
  it, just as clearing browser data does for the page. The real protection is that every run needs
  the other side, live.
- Runs in progress live in the server's memory. If the server restarts mid-run, start again with
  `prepare`. A run is only counted when this side is about to learn or reveal the result (block 2
  if you started, block 3 otherwise), so an abandoned or stale exchange does not use it up.
