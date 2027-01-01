---
name: xrp-dev
description: "Write TypeScript for the XRP Ledger with the xrp-dev library: address and X-address checks, the binary codec, the JSON-RPC client, autofill, signing and submitAndWait, network presets and the testnet faucet. Use when code needs an XRPL library, when porting xrpl.js calls (including the examples in xrpl-payments and xrpl-trading), when a service or shop must detect and credit incoming payments (deposits), or when a submitted transaction did not validate."
---

# xrp-dev

`xrp-dev` (npm, by dayjobdoor) is a small XRPL / Xahau library for Workers, Bun, Node and browsers. Every example below is type-checked and run by this package's tests against the version in `package.json`; the last two reach a public network (one sends a testnet payment, one only reads), so they run only in the live test (`bun run test:live`).

## Rules

- Never ask for, accept or print a seed, secret numbers or a private key in chat. Keys live in the user's wallet (Xaman, a passkey wallet) or in code the user runs locally that reads them from its environment. The agent handles public data, unsigned `tx_json` and signed `tx_blob`s only.
- Work on testnet (`NETWORK_PRESETS["xrpl:testnet"]`) unless the user asks for mainnet. Before anything is signed for mainnet, show the user the account, destination, amount, `Fee`, `DestinationTag` and `LastLedgerSequence`, and wait for a yes.
- XRP amounts are strings of drops (`"1000000"` is 1 XRP). Issued currency is `{ currency, issuer, value }` with `value` a decimal string. Convert with `xrpToDrops("12.5")` → `"12500000"` and `dropsToXrp("12500000")` → `"12.5"` (`xrp-dev/codec`, integer math); a part of a drop or a non-decimal string throws `CodecError` instead of rounding.
- `submit` answering `tesSUCCESS` only means "in the open ledger". Use `submitAndWait`, which returns once the transaction is in a validated ledger (`transaction_result`), or rejects with `ClientError` (`rejected`, `expired`, `timeout`, `aborted`). Never sign the same payment again while it waits. Match a node's error by `ClientError.code` (`actNotFound`, `txnNotFound`, `entryNotFound`, or the `tem` code of a rejected submit), not by its English `message`.
- Let `autofill` set `Fee`, `Sequence` and `LastLedgerSequence` (current ledger + 20), so an unconfirmed transaction expires instead of hanging. On Xahau pass `definitions: XAHAU_DEFINITIONS` (from `xrp-dev/xahau`) and `networkId: NETWORK_PRESETS[key].networkId`: it sets `NetworkID`, which Xahau's nodes require (`telREQUIRES_NETWORK_ID`), and without the id it fails with `ClientError` `bad_input` before any request. Sign and `submitAndWait` there with the same `definitions`. It rejects a fee above `maxFeeDrops` (default 100000 drops) with `ClientError` `fee_too_high` instead of paying it.

## What to import

| Import | For |
|---|---|
| `xrp-dev/address` | `parseClassicAddress`, `isValidClassicAddress`, `classicToXAddress`, `xAddressToClassic` |
| `xrp-dev/codec` | `encode`, `decode`, `encodeForSigning`, `hashTransaction`, the `TxJson` type |
| `xrp-dev/client` | `createRpcClient`, `createWsClient`, `autofill`, `submit`, `submitAndWait`, `NETWORK_PRESETS`, `ClientError` |
| `xrp-dev/wallet` | `Wallet` (`fromSeed`, `fromEntropy`, `fromSecretNumbers`, `fromPrf`; `wallet.sign(tx)`) |
| `xrp-dev/effect/*` | The same API returning Effects, for Effect code |

| xrpl.js | xrp-dev |
|---|---|
| `new Client(url)` + `connect()` | `createRpcClient({ url })` (no connection to manage) or `createWsClient({ url })` |
| `client.request({ command, ... })` | `client.request(command, params)` |
| `client.autofill(tx)` | `autofill(client, tx)` |
| `client.submitAndWait(tx, { wallet })` | `submitAndWait(client, wallet.sign(tx).tx_blob)` |
| `isValidClassicAddress`, `xAddressToClassicAddress` | `isValidClassicAddress`, `xAddressToClassic` |
| `encode`, `decode`, `hashes.hashSignedTx` | `encode`, `decode`, `hashTransaction` |

## Addresses

Parse once at the edge; `ClassicAddress` is a branded string, so code that takes one cannot be handed an unchecked string.

```ts
import { classicToXAddress, isValidClassicAddress, parseClassicAddress, xAddressToClassic } from "xrp-dev/address"

const account = parseClassicAddress("rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe")
const x = classicToXAddress({ address: account, tag: 12345, test: true })
const back = xAddressToClassic(x)
if (back.classicAddress !== account || back.tag !== 12345 || !back.test) throw new Error("X-address round trip")
if (isValidClassicAddress("rNotAnAddress")) throw new Error("accepted a bad address")
try {
  parseClassicAddress("rNotAnAddress")
  throw new Error("parse accepted a bad address")
} catch (error) {
  if (!(error instanceof Error) || error.name !== "AddressError") throw error
}
console.log("OK addresses", x)
```

## Codec

`encode` / `decode` convert between `tx_json` and the binary form. A signed blob's `hashTransaction` is the hash `tx` looks it up by.

```ts
import { decode, encode, hashTransaction, type TxJson } from "xrp-dev/codec"
import { Wallet } from "xrp-dev/wallet"

const wallet = Wallet.fromEntropy(crypto.getRandomValues(new Uint8Array(16)))
const payment: TxJson = {
  TransactionType: "Payment",
  Account: wallet.address,
  Destination: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe",
  Amount: "1000000",
  Fee: "12",
  Sequence: 1,
  LastLedgerSequence: 100,
}
const decoded = decode(encode(payment))
if (decoded.Amount !== "1000000" || decoded.Destination !== payment.Destination) throw new Error("codec round trip")

const { tx_blob, hash } = wallet.sign(payment)
if (hashTransaction(tx_blob) !== hash) throw new Error("hash mismatch")
console.log("OK codec", hash)
```

## Send and confirm on testnet

Fund a throwaway testnet account from the faucet, then autofill, sign, submit and wait for the validated result. The random wallet exists only in this process; a real one is the user's.

```ts
// live: talks to the XRPL testnet
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from "xrp-dev/client"
import { Wallet } from "xrp-dev/wallet"

const testnet = NETWORK_PRESETS["xrpl:testnet"]
const client = createRpcClient({ url: testnet.rpc })
const wallet = Wallet.fromEntropy(crypto.getRandomValues(new Uint8Array(16)))

const funded = await fetch(testnet.faucet!, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ destination: wallet.address }),
})
if (!funded.ok) throw new Error(`faucet: ${funded.status}`)

// The faucet's payment needs a ledger or two to validate before the account exists.
for (let i = 0; ; i++) {
  const info = (await client.request("account_info", { account: wallet.address, ledger_index: "validated" }).catch(() => null)) as
    | { account_data?: unknown }
    | null
  if (info?.account_data) break
  if (i === 20) throw new Error("the faucet did not fund the account")
  await new Promise((resolve) => setTimeout(resolve, 1000))
}

const tx = await autofill(client, {
  TransactionType: "Payment",
  Account: wallet.address,
  Destination: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe",
  Amount: "1000000",
})
const result = await submitAndWait(client, wallet.sign(tx).tx_blob)
if (result.transaction_result !== "tesSUCCESS") throw new Error(result.transaction_result)
console.log("OK testnet", `${testnet.explorer}/transactions/${result.hash}`)
```

`tec...` results resolve rather than reject: the transaction was applied and the fee spent, but it did nothing. Read `transaction_result`, not `engine_result`.

## Watch an account for a token's deposits

Read `account_tx` forward from the last ledger you finished, instead of trusting a subscription: a dropped connection then loses nothing. What the filter is for: `delivered_amount` is what arrived (`Amount` and `DeliverMax` may be far more, in a partial payment), and the issuer decides which token it is, since anyone can issue the same code.

```ts
// live: reads the XRPL mainnet
import { createRpcClient, NETWORK_PRESETS } from "xrp-dev/client"

type Token = { currency: string; issuer: string; value: string }
type Page = { marker?: unknown; transactions: { hash: string; validated: boolean; meta: { TransactionResult: string; delivered_amount?: string | Token }; tx_json: { TransactionType: string; Account: string; Destination?: string; DestinationTag?: number } }[] }

const client = createRpcClient({ url: NETWORK_PRESETS["xrpl:mainnet"].rpc })
const RLUSD = { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De" }

/** Every payment of `token` to `account` in the ledgers `from` to `to`, oldest first. */
async function* deposits({ account, token, from, to }: { account: string; token: { currency: string; issuer: string }; from: number; to: number }) {
  let marker: unknown
  do {
    const page = (await client.request("account_tx", {
      account, forward: true, api_version: 2, ledger_index_min: from, ledger_index_max: to, ...(marker === undefined ? {} : { marker }),
    })) as Page
    for (const { hash, validated, meta, tx_json: tx } of page.transactions) {
      const got = meta.delivered_amount
      if (!validated || meta.TransactionResult !== "tesSUCCESS" || tx.TransactionType !== "Payment" || tx.Destination !== account) continue
      if (typeof got !== "object" || got.currency !== token.currency || got.issuer !== token.issuer) continue
      yield { hash, value: got.value, from: tx.Account, tag: tx.DestinationTag }
    }
    marker = page.marker
  } while (marker !== undefined)
}

// Run this every few seconds. Save `to + 1` as the next `from` in the same database transaction as the credits, and make
// a credit do nothing for a hash it has seen: after a crash the same payment comes again.
const { ledger_index: to } = (await client.request("ledger", { ledger_index: "validated" })) as { ledger_index: number }
let count = 0
for await (const deposit of deposits({ account: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", token: RLUSD, from: to - 500, to })) {
  count++
  console.log(deposit.value, "RLUSD from", deposit.from, "tag", deposit.tag ?? "none", deposit.hash)
}
console.log("OK deposits", count)
```

For XRP, `delivered_amount` is a string of drops: test `typeof got === "string"` instead of the issuer. What else to check, and the same loop in Python: `references/accepting.md` in skill `xrpl-knowledge`.

It counts direct payments only: a cashed check or a finished token escrow also brings tokens, as other transaction types. In xrpl.js the loop is the same, with `client.request({ command: "account_tx", ... })` and the answer under `result`.
