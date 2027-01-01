# Letting users pay or sign in with their own wallet

Checked 2026-12-25 in Xaman's docs, the packages' source and the npm registry. For watching deposits without a wallet connection: [accepting.md](accepting.md).

**Never ask a user for a secret.** The wallet signs; the site gets a transaction hash. **And never trust that message alone**: only the ledger says whether something was paid.

## Which way

| Way | State |
|---|---|
| **Xaman** sign requests ([docs](https://docs.xaman.dev)) | The usual choice, for XRPL and Xahau. `xumm` 1.8.1 (2026-09-04) in a browser, `xumm-sdk` 1.11.2 on a server. Not WalletConnect |
| [`xrpl-connect`](https://www.npmjs.com/package/xrpl-connect) (XRPL Commons) | 1.1.0 (2026-12-07): one button for Xaman, Crossmark, GemWallet, Ledger, WalletConnect and others. Wants `xrpl` 3 to 5, not 6 |
| WalletConnect (Reown) | Chains `xrpl:0` (mainnet), `xrpl:1` (testnet); method `xrpl_signTransaction`. Used by Joey and others |
| Joey | `@joeywallet/wallet-sdk` 0.6.1 (2026-12-16) |
| Ledger device | `@ledgerhq/hw-app-xrp` 6.39.0 (2026-11-02); signs transactions, not messages |
| GemWallet, Crossmark | Last releases 2024-10 and 2024-07: do not build on them alone |

There is no finished standard: XLS-63 (sign-in) is stagnant, XLS-72 (browser wallets) was closed on 2026-03-20.

## Xaman: how a request runs

1. Get an API key and a secret at [apps.xaman.dev](https://apps.xaman.dev). **The key may be in the browser, the secret never**: it can create requests in your name.
2. The server creates a request (a "payload") from a transaction without `Account`, `Fee` and `Sequence`; the wallet fills them in.
3. Computer: show the QR code. Phone: a **button** with the link, since phones do not open an app without a tap. The user may come back in another browser tab, so find the order by the uuid.
4. Learn that it is done by webhook or websocket; polling is rate-limited.
5. **Look the transaction up on a node** and decide.

- `expire` (minutes) limits opening the request, not signing it.
- Without `force_network` the user's own setting decides the network. For Xahau, `XAHAU` is in the app's source but not in the API's list; look the transaction up on a Xahau node.
- **xApps** run inside Xaman and are reviewed: identity check, public source, some 1 to 2 weeks, again for each change ([rules](https://docs.xaman.dev/environments/xapps-dapps/xapp-publishing-and-review)).

## Taking a payment: the server's part

What goes wrong without it: anyone signed in at your site can create requests under your app, sign a payment of 0.000001 XRP or one to themselves, and send you its uuid. [Xaman's own checklist](https://docs.xaman.dev/concepts/payloads-sign-requests/verify-transactions) does not mention the destination and the tag.

`xumm-sdk` 1.11.2, `xrpl` 6.0.0. **Tested on 2026-12-25 with a real payment from the ledger and a stand-in for Xaman's service**: too small an amount, another order's tag, an unsigned or unknown one, somebody else's request and a transaction used for a second order were all refused; a webhook and a status request at the same moment both got "paid". A signed payment whose last ledger had passed unseen was refused too (2026-12-26). It was not run against Xaman itself.

```ts
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { decode } from "xrpl";
import { XummSdk } from "xumm-sdk";

const SECRET = process.env.XAMAN_SECRET!; // stays on the server; only the API key may be in the browser
const SHOP = process.env.SHOP_ADDRESS!;
const NODE = process.env.XRPL_NODE ?? "https://s2.ripple.com:51234/";
const xaman = new XummSdk(process.env.XAMAN_KEY!, SECRET);
// In a database: orders, with a UNIQUE column for `paid`.
const orders = new Map<string, { drops: string; tag: number; uuid?: string; paid?: string }>();

export async function requestPayment(drops: string) {
  const id = randomUUID();
  const order = { drops, tag: randomInt(2 ** 32) };
  const p = await xaman.payload.create({
    txjson: { TransactionType: "Payment", Destination: SHOP, DestinationTag: order.tag, Amount: drops },
    options: { force_network: "MAINNET", expire: 10, return_url: { web: "https://shop.example/done?id={id}" } },
    custom_meta: { identifier: id },
  }, true);
  if (!p) throw new Error("no sign request");
  orders.set(id, { ...order, uuid: p.uuid });
  return { uuid: p.uuid, link: p.next.always, qr: p.refs.qr_png }; // phone: a button with the link; desktop: the QR code
}

/** The only place that decides. The browser, the return address and the webhook just say "look at this uuid". */
export async function settle(uuid: string): Promise<"paid" | "pending" | "rejected"> {
  const p = await xaman.payload.get(uuid);
  const order = orders.get(p?.custom_meta.identifier ?? "");
  if (!p || !order || order.uuid !== uuid) return "rejected"; // not made by this server for an order
  if (order.paid) return "paid";
  if (!p.meta.resolved) return p.meta.expired ? "rejected" : "pending";
  if (!p.meta.signed || !p.response.txid) return "rejected";
  // With a range, the node also says whether it has looked at every ledger the transaction could be in.
  const last = p.response.hex ? Number(decode(p.response.hex).LastLedgerSequence) : NaN;
  const range = last ? { min_ledger: last - 900, max_ledger: last } : {};
  const answer = await fetch(NODE, { method: "POST", body: JSON.stringify({ method: "tx", params: [{ transaction: p.response.txid, api_version: 2, ...range }] }) });
  const { result } = await answer.json() as { result: any };
  if (result.error === "txnNotFound" && result.searched_all === true) return "rejected"; // expired unseen: it can never pay
  if (result.validated !== true) return "pending"; // what Xaman reports as the result is not final
  const { tx_json: tx, meta } = result;
  const good = meta.TransactionResult === "tesSUCCESS" && tx.TransactionType === "Payment"
    && tx.Destination === SHOP && tx.DestinationTag === order.tag
    && typeof meta.delivered_amount === "string" && BigInt(meta.delivered_amount) >= BigInt(order.drops); // a string is XRP; a token is an object
  // No await from here on: a webhook and a status request for the same order may both have come this far.
  if (order.paid) return "paid";
  if (!good || [...orders.values()].some((o) => o.paid === result.hash)) return "rejected";
  order.paid = result.hash;
  return "paid";
}

/** `raw` is the body before JSON.parse. Xaman removes only the first hyphen of the secret. */
export function fromXaman(raw: string, timestamp: string, signature: string): boolean {
  const want = createHmac("sha1", SECRET.replace("-", "")).update(timestamp + raw).digest();
  const got = Buffer.from(signature, "hex");
  return Math.abs(Date.now() / 1000 - Number(timestamp)) < 300 && got.length === want.length && timingSafeEqual(got, want);
}
```

- The webhook's signature check is as in [Xaman's own sender](https://github.com/XRPL-Labs/XummAPI-Webhook-Proxy), and was tested; no need to look it up again.
- Your webhook must answer within 15 seconds, or Xaman tries again up to four times. Call `settle` with its uuid; do not use the amounts in its body.
- With a database, or several processes, do the last step in one transaction: set `paid` only where it is empty. If the UNIQUE column refuses the hash, read the order again: **already paid with this same hash is "paid"**, only another order's hash is "rejected".
- For RLUSD, `delivered_amount` is an object: compare `currency`, `issuer` and `value` ([accepting.md](accepting.md)).
- `xumm-sdk`'s types do not know newer transactions such as `Batch`; cast them.

## Signing in

- **Sign request** with `TransactionType: "SignIn"`: create it on the server, then read `response.account` from the payload **your server** fetches. Accept each uuid once, and only a recent one. A signed blob sent by the browser proves nothing about when it was made: there is no challenge in it.
- **`xumm` in the browser** gives a JWT good for 24 hours. Check it on the server: RS256, keys at `https://oauth2.xumm.app/certs`, issuer `https://oauth2.xumm.app`. Look at a real one for `aud` before you rely on it.
- **In an xApp** the JWT is HS256, signed with your secret. It proves the account only if `accountaccess` is `FULL`.
- An address is not a person: one user can have many.
