# Tax records

`/xrp tax` records an address's XRPL and Xahau mainnet transactions with their yen values on the user's machine, adds up the year, and writes files for a Japanese tax return.

## Sub-features

- `tax-on`: says what is stored and who sees the address, and records only after Yes.
- `tax-year`: that the first read is still going, then the year's figures.
- `tax-export`: refuses while reading; for a finished year it writes the summary, 国税庁's sheet and Cryptact's file, and freee's journals when there is anything to book.
- `tax-bad-address`: a mistyped address is refused.

## How to get to it (user POV)

- `/xrp tax on <address>`, then `/xrp tax`, `/xrp tax <year>` and `/xrp tax export <year>`.

## Driving it with xrpler.ts

Preconditions:

- `$X doctor` passes. No wallet is needed: any mainnet address can be recorded.
- The address below issues EURCV: public, 152 transactions in 2025 and 2026 when this was written. Take one with few transactions: the first read starts at the account's first one, and old accounts have thousands.

- **A mistyped address.**

```bash
$X screen tax-bad-address --network mainnet <<'E'
Type "/xrp tax on rUNaS5sqRuxZz6V7rBGhoSaZiVYA3ut4UM"
Sleep 500ms
Enter
Wait+Screen@20s /is not an address\./
E
```

- **Record, and see the year.**

```bash
$X screen tax-on --network mainnet --rows 55 <<'E'
Type "/xrp tax on rUNaS5sqRuxZz6V7rBGhoSaZiVYA3ut4UL"
Sleep 500ms
Enter
Wait+Screen@30s /for a Japanese tax return\?/
Screenshot consent.png
Enter
Wait+Screen@30s /On\. The first read/
Type "/xrp tax"
Sleep 500ms
Enter
Wait+Screen@30s /still being read/
Wait+Screen@600s /transactions read/
Type "/xrp tax"
Sleep 500ms
Enter
Wait+Screen@60s /╭─ [0-9]{4} records/
E
```

- **Export a finished year.** The dialog lists what is missing from the figures, if anything; the files land in the folder pi was started in, so the run keeps them under `files/`.

```bash
$X screen tax-export --network mainnet --rows 55 <<'E'
Type "/xrp tax on rUNaS5sqRuxZz6V7rBGhoSaZiVYA3ut4UL"
Sleep 500ms
Enter
Wait+Screen@30s /for a Japanese tax return\?/
Enter
Wait+Screen@30s /On\. The first read/
Wait+Screen@600s /transactions read/
Type "/xrp tax export 2025"
Sleep 500ms
Enter
Wait+Screen@60s /xrpler-tax-2025|→ Yes/
Enter
Wait+Screen@60s /xrpler-tax-2025/
E
```

## Gotchas

- Records go to the run's throwaway home. Never point a run at the user's `~/.xrpler`, and never copy anything from it.
- The first read takes minutes, and longer when a node limits requests. Wait for `transactions read`, not for time.
- The figures of such a wallet mean nothing. The arithmetic is proved by `test/tax-engine.test.ts`; here only the path, the consent text and the files are.
