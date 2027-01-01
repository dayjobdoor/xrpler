# Where to get history and statistics

Every service was called on 2026-12-24 at about 16:00 UTC. One account's history needs only the first table; the whole network's needs the second.

## Servers with all of history, free

| Server | What answered |
|---|---|
| `https://s1.ripple.com:51234/`, `https://s2.ripple.com:51234/` | Ledgers 32570 to now, Clio 2.9.0 (so `mpt_holders`, `nft_history` and the like work). Not for business use |
| `https://xrplcluster.com/` | The same span, no Clio methods. Refuses soon when pressed ([building.md](building.md)) |
| `https://xahau.network/` | Xahau, ledger 1 (October 2023) to now |

- Ask `account_tx` and follow `marker`. In code: skill `xrp-dev`.
- **Nothing exists before ledger 32570** (2013-01-01 03:21:10 UTC): the first ones were lost ([history.md](history.md)).
- Running it oneself: about 44 TB ([wallets.md](wallets.md)).

## Whole-network analysis and APIs

| Source | State |
|---|---|
| [Dune](https://docs.dune.com/data-catalog/xrpl/overview) | SQL over XRPL transactions, transfers and ledgers. Without paying one can only look at dashboards others made: running a query or using the API needs a paid plan or the [7-day trial](https://docs.dune.com/resources/credits-billing/how-credits-work) (2026-12-24; [prices](https://dune.com/pricing)) |
| BigQuery `xrpledgerdata.fullhistory.transactions` | A [community dataset](https://github.com/WietseWind/fetch-xrpl-transactions/tree/google-bigquery). Its loader was last changed in 2023: look at the newest row before using it |
| [Bitquery](https://docs.bitquery.io/docs/cloud/ripple) | Parquet files, sold; samples are free |
| [XRPSCAN](https://docs.xrpscan.com/api-documentation/introduction.md) | No key, not for commercial use. For early ledgers its `close_time_human` is an hour off: use `close_time` |
| [Bithomp](https://docs.bithomp.com/) | A key; the free one allows 5 requests a minute and 500 a day, not for commercial use |
| [data.xrpl.org](https://data.xrpl.org/v1/network/amendments/vote/main) | Validators and amendment votes only |
| [DefiLlama](https://api.llama.fi/v2/chains) | Pools, stablecoins and trading volume of the XRPL. Not Xahau. In xrpler: `xrpl_ecosystem` |
| Ripple's Data API v2 | [Shut down in 2023](https://xrpl.org/blog/2023/data-api-v2-deprecated). Old code that calls `data.ripple.com` fails |

**Counting activity on Xahau**: leave out the `Entropy` pseudo-transactions. The validators write about 19 into every ledger since the RNG feature, about 370,000 a day. An explorer's total may include them. Estimates without them: [xahau.md](xahau.md).
