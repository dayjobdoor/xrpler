# Technology choices

What xrpler deliberately does not use, and why. What to install and use is in the [README](../README.md).

## Runtimes

xrpler does not need Node.js. Pi is a Bun program and loads the extensions itself.

| Part | Bun | workerd |
|---|---|---|
| Readers, the tax engine | yes | yes, without `nodejs_compat` |
| MCP server | `mcp/stdio.ts` | `mcp/worker.ts` |
| Extensions | inside Pi | no: they draw in Pi's terminal or keep the tax records in files |

What the extensions take from `node:` modules (files, processes) is Bun's own implementation; the web has no equivalent for it.

## Pi features not used

- `@earendil-works/pi-durable` is a separate, experimental agent harness (its own conversations, storage and model loop) for building agents, not a library for extensions inside Pi; Pi already keeps xrpler's state in its sessions.
- An `xrpler.json` config file is not needed either: the few settings are environment variables, which Pi passes as is, and the tax records keep their own settings beside them.

## Pi's environment variables xrpler does not read

| Variable | Why it does not matter to xrpler |
|---|---|
| `PI_PACKAGE_DIR`, `PI_CODING_AGENT_DIR` | Nothing to configure: assets are found next to the extensions, and xrpler's own files, the tax records, go under `XRPLER_HOME` |
| `PI_SESSION_ID`, `PI_SESSION_FILE`, `PI_PROVIDER`, `PI_MODEL`, `PI_REASONING_LEVEL` | Set by Pi for the bash tool; xrpler does not read them |

The rest of Pi's variables (`PI_SKIP_VERSION_CHECK`, `PI_CACHE_RETENTION`, `PI_TUI_ESC_TIMEOUT`, ...) are about Pi itself and change nothing in xrpler.
