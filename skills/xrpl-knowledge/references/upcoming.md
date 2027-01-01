# Features that are not live yet, and what they will do

Checked 2026-12-25 with xrpld 3.5.0 on mainnet, testnet and devnet. Ask `xrpl_amendments` or `xrpl_definitions` for today, and look at **devnet** separately: it runs what mainnet does not.

| Feature | Amendment | Mainnet and testnet | Devnet | Votes of 35, 2027-01-01 |
|---|---|---|---|---|
| Vaults (XLS-65) | `SingleAssetVault` | Off | **On** | 10 |
| Lending (XLS-66) | `LendingProtocol`, `LendingProtocolV1_1` | Off | **On** | 9 each |
| Confidential transfers (XLS-96) | `ConfidentialTransfer` | Off | **On** | 21 |
| MPTs whose terms can change (XLS-94) | `DynamicMPT` | Off | **On** | 16 |
| Sponsored fees and reserves (XLS-68) | `Sponsor` | Off | **On** | 11 |
| Smart escrows (XLS-100) | `SmartEscrow` | Off, cannot be voted on in 3.5.0 | Off; own test network ([building.md](building.md)) | |
| MPTs on the exchange and in pools (XLS-82) | `MPTokensV2` | Off, cannot be voted on | Off | |

The votes are those of validators on the default list, as `xrpl_amendments` counts them from [data.xrpl.org](https://data.xrpl.org/v1/network/amendments/vote/main), which also shows a count with validators outside the list in it: do not quote that as votes. A feature needs more than 80%, 29 of 35, for two weeks. **None of these had one, and there is no announced date for any**: the earliest possible start is two weeks after a feature gets its majority.

Firewall (XLS-86) is a draft and options (XLS-62) a stalled one; neither is in the code.

## Lending and vaults

- A **vault** collects one asset (XRP, a token or an MPT) from many people and gives them shares, which are an MPT. It is public or for members only, and open at any time or in phases with a redemption date.
- A **loan broker** lends the vault's money. Loans have a fixed term and are **not backed by collateral on the ledger**; nothing is liquidated by itself. The broker declares a default. Its own deposit, if it made one, takes the first loss, and after that the depositors do.
- An issuer can claw its own token back out of a vault. XRP cannot be clawed back.
- Called off in December 2026 a few days before launch: see [SKILL.md](../SKILL.md). Whoever offers "XRPL lending" today is offering something else ([tokens.md](tokens.md)).

## Confidential transfers

- **For MPTs only.** Not for XRP, not for trust-line tokens such as RLUSD.
- Hidden from validators and the public: balances and the amounts sent. **Not hidden**: who sends to whom, and the amount at the moment someone moves between the public and the confidential balance.
- **The issuer can read every confidential balance**, and so can one auditor if the issuer named one. The issuer can also freeze, and burn a holder's whole confidential balance. This is privacy from the public, not from the issuer.
- Whoever loses the separate encryption key cannot use the confidential balance.
- Specification: [XLS-96](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0096-confidential-mpt).

## Sponsored fees and reserves

One account pays another's fees, reserves or both: by signing along, or from a sum set aside beforehand. For companies that want customers to start without XRP. Until it is live, somebody has to send a new account at least the reserve.

## On, but hardly used

Permissioned domains (since 2026-02-04), the permissioned exchange (2026-02-18), token escrow (2026-02-12) and credentials (2025-09-04) are live; [ledger.md](ledger.md) explains them. xrpl.org's page of known amendments was behind on 2026-12-24: it still listed `PermissionDelegationV1_1` and `BatchV1_1` as being voted on, and the ledger has had both since October.
