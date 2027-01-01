# Issuing a token from Japan: which law applies

Checked 2026-12-25 in the law texts at e-Gov, the FSA's guidelines and JVCEA's rules. The ledger lets anyone issue; the law does not. How to set a token up: [ledger.md](ledger.md).

**Say this first**: what counts is what holders can do with the token, not its name. The FSA decides each case by its facts (「最終的には個別具体的に判断」), so give the rule and send the company to a lawyer or the FSA's [FinTechサポートデスク](https://www.fsa.go.jp/news/27/sonota/20151214-2.html) before it launches. Do not say "points are fine".

## What is it?

| Design | Treated as | What that asks for |
|---|---|---|
| Points given free with a purchase, used only at the issuer | Neither prepaid (前払式支払手段 needs 「対価を得て」) nor crypto | 景品表示法 limits, below |
| Bought balance, used at the issuer only | 前払式支払手段（自家型） | A 届出 (第5条) once more than 1,000万円 is unused on 3/31 or 9/30, and a deposit of at least half of the unused balance (第14条) |
| Bought balance, used at other shops too | 前払式支払手段（第三者型） | **Registration before issuing** (第7条), and the same deposit |
| Either of the two, valid for 6 months or less | Outside those rules | |
| **Bought balance that holders can send to anyone on a blockchain** | **電子決済手段 (a stablecoin)** | A prepaid issuer may not issue it at all |
| Coin worth a fixed number of yen, redeemable | 電子決済手段 | Only banks, 資金移動業者 and trust companies can issue it |
| Free price, can move between strangers, can be sold | 暗号資産 | Selling it as a business is 暗号資産交換業: registration |
| Share of profits | 電子記録移転権利 (securities law) | 第二種金融商品取引業 to offer it oneself; a 有価証券届出書 for large public offers |
| NFT | Usually not crypto if the issuer says it is not for payment **and** a unit costs 1,000円 or more, or there are 100万 units or fewer | Real use as money changes the answer ([FSA answers, 2023-03-24](https://www.fsa.go.jp/news/r4/sonota/20230324-2/1.pdf)) |

Sources: [資金決済法](https://laws.e-gov.go.jp/law/421AC0000000059) (the article numbers in the table); [電子決済手段等取引業者府令](https://laws.e-gov.go.jp/law/505M60000002048) 第2条; [前払式府令](https://laws.e-gov.go.jp/law/422M60000002003) 第23条の3; guidelines on [prepaid](https://www.fsa.go.jp/common/law/guide/kaisya/05.pdf) (Ⅰ-1-4) and [crypto](https://www.fsa.go.jp/common/law/guide/kaisya/16.pdf) (Ⅰ-1-1).

- **The trap for a points or balance token**: the prepaid guideline names the blockchain case itself, a balance issued so that it can circulate among unspecified people. The grace period for it ended on 2025-06-01. Free transfer between holders is what pushes a design from "points" into the regulated rows.
- The FSA's questions for crypto: can it move between unspecified people on a blockchain, can it be exchanged for money without the issuer's limits, is there a market for it? A trust-line token that trades on the XRPL's DEX looks like a yes to all three.

## XRPL settings that keep a token closed

| Setting | Effect |
|---|---|
| MPT **without** `CanTransfer` | Holders can only give it back to the issuer |
| MPT without `CanTrade` | Not on the DEX or in an AMM |
| Trust-line token without `asfDefaultRipple` | Holders cannot pay each other |
| `RequireAuth` | Only approved holders, but approved ones can still pay each other |

No official text maps these settings to the law. That a non-transferable MPT is the safest shape for points, and that approval, freezing or clawback alone do not make a token "closed", is my reading, not a ruling.

## Selling, giving away, taking XRP

- **Selling one's own token as a business needs registration.** Without it: up to 3 years or 300万円 (資金決済法 第107条). The usual way is a registered exchange that sells it under [JVCEA's rules](https://jvcea.or.jp/cat_industry/common/).
- **Giving it away** is neither sale nor exchange by the wording of 第2条第15項. No FSA statement saying so was found. Buying the tokens back is covered by it.
- **A shop that takes XRP for its own goods**: by the same wording no registration, and law firms say so; no direct answer by the FSA was found. Selling XRP to customers, or giving change in XRP, is another matter.
- **Points given with a purchase** (景品表示法, [消費者庁](https://www.caa.go.jp/policies/policy/representation/fair_labeling/premium_regulation/)): to every buyer up to 200円, or 20% of a purchase of 1,000円 or more. Points that only cut the price of the issuer's own goods count as a discount, not a gift.
- **Tax for the issuer**: a company token still under a transfer restriction, and crypto held at year end, are in [companies.md](companies.md).

## What changes with the 金商法 reform

From the day its main part starts, by 2027-07-22 at the latest ([説明資料](https://www.fsa.go.jp/common/diet/221/02/03.pdf)): an issuer that raises money with crypto must publish information first and then every year; free grants are exempt; false statements are punished; and unregistered crypto business moves from the 3-year to the 10-year penalty ([japan.md](japan.md)).
