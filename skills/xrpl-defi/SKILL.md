---
name: xrpl-defi
description: Build and check XRPL DEX, AMM, vault (XLS-65) and lending (XLS-66) transactions. Use for order books, offers, swaps, price impact, AMMCreate/AMMDeposit/AMMWithdraw/AMMVote/AMMBid, liquidity positions, single asset vaults, loan brokers, first-loss cover, LoanSet with two signatures, loan payments, impairment and default.
---

# XRPL DEX, AMM and lending

Read, build, dry-run, sign, in that order:

1. **Read** the market or object: `xrpl_orderbook`, `xrpl_amm`, `xrpl_lending` (a vault, broker or loan by id), `xrpl_positions` (everything one account has open).
2. **Build** the unsigned `tx_json` from the shapes below. Leave out `Fee`, `Sequence` and `LastLedgerSequence`.
3. **Dry-run** it with `xrpl_simulate`: result code, fee, balance changes. Fix anything that is not `tesSUCCESS` before offering it.
4. **Sign** with `xrpl_sign_and_submit` (pi only; the user approves a preview with the dry run in it). Elsewhere, hand the user the `tx_json`.

Over MCP the same read tools have the same names; there is no signing there.

## Where it works (2026-12-22; ask `xrpl_lending` without an id for now)

| | XRPL mainnet, testnet | XRPL devnet | Xahau |
|---|---|---|---|
| Offers, order books | yes | yes | yes |
| AMM | yes | yes | no |
| Vaults, lending | **no**: the start was called off on 2026-12-01, no new date (skill `xrpl-knowledge`) | yes | no |

Vault and lending transactions fail with `temDISABLED` outside devnet. Say so instead of promising them on mainnet; in pi, `xrpl_amendments` has the votes. Devnet is reset now and then: ids do not last.

## Units

- XRP amounts are drops, as strings. Tokens are `{ "currency", "issuer", "value" }`, MPTs `{ "mpt_issuance_id", "value" }`, with `value` an integer in the MPT's smallest unit (1 whole unit is 10^`AssetScale`).
- The read tools show whole units: XRP, not drops, and an MPT with its `AssetScale` applied. Convert before putting such a number in `tx_json`; only `loanPayAmount` is ready for it.
- `Asset` and `Asset2` name an asset without a value: `{ "currency": "XRP" }`.
- `TradingFee` is in 1/100000: 500 is 0.5%, the maximum is 1000 (1%).
- Lending rates are in 1/10 basis point: `10000` is 10%, `100000` is 100%.
- Amounts in vault and loan objects and in `PrincipalRequested`, `DebtMaximum`, `AssetsMaximum` and the loan fees are plain numbers: drops for an XRP vault, units of 10^-`AssetScale` for an MPT vault, and whole units with decimals (`"12.5"`) for a token (`currency` and `issuer`) vault.
- Dates are seconds since 2000-01-01T00:00:00Z (Unix time minus 946684800).

## DEX

The payment engine fills from offers and the AMM together, whichever is cheaper at each step, so a quote from one of them alone is a worst case. `xrpl_orderbook` with `side` and `amount` gives both and the blend. It leaves out a pool with a frozen asset, and between two tokens the path through XRP, so the real fill can be better.

Spend exactly 10 XRP for at least 7.4 RLUSD now, or nothing:

```json
{ "TransactionType": "OfferCreate", "Account": "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", "TakerGets": "10000000", "TakerPays": { "currency": "524C555344000000000000000000000000000000", "issuer": "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", "value": "7.4" }, "Flags": 786432 }
```

`TakerGets` is what the account gives, `TakerPays` what it gets. Flags: `tfPassive` 65536, `tfImmediateOrCancel` 131072, `tfFillOrKill` 262144, `tfSell` 524288 (spend all of `TakerGets`, even if that buys more), `tfHybrid` 1048576 (needs `DomainID`). Without one the rest of the order stays in the book and locks an owner reserve. A limit price belongs in every order: it is the slippage protection.

## AMM

One pool per pair. `Asset`/`Asset2` name the pool in every transaction but `AMMCreate`; exactly one mode flag goes with a deposit or withdrawal.

| Want | Transaction and flag |
|---|---|
| Create a pool | `AMMCreate` with `Amount`, `Amount2`, `TradingFee`. Costs one owner reserve as its fee; fails with `tecDUPLICATE` when the pool exists. The issuer needs `asfDefaultRipple` |
| Deposit both assets | `AMMDeposit`, `Amount` + `Amount2` as maximums, `tfTwoAsset` 1048576 |
| Deposit one asset (pays the trading fee on half of it) | `AMMDeposit`, `Amount`, `tfSingleAsset` 524288 |
| Withdraw a share | `AMMWithdraw`, `LPTokenIn`, `tfLPToken` 65536 |
| Withdraw everything, both assets | `AMMWithdraw`, `tfWithdrawAll` 131072 |
| Withdraw everything as one asset | `AMMWithdraw`, `Amount` (that asset), `tfOneAssetWithdrawAll` 262144 |
| Vote on the fee | `AMMVote`, `TradingFee` |
| Buy the discounted-fee slot for 24 hours | `AMMBid`, `BidMin` / `BidMax` in LP tokens |

```json
{ "TransactionType": "AMMDeposit", "Account": "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", "Asset": { "currency": "XRP" }, "Asset2": { "currency": "524C555344000000000000000000000000000000", "issuer": "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De" }, "Amount": "1000000", "Flags": 524288 }
```

Holding LP tokens risks impermanent loss; say it when suggesting a deposit.

## Vaults and lending

A **vault** pools one asset and issues shares (an MPT). A **loan broker** lends from its own vault and holds **first-loss cover** that absorbs defaults before depositors do. A **loan** is fixed-term, amortised and **uncollateralised**: nothing on ledger forces a borrower to pay.

New brokers need a **closed-ended** vault (`VaultKind` 1), which moves through three phases by ledger time:

| Phase | When | Deposit | Withdraw | New loans |
|---|---|---|---|---|
| Subscription | until `SubscriptionDate` | yes | yes | no, `tecTOO_SOON` |
| Investment | until `RedemptionDate` | no | **no** | yes |
| Redemption | after | no | yes | no |

Redemption must be at least 180 s after subscription, and a loan's last payment at least 60 s before redemption. Tell depositors that their funds are locked during investment.

The steps, each needing the id the one before created (`xrpl_simulate` and the transaction's metadata show it):

```json
{ "TransactionType": "VaultCreate", "Account": "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG", "Asset": { "currency": "XRP" }, "VaultKind": 1, "SubscriptionDate": 883612800, "RedemptionDate": 915148800 }
```

```json
{ "TransactionType": "VaultDeposit", "Account": "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG", "VaultID": "CB0565F9012DB6E0D82CA76250091F0B03761C7F92B9369C9B66CDC73962A842", "Amount": "20000000" }
```

```json
{ "TransactionType": "LoanBrokerSet", "Account": "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG", "VaultID": "CB0565F9012DB6E0D82CA76250091F0B03761C7F92B9369C9B66CDC73962A842", "ManagementFeeRate": 1000, "CoverRateMinimum": 10000, "CoverRateLiquidation": 50000 }
```

```json
{ "TransactionType": "LoanBrokerCoverDeposit", "Account": "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG", "LoanBrokerID": "D3B7DE824A8BAC0763CF8CA4B62B15DC3FE04E458899C2F3B61EEB46697595DD", "Amount": "2000000" }
```

```json
{ "TransactionType": "LoanSet", "Account": "rUL25uwRZNQUi7qsDdZmcUp1fE1BXGTRn6", "LoanBrokerID": "D3B7DE824A8BAC0763CF8CA4B62B15DC3FE04E458899C2F3B61EEB46697595DD", "PrincipalRequested": "5000000", "InterestRate": 10000, "PaymentTotal": 3, "PaymentInterval": 86400, "GracePeriod": 3600 }
```

```json
{ "TransactionType": "LoanPay", "Account": "rUL25uwRZNQUi7qsDdZmcUp1fE1BXGTRn6", "LoanID": "D7A531B8569B9B3874370BE6CA8E061DED716060B3C28151294F189E72F7E476", "Amount": "1700000" }
```

### A loan takes two signatures

`LoanSet` is signed by its `Account` and by the counterparty: the broker's owner, or the borrower named in `Counterparty` when the owner sends it.

1. One party runs `xrpl_sign_and_submit` with the unsigned `LoanSet`. It is signed, **not submitted**: the outcome is `awaiting counterparty` with the signed `tx_json`, good for about an hour.
2. The other party passes that `tx_json`, unchanged, to `xrpl_sign_and_submit` in their own session. xrpler checks the first signature and that this wallet is the counterparty, shows the terms, countersigns and submits.

Any change to the terms breaks the first signature. For another implementation: the counterparty signs the same fields as a normal signature, but behind the hash prefix `CPT\0`, not `STX\0` (xrpld `Sign.cpp` since `fixCleanup3_4_0`; XLS-66 does not say so), and the fee is two base fees.

### Paying and managing

- `LoanPay.Amount` is a maximum; only what is due is taken. The `loanPayAmount` that `xrpl_lending` gives for the loan covers the next payment as it goes in `tx_json`; for a late loan send a little more, since late interest grows every second. Flags: none for a payment on time, `tfLoanLatePayment` 262144 once the due date has passed, `tfLoanFullPayment` 131072 to close early (`xrpl_lending`'s `fullPayment` gives its Amount and whether closing now saves money: a close rate or fee can make it dearer than the schedule), `tfLoanOverpayment` 65536 for extra principal (the loan must allow it).
- `LoanManage` is the broker owner's: `tfLoanImpair` 131072 marks an expected loss once a payment is late (before that `tecTOO_SOON`), `tfLoanUnimpair` 262144 undoes it, `tfLoanDefault` 65536 after the grace period writes the loan off. Cover pays part, depositors lose the rest.
- `VaultWithdraw` uses the share price after unrealised losses; deposits use the price before them.

## Report

Name the network, node and ledger index of every number. Estimates hold for one ledger. Do not call a yield safe: an AMM position can lose against holding, and a vault's yield is unsecured credit risk.
