# References

Primary sources xrpler and its agents cite, one line each: what it is and why it matters. Every URL answered on 2026-12-22, those added since on 2026-12-23 (HTTP 200 unless noted). The `xrpl-evidence` skill says which kind of claim needs which source.

Japanese tax law, 国税庁's publications and the yen price sources are in [tax/sources.md](tax/sources.md).

## XRP Ledger protocol

| Source | Why |
|---|---|
| [xrpl.org docs](https://xrpl.org/docs) | The XRPL's reference documentation, maintained by XRPLF; what the MCP server `xrpl-docs` searches. |
| [Transaction types](https://xrpl.org/docs/references/protocol/transactions/types) | One page per transaction type with fields and flags; cite the type's page. |
| [Pseudo-transaction types](https://xrpl.org/docs/references/protocol/transactions/pseudo-transaction-types) | EnableAmendment, SetFee, UNLModify: types no account signs, absent from user-facing lists. |
| [Ledger entry types](https://xrpl.org/docs/references/protocol/ledger-data/ledger-entry-types) | Every ledger object (AccountRoot, AMM, Vault, ...) and its fields. |
| [Transaction results](https://xrpl.org/docs/references/protocol/transactions/transaction-results) | What `tes`/`tec`/`tef`/`tel`/`tem`/`ter` codes mean and which cost a fee. |
| [Binary format](https://xrpl.org/docs/references/protocol/binary-format) | Field codes and serialization; what `server_definitions` and xrp-dev's codec implement. |
| [HTTP / WebSocket APIs](https://xrpl.org/docs/references/http-websocket-apis) | Every public and admin method of the server. |
| [`server_definitions`](https://xrpl.org/docs/references/http-websocket-apis/public-api-methods/server-info-methods/server_definitions) | The method `xrpl_definitions` calls: the node's own list of types, entries and fields. |
| [`feature`](https://xrpl.org/docs/references/http-websocket-apis/public-api-methods/server-info-methods/feature) | Public form of the amendment status query `xrpl_definitions` uses. |
| [`tx`](https://xrpl.org/docs/references/http-websocket-apis/public-api-methods/transaction-methods/tx) | The method `xrpl_tx` calls (API v2: `tx_json`, `close_time_iso`, `meta.delivered_amount`). |
| [Amendments (concept)](https://xrpl.org/docs/concepts/networks-and-servers/amendments) | How a feature becomes active: 80% of the UNL for two weeks; why "in the code" is not "enabled". |
| [Known Amendments](https://xrpl.org/resources/known-amendments) | Each amendment, its status on Mainnet, the version that introduced it. |
| [xrpl.org blog](https://xrpl.org/blog) | Release notes, amendment votes and advisories; e.g. [xrpld 3.5.0](https://xrpl.org/blog/2026/xrpld-3.5.0). |
| [Faucets](https://xrpl.org/resources/dev-tools/xrp-faucets) | Testnet and Devnet XRP for examples, which write only on test networks. |
| [WebSocket tool](https://xrpl.org/resources/dev-tools/websocket-api-tool) / [RPC tool](https://xrpl.org/resources/dev-tools/rpc-tool) | Run a method by hand to reproduce a node answer the user doubts. |

## Standards and server source

| Source | Why |
|---|---|
| [XRPLF/XRPL-Standards](https://github.com/XRPLF/XRPL-Standards) | Every XLS spec with status and category in its header; `xrpl_xls` reads it at a commit. |
| [XLS-1: the XLS process](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0001-xls-process/README.md) | What Draft, Final, Stagnant, Withdrawn and Living mean. |
| [XLS-20: NFTokens](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0020-non-fungible-tokens/README.md) | The XRPL's NFT standard (NFTokenID layout, flags, TransferFee); what `xrpl_nfts` and `xrpl_nft` read. |
| [XLS-40: DID](https://github.com/XRPLF/XRPL-Standards/blob/master/XLS-0040-decentralized-identity/README.md) | The DID ledger entry and `did:xrpl:<network id>:<address>`; what `xrpl_did` reads. |
| [XLS discussions](https://github.com/XRPLF/XRPL-Standards/discussions) | Proposals before they become specs (`proposal-from` in headers). |
| [XRPLF/xrpld](https://github.com/XRPLF/xrpld) | The XRPL server, formerly `rippled` (github.com/XRPLF/rippled redirects here). Releases are tagged with the `build_version` nodes report. |
| [transactions.macro](https://github.com/XRPLF/xrpld/blob/develop/include/xrpl/protocol/detail/transactions.macro) | Every transaction type with its code, fields, transactor and gating amendment; what `xrpl_source` reads. |
| [features.macro](https://github.com/XRPLF/xrpld/blob/develop/include/xrpl/protocol/detail/features.macro) | Every amendment the server knows, whether it is supported, and its default vote. |
| [ledger_entries.macro](https://github.com/XRPLF/xrpld/blob/develop/include/xrpl/protocol/detail/ledger_entries.macro) / [sfields.macro](https://github.com/XRPLF/xrpld/blob/develop/include/xrpl/protocol/detail/sfields.macro) | Ledger entry and field definitions behind `server_definitions`. |
| [xrpld releases](https://github.com/XRPLF/xrpld/releases) | Tags to pin source permalinks to; each links its xrpl.org release notes. |
| [API-CHANGELOG.md](https://github.com/XRPLF/xrpld/blob/develop/API-CHANGELOG.md) | API changes by version (removed methods, field renames, `api_version` differences). |
| [XLS-30 AMM](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0030-automated-market-maker), [AMMHelpers.h](https://github.com/XRPLF/xrpld/blob/3.5.0/include/xrpl/ledger/helpers/AMMHelpers.h) | Pool rules, and the swap formulas `xrpl_amm` and `xrpl_orderbook` use. |
| [XLS-65 vaults](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0065-single-asset-vault), [XLS-66 lending](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0066-lending-protocol) | Vault phases, share prices, loan terms and payments; their numbered patches hold the rules of `LendingProtocolV1_1`. |
| [Sign.cpp](https://github.com/XRPLF/xrpld/blob/3.5.0/src/libxrpl/protocol/Sign.cpp) | `signingPrefix`: a LoanSet's counterparty signs behind `CPT\0`. XLS-66 does not say so. |
| [XLS-69 simulate](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0069-simulate) | The dry run behind `xrpl_simulate` and the signing preview. |
| [XRPLF/clio](https://github.com/XRPLF/clio) | The API server many public endpoints run; answers can differ from xrpld's. |
| [xrplcluster.com](https://xrplcluster.com/) | The mainnet JSON-RPC endpoint xrpler reads by default; it comes from xrp-dev's `NETWORK_PRESETS`, as do the other networks' endpoints. |
| [Clio `nft_info`](https://xrpl.org/docs/references/http-websocket-apis/public-api-methods/clio-methods/nft_info) | The Clio-only method `xrpl_nft` calls, at `s1.ripple.com:51234` (mainnet) and `clio.altnet.rippletest.net:51234` (testnet); both take POST only. |
| [XRPLF/xrpl-dev-portal](https://github.com/XRPLF/xrpl-dev-portal) | Source of xrpl.org and of the XRPLF skills xrpler vendors. |
| [xrpl.js](https://github.com/XRPLF/xrpl.js) ([API docs](https://js.xrpl.org)) / [xrpl-py](https://xrpl-py.readthedocs.io) | Official client libraries; what `xrpl-payments` and `xrpl-trading` examples use. |

## Validators and governance

| Source | Why |
|---|---|
| [UNL concept](https://xrpl.org/docs/concepts/consensus-protocol/unl) | What a validator list is and why servers need overlapping lists. |
| [Negative UNL](https://xrpl.org/docs/concepts/consensus-protocol/negative-unl) | How the network keeps validating while trusted validators are offline. |
| [Analysis of the XRP Ledger Consensus Protocol](https://arxiv.org/abs/1802.07242) (Chase, MacBrough 2018) | Why the quorum is 80% and lists must overlap by about 90%; xrpld's `calculateQuorum` cites its Theorem 8. |
| [Security Analysis of Ripple Consensus](https://arxiv.org/abs/2011.14816) (Amores-Sesar, Cachin, Mićić 2020) | Independent model of the code: a fork at 60% list overlap, a standstill with one lying validator. |
| [validators-example.txt](https://github.com/XRPLF/xrpld/blob/develop/cfg/validators-example.txt) | The default list sites and publisher keys a new server trusts (vl.ripple.com and unl.xrplf.org). |
| [XRPL Foundation dUNL (vl.xrplf.org)](https://vl.xrplf.org) | The Foundation's signed validator list (redirects to unl.xrplf.org); see [Default UNL Migration](https://xrpl.org/blog/2025/default-unl-migration). |
| [Ripple VL (vl.ripple.com)](https://vl.ripple.com) | Ripple's signed validator list, the other default publisher. |
| [`validator-list` method](https://xrpl.org/docs/references/http-websocket-apis/peer-port-methods/validator-list) | How lists are fetched and verified. |
| [Validator History Service (data.xrpl.org)](https://data.xrpl.org/) | Per-validator amendment votes and versions `xrpl_amendments` and `xrpl_validators` show (`/v1/network/...`); a third party, not the ledger. |
| [XRPL Foundation](https://xrpl.org/blog/2025/move-to-the-new-xrpl-foundation-commences) | Steward of the default UNL and XRPLF repos. Its own site now redirects to xrpl.org; its news is on the xrpl.org blog. |

## Xahau

| Source | Why |
|---|---|
| [Xahau docs](https://xahau.network/docs) | Xahau's reference; the older GitBook at docs.xahau.network still answers. |
| [Xahau transaction types](https://xahau.network/docs/protocol-reference/transactions/transaction-types) | Types that differ from the XRPL: SetHook, Remit, URIToken*, Import, ClaimReward, ... |
| [Xahau amendments](https://xahau.network/docs/features/amendments/) | Xahau's amendment set; Xahau lists XRPL types (AMMCreate) without enabling them. |
| [Xahau `server_definitions`](https://xahau.network/docs/features/http-websocket-apis/server-definitions/) | Xahau's answer adds `features` and hook data; `xrpl_definitions` reads it. |
| [Hooks introduction](https://xahau.network/docs/hooks/concepts/introduction/) / [Hook API conventions](https://xahau.network/docs/hooks/functions/overview/hook-api-conventions) | What a hook is and the C API naming every hook function follows. |
| [Xahau release notes 2026.10](https://xahau.network/docs/infrastructure/release-notes-2026-10) | What changed in a xahaud release. |
| [Xahau/xahaud](https://github.com/Xahau/xahaud) ([releases](https://github.com/Xahau/xahaud/releases)) | Xahau's server; tags equal node `build_version` (e.g. `2026.12.7-release+4453`). |
| [xahau-web](https://github.com/Xahau/xahau-web) | Source of the docs, for line permalinks. |
| [Genesis reward hook](https://github.com/Xahau/xahaud/blob/dev/hook/genesis/reward.c) | The balance reward formula `xrpl_account` estimates with. |
| [InFTF Data API](https://xahau.network/docs/data-apis/data-api/) | Circulating and locked XAH in `xrpl_supply` (`data.xahau.network/v1/ledgers/supply_info`). |
| [Hooks Builder](https://builder.xahau.network) | Browser IDE to compile and test hooks on testnet. |
| [Xahau VL (vl.xahau.org)](https://vl.xahau.org) | Xahau's signed validator list. |

## Libraries and wallets

| Source | Why |
|---|---|
| [xrp-dev on npm](https://registry.npmjs.org/xrp-dev) ([source](https://github.com/dayjobdoor/xrp-dev)) | The library all xrpler XRPL code uses (client, codec, address, Xahau definitions). npmjs.com's page answers curl with 403; the registry URL works. |
| [Xaman developer docs](https://docs.xaman.dev/) | Sign requests and payloads for Xaman, the wallet users sign xrpler's unsigned `tx_json` in. |
| [XRPL Labs](https://xrpl-labs.com) ([GitHub](https://github.com/XRPL-Labs)) | Makers of Xaman and Xahau tooling; run `testnet.xrpl-labs.com`, xrpler's XRPL testnet RPC. |

## Explorers and their APIs

| Source | Why |
|---|---|
| [XRPL Explorer](https://livenet.xrpl.org) ([testnet](https://testnet.xrpl.org)) | XRPLF's explorer; `xrpl_tx` and the wallet link `…/transactions/<hash>`. Also lists [amendments](https://livenet.xrpl.org/amendments). |
| [XRPSCAN](https://xrpscan.com) ([API docs](https://docs.xrpscan.com/api-documentation/introduction)) | Explorer with a keyless REST API (`api.xrpscan.com/api/v1/tx/<hash>`) and an [amendments page](https://xrpscan.com/amendments). |
| [Bithomp](https://bithomp.com) ([API docs](https://docs.bithomp.com/)) | Explorer for XRPL and Xahau; its API needs a key. The site answers curl with 403 (bot check), browsers load it. |
| [Xahau Explorer](https://explorer.xahau.network) ([testnet](https://explorer.xahau-test.net)) | Xahau's explorer; links are `/tx/<hash>` and `/<r-address>`. |
| [XahauExplorer](https://xahauexplorer.com/) / [XahScan](https://xahscan.com) | Community Xahau explorers, a second opinion on Xahau data. |

## Market data and news

| Source | Why |
|---|---|
| [CoinGecko simple/price](https://docs.coingecko.com/reference/simple-price) | The keyless endpoint `xrpl_price` uses (`api.coingecko.com/api/v3`). |
| [CoinGecko market_chart](https://docs.coingecko.com/reference/coins-id-market-chart) | The 24 h sparkline `xrpl_price` draws with `chart: true`. |
| [Bitstamp ticker](https://www.bitstamp.net/api/#tag/Tickers) | Keyless XRP/USD and XRP/EUR last trade and 24 h change for `xrpl_price`. |
| [bitbank public API](https://github.com/bitbankinc/bitbank-api-docs/blob/master/public-api.md) | Keyless XRP/JPY last trade for `xrpl_price`; `open` is the price 24 hours ago. |
| [Kraken](https://docs.kraken.com/api/docs/rest-api/get-ticker-information), [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductticker), [Bitfinex](https://docs.bitfinex.com/reference/rest-public-tickers), [Gemini](https://docs.gemini.com/rest/market-data), [Crypto.com](https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html), [Bitvavo](https://docs.bitvavo.com/), [OKX](https://www.okx.com/docs-v5/en/), [Binance](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints), [GMO Coin](https://api.coin.z.com/docs/), [bitFlyer](https://lightning.bitflyer.com/docs), [BitTrade](https://api-doc.bittrade.co.jp/) | Public tickers `xrpl_markets` compares, with Bitstamp and bitbank. |
| [TradingView](https://www.tradingview.com/symbols/XRPUSD/) | Chart and technicals pages `xrpl_price` links to; it has no public data API and xrpler does not scrape it. |
| [Google News RSS](https://news.google.com/rss/search?q=XRPL&hl=en-US&gl=US&ceid=US:en) | Search feed `xrpl_news` reads; `hl`/`gl`/`ceid` pick the edition. Its robots.txt disallows it: read only when the user names `google` or `coinpost`. |
| [crypto.news XRP tag](https://crypto.news/tag/xrp/feed/), [The Block](https://www.theblock.co/rss.xml), [Decrypt](https://decrypt.co/feed), [RippleX](https://dev.to/feed/ripplexdev), [新しい経済](https://www.neweconomy.jp/feed), [Crypto Times](https://crypto-times.jp/feed/) | Free feeds behind `xrpl_news source: "media"`; each site's robots.txt was checked on 2026-12-22 and allows them. |
| [XRPL blog list](https://raw.githubusercontent.com/XRPLF/xrpl-dev-portal/master/blog/sidebars.yaml), [GitHub releases API](https://docs.github.com/en/rest/releases/releases) (xrpld, Clio), [npm](https://registry.npmjs.org/xrpl) (xrpl.js), [PyPI's release feed](https://pypi.org/rss/project/xrpl-py/releases.xml) (xrpl-py), xahaud's git tags, [XRPL Labs status](https://status.xrpl-labs.com) | `xrpl_news source: "official"`; the status page also feeds `xrpl_ecosystem`. |
| [SEC EDGAR access rules](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data), [FSA feed](https://www.fsa.go.jp/fsaNewsListAll_rss2.xml), [JVCEA feed](https://jvcea.or.jp/feed/) | `xrpl_news source: "filings"`. The SEC wants a contact in every request and answers curl with 403 without one. |
| [Binance futures](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api), [Bybit](https://bybit-exchange.github.io/docs/v5/market/tickers), [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint), [Deribit](https://docs.deribit.com/), [CFTC Commitments of Traders](https://publicreporting.cftc.gov/resource/gpe5-46if.json?$limit=1) | Funding, open interest and futures positions for `xrpl_derivatives`, with OKX above. |
| [DefiLlama API](https://api-docs.defillama.com/) | Value locked, DEX volume and stablecoins for `xrpl_ecosystem`. |
| [CoinPost](https://coinpost.jp) ([feed](https://coinpost.jp/?feed=rss2)) | Japanese crypto news; `xrpl_news source: "coinpost"` reads its feed (latest articles only, tag filters ignored) plus Google News `site:coinpost.jp`. |

## Tokens and issuers

| Source | Why |
|---|---|
| [xrp-ledger.toml](https://xrpl.org/docs/references/xrp-ledger-toml) | The file a domain serves to claim its accounts and tokens; the way back `xrpl_token` and `xrpl_account` check. [ripple.com's](https://ripple.com/.well-known/xrp-ledger.toml) names Ripple's escrow wallets for `xrpl_supply`. |
| [RLUSD token addresses](https://docs.ripple.com/products/stablecoin/overview/token-addresses), [USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses), [SG-Forge CoinVertible](https://www.sgforge.com/product/coinvertible/) | The issuers' own pages naming their XRPL addresses. |
| [Ripple's RLUSD figures](https://api.ripple.com/v1/stablecoin/market-cap/RLUSD/total) | RLUSD on every chain, as Ripple counts it. |
| [XRPL Meta](https://xrplmeta.org) | `s1.xrplmeta.org` lists the issuers using a code; its ranking and supply figures are its own. |

Law, institutions and bridges have their sources in the [`xrpl-knowledge`](../skills/xrpl-knowledge/SKILL.md) skill, beside each fact.

## Agent hosts and tools

| Source | Why |
|---|---|
| [Pi](https://pi.dev) ([source](https://github.com/earendil-works/pi)) | The agent xrpler extends; extension, TUI, theme, package and codemode docs ship in its `docs/`. |
| [Agent Plugins](https://agent-plugins.org) ([mcp.json schema](https://agent-plugins.org/schemas/1.0.0/mcp.schema.json)) | The bundle format of `plugin.json` and `mcp.json`. |
| [xrpl-docs MCP](https://mcp.xrpledger.ai) | XRPL docs search over MCP (POST only: GET answers 405). |
| [xrpdev MCP](https://xrp.589.workers.dev/mcp) | Live ledger data and transaction builders over MCP, registered when `XRPDEV_MCP_TOKEN` is set (401 without it). |
| [OpenClaw docs](https://docs.openclaw.ai/) ([source](https://github.com/openclaw/openclaw)) | The other host that loads xrpler as an Agent Plugins bundle. |

## NFT and DID content

| Source | Why |
|---|---|
| [Filebase IPFS gateway](https://docs.filebase.com/ipfs-concepts/what-is-an-ipfs-gateway) | `ipfs.filebase.io`, the default `XRPLER_IPFS_GATEWAY` for `ipfs://` metadata and images (its root answers 404; `/ipfs/<cid>` paths answer). |
| [arweave.net](https://arweave.net/) | The gateway `ar://` URIs are fetched through. |
| [Cloudflare DNS over HTTPS (JSON)](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/) | `cloudflare-dns.com/dns-query`, how hosts are checked for private addresses where there is no resolver (workerd). |
