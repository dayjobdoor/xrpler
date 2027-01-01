# Project and meme tokens, and tokens that will not sell

Checked 2026-12-24, on the ledger where flags or amounts are given. Listing a token here says who issues it, not that it is worth anything. RLUSD, other stablecoins and tokenized funds are in [tokens.md](tokens.md).

## Who issues what

`xrpl_token` cannot confirm many of these: their sites answer with an error, or their Domain points at a launchpad's page that is down. **"Unconfirmed" there is not proof of a fake, and a large pool is not proof of the real one.** The last column says what names the issuer.

| Token | Issuer | Named by |
|---|---|---|
| SOLO | `rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz` | [TX](https://app.tx.org/bridge/convert)'s converter. **Replaced**, see below |
| CORE | `rcoreNywaoz2ZCQ8Lg2EbSLnGuRBmun6D` | The same. The code is `CORE`; a token called "COREUM" is another one |
| TX | `rxXXXeMX8Gy5YvibvGLnQJ1XKKD7UswM1`, currency `coreum3c7e9c3980` | The same. Its older `coreum7c8eb29e07`, same issuer, is marked "Do not buy, sell, or use" |
| CSC | `rCSCManTZ8ME9EoLrSHHYKW8PPwWMgkwr` | casinocoin.im's toml |
| XPM | `rXPMxBeefHGxx2K7g5qmmWq3gFsgawkoa` | xpmarket.com's toml. `rXPMof2PnL56qkzP1BjJFWmFCBitYNjV7` copies the Domain only |
| MAG | `rXmagwMmnFtVet3uL26Q2iwk287SRvVMJ` | xmagnetic.org's toml |
| WLBN | `rDJz8WJhsKgydqJzSZXMpsJot3eRmSkR5` | wellbian.io's toml |
| CRYPTO | `rRbiKwcueo6MchUpMFDce9XpDwHhRLPFo` | cryptoland.io's page |
| FUZZY | `rhCAT4hRdi2Y9puNdkpMzxrdKa5wkppR62` | fuzzyxrp.com |
| PHNIX | `rDFXbW2ZZCG5WgPtqwNiA2xZokLMm9ivmN` | phnix.io |
| DROP | `rszenFJoDdiGjyezQc8pME9KWDQH43Tswh` | xrp-drop.com |
| ARMY, SEAL | `rGG3wQ4kUzd7Jnmk1n5NWPZjjut62kCBfC`, `r4pXXQzJ8soYSX4QKeeW4BzRQS1PCtVYLJ` | Nobody found: say so |
| XAH, EVR on the XRPL | `rswh1fvyLqHizBS2awu1vs6QcmwTBd9qiv`, `ra9g3LAJm9xJu8Awe7oWzR6VXFB1mpFtSe` | [GateHub](https://gatehub.net/legal/gatehub-crypto/xrpl-addresses): its IOUs, not the coins |
| BTC, ETH, USD | `rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B` | [Bitstamp](https://www.bitstamp.net/faq/iou-btc-usd-deposit): IOUs, not offered in the US, the EU or Singapore |
| "USDT" | `rGbUjUtNVq5M3Un5r4efJqHed4o5P2Usdt` | **Not Tether**: its [own list](https://tether.to/en/supported-protocols/) has no XRPL |

- **SOLO and CORE were merged into TX** in 2026 ([TX](https://medium.com/@txEcosystem/sologenic-to-join-tx-token-generation-migration-and-proof-of-support-emissions-a64668add381)): 1 SOLO becomes 2.345422 TX. Holders with their own wallet "need to swap their tokens manually". No deadline was published. Start from tx.org, never from a message: a migration is what scammers imitate.
- **Airdrops to XRP holders: none is running that a project's own page confirms** (2026-12-24). Flare's ended on [2026-01-30](https://flare.network/flaredrops), and Songbird's, SOLO's, CORE's and EVR's are long over. Holding XRP on an old snapshot day gives nothing now. Xaman [never made one](https://help.xaman.app/app/scams-and-staying-safe/airdrop-scams). "Claim your airdrop" is how wallets get emptied.
- The largest pools now: `xrpl_ecosystem` with `pools: true`. One of the largest had a single provider owning all of it, so its price meant nothing.

## "I bought it and cannot sell"

Read `xrpl_token` for the issuer, `xrpl_account` for the holder and `xrpl_amm` / `xrpl_orderbook` for buyers. Then name the cause by what you saw:

| Cause | What shows it | What selling answers |
|---|---|---|
| **Nobody buys** (most common) | Empty order book; no pool, or only a little XRP in it | `tecPATH_DRY`, `tecPATH_PARTIAL`, `tecKILLED` |
| The maker emptied the pool | The same, with `AMMWithdraw` in the pool's history | The same |
| The issuer froze this holder | `freeze_peer` or `deep_freeze_peer` on the trust line | `tecUNFUNDED_OFFER`, `tecPATH_DRY` |
| The issuer froze everyone | `lsfGlobalFreeze` on the issuer | `tecFROZEN` |
| Holders cannot pay each other | The issuer lacks `lsfDefaultRipple` | `tecPATH_DRY` |
| Approval needed | `lsfRequireAuth` on the issuer | `terNO_AUTH` |
| Selling all of it with a transfer fee | `TransferRate` above 1,000,000,000 | `tecPATH_PARTIAL`: sell a little less |
| Too little XRP to leave an offer open | Balance near the reserve; an offer needs 0.2 XRP, **not 2** | `tecINSUF_RESERVE_OFFER`. An offer that fills at once needs none |

- A blackholed issuer can no longer freeze, issue more or change the fee. It proves nothing about buyers.
- Nobody can reverse the purchase. Whoever offers to "unlock" the token for a fee or a signature is the next scam.

## Getting the 0.2 XRP back

A trust line locks 0.2 XRP until it is closed. This works for worthless and even frozen tokens (from [xrpld's code](https://github.com/XRPLF/xrpld/tree/3.5.0/src/libxrpl/tx)):

1. Get the balance to zero: sell, or **send all of it to the issuer, which destroys it**. Only when it is worthless, and only after the user confirms. A freeze does not stop this; an issuer with deposit authorization (RLUSD) or a required tag does. Tokens sent back to a company like GateHub without its tag may simply be gone.
2. `TrustSet` with limit `0` and `tfSetNoRipple` (131072). Most wallets call this "remove token". (An account with `asfDefaultRipple` on uses `tfClearNoRipple`, 262144, instead.)

The account itself cannot be deleted while any trust line exists.
