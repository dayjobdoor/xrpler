# Payments by AI agents: x402, MPP, AP2, ACP, and what fits the XRPL

Checked 2026-12-30 in the specifications, the npm registry and on the ledger. This field changes by the week.

## The names

| Name | What it does | Who runs it | Settles on the XRPL? |
|---|---|---|---|
| **x402** (v2) | A web server answers 402 with a price; the client pays and asks again | A [Linux Foundation project](https://github.com/x402-foundation/x402) since 2026, no longer Coinbase's own | **Yes**: XRP and issued tokens such as RLUSD, not MPTs |
| **MPP**, Machine Payments Protocol | The same idea, any payment method, also sessions | Tempo and Stripe; an individual [IETF draft](https://datatracker.ietf.org/doc/draft-ryan-httpauth-payment/), not a standard | **[Yes](https://mpp.dev/payment-methods/xrpl.md)**: `charge` in XRP, tokens and MPTs, `session` over a payment channel in XRP. By Ripple's SDK, a beta |
| **AP2** | Proves what a person allowed the agent to buy. Moves no money | Google gave it to the [FIDO Alliance](https://blog.google/products-and-platforms/platforms/google-pay/agent-payments-protocol-fido-alliance) on 2026-04-28 | Only through x402 |
| **ACP** | Checkout inside an assistant, by card | [OpenAI and Stripe](https://github.com/agentic-commerce-protocol/agentic-commerce-protocol) | No |
| Visa's and Mastercard's agent programmes | Card networks' own rules for agents | Visa, Mastercard | None found. "Mastercard pays agents in XRP" has no source |

Nothing official exists for Xahau. Interledger has [one article](https://interledger.org/blog/web-monetization-in-the-agentic-age/) on agents and no kit; neither x402 nor MPP can use Open Payments.

## Which one

| Case | Use |
|---|---|
| One payment to a known address | A plain `Payment`: 0.00001 XRP, final in some four seconds |
| Pay any web service per request | x402 |
| Hundreds of tiny payments to one party | A payment channel ([ledger.md](ledger.md)), XRP only. In RLUSD, [one Check for many x402 payments](https://xrpl-ai.org/updates): a t54 beta, opened to registered merchants and payers on 2026-10-14; its [mainnet facilitator](https://xrpl-facilitator-mainnet.t54.ai/supported) lists it as `batch-settlement` |
| From a bank-like account, no crypto | Open Payments, if both have a provider; today that is GateHub to GateHub ([open-payments.md](open-payments.md)) |

## x402 on the XRPL

- Package [`@x402/xrpl`](https://www.npmjs.com/package/@x402/xrpl) 2.35.0 (2026-12-21). **It needs `xrpl` 4, not 6.** Use 2.30.0 or later: before that, whole-number RLUSD payments [slipped past the client's spending limit](https://github.com/x402-foundation/x402/blob/main/typescript/packages/mechanisms/xrpl/CHANGELOG.md). Networks: `xrpl:0` mainnet, `xrpl:1` testnet, `xrpl:2` devnet.
- How it pays ([specification](https://github.com/x402-foundation/x402/blob/main/specs/schemes/exact/scheme_exact_xrpl.md)): the client signs an ordinary `Payment` and sends it in a header; a **facilitator** checks it, submits it and waits until it is validated. The facilitator cannot send the money elsewhere. **The payer pays the fee**, unlike on Solana. Partial payments and paths are refused.
- One payment at a time per account; for more, tickets, each locking 0.2 XRP.
- **Use different accounts for mainnet and testnet.** Their signatures carry no network id, so one made for the testnet could be replayed on the mainnet.
- **It does not promise a refund.** The guarantees end when the payment settles; getting money back depends on what the seller or an add-on built. [A study of 28 such paths](https://arxiv.org/abs/2612.17937) found refunds that failed, or went to whoever sent the request instead of the buyer, although every payment check had passed. Pay only what you can lose, or use an escrow with a `CancelAfter`.
- Only `exact` is in the package. `upto`, over a payment channel, is a draft.
- Facilitators: t54 for [mainnet](https://xrpl-facilitator-mainnet.t54.ai/supported) and [testnet](https://xrpl-facilitator-testnet.t54.ai/supported); x402.org's for the testnet only; Coinbase's has [no XRPL](https://docs.cdp.coinbase.com/x402/network-support.md).

## MPP on the XRPL

[`xrpl-mpp-sdk`](https://github.com/ripple/xrpl-mpp-sdk) 0.1.0-beta.4 (2026-10-01) wants `mppx` below 0.10 and `xrpl` 4, so it does not go with today's `mppx` (0.26 on 2026-12-30) or `xrpl` 6. For trying out, not for money.

## Before an agent gets a key

Give it an account of its own with little in it, a limit in code, and a person's approval above that limit. In xrpler every signature is approved by the user.

**Do not start an MCP server you have not checked.** It runs with your rights from the moment it starts, so approving tool calls does not protect you: [fake servers on GitHub](https://aviatrix.ai/threat-research-center/fake-mcp-servers-github-miou-beretta-crypto-stealer-2026/), posing as crypto trading tools, stole credentials before the first tool call. None is known to have aimed at the XRPL. Search rank and stars prove nothing; take a server from its project's own site, and keep seeds off that machine.

**Do not decide on a reputation score alone.** The best-known registry for agents, ERC-8004 on EVM chains, [cannot serve as a trust signal](https://arxiv.org/abs/2606.26028) as deployed: 59% to 91% of its reviewers showed coordinated fake behavior. The XRPL has no such registry. Judge by who issued a credential, and by small payments first.

**Do not rely on taking a delegation back.** Permission delegation (`DelegateSet`, XLS-75) is live on mainnet. Revoking it stops the agent's next transactions, not what it already created ([tests on a local node](https://github.com/XRPLF/XRPL-Standards/discussions/806); Ripple's security team calls it specified behavior):

| The agent created | After revocation | Can the owner stop it? |
|---|---|---|
| Payment channel | The agent's key can still sign claims that pay out | Only after the `SettleDelay` the agent chose |
| Escrow without `CancelAfter` | It still pays | No |
| Check, DEX offer | Can still be cashed or taken | Yes, with `CheckCancel` or `OfferCancel`, if in time |

So do not grant `EscrowCreate` or `PaymentChannelCreate` as if they were safer than `Payment`, and after revoking, list what is left with `account_objects`. The ledger has no spending limit for a delegate: [that is a proposal](https://github.com/XRPLF/XRPL-Standards/discussions/675).

## Reading "millions of agent payments"

A count of payments does not show adoption. From 22 to 28 December 2026, [x402 Doctor's data](https://github.com/Fizzl13/x402-doctor/tree/payments-data) has 571,502 RLUSD and USDC payments on the XRPL worth about $13,300 in all. Two receivers took 97% of the payments, each from 105 wallets, which [its October study](https://fizzl.eu/research/x402-xrpl-october-2026) reads as one group, not separate customers. Quote the value and the number of independent payers, not the count.
