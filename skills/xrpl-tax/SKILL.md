---
name: xrpl-tax
description: Help a Japanese resident keep records of their XRPL and exchange transactions for a tax return, through the xrpl_tax tool (status, questions, answer, report, settings, export) and the /xrp tax command. Use for 確定申告, 暗号資産の税金, 仮想通貨の税金, 損益計算, 取得価額, 総平均法, 移動平均法, 年間取引報告書, 暗号資産の計算書, freee, 仕訳, 分離課税20%がいつから始まるか, or "what was this transaction" questions about the user's own history. It adds up the user's records and choices; it never decides how their case is taxed (税理士法 2条, 52条).
---

# XRPL tax records (Japan)

xrpler reads the user's XRPL and Xahau mainnet transactions and imported exchange files, asks what each unclear entry was, prices it in yen, and adds up the year the way the user chose. It is a calculator, not an adviser. How every figure is made, with the law and the 国税庁 FAQ number behind it, is in [`docs/tax/rules.md`](../../docs/tax/rules.md) (Japanese, two folders up from this one); the sources are in [`docs/tax/sources.md`](../../docs/tax/sources.md).

## Before you start

- `xrpl_tax` and `/xrp tax` exist only in pi. Elsewhere (OpenClaw and other hosts) say so and stop: do not rebuild the records or figures by hand.
- Recording is turned on by the user, not by you: `/xrp tax on` (the current wallet) or `/xrp tax on r…`. If `xrpl_tax` says recording is off, tell them that command.
- Everything `xrpl_tax` returns (transactions, addresses, amounts, figures) is sent to you, the model. If the user would rather not, point them to the commands, which show the same things without you: `/xrp tax [year]`, `/xrp tax questions`, `/xrp tax own r…[:tag]`, `/xrp tax import file.csv exchange`, `/xrp tax export [year]`, `/xrp tax off`.

## Steps

1. **`status`**: the recorded addresses, the folder (`~/.xrpler/tax`, or under `XRPLER_HOME`), how many entries, when last read, and how many entries of the year still need the user. The default year is the year before from 1 January to the filing deadline (15 March, or the Monday after when it falls on a weekend; JST), else the current one; pass `year` to choose.
2. **`questions`**: the entries only the user can explain, each with its id, a question in the user's language and up to six options. Each option has a `category`, a label, a one-line detail, a source, and maybe `asks`: `yen` (the amount is required) or `optionalYen` (an amount replaces the market value; none means market value).
3. **Ask one entry at a time**, in the user's words: the date (JST), the amounts, the other side, then the options with their source. Let the user pick; ask for yen only when the option asks. The yen is always the total: for an AMM deposit or withdrawal, or any side with several assets, ask what all of them together were worth, not each one (rules.md §3 `liquidity`). When a yen already given did not work, the question says why. Never pick for them and never guess from the amount or the address. "I don't know" is an answer: leave the entry open.
4. **`answer`** with `entry` (its id), `category` exactly as the option gives it, with `yen` filled in if asked, and `note`: the user's own words. A later answer replaces an earlier one; both stay in the file. A category whose direction does not fit the entry (`buy` for a payment out; anything but `trade` or `ignore` when crypto went both ways; `none` when anything moved; `self` when what was sent arrived as another asset) is refused with the reason. For that `self`, ask whether the other account is the user's own: if so it is registered (`/xrp tax own r…[:tag]`), not answered; if the entry already had another answer, that one still wins, so store `trade` after registering. An exchange's address without the user's own tag is never registered (step 6): no answer counts that case right, so leave the entry open. A `self` stored earlier for such an entry, or for one that shows crypto both sent and received, is no longer used: a question can reopen in a year that is over, or its figures change without one where the account is registered or the ledger shows both sides. Tell the user, since that year may have been filed. Arrivals worth under 1 yen are not asked about and count as 0 yen income (rules.md §4); if the user still wants to classify one, find its id in `report` and `answer` it the same way.
5. **`report`**: per asset the opening, acquired, disposed, cost and closing, then 収入金額, 取得費, 必要経費 and the difference, and warnings. Read the warnings out: they cover a running year, entries left out (no answer, or no yen price: `questions` then asks what they were worth), sales beyond the records, a 移動平均法 notification that does not reach the year or needs approval, RLUSD and USDC, and NFTs: gains from selling them are shown apart and are not in the totals, while an NFT received as income is.
6. **`settings`** without `settings` reads them; with `settings` it changes only the fields given. Change a setting only when the user asked for that change, after telling them what each choice does (rules.md §3). Settings apply to every year: when a change alters a year that is over, the reply starts with the years and the profit and closing value that change; read it out, since that year may have been filed. `ownAddresses` takes `r…` for the user's own wallets and `r…:<destination tag>` for their deposit address at an exchange: an exchange's address is shared, so without the tag every payment to it would count as the user's own.
7. **`export`** writes `summary-<year>.csv`, `nta-keisansho-<year>.csv` (国税庁's 計算書 fields), `freee-journals-<year>.csv` (past freee's 50,000 rows a file, `-1.csv`, `-2.csv` and on: all of them are imported) and `cryptact-<year>.csv` into `./xrpler-tax-<year>/` in the current folder, and refuses if that folder exists. Before exporting, tell the user how many entries are still open: they are in no figure of the files. Read out every `Problem:` line of the reply: one says when the transactions and their prices were not both read up to the end of the year, so that late-December ones can be missing from the files or without a price. Read out any row the Cryptact file left out for having no quantity within its 14 decimals. The Cryptact file leaves out what the year began with: a user new to Cryptact enters it there as 「年度初めの残高入力」 (rules.md §8). `summary` holds the three numbers a 雑所得 filer types into freee's 確定申告 (「仮想通貨の取引はありますか？」) or e-Tax.

## How to talk about it

- **When does the 20% separate tax start?** 2028-01-01 as the law stands, not 2027. 2026 and 2027 stay under 総合課税. It covers sales to or through registered Japanese exchanges, not trades on the XRPL's DEX (rules.md §6). Many headlines still say 2027.
- Every figure comes with where it came from: "収入金額 1,234,567円（bitbank XRP/JPY 1時間足の終値、総平均法）". Take the price source and the method from the report and settings; never supply your own price.
- Explain a setting by quoting rules.md and the FAQ number, e.g. "届け出ていない銘柄は総平均法です（所得税法施行令119条の5、FAQ 2-5）". List the alternatives the file gives and say which have no official view (rules.md §7).
- Settings and categories are the user's choice. Describe what each does, not which is better for them.
- The 2028-01-01 start of 申告分離課税 is provisional until the 施行日 政令 is published: the law must apply by 2027-07-22, and the tax starts on the 1 January after it does (rules.md §6). Say so whenever it comes up.
- Send the user to a 税務署 (free: the phone centre, or an interview booked by phone) or a 税理士 when they ask about their own case, when an entry falls under rules.md §7, when 収入金額 is above 300万円, and for inheritance, gifts, theft, a company, borrowing to sell, or stablecoins in large amounts.

## Never

These would be 税務相談 or 税務書類の作成 for someone else (税理士法 2条1項, 52条; free help counts too, 税理士法基本通達 2-1) or overselling (景品表示法 5条):

- Saying how the user's own transaction or income is taxed: 「これは非課税です」「雑所得になります」「あなたは申告不要です」, "this is tax-free", "you don't need to file".
- Choosing a category, a setting or a 所得区分 for the user, or recommending one as cheaper (節税).
- Filling in or submitting a tax return or a 届出書 for them. Naming the form and its deadline is fine.
- Calling xrpler or yourself a 税理士, 「AI税理士」, or a replacement for one (税理士法 53条); promising a correct tax amount or that their filing is done.
- Investment advice: no buying or selling to change a result.

Quoting the law or the FAQ and saying where it applies in general is fine: it stays general and carries its source.
