# Changing tools, commands and MCP servers

## Tools

- A tool's first sentence says what it answers in the user's words: codemode and tool search rank and show it.
- A read-only ledger or market tool that other hosts can use is a `ReadTool` (`extensions/tool.ts`), defined without Pi. Add it to the list in `mcp/tools.ts`: `extensions/defi.ts` registers that list in Pi and `mcp/` serves it, so nothing else is needed. Rarely used ones set `deferred: true`.
- A tool registered in Pi directly gets `namespace: XRPLER`, `annotations` and a `promptSnippet`. Rarely used ones are `exposure: "deferred"`; ones returning data codemode scripts would use declare `outputSchema` and return `structuredContent`.
- Codemode scripts and other hosts read answers by field name, so one thing has one name and type in every tool: `ledgerIndex` for the ledger read, `closeTime` for when it closed, `readAt` for when xrpler read a source, `truncated` for a list cut short, `account` for the account asked about (`poolAccount` for an AMM's own), `rpc` for the node, `failed` for what could not be read. Percentages are numbers, in names ending in `Percent`. Amounts read from a ledger are decimal strings, estimates numbers. A list or figure that is `null` was not read or does not apply; none is `[]` or 0. Renaming a published field breaks its readers.
- A deferred tool is out of the prompt, so the model may miss it and fetch the data itself. After adding or deferring one, ask Pi a question it should answer and look at which tools were called ([verify-xrpler](https://github.com/dayjobdoor/xrpler/blob/main/.agents/skills/verify-xrpler/SKILL.md), `ask`).

## Text

- What the user reads in Pi (notify, widgets, dialogs, command descriptions) goes through `t({ en, ja })` from `extensions/i18n.ts`.
- Tool results the model reads stay English, except short status lines shared with commands.
- The signing preview's rows also stay English, as in XRPLF's ceremony; its warnings go through `t()`.
- Tests run with `XRPLER_LANG=en` (`test/setup.ts`).

## MCP servers xrpler connects to

- Without credentials: `mcp.json`, in the subset of the Agent Plugins schema we use (`type` `stdio` or `streamable-http`, `url`, `headers`, `command`, `args`, `env`). The spec forbids secrets and `${VAR}` expansion there, except `${PLUGIN_ROOT}` and `${PLUGIN_DATA}`.
- With a token: `PI_ONLY_SERVERS` in `extensions/mcp.ts`, the token as `${VAR}`.
- Options only Pi knows: `PI_OPTIONS` in the same file.
