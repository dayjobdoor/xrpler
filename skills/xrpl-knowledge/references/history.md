# History, records and incidents

Checked 2026-12-24. "Ledger" means read on `s2.ripple.com`, which holds all history there is.

## Beginnings

- Jed McCaleb, Arthur Britto and David Schwartz built the ledger from 2011; it [launched in June 2012](https://xrpl.org/about/history.md). The company was NewCoin, then OpenCoin, then Ripple Labs (2013). 100 billion XRP were made at the start; there was no mining and none can be added.
- **Split**: 80 billion to the company, 20 billion to founders. The SEC's [2020 complaint](https://archive.org/download/gov.uscourts.nysd.551082/gov.uscourts.nysd.551082.4.0.pdf) (paragraphs 45-46) says 9 billion each to McCaleb and Chris Larsen and 2 billion to a third person it does not name. Schwartz was not among the three.
- **The ledger cannot prove that split.** Ledgers 1 to 32,569 were [lost to an early server bug](https://xrpl.org/docs/infrastructure/configuration/data-retention/configure-full-history.md) and no server has them. The oldest is 32,570, closed 2013-01-01 03:21:10 UTC with 99,999,999,999.99632 XRP. The balances are all there; only the first transactions are missing. Whoever shows "on-chain proof" of 2012 is wrong.
- **Escrow**: on 2017-12-08 Ripple [locked 55 billion](https://ripple.com/insights/ripple-escrows-55-billion-xrp-for-supply-predictability/) in 55 contracts of 1 billion. `xrpl_supply` has what is left.
- **McCaleb** left in 2013 and co-founded Stellar, a separate network. Ripple says he [sold the last of his settlement XRP](https://ripple.com/insights/the-stand-is-finally-out-of-tacos) in July 2022. His known account `rEhKZcz5Ndjm9BzZmmKrtvhXPnSWByssDv` held 177.69 XRP. That says nothing about accounts nobody knows.

## Price records and market cap

- **The all-time high depends on the source**: $3.65 on 2025-07-17 (CoinGecko) or $3.84 on 2018-01-04 (CoinMarketCap). Name the source. In yen CoinGecko has ¥541.92, at the 2025 peak.
- All-time low: $0.0027 on 2014-05-21 (CoinGecko).
- **"Circulating supply" leaves out all of Ripple's XRP, not only the escrow.** On 2026-12-24 both sites showed 63.75 billion of 99.99 billion existing, which leaves 36.2 billion out; the escrow was 30.8 billion of that. What Ripple itself says it holds is in [SKILL.md](../SKILL.md). Market cap uses the smaller number. `xrpl_supply` and `xrpl_price` have today's.

## When the ledger stopped

`ledger` on s2 shows each for yourself.

| When (UTC) | What happened |
|---|---|
| 2021-11-03, 12:23 to 12:47 | Closed slowly and with gaps, up to 5 minutes long. RippleX called it a [transient halt](https://dev.to/ripplexdev/update-on-the-xrpl-5f3e) |
| 2024-11-25, 13:39 to 13:49 | No gap: ledgers closed every few seconds but empty, 92,346,906 to 92,347,081. A [caching bug](https://xrpl.org/blog/2025/vulnerabilitydisclosurereport-bug-nov2024.md) crashed servers; fixed in rippled 2.3.0 |
| 2025-02-04, 21:54 to 22:58 | No ledger for 64 minutes ([consensus.md](consensus.md)) |

None of these split the ledger or changed a balance. Other halts before 2021 may exist; none was found documented.

## Thefts

Each came from stolen keys or stolen access, not from breaking the ledger.

- **Binance, 2026-10-29: the largest crypto theft so far**, more than US$6 billion on ten networks ([US Department of Justice](https://www.justice.gov/opa/pr/justice-department-announces-actions-disrupt-north-koreas-massive-theft-cryptocurrency), which names North Korea's "TraderTraitor").
  - **XRP went first** (ledger): between 20:05:00 and 20:09:20 UTC five Binance accounts sent 233,461,943 XRP to `rK21t6nGLy4MNDqhvy3pGwcLFy25qgfzMx`; the largest was 185 million (`78E31E7BB06ADABE2322FDD0553533873C1D90664AEDE0C12DE06208F50BFA6A`).
  - It lay still until 2026-11-02, went to six accounts, and left `ryB7NESZcttqzRioiD5L6Kf5tFL87ktmx` in 1,313 payments to 100 others by 2026-11-12. **None of these seven holds any of it now**, whatever pages from early November say. Most was turned into bitcoin, largely through THORChain ([Elliptic, reported by the press](https://coinpaper.com/39207/stolen-xrp-reappears-in-bitcoin-laundering-trail-as-binance-hack-investigation-expands)).
  - Nobody could freeze the XRP. Issuers froze stablecoins: of 88.5 million stolen RLUSD, Ripple froze about 40.5 million, on Ethereum ([Crystal](https://crystalintelligence.com/stablecoins/stolen-stablecoins-binance)).
  - [Binance's own report](https://x.com/binance/article/2117626126214504729): it bears the loss, not its users. The way in was its staff: a tampered install of an AI coding tool, fake job interviews with malware, then an internal AI tool. Withdrawals were fully back on 2026-11-26 (press).
  - The FBI warns that the same group ran a false employer, ["CITA Lab"](https://www.ic3.gov/PSA/2026/PSA261217), whose "code review tests" install malware (2026-12-17).
- **Bitget, 2026-09-24**: several coins, XRP among them, from its hot and warm wallets ([Elliptic](https://www.elliptic.co/insights/bitget-attack-pushes-suspected-north-korea-crypto-heists-over-1-billion-in-2026)). The XRP share was not checked.
- **Chris Larsen, 2024-01-30**: 213,078,759 XRP left `rJNLz3A1qPKfWCtJLPhmMZAfBkutC2Qojm` in 8 payments (ledger). He said they were his own, not Ripple's (press). The press, citing a US forfeiture case, puts the total at 283 million and the cause at a [password manager breach](https://cointelegraph.com/news/ripple-co-founder-larsen-150m-xrp-theft-password-manager-breach).
- **GateHub, June 2019**: about 100 wallets, [by its own statement](https://gatehub.net/blog/gatehub-preliminary-statement/). The 23 million XRP figure is press.
- **Nobitex, 2025-06-18**: 373,852 XRP went to an address nobody can hold a key for, so it is gone (ledger 96,883,446).
- **`xrpl` on npm, 2025-04-21**: a maintainer was phished and five versions that stole keys were up for some hours ([disclosure](https://xrpl.org/blog/2025/vulnerabilitydisclosurereport-bug-apr2025.md)). The versions are in [SKILL.md](../SKILL.md).
- **Evernode on Xahau, 2026-12-22**: [evernode.md](evernode.md).
