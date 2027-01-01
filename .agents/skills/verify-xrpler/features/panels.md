# Panels

`/xrp <name>` puts a panel above the editor with live numbers, each with its source or ledger; the same command again takes it away. Panels work without a wallet and without a model.

## Sub-features

- `panel-price`: prices by source, with a 24-hour chart.
- `panel-book`, `panel-amm`: XRP/RLUSD on the ledger, with its index.
- `panel-amendments`: what is enabled, has a majority or is being voted on.
- `panel-news`: primary sources with dates; one that did not answer is named.
- `panel-toggle`: the same command hides the panel.
- `network-switch`: mainnet asks first.

## How to get to it (user POV)

- Type `/xrp price`, `/xrp book`, `/xrp amm`, `/xrp amendments` or `/xrp news`.
- Type `/xrp ` and pick from the completion list.
- `/xrp network mainnet` changes what the ledger panels read.

## Driving it with xrpler.ts

Preconditions:

- `$X doctor` passes. No wallet or model is needed.

- **Prices.** The panel titled `Prices` names CoinGecko, Bitstamp, bitbank and the XRPL AMM.

```bash
$X screen panel-price <<'E'
Type "/xrp price"
Sleep 500ms
Enter
Wait+Screen@40s /╭─ Prices/
Wait+Screen@40s /XRPL AMM · ledger/
E
```

- **Book, hide, pool.** The book appears with its spread, goes away, and the pool takes its place.

```bash
$X screen panel-book --network mainnet <<'E'
Type "/xrp book"
Sleep 500ms
Enter
Wait+Screen@60s /RLUSD book ─/
Type "/xrp book"
Sleep 500ms
Enter
Sleep 2s
Type "/xrp amm"
Sleep 500ms
Enter
Wait+Screen@60s /RLUSD AMM ─/
E
```

`screens.txt` has a screen with neither panel between the two.

- **Amendments.** The count line says how many validators are needed.

```bash
$X screen panel-amendments --network mainnet <<'E'
Type "/xrp amendments"
Sleep 500ms
Enter
Wait+Screen@60s /passes at [0-9]+ of [0-9]+ UNL/
E
```

- **News.** Primary sources, newest first.

```bash
$X screen panel-news <<'E'
Type "/xrp news"
Sleep 500ms
Enter
Wait+Screen@60s /╰─ primary sources/
E
```

- **Switching to mainnet asks, and No keeps testnet.**

```bash
$X screen network-switch <<'E'
Type "/xrp network mainnet"
Sleep 500ms
Enter
Wait+Screen@20s /Switch to xrpl:mainnet\?/
Enter
Type "/xrp network"
Sleep 500ms
Enter
Wait+Screen@20s /On xrpl:testnet\./
E
```

## Gotchas

- The completion list can hold the word you wait for. Wait for a panel's border or title, such as `RLUSD book ─`.
- Ledger panels follow the network. The XRP/RLUSD market is on mainnet.
- A small terminal cuts long panels. Use `--rows 60` before calling a line missing.
- GitHub allows 60 keyless requests an hour, so `/xrp news` often names GitHub as not read. That is the intended behavior.
