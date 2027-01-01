# How the XRPL agrees, and how safe that is

Checked 2026-12-24. Code facts are from xrpld 3.5.0. The numbers assume today's default list of 35 validators; `xrpl_validators` has the current list, its quorum and each vote.

## In short

- No mining and no staking. A server trusts a list of validators (its UNL) and counts a ledger as final when 80% of them validated it. Final means final: there is no waiting for more blocks.
- When too few agree, the ledger **stops** instead of splitting. It chooses safety over staying up.
- That rests on servers trusting nearly the same list. Publishers of that list, Ripple and the XRP Ledger Foundation, therefore matter more than the count of validators.

## The numbers people mix up

| Question | Rule | With 35 validators |
|---|---|---|
| Make a ledger final (the quorum) | [`calculateQuorum`](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/app/misc/detail/ValidatorList.cpp): 80%, rounded up | **28** |
| Turn on an amendment | More than 80%, held for two weeks | **29** (fewer while validators are on the Negative UNL) |
| Stop the ledger | Fewer than the quorum answer | 8 or more of the 35 gone at once |
| Lowest quorum when validators drop out slowly | The [Negative UNL](https://xrpl.org/docs/concepts/consensus-protocol/negative-unl) takes out up to 25%, [rounded up](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/app/misc/NegativeUNLVote.cpp); the quorum never goes below 60% of the full list | 21 with 9 taken out |
| Keep a transaction in the proposal | [50, 65, 70, then 95%](https://github.com/XRPLF/xrpld/blob/3.5.0/include/xrpl/consensus/ConsensusParms.h) as a round drags on | |

A server that cannot get enough published lists, because they expired or their sites are gone, sets its quorum out of reach and calls nothing final (`calculateQuorum`). Lists carry an expiry date; `xrpl_validators` shows it.

## What the 2018 paper proves

[Chase and MacBrough, 2018](https://arxiv.org/abs/1802.07242), of Ripple Research, is the analysis the code relies on: `calculateQuorum` quotes its Theorem 8 as the reason for 80%. It is a preprint with one version, funded by Ripple.

**Safety (Theorem 8).** No fork if, *for every pair of servers in the network*, the validators they share number more than `nj/2 + ni − qi + t`: half the one list, plus what the other's quorum may miss, plus the validators that lie. Two servers that match are not protected from a third whose list is off.

For two lists of 35 with a quorum of 28, that is more than 24.5 + t:

| Lying validators (t) | Must be shared | May differ in each list | Shared to stop a conflict at *one* ledger number only (Proposition 4) |
|---|---|---|---|
| 0 | 25 | 10 | 15 |
| 1 | 26 | 9 | 16 |
| 3 | 28 | 7 | 18 |
| 5 | 30 | 5 | 20 |
| 7 (the most the paper allows, 20%) | **32** (91%) | 3 | 22 |

- So "30 shared" is safe with up to 5 liars and not proven safe with 6 or 7. "Not proven safe" is not "will fork": the condition is enough, not shown to be necessary, and the authors leave a finer one open.
- "About 90%" is the last row. Older figures are superseded: 20% in the [2014 whitepaper](https://ripple.com/files/ripple_consensus_whitepaper.pdf), and about 40%, which holds only if a validator cannot tell two servers different things, and only at one ledger number.

**Progress (Example 9, Theorem 11).** With two lists the network can get stuck even at 99% overlap and with nobody at fault. With one shared list it cannot stay stuck, once messages arrive quickly enough and nobody is faulty. This is why the default is one agreed list, and why "just pick your own validators" is bad advice. **Adding your own validator to the shared list is fine**: the paper calls such a server a leaf and covers any number of them. xrpld does it by itself, as a validator always trusts its own key.

**What it does not prove**: progress while a validator is faulty, anything about who should be on the list, or today's code line by line.

## Where today's xrpld differs from the paper

- 35 validators, not 5; the Negative UNL came in 2021.
- The proof needs a validator never to go back to an older ledger number. The code enforces that for 10 minutes only (`validationSetExpires`), so a longer stall is outside the proof. The one of 2025 lasted 64 minutes and did not fork.
- Since [2.5.0](https://xrpl.org/blog/2025/rippled-2.5.0) a round ends early when votes no longer move, and is given up after 10 times the length of the one before, at least 15 seconds and at most 120.
- [Cobalt](https://arxiv.org/abs/1802.07240), the successor the paper announces (60% overlap), **is not in xrpld**, and no XLS proposes another algorithm. xrpl.org says [research is ongoing](https://xrpl.org/docs/concepts/consensus-protocol/consensus-protections). [XLS-45](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0045-prepublish-validator-lists) lets a new list start everywhere at the same time.

## Later research

| Who | Shown | Under which conditions |
|---|---|---|
| [Amores-Sesar, Cachin, Mićić](https://arxiv.org/abs/2011.14816), Bern, 2020 | A fork, and a standstill, in a model of version 1.4.0 | Fork: two lists that share 60%, one liar in seven. Standstill: one shared list and one liar. The authors call them [theoretical](https://cryptobern.github.io/noconsensusripple/). Neither contradicts Theorem 8 or 11 |
| [ByzzFuzz](https://doi.org/10.1145/3586053), 2023 | Automated tests of rippled 1.7.2 found that fork again, and a new way to stall | The stall was fixed in 1.10.0; the fork needs too little overlap |
| Formal proof | None published for consensus. [Common Prefix](https://www.commonprefix.com) works on arithmetic, vaults and lending first | |

So "proven safe" without the conditions is wrong, and so is "proven broken": forks need lists that differ, standstills do not. Name both sides when asked.

## Beside other chains

| | Final when | You trust | When it goes wrong |
|---|---|---|---|
| XRPL | 80% of the list validated it, 3 to 5 seconds | A named list, nearly the same for all | Stops |
| [Stellar](https://developers.stellar.org/docs/learn/fundamentals/stellar-consensus-protocol) | The server's quorum agreed, seconds | A set each server picks for itself | Stops: [67 minutes](https://stellar.org/blog/developers/may-15th-network-halt) on 2019-05-15, by its own report |
| [Ethereum](https://ethereum.org/en/developers/docs/consensus-mechanisms/pos/) | Two thirds of the stake voted in two rounds, about 13 minutes | That less than a third of the stake attacks | Goes on without finality; undoing a final block burns at least a third of all stake |
| [Bitcoin](https://bitcoin.org/bitcoin.pdf) | Never fully; each block makes a reversal less likely | That most of the computing power is honest | Splits for a while; the chain with more work wins |

## Is this transaction final, without trusting one server?

`submit` answering `tesSUCCESS` is not final. `"validated": true` is, but it is that server's word. From strongest to easiest:

1. **Run your own xrpld.** It checks the validators' signatures itself. You trust the publishers of the list.
2. **An XPOP** ([XLS-41](https://github.com/XRPLF/XRPL-Standards/tree/master/XLS-0041-xpop)): one file with the signed list, a quorum of signed validations and the path from the ledger's hash to the transaction. It is checked offline, with the same trust. Xahau's `Import` uses it.
3. **Ask servers of different operators**, such as `https://xrplcluster.com/` and `https://s1.ripple.com:51234/`, for the transaction and for its ledger. The same `ledger_hash` for the same `ledger_index` pins everything in it. You trust that they do not collude. "Not found" proves nothing on a server with short history.

## What has happened

- **2025-02-04: no new ledger for 64 minutes.** Ledger 93927174 closed at 21:54:21 UTC and 93927175 at 22:58:20, by the ledger itself; some press gives 10:58 am, which is wrong. A consensus round did not end ([pull request 5277](https://github.com/XRPLF/xrpld/pull/5277)). It stopped rather than forked. Earlier stops, in 2021 and 2024, are in [history.md](history.md).

## Common questions

- **"Can Ripple reverse a payment or freeze my XRP?"** No. It runs 1 of 35 validators, and no transaction type freezes XRP. Issuers can freeze their own tokens.
- **"Is it centralized?"** Give the facts for both sides: 35 known operators and two list publishers decide in practice; any operator may choose another list, but one that differs by more than a few validators risks a split.
- **"51% attack?"** There is no hash power or stake to buy. The equivalent is 80% of the trusted validators colluding to approve a false ledger; about 20% refusing is enough to halt it.
- **"Are validators paid?"** [No](https://xrpl.org/blog/2026/xrpl-validators-who-runs-the-xrp-ledger). Fees are burned.
