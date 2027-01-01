# Ledger features: how they work and what goes wrong

Checked 2026-12-24 against [xrpld 3.5.0](https://github.com/XRPLF/xrpld/tree/3.5.0/src/libxrpl/tx/transactors) and xrpl.org. "Reserve" is the amount each object locks: 0.2 XRP on that day (`xrpl_supply` has today's). To build a transaction, use `xrpl_simulate` before anyone signs. AMM and offers in JSON: skill `xrpl-defi`.

This page answers most how-to questions without another search. Look further only for a field it does not name.

## Dates in transactions

The ledger counts seconds from 2000-01-01 UTC: **Unix time minus 946,684,800**. Compute it with code and never write a number from memory. As a check, 2027-01-01 is 852,076,800 and 2028-01-01 is 883,612,800; anything far from those is wrong. Unix time put in by mistake is a date 30 years later. One exception: `LastUpdateTime` of a price oracle is Unix time.

## Escrow: lock XRP until a date

`EscrowCreate` with `Destination` (one's own address locks it for oneself), `Amount` in drops and `FinishAfter`. Later `EscrowFinish` with `Owner` and `OfferSequence`, the sequence of the create: note it down.

- **Nothing comes back by itself.** Someone must send `EscrowFinish`. After `FinishAfter` anyone may, and the money goes to `Destination` whoever sends it. A destination with DepositAuth must finish it itself or have authorized the sender.
- It cannot be opened early, cancelled early or changed. Without `CancelAfter` it can never be cancelled. After `CancelAfter`, which must be later than `FinishAfter`, anyone may cancel, and it goes back to the sender.
- It needs `FinishAfter`, a `Condition`, or both; with a `Condition` alone it needs `CancelAfter` too (`temBAD_EXPIRATION`). With a condition, finishing costs 330 drops or more; a lost fulfillment with no `CancelAfter` loses the money for good.
- Lose the key and the escrow is lost with it. The sender pays the reserve while it is open.
- **Tokens** can be escrowed since 2026-02-12, but not by their issuer. The issuer must have set `asfAllowTrustLineLocking`, or `CanEscrow` and `CanTransfer` on an MPT. xrpl.org says a token escrow must have `CancelAfter`; the code of 3.5.0 does not ask for it.

## Checks and payment channels

- **A Check locks nothing.** It fails when cashed if the sender no longer has the money. Only the destination can cash it; either side can cancel it, and anyone once it has expired.
- **A channel** holds XRP only. The receiver must redeem its claims before the channel expires or closes: a claim that was not redeemed is lost. The sender can close only after `SettleDelay`.

### Many small payments through one channel

Two transactions on the ledger, any number of payments between them. Run on testnet with `xrpl` 6.0.0 on 2026-12-24: five payments, one claim of 5,000 drops, the rest back to the payer.

```ts
import { Client, Wallet, authorizeChannel, hashes, verifyPaymentChannelClaim, xrpToDrops, dropsToXrp } from "xrpl";

const client = new Client("wss://s.altnet.rippletest.net:51233", { connectionTimeout: 30000 });
await client.connect();
const { wallet: payer } = await client.fundWallet();
const { wallet: payee } = await client.fundWallet();

// 1. Open: one transaction, 5 XRP locked. SettleDelay is the time the payee has to redeem after the payer asks to close.
const open = await client.submitAndWait(
  { TransactionType: "PaymentChannelCreate", Account: payer.address, Destination: payee.address, Amount: xrpToDrops("5"), SettleDelay: 3600, PublicKey: payer.publicKey },
  { autofill: true, wallet: payer },
);
if (typeof open.result.meta !== "object" || open.result.meta.TransactionResult !== "tesSUCCESS") throw new Error("not opened");
const channel = hashes.hashPaymentChannel(payer.address, payee.address, (open.result.tx_json as unknown as { Sequence: number }).Sequence);

// The payee checks the channel on the ledger, not the payer's word.
const { result } = await client.request({ command: "ledger_entry", payment_channel: channel, ledger_index: "validated" });
const onLedger = result.node as any;
if (onLedger.Destination !== payee.address || onLedger.SettleDelay < 3600 || onLedger.Expiration || onLedger.CancelAfter) throw new Error("not a channel to rely on");

// 2. Each second the payer signs a new TOTAL. Nothing touches the ledger.
let best = { total: BigInt(onLedger.Balance), signature: "" }; // Balance: what the payee already redeemed
function accept(total: bigint, signature: string) {
  if (total <= best.total) throw new Error("the total must rise");
  if (total > BigInt(onLedger.Amount)) throw new Error("more than the channel holds");
  if (!verifyPaymentChannelClaim(channel, dropsToXrp(total.toString()), signature, onLedger.PublicKey)) throw new Error("bad signature");
  best = { total, signature };
}
for (let second = 1; second <= 5; second++) {
  const total = 1000n * BigInt(second);
  accept(total, authorizeChannel(payer, channel, total.toString()));
  await new Promise((r) => setTimeout(r, 1000));
}

// 3. The payee redeems the best claim, and closes.
const claim = await client.submitAndWait(
  { TransactionType: "PaymentChannelClaim", Account: payee.address, Channel: channel, Balance: best.total.toString(), Amount: best.total.toString(), Signature: best.signature, PublicKey: onLedger.PublicKey, Flags: 0x00020000 /* tfClose */ },
  { autofill: true, wallet: payee },
);
console.log((claim.result.meta as any).TransactionResult, claim.result.hash, "total", best.total);
for (const n of (claim.result.meta as any).AffectedNodes) { const [k, v] = Object.entries(n)[0] as any; console.log(k, v.LedgerEntryType, JSON.stringify(v.PreviousFields ?? {}), v.FinalFields?.Balance); }
await client.disconnect();
```

- **Each claim is a new total, not an addition.** The receiver keeps only the newest.
- **Mind the units**: `authorizeChannel` takes **drops**, `verifyPaymentChannelClaim` and `signPaymentChannelClaim` take **XRP**. Mixed up, one throws and the others fail to verify or sign a million times too much.
- The receiver loses what was not redeemed. Redeem well before `Expiration` or `CancelAfter`, watch the ledger for the sender's request to close, and do not accept a short `SettleDelay`.
- A claim signed for more than the channel holds cannot be redeemed in full: check the amount, as above.
- Opening locks the money and 0.2 XRP of reserve until the channel is gone. For a single payment, or many receivers, plain payments at 10 drops are simpler.

## Shared control: 2 of 3 signers

1. Three people each make a key and give only the address. An address need not exist on the ledger to sign, so **a mistyped one is accepted** and that signer can never sign. Have each one sign a small test payment first.
2. `SignerListSet` with `SignerQuorum: 2` and weight 1 each. 1 to 32 signers, not the account itself.
3. Test a multi-signed payment.
4. Only then `AccountSet` with `asfDisableMaster`, and remove any regular key. Until both are done, one key alone still moves everything.

- The fee is the normal one × (1 + signatures). In pi, `xrpl_multisign` adds one signature at a time.
- With the master key off, losing two of the three keys loses the account for good. Replace a lost key at once, while two remain.
- The ledger refuses to remove the last way to sign (`tecNO_ALTERNATIVE_KEY`), but it cannot tell that a listed signer is a typo.

## Issuing a token: trust line or MPT?

| | Trust-line token | MPT |
|---|---|---|
| Trade on the DEX, sit in an AMM, pay by check | Yes | **No**: needs `MPTokensV2`, which 3.5.0 cannot enable |
| Payment | Through paths and exchange | Direct only, same token |
| Change flags or fee later | Partly | No, until `DynamicMPT` is enabled |
| Holder's cost | One reserve per trust line | One reserve per MPT |
| Limit on supply | None | `MaximumAmount`, in the smallest unit |

So: a token people should trade is a trust-line token; an MPT suits closed distribution. Set these **before** the first trust line, on a new issuing account that is not used for anything else:

- `asfDefaultRipple`: without it holders cannot pay each other and no AMM can be made.
- `asfRequireAuth` (only approved holders) and `asfAllowTrustLineClawback` can be set only while the account owns nothing (`tecOWNERS`). Clawback cannot be switched off again, and excludes `NoFreeze`, which is permanent too.

| Fee | Field | Range | One unit |
|---|---|---|---|
| Trust-line transfer | `TransferRate` | 1,000,000,000 (none) to 2,000,000,000 (100%) | one billionth |
| MPT transfer, NFT royalty | `TransferFee` | 0 to 50,000 (50%) | 0.001% |
| AMM trading | `TradingFee` | 0 to 1,000 (1%) | 0.001% |

Issuing needs no permission from the ledger. The law on selling a token is another matter, and in Japan a strict one, also for points and prepaid balances: [issuing-japan.md](issuing-japan.md).

## NFTs

- `NFTokenMint` needs `NFTokenTaxon` (0 will do). Optional: `URI` up to 256 bytes, `TransferFee`, `tfTransferable` 8, `tfBurnable` 1. None of it can be changed later, except the URI with `tfMutable` 16.
- Cost: the network fee, and one reserve for each page of up to 32 NFTs (count on about 24). Each open offer locks another. The image is not on the ledger: the URI points to it, and it is gone when its host is.
- **An NFT never enters an account without its signature**: others can only make an offer ([accepting.md](accepting.md)).
- The royalty is taken only from a sale at a price, not when the issuer is buyer or seller. A sell offer of 0 gives the NFT to whoever takes it, or to its `Destination`.
- The issuer can destroy it in a holder's hands only if it was minted `tfBurnable`.
- **Where they trade** (sales seen on the ledger on 2026-12-24): [xrp.cafe](https://xrp.cafe/articles/all-about-xrp-cafe), the busiest seen, takes 1.589% of the price, once: in seven sales read there the buyer paid it on top and the seller got the full price, less any royalty; [Bidds](https://www.bidds.com), once onXRP, and [XPMarket](https://xpmarket.com/nfts), a few sales a day each. OpulenceX's site now sells other things, and xmart.art leads to it. All of them use the ledger's own offers, so an NFT listed on one can be sold on another, or directly.
- `biddsvault.com`, an "NFT allocation" page asking for a signature, is not linked from bidds.com: do not sign there.

## Trading and paying across currencies

- One `Payment` can convert: `Amount` is what arrives, `SendMax` the most it may cost. Exchange and delivery happen together or not at all. The engine takes from order books and AMMs, whichever is cheaper. An offer goes through XRP by itself when that is cheaper ([auto-bridging](https://xrpl.org/docs/concepts/tokens/decentralized-exchange/autobridging)); a payment only along a path that says so. At most 6 paths of 8 steps.
- Orders and their flags, failure codes, a swap that happens whole or not at all, taking payments only from people who passed a check: [transactions.md](transactions.md).
- Paths come from a server: `ripple_path_find` once, `path_find` over WebSocket. They are a suggestion and age with every ledger. `SendMax` is the protection. XRP to XRP needs none.
- **Partial payments**: with `tfPartialPayment` less than `Amount` may arrive. Always credit `delivered_amount` from the metadata, never `Amount` or `DeliverMax`. Exchanges have lost money this way.
- An offer locks no funds, only one reserve; it fills while the account still has the money. Without the reserve, the part that matches at once goes through and the rest is not placed.

## When fees rise

- The price of a payment is 0.00001 XRP. When a ledger is full, only getting into the **next** ledger costs more, and that rises steeply; a payment with the normal fee waits in a queue and goes through soon after ([xrpl.org](https://xrpl.org/docs/concepts/transactions/transaction-cost)). So a wallet that offers a high fee sells speed.
- The base price itself changes only by a vote of the validators. Fees are burned; nobody receives them.
- Dearer by design: `AccountDelete` and `AMMCreate` (0.2 XRP), several signatures, an escrow with a condition.
- **Check the fee in your own code before signing.** `xrpl` 6 limits only the fee it fills in itself (2 XRP, `maxFeeXRP`): a `Fee` you give it is signed whatever it is (tried with 5 XRP on 2026-12-25). `xrpl-py` 5.2 refuses more than about 0.1 XRP in `autofill_and_sign` and `submit_and_wait`, but `sign` alone checks nothing.

## Who holds the most XRP

- **No ledger request lists the richest accounts.** One request does: `curl -s https://api.xrpscan.com/api/v1/balances | jq -c '.[0:40][] | [.account, .balance/1e6, .name.name]'`. It gives XRPSCAN's 10,000 largest in its own order, where Ripple's escrow wallets come first and `balance`, in drops, leaves the escrow out. Name XRPSCAN; its data is for non-commercial use. People read [the page](https://xrpscan.com/balances). Stop there: crawling a node, or adding up accounts by name, gives nothing more certain.
- What it showed on 2026-12-24: after Ripple's escrow (`xrpl_supply`), exchanges, whose coins are their customers'. The largest single account, by XRPSCAN's label Robinhood's, held 1.80 billion; then Bithumb 1.66 and Upbit 1.47 billion. The balances are the ledger's, the names XRPSCAN's.
- A large transfer between such accounts is usually an exchange moving its own coins. It is not a sale.

## Access control, tickets, oracles

- **Credentials**: an issuer states something about an account ("passed KYC"), the account accepts it. No document goes on the ledger. **Permissioned domains** list 1 to 10 accepted credentials. The **permissioned DEX** is an order book for members of one domain. All three are live ([recipe](transactions.md)); no asset known here uses them. A full count would need tens of thousands of requests, so say "not known" and not "none".
- **Tickets** set sequence numbers aside for signing in any order: at most 250, one reserve each.
- **Price oracles**: anyone can publish one, and the ledger checks only the signature. [DIA](https://xrpl.org/blog/2025/integrating-dia-oracles-on-xrpl) publishes seven dollar prices (XRP, BTC, ETH, RLUSD, USDC, USDT, EURØP) from `rP24Lp7bcUHvEW7T7c8xkxtQKKd9fZyra7`, document 42. XRP, BTC and ETH have a second series there under a hex code, without a price on 2027-01-01: ask for the plain codes. Look at the time of the last update, and compare several with `get_aggregate_price`.

## Memos, and keeping them private

- **Everybody can read a memo, for ever.** The ledger has no encryption, and no standard for encrypted memos was adopted. All memos of a transaction together may take 1,024 bytes ([code](https://github.com/XRPLF/xrpld/blob/develop/src/libxrpl/protocol/STTx.cpp)); `MemoType`, `MemoData` and `MemoFormat` are hex.
- Encrypting the text first hides only the text: who, to whom, how much and when stay public, and one leaked key opens every old message.
- Do not derive the key from an account's signing key. It is on the ledger only after the account has signed, is empty for multisig, can be replaced, and is Ed25519 for some accounts and secp256k1 for others, so common ECIES code fails on half of them. Exchange a separate key first.
- Better: send the message elsewhere and put only its hash in the memo or `InvoiceID`. Never put a name, address or secret in a memo.
