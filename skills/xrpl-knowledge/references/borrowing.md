# Borrowing yen or dollars against XRP

Checked 2026-12-25 on the firms' own pages unless marked "press". Not advice, and no firm here is a recommendation. Terms move: open the page before you quote a rate.

**In short**: from Japan, a company or sole proprietor can borrow yen against XRP from one registered lender, from 5,000万円. For a private person no Japanese loan against XRP was found; SBI plans one for 2027. The XRP Ledger has no loan of its own today ([upcoming.md](upcoming.md)).

## Japan

| 貸し手 | 担保 | 条件 |
|---|---|---|
| **[Fintertech](https://prtimes.jp/main/html/rd/p/000000374.000056375.html)**（大和証券グループ本社とクレディセゾン、東京都知事(3)第31772号）、2026-12-01 から XRP も対象 | **XRP は法人と個人事業主だけ**。BTC と ETH は個人も可 | XRP: 5,000万円〜5億円、年4.0〜6.8%、担保掛目30%、1年（更新あり）、遅延損害金 年15.0% |
| [SBI VCトレード](https://www.sbivc.co.jp/newsview/wvqeujp_12)（2026-11-27 に貸金業登録） | BTC、ETH、XRP | **2027年中に開始予定。条件は未発表** |
| [CRYL](https://cryl.net/)、[汐留トラスト](https://shiodome-trust.com/services/digital_asset) | BTC だけ | XRP は不可 |

- **What happens when XRP falls**, by [Fintertech's FAQ](https://dabl.fintertech.jp/faq): mails at 175%, 140% and 120% of the debt, and the collateral may be sold at 120%. From a loan taken at the full 30% that is a fall of about 64%, a little less with interest. **If the sale does not cover the debt, the borrower owes the rest.** The coins are sent to the lender; how it keeps them it does not say.
- **SBI's plan is not a pledge**: the customer lends the coins to SBI, they become SBI's, outside 分別管理, and may not come back if SBI fails, by its own notice.
- **Tax**: the [国税庁 FAQ](https://www.nta.go.jp/publication/pamph/pdf/virtual_currency_faq_03.pdf) (令和8年12月) does not mention 担保. Fintertech's own view: giving collateral is generally not a sale, while a forced sale, or repaying in coins, is one and is taxed. The user's own case is for a 税理士.
- Anyone who lends in Japan as a business must be registered: look the number up at the [金融庁](https://www.fsa.go.jp/ordinary/kensaku/). A loan offered in a message, with a fee to pay first, is a scam.

## Abroad

None of these pages says that people living in Japan are served.

| Firm | Terms for XRP | Who holds it |
|---|---|---|
| [Nexo](https://nexo.com/borrow/xrp) | Up to 30% of its value; the level at which it sells is shown only in the app | Nexo |
| [Kraken Flexline](https://support.kraken.com/articles/introducing-flexline) | 10 to 25% a year, fixed; XRP counted at [5% less](https://support.kraken.com/articles/204585998-collateral-currency). In the US only for "eligible contract participants", large or professional clients; not in the UK, Canada, Australia and others | Kraken |
| [Uphold](https://uphold.com/en-us/xrp-backed-loans), since 2026-12-10 | RLUSD up to 55%, at most $200,000, 1% to open; some US states. **Its page still showed "(X)%" for the interest** | The XRP becomes FXRP and goes into a Morpho market |
| Coinbase | USDC, up to $100,000 (its search listing); 49%, sold at 62.5% (press). The largest market on Morpho does have 62.5% | As cbXRP in a contract on Base |
| [Ledn](https://www.ledn.io/bitcoin-backed-loans) | Does not take XRP | |

**On other chains**, with wrapped XRP and no firm to ask, read from the contracts on 2026-12-25: Morpho on Base takes cbXRP (sold at 62.5% in the largest market, with 38.7 million USDC lent); Morpho on Ethereum and Flare takes FXRP (77%); Kinetic on Flare takes FXRP (up to 70%). A contract sells at once, with no warning. What the wrapped coin itself is worth trusting: [tokens.md](tokens.md).

## What goes wrong

1. **The price falls and the coins are sold**, at a bad moment, and in Japan that sale is taxed. Borrowing less than the limit leaves more room.
2. **The lender fails.** Where the terms make the coins the firm's, the customer stands in line with the other creditors: the US bankruptcy court ruled so for Celsius's Earn accounts on [2023-01-04](https://www.nysb.uscourts.gov/sites/default/files/opinions/312902_1822_opinion.pdf). Read who owns the collateral and whether it may be lent on. More: [custody.md](custody.md).
3. **The debt is in dollars** abroad: a weaker yen makes it larger.
4. **"XRPL lending"**: the ledger's own loans are switched off, and even when they come they [hold no collateral](upcoming.md).
