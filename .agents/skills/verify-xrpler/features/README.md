# xrpler verification map

The maintained source for verifying what a user sees of xrpler. Read this index, then use the feature's file as the recipe.

## Baseline preconditions

- `$X doctor` passes, with `X=.agents/skills/verify-xrpler/scripts/xrpler.ts` from the repo root.
- Public nodes and price sites are reachable. They limit requests: `tooBusy`, "rate limit" or "limiting requests" on a screen is theirs, not xrpler's. Wait a minute and run again.
- Never drive a pi that this skill did not start.

## Driving conventions

- Every block here runs as it stands. Each starts from a fresh pi, so nothing carries over between blocks.
- Wait for text, not time. Text is English (`--lang en`); for a change to Japanese text run it again with `--lang ja`.
- Testnet unless the feature has data only on mainnet. Reading mainnet is free of risk; signing there is off.

## Proof and skip reporting

- Name the run after the feature ID, and quote the evidence folder.
- Report a way in that was not driven as not driven, with the reason. Another way in does not cover it.
- When a precondition fails, say so. Do not loosen the regex until it passes.

## Feature entry contract

Each file has an H1, one paragraph, and four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with xrpler.ts`, `Gotchas`.

## Features

- [Panels](./panels.md): prices, order book, AMM, amendments, news, network switch.
- [Wallet and signing](./wallet.md): test funds, QR code, approving and declining a payment.
- [Answers](./answers.md): the model finds the right tool or skill.
- [Tax records](./tax.md): recording an address, the year's figures, the export.

Not mapped yet: `/xrp nfts`, `/xrp did`, `/xrp lending`, `/xrp positions`, multisigning, and the MCP server (`test/mcp-server.test.ts`).
