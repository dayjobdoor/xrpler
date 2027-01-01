# Evernode: being shut down, how it works, what to do now

Checked on Xahau on 2026-12-24; votes and the registry's balance again on 2027-01-01 at 08:18 UTC (ledger 28,186,348). Evernode's newest post found is the one below; its own feed could not be read, only news about it. **Look for a newer post and read the balance again before you answer.**

Evernode is a market on Xahau where people rent out servers for EVR. It is not Evernorth, a company that holds XRP.

## Now: "Evernode is shutting down and relaunching"

Evernode's own words, [2026-12-23 at 23:30 UTC](https://x.com/EvernodeXRPL/status/2135880829968748544) (also reported by [Cointelegraph](https://cointelegraph.com/news/evernode-to-shut-down-and-relaunch-after-hack-warns-against-buying-evr)):

- **"Do not buy EVR"**, on any exchange, on the XRP Ledger or on Xahau. "The current iteration of Evernode is too compromised to save."
- It will relaunch with new code, new hooks and **a new token**, based on a snapshot from before the first attack. Only an EVR balance from before then "has any potential long term value". No date, and no rules on who is eligible, were out. "Making exploited hosts whole in terms of EVR and registrations lost will be a priority": an aim, not yet a promise of an amount.
- **"There is no claim site, swap or migration now. Treat any offer of one as a scam."**
- The attack is not over. The hooks cannot be paused; only a vote of the hosts can change them, and that takes more than five days.
- **The votes start again from zero about every hour** (at :33 UTC on 12-24), and so does the count of voters. Compare whole hours only, never two readings inside them. For `piloted_mode`, the hours that ended on 12-24 at 14:33, 17:33, 19:33 and 20:33 UTC closed with 6 votes of 141 voters, 28 of 186, 41 of 212 and 43 of 214: from 4% to 20%. The attacker's `everdrain` got one vote, at 22:53 UTC on 12-23, and none since; its old "1" stays in the state until someone votes for it.
- **From 20:46 to 23:16 UTC on 12-24 the ledger counted no vote at all**, though about 54 hosts an hour still sent one for `piloted_mode`. The hook counts only hosts it has marked as reputed, and in those hours no heartbeat came from a host with that mark. While that lasts neither proposal gains votes. Why the hosts lost the mark is not known, and nothing by Evernode about it was found. **Still so at 08:18 UTC on 2027-01-01**: the last vote counted for `piloted_mode` is the 43rd, of 12-24 20:15:30 UTC.
- **"Rejected" does not mean voted down.** News sites wrote on 12-24 that `everdrain` was listed as "rejected". [That list](https://api.evernode.network/governance) says the same of `piloted_mode`: it is the [value 0](https://github.com/EvernodeXRPL/evernode-js-client/blob/main/src/evernode-common.js) a proposal starts with and keeps until it has more than 66%. Both are still open. Its vote counts can differ from the ledger's (46 where the ledger held 43): go by the ledger.
- **To pass, a proposal needs more than 66% of the voters in every hour for five days on end**; an hour below that starts the five days again ([the hook's source](https://github.com/EvernodeXRPL/evernode-hook/blob/main/evernode-heartbeat-hook/src/heartbeat.c), as published in December 2024; the settings are read from the ledger). With 186 voters that is 123 votes. Neither was near it, but this can change: read it again (below) rather than call either one decided.
- It asked Bitrue to suspend EVR trading and GateHub to suspend its EVR IOU. By [TokenPost](https://www.tokenpost.com/news/technology/84498) (about 2026-12-31) it has also reported the attack through Australia's ReportCyber, repeats that no claim, exchange or migration service exists, and prepares a full analysis; its own post was not read.
- One Xahau, which runs EVR liquidity pools, [says](https://x.com/One_Xahau/status/2135910027613602249) they stay frozen until the relaunch, and that LP tokens go on earning rewards other than EVR. That is its own statement, not Evernode's. Its site is `onexah.io`, as linked from the [@One_Xahau](https://x.com/One_Xahau) profile (seen 2026-12-24).
- **Never give the user a site address that is not on this page or on the project's own profile.** Say you could not confirm one instead: fake sites follow an incident like this.

To read such a post without an X account: `curl -s https://api.fxtwitter.com/2/status/<number>` gives the whole text of an article; newer posts are on [@EvernodeXRPL](https://x.com/EvernodeXRPL).

### What to tell people

| Who | Say |
|---|---|
| Holds EVR | Evernode says not to buy more. What was held before the attack is to count for the relaunch; nothing has to be done now. Never enter a secret key anywhere to "claim". |
| Ran a host | Treat every key that was on the machine as stolen, also if the machine is off now. Move the money, on the XRPL too, to an account whose key was never on a server. **Evernode asks hosts still under their owner's control to stay online and vote**: when honest hosts leave, the attacker's proposal passes more easily. (Its [post of 21:41 UTC](https://x.com/EvernodeXRPL/status/2135853361379565730), two hours earlier, said to shut hosts down; the later one replaces it.) Vote for `piloted_mode`, never for `everdrain`; take the command from Evernode's post, not from anyone else. Keep logs. Report to the police and at [xahau.org/fraud-report](https://xahau.org/fraud-report). |
| Wants to start a host, or to deploy on mainnet | Do not: this network is to be closed. The testnet still serves for learning. |

## What happened: two attacks

**1. Keys stolen from hosts (2026-12-22 and 23).** By Evernode's [post of 05:25 UTC](https://x.com/EvernodeXRPL/status/2135607661475582132): a renter's hostile Docker image read the private keys kept on the server.

- About two thousand accounts (2,049) paid the attacker 210,460 EVR and 592,647 XAH, about US$38,000 in all. 530,000 of the XAH came from one host.
- 335 hosts were deregistered to take their 250 EVR refund.

**2. The registry was drained.** The registry account holds the hosts' deposits. By Evernode, it paid out about **2.68 million EVR that it should not have paid** between 17:57 and 21:55 UTC on 12-23.

- By the ledger it held 5,918,522 EVR before the attack and 3,053,922 at 01:00 UTC on 12-24. At 01:32 it began to move again: 598 refunds went to 536 accounts in minutes, and new registrations put part of it back. It stood at 2,921,107, then 2,730,082 (02:35), then 2,847,892 (02:37 to 03:29), 2,790,472 (03:41), 2,761,987 (04:39) and 2,734,762 (07:39 to 08:18). Refunds (which lower it) then grew rare: 20 in the 08 o'clock hour, 10, 5, 2 in the 11 o'clock hour. It stood near 2,730,802 through the afternoon. **From 18:31 to 18:45 UTC it paid out again: 136,993 EVR in 309 payments**, of which 261 accounts got 493 EVR each as a "rebate". Who ran them, and whether any of it was owed, is not known. At 23:18 it held 2,602,269; only 30 EVR had left since 18:45. A pause is not an end: there were pauses before too. **It paid out again after that**: 1,965,211 on 12-26 at 13:46, 1,818,689 on 12-28, 1,619,024 on 12-29 and 1,614,094 on 2027-01-01 at 08:18, almost a million less than on 12-25. To whom and why was not looked up. The fall from before the attack is now 4.30 million EVR. That is not Evernode's 2.68 million, which covers only its four hours and only what should not have been paid: do not say that the two match. **It goes up and down: one reading, or three quiet hours, does not mean that it is over**: the fault in the hook is still there. Read `rmv53yu8Wid6kj6AC6NvmiwSXNxRa8vTH` with `xrpl_account` and give the time. Compare that balance with the figures here and answer; do not page through its transactions, there are thousands a day.
- Much of the money passed through `r9ZfUsZxVLq9CADzJ1nqHjDUjxUr62mrnv`, to which `rEwsQ4Acym7UEqU54gW6AqybYvntVaef12`, a wallet Evernode names as the attacker's, sent XAH just before (`02BE26AF7628EB6A64D849DDC422ED2F59ED531B7FC986E5883F28CFD39F044B`). Who controls the first is not known.
- Accounts used for it include hosts that are years old, so their keys may be stolen ones. Do not call their owners thieves.

No release fixes either: the newest Sashimono (the host software) is ES2025.8.1 of 2025-07-31, and of the [pull requests](https://github.com/EvernodeXRPL/sashimono/pulls?q=is%3Apr) on the theft #442 and #445 were closed unmerged and #444 was open. Neither fault is in Xahau's ledger, which kept running. Xahau's [own statement](https://x.com/XahauNetwork/status/2136057480702574801) (2026-12-24, 11:12 UTC; news sites dated it 12-25) says so too: "No vulnerability has been identified within the Xahau protocol in connection with this incident", and "There is no action required for Xahau users who have never operated an Evernode host." Keys kept on a current or former host count as compromised.

## Live figures, and why most counters lie

- **Hosts**: 5,253 reported in on the evening of 12-22, 33 at 17:28 UTC on 12-23, 454 in the hour before 02:32 UTC on 12-24. Hundreds of these are accounts that register, report in and leave within the hour. The ledger's list of about 11,000 registered hosts is mostly dead entries.
- **EVR in existence**: 72,252,728. No more can be issued: the issuer is blackholed.
- **Reward**: 320 EVR an hour (epoch 5), split among all eligible hosts. Before the attack that was about 1.4 EVR a day for each. Never promise an income from today's figure.

`https://api.evernode.network/support/epoch` has `prevMomentActiveHostCount` and `epochCurrentRewardQuota`. It repeats the broken on-ledger state, so its epoch dates and `epochDistributed` are nonsense now. For supply use `xrpl_token` with `EVR.rEvernodee8dJLaFsujS6q1EiXvZYmHXr8` and `network: xahau:mainnet`.

To read the votes and the registry's balance, run this as it is (a few seconds; it only reads):

```python
import json, struct, urllib.request
from datetime import datetime, timezone
GOVERNOR, REGISTRY = "rBvKgF3jSZWdJcwSsmoJspoXLLDVLDp6jg", "rmv53yu8Wid6kj6AC6NvmiwSXNxRa8vTH"
SPACE = "01EAF09326B4911554384121FF56FA8FECC215FDDE2EC35D9E59F2C53EC665A0"
def rpc(method, **params):
    request = urllib.request.Request("https://xahau.network/", json.dumps({"method": method, "params": [params]}).encode(),
        {"Content-Type": "application/json", "User-Agent": "xrpler"})  # without a name of its own Python gets a 403
    return json.load(urllib.request.urlopen(request, timeout=30))["result"]
ledger = rpc("ledger", ledger_index="validated")["ledger"]
at = int(ledger["ledger_index"])
def state(key):
    entry = {"account": GOVERNOR, "namespace_id": SPACE, "key": key}
    return bytes.fromhex(rpc("ledger_entry", hook_state=entry, ledger_index=at)["node"]["HookStateData"])
print("ledger", at, ledger["close_time_human"])
for name, key in (("everdrain", "455652060188C31B0945DBAA0A00418328C12CF651971D9E95B50FAA3953F3A8"),
                  ("piloted_mode", "4556520602B4911554384121FF56FA8FECC215FDDE2EC35D9E59F2C53EC665A0")):
    votes, last = struct.unpack_from("<IQ", state(key), 60)
    print(name, votes, "votes, the last at", datetime.fromtimestamp(last, timezone.utc))
voters = state("45565237" + "0" * 56)
print("voters: this hour so far", *struct.unpack_from("<I", voters, 5), "- last whole hour counted", *struct.unpack_from("<I", voters, 70))
for line in rpc("account_lines", account=REGISTRY, ledger_index=at)["lines"]:
    print("registry", line["balance"], line["currency"])
```

**A vote whose time is before the current hour no longer counts**: `everdrain` 1 with a time of 12-23 means none now. The byte positions are from [Evernode's own library](https://github.com/EvernodeXRPL/evernode-js-client/blob/main/src/state-helpers.js).

## How it works

- **Host**: a server with Sashimono. It registers with 500 EVR and gets a registration token, a URIToken (`evrhost`). It sends a heartbeat every hour, a *moment*. Leaving returns half the deposit.
- **Reward**: paid each hour to hosts that sent the heartbeat, offer at least 3 instances and score 200 or more of 255 for reputation. The hourly pot halves each epoch: 5,120 EVR at the start, 320 in epoch 5, 10 in epoch 10. An epoch ends when its pot is used up, not on a date.
- **Lease**: a host sells each free slot as a URIToken (`evrlease`). The tenant buys it with `URITokenBuy` and pays the host's price in EVR for each hour; `evnExtendLease` prolongs it. When the rent stops, the slot goes back.
- **HotPocket**: the engine that runs the tenant's program on several hosts and makes them agree on input and result. The program is an ordinary one, in Node.js or C, that reads and writes files. It runs between the hosts, not on Xahau; Xahau only holds the market.
- **Not open source**: the [licence](https://raw.githubusercontent.com/EvernodeXRPL/evernode-resources/main/license/evernode-license.pdf) allows use for the Evernode network only, and charges a host 5 EVR per registration. Running HotPocket on one's own machines is covered for "evaluating, testing, or developing a dApp to be deployed to the Evernode Network" (1.1(j)(iv)). **A cluster of one's own in production, without Evernode, builds and runs but is not among the purposes licensed**: ask Evernode Labs. The hooks have a licence of their own.

Accounts on Xahau mainnet, from the [definitions file](https://raw.githubusercontent.com/EvernodeXRPL/evernode-resources/main/definitions/definitions.json) and the governor's state:

| Role | Account |
|---|---|
| Governor (settings, counters) | `rBvKgF3jSZWdJcwSsmoJspoXLLDVLDp6jg` |
| Registry (deposits) | `rmv53yu8Wid6kj6AC6NvmiwSXNxRa8vTH` |
| Heartbeat (holds the rewards) | `rHktfGUbjqzU4GsYCMc1pDjdHXb5CJamto` |
| Reputation | `rsfTBRAbD2bYjVuXhJ2RReQXxR4K5birVW` |
| EVR issuer | `rEvernodee8dJLaFsujS6q1EiXvZYmHXr8` |

## Deploying a contract (testnet only now)

1. **On your machine** (Docker and Node.js): `npm i -g hpdevkit` (0.6.9), `hpdevkit gen nodejs starter-contract myproj`, then `npm install` and `npm start` in it. That runs a local HotPocket cluster and needs no EVR. For many questions this is enough.
2. `npm i -g evdevkit` (0.7.22, 2026-07-30). `export EV_NETWORK=testnet` first: **the default is mainnet**.
3. The user, in their own terminal: `evdevkit keygen`, then `EV_USER_PRIVATE_KEY` set to what it prints and `EV_TENANT_SECRET` to the tenant account's secret. Never run `keygen` yourself, since it prints a private key, and never ask for either in chat.
4. Pick a host and check it: `evdevkit hostinfo -h <address>`. **The docs' `evdevkit list` does not exist in 0.7.22.**
5. `evdevkit acquire-and-deploy <absolute contract path> /usr/bin/node <host> -a index.js -m <hours>`. For a cluster: `evdevkit cluster-create <size> …` with a file of hosts and `-e` as a limit on the EVR spent.
6. `evdevkit extend-instance <host> <instance> -m <hours>` before the lease ends.

Steps 4 to 6 were read from the tool's own help, not run against a host. `evernode-js-client` is at 0.6.61 (2024-11-21).

## Markets: Evernode says not to buy

- EVR trades on Xahau's own exchange, by Evernode's site. The book was nearly empty: best bid 0.151 XAH, best ask 0.938 XAH for one EVR. Do not use a market order. There is no AMM on Xahau.
- [Bitrue](https://openapi.bitrue.com/api/v1/exchangeInfo): `EVRUSDT` was halted, deposits and withdrawals off.
- "EVR" on the XRPL is not Evernode's: `ra9g3LAJm9xJu8Awe7oWzR6VXFB1mpFtSe` is GateHub's IOU and the rest are fakes, one with evernode.org in its Domain field (`rKnorR44ZwN8rWUhbzkZm73jCiXuqKjWsr`).
- No registered exchange in Japan lists EVR.
