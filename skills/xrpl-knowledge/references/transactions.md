# Transactions: what a failure means, orders, swaps, deposits only from known people

Checked 2026-12-25 against xrpld 3.5.0 and, where it says "tested", on the XRPL testnet with `xrpl` 6.0.0. For one hash, `xrpl_tx` reads what happened.

## It failed: was the fee taken, may I send again?

The first three letters answer both ([xrpl.org](https://xrpl.org/docs/references/protocol/transactions/transaction-results)):

| Starts with | In the ledger? | Fee | Send again? |
|---|---|---|---|
| `tes` | Yes, it worked | Taken | No |
| `tec` | Yes, but it did only that | **Taken**, and the sequence number is used | After repairing the cause, as a new transaction |
| `tef`, `tem` | No | Not taken | `tem`: it is malformed, repair it. `tef`: see below |
| `tel`, `ter` | Not yet | Not taken | **Wait first.** It may still go through |

**Only a validated ledger is an answer.** Before that a server's code is provisional, also for `tef` and `tec`. A transaction is dead for certain only when a validated ledger beyond its `LastLedgerSequence` exists and it is in none ([how](https://xrpl.org/docs/concepts/transactions/reliable-transaction-submission)). Sending a *new* one earlier can pay twice; sending the *same signed* one again cannot.

| Code | What happened | What to do |
|---|---|---|
| `tecNO_DST_INSUF_XRP` | The address has no account and the amount is below the reserve (1 XRP) | Check the address, send at least 1 XRP |
| `tecDST_TAG_NEEDED` | The receiver insists on a destination tag | Get the tag |
| `tecNO_PERMISSION` on a payment | The receiver takes payments only from approved senders | Ask the receiver |
| `tecUNFUNDED_PAYMENT` | More than the balance less the reserve | Send less |
| `tecINSUFFICIENT_RESERVE`, `tecINSUF_RESERVE_LINE`, `tecNO_LINE_INSUF_RESERVE` | One more object would need 0.2 XRP that is not there | Add XRP or remove an object |
| `tecPATH_DRY` | A token payment found no way at all: usually no trust line at the receiver, no balance, or nothing on offer | Look at both sides with `xrpl_account` |
| `tecPATH_PARTIAL` | A way exists, but not for the whole amount within `SendMax` | Send less or raise `SendMax` |
| `tecKILLED` | An immediate order found nothing at its price | Nothing was traded. Change the price |
| `tefPAST_SEQ` | That sequence number is used up. **Often the first try went through** | Look the first one up before anything else |
| `tefALREADY` | This very transaction is already in | Nothing |
| `tefMAX_LEDGER` | Too late: `LastLedgerSequence` has passed | Check it is in no ledger, then make a new one |
| `terPRE_SEQ` | An earlier number is missing | Send the earlier one; this one waits |
| `telINSUF_FEE_P`, `terQUEUED` | The network is busy; the second is waiting in line | Wait, or replace it with the same sequence and a higher fee |
| `tefBAD_AUTH`, `tefMASTER_DISABLED` | Signed with a key that does not control the account | Use the regular key or the signers |

## Orders on the ledger's exchange

One type, `OfferCreate`; flags make the difference. `TakerGets` is what you give, `TakerPays` what you want.

| Wanted | Flag | What it does |
|---|---|---|
| Limit order | none | Trades what it can at once, the rest stays on the book for 0.2 XRP of reserve |
| "Market" order | `tfImmediateOrCancel` | Trades what it can at your worst price, drops the rest. There is no true market order: **you always set a worst price** |
| All or nothing | `tfFillOrKill` | Trades the whole amount or ends as `tecKILLED` |
| Sell the whole amount | `tfSell` | Also when you get more than you asked for |
| Rather wait | `tfPassive` | **Not post-only.** It skips offers at exactly your price but still takes better ones ([source](https://github.com/XRPLF/rippled/blob/3.5.0/src/libxrpl/tx/transactors/dex/OfferCreate.cpp)) |

- An immediate order that trades **nothing** ends as `tecKILLED` and costs the fee; one that trades a part ends as `tesSUCCESS`. So read the balance changes, never the code alone.
- No commission: only the fee of 0.00001 XRP, plus the issuer's transfer fee (0 to 100%, its choice; read it with `xrpl_token`) and, when an AMM is used, the pool's fee. Books and pools are used together, the better price first.
- Cancel with `OfferCancel` and the offer's sequence number; the reserve comes back.

## Swap with one person: both sides or neither (`Batch`)

Tested on 2026-12-25: 10 XRP against a token between two accounts. When one side could not pay, neither payment happened. `Batch` is live on mainnet.

```ts
import { Client, combineBatchSigners, decode, hashes, signMultiBatch, type Batch } from "xrpl"; // 6.0.0

const inner = (Account: string, Destination: string, Amount: any) =>
  ({ RawTransaction: { TransactionType: "Payment", Account, Destination, Amount, Flags: 0x40000000 } }) as any; // tfInnerBatchTxn
const batch: Batch = {
  TransactionType: "Batch",
  Account: alice.address, // pays the fee
  Flags: 0x00010000, // tfAllOrNothing
  RawTransactions: [inner(alice.address, bob.address, "10000000"), inner(bob.address, alice.address, { currency, issuer, value: "5" })],
};
const prepared = await client.autofill(batch, 1); // 1 = one more signature to pay for

// Bob, on his own machine: read both payments in `prepared`, then sign
const fromBob = structuredClone(prepared);
signMultiBatch(bob, fromBob);

// Alice: add his signature, sign the whole, send
const { tx_blob } = alice.sign(decode(combineBatchSigners([fromBob])) as any); // combineBatchSigners gives a string, not an object
await client.submitAndWait(tx_blob);

for (const { RawTransaction } of prepared.RawTransactions) {
  const hash = hashes.hashSignedTx(RawTransaction as any);
  const done = await client.request({ command: "tx", transaction: hash }).then((r) => r.result.validated, () => false);
  if (!done) throw new Error("the swap did not happen");
}
```

- **The outer one says `tesSUCCESS` even when the swap did not happen.** The inner hashes are then in no ledger. That last loop is the only proof.
- `autofill` gives Bob about a minute. For a person, set a later `LastLedgerSequence` on the outer one first.
- RLUSD is `currency: "524C555344000000000000000000000000000000"` with the issuer in [tokens.md](tokens.md); both sides need its trust line. `simulate` cannot run a `Batch`: try it on the testnet.
- `value` and `Amount` are what the two agreed on: nobody checks the price for them.

## Take payments only from people who passed a check (`Credentials`)

Tested on 2026-12-25. Four accounts: the issuer of the check, the payer, the shop, a stranger. A DID is not needed; it only describes an account.

1. Shop: `AccountSet` with **`SetFlag: 9`** (`asfDepositAuth`). **Not 4: that is `asfDisableMaster` and switches the account's master key off.** Now nobody can pay it, apart from approved senders.
2. Shop: `DepositPreauth` with `AuthorizeCredentials: [{ Credential: { Issuer, CredentialType } }]`. `CredentialType` is hex, e.g. `4B5943` for "KYC".
3. Issuer, after its own check outside the ledger: `CredentialCreate` with `Subject`, `CredentialType` and best an `Expiration`. No papers go on the ledger, but that this account passed is public.
4. Payer: `CredentialAccept` with `Issuer` and `CredentialType`.
5. Payer: a `Payment` **with `CredentialIDs: [id]`**. The id is the `index` of the object in `account_objects` with `type: "credential"`.

| Who pays | Result |
|---|---|
| Payer, with `CredentialIDs` | `tesSUCCESS` |
| Payer, without them | `tecNO_PERMISSION` |
| Stranger, without | `tecNO_PERMISSION` |
| Stranger, with the payer's id | `tecBAD_CREDENTIALS` |
| Payer, after the issuer's `CredentialDelete` | `tecBAD_CREDENTIALS` |

- Most wallets do not add `CredentialIDs` by themselves, so ask how customers will send before switching this on.
- One hole by design: while the shop holds no more than the base reserve (1 XRP), anyone may send it up to that much XRP ([docs](https://xrpl.org/docs/concepts/accounts/depositauth)).
