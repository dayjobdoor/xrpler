# xrpler

A pi package for the XRP Ledger and Xahau: extensions, skills and an MCP server. What is where: [README.md](README.md#contents).

Run `bun run check` before committing, and `bun run test:live` after changing `skills/xrp-dev`.

## Always

- No keys, seeds or tokens in the repo, skills or tests. Testnet only in examples.
- Only `xrpl_sign_and_submit` and `xrpl_multisign` sign, each after the user approves in pi. Every other ledger tool only reads; a new one must too.
- Tax records (`extensions/tax/`) are append-only files on the user's machine: never serve them over MCP or copy anything from a user's `~/.xrpler` into the repo (public ledger transactions are fine as fixtures).
- `docs/` says what xrpler should do; the code decides what it does (commands, defaults, dependencies), and documents only quote it. When they disagree, correct the document in the same change. If the code looks wrong instead, say so and leave the intent as written.
- Adding or removing a requirement in `docs/` is the owner's decision; correcting a stale fact is not.

## Before changing

| What | Read or keep to |
|---|---|
| A tool, command, text the user sees, or MCP server | [docs/agents/tools.md](docs/agents/tools.md) |
| Code that fetches or parses | [docs/agents/readers.md](docs/agents/readers.md) |
| `skills/`, or code that uses xrp-dev | [docs/agents/skills.md](docs/agents/skills.md). `xrpl-agent-wallet`, `xrpl-payments` and `xrpl-trading` are XRPLF's: never edit them by hand |
| The tax engine | A rule changes only with its source in [sources.md](docs/tax/sources.md) and its choice in [rules.md](docs/tax/rules.md); nothing may say how a user's own case is taxed |
| What a tool gives or leaves out | [requirements.md](docs/requirements.md), with sources in [references.md](docs/references.md) |
|The version, or `publish.yml`|[docs/maintenance.md](docs/maintenance.md)|
| How parts fit, signing, dependencies, checks | [architecture.md](docs/architecture.md), [security.md](docs/security.md), [tech.md](docs/tech.md) (what is not used, and why), [testing.md](docs/testing.md) |
