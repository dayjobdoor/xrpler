---
name: xrpl-knowledge
description: "Dated facts about XRP, Ripple, RLUSD, the XRPL, Xahau, Evernode and Interledger (ILP) models get wrong: SEC case, US, EU and Japanese law, spot XRP ETFs, Ripple the company, RLUSD's reserves, protocol state, real and fake issuers, tokenized assets, wrapped XRP, yield, loans against XRP, x402 and AI agent payments, Open Payments, Rafiki, library versions, exchanges, rules and token issuing in Japan, tax abroad; Xaman sign-in; crediting deposits safely, failed transactions, orders, atomic swaps, freezes; paying with XRP, cards; an exchange that fails, travel rule; accounting, sanctions, class action; features to come; is consensus safe; history, thefts, wallets, lost keys, how escrow, multisig and NFTs work, running a server, quantum, who uses XRP, API errors; projects by name (Evernorth, Flare, Doppler, SBI). Use for any question about XRP, Ripple, Xahau, Evernode or ILP beyond one ledger lookup, for 'what is new this week', and when a user asks whether a token, site, message or sign request is a scam."
---

# XRP, Ripple, the XRPL and Xahau: what is true, and since when

Checked on **2026-12-24**. Everything below ages.

- Say the date with the fact. Re-check with the tool or URL beside it when the answer matters or months have passed. One check is enough: do not prove again from specs or source code what a page here already sources, unless the user asks for that proof.
- Ledger state (supply, amendments, balances, issuers) always comes from a tool, never from this page.
- Rank sources: the ledger, then the publisher itself (regulator, court, xrpl.org, release notes), then press. Say which one you used. Where two disagree, show both.
- This page has what most questions need. For more, read one of these, not all:

| Question about | Read |
|---|---|
| What is coming: dates of releases, amendments, laws, funds and events | [references/calendar.md](references/calendar.md) |
| Ripple's shares, IPO, acquisitions, products, licences, Fed master account, validators, the Foundation | [references/ripple.md](references/ripple.md) |
| RLUSD's reserve, redemption and freezing; other stablecoins; tokenized funds; known fakes; FXRP, cbXRP, mXRP; "yield" on XRP | [references/tokens.md](references/tokens.md) |
| Who runs Xahau, its governance, XAH supply and markets, claiming rewards, writing a hook, tokens on both ledgers | [references/xahau.md](references/xahau.md) |
| Evernode: its shutdown and relaunch, the attacks of December 2026, hosts, EVR, leases, HotPocket | [references/evernode.md](references/evernode.md) |
| Open Payments: how it compares with open banking, Stripe and x402; GNAP and OAuth; keys and JWKS; `invalid_client`, 401 and 403; code for one payment (TypeScript, Python), monthly payments, splitting; partial payments, refunds | [references/open-payments.md](references/open-payments.md) |
| One Open Payments payment in **Go, PHP or Java**, tested, and those SDKs' faults | [references/open-payments-sdks.md](references/open-payments-sdks.md) |
| Interledger (ILP) and whether it needs XRP, how it compares with Lightning, who offers it, Rafiki and Rhyza, running them locally, ILP addresses, rates and packet errors, the Foundation and its grants, Dassie, `$` wallet addresses, Web Monetization, WordPress, Coil | [references/interledger.md](references/interledger.md) |
| Is the XRPL safe, centralized or able to halt or fork; validators, quorum, how much two UNLs must overlap, the consensus papers and Cobalt, comparison with Bitcoin, Ethereum and Stellar; proving a transaction final without trusting one server | [references/consensus.md](references/consensus.md) |
| Who made XRP and how it was split, lost ledgers, all-time high, circulating supply, outages, thefts (Binance 2026-10-29: 233 million XRP) | [references/history.md](references/history.md) |
| Wallets, key formats, a lost secret, a forgotten tag, reserves, deleting an account, running a server, explorers | [references/wallets.md](references/wallets.md) |
| Accepting XRP or tokens in a shop, app or exchange (partial payments, tags, double credits), paying out; an NFT, token or XRP that arrived unasked; freeze and clawback, RLUSD's included; requests to sign that hide a loss | [references/accepting.md](references/accepting.md) |
| Features not live yet, what they will do and who has voted: lending and vaults, confidential transfers, sponsored fees, dynamic MPTs | [references/upcoming.md](references/upcoming.md) |
| Memos and their privacy; how an escrow, check, payment channel (with tested code for many small payments), multisig, NFT, token (trust line or MPT), offer, path, credential or oracle works, its limits and traps; when fees rise; who holds the most XRP | [references/ledger.md](references/ledger.md) |
| Smart contracts, the EVM sidechain, AMM rules, transactions per second, burning, quantum computers, energy, SDK versions, API v1 and v2, server limits, submitting safely, grants and hackathons, agent tools, reporting a security hole | [references/building.md](references/building.md) |
| An exchange that fails or is hacked: whether XRP comes back in Japan, the US and the EU, past cases (Mt. Gox, FTX, BITPoint, DMM), proof of reserves, the travel rule, a deposit on hold | [references/custody.md](references/custody.md) |
| A company holding XRP: accounting (Japan, US, IFRS) and Japanese corporate tax; sanctions and whether anyone can freeze XRP; the buyers' class action | [references/companies.md](references/companies.md) |
| **API errors** (`actNotFound`, `tooBusy`, `slowDown`, `txnNotFound`...) and warnings; watching transactions over WebSocket and missing none when the connection drops, tested code | [references/api.md](references/api.md) |
| **Borrowing** yen or dollars against XRP, in Japan and abroad: who lends, terms, forced sale, tax | [references/borrowing.md](references/borrowing.md) |
| A failed transaction or its code (`tec…`), whether to send again; limit and market orders; a swap that happens whole or not at all (`Batch`, code); taking payments only from people who passed KYC | [references/transactions.md](references/transactions.md) |
| Issuing a token, points, a prepaid balance or a yen coin from Japan: which law, registration, limits, penalties; whether a shop taking XRP must register | [references/issuing-japan.md](references/issuing-japan.md) |
| A site or app where users sign or log in with their wallet: Xaman sign requests, xApps, WalletConnect, Joey, `xrpl-connect`; server code that refuses faked payments | [references/wallet-connect.md](references/wallet-connect.md) |
| Paying with XRP in shops, cards that spend or earn it, a shop that wants to take it, donations, tax on spending in Japan | [references/spending.md](references/spending.md) |
| Payments by AI agents: x402, MPP, AP2, ACP, which one fits | [references/agents.md](references/agents.md) |
| Full history, statistics, Dune, BigQuery, explorer APIs, counting activity | [references/data.md](references/data.md) |
| Who really uses XRP or Ripple's products; SWIFT, ISO 20022, banks, central banks, reserves, funds outside the US, futures and options (CME, Coinbase), viral claims | [references/adoption.md](references/adoption.md) |
| Project and meme tokens (SOLO, CORE, XPM, FUZZY...), airdrops, a token that cannot be sold, closing a trust line | [references/projects.md](references/projects.md) |
| Tax and rules for holders in the US, Korea, the EU, the UK, Singapore, Hong Kong, Thailand, Indonesia, Australia, the UAE, Switzerland, China, India, Brazil, Canada and others | [references/world.md](references/world.md) |
| Japan: law and tax dates, exchanges, a wrong destination tag there, leverage, withdrawals, inheritance and gifts, lending, RLUSD and JPYSC, SBI and its shareholder XRP | [references/japan.md](references/japan.md) |

- No price predictions, no investment advice, no rumour as fact. Say "I could not confirm this" when that is so.

## Law and institutions

| Fact | Source |
|---|---|
| **SEC v. Ripple is over.** Both sides asked to drop their appeals on 2025-08-07, and the appeals court dismissed them on 2025-08-22. The final judgment stands: a $125,035,150 penalty and an injunction on Ripple. The 2023 ruling (Ripple's sales on exchanges were not offers of investment contracts, its institutional sales were) stays. | [SEC LR-26369](https://www.sec.gov/enforcement-litigation/litigation-releases/lr-26369), [dismissal](https://www.courtlistener.com/docket/69230851/75/securities-and-exchange-commission-v-ripple-labs-inc), [2023 order](https://www.nysd.uscourts.gov/sites/default/files/2023-07/SEC%20vs%20Ripple%207-13-23.pdf) |
| **The SEC and CFTC list XRP among examples of "digital commodities"** in an interpretive release of 2026-03-23, "as of the date of this release". It is an interpretation, not a statute. | [FR 2026-05635](https://www.federalregister.gov/d/2026-05635) |
| **The CLARITY Act (H.R.3633) is not law.** The House passed it on 2025-07-17. The Senate cloture vote of 2026-09-15 failed 49-50; a motion to reconsider was left pending. The Senate sits only for sessions without business until this Congress ends on 2027-01-03 ([record](https://www.govinfo.gov/app/details/CREC-2026-12-19)), and a bill not passed by then lapses: the next Congress has to start again. | [congress.gov](https://www.congress.gov/bill/119th-congress/house-bill/3633) |
| **The GENIUS Act (stablecoins) is law** since 2025-07-18 (Public Law 119-27). The final rules of the [OCC](https://www.federalregister.gov/d/2026-21706) and [FDIC](https://www.federalregister.gov/d/2026-25361) take effect on 2027-01-18. Since the Treasury's [rule of 2026-12-23](https://home.treasury.gov/news/press-releases/sb0721), issuers with a state licence and at most $10 billion (100億ドル) outstanding may go on for up to 12 months while the states are assessed. | [Federal Register search](https://www.federalregister.gov/documents/search?conditions%5Bterm%5D=%22GENIUS+Act%22) |
| **Japan moves crypto-assets under 金融商品取引法**: 令和8年法律第64号, [promulgated 2026-07-23](https://www.shugiin.go.jp/internet/itdb_gian.nsf/html/gian/keika/1DE278A.htm). The main part starts by 2027-07-22 at the latest; no order had set the day. Until then 資金決済法 applies. **The 20% separate tax does not start in 2027**: it follows on the next 1 January after that, so 2028-01-01 as it stands. Sales in 2026 and 2027 are taxed as before (総合課税). More in [japan.md](references/japan.md). | [FSA bills](https://www.fsa.go.jp/common/diet/index.html) |
| **EU**: Ripple has had a Luxembourg e-money licence since 2026-02-02 and a MiCA service-provider licence, granted 2026-06-29 (announced 2026-07-06). Its Ripple Prime works under a notification in the Netherlands instead (article 60, Hidden Road Partners CIV NL, 2024-12-30). | [ripple.com compliance](https://ripple.com/legal/compliance), [ESMA register](https://www.esma.europa.eu/sites/default/files/2024-12/CASPS.csv) |
| **Ripple National Trust Bank** got final OCC approval on 2026-10-26. RLUSD's issuer is still Standard Custody & Trust Company (NYDFS), which now trades as "Ripple Custody & Trust Co.": [one company](https://ripple.com/legal/stablecoin/), two names. | [Ripple](https://ripple.com/ripple-press/ripple-receives-final-occ-approval-to-establish-national-trust-bank/) |
| **Ripple is a private company** and XRP is not its share. No S-1 for a Ripple IPO was on EDGAR on the date above. | [EDGAR, Ripple Labs](https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001685012) |

US spot XRP funds. Holdings are what each fund's 10-Q says for 2026-09-30, about 1.127 billion XRP together. Fees are each sponsor's own figure on 2026-12-22:

| Fund | Ticker | SEC CIK | Trading since | XRP held | Yearly fee |
|---|---|---|---|---|---|
| Canary | XRPC | 2039505 | 2025-11-13 | 247,755,213 | 0.50% |
| Bitwise | XRP | 2039525 | 2025-11-20 | 413,140,980 | 0.34% |
| Grayscale | GXRP | 2037427 | 2025-11-24 | 65,442,141 | 0.35% |
| Franklin | XRPZ | 2059438 | 2025-11-24 | 293,112,265 | 0.19% |
| 21Shares | TOXR | 2028835 | 2025-12-11 | 107,295,621 | 0.30% |

- All five are trusts that hold XRP. By the prospectuses of [Bitwise](https://bitxrpetf.com/prospectus), [21Shares](https://cdn.21shares.com/uploads/product_documents/Prospectus/TOXR.pdf) and [Franklin](https://www.franklintempleton.com/forms-literature/download-preview/XRPZ-P) their shares are registered under the Securities Act of 1933; they are **not** investment companies under the 1940 Act, so its protections do not apply. Canary [says the same](https://canaryetfs.com/xrpc/) of the 1940 Act; Grayscale's could not be opened.
- Newer filings: `xrpl_news` with `source: "filings"`, or `https://data.sec.gov/submissions/CIK<10 digits>.json`.
- Daily flows: no free primary source. Say so and name whoever published the number. Never guess whether holdings grew or shrank since the filing.
- XRPLER holds CME futures, not XRP. Its [1-for-10 reverse split](https://www.volatilityshares.com/news.html) was set for 2026-12-29: a price ten times higher after it is not a gain. XRPR, XXRP, UXRP, XRPT, XRPM and similar are not spot trusts either: they use futures, options or leverage. Evernorth (XRPN, CIK 2092592) is a company that holds XRP, not a fund. It is not Evernode, a hosting project on Xahau; headlines and searches mix the two.
- **Japan**: no crypto ETF, and brokers there may not sell these US funds ([japan.md](references/japan.md)).

**Ripple's own XRP**: 36,809,481,946 XRP on 2026-09-30, of which 31.7 billion in escrow ([ripple.com/xrp](https://ripple.com/xrp/)). For now, use `xrpl_supply`. **No burn of it is planned or voted on**: one user [posted a draft](https://github.com/XRPLF/XRPL-Standards/discussions/817) on 2026-12-24, which is not in xrpld. An escrow release is not a sale: part of each month's release is locked again. In December 2026, 700 million of 1 billion was. The rest is Ripple's to use or sell, and no ledger field says which. Ripple's quarterly XRP Markets Report stopped after Q1 2025, so do not point to it for sales.

## Protocol

- Ask `xrpl_amendments` and `xrpl_definitions` what is live. An XLS marked Final is not an enabled amendment: XLS-94 and XLS-96 were Final and not enabled.
- Live on mainnet on the date above: Credentials, MPTs, Permissioned Domains and DEX, token escrow, BatchV1_1, permission delegation, deep freeze, dynamic NFTs, AMM clawback, price oracles, DIDs. **Not live**: vaults, lending, confidential MPT transfers, dynamic MPTs, sponsored fees (all enabled on devnet only; [upcoming.md](references/upcoming.md)), smart escrows and smart contracts (in development; [building.md](references/building.md)).
- **Lending (XLS-65, XLS-66) was called off days before launch.** Vaults were due on 2026-12-09 and loans on 12-11; on 12-01 validators withdrew their votes because the last formal verification found faults ([XRPL Operations](https://x.com/XRPLOperations/status/2127809412936925343); [press](https://financefeeds.com/ripple-and-xrp-ledger-validators-halt-lending-launch-after-security-review/)). No new date. Older articles still announce December. A firm that offers "XRPL lending vaults" today is offering its own credit ([tokens.md](references/tokens.md)).
- **`fixCleanup3_5_0` is on since 2026-12-31 at 20:33:51 UTC** (2027-01-01 05:33 in Japan; ledger 109,369,601). Every xrpld older than 3.5.0 is amendment blocked since then: it has stopped following the ledger, and its operator has to upgrade from packages.xrplf.org. An older Clio is [not blocked](https://xrpl.org/blog/2026/clio-2.9.0) by it. Holders need to do nothing.
- The first `Batch` was never enabled: a flaw found in February 2026 let inner transactions run for any account. `BatchV1_1` with `fixBatchV1_2` replaced it.
- **No transaction and no company can make new XRP**; the total only falls. One flaw could have: xrpld 3.4.1 fixed an overflow in the payment engine, and Ripple reports no sign that it was used. On 2026-07-30 a flood of manifests disconnected many servers; the ledger did not halt. Both are disclosed on [xrpl.org/blog](https://xrpl.org/blog).
- `rippled` has been called `xrpld` since 3.2.0. Its packages come from packages.xrplf.org; repos.ripple.com stops at 3.3.0, without that fix.
- Roadmaps are plans. The RippleX 2026 roadmap put smart escrows in 3.5; the 3.5.0 release does not support them.
- Testnet follows mainnet; devnet previews what is next. Both get reset, which deletes every account ([last on 2026-11-25](https://xrpl.org/blog/2026/testnet-devnet-reset)). Test XRP has no value, whoever sells it.

## Libraries

- **`xrpl` on npm, versions 4.2.1 to 4.2.4 and 2.14.2, stole private keys** ([CVE-2025-32965](https://github.com/advisories/GHSA-33qr-m49q-rxfx)). Fixed in 4.2.5 and 2.14.3. A key that such a version handled is compromised: move the funds.
- `xrpl` 6.0.0 (2026-12-16) breaks code: `dropsToXrp` and `getXrpBalance` return strings, Node 22.12 or later, `Wallet.sign` refuses another account's transaction, XChainBridge is gone. Read the [release notes](https://github.com/XRPLF/xrpl.js/releases) before upgrading.
- **Addresses for test code**, never from memory: XRPL testnet `https://s.altnet.rippletest.net:51234` or `wss://s.altnet.rippletest.net:51233`, devnet the same with `s.devnet`, Xahau testnet `https://xahau-test.net`. The libraries fund a test account by themselves (`client.fundWallet()` in `xrpl`, `generate_faucet_wallet(client)` in `xrpl-py`). Versions, key traps and tested recipes: [building.md](references/building.md).

## Tokens, bridges and payments

- **A code or name proves nothing; the issuer does.** Neither does the issuer's Domain field, which fakes copy. `xrpl_token` checks the way back, the domain's own `xrp-ledger.toml`.
- RLUSD is issued by `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` and Circle's USDC by `rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE` on the XRPL. MPTs called "RLUSD" are not RLUSD.
- RLUSD is also on Ethereum (most of it), Base and other chains. The ledger's figure is only the XRPL part. In Japan, [SBI VC Trade](https://www.sbivc.co.jp/rlusd) takes it on Ethereum only: sent over the XRPL, it would not arrive.
- Holder counts prove nothing either: a fake OUSG has thousands of holders and the real one had five. Known fakes are in [tokens.md](references/tokens.md).
- The XRPL EVM Sidechain is another chain (id 1440000, RPC `https://rpc.xrplevm.org`, testnet 1449000) with its own validators. [Its docs](https://docs.xrplevm.org) name the bridges; the same symbol from two bridges is two tokens.
- wXRP (Hex Trust) and cbXRP (Coinbase) are claims on the firm that holds the XRP. [FXRP](https://dev.flare.network/fassets/overview) (Flare) rests on agents' collateral and a multisig vault, and a failed redemption pays collateral, not XRP. mXRP is a managed strategy, not wrapped XRP. XRP itself has no staking and pays no yield ([tokens.md](references/tokens.md)).
- x402 works on the XRPL, in XRP and RLUSD, and the payer pays the fee; MPP has a beta. Revoking an agent's delegation leaves the escrows and channels it made paying out: [agents.md](references/agents.md).

## Xahau is not the XRPL

Source: [Xahau docs](https://xahau.network/docs); what is enabled, from the ledger.

- Another chain with its own validators, coin (XAH) and NetworkID: 21337 mainnet, 21338 testnet. An address works on both; a balance does not carry over.
- Only on Xahau: Hooks (WASM, `HookApiVersion` 0 on mainnet; JavaScript hooks run only on their own test network, NetworkID 31338), URITokens, Remit, Cron, balance rewards. Its token escrow is its own feature, not XLS-85.
- Not on Xahau: AMM, NFTokens, MPTs, credentials, DIDs. Its `server_definitions` lists some of them all the same.
- Burning XRP no longer creates XAH since 2024-05-11 ([Burn 2 Mint](https://xahau.network/docs/features/burn-2-mint)). An Import still activates an account and syncs its keys. Anyone who says "burn XRP, get XAH" today is wrong or lying.
- Rewards: about 0.33% per 30 days, claimed with `ClaimReward`; claiming late loses money ([xahau.md](references/xahau.md)). `xrpl_account` shows when and an estimate.
- Hooks add to the fee, on the receiver's side too: price a transaction with `xrpl_simulate`.
- XAH supply on CoinGecko is wrong. Use `xrpl_supply`.
- **Evernode is being shut down.** After two attacks since 2026-12-22, Evernode says: do not buy EVR; it will relaunch with a new token from a snapshot before the attack; there is no claim site or swap, so any offer of one is a scam. Hosts should read [evernode.md](references/evernode.md) before they switch off.

## Scams, and before anyone signs

Say plainly what a request would do, from the transaction itself and never from the text around it.

| What the user sees | What it is |
|---|---|
| "Claim your airdrop", "2x your XRP", a livestream giveaway, "Ripple support" | A scam. Nobody gives XRP for sending XRP, and nobody needs your seed, secret numbers or a remote session. |
| An escrow you did not ask for, with a link in its memo | Bait: usually a look-alike token, and a page that asks for a seed or a signature. Do not follow the link ([Xaman](https://help.xaman.app/app/scams-and-staying-safe/escrow-scams)). |
| An NFT offered to you, or a token you never asked for | On the XRPL neither can enter an account without its signature: it is an offer, and ignoring it costs nothing ([accepting.md](references/accepting.md)). On Xahau `Remit` can put one in. |
| A job interview with a "code test" to run | Malware. Fake interviews were one way into [Binance](https://x.com/binance/article/2117626126214504729) in 2026, and the [FBI](https://www.ic3.gov/PSA/2026/PSA261217) warns of more. Never run it on a machine with keys. |
| An NFT offer "worth" XRP | Often a sell offer: accepting it pays. Look at who pays in `xrpl_simulate`. |
| A tiny incoming payment, or an address that looks like one you used | Address poisoning. Never copy an address from history; compare all of it. |
| A new token with your coin's name | Check the issuer with `xrpl_token`. |
| "Claim your Spark / FLR" | Over. The snapshot was in 2020 and the last [FlareDrop](https://flare.network/flaredrops) on 2026-01-30. |

Stop and warn when an unrequested transaction is any of these, because it hands over the account rather than an amount: `SetRegularKey`, `SignerListSet`, `AccountSet` that disables the master key, `DelegateSet`, `AccountDelete`, and on Xahau `SetHook` or an Import. A `Batch` can hide any of them inside.

After a theft: nobody can reverse a validated transaction or freeze XRP. In this order:

1. Move what is left, tokens and NFTs too, to a new account whose keys were made on a clean device. Never import the old seed or secret numbers there.
2. Keep the transaction hashes, addresses, messages and site addresses.
3. Tell the exchange the funds went to at once, and the token's issuer, which may be able to freeze its token ([xrpl.org](https://xrpl.org/community/report-a-scam)).
4. Report to the police. In Japan: 最寄りの警察署に被害届, 110 when it is happening now, 警察相談専用電話 #9110 for advice; also 消費者ホットライン 188 and, for an investment offer, 金融庁の[金融サービス利用者相談室](https://www.fsa.go.jp/receipt/soudansitu/index.html).

Anyone who offers to recover the funds for a fee is the next scam, also when they say they are police, lawyers or investigators.

## "What is new this week?"

1. `xrpl_news` with `source: "official"`: the XRPL blog, releases, new standards, incidents and amendments, dated by the publisher. An amendment about to activate comes first in the answer: it can stop a server.
2. `xrpl_news` with `source: "filings"`: SEC filings and Japanese regulators.
3. `xrpl_news` with `source: "media"`, last. Press repeats itself and the publisher: report one event once, link the primary source, and mark what only the press says.

Order the answer by what it changes for the user, not by how loud it is. For each item give the date and the link. Leave out price predictions.
