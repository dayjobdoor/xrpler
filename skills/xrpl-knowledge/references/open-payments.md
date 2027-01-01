# Open Payments: asking a user's provider to pay, with code that ran

Checked 2026-12-25 against [spec 1.5.1](https://github.com/interledger/open-payments-specifications/releases), the source of Rafiki v2.4.2-beta (the server most providers would run) and SDK runs. What Interledger is, which providers exist and Web Monetization: [interledger.md](interledger.md).

**Say this first**: it is an API, not a payment company, not a coin, and it has nothing to do with XRP. Payer and receiver both need an account at a provider that speaks it. The Interledger Foundation lists one live provider, GateHub, so for a real shop today this is something to prepare for, not a way to get paid. In Japan there is none.

## The pieces

| Piece | What it is |
|---|---|
| Wallet address | `https://wallet.example/alice`. A `GET` gives its currency, `authServer` and `resourceServer`. `$wallet.example/alice` is the old form |
| Grant | The permission, asked at the `authServer` ([GNAP, RFC 9635](https://www.rfc-editor.org/rfc/rfc9635)). For an incoming payment or a quote it comes at once; for an **outgoing payment the payer must approve** on their provider's page |
| Incoming payment | Made at the **receiver's** provider: what is to arrive |
| Quote | Made at the **payer's** provider: what it will cost. The only `method` is `ilp` |
| Outgoing payment | Made at the payer's provider: this moves the money |

Next to other ways to pay: with **open banking** the bank account is the source and starting payments is a licensed service in the EU ([PSD2](https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=CELEX:32015L2366), Annex I); whether an Open Payments client needs a licence I could not find settled anywhere, though its docs say it does not. A **card processor** such as Stripe is a company with a contract, disputes and refunds; Open Payments has none of the three. **x402** has the payer's own key pay on a blockchain ([agents.md](agents.md)).

## Why GNAP and not OAuth

- **GNAP is not made by OAuth's group and is not its next version.** Its own IETF group wrote it: [RFC 9635](https://www.rfc-editor.org/rfc/rfc9635), October 2024, "not an extension of OAuth 2.0", and both "will likely exist in parallel". openpayments.dev calls it OAuth's successor; the RFC does not.
- **What differs** (its Appendix A): no registration, the client shows a key; every request is signed with that key, so a stolen token alone is useless; the permission says amount, account and period instead of a scope word; the approval can go on without a browser redirect.
- **OAuth can do most of this today with additions**: detailed permissions ([RFC 9396](https://www.rfc-editor.org/rfc/rfc9396)), tokens tied to a key ([RFC 9449](https://www.rfc-editor.org/rfc/rfc9449)), registration by program ([RFC 7591](https://www.rfc-editor.org/rfc/rfc7591)), and [FAPI 2.0](https://openid.net/specs/fapi-security-profile-2_0-final.html) for banks. So "OAuth cannot" is wrong. The project's [reason](https://interledger.org/blog/open-payments-cinderella-story/) (2024-07-30): its first design used OAuth, and payments with limits became complicated there.

## Keys

- **Ed25519 only.** Requests are signed (HTTP message signatures, RFC 9421); there is no client secret.
- The public key is published at `<your wallet address>/jwks.json`, by your provider. In the [test wallet](https://wallet.interledger-test.dev): sign up, then Settings, Developer keys. It gives the key id and a private key file. Its wallet addresses begin with `https://ilp.interledger-test.dev/`, not with the address of the wallet's website. The money there is not real.
- JWKS is that list of public keys in JSON: `kid` (the key id), `x` (the key), `kty: OKP`, `crv: Ed25519`, `alg: EdDSA`.
- The Node SDK takes the path of the PEM file or its text. The **Python SDK takes the text only**; a path fails with a bare `SigningError` before anything is sent.

## Errors, and what they mean

From Rafiki's source; the ones marked * were also seen in a run.

| Answer | Cause |
|---|---|
| `TypeError: Invalid URL` in Node * | A `$` address. Write `https://`. The Python SDK accepts `$` |
| 400 `invalid_client`, "could not determine client" * | The key id is not in your `jwks.json` |
| 401 `invalid_client`, "invalid signature" * | Right key id, wrong private key |
| 401 `invalid_client`, "invalid signature headers" * | The request is not signed, or a proxy changed it |
| 400 `invalid_client`, "missing required request field 'client'" * | Your own wallet address has no `publicName`, which an approval page needs |
| 400 without a `code` | The body does not match the spec |
| 401 "Signature validation error" at the resource server * | Key or key id, as above |
| 403 "Inactive Token" * | The token expired (10 minutes by default) or was revoked. **403, not 401.** Rotate it |
| 401 "Invalid Token" * | An old token after rotation |
| 403 "Insufficient Grant" | The token is for another action or wallet address |
| 403 `unauthorized` when paying * | The grant's limit is used up, or the period, receiver or currency does not fit. The answer does not say which |
| 400 "invalid quote" * | The quote expired (5 minutes by default) or was used |
| 400 `too_fast` | Continued before `wait` (5 seconds) had passed |
| `?result=grant_rejected` on the return address, no `hash` | The payer said no |

A wrong clock gives no error at Rafiki, which does not look at the signature's time; another server may.

## One payment

TypeScript, `@interledger/open-payments` 7.4.1. **It ran on 2026-12-25 against a local stand-in** that checks each request against the official spec files and each signature; no real provider was used, because that needs an account.

```ts
import { createHash, randomUUID } from "node:crypto";
import { createAuthenticatedClient, isFinalizedGrantWithAccessToken, isPendingGrant } from "@interledger/open-payments";

const client = await createAuthenticatedClient({
  walletAddressUrl: process.env.OP_WALLET!, // the https:// form; "$wallet.example/alice" throws TypeError: Invalid URL
  keyId: process.env.OP_KEY_ID!,
  privateKey: process.env.OP_PRIVATE_KEY!, // path of the PEM file, or the PEM itself
});
const from = await client.walletAddress.get({ url: process.env.OP_WALLET! });
const to = await client.walletAddress.get({ url: process.env.OP_RECEIVER! });

// 1. At the receiver's provider: what is to be paid. "100" with scale 2 is 1.00.
const inGrant = await client.grant.request({ url: to.authServer }, {
  access_token: { access: [{ type: "incoming-payment", actions: ["create", "read"] }] },
});
if (isPendingGrant(inGrant) || !inGrant.access_token) throw new Error("no token");
const incoming = await client.incomingPayment.create(
  { url: to.resourceServer, accessToken: inGrant.access_token.value },
  { walletAddress: to.id, incomingAmount: { value: "100", assetCode: to.assetCode, assetScale: to.assetScale } },
);

// 2. At the payer's provider: what it will cost.
const quoteGrant = await client.grant.request({ url: from.authServer }, {
  access_token: { access: [{ type: "quote", actions: ["create"] }] },
});
if (isPendingGrant(quoteGrant) || !quoteGrant.access_token) throw new Error("no token");
const quote = await client.quote.create(
  { url: from.resourceServer, accessToken: quoteGrant.access_token.value },
  { walletAddress: from.id, receiver: incoming.id, method: "ilp" },
);

// 3. The payer approves this amount on their provider's page. Keep nonce and pending until they return.
//    Rafiki refuses it (400 invalid_client) if the client's wallet address (OP_WALLET) has no publicName.
const nonce = randomUUID();
const pending = await client.grant.request({ url: from.authServer }, {
  access_token: { access: [{ type: "outgoing-payment", actions: ["create", "read"], identifier: from.id, limits: { debitAmount: quote.debitAmount } }] },
  interact: { start: ["redirect"], finish: { method: "redirect", uri: "https://shop.example/done", nonce } },
});
if (!isPendingGrant(pending)) throw new Error("approval expected");
console.log("send the payer to", pending.interact.redirect);

// 4. They come back to /done?hash=…&interact_ref=…
export async function finish(hash: string, interactRef: string) {
  if (!isPendingGrant(pending)) throw new Error("no pending grant");
  // Rafiki sends padded base64, RFC 9635 base64url: compare bytes, not strings.
  const want = createHash("sha256").update([nonce, pending.interact.finish, interactRef, from.authServer].join("\n")).digest();
  if (!want.equals(Buffer.from(hash, "base64"))) throw new Error("wrong hash");
  const grant = await client.grant.continue(
    { url: pending.continue.uri, accessToken: pending.continue.access_token.value },
    { interact_ref: interactRef },
  );
  if (!isFinalizedGrantWithAccessToken(grant)) throw new Error("not approved");
  // Not quoteId: a quote dies after 5 minutes (Rafiki) and consent may take longer. The provider quotes
  // this fixed debit now; if the rate got worse, the receiver gets less and `incoming` stays incomplete.
  return client.outgoingPayment.create(
    { url: from.resourceServer, accessToken: grant.access_token.value },
    { walletAddress: from.id, incomingPayment: incoming.id, debitAmount: quote.debitAmount },
  );
}
```

- **Do not pay with the `quoteId`** made before the approval, as the guides do: quotes last 5 minutes, approval may take 10. In a run the late quote got 400 "invalid quote".
- **Compare the hash as bytes.** RFC 9635 says base64url, Rafiki sends ordinary base64. The last line of what is hashed is the whole `authServer` URL. The Python SDK's `verify_interaction_hash` expects Rafiki's form unless told `encoding="base64url"`.
- A grant takes `debitAmount` or `receiveAmount`. The spec allows both; Rafiki and the SDKs refuse.
- Add `receiver: incoming.id` to `limits` when the approval is for this one payment only.
- **Without a web page to return to**: leave out `finish` and call `client.grant.continue({ url, accessToken })` every `wait` seconds.

## The same in Python

`open-payments-sdk` 1.0.0 (install it in a virtual environment). Ran against the same stand-in.

```python
import base64, hashlib, hmac, os, secrets
from pathlib import Path
from open_payments_sdk import OpenPaymentsClient
from open_payments_sdk.models.auth import InteractRef
from open_payments_sdk.models.common import Amount
from open_payments_sdk.models.resource import IncomingPaymentRequest, OutgoingPaymentRequest, QuoteRequest

client = OpenPaymentsClient(
    keyid=os.environ["OP_KEY_ID"],
    private_key=Path(os.environ["OP_PRIVATE_KEY"]).read_text(),  # the PEM text, not a path
    client_wallet_address=os.environ["OP_WALLET"],  # this SDK also takes "$wallet.example/alice"
)
src = client.wallet.get(os.environ["OP_WALLET"])
dst = client.wallet.get(os.environ["OP_RECEIVER"])

def token(url, access):
    grant = client.grants.request(url=str(url), grant_request={"access_token": {"access": [access]}})
    if grant.access_token is None:
        raise RuntimeError("no token")
    return grant.access_token.value

# 1. At the receiver's provider: what is to be paid. "100" with scale 2 is 1.00.
incoming = client.incoming_payments.create(
    url=dst.resourceServer,
    payment=IncomingPaymentRequest(walletAddress=dst.id, incomingAmount=Amount(value="100", assetCode=dst.assetCode, assetScale=dst.assetScale)),
    access_token=token(dst.authServer, {"type": "incoming-payment", "actions": ["create", "read"]}),
)
# 2. At the payer's provider: what it will cost.
quote = client.quotes.create(
    url=src.resourceServer,
    quote=QuoteRequest(walletAddress=src.id, receiver=incoming.id, method="ilp"),
    access_token=token(src.authServer, {"type": "quote", "actions": ["create"]}),
)
# 3. The payer approves on their provider's page. Keep nonce and pending until they return.
nonce = secrets.token_urlsafe(16)
pending = client.grants.request(url=str(src.authServer), grant_request={
    "access_token": {"access": [{"type": "outgoing-payment", "actions": ["create", "read"], "identifier": str(src.id),
                                 "limits": {"debitAmount": quote.debitAmount.model_dump()}}]},
    "interact": {"start": ["redirect"], "finish": {"method": "redirect", "uri": "https://shop.example/done", "nonce": nonce}},
})
print("send the payer to", pending.interact.redirect)

# 4. They come back to /done?hash=...&interact_ref=...
def finish(hash_: str, interact_ref: str):
    base = "\n".join([nonce, pending.interact.finish, interact_ref, str(src.authServer)])
    want = hashlib.sha256(base.encode()).digest()
    # Rafiki: padded base64; RFC 9635: base64url. The SDK's verify_interaction_hash needs to be told which.
    got = base64.urlsafe_b64decode(hash_.replace("+", "-").replace("/", "_").rstrip("=") + "==")
    if not hmac.compare_digest(want, got):
        raise ValueError("wrong hash")
    grant = client.grants.continue_grant(url=pending.cont.uri, access_token=pending.cont.access_token.value,
                                         interact_ref=InteractRef(interact_ref=interact_ref))
    if grant.access_token is None:
        raise RuntimeError("not approved")
    # A fixed debit, not quoteId: the quote may have expired while the payer was away.
    return client.outgoing_payments.create(
        url=src.resourceServer,
        payment=OutgoingPaymentRequest(walletAddress=src.id, incomingPayment=incoming.id, debitAmount=quote.debitAmount),
        access_token=grant.access_token.value,
    )
```

## Every month after one approval

Ran against the stand-in through three periods: tokens expired and were rotated, one answer was lost, one payment failed. Nothing was paid twice. `rotate` is that same rotation as a command of its own, added on 2026-12-26 and only typechecked.

```ts
// start | finish <return address> | pay <period>, from cron | rotate, weekly from cron | cancel. OP_STATE holds the tokens: keep it secret and backed up.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createAuthenticatedClient, isFinalizedGrantWithAccessToken, isPendingGrant } from "@interledger/open-payments";

const FILE = process.env.OP_STATE ?? "recurring.json";
const s = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { periods: {} };
const save = () => writeFileSync(FILE, JSON.stringify(s, null, 1));
const client = await createAuthenticatedClient({
  walletAddressUrl: process.env.OP_WALLET!, keyId: process.env.OP_KEY_ID!, privateKey: process.env.OP_PRIVATE_KEY!,
});
const from = await client.walletAddress.get({ url: process.env.OP_WALLET! });
const amount = { value: process.env.OP_AMOUNT ?? "500", assetCode: from.assetCode, assetScale: from.assetScale };
const [cmd, arg] = process.argv.slice(2);
const keep = (t: { value: string; manage: string; expires_in?: number }) => {
  s.token = { value: t.value, manage: t.manage, until: Date.now() + (t.expires_in ?? 1e9) * 1000 };
  save();
};
const rotate = async () => keep((await client.token.rotate({ url: s.token.manage, accessToken: s.token.value })).access_token);

if (cmd === "start") { // Rafiki counts Rn as n+1 periods: three months is R2/…/P1M, from this month on
  const month = new Date().toISOString().slice(0, 7);
  s.nonce = randomUUID();
  const p = await client.grant.request({ url: from.authServer }, {
    access_token: { access: [{ type: "outgoing-payment", actions: ["create", "read", "list"], identifier: from.id,
      limits: { debitAmount: amount, interval: process.env.OP_INTERVAL ?? `R2/${month}-01T00:00:00Z/P1M` } }] },
    interact: { start: ["redirect"], finish: { method: "redirect", uri: "https://shop.example/done", nonce: s.nonce } },
  });
  if (!isPendingGrant(p)) throw new Error("approval expected");
  s.pending = p, save();
  console.log("send the payer to", p.interact.redirect);
} else if (cmd === "finish") {
  const q = new URL(arg).searchParams, ref = q.get("interact_ref")!;
  const want = createHash("sha256").update([s.nonce, s.pending.interact.finish, ref, from.authServer].join("\n")).digest();
  if (!want.equals(Buffer.from(q.get("hash")!, "base64"))) throw new Error("wrong hash");
  const g = await client.grant.continue({ url: s.pending.continue.uri, accessToken: s.pending.continue.access_token.value }, { interact_ref: ref });
  if (!isFinalizedGrantWithAccessToken(g)) throw new Error("not approved");
  s.continue = g.continue; // needed to end the grant
  keep(g.access_token);
} else if (cmd === "cancel") { // the last period is paid, or the customer left
  await client.grant.cancel({ url: s.continue.uri, accessToken: s.continue.access_token.value });
  console.log("grant ended");
} else if (cmd === "rotate") { // keeps a grant alive between payments; never at the same time as `pay`
  await rotate();
} else if (cmd === "pay") {
  const p = (s.periods[arg] ??= {});
  if (Date.now() > s.token.until - 30_000) { // the resource server would answer 403 "Inactive Token"
    await rotate();
    console.log("token rotated");
  }
  const auth = { url: from.resourceServer, accessToken: s.token.value };
  if (p.incoming) { // an earlier run came this far: is there a payment, and did it go through?
    const page = await client.outgoingPayment.list({ ...auth, walletAddress: from.id });
    const made = page.result.find((o) => o.receiver === p.incoming);
    if (!made && page.pagination.hasNextPage) throw new Error("not on the first page: look for it by hand");
    if (made && !made.failed) { console.log("already made", arg, made.id, "sent", made.sentAmount.value); process.exit(0); }
    if (made && made.sentAmount.value !== "0") throw new Error(`failed after sending a part: look at ${made.id}`);
  }
  const to = await client.walletAddress.get({ url: process.env.OP_RECEIVER! });
  const g = await client.grant.request({ url: to.authServer }, { access_token: { access: [{ type: "incoming-payment", actions: ["create"] }] } });
  if (isPendingGrant(g) || !g.access_token) throw new Error("no token");
  const incoming = await client.incomingPayment.create({ url: to.resourceServer, accessToken: g.access_token.value }, { walletAddress: to.id });
  p.incoming = incoming.id, save(); // before paying, so that the next run can tell
  const out = await client.outgoingPayment.create(auth, { walletAddress: from.id, incomingPayment: incoming.id, debitAmount: amount });
  console.log("made", arg, out.id, "spent this period:", out.grantSpentDebitAmount?.value); // made, not yet delivered: see `failed` and `sentAmount`
}
```

- **`R3/…/P1M` (an ISO 8601 repeating interval) is four payments at Rafiki, not three**: it counts the first period plus three repeats ([source](https://github.com/interledger/rafiki/blob/v2.4.2-beta/packages/backend/src/open_payments/payment/outgoing/limits.ts), and its tests). The guides on openpayments.dev say three. Write `R2` for three, count the payments yourself, and end the grant when done (`cancel` above).
- **Tokens last about 10 minutes, so every month starts with a rotation.** An expired token can still be rotated. Rafiki deletes tokens 30 days after they expire by default, so for monthly or rarer payments run `rotate` once a week as well, at another time than `pay`: both write the state file. If the new token is lost before it is saved, the payer has to approve again.
- **There is no idempotency key.** Save the incoming payment's id before paying, and look for it before trying again, as above.
- The limit counts what leaves the payer's account, fees included. **A limit is only a ceiling: it never makes a certain amount arrive.** The code above takes the same sum each month, and less arrives after fees or at a worse rate.
- **For the same amount to arrive each month** (a subscription), change three things; ran against the stand-in, where 500 arrived and 505 left:
  1. In the grant, `limits: { receiveAmount, interval }` in the receiver's currency in place of `debitAmount`.
  2. Each month, make the incoming payment with `incomingAmount`.
  3. Then ask for a new quote for it (`{ walletAddress, receiver: incoming.id, method: "ilp" }`) and pay at once with its `quoteId`. What the payer is charged varies, and this limit does not cap it: check `quote.debitAmount` against a maximum of your own first.

- **Ending a grant**: `client.grant.cancel` needs the **continue** URI and its token, which is not the token used for paying. Keep them from the approval; without them only the payer can end it, at their provider. In a run, paying and reading both failed right after.
- **What has been spent**: `client.outgoingPayment.getGrantSpentAmounts({ url: resourceServer, accessToken })` gives the sum for the current period; `grantSpentDebitAmount` comes with each new payment.

## Split one payment (90% to a shop, 10% to a platform)

One approval, two payments; the platform never holds the shop's money. Ran against the stand-in. Different from "One payment":

1. Make an incoming payment **without** `incomingAmount` at each of the two receivers, each with a grant from its own `authServer`.
2. Ask for one outgoing-payment grant with `limits.debitAmount` = the total, and no `receiver`.
3. After the approval, create two outgoing payments with the same token, one after the other: `{ walletAddress, incomingPayment: shopIncoming.id, debitAmount: 90% }`, then the platform's with the rest (`total - shop`, in integers, so that rounding loses nothing).

If the second fails, the first is already paid: retry only the second. Each receiver gets its share less the fee.

## Has it arrived? Partial payments and refunds

- **To have an exact amount arrive**, set `incomingAmount` and pay from a quote made for it after the approval, while the grant's limit still covers what that quote debits. Paying with a fixed `debitAmount` can deliver less.
- **Creating an outgoing payment is not delivery.** It has no "completed" field, only `sentAmount` and `failed`. **`failed: true` can still mean that a part arrived.**
- **The receiver looks at the incoming payment**: `receivedAmount`, and `completed: true` once the whole `incomingAmount` is there. Rafiki never delivers more than that amount. Without an `incomingAmount` it stays open until you complete it or it expires (30 days at most), and keeps what came.
- **Clients get no webhooks**; ask again every few seconds. Webhooks go to the provider that runs the server.
- Reading an incoming payment without a token gives only `receivedAmount` at Rafiki, though spec 1.4.1 promises more.
- **No refund and no chargeback.** To give money back, the receiver makes a new payment the other way, with their own approval.

## SDK versions

| Package | Version | Follows spec |
|---|---|---|
| npm `@interledger/open-payments` | 7.4.1 (2026-11-26) | about 1.3.0 |
| PyPI `open-payments-sdk` | 1.0.0 (2026-12-04) | 1.5.1 |
| crates.io `open-payments` | 0.2.0 (2026-09-01) | about 1.3.0 |
| Go, PHP, Java | in [open-payments-sdks.md](open-payments-sdks.md) | |
| NuGet `Interledger.OpenPayments` | 1.0.1 (2026-03-19) | |
| Hex `open_payments_elixir` | 1.0.1 (2026-12-12) | |

**Go, PHP and Java**: a whole payment that ran in each, and what is wrong with them: [open-payments-sdks.md](open-payments-sdks.md). There is no official Ruby SDK.

Spec 1.4.0 added card data to grants, 1.5.0 the client's name and logo for the approval page. The official [guides](https://openpayments.dev) also cover online purchases, subscriptions with a fixed arriving amount and proving who owns a wallet address.

**A server of your own to test against**: Rafiki's local playground, [interledger.md](interledger.md).
