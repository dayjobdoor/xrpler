# Architecture

Which part does what, and how data moves between them. Where each part lives is in the [README](../README.md#contents); the rules for changing one are in [AGENTS.md](https://github.com/dayjobdoor/xrpler/blob/main/AGENTS.md) and [agents/](agents/).

## Duties

- **Readers** fetch and parse: ledger nodes, exchanges, feeds, specs. They know nothing of Pi and use web APIs only, so they also run on workerd.
- **Tools and commands** turn a reader's answer into text and structured data for the model, or a panel for the user.
- **The account, token, supply, market comparison, derivatives, ecosystem, DEX, AMM and lending tools** are defined once, without Pi. Pi registers them, and the MCP server serves the same definitions to hosts that load no Pi extensions.
- **The wallet** is the only part that signs.
- **The tax records** read the account's history into files on the user's machine and calculate each year from them. The files only grow: a corrected answer is a new line.

## Signing

One transaction goes through these steps, and stops at the first that fails:

1. Dry-run it on the node.
2. Fill in the fee, the sequence and the last ledger it may enter.
3. Show the preview, and wait for the user's approval in Pi. The dialog opens on No, so an Enter meant for the editor signs nothing.
4. Sign and submit.
5. Wait for the validated result, and read the balance again.

What the preview must show, and what is refused, is in [security.md](security.md#signing).

## State

- Pi loads each extension on its own, so what several of them share (the network, the seed, the footer, a tax read under way) is kept once per process.
- A balance still being read when the network switches is kept with the network it was read from, so the footer and card never show one network's balance under another.

## Pi integration

- **System prompt**: one line, added through `promptGuidelines` so Pi patches only that section and the provider's prompt cache survives: "For XRP Ledger, XRP, RLUSD, Xahau or Japanese crypto tax questions, read the xrpler skill first; never ask for, read or print a seed or private key."
- **Tool prompt**: every tool carries a one-line `promptSnippet`, and the ones with rules add `promptGuidelines`. In the prompt: `xrpl_wallet`, `xrpl_sign_and_submit`, `xrpl_price`, `xrpl_news`, `xrpl_xls`, `xrpl_tx`, `xrpl_definitions`, `xrpl_nfts`, `xrpl_account`, `xrpl_token`, `xrpl_supply`, `xrpl_markets`, `xrpl_derivatives`, `xrpl_ecosystem`, `xrpl_orderbook`, `xrpl_amm`, `xrpl_simulate`, `xrpl_lending`. `deferred`, out of every prompt: `xrpl_multisign`, `xrpl_tax`, `xrpl_positions`, `xrpl_source`, `xrpl_amendments`, `xrpl_validators`, `xrpl_nft` and `xrpl_did`. The model reaches them through codemode (Pi turns it on when an MCP server with `codemode` exposure connects, as `xrpl-docs` and `xrpdev` are registered; a `deferred` one would turn on `tool_search` instead) or `tool_search` when enabled (`--tools +tool_search`). With neither active, as under `PI_OFFLINE`, only the commands reach them (`/xrp amendments|validators|nfts|did|positions|tax`); `xrpl_source`, `xrpl_multisign` and `xrpl_nft` have none.
- **codemode**: every tool is in the `xrpler` namespace (aliases `xrpl`, `xahau`), with annotations (read-only or not, open world), and every tool declares an `outputSchema` and returns `structuredContent`, so codemode scripts get typed data instead of text.
