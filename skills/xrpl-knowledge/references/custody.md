# XRP kept by an exchange: if it fails, is hacked, or holds a deposit

Checked 2026-12-24. What the law and past cases say, not advice on anyone's own claim. "Press" marks what no primary source was found for.

**In short**: the answer hangs on the country, and on whether the coins were *held for* the customer or *lent to* the firm. XRP in one's own wallet is not touched by an exchange's failure.

## Japan

By 資金決済法 ([text](https://laws.e-gov.go.jp/law/421AC0000000059)), a registered exchange must:

- keep customers' crypto apart from its own, at least 95% of it offline, and hold crypto of its own of the same kind and amount against the part that is online (履行保証暗号資産): 第63条の11, 第63条の11の2;
- put customers' yen in trust: 第63条の11第1項;
- have an accountant audit this.

**A customer is paid from those segregated coins before other creditors** (第63条の19の2). The law does not promise that enough is there, nor how soon. These rules move to 金融商品取引法 with the reform ([japan.md](japan.md)); the priority stays.

**Not covered**: 貸暗号資産. Coins lent to the firm are the firm's, and the lender is an ordinary creditor. Nor any firm not registered in Japan.

| Case | What customers got |
|---|---|
| **BITPoint**, 2019-07-11: 28,106,343 XRP stolen, with four other coins | The firm bought back all that customers had lost within two days, to repay in the same coins ([report](https://www2.jpx.co.jp/disc/38250/140120190716472191.pdf)) |
| **FTX Japan**, 2022 | The firm said balances were returned one for one; withdrawals opened again on 2023-02-21 ([Custodiem](https://support.custodiem.com/hc/ja/articles/23142637960717), its name now) |
| **DMM Bitcoin**, 2024-05-31: 4,502.9 BTC stolen ([regulator](https://lfb.mof.go.jp/kantou/kinyuu/pagekthp0270000030.html)) | Accounts and assets moved to SBI VC トレード on 2025-03-08 ([SBI VC](https://www.sbivc.co.jp/newsview/273xz3k65)) |
| **Coincheck**, 2018: 523 million NEM stolen | Yen, not NEM: 88.549 for each ([Coincheck](https://corporate.coincheck.com/press/dG-nDV-c)) |
| **Zaif**, 2018 | Those who agreed to move to the buyer, フィスコ, were compensated ([Zaif](https://corp.zaif.jp/info/10789)) |
| **Mt. Gox**, 2014 | BTC, BCH and cash. Still being paid: the deadline moved to **2027-10-31** ([trustee, 2026-10-16](https://www.mtgox.com/img/pdf/20261016_b3a13e0f-55f6-4653-913b-be80762390e8_announcement_en.pdf)) |

These are how particular cases ended, not a promise: one paid yen instead of coins, one is still paying after twelve years.

**BITPOINT closed on 2026-12-23** and its accounts went to SBI VC トレード's VCTRADE. **Crypto sent to an old BITPOINT deposit address since 2026-11-30 13:00 (Japan) is not credited** ([SBI VC](https://www.sbivc.co.jp/newsview/y-lpmkm6e)). Delete saved addresses.

## United States

- No federal law makes a crypto exchange keep customers' coins apart for them. What counts is the contract: [Coinbase's](https://www.coinbase.com/legal/user_agreement/united_states) treats them as "financial assets" it holds for the customer.
- **FTX paid dollars, at the prices of 2022-11-11: $0.3762385 for an XRP** ([court table](https://storage.courtlistener.com/recap/gov.uscourts.deb.188450/gov.uscourts.deb.188450.7090.1.pdf)). By 2026-07-31 most customers had received 105% of that ([FTX](https://www.prnewswire.com/news-releases/ftx-announces-fifth-distribution-of-approximately-900-million-to-creditors-on-july-31-2026-302828726.html)): "more than 100%" is of the old dollar value, not of the coins.
- **Celsius**: coins in "Earn" accounts belonged to Celsius ([ruling of 2023-01-04](https://www.nysb.uscourts.gov/sites/default/files/opinions/312902_1822_opinion.pdf), US Bankruptcy Court, Southern District of New York). At BlockFi, customers of the plain wallet got theirs back and those of the interest accounts became creditors (press). An account that pays interest is a loan to the firm.

## European Union

MiCA [article 75](https://www.esma.europa.eu/publications-and-data/interactive-single-rulebook/mica/article-75-providing-custody-and): a licensed custodian keeps clients' crypto legally apart, out of reach of its creditors, and answers for losses it causes, up to the market value at the time of the loss.

## Hacked but not bankrupt

The firm decides. Binance said it would bear the loss of 2026-10-29 itself ([history.md](history.md)).

## Proof of reserves

It shows that a firm controlled some coins at one moment. It does **not** show that all debts were counted, that the coins were not borrowed for the day, or that they are still there; the US audit regulator says it is [not an audit](https://pcaobus.org/resources/information-for-investors/investor-advisories/investor-advisory-exercise-caution-with-third-party-verification-proof-of-reserve-reports).

| Firm | XRP in it |
|---|---|
| [Kraken](https://www.kraken.com/proof-of-reserves) | Yes, as of 2026-09-30, looked at by an accountant |
| [OKX](https://www.okx.com/proof-of-reserves/detail) | Yes, monthly; 104% in December 2026 |
| [Binance](https://www.binance.com/en/proof-of-reserves) | It publishes one; the current XRP figure could not be read |
| [Coinbase](https://www.coinbase.com/cbxrp/proof-of-reserves) | Only for cbXRP, not for exchange balances |

## A deposit is held: the travel rule (トラベルルール)

Between exchanges, the sender's and receiver's names travel with the coins. In Japan since 2023-06-01 (犯罪収益移転防止法 第10条の5, [金融庁](https://www.fsa.go.jp/news/r4/sonota/20230526-2/20230526-2.html)), for any amount.

- **Between Japan and abroad it has also applied since [2023-06-01](https://www.fsa.go.jp/news/r4/sonota/20230526-2/20230526-2.html), but only to listed places.** The list has grown in steps: 28 places [until spring 2025](https://www.fsa.go.jp/news/r6/sonota/20250425/02.pdf), then 58, and 63 since 2026-08-03 ([金融庁](https://www.fsa.go.jp/news/r8/sonota/20260707-2/20260707-2.html), [list](https://www.fsa.go.jp/news/r8/sonota/20260707-2/03.pdf)): the US, the UK, Korea, Singapore, Hong Kong, the UAE and most of the EU among them. China, Vietnam, Russia and Australia are not on it. For places not listed the law asks for no such notice; it does not thereby forbid sending there, and each exchange decides where it sends.
- One's own wallet is outside the notification, but the exchange must ask whose it is and keep the answer. **In the EU**, above 1,000 euro to or from one's own wallet, the firm must check that the client really controls it ([Regulation 2023/1113](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32023R1113), articles 14 and 16).
- Systems do not all talk to each other: [Coincheck](https://faq.coincheck.com/answer/685d3eaafbbb415c24f6c266/) uses TRUST, [SBI VC](https://www.sbivc.co.jp/faqs/content/travelrule_03) and [BitTrade](https://support.bittrade.co.jp/hc/ja/articles/23426402865817) use Sygna, [bitFlyer](https://bitflyer.com/ja-jp/faq/5-28) sends only to a list of its own. Check before sending; see [japan.md](japan.md).
- **What to do when a deposit is held**: look the transaction up (`xrpl_tx`): delivered, and with the right tag? Then answer the receiving exchange's questions, and ask the sending one to supply the data. Do not send again. Nobody has to pay to have a deposit released: that demand is a scam.
