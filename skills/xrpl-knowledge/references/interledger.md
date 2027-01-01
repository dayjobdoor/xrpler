# Interledger (ILP), Rafiki, Web Monetization

Checked 2026-12-25 at the Interledger Foundation's site, its repositories and the package registries.

## What it is, and what it has to do with XRP

- **ILP is a protocol, not a chain and not a coin.** It cuts a payment into small packets that providers ("connectors") pass on. Each packet has an amount, an expiry and a hash; the money moves only when the receiver shows the secret behind the hash ([RFC 27](https://github.com/interledger/rfcs/blob/main/0027-interledger-protocol-4/0027-interledger-protocol-4.md), ILPv4).
- **Holding XRP does not let anyone use it.** What a user needs is an account at a provider that speaks it. ILP does not move the money between providers either: they settle outside it, with whatever they agree on.
- **Ripple does not use it.** Two people at Ripple wrote the [paper](https://interledger.org/documents/interledger.pdf) in 2015. Since 2020 it belongs to the Interledger Foundation, which [says](https://interledger.org/faq/) it began with $100 million from a private donor, that this money came out of research at Ripple Labs, and that one board member sits on Ripple's board ([Chris Larsen](https://interledger.org/team/), Ripple's chairman), but that Ripple neither funds nor directs it and "does not use Interledger technology". Ripple Payments is another thing ([ripple.md](ripple.md)).
- **On the XRP Ledger there is no ILP feature.** Two things look related: payment channels, with which the first connectors settled in XRP, and an escrow's `Condition`, which uses the same idea of a hash and a secret.
- **There is no Interledger coin.** "We do not have a crypto token", says the FAQ. A token with that name is not theirs; CoinGecko listed none on 2026-12-25.
- The Foundation calls volatile coins "not suitable for use in Interledger-enabled payments" and backs regulated stablecoins only ([policy, 2026-07-12](https://interledger.org/policy-and-advocacy/stablecoins-low-cost-transactions/)).
- No source was found for "SWIFT uses ILP", and no link between Xahau and ILP. "ILP is a W3C standard" is false: a W3C community group worked on it, closed since 2026-06-02.

**Same name, something else**: *Rafiki by NALA* ([rafiki.com](https://www.rafiki.com/about)) is a company's payout service for Asia and Africa. The Interledger software is at [rafiki.dev](https://rafiki.dev/). *Open Payments* is also a [US register](https://www.cms.gov/priorities/key-initiatives/open-payments) of what drug makers pay doctors.

## How a payment moves, and who carries the risk

| Layer | Does |
|---|---|
| [Open Payments](https://openpayments.dev), or the older [SPSP](https://github.com/interledger/rfcs/blob/main/0009-simple-payment-setup-protocol/0009-simple-payment-setup-protocol.md) | Gives the sender the receiver's ILP address and a shared secret |
| [STREAM](https://github.com/interledger/rfcs/blob/main/0029-stream/0029-stream.md) | Cuts the amount into packets and makes each one's hash and secret from the shared secret |
| ILPv4 | Passes three kinds of packet: Prepare, Fulfill, Reject |
| ILP over HTTP (Rafiki), or BTP over WebSockets | Carries them between two neighbours |
| Settlement | Pays off what neighbours owe each other, outside ILP |

1. A **Prepare** goes from provider to provider. Each changes only the amount (its rate and fee) and makes the expiry earlier, to have time left on the way back.
2. The receiver answers with a **Fulfill**, which holds the secret. Each provider checks it against the hash and the expiry, then books the debt and passes it back.
3. A **Reject**, or no answer in time: nothing is owed for that packet.

- **Sender and receiver** risk one packet at most, and whatever they keep at their own provider.
- **The connector carries the risk**: that it pays the next one but brings the Fulfill back too late, and that a neighbour does not settle what it owes. No ledger enforces a packet. Small packets, short expiries and a credit limit for each neighbour keep the loss small.
- The 2015 paper locked the money in each ledger's escrow instead. ILPv4 [gave that up](https://github.com/interledger/rfcs/blob/main/0027-interledger-protocol-4/0027-interledger-protocol-4.md) for speed.

## Next to the Lightning Network

They look alike: a chain of hops, and a hash whose secret releases the money. ILP's hash condition is [credited to Lightning](https://github.com/interledger/rfcs/blob/main/0001-interledger-architecture/0001-interledger-architecture.md); the paper of 2015 used a signed receipt and does not cite it.

| | ILP | Lightning |
|---|---|---|
| Joins | Any two providers' books, in any currency | Bitcoin wallets and nodes |
| If a hop cheats | No ledger steps in: you lose what you trusted that neighbour with | [Bitcoin's chain enforces the lock](https://github.com/lightning/bolts/blob/master/05-onchain.md); you must be watching in time |
| Route | Each connector picks the next | The sender picks all of it, in layers each hop can only partly read |
| Money | Whatever the providers keep | Bitcoin. Other tokens through [Taproot Assets](https://github.com/lightninglabs/taproot-assets), an add-on; Tether [announced USDT](https://tether.io/news/tether-brings-usdt-to-bitcoins-lightning-network-ushering-in-a-new-era-of-unstoppable-technology/) for it in January 2025, and I could not confirm that it is in use |
| Size | One provider, no peers | Public channels only: 5,068 nodes and 2,149 BTC by [1ML](https://1ml.com/statistics) on 2026-12-25; mempool.space counted 16,229 and 3,754 BTC on 2026-08-30 |
| XRP | Not needed | Cannot carry it |

Ripple Payments is neither: a service for firms, by contract ([ripple.md](ripple.md)). ILP's plugin for Lightning has been dead since 2019.

## Is it alive? What works today

The Foundation's own [market report](https://interledger.github.io/reports/availability) (2026-08-21) lists **one** active provider, GateHub (EU, euro and dollar), with no peers: its users can pay each other only. It has not changed since. Planned there: Mexico, Colombia, Nepal, Uganda, Pakistan, the US, the UAE and others.

| Gone | Since |
|---|---|
| Stronghold | 2020-08-20 |
| Coil | 2023-03-15 |
| Uphold's payment pointers | 2023-03-15 |
| Fynbos | 2024-10-27 |
| Chimoney | 2026-05-01 |
| The Foundation's own Interledger Wallet and cards | 2026-08-19, when it [gave up consumer products](https://interledger.org/blog/strategic-shift-interledger-foundation/). ILP, Open Payments and Rafiki go on |

- **Japan**: no live provider. A developer there can use the test wallet (below).
- **XRP**: no listed wallet holds or pays XRP through Open Payments. GateHub's XRP wallet is a separate product.
- The W3C's Interledger group was [closed](https://www.w3.org/community/interledger/) on 2026-06-02. The Web Monetization draft goes on [elsewhere](https://github.com/WICG/webmonetization), in the WICG.
- **To become a provider** ([Rafiki's checklist](https://rafiki.dev/integration/requirements/overview/)): a licence for payments wherever you operate, an asset, wallet addresses, webhooks, an identity server for outgoing payments, and a peer. [Each peer](https://rafiki.dev/integration/requirements/peers/) is agreed one by one, with a way to settle, which neither ILP nor Rafiki supplies. Finding one is the hard part today.
- [Mojaloop](https://docs.mojaloop.io), used for national payment systems, borrows ILP's packets and hashes [in its interface](https://docs.mojaloop.io/technical/api/fspiop/v1.1/api-definition.html): the receiving bank's proof releases the transfer at both ends. It is not joined to an ILP network and has nothing to do with XRP. It is free software from a non-profit in the US for countries' instant payment systems, after the Gates Foundation's Level One principles. Live: Guinea's NimbaPay since [2026-07-22](https://mojaloop.io/mojaloop-foundations-open-source-technology-powers-launch-of-nimbapay-guineas-national-instant-payment-system/), launched in Liberia in [December 2025](https://mojaloop.io/central-bank-of-liberia-launches-transformational-inclusive-instant-payments-system-iips-powered-by-mojaloop), among others.

## Software: what to use and what is dead

| Name | State on 2026-12-24 |
|---|---|
| [Rafiki](https://github.com/interledger/rafiki) | v2.4.2-beta (2026-10-29); every release is a beta, and only security updates of its parts since. **Run no older one for several tenants**: it fixed a mix-up between them ([#3959](https://github.com/interledger/rafiki/pull/3959)), without an advisory. For regulated providers only, by its README. Needs Postgres, Redis and, by default, TigerBeetle. **Settles nothing itself**: XRP can be an asset in its books, but moving XRP is the operator's job |
| [Rhyza](https://github.com/interledger/rhyza) | Rafiki's successor, written anew: v1.0.0-alpha (2026-10-15), [not for production](https://docs.rhyza.dev/integration/). Expected ready by the end of June 2027 ([Foundation](https://interledger.org/grant/innovation/financial-services/faq/)). REST, MongoDB, Kafka and Redis in place of GraphQL and Postgres; no guide for moving over. The [roadmap](https://interledger.org/tech/roadmap/) had it equal to Rafiki in December 2026; no release says so. **A provider starting now for 2027 should plan on Rhyza**; whoever must run something today has only Rafiki |
| [Dassie](https://dassie.land) | Stefan Thomas's own project, not the Foundation's. A peer-to-peer ILP network, rewritten in Rust, 0.4.5 (2026-10-30; 0.4.6 is merged, not released). **Test money only.** Settles on the XRPL testnet through "hubs"; code for RLUSD on mainnet exists but is switched off. The one live case found of ILP settling on the XRPL |
| `ilp-packet`, `ilp-protocol-stream`, `@interledger/pay` on npm | Kept up as alphas, used by Rafiki |
| `ilp-connector` (2020), `ilp-plugin-xrp-paychan` (2018), `ilp-settlement-xrp` (2020), `moneyd` (2020) | Dead. They may still install and even open a channel, but nobody maintains code that holds your key, and there is no network left to join |
| `interledger-rs`, the Java connector | Dead (crates of 2019, release of 2020) |
| `@interledger/rafiki` on npm | An old experiment of 2019, not Rafiki |

**To take small XRP payments today**, ILP is not the way: use x402 on the XRPL ([agents.md](agents.md)) or an XRPL payment channel ([ledger.md](ledger.md)).

## Trying Rafiki on your own machine

[Its playground](https://rafiki.dev/integration/playground/overview/) starts two pretend providers that can pay each other. Needs Git, Docker, Node 24, pnpm and several GB of disk; the steps below are its docs' and were not run here.

```sh
git clone --recurse-submodules https://github.com/interledger/rafiki.git && cd rafiki
nvm install && nvm use && corepack enable && pnpm i
pnpm localenv:compose up        # or localenv:compose:psql up, without TigerBeetle; stop with "down --volumes"
```

| | Cloud Nine Wallet | Happy Life Bank |
|---|---|---|
| User pages | 3030 | 3031 |
| Open Payments, its auth server | 3000, 3006 | 4000, 4006 |
| Admin GraphQL, admin pages | 3001, 3010 | 4001, 4010 |

- **Rhyza** has a playground too ([docs](https://docs.rhyza.dev/testlocal/)): `pnpm docker up` in its repository, with Docker and pnpm. An alpha, and by its docs not for production by firms without a licence.
- **Rates** come from the operator's own service (`EXCHANGE_RATES_URL`), with 1% `SLIPPAGE` by default. **Fees** are set per asset: a fixed part and basis points. With a fixed debit the fee comes out of what arrives; with a fixed arriving amount it is added on top.
- **Names for KYC**: free text the sender's provider attaches, which the receiver's can look at before it accepts.

## Addresses, rates and errors inside ILP

- **An ILP address** ([RFC 15](https://github.com/interledger/rfcs/blob/main/0015-ilp-addresses/0015-ilp-addresses.md)) tells connectors where a packet goes, such as `g.provider.alice`. Users never type one. `g.` is the live network, `test.` test networks, `private.` closed ones, `peer.` only the direct neighbour. Nobody hands out `g.` addresses.
- **Nobody sets one rate.** Each connector takes its rate and fee by passing on less. STREAM ([RFC 29](https://github.com/interledger/rfcs/blob/main/0029-stream/0029-stream.md)) measures what arrives, and each packet names the least the receiver may accept: a worse rate means the packet is refused and that money stays.
- **Codes of a refused packet** ([RFC 27](https://github.com/interledger/rfcs/blob/main/0027-interledger-protocol-4/0027-interledger-protocol-4.md)): `F` is final, `T` may work later, `R` ran out of time or amount on the way. Often met: F02 no route, F04 too little arrived (rate), F08 amount above what a connector forwards, T04 the connector lacks funds, T05 too many packets, R00 timed out.
- **STREAM next to TCP** (its RFC names QUIC as the model): the two ends get an ILP address and a **shared secret** beforehand, over HTTPS, so there is no handshake. Many streams share a connection, each with limits on money (`StreamMaxMoney`) and data. Every packet is encrypted with AES-256-GCM: the key is HMAC-SHA256 of the shared secret and `"ilp_stream_encryption"`, and the 12-byte nonce is **random**, not made from the packet's number. The receiver's proof is computed too: `fulfillment = HMAC(HMAC(secret, "ilp_stream_fulfillment"), encrypted data)`, and the packet's condition is its SHA-256. What TCP does by sending lost bytes again, STREAM does for data only; money in a refused packet simply was not sent.
- STREAM receipts (RFC 39) have been deprecated since 2026-03-11.

## Grants

On 2026-12-25 one was open: the [call for papers](https://interledger.org/grant/call-for-papers/), $5,000 a paper, until 2027-01-17 23:59 in New York. The [grant for financial institutions](https://interledger.org/grant/innovation/financial-services/) (up to $350,000, needs Rhyza) closed on 12-11, NextGen for universities on 12-14. Grant for the Web and the small local grants are "expected to reopen in 2027". Look at the page before you answer.

**Interledger Summit**: the last was in Mexico City on 5 and 6 November 2025. No sign of one in 2026 was found, and none is announced for 2027 ([its page](https://interledger.org/summit/), 2026-12-25). The next event is a builders' evening in Medellín on 2027-01-28 ([events](https://interledger.org/events/)).

## Wallet addresses and `$` pointers

- `$wallet.example/alice` means `https://wallet.example/alice`; `$wallet.example` means `https://wallet.example/.well-known/pay` ([rule](https://paymentpointers.org/)). The current word is **wallet address**, written as the `https://` form.
- It is no XRP address and works on no exchange. PayString (`alice$wallet.example`, `$` in the middle) was something else again.
- A test wallet: sign up at `https://wallet.interledger-test.dev`. `https://ilp.interledger-test.dev/…` only serves the addresses.
- Look at one: `curl -H 'Accept: application/json' https://ilp.interledger-test.dev/alice` gives its currency, `authServer` and `resourceServer`. Code with it: [open-payments.md](open-payments.md).

## Open Payments

The API with which an app asks a user's provider to pay, after the user approves. Everything on it, with code that ran (one payment in TypeScript and Python, monthly payments, splitting) and its errors: [open-payments.md](open-payments.md).

## Web Monetization

```html
<link rel="monetization" href="https://wallet.example/alice">
```

- `<meta name="monetization">` and `document.monetization` are the old form and **do nothing now**. Today the `<link>` fires a `monetization` event with `amountSent`. Use the `https://` form in `href`.
- **No browser has it built in.** A visitor needs the Foundation's [extension](https://github.com/interledger/web-monetization-extension) (Chrome, Edge, Firefox, Safari) and a funded wallet. The extension still gets releases (1.6.0, 2026-11-23), though the Foundation has planned no new features of its own since 2026-08-20.
- Expect almost no income: Firefox's store counts some 19 daily users, and the visitor's wallet must be able to reach yours, which today means GateHub to GateHub.
- The [specification](https://webmonetization.org/specification/) is a community draft, not a W3C standard.
- Beside x402: the Foundation [says](https://interledger.org/blog/web-monetization-in-the-agentic-age/) they do not compete. With x402 the site names a price; here the visitor decides what to give.
- **Banner, widget, link generator**: the [Publisher Tools](https://github.com/interledger/publisher-tools), now left to the community.
- **WordPress**: the Foundation's [plugin](https://github.com/interledger/web-monetization-wordpress-plugin) (1.0.2, some ten sites use it). Coil's old plugin was closed on wordpress.org for a security issue: remove it. No official plugin was found for WooCommerce or Shopify, for Open Payments either.
