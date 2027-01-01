# RLUSD, other stablecoins, tokenized assets, wrapped XRP

Checked 2026-12-24. Amounts were read from the ledger on 12-23: read them again with `xrpl_token`.

## RLUSD

- **Issuer**: Standard Custody & Trust Company, LLC, a New York trust company under NYDFS. The terms call it by its trade name, Ripple Custody & Trust Co. (RCTC). Since 2026-10-26 Ripple National Trust Bank holds a security interest in the reserve for holders ([terms](https://ripple.com/legal/stablecoin/)).
- **Reserve**: the attestation for 2026-10-30, by Deloitte & Touche, counts 2,431,297,558 RLUSD against $2,563,810,766: 70% Treasury bills, 15% government money funds, 15% bank deposits. A new one is due within 30 days of each month's end ([list](https://ripple.com/products/stablecoin/transparency/)). An attestation is not a full audit.
- **Redemption**: only customers who signed Ripple's agreement can redeem with it. Everyone else sells on a market. Sending RLUSD to the issuer's address on the XRPL is not a redemption. The issuer has `depositAuth` set, so the ledger refuses it (`tecDST_TAG_NEEDED`, `tecNO_PERMISSION`; simulated 2026-12-25): the coins stay with the sender, and only the fee is gone. Accounts that Ripple has approved do get through.
- **Freeze and clawback**: the terms allow freezing an address and burning its RLUSD, with or without notice, for law or Ripple's compliance policy; the XRPL issuer has clawback enabled. The October report counts 40,845,373 frozen units, up from 304,308 two weeks before. It does not say why; between the two reports Ripple froze about 40.5 million stolen from Binance, **on Ethereum** ([history.md](history.md)). On the XRPL one empty trust line was frozen ([accepting.md](accepting.md)). The issuer signs with a list of 26 where two signatures can be enough (quorum 25, eight of them weigh 24).
- **Chains** ([addresses](https://docs.ripple.com/products/stablecoin/overview/token-addresses)): XRPL and Ethereum `0x8292Bb45bf1Ee4d140127049757C2E0fF06317eD` hold nearly all; Base, Optimism, Ink, Unichain, Robinhood Chain and the XRPL EVM share `0x8d58c0c60b8d6b88fa98b291a646db34d0f98258`. All chains now: `https://api.ripple.com/v1/stablecoin/market-cap/RLUSD/total`.
- **Test networks**: `rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG` on testnet and devnet ([Ripple](https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl)). The older `rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV`, still in many guides and in XRPLF's `xrpl-payments` skill, issues nothing since the reset of 2026-11-25.
- **Where it is allowed**: no RLUSD white paper is in [ESMA's register](https://www.esma.europa.eu/sites/default/files/2024-12/EMTWP.csv) for the EU. A MiCA-licensed firm must stop services for stablecoins without MiCA approval and clear out old holdings by about 2027-01-08; only selling, converting, withdrawing and safekeeping go on until then ([ESMA, 2026-10-08](https://www.esma.europa.eu/press-news/esma-news/esma-sets-out-supervisory-expectations-services-related-unauthorised)). ESMA names no coin; without a white paper, RLUSD looks to be one of them. In the US, I found no GENIUS Act approval of its issuer yet; the Treasury's rule of 2026-12-23 lets issuers with a state licence go on for up to 12 months ([Treasury](https://home.treasury.gov/news/press-releases/sb0721)). ADGM (Abu Dhabi) accepts it on Ethereum and the XRPL only. Japan: [japan.md](japan.md).
- **Said by the counterparty**: [Coinbase](https://www.coinbase.com/blog/rlusd-is-now-available-on-coinbase) trades it (2026-10-28), on XRPL, Base and Ethereum. [Mastercard](https://www.mastercard.com/us/en/news-and-trends/press/2026/june/mastercard-expands-settlement-capabilities-to-include-stablecoin.html) "will support" settlement in it: a plan.

## Other stablecoins on the XRPL

Each issuer below is named on the publisher's own page.

| Code | Issuer | Named by |
|---|---|---|
| USDC | `rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE` | [Circle](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| EURCV | `rUNaS5sqRuxZz6V7rBGhoSaZiVYA3ut4UL` | [SG-Forge](https://www.sgforge.com/product/coinvertible/) |
| EURØP (`EUROP`) | `rMkEuRii9w9uBMQDnWV5AA43gvYZR9JxVK` | [Schuman](https://schuman.io/smart-contracts/) |
| XSGD | `rK67JczCpaYXVtfw3qJVmqwpSfa1bYTptw` | [StraitsX](https://support.straitsx.com/support/solutions/articles/157000365830-enabling-the-xsgd-token-on-xrp-ledger) |
| USDB, BBRL | `rB3y9EPnq1ZrZP3aXgfyfdXQThzdXMrLMc`, `rH5CJsqvNqZGxrMyGaqLEoMWRYcVTAPZMt` | [Braza](https://tokens.brazacripto.com.br/.well-known/xrp-ledger.toml) |
| AUDD | `rUN5Zxt3K1AnMRJgEWywDJT8QDMMeLH5ok` | [AUDD](https://audd.digital/supported-blockchains/) |

Most are small: XSGD had 10,000 out. No yen stablecoin of a licensed issuer is on the XRPL. EURC is not.

## Fakes: more holders than the real one

A fake can have the ticker in its address, the first letters of the real issuer, the company's Domain, a huge supply and many holders. None of that proves anything.

| Fake | What it copies |
|---|---|
| `roUSG6gvxKGBcgGVXhPKHEgy4YyDfiSi3` | Ondo's OUSG, Domain ondo.finance. Thousands of holders; the real one had 5 |
| `rUNaS5FYJMMFEyyfVhzrphWMVUD9ELrg45` | EURCV, with the real issuer's first six letters and SG-Forge's Domain, which the real issuer does not even set |
| `rLUSDfDxGQ28Dn3ZtRSTzuqfzBaacRmNm8`, `rLUSDv9MRcCwPdBUZCGkG4u4EtdMMA1qYM` | RLUSD, Domain ripple.com |
| `rJpYSCxf5Ai6EiRpwhuVzmQMPZwLpya3VM` | JPYSC, Domain sbivc.co.jp. The real JPYSC is not on the XRPL and cannot leave SBI VC Trade |
| `rVErT9bBRJzpedL2T8hMsjBr8u1pMRX9H` | "VERT Capital"; not among the issuers VERT names |

## Moving USDC from Ethereum to the XRPL

- **No direct way was found.** Circle's burn-and-mint transfer (CCTP) does [not list the XRPL](https://developers.circle.com/cctp/concepts/supported-chains-and-domains.md), nor does Wormhole. Never say that CCTP does it.
- What works: sell on an exchange and withdraw XRP or RLUSD over the XRPL, or an exchange that takes USDC on Ethereum and pays it out **on the XRPL**. No primary list of those was found: ask the exchange, and test with a small sum. A trust line to Circle's issuer comes first.
- Axelar and Wormhole reach the **EVM sidechain**, another chain, where three tokens are called USDC ([building.md](building.md)).

## Tokenized assets: what is there

| Asset | Status | Evidence |
|---|---|---|
| Ondo OUSG, `rHuiXXjHLpMP8ZE9sSQU5aADQVWDwv6h5p` | Live, approved holders only: 1,440,866 out | [Ondo's toml](https://ondo.finance/.well-known/xrp-ledger.toml) |
| Franklin Templeton sgBENJI, MPT `064E27366D15D1F5614B4D4E3183F835BCD62E7F6FD9FFD8` | Live, approved holders only: 194.6M shares, all in one account | [Franklin's sheet](https://www.franklintempleton.com.sg/download/en-sg/product-highlights-sheet/02ca723d-8616-488d-80a4-eb60705742dd/PHS_41715_en_SG.pdf) names the XRP Ledger |
| OpenEden TBILL (`TBL`) | Live, approved holders only | [OpenEden](https://openeden.com/tbill) names the XRPL, not the address |
| VERT credit tokens (Brazil) | Live, approved holders only | [VERT](https://tokenizacao.vert-capital.app/en) |
| Guggenheim commercial paper | Live by [Zeconomy](https://www.zeconomy.com/news/2025-12-16-zeconomy-executes-atomic-cross-chain-transfer-of-rated-digital-securities) ($25M moved); no address published | Not checkable on the ledger |
| Aviva USD liquidity fund class | "Launched" says [Aviva](https://www.avivainvestors.com/en-gb/about/company-news/2026/07/aviva-investors-launches-tokenised-share-class-for-usd-liquidity-fund/) (2026-07-29); "pilot" says [RippleX](https://dev.to/ripplexdev/unlocking-collateral-mobility-on-xrpl-2j68) (2026-10-08) | No address published |
| Dubai property | A regulator's pilot: phase 2, controlled resale, since 2026-02-20 | [VARA's alert](https://media.umbraco.io/dwtc/gurb1ttd/vara-consumer-and-marketplace-alert-update-on-the-real-estate-tokenisation-pilot.pdf) |

- **"$3 billion of tokenized assets on the XRPL"** is rwa.xyz's own valuation, and about 80% of it is one energy token (JMWH, Justoken). Say so when the figure comes up.
- **BlackRock's BUIDL and VanEck's VBILL are not on the XRPL.** Their holders can swap shares for RLUSD, on another chain ([Securitize](https://securitize.io/learn/press/Ripple-and-Securitize-Enable-RLUSD-Smart-Contract-Functionality-for-BlackRocks-BUIDL-and-VanEcks-VBILL-Tokenized-Funds)).
- These assets gate holders with authorized trust lines or MPT authorization. None of them uses a permissioned domain, though that feature is enabled.
- **Lending and vaults** were called off on 2026-12-01 ([SKILL.md](../SKILL.md)). `xrpl_amendments` has the count.

## XRP on other chains, and "yield"

| What | What the holder really has |
|---|---|
| FXRP (Flare), `0xAd552A648C74D49E10027AB8a618A3ad4901c5bE` | Not custody at one firm: agents with collateral, and a core vault on the XRPL (`rfkXSaCZKTg1EZzec2rLDyrWHxRVJdtVXj`, 4 of 6 signers). If an agent fails, the holder is paid in [collateral, not XRP](https://dev.flare.network/fassets/redemption); if the holder's own address or tag blocks the payment, the agent can keep both |
| cbXRP (Base) | A claim on Coinbase, which holds the XRP and publishes [reserves](https://www.coinbase.com/cbxrp/proof-of-reserves) |
| wXRP (Ethereum, Solana and others) | A claim on [Hex Trust](https://www.hextrust.com/custody/wxrp); only its verified institutions mint and redeem |
| mXRP (Midas, XRPL EVM) | A token of a managed strategy. Not wrapped XRP: its value follows the strategy |
| XRP on the XRPL EVM, through Axelar | Trust in Axelar's 28 signers (about two thirds by weight) at `rfmS3zqrQrka8wVyhXifEeyTwe8AMz2Yhw` ([bridges](https://docs.xrplevm.org/pages/bridge)) |
| "Native XRP Yield" and "Trade Finance" of [XRPL Lending Network](https://xrpl-lending.network/blog/54), open to the public since 2026-12-22 | A deposit with a broker that lends it out. Called "vaults" with MPTs as receipts, but the ledger's own vaults and lending are **not enabled**, so none of their rules protect it. By its own post, losses beyond its cover reduce the deposit |
| Doppler and other "XRPfi" yields | Deposits go to custodians and [exchange strategies](https://docs.doppler.finance/xrpfi/cedefi-yields). It is not DeFi on the XRPL |

XRP itself pays no yield: it has no staking. Whatever pays one lends, trades or bridges the XRP. Ask who holds it, what they do with it, and what happens when they fail. Borrowing against XRP: [borrowing.md](borrowing.md).

- **The XRPL EVM Sidechain** runs with little use: some hundreds of transactions a day. It was halted for 14 hours on 2026-08-23 as a precaution, by [its own page](https://docs.xrplevm.org/pages/developers/resources/network-status) without loss of funds.
- **Agent payments (x402)**: [xrpl.org](https://xrpl.org/blog/2026/heurist-t54-xrpl-case-study-agentic-payments) counts over 15 million small ones in a year (2026-11-24); the facilitator t54's [own counter](https://xrpl-ai.org/facilitators) said 17.9 million on 2026-12-24.
