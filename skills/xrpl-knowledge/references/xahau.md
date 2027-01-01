# Xahau: who runs it, how it is governed, what is on it

Checked 2026-12-24 on the ledger (`https://xahau.network/`, about ledger 28,034,000) unless a link says otherwise. How it differs technically from the XRPL is in [SKILL.md](../SKILL.md).

Evernode, which is being shut down, and EVR: [evernode.md](evernode.md).

## Who runs it

- **There is no "Xahau Foundation"**, no shared treasury and no company that owns it ([whitepaper](https://xahau.network/docs/resources/whitepaper)).
- [InFTF](https://payments.inftf.org/about) (INFTF MTÜ, an Estonian non-profit association) calls itself XAH's "de facto steward" and publishes the recommended validator list, `vl.xahau.org`: 19 validators. Wietse Wind of XRPL Labs is one of its three board members.
- The whitepaper's "XRPL Foundation (now INFTF)", given 328 million XAH, was the old Estonian body. Today's French XRP Ledger Foundation has no seat and no list here.

## Governance

- 20 seats in a hook on the genesis account `rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh`; nine are filled, and three of those are tables with members of their own. A name below means that the owner's `xahau.toml` lists the account; no public proof was found for the others:

| Seat | Account | Who |
|---|---|---|
| 0 | `rD74dUPRFNfgnY2NzrxxYRXN4BrfGSN6Mv` | XRPL Labs |
| 1 | `rN7XCq12KBvBLKad3wWsVUwmb3dNx1fx3e` | not confirmed |
| 2 | `ra7MQw7YoMjUw6thxmSGE6jpAEY3LTHxev` | Evernode |
| 3 | `rfMB6RCNdWSB6TJXYwCEU5HvDC2eArJp8h` | not confirmed |
| 4 | `r4FF5jjJMS2XqWDyTYStWrgARsj3FjaJ2J` | not confirmed |
| 5 | `rwyypATD1dQxDbdQjMvrqnsHr2cQw5rjMh` | a table of 2 |
| 6 | `r4FRPZbLnyuVeGiSi1Ap6uaaPvPXYZh1XN` | a table of 8 |
| 8 | `rHsh4MNWJKXN2YGtSf95aEzFYzMqwGiBve` | a table of 2, Bitrue one of them |
| 9 | `rGWxXSkbHDfaPPE9kByNX2jWrCtX93DHLf` | Cbot Labs |

- **Seven of the nine change a seat; a hook or the reward rate takes all nine** ([rules](https://xahau.network/docs/features/governance-game/)). For a seat the rule says 80%, but [the hook](https://github.com/Xahau/xahaud/blob/2026.12.7-release%2B4453/hook/genesis/govern.c) rounds it down. A table that holds a seat needs 51% of its own members, also rounded down, at least two, to cast its one vote.
- A vote is an `Invoke` to the genesis account with the parameters `T` (`RR` for the rate, `RD` for the delay, `S` or `H` and a number) and `V`, the new value; `L` says which table. For `RR` and `RD`, `V` is an XFL, the hooks' own 8-byte number (not a double), lowest byte first. A stake in XAH gives no vote. The rate is 1/300 for each claim (0.33%) and the delay 2,600,000 seconds, as at the start; the hook does not check a new value for sense.
- **The table answers who and how many; do not decode the hook's state by hand.** To see whether anything changed, call `account_namespace` for the genesis account with `namespace_id` of 64 zeros and compare: key `…4D43` (number of seats) was `09`, `…5252` (rate) `55554025A6D7CB53`, `…5244` (delay) `00806AACAF3C0956`. The same values mean that nothing changed.
- 84 amendments were enabled, 21 of them in 2026. A server older than 2026.10.13 has been blocked since 2026-11-09, and from that release a blocked server stops.
- A draft pull request, "HotPatch", would let validators vote fixes into running servers. It is a draft that has never been built.

## XAH

- About 661 million exist: some 288 million circulate, 340 million are time-locked by two holders (below), the rest is in escrow or lost. No cap: a holder who claims every 30 days gets about 4% **a year**, and all of 2026 added 3.2% to the supply. The site's "monthly accruing 4%" is wrong. `xrpl_supply` with `network: xahau:mainnet` has today's figures.
- The "treasury" in supply figures is no common fund. It is the launch shares that [XRPL Labs and InFTF locked](https://xahau-treasury.xrpl-labs.com/) in two accounts no key can sign for; only their hook pays out, at most once per 324,000 ledgers (about 15 days), to a fixed account. InFTF: `rBiGVAULtVEc2yMnop587w5pgiZ7EWAyUj`, 234.8 million, up to 5 million at a time. XRPL Labs: `rLockEDUP1tGp3cEfajBZ9R4hCg346Bsp6`, 104.8 million, up to 1 million. Their balance rewards go to the same fixed accounts. `xrpl_account` with `network: xahau:mainnet` shows both now.
- It trades thinly: Bitrue is the only central exchange on CoinGecko, with about 6,000 dollars in a day by [Bitrue's own count](https://openapi.bitrue.com/api/v1/ticker/24hr?symbol=XAHUSDT) on 2026-12-24, and 917 by CoinGecko's. A large order moves the price. In Japan no registered exchange lists it.
- "XAH" on the XRPL, from GateHub's `rswh1fvyLqHizBS2awu1vs6QcmwTBd9qiv`, is GateHub's IOU, not XAH.

## Tokens: one address, two ledgers

**No AMM yet.** The code is in xahaud but cannot be voted on. Work on it goes on: [#952](https://github.com/Xahau/xahaud/pull/952) brought the XRPL's later AMM fixes to the development branch on 2026-12-22. No date.

The same issuer and code on the XRPL and on Xahau are two tokens with two balances.

| Token | On Xahau | On the XRPL |
|---|---|---|
| EVR | `rEvernodee8dJLaFsujS6q1EiXvZYmHXr8`: Evernode's own ([evernode.org](https://www.evernode.org/)); the issuer is blackholed | That address has issued nothing. GateHub's IOU is `ra9g3LAJm9xJu8Awe7oWzR6VXFB1mpFtSe`; any other "EVR" there is a fake |
| EURQ | `rDk1xiArDMjDqnrR2yWypwQAKg4mKnQYvs` ([Quantoz](https://www.quantoz.com/products/eurq-usdq)) | Same issuer, separate balance |
| EURGH | `rDdaSjBbgCGQQsGRSfMidBMyHbPoeE5KQR` ([GateHub](https://gatehub.net/blog/gatehub-partners-with-dinaro-to-launch-gatehub-euro-eurgh)) | Same issuer, separate balance |
| XRP | GateHub's IOU, not XRP | The native coin |

Payments to Ethiopia by TerraPay and Quantoz settle on Xahau, by [TerraPay](https://www.terrapay.com/media/terrapay-launches-cross-border-blockchain-remittances-to-ethiopia/) (2026-05-06).

JavaScript hooks are "in alpha development" ([roadmap](https://xahau.network/roadmap/)); their test network runs a build of 2024. The roadmap can lag: it listed features as pending that the ledger has enabled.

## Using it: rewards, reserves, deleting

- **Claim every 30 days (2,600,000 seconds), not later.** A claim pays about 0.33% of the average balance since the last one, however long that was ([reward.c](https://github.com/Xahau/xahaud/blob/dev/hook/genesis/reward.c)). Claiming after 60 days pays what 30 days would: half is lost.
- Send [`ClaimReward`](https://xahau.network/docs/protocol-reference/transactions/transaction-types/claimreward/) with `Issuer` `rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh`. The first only opts in and pays nothing. Too early is refused. `Flags: 1` opts out. `xrpl_account` shows the date and an estimate. Each claim also mints a twentieth of the reward for every governance seat that validates.
- **An account cannot be deleted** (`DeletableAccounts` is not enabled, whatever the docs say): its 1 XAH reserve stays. Objects cost 0.2 XAH each, the fee is 10 drops, plus 1 drop per byte of memos and hook parameters, plus what hooks add.
- An [Import](https://github.com/Xahau/xahaud/blob/release/src/xrpld/app/tx/detail/Import.cpp) from the XRPL opens an account and credits none of the XRP burned. Unless the first one is signed with the master key, the master key starts disabled.
- An escrow you did not ask for can be refused by its recipient since 2026-11-09 (`EscrowCancel`); on the XRPL it cannot.
- Buying: [Xahau's page](https://xahau.network/ecosystem/) names GateHub and Bitrue. On 2027-01-01 Bitrue took deposits and withdrawals of XAH again, by [its own API](https://openapi.bitrue.com/api/v1/exchangeInfo) (`enableWithdraw`); **on 2026-12-24 both were switched off** while XAH still traded, so coins bought then could not leave. EVR stays halted, deposits and withdrawals off. Look again before buying, and withdraw a small sum first, to a wallet that shows Xahau.
- Wallets on that page: Xaman, D'CENT, GemWallet, Ledger, Xyra. Explorers: xahauexplorer.com, xahscan.com, xahauwin.com, explorer.xahau.network.
- **How much it is used**, estimated on 2026-12-24 from 60 to 80 ledgers spread over each day, without the validators' own `Entropy` entries. Give these figures rather than measure again, unless asked for today's:

  | Day (UTC, from about 16:00) | Transactions a day, about |
  |---|---|
  | 2026-12-10 | 1.5 million |
  | 2026-12-17 | 1.9 million |
  | 2026-12-22, the attack on Evernode begins | 1.1 million |
  | 2026-12-23 | 0.5 million |

  Most of it was **machines, not people**: in the samples of 12-11 and 12-18, at least 56% touched Evernode's own accounts or EVR, and much of the rest was tokens made and burned in the way its hosts do. With Evernode closing, expect it to stay low. Every hook seen running in a small sample was Evernode's.

## Writing a hook

1. `npm i -g @xahau/hooks-cli` (3.0.0, 2026-10-20), `hooks-cli init c my-hook`, `hooks-cli compile-c contracts build`. It compiles on your machine. `@transia/hooks-toolkit` and `c2wasm-cli` are the old names. In the browser: `builder.xahau.network`.
2. Test XAH: open `https://xahau-test.net`, or [POST](https://xahau.network/docs/features/faucet-and-explorer/) `{"destination":"r…"}` to `https://xahau-test.net/accounts`; 1,000 test XAH each time. `hooks-cli init` already makes a funded account and puts its seed in `.env`. In pi, `/xrp fund` does it for the session's wallet on Xahau testnet. Explorer: test.xahauexplorer.com. Deploy with `SetHook`: `CreateCode`, `HookOn`, `HookNamespace`, `HookApiVersion` 0. `hooks-cli debug` streams traces.
3. [`HookOn`](https://xahau.network/docs/hooks/concepts/hookon-field/) is 64 hex digits, and **a 0 bit means "fire"**, except for SetHook, where 1 does. All zeros fires on everything else. Payment alone is `FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFBFFFFE`. Compute others with `calculateHookOn` of `xahau`; a type listed twice cancels itself. Live on mainnet too: `HookOnIncoming` and `HookOnOutgoing`, both together and different, in place of `HookOn`; and `HookCanEmit`, the types the hook may send. Leave it out and it may send any.
4. New on mainnet, read from the ledger on 2026-12-24: **random numbers** for hooks (`dice`, `util_random`; since [2026.10.13](https://github.com/Xahau/xahaud/releases/tag/2026.10.13-release%2B4119)), price oracles, deep freeze, clawback, rewards for issued tokens (`IOURewardClaim`), and small web pages kept in an account (`PWALoader`). **Testnet is ahead of mainnet**: it has NamedHooks, which mainnet does not. Check each feature with `xrpl_definitions` before relying on it.
5. Limits: 10 hooks an account, 65,535 bytes each, 16 parameters, 255 emitted transactions. Creating costs 500 drops a byte, running 1 drop an instruction in the worst case ([fees](https://xahau.network/docs/hooks/concepts/hook-fees/)). Price both with `xrpl_simulate`.

   The smallest hook, compiled with hooks-cli 3.0.0 and priced with `xrpl_simulate` on 2026-12-24 (169 bytes, 84,510 drops); it was not installed:

   ```c
   #include "hookapi.h"
   int64_t hook(uint32_t reserved) {
       _g(1, 1); // every hook needs a guard; a loop needs its own
       TRACESTR("called");
       accept(SBUF("ok"), 0); // rollback(...) refuses the transaction
       return 0;
   }
   ```

6. **Reserve**: 0.2 XAH for each hook, each parameter and each grant, and for each state entry (more when `HookStateScale` is raised, up to 16 × 256 bytes).
7. A hook cannot run out of fee half way: the worst case is charged before it runs. A hook that its own account pays for (weak execution, Cron) is **skipped without an error** when the account lacks `asfTshCollect` or the money.

A hook has full say over the account it sits on: read its code before installing someone else's.

## Recurring payments: Cron

A hook with the `hsfCOLLECT` flag, `AccountSet` with `asfTshCollect` (11), then `CronSet`. At each time the hook runs and emits the payment. By [the code](https://github.com/Xahau/xahaud/blob/2026.12.7-release%2B4453/src/xrpld/app/tx/detail/CronSet.cpp), which differs from the docs twice:

- **`StartTime` is required** (0 means now, at most 365 days ahead), though the docs call it optional.
- **It runs `RepeatCount` + 1 times**, not `RepeatCount`. Twelve monthly payments are `RepeatCount` 11. The most is 256.
- `DelaySeconds` is at most 365 days and goes with `RepeatCount`; leave both out for a single run. The fee for all runs is paid at the start.
- One Cron per account: a new `CronSet` replaces the old, `Flags: 1` deletes it.

## URITokens and Remit

- A URIToken is Xahau's NFT. Its id is made from issuer and URI, so one issuer cannot mint the same URI twice. **It has no royalty.** Each locks 0.2 XAH.
- `Remit` sends up to 32 amounts and 32 URITokens at once, also to an account that does not exist yet: **the sender pays the receiver's reserves** (1 XAH for a new account, 0.2 for each object).
