# Requirements

What each part of xrpler gives and leaves out, and what its answers must hold to. Commands and setup are in the [README](../README.md), duties and data flow in [architecture.md](architecture.md), keys and permissions in [security.md](security.md). What the Japanese tax records do has its own document, [tax/rules.md](tax/rules.md).

## Evidence

`extensions/evidence.ts` answers protocol questions with sources, and the `xrpl-evidence` skill says which source backs which claim:

- `xrpl_xls`: list, search and read XLS specs from XRPLF/XRPL-Standards, pinned to the commit `master` had when this Pi first read it, with that time (permalinks to the lines read).
- `xrpl_tx`: a transaction by hash on XRPL mainnet/testnet/devnet and Xahau mainnet/testnet: result, validated ledger, delivered_amount, explorer link.
- `xrpl_definitions`: a live node's transaction types, ledger entries, fields and amendments, with build version and validated ledger; `compare` diffs XRPL and Xahau. A node says "not enabled" of amendments retired into the code, which are always on: those are read from `features.macro` at the node's release and count as enabled. A build without a release of its own (Xahau's nodes run some) is held against the latest release, and the answer says so. Amendments nobody answered for are reported as unknown.
- `xrpl_source` (deferred): permalinks to a type's entry in `transactions.macro` and its transactor in XRPLF/xrpld or Xahau/xahaud, at the release the mainnet node runs, or the latest one, saying so, when its build has none. When the macro does not tell which file implements a type (some of xahaud's), it says so instead of naming one.

[references.md](references.md) lists the primary sources behind these and the rest of xrpler.

## Amendments and validators

`xrpl_amendments` and `xrpl_validators` (also `/xrp amendments`, `/xrp validators`) read the XRPL or Xahau mainnet:

- **On ledger**: enabled amendments, majorities and the negative UNL, from the `Amendments` and `NegativeUNL` ledger objects of a validated ledger (index and hash shown). A majority is more than 80% of the UNL's validators, those on the negative UNL left out, and must hold 2 weeks on the XRPL, 5 days on Xahau.
- **History**: when each XRPL amendment was enabled (ledger, transaction) and the oldest xrpld that supports a pending one, from `data.xrpl.org`. On Xahau that service mixes in the XRPL's activations, so only its votes are used; the latest activations are read back from the ledger's own Amendments object, and the news shows them too.
- **Default UNL**: decoded from the lists a default node trusts (`vl.ripple.com` + `unl.xrplf.org`, or `vl.xahau.org`). The publisher key is pinned and every signature is checked; domains are as each validator declares them. Shown with it: the quorum that makes a ledger final, counted as xrpld's `calculateQuorum` does, apart from the votes an amendment needs. When no list can be read, `xrpl_amendments` still reports what is on ledger, with the votes and the number needed unknown; `xrpl_validators` has nothing to show and fails.
- **Votes**: per-validator votes come from xrpl.org's Validator History Service (`data.xrpl.org`), a third party; no ledger object keeps them. Only UNL validators off the negative UNL are counted; what one on it votes for is still shown, marked as not counted.

## Accounts, tokens and supply

Three read-only tools on the XRPL and Xahau, served over MCP too. None of them calls an address or a token safe: each gives what the ledger says and who says the rest.

- **`xrpl_account`**: what the address holds and may spend, its settings in plain words, who controls it (master key, regular key, signers, nobody, or a pool or vault), its Domain checked both ways, what it owns and issues, who activated it and its last transactions. On Xahau also its hooks and what they fire on, its crons, and when the next balance reward can be claimed with an estimate.
- **`xrpl_token`**: an issued currency, an MPT, or the issuers using a code, most trusted first, with how many were counted. Supply is the ledger's, never a tracker's. `identity` is `confirmed` only when the issuer's own page or its domain's `xrp-ledger.toml` names the address; a Domain field alone proves nothing, and fakes copy real ones. It lists what the issuer can do to holders: freeze, claw back, refuse, charge. For RLUSD, Ripple's figure for every chain stands beside the ledger's.
- **`xrpl_supply`**: XRP or XAH in existence, XRP burned, reserves and fees now, and Ripple's escrow with its release schedule. Which wallets are Ripple's is ripple.com's claim, kept for up to 10 minutes; the ledger does not say. When a wallet cannot be read, the result says so and the total is a minimum. Circulating XAH is InFTF's figure.

## DEX, AMM and lending

Five read-only tools, typed for codemode and served over MCP too. Every answer names the network, the node and the ledger: a validated one, or for `xrpl_simulate` the open ledger it ran on.

- **`xrpl_orderbook`** (`/xrp book XRP RLUSD`): both sides of a pair, counting only funded offers, with spread and depth. With a side and amount it estimates the fill from the book, from the AMM, and from both together as the payment engine mixes them. A pool with a frozen asset is left out, as nobody can trade with it. Between two tokens the engine may also go through XRP; the estimate leaves that path out and says so. Public nodes return 100 offers a side; a larger fill is marked as such.
- **`xrpl_amm`** (`/xrp amm XRP RLUSD`): reserves, price, fee votes, auction slot, an account's share (or that the account does not exist there), and a swap quote. A pool emptied by its last withdrawal is reported as empty, without a price.
- **`xrpl_lending`** (`/xrp lending [id]`): whether vaults (XLS-65) and lending (XLS-66) are enabled on the network, and any vault, loan broker or loan by id: phase, share price, utilisation, cover, loan status and the next payment. For an open loan also what is left if every payment is on time, and what closing it now costs and saves; `LoanPay`'s amount for that has 15 minutes of interest to spare. Before a `LoanSet` is signed, the preview says what the loan pays out, each payment, the total and the cost, as the terms alone do not. Which networks have them is in the table of [`skills/xrpl-defi`](../skills/xrpl-defi/SKILL.md).
- **`xrpl_positions`** (`/xrp positions [r…]`): an account's offers, LP tokens, vault shares, vaults, brokers and loans. An offer counts as unfunded when the issuer froze the account's trust line; an issuer's global freeze is not checked.
- **`xrpl_simulate`**: dry-runs any unsigned transaction on a live node (XLS-69): result code, fee, balance changes.

Assets are written `XRP`, `RLUSD` (on the XRPL's networks), `USD.rIssuer…` or an MPT issuance id. Amounts are in whole units (XRP, not drops; an MPT with its AssetScale applied), except `loanPayAmount` in `xrpl_lending`, which is ready for `tx_json`. Signing goes through `xrpl_sign_and_submit`. A loan needs two signatures: the first party's session returns the signed terms without submitting them, and the second party's session checks, countersigns and submits them.

Estimates hold for one ledger. An AMM position can end up worth less than holding both assets, and a vault's yield is unsecured credit risk.

## NFTs and DIDs

- `xrpl_nfts`: an account's NFTs from the last validated ledger: XLS-20 NFTokens on the XRPL, URITokens on Xahau, with id, issuer, taxon, serial, flags, royalty, the URI decoded from hex and resolved (`ipfs://` in its variants and bare CIDs through `XRPLER_IPFS_GATEWAY`, `ar://` through arweave.net, https, and `data:` decoded without the network), and each one's metadata name, description and image. `xrpl_nft` reads one by id (XRPL: `nft_info` from the public Clio server, pinned to a validated ledger), `xrpl_did` an account's XLS-40 DID (`did:xrpl:<network id>:<address>`) with its URI's document fetched and its Data and DIDDocument decoded. Every result names the network, node and ledger it came from.
- `/xrp nfts [address]` shows the gallery (thumbnails where the terminal draws images, an identicon elsewhere; as many cards as fit beside the panels already shown, then how many more), `/xrp did [address]` the DID; the same command without an address hides them (`/xrp nfts off` hides both). Without an address, the wallet's.
- What strangers write into metadata and DID documents is handled as [security.md](security.md#untrusted-content) says.

## Price and news

`xrpl_price` (and `/xrp price`, a panel with a 24h sparkline) labels every number with its source:

- **CoinGecko**: the price, its 24h change and what traded worldwide in 24h; keyless; answers are kept for a minute, and on a rate limit the last answer is reused.
- **Bitstamp** (USD, EUR) and **bitbank** (JPY): XRP's last trade there with its 24h change, from their keyless public tickers. Neither lists XAH.
- **XRPL mainnet XRP/RLUSD AMM pool**: read from the ledger, with its ledger index.
- **24h sparkline**: drawn from CoinGecko's `market_chart` (`chart: true`).
- **TradingView**: links to the chart and technicals pages only. TradingView has no public data API, and xrpler does not scrape it.

`xrpl_markets` (and `/xrp markets [usd|jpy|eur]`) compares XRP's bid, ask, spread and 24h volume across exchanges, from public tickers without a key:

| Currency | Venues |
|---|---|
| USD | Kraken, Coinbase, Bitstamp, Bitfinex, Gemini, Crypto.com, and the XRPL's XRP/RLUSD order book and AMM |
| JPY | bitbank, GMO Coin, bitFlyer, BitTrade, Binance |
| EUR | Kraken, Coinbase, Bitstamp, Bitvavo, OKX, Binance |

RLUSD trades near a dollar but is not one, and trading fees and transfers are left out, so a gap between venues is not a profit. When an exchange rate-limits, its last answer is shown with its age and left out of the median, highest bid and lowest ask.

`xrpl_derivatives` gives funding and open interest of XRP perpetuals at Binance, Bybit, OKX, Hyperliquid and Deribit, and the CFTC's weekly positions in XRP futures. Venues count differently and are never added up. `xrpl_ecosystem` gives value locked, DEX volume, stablecoins, protocols and, on request, the 15 largest AMM pools as DefiLlama counts them, and XRPL Labs' service status.

`xrpl_news` (and `/xrp news [source]`) lists the newest headlines, all from free feeds without a key. It names any feed that did not answer. Third-party reporting, not verified facts, except `official` and `filings`:

- **`official`** (default): primary sources with the publisher's own dates: the xrpl.org blog, releases of xrpld, Clio, xrpl.js, xrpl-py and xahaud, new XRPL-Standards pull requests, XRPL Labs' incidents, and amendments of the XRPL and Xahau that hold a majority or were enabled. GitHub allows 60 keyless requests an hour per address; past that the lists read before stand in, and what is unread since then is named.
- **`filings`**: SEC filings naming XRP (only with `XRPLER_SEC_CONTACT`, because the SEC refuses requests that do not say who asks), and crypto notices from 金融庁 and JVCEA.
- **`media`**: outlets' own feeds, kept to titles naming the topic. English: crypto.news (its XRP tag), The Block, Decrypt and RippleX's developer blog. Japanese: CoinPost, 新しい経済 and Crypto Times, whose feeds hold only their latest 10 to 20 articles on every topic and often nothing about XRP, so crypto.news (in English) is read too.
- **`coinpost`**: [CoinPost](https://coinpost.jp)'s XRP articles: its own feed (which ignores tag filters) merged with Google's index of the site.
- **`google`** : Google News' RSS search for `"XRP Ledger" OR XRPL OR XRP OR Xahau` (or any query) in the user's language. Google's robots.txt disallows this search, so it is read only when the user names it, as is `coinpost`, which uses it too.
