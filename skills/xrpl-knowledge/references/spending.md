# Spending XRP: shops, cards, taking payments, giving

Checked 2026-12-25 on the operators' own pages, unless marked. These services change often: look at the page before you advise.

**Ask first whether a card spends XRP or only earns it.** Most only earn.

## Japan

| Service | XRP | How |
|---|---|---|
| [楽天ウォレット → 楽天キャッシュ](https://www.rakuten-wallet.co.jp/cash_charge/) | **Spends** (since April 2026) | XRP held there is sold and charged as 楽天キャッシュ, for 楽天市場 and 楽天ペイ shops. No charge fee; ¥1,000 to ¥100,000, and ¥100,000 a month in all |
| [SBI VISAクリプトカード](https://www.sbivc.co.jp/cryptocard) | **Earns** | A credit card paid in yen. One of BTC, ETH or XRP is chosen when applying; 0.5%, Gold 1.0%. Needs a VCTRADE account |
| [メルカリ](https://help.jp.mercari.com/guide/articles/1336/) | Buys | XRP can be bought there, but [paying at checkout](https://help.jp.mercari.com/guide/articles/1506/) takes Bitcoin only |
| [PayPay from Binance Japan](https://about.paypay.ne.jp/pr/20251121/01) | Probably spends | Crypto sold there becomes PayPayマネー. That XRP counts was not confirmed |
| [日本WEB3推進協会](https://jweb3.or.jp/donation-crypto), a 特例認定NPO | Gift | Takes XRP on the ledger |

**Not XRP, though often named with it**: the EPOS CRYPTOカード for bitbank pays its bill in [Bitcoin only](https://support.bitbank.cc/hc/ja/articles/55321164531737); the Binance Japan card earns BNB and takes [no new applicants](https://www.binance.com/ja/support/announcement/detail/616ca8b3f3134d258aaed9141c718156) since 2026-11-28; Bitrefill's gift cards [do not take XRP](https://docs.bitrefill.com/docs/crypto-payments); [Matsuya Ginza's trial](https://www.garage.co.jp/en/pr/release/20261214) takes USDC and JPYC. No ふるさと納税 that takes XRP was found, though the portals were not all searched. No network of shops taking XRP from a wallet was found.

## Tax in Japan when it is used

General rules from the [国税庁 FAQ](https://www.nta.go.jp/publication/pamph/pdf/virtual_currency_faq_03.pdf) (令和8年12月23日); one's own case is for a 税理士.

- **Paying is selling** (1-2): the price of the goods less the cost of the coins is income. Charging 楽天キャッシュ is a sale too. Every purchase needs a record.
- **Giving to an NPO** (1-4): the gift counts at the market value then. A receipt from a 認定NPO can bring 寄附金控除, but the giver also has the rise in value as income. Some NPOs say theirs brings none: ask first.
- **Giving it away or selling far too cheaply to a person** (2-10): the giver counts the market value as income for a gift, and 70% of it for a sale below 70%.
- Earned card points: the FAQ has no item on them.

## Elsewhere

None of these is open to people living in Japan.

| Card | For | XRP |
|---|---|---|
| [Gemini, XRP Edition](https://www.gemini.com/xrp) (credit) | US | **Earns** up to 4% |
| [Uphold](https://support.uphold.com/hc/en-us/articles/41106030548763) (debit) | US except some states, UK | Spends; the US card also earns XRP |
| [Coinbase Card](https://help.coinbase.com/en/coinbase/trading-and-funding/coinbase-card/cb-card) (debit) | US except Hawaii | Spends what Coinbase supports; each use is a sale |
| [BitPay Card](https://support.bitpay.com/hc/en-us/articles/360062375751) | | "Currently Paused" (2026-12-21) |

Settling card payments in RLUSD (Ripple, Mastercard, WebBank, Gemini) was announced in November 2025 as something to [explore](https://ripple.com/ripple-press/ripple-teams-up-with-mastercard-webbank-and-gemini). No source shows it live.

## A shop that wants to take it

| Way | XRP | RLUSD | Cost |
|---|---|---|---|
| [Xaman payment link or QR](https://docs.xaman.dev/simple-link-qr/payment-request-link), to one's own account | Yes | Yes | The ledger's fee, paid by the customer |
| [BitPay](https://www.bitpay.com/pricing) | Yes | Not listed | 2% + 25¢, less for large volume; can pay out in money |
| [NOWPayments](https://nowpayments.io/pricing) | Yes | Not found | "1% Service fee" |
| [Crypto.com Pay](https://help.crypto.com/en/articles/6075352) | Only from inside its app | No | |
| [Triple-A](https://developers.triple-a.io/docs/crypto-payments/building-blocks/) | No | No | |

With a link of one's own, credit by `delivered_amount` and issuer, with a destination tag per order: [accepting.md](accepting.md). A link can be paid in another asset through a path.
