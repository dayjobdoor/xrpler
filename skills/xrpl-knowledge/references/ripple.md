# Ripple, the company

Checked 2026-12-24. "Company" means Ripple's own words; status words are exact.

## Things users mix up

- **Ripple's shares** are private equity in Ripple Labs Inc. The $40 billion valuation (2025-11-05) is that of an equity round of $500 million, all of it sold ([release](https://ripple.com/ripple-press/ripple-announces-500-million-strategic-investment-led-by-fortress-citadel-securities-valuing-the-company-at-40-billion-following-record-growth), [Form D](https://www.sec.gov/Archives/edgar/data/1685012/000168501225000002/xslFormDX01/primary_doc.xml)). About $50 billion in 2026 is press only. No S-1 existed; look for one in [EDGAR's list](https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001685012).
- **Revenue**: Ripple said on 2026-10-28 that it would end 2026 at $900 million in *annualized product revenue* ([release](https://ripple.com/ripple-press/ripple-reports-banner-year-approaching-900m-product-revenue-run-rate-signs-multi-solution-partnerships/)). That is a rate at the end of the year, not a year's sales, and includes the firms it bought. No audited accounts are public.
- **XRP** gives no share of Ripple, no dividend and no claim on it.
- **An XRP fund or Evernorth (XRPN)** is neither. Ripple owns 7.1% of Evernorth's Class A shares ([13G, 2026-10-09](https://www.sec.gov/Archives/edgar/data/1685012/000095010326015652/xslSCHEDULE_13G_X02/primary_doc.xml)).

ripple.com/xrp says a court "ruled XRP is not a security". That shortens the 2023 ruling: see the SEC row in [SKILL.md](../SKILL.md).

## Acquisitions

| Company | Announced | Price it stated | Now |
|---|---|---|---|
| Metaco | 2023-05-17 | $250M | Ripple Custody (vault) |
| Standard Custody & Trust | 2024-02-13 | not stated | Issues RLUSD |
| Hidden Road | 2025-04-08 | $1.25B | Ripple Prime; completed by 2025-11-05 |
| Rail | 2025-08-07 | $200M | In Ripple Payments; closing date is press only |
| GTreasury | 2025-10-16 | $1B | Ripple Treasury |
| Palisade | 2025-11-03 | not stated | Ripple Custody (wallets) |
| Solvexia | 2026-01-06 | not stated | In Ripple Treasury |
| BC Payments Australia | 2026-03-11 | not stated | Renamed Ripple Payments Australia; AFS licence 493372 |

Sources: each deal's release on ripple.com (its [November 2025 release](https://ripple.com/ripple-press/ripple-announces-500-million-strategic-investment-led-by-fortress-citadel-securities-valuing-the-company-at-40-billion-following-record-growth) counts six completed), [Ripple Treasury](https://treasury.ripple.com/news/gtreasury-acquires-solvexia-reconciliation-and-regulatory-reporting), the Australian registers.

## Do its products use XRP?

By its product pages, XRP is an option in each and required in none. A new Ripple customer is therefore not by itself demand for XRP.

- [Payments](https://ripple.com/products/cross-border-payments/): settles "in RLUSD and other stablecoins, or fiat"; a digital asset "such as XRP" can be the bridge.
- [Prime](https://ripple.com/products/prime-brokerage/): takes RLUSD, XRP, tokenized assets or traditional collateral.
- [Custody](https://ripple.com/products/custody/): holds stablecoins, tokenized assets and cryptocurrencies. [Treasury](https://ripple.com/ripple-press/ripple-treasury-launches-the-first-treasury-management-system-tms-with-native-digital-asset-capabilities): shows XRP and RLUSD beside cash.

## Licences and the Federal Reserve

- **No Federal Reserve master account.** Standard Custody's request of 2025-03-18 is "Pending", Tier 3 (data as of 2026-11-30). Check [requests](https://www.federalreserve.gov/paymentsystems/account-and-access-disclosure/requestor-data.csv) and [holders](https://www.federalreserve.gov/paymentsystems/account-and-access-disclosure/holder-data.csv). "Ripple Credit Union" on the list of holders is an unrelated Wisconsin credit union.
- **US**: Ripple National Trust Bank is chartered (OCC charter 25364, effective 2026-10-26); New York virtual currency licence and trust charter ([NYDFS](https://www.dfs.ny.gov/virtual_currency_businesses)); a FINRA broker-dealer in Ripple Prime ([CRD 331954](https://api.brokercheck.finra.org/search/firm/331954)).
- **Elsewhere**: Dubai [DFSA F008529](https://www.dfsa.ae/public-register/firms/ripple-middle-east-limited), Singapore [Major Payment Institution](https://eservices.mas.gov.sg/fid/institution/detail/415143-RIPPLE-MARKETS-APAC-PTE-LTD), UK e-money institution FRN 1028021, Luxembourg e-money and MiCA licences, the last for exchange and transfer and not custody ([compliance page](https://ripple.com/legal/compliance)). Ripple Prime works under MiCA from the Netherlands by a notification (article 60, for firms already licensed for finance), not by a licence of its own (Hidden Road Partners CIV NL, [ESMA register](https://www.esma.europa.eu/sites/default/files/2024-12/CASPS.csv)).
- **Japan**: no Ripple entity is in the FSA's registers of crypto exchanges, money transfer or electronic payment businesses.
- A licence of Ripple's is not an approval of XRP or RLUSD.

## Validators and the Foundation

- Ripple runs 1 of the 35 validators on the default UNL. Two publishers sign that list, Ripple and the XRP Ledger Foundation, and both listed the same 35. Three of the 35 name no domain. `xrpl_validators` shows them now.
- The [XRP Ledger Foundation](https://xrpl.org/blog/2024/a-new-era-for-the-xrp-ledger) is a French non-profit association filed on 2024-11-26. It took over from the XRPL Foundation of 2020, an Estonian body. Ripple is one of four founding members with XRPL Commons, XRPL Labs and XAO DAO. Say "separate from Ripple, which sits on its board", not "independent of Ripple".
- [Leadership](https://ripple.com/company/leadership/): Brad Garlinghouse CEO, Monica Long President, Chris Larsen Executive Chairman. David Schwartz is a board member; the page names no CTO.
