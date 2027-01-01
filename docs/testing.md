# Testing

What each check proves. The commands are in the [README](../README.md#development); they allow a test 30 seconds, as a busy machine takes several times longer than Bun's default of 5.

`bun run check` reaches no network and passes in any order (tried on 2026-12-24 with outside connections blocked and with `--randomize`). `bun run test:live` depends on public services with limits per address: a failure that names a rate limit or a timeout is run again alone, later, before the code is suspected. CoinGecko's limit is the smallest, so a new live test compares with an exchange instead.

| What must hold | Proved by |
|---|---|
| Readers use web APIs only | `tsc -p test/workerd`, part of `bun run check`; `bun run test:workerd` bundles them, refusing any Node or Bun module, and calls each on workerd against the live APIs, then every tool of the MCP server over HTTP; a reader that reports a failed read or finds nothing fails |
| Nothing needs Node.js | every command here runs with only `bun` (and Pi) on the PATH; tried by hand on 2026-12-23 |
| Every `skills/xrp-dev` example typechecks and runs, and every `skills/xrpl-defi` transaction encodes | `test/skills.test.ts` |
| The Python deposit program in `skills/xrpl-knowledge/references/accepting.md` credits only delivered XRP, and no deposit twice | `test/deposits.test.ts`, on the system's `python3` without xrpl-py; skipped where there is none |
| The WebSocket watcher in `skills/xrpl-knowledge/references/api.md` loses no payment and counts none twice when it crashes, or when the server skips ledgers | `test/watch.test.ts`, with xrpl.js replaced by a scripted server |
| Skills, manifests and the npm package's contents agree; each theme fits Pi's schema and is readable | `scripts/check.ts`, part of `bun run check` |
| The tax engine reproduces 国税庁's worked examples to the yen | `test/tax-engine.test.ts` |
| The MCP server speaks its protocol versions, over stdio and HTTP | `test/mcp-server.test.ts` |
| Nodes, price sites and feeds still answer as the readers expect; the testnet examples work | the tests marked `live:`, run by `bun run test:live` |
| Every push to `main` and every pull request passes on Linux | `.github/workflows/check.yml` runs `bun run check`; the live and workerd tests are run by hand |
| What a user sees in Pi: panels, dialogs, a signature, exported files, which tools a question calls | [verify-xrpler](https://github.com/dayjobdoor/xrpler/blob/main/.agents/skills/verify-xrpler/SKILL.md), by hand after a change to them; it types into a real Pi and keeps the screens |
| OpenClaw loads the bundle | by hand, below |

## OpenClaw verification

xrpler was checked with `ghcr.io/openclaw/openclaw` 2026.12.17 in Docker: `plugins inspect xrpler` shows `Bundle format: agent (Agent Plugins)`, the skills are ready, and an `xrpl-docs` tool call returns documentation.

The `xrpler` stdio server was checked with the `openclaw` npm package 2026.12.17 under a throwaway HOME: `plugins install <repo> --link --force --accept-capabilities` lists `xrpler` among the bundle's MCP servers, OpenClaw expands `${PLUGIN_ROOT}` to the plugin root, starts `bun mcp/stdio.ts` and exposes the server's `xrpler__xrpl_*` tools. Checked with 2026.12.20 on 2026-12-25, from the npm tarball and from a clone after `bun install`: both install, the nine skills are ready and both MCP servers are listed. That version refuses a checkout whose `node_modules` holds a dangling link (`could not resolve symlink target`), as an upgrade in place can leave: remove `node_modules` and run `bun install` again. The npm tarball's `xrpler-mcp` lists the same tools under bun without the peer dependencies, which are optional for that reason.
