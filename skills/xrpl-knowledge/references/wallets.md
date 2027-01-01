# Wallets, keys, and running a server

Checked 2026-12-24. Wallets change: read the maker's page before money depends on it.

## What it costs now

By `xrpl_supply`: 1 XRP reserve per account, 0.2 XRP per object it owns, and a fee of 0.00001 XRP for a payment. Not 10 or 20 XRP, as old pages say.

**The reserve is not lost.** [Deleting the account](https://xrpl.org/docs/concepts/accounts/deleting-accounts.md) sends the rest to another account and costs 0.2 XRP, **also when it fails** and gets into a ledger. Submit with `fail_hard`, or ask `xrpl_simulate` first. Close trust lines, escrows and the like first; every NFT the account ever minted must be burned; the account must be some 255 ledgers old. The receiver must exist and should not be an exchange. So an account with nothing but its 1 XRP gives back 0.8. **On Xahau accounts cannot be deleted**: the 1 XAH stays locked (`DeletableAccounts` is not enabled there; `xrpl_definitions` shows it).

## Choosing a wallet

No wallet is "the best". Ask what the user holds: XRP alone, tokens and NFTs, or Xahau too.

| Wallet | What its maker's own code or pages show |
|---|---|
| [Xaman](https://help.xaman.app) (XRPL Labs) | XRP, tokens, NFTs, Xahau. Cannot show a secret again after setup |
| [Ledger](https://github.com/LedgerHQ/app-xrp) | The device app signs payments, DEX, escrow, NFT, AMM, MPT and credential transactions; not Batch, delegation or Xahau's own types. Which of these a given companion app offers is another matter. **Xaman does not sign with a Ledger**: it needs a regular key [kept on the phone](https://help.xaman.app/app/your-accounts/importing-your-account/how-to-import-an-xrp-ledger-account-from-a-hardware-wallet.md), which gives the phone the account |
| [Trezor](https://github.com/trezor/trezor-firmware) | XRP payments and account deletion only: no tokens, no Xahau. Not the Model One |
| [Tangem](https://tangem.com/en/help-center/coinstokens/) | XRP and tokens; it cannot close a trust line; Xahau is not on its list |

Buy a device from its maker. An app store has had fake wallet apps: start from the maker's site.

## Keys

| Looks like | Is |
|---|---|
| `s…`, 29 characters | Family seed, secp256k1 |
| `sEd…`, 31 characters | Family seed, ed25519 |
| 8 groups of 6 digits | Xaman secret numbers (secp256k1) |
| 12 or 24 words | BIP-39 phrase, usually path `m/44'/144'/0'/0/0` |
| 12 words from `wallet_propose` | RFC 1751 words, a different scheme. If `YOU` is among them, servers before xrpld 3.5.0 made a wrong seed from them: an account funded that way opens only with its `master_seed` ([notes](https://xrpl.org/blog/2026/xrpld-3.5.0)) |

- **The same secret can open a different, empty account** when the key type or path differs, or one digit is wrong. Compare the address before anything else. An empty account does not mean the money is gone.
- **Words from a Ledger show another address elsewhere?** Either a passphrase ("25th word") was in use, which opens [a whole separate set of accounts](https://support.ledger.com/article/115005214529-zd), or it was not the first account: Ledger counts accounts in the third number of the [path](https://www.ledger.com/blog/understanding-crypto-addresses-and-derivation-paths), so the second is `m/44'/144'/1'/0/0`. Or a word is wrong. The coins are at the old address: look at it with `xrpl_account`, and go on using the device. Typing the words into a phone ends the protection the device gave.
- A regular key can be replaced while the address stays. Set one, or a signer list, before trouble, not after.

## Lost secret, forgotten tag

- **Lost secret**: nobody can reissue it, not Xaman, not Ripple. What can still work: the account is still open in an app that signs; a regular key or signers were set; a backup; a Tangem card. If the app still signs, move everything to a new account now ([Xaman](https://help.xaman.app/app/security/ive-lost-my-account-secret)).
- **Forgotten destination tag**: an exchange that sets the flag makes the payment fail, and only the fee is spent. Otherwise the XRP is at the exchange and [only it can credit you](https://xrpl.org/docs/concepts/transactions/source-and-destination-tags.md). Send it the hash; do not send again. `xrpl_tx` shows which happened. What Japan's exchanges and Kraken say they do: [japan.md](japan.md).
- Paid "recovery" is the next scam.

## Running a server

From xrpl.org, measured in 2026:

| Role | Needs |
|---|---|
| [Own API server](https://xrpl.org/docs/infrastructure/prerequisites/system-requirements/stock-node.md) | 32 GB RAM, a **local** NVMe disk (network disks fail to sync), 40 to 100 GB for a day of history |
| [Validator](https://xrpl.org/docs/infrastructure/prerequisites/system-requirements/validator.md) | 4 cores, 32 to 64 GB RAM, 500 GB to 1 TB NVMe, 1 Gbit |
| [All history](https://xrpl.org/docs/infrastructure/prerequisites/system-requirements/full-history.md) | About 44 TB in mid-2026, plus 400 to 500 GB a month; XFS or ZFS |
| [Clio](https://xrpl.org/docs/infrastructure/prerequisites/system-requirements/clio.md), all history | 23.4 TiB in October 2026, stored three times |

- **Packages come from packages.xrplf.org since 3.4.0.** repos.ripple.com stops at 3.3.0, without the 3.4.1 security fix. There is no automatic update ([install](https://xrpl.org/docs/infrastructure/installation/install-xrpld-on-ubuntu.md)).
- History shards were removed in rippled 2.3.0.
- **A validator** ([guide](https://xrpl.org/docs/infrastructure/configuration/server-modes/validator.md)): anybody can run one, it earns nothing and needs no XRP. On another machine, `validator-keys create_keys` makes the key file, which stays offline; `validator-keys create_token` makes the `[validator_token]` for `xrpld.cfg`. (`[validation_seed]` is the old way.) Its domain must not lead to the server's address, and the server must not answer the public. Run a stock server for weeks first, then a validator on no list for months.
- To join the Foundation's validator list: after that, [apply](https://github.com/XRPLF/unl/blob/main/docs/UNL-application-guide.md). No public way onto Ripple's list was found.
- The Foundation's list is at `unl.xrplf.org` with a [new key](https://xrpl.org/blog/2025/default-unl-migration.md); a config with the old one cannot verify it.
- xahaud: [8 cores, 32 GB, 500 GB](https://xahau.network/docs/infrastructure/system-requirements/). The install page's example pins a build of 2025 that is now blocked: take the newest.
- Public servers are for light use: [the list](https://xrpl.org/docs/tutorials/public-servers.md). Ripple says its own are not for business.
- Explorers, APIs and sources of history: [data.md](data.md). xrplorer.com now leads to an unrelated site.
