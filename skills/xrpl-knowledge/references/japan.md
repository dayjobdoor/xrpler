# Japan: XRP, RLUSD and XAH for people who live there

Checked 2026-12-25. Answer in the user's language and quote the Japanese terms. For calculating tax use skill `xrpl-tax`; never say how the user's own case is taxed.

## Dates that matter now

| 日付 | こと | 出典 |
|---|---|---|
| 毎年 4月30日（2027年から） | CARF: 業者が顧客の暗号資産取引を税務署に報告する期限。2025-12-31 に国内業者と取引のあった人が、居住地国などの届出書を業者に出す期限は 2026-12-31 に過ぎた | [国税庁](https://www.nta.go.jp/taxes/shiraberu/kokusai/carf/pdf/seidogaiyo_05.pdf) |
| 2026-08-12 | 無登録の**金融商品取引業**の罰則が10年以下の拘禁刑または1,000万円以下の罰金に（施行済み）。無登録の**暗号資産交換業**は今も3年以下または300万円以下（[資金決済法](https://laws.e-gov.go.jp/law/421AC0000000059) 第107条）。金商法に移ると10年以下になる | [金融庁](https://www.fsa.go.jp/news/r8/shouken/20260729/20260729.html) |
| 遅くとも 2027-07-22 | 暗号資産を金融商品取引法に移す改正の本体が施行（令和8年法律第64号、2026-07-15 成立、07-23 公布）。施行日を決める政令はまだない | [法律案と資料](https://www.fsa.go.jp/common/diet/index.html) |
| 2028-01-01（見込み） | 申告分離課税20%（所得税15%、住民税5%）と3年の繰越控除が始まる。成立済みの法律で決まっていて、金商法改正の施行日の属する年の翌年1月1日から | [令和8年法律第12号](https://www.shugiin.go.jp/internet/itdb_housei.nsf/html/housei/22120260331012.htm)（2026-03-31、租税特別措置法 第38条の2） |

- "20% tax from 2027" is out of date: it needed the law in force in 2026. Until it starts, gains stay under 総合課税.
- The 20% covers 特定暗号資産 sold to or through a registered Japanese exchange. By the wording of the law, trades on the XRPL's DEX, at foreign exchanges and between people are not covered.
- The government's outline for 令和9年度, decided by the cabinet on [2026-12-25](https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2027/20261225taikou.pdf), assumes that the 投信法 cabinet order will be changed, and then keeps listed funds that invest in crypto out of NISA's growth quota. It is a plan for a bill, not law.

## What the 金商法 reform changes

From when the main part applies ([説明資料](https://www.fsa.go.jp/common/diet/221/02/03.pdf)):

- Crypto-assets become a financial product that is not a security. 暗号資産交換業者 become 暗号資産取引業者.
- Exchanges, and issuers who sell, must publish information on the asset. Borrowing crypto from users becomes a regulated business.
- Insider trading is banned for assets that Japanese exchanges handle. An exchange's decision to list or delist one is a material fact.
- Whether Ripple has duties as an "issuer" of XRP is not decided: the ordinance is not out.

## What can be bought where

- **XRP**: 16 of the 27 registered exchanges handled it on 2026-10-31. **XAH**: none. Look it up in the [金融庁の登録一覧](https://www.fsa.go.jp/menkyo/menkyoj/kasoutuka.pdf), never in an advertisement.
- **RLUSD**: SBI VC トレード since 2026-06-24, as an 電子決済手段. **Ethereum only**: XRP Ledger is 「今後対応予定」 with no date, so RLUSD sent there over the XRPL would not arrive. One order and one withdrawal are capped at about 100万円, and so is the balance kept there: if it is above that at six month-ends in a row, SBI VC ends the deposit, for example by buying the coins ([SBI VC](https://www.sbivc.co.jp/rlusd)).
- **JPYSC** (SBI新生信託銀行, 2026-06-24) exists only inside SBI VC トレード accounts and cannot be withdrawn ([SBI VC](https://www.sbivc.co.jp/newsview/fx4zmjwbl)). Anything called JPYSC on the XRPL is a fake.
- **レバレッジ取引**: individuals must deposit at least 50% of a position, so 2x is the most ([金融商品取引業等に関する内閣府令](https://laws.e-gov.go.jp/law/419M60000002052) 第117条第1項第47号・第48号、第41項・第42項). A higher figure offered to an individual in Japan comes from an unregistered firm.
- **Crypto ETFs**: none, **and the US XRP funds cannot be bought through a Japanese broker either**. The FSA: 「現状、日本国内において、暗号資産 ETF の組成や販売は認められておりません」, and it finds derivatives on foreign ones (CFDs) 「望ましくない」 ([Q&A 問6, 2025-10-31](https://www.fsa.go.jp/news/r7/shouken/20251031/20251031_q6.pdf)). SBI証券 [refuses them](https://site2.sbisec.co.jp/ETGate/WPLETmgR001Control?OutSide=on&burl=search_foreign&cat1=foreign&cat2=none&dir=info&file=foreign_info_190626_01.html&getFlg=on) for that reason. A Japanese one needs a change to the 投信法 cabinet order; SBI's deck of 2026-05 says it is considering them (「検討」).
- **A US fund through a broker abroad**: do not suggest it as the way around, and do not say how it is taxed. Setting losses off against other shares and carrying them over is only for sales [through a 金融商品取引業者等](https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1474.htm), and I found no Japanese source on how a trust that holds XRP is classed. That is a question for a 税理士.
- **Not registered**: the FSA has warned Bybit, MEXC, Bitget and KuCoin among others ([list](https://www.fsa.go.jp/ordinary/chuui/angoushisan_mutouroku.html)). A name missing from the list is not a registration.

## Wrong or missing 宛先タグ: what each exchange says

If the exchange requires a tag, a payment without one fails (`tecDST_TAG_NEEDED`) and only the fee has left the account: `xrpl_tx` shows it. A wrong number always arrives. Then only the receiving exchange can help, and they differ:

| 入金先 | 対応 |
|---|---|
| [bitbank](https://support.bitbank.cc/hc/ja/articles/16305161183641) | 無償で回復処置（問い合わせが必要、確約はない） |
| [GMOコイン](https://coin.z.com/jp/corp/guide/fees/) | 口座に反映できれば数量の10%（上限3万円相当）。預入が取消になり反映できなければ3万円 |
| [Coincheck](https://faq.coincheck.com/answer/685bcc1ed6e3ed45acbe6324) | 「残高への反映や暗号資産の返還は仕組み上できません」 |
| [SBI VCトレード](https://www.sbivc.co.jp/faqs/content/k90-e805d7c6) | 「当社では対応することができません」 |
| [Kraken](https://support.kraken.com/articles/crypto-assets-deposit-recovery) | 回復を試みる。手数料は事前に提示、保証なし |

Tell the user to ask anyway, with the hash and the time, and not to send again.

**XAH sent to an exchange's XRP address arrives there and is stuck**: the address exists on Xahau too, but without the tag requirement, and no exchange named here lists XAH. Two addresses that explorers label as Kraken's and Coinbase's hold some 5,000 and 4,500 XAH. GMOコイン names a price for returning coins it does not list (20%, at least 5万円); bitbank rules it out.

## When the holder has died

**An exchange account**: tell the exchange; it stops the account and lists the papers. [bitFlyer](https://bitflyer.com/ja-jp/faq/inheritance) and [Coincheck](https://faq.coincheck.com/answer/6886c960bec9f693b0dbb1c5) move the coins to the heir's own account there, without turning them into yen. [bitbank](https://support.bitbank.cc/hc/ja/articles/20158454019993) and [GMOコイン](https://support.coin.z.com/hc/ja/articles/360041603774) have their own steps. **A wallet of one's own**: without the key nobody can move it ([wallets.md](wallets.md)). Do not wipe the phone.

What the [国税庁 FAQ](https://www.nta.go.jp/publication/pamph/pdf/virtual_currency_faq_03.pdf) (令和8年12月最終改訂) says. General rules: the user's own case is for a 税理士.

- Crypto from an estate or a gift falls under 相続税 or 贈与税 (4-1).
- It is valued at the price, at the time of death or gift, published by an exchange the heir uses. The price at which that exchange buys is accepted, and so is its 残高証明書 (4-2).
- **What the heir later deducts as cost is not the price at death.** It is the value by the method the deceased had chosen, so the old, often low, cost carries over (1-5 ④), as it does for inherited [land](https://www.nta.go.jp/taxes/shiraberu/taxanswer/joto/3270.htm) and [shares](https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1464.htm). A gift between the living is different: the receiver's cost is the market value then (1-5 ③).
- **Whoever gives crypto away** counts its market value as their own income (2-10). Paying with it, giving to an NPO: [spending.md](spending.md).

## Lending (貸暗号資産)

Lent coins become the exchange's: GMOコイン says they are [not in 分別管理](https://support.coin.z.com/hc/ja/articles/360009949413). If it fails, the lender is a creditor. bitFlyer's fixed term [cannot be ended early](https://bitflyer.com/ja-jp/faq/lending). What it pays is income at the value when received (FAQ 1-7). The other way round, borrowing yen against XRP: [borrowing.md](borrowing.md).

## Withdrawals

- **Not every Japanese exchange can send to every other**, because they use different travel-rule systems. [GMOコイン](https://support.coin.z.com/hc/ja/articles/18617534062617) cannot send to bitFlyer, Coincheck, CryptoGarage or Binance Japan; [bitbank](https://support.bitbank.cc/hc/ja/articles/49280080079001) only to those on its list. Going through one's own wallet works.
- Fee for sending XRP out: [bitbank](https://bitbank.cc/guide/fee) takes 0.1 XRP; GMOコイン [pays it itself](https://coin.z.com/jp/corp/guide/fees/) from its site and app, not from its API. Most exchanges have a minimum amount: look at the exchange's page.

- The travel rule applies to transfers of any size between Japanese exchanges and to foreign ones in 63 designated places ([custody.md](custody.md), with what to do when a deposit is held and what happens if an exchange fails). A transfer to one's own wallet is outside the notification duty, though the exchange still asks whose it is.
- Since 2026-08-06 the FSA and the police ask exchanges to hold withdrawals for a time after a deposit, a purchase or a newly registered address ([金融庁](https://www.fsa.go.jp/news/r8/sonota/20260806/20260806.html)). A delay is not by itself a sign of trouble; a demand to pay in order to withdraw is a scam.

## SBI and Ripple, in their own words

- SBI says it owns about 9% of Ripple's shares ([deck, 2026-05-01](https://www.sbigroup.co.jp/investors/library/presentation/pdf/presen260501.pdf)).
- SBI Ripple Asia: 「暗号資産(XRP)の取扱いは一切行っておりません」 ([page](https://ripple.com/company/sbi-ripple-asia/)). Whoever sells XRP in its name is a fraud.
- SBI Remit began sending through XRP to the Philippines on [2021-07-28](https://www.sbivc.co.jp/newsview/6u_22o74ww). In [2023](https://www.remit.co.jp/kaigaisoukin/information/release20230906) it added bank accounts there and in Vietnam and Indonesia. How much goes that way now, its 2026 releases do not say.
- **Shareholder XRP**: SBI Holdings let shareholders of 2026-03-31 choose XRP. They chose by 07-31 and claimed at SBI VC トレード by [2026-10-30](https://www.sbivc.co.jp/faqs/content/1dd6mr5zm869), so that year is closed. No terms for 2027-03-31 were on [its page](https://www.sbigroup.co.jp/investors/share/compliments.html). Several other companies, among them SBI新生銀行, gumi and Lib Work, paid such benefits through SBI VC トレード. A message offering one now is a scam or stale; none ever asks for a secret.
