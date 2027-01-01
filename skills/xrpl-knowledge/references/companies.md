# Companies holding XRP: accounts and corporate tax; sanctions; suits by buyers

Checked 2026-12-24. The rules in general, not how one company's case is decided: that is for its auditor or tax adviser.

## In a company's accounts

| | Rule | XRP |
|---|---|---|
| **Japan** | [ASBJ 実務対応報告第38号](https://www.asb-j.jp/jp/accounting_standards_system/details.html?topics_id=65) | **市場価格 at year end, the change in profit or loss**, when it has an active market (第5項). At cost, written down, only without one. Crypto the company issued itself is outside |
| **US** | [ASU 2023-08](https://storage.fasb.org/ASU%202023-08.pdf), ASC 350-60 | **Fair value, the change in net income**, for financial years beginning after 2024-12-15. XRP meets its six tests |
| **IFRS** | [IFRIC decision, June 2019](https://www.ifrs.org/content/dam/ifrs/supporting-implementation/agenda-decisions/2019/holdings-of-cryptocurrencies-june-2019.pdf) | An intangible asset (IAS 38), or stock (IAS 2) for one who sells it in the ordinary course of business; a broker-trader measures that at fair value less costs to sell. Neither cash nor a financial asset |

- **Japan does have a standard, and it is not cost.** Models often say otherwise from memory.
- Still to come: the IASB [took up](https://www.ifrs.org/projects/work-plan/cryptoassets-cryptocurrencies-stablecoins/) crypto and stablecoins on 2026-11-19, with no proposal yet. The FASB proposed on 2026-12-07 to bring in wrapped tokens and rules on lending; comments until 2027-02-05.
- **RLUSD** gives a claim to dollars, so ASC 350-60 does not fit it (our reading of the second test). In Japan, stablecoins that are 電子決済手段 follow [実務対応報告第45号](https://www.asb-j.jp/jp/practical_solution/y2026/2026-1217.html), revised on 2026-12-17.
- A company whose XRP is Ripple's own business: see [ripple.md](ripple.md).

## Corporate tax in Japan

**Unrealized gains are taxed.** A company values crypto with an active market at 期末時価 and counts the difference as income or loss, reversing it in the next year (法人税法 第61条; [国税庁 FAQ](https://www.nta.go.jp/publication/pamph/pdf/virtual_currency_faq_03.pdf) 3-1-3). Exceptions:

- crypto it issued itself and has kept under a transfer restriction since (特定自己発行暗号資産);
- crypto of others under a transfer restriction, published through the industry body's procedure (特定譲渡制限付暗号資産, 3-1-11): cost, unless the company chose market value beforehand.

Lending it or locking it does not take it out of the rule (3-1-6, 3-1-7). Individuals are different: they are taxed when they sell or use it (skill `xrpl-tax`, `/xrp tax`).

## Sanctions

- **One XRP Ledger address is on the US list**: `rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66`, of Chatex, [named on 2021-11-08](https://home.treasury.gov/news/press-releases/jy0471). List of 2026-12-18, searched whole. The UK, EU and Japanese (財務省) lists had none that December.
- **To check an address**, search OFAC's full file, [`SDN_ADVANCED.XML`](https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_ADVANCED.XML) (130 MB), for it. The CSV is cut short and misses this very entry. A clean result means only "not named": stolen or laundered money is rarely listed by address, and lists change.
- **It still holds about 46,490 XRP, because nobody can freeze XRP**: not Ripple, not a validator. Its RLUSD, USDC and EURCV lines are frozen by their issuers, each empty. A listed address's XRP may not be dealt with *by law* (for US persons and others bound by it); the ledger does not enforce that.
- Japan's 外為法 covers crypto transfers, and exchanges must check for listed people before they send ([財務省](https://www.mof.go.jp/policy/international_policy/gaitame_kawase/gaitame/recent_revised/index.html)).
- Strangers can send small sums from a bad address to anyone. Receiving one is not dealing with them ([accepting.md](accepting.md)).

## Suits by buyers of XRP against Ripple

**Over, and no buyer is paid.** There is no settlement fund and no claim form: whoever offers one is a thief.

- *In re Ripple Labs Inc. Litigation* (N.D. Cal., 4:18-cv-06753). In June 2024 the judge decided every claim of the class for Ripple: the federal ones came too late, more than three years after XRP was first offered in 2013. The Ninth Circuit [agreed on 2026-01-27](https://cdn.ca9.uscourts.gov/datastore/memoranda/2026/01/27/25-483.pdf), in a ruling that sets no precedent.
- The lead plaintiff's own last claim was [dropped in April 2026](https://storage.courtlistener.com/recap/gov.uscourts.cand.334410/gov.uscourts.cand.334410.471.0.pdf). Ripple gave up $210,591.52 in costs; the rest of that agreement is not public. A second pair of buyers dropped their case against Ripple in September ([docket](https://www.courtlistener.com/docket/8150354/in-re-ripple-labs-inc-litigation/)).
- **None of this decided whether XRP is a security.** The SEC's case, another one, is in [SKILL.md](../SKILL.md); its penalty went to the US, not to holders.
- R3 and Ripple [settled in 2018](https://ripple.com/ripple-press/ripple-and-r3-reach-settlement/), terms secret. Ripple [dropped its suit](https://www.courtlistener.com/docket/17085941/ripple-labs-inc-v-youtube-llc/) against YouTube over giveaway scams in 2021.
