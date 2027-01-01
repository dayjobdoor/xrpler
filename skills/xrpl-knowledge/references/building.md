# DeFi, contracts and developer facts

Checked 2026-12-24, on the ledger where numbers are given. How to build a transaction: skill `xrpl-defi`.

## Can it run smart contracts?

| | Where | Status |
|---|---|---|
| Smart contracts (XLS-101) | XRPL | Draft; no network runs them |
| Smart escrows (XLS-100) | XRPL | In xrpld 3.5.0 but switched off (`Supported::No`), and finishing one is unfinished. Try on WASM Devnet: `https://wasm-devnet.dev.ripplex.io:51234`, NetworkID 5001 |
| Hooks | Xahau, another chain | Live ([xahau.md](xahau.md)) |
| Solidity | XRPL EVM Sidechain, another chain | Live since 2025; about 300 transactions a day by sample |

## XRPL EVM Sidechain

- Chain id 1440000, gas in XRP (18 decimals there, 6 on the XRPL), 15 validators let in by vote ([docs](https://docs.xrplevm.org)).
- XRP crosses through [Axelar](https://docs.xrplevm.org/pages/bridge.md): gateway `rfmS3zqrQrka8wVyhXifEeyTwe8AMz2Yhw`, which held 1.67 million XRP. The trust is in Axelar's signers. A payment there without the right memo is not a bridge transfer and may be lost: use the front end [the docs name](https://docs.xrplevm.org/pages/users/using-the-bridge/transfer-xrp-with-axelar.md), Squid Router, both ways.
- **Cost and time on 2026-12-24**: about 0.008 XRP to go there and 0.22 XRP to come back, by Axelar's own estimate, which moves; recent transfers took 19 to 47 seconds. One marked "not approved" usually paid too little gas and can be [completed later](https://docs.xrplevm.org/pages/bridge/manually-relay-messages.md).
- [Wormhole](https://docs.xrplevm.org/pages/bridge/wormhole/supported-tokens.md) carries RLUSD and USDC.e there; for XRP use Axelar. **Three tokens there are called USDC**: USDC.xrpl (the XRPL's, through Axelar), USDC.axl (Axelar's) and USDC.e (Wormhole's). Go back over the bridge you came by.
- Little is deposited in its apps: US$18,216 by [DefiLlama](https://api.llama.fi/v2/chains), against 25 million on the XRPL.
- The XRPL's own bridge feature, XChainBridge, is [obsolete since xrpld 3.5.0](https://xrpl.org/blog/2026/xrpld-3.5.0) and connects nothing.
- `PREVRANDAO` is constant there: no randomness.

## AMM and DEX, what people get wrong

From [xrpl.org](https://xrpl.org/docs/concepts/tokens/decentralized-exchange/automated-market-makers.md):

- The trading fee is 0 to 1%, set by the votes of up to 8 liquidity providers, weighted by share.
- The auction slot lasts 24 hours. Its holder and up to 4 accounts **pay** a tenth of the trading fee. The least bid is LP tokens × fee / 25. Whoever is outbid gets back the part for the time left; the rest is burned.
- Putting in one asset pays the fee on half, in effect; both assets in proportion pay none. Creating a pool burns 0.2 XRP.
- Price moves cost a provider money against just holding ("impermanent loss"); fees may or may not cover it. For a pool of two assets, before fees: 5.7% if one price doubles or halves against the other, 20% if it goes to four times or a quarter (2√r / (1 + r) − 1). Japan's 国税庁 FAQ of 2026-12-23 says nothing on putting coins into a pool: that is a question for a 税理士.
- An issuer can freeze its token in a pool, and claw its part back with AMMClawback. Tokens with clawback **are** allowed in pools: RLUSD is in one, whatever an older line on xrpl.org says.
- Offers bridge through XRP by themselves; payments only along paths. Permissioned offers never use the AMM.
- An NFT's royalty is 0 to 50% and applies only to resale at a price: a free transfer avoids it.

## How fast, how used, how much burned

- **Actual load**: about 27 transactions a second over a week, 36 at the time of checking, a ledger every 3.9 seconds. Count it again from the last ledgers.
- **"1,500 TPS"** is a [2017 benchmark](https://xrpl.org/blog/2017/high-scalability-xrp-ledger), not something seen on the network. Neither xrpl.org nor ripple.com states it today.
- A third or more of transactions were `Batch` (1,268 of 3,002 in ten ledgers on 2026-12-24), mostly bots paying themselves. A record count is not a record of use.
- 14.49 million XRP burned since the start, about 900 a day. At that rate burning does not matter to supply.

## Quantum computers

Ripple and the Foundation on [xrpl.org, 2026-12-23](https://xrpl.org/blog/2026/accelerating-post-quantum-readiness-on-xrpl), and the [Foundation](https://pages.xrpl.foundation/quantum-migration), 2026-12-16:

- No computer can break the keys today, and holders need to do nothing now. An account can later take a new key and keep its address.
- Quantum-safe signatures are tested on AlphaNet, a test network (ML-DSA-44, Falcon-512, UOV, SHRINCS). None is on mainnet and none is chosen. **Targets, moved up from 2028**: a detailed plan in January 2027, signatures ready for the validators' vote by the end of March 2027, the full change during 2027. These are plans; the vote decides. A [draft standard](https://github.com/XRPLF/XRPL-Standards/discussions/295) exists. The line on xrpl.org that nothing is planned dates from 2020.
- Accounts that have sent a transaction have shown their public key. Press reports say about 60% of the XRP outside escrow; I found no original count.
- Whoever asks for a secret or a transfer "to migrate to quantum-safe" is a thief.

## Energy

- The one filed figure found: about 456,000 kWh and 153 t CO2e a year for XRP on all its chains, in a [MiCA white paper](https://white-paper.crypto-risk-metrics.com/2026-01-06-White-paper-Ripple-XRP-FFG-42PHJB2BS.pdf) notified 2026-01-06 (not written by Ripple). [Digiconomist](https://digiconomist.net/bitcoin-energy-consumption) puts Bitcoin at some 150 TWh, hundreds of thousands of times more; it is one researcher's index.
- "0.0079 kWh per transaction" is older and could not be traced to its source. "Carbon neutral" means offsets were bought.

## SDKs and tools

| Library | Newest on 2026-12-24 | What breaks |
|---|---|---|
| [`xrpl`](https://github.com/XRPLF/xrpl.js/releases) (JavaScript) | 6.0.0, 12-16 | In [SKILL.md](../SKILL.md): strings from `dropsToXrp`, Node 22.12 |
| [`xrpl-py`](https://raw.githubusercontent.com/XRPLF/xrpl-py/main/CHANGELOG.md) | 5.2.2, 12-17 | Hostile JSON can hang `from_xrpl` for minutes; the [fix](https://raw.githubusercontent.com/XRPLF/xrpl-py/main/CHANGELOG.md) is only in the beta 5.2.3b0. **The package is `xrpl-py`, the import `xrpl`: PyPI has no `xrpl`** (2026-12-24). Python 3.10; no longer builds Xahau's hook transactions |
| [`xrpl4j`](https://raw.githubusercontent.com/XRPLF/xrpl4j/main/V7_MIGRATION.md) | 7.0.0, 12-17 | `Issue` is an interface; bridge types gone |
| [`xrpl-go`](https://pkg.go.dev/github.com/XRPLF/xrpl-go) | 0.4.0, 12-17 | The module is now `github.com/XRPLF/xrpl-go`; Peersyst's path stops at 0.3.1. [One mnemonic can give another address](https://raw.githubusercontent.com/Peersyst/xrpl-go/main/CHANGELOG.md) than before |
| [`xrpl-rust`](https://docs.rs/crate/xrpl-rust/latest) | 1.3.0, 08-18 (2.0.0 is a beta) | Now at `github.com/XRPLF/xrpl-rust` |
| `xahau` (JavaScript), for Xahau | 4.3.0, 11-09 | `xahau-py` has stood still since 2024 |

- **Keys differ between libraries, and a mistake shows an empty account, not an error.** Xaman's secret numbers are secp256k1; `Wallet.from_secret_numbers` in xrpl-py takes them as ed25519 unless told `algorithm=CryptoAlgorithm.SECP256K1` ([source](https://github.com/XRPLF/xrpl-py/blob/main/xrpl/wallet/main.py)). Compare the address first.
- **Tested on 2026-12-24**: watching deposits, in skill `xrp-dev` with the same loop for xrpl.js 6. Issuing an MPT with xrpl-py 5.2.2: `MPTokenIssuanceCreate(account=…, asset_scale=2, maximum_amount="100000", flags=MPTokenIssuanceCreateFlag.TF_MPT_CAN_TRANSFER)`, every model from `xrpl.models` and with keyword arguments only; the id is `result["meta"]["mpt_issuance_id"]`; the holder sends `MPTokenAuthorize(account=…, mptoken_issuance_id=…)`; then `Payment` with `amount=MPTAmount(mpt_issuance_id=…, value="…")`, where `value` is in the smallest unit. Each through `xrpl.transaction.submit_and_wait(tx, client, wallet)`.
- **For agents** ([xrpl.org's list](https://xrpl.org/resources/dev-tools/ai-tools.md)): the documentation over MCP at `https://mcp.xrpledger.ai`, with `https://xrpl.org/mcp` as backup. The "XRPL AI Starter Kit" is three skills ([start here](https://xrpl.org/docs/agents/getting-started-with-agentic-transactions)), `xrpl-agent-wallet`, `xrpl-payments` and `xrpl-trading`; xrpler already has them. Paying over HTTP, x402 and MPP: [agents.md](agents.md).

## Reporting a security hole

Never try it on a mainnet, and tell nobody else before it is fixed.

| In | Write to |
|---|---|
| xrpld, Clio, xrpl.js, xrpl-py, xrpl4j; RLUSD's contracts; the EVM sidechain; Ripple's products | `bugs@ripple.com`, to be let into the private program on Bugcrowd; the report itself goes there ([Ripple](https://ripple.com/legal/bug-bounty/), [SECURITY.md](https://github.com/XRPLF/xrpld/blob/develop/SECURITY.md)). Rewards are not published |
| Xahau | `bugs@xahau.network` ([SECURITY.md](https://github.com/Xahau/xahaud/security/policy)) |
| Xaman | `support@xaman.app` ([policy](https://raw.githubusercontent.com/XRPL-Labs/Xaman-Issue-Tracker/master/RESPONSIBLE-DISCLOSURE.md)) |
| Interledger, Rafiki | `tech@interledger.org` ([security.txt](https://interledger.org/.well-known/security.txt)) |
| Evernode | No policy was found |

A public contest on the lending code in late 2025 paid 54 researchers $200,000 for 94 findings, 15 of them critical ([RippleX](https://dev.to/ripplexdev/the-road-toward-mainnet-a-security-first-approach-to-xrpl-lending-protocol-3bn6)).

## Talking to a server

- **API version**: a server answers in v1 unless asked; xrpl.js since 4.0 and xrpl-py since 3.0 ask for v2. In [v2](https://github.com/XRPLF/xrpld/blob/3.5.0/API-VERSION-2.md) the transaction is in `tx_json` with `hash` beside it, and a Payment shows `DeliverMax`, not `Amount`.
- **New in [3.5.0](https://github.com/XRPLF/xrpld/blob/3.5.0/API-CHANGELOG.md)**, for every version: `account_currencies` and `noripple_check` come in pages (follow `marker`), `owner_info` is for admins only, a WebSocket request over 1,000,000 bytes closes the connection, a batch holds 100 requests.
- **What `actNotFound`, `tooBusy` and the other errors mean, and watching over WebSocket without gaps**: [api.md](api.md).
- **Limits seen on 2026-12-25**: xrplcluster.com allows 2,000 units in 10 seconds, 10,000 in 60 and 500,000 in an hour, where one large `account_tx` can use up the ten seconds. **It refuses with HTTP 200** and `"error": "tooBusy"`, so watching for 429 is not enough. Ripple's `s1` and `s2` state no number and are "not for sustained or business use". For production run a server, or pay for one from [this list](https://xrpl.org/docs/tutorials/public-servers.md).
- **Submitting safely**: set `LastLedgerSequence` (xrpl.org advises 4 ledgers ahead, the libraries use 20), then wait until the transaction is validated or that ledger has passed. Only then is it safe to send again. `terQUEUED` is not a failure: it waits for a later ledger, at most 10 per account.
- **Money coming in**: [accepting.md](accepting.md).
- **Money for builders**: [XRPL Commons](https://xrpl-commons.org/accelerate/funding-support) says its grants are "open to applications", for teams with a working prototype, and its [startup program](https://xrpl-commons.org/accelerate/aquarium-incubator) takes applicants. [XRPL Grants](https://xrplgrants.org/), and RippleX's programs are by invitation. XRPL Commons [listed](https://hackathons.xrpl-commons.org) no open hackathon; the [NUS FinTech Summit](https://nus-fintech-summit-2027.devpost.com/) with a Ripple track took entries until 2027-01-12. On Xahau, InFTF's [Tugi grants](https://inftf.org/tugi) give 60,000 XAH each, by email, with no deadline; a trial it may end. All programs: [xrpl.org](https://xrpl.org/community/funding). "1 billion XRP in grants" is an old headline. Free courses: [XRPL Academy](https://academy.xrpl-commons.org) and others on the same page. For Interledger, the Foundation's [call for papers](https://interledger.org/grant/call-for-papers/) is open until 2027-01-17; its other grants of 2026 are closed.
