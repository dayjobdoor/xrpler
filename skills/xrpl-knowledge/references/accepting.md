# Taking payments safely, things that arrive unasked, freezes, requests to sign

Checked 2026-12-24 against [xrpld 3.5.0](https://github.com/XRPLF/xrpld/tree/3.5.0) and xrpl.org. Code that watches for deposits, tested: the Python program below, and skill `xrp-dev` in TypeScript.

## Crediting a deposit

Credit only when all of these hold, read from a server you trust and not from what the customer sends you:

1. `validated` is true **and** `meta.TransactionResult` is `tesSUCCESS`. A `tec` result is in the ledger too, but only burned the fee.
2. The amount is **`meta.delivered_amount`**, never `Amount` or `DeliverMax`: with `tfPartialPayment` (0x00020000) far less can arrive than they say. XRP sent straight as XRP cannot be partial; tokens and MPTs can.
3. The kind is right. XRP is a **string** of drops. A token is an object: compare `issuer` and `currency`, since anyone can issue a "USD". An MPT is `{mpt_issuance_id, value}`, in the smallest unit.
4. `Destination` is your address and `DestinationTag` one you gave out. Give tags out in random order. An X-address is only a way of writing address and tag together; the ledger never shows one.
5. The transaction `hash` is not credited yet: make it unique in the database, and store it in the same database transaction as the credit.

The same in Python: a whole program, tested on 2026-12-24 with xrpl-py 5.2.2. **Install it with `pip install xrpl-py`**; on PyPI there is no package `xrpl` (404 on 2026-12-24), and a name like that is free for anyone to take. In TypeScript: skill `xrp-dev`, last section.

```python
import sqlite3, sys, time
from xrpl.clients import JsonRpcClient
from xrpl.models.requests import AccountTx, Ledger

def ask(client, request):
    answer = client.request(request)
    if not answer.is_successful():
        raise RuntimeError(answer.result.get("error"))
    return answer.result

def deposits(client, account, first, last):
    """Every XRP payment to `account` in ledgers first..last: (hash, drops, tag)."""
    marker = None
    while True:
        page = ask(client, AccountTx(account=account, ledger_index_min=first, ledger_index_max=last, forward=True, marker=marker))
        for entry in page["transactions"]:
            tx, meta = entry["tx_json"], entry["meta"]
            drops = meta.get("delivered_amount")
            if (entry["validated"] and meta["TransactionResult"] == "tesSUCCESS" and tx["TransactionType"] == "Payment"
                    and tx["Destination"] == account and isinstance(drops, str) and drops.isdigit()):
                yield entry["hash"], int(drops), tx.get("DestinationTag")
        marker = page.get("marker")
        if marker is None:
            return

def open_db(path):
    db = sqlite3.connect(path)
    db.executescript("""
    CREATE TABLE IF NOT EXISTS credit (hash TEXT PRIMARY KEY, drops INTEGER NOT NULL, tag INTEGER);
    CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), ledger INTEGER NOT NULL);
    """)
    return db

def credit(db, found, last):
    """Store the deposits and the last finished ledger together. Returns how many were new."""
    rows = list(found)  # read the whole range before the database is locked
    with db:  # one transaction: all of it or none
        new = sum(db.execute("INSERT OR IGNORE INTO credit VALUES (?, ?, ?)", row).rowcount for row in rows)
        db.execute("INSERT INTO cursor VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET ledger = excluded.ledger", (last,))
    return new

def poll(client, db, account, start):
    """Credit everything up to the newest validated ledger; `start` is the first ledger ever to read."""
    done = db.execute("SELECT ledger FROM cursor").fetchone()
    first = done[0] + 1 if done else start
    last = ask(client, Ledger(ledger_index="validated"))["ledger_index"]
    return credit(db, deposits(client, account, first, last), last) if last >= first else 0

if __name__ == "__main__":
    url, account, start = sys.argv[1], sys.argv[2], int(sys.argv[3])
    client, db = JsonRpcClient(url), open_db("deposits.db")
    while True:
        try:
            if new := poll(client, db, account, start):
                print(new, "new; balance per tag:", db.execute("SELECT tag, SUM(drops) FROM credit GROUP BY tag").fetchall())
        except Exception as error:  # the node was away: nothing was stored, the next round reads the same ledgers
            print("retrying:", error, file=sys.stderr)
        time.sleep(5)
```

**To try a changed version, no wallet and no faucet are needed**: `credit(db, deposits(JsonRpcClient("https://s2.ripple.com:51234/"), "rK21t6nGLy4MNDqhvy3pGwcLFy25qgfzMx", 107986690, 107986760), 107986760)` on an empty database returns 9 (233,461,943.10004 XRP in all), and again returns 0. Reading the range twice, a crash half way and overlapping ranges all ended at nine credits, so do not prove that again: run this one line, then answer.

Traps:

- **API v2 nests the transaction.** xrpl.js since 4 and xrpl-py since 3 ask for v2, where the fields are in `tx_json` (`result["tx_json"]["Destination"]`), with `hash`, `validated` and `ledger_index` beside it. Code that reads `result["TransactionType"]` finds nothing and rejects every deposit. A Payment has `DeliverMax` there and no `Amount` ([API v2](https://github.com/XRPLF/xrpld/blob/3.5.0/API-VERSION-2.md)).
- **Money also arrives without a Payment**: `EscrowFinish`, `CheckCash`, `PaymentChannelClaim`, `AccountDelete`. Only Payment, CheckCash and AccountDelete have `delivered_amount` ([source](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/rpc/detail/DeliveredAmount.cpp)); for the others take the balance change in `meta.AffectedNodes`. Decide whether to credit them or to send them to a person.
- **`Batch`**: the outer one says `tesSUCCESS` even when inner ones failed. Judge each inner transaction by its own hash and result; it carries `meta.ParentBatchID` ([docs](https://xrpl.org/docs/concepts/transactions/batch-transactions)).
- `getBalanceChanges` in xrpl.js 6.0.0 does not see MPTs.
- After a restart, read again from the last ledger you finished (`account_tx` with `ledger_index_min`, following `marker`). In v2 a server without all of the range refuses it (`lgrIdxMalformed`; xrplcluster.com also `lgrNotFound`, `invalidParams`) and never answers with part of it: ask one with more history, do not skip.
- One ledger is final: there is no waiting for more confirmations. For large sums ask a second server.
- Set `asfRequireDest` on the deposit account and payments without a tag fail with `tecDST_TAG_NEEDED` instead of getting lost.

## Paying out

- Set `LastLedgerSequence`, keep the hash before sending, and send again only after that ledger has passed without it ([building.md](building.md)).
- `tecNO_DST_INSUF_XRP`: the account does not exist and the amount is below the reserve. `tecDST_TAG_NEEDED`: ask for the tag. `tecNO_PERMISSION`: the receiver has deposit authorization on. `tecPATH_DRY` on a token: usually no trust line. Look before sending: `xrpl_account`.

## Something arrived that nobody asked for

| What | Can it arrive without a signature? | What to do |
|---|---|---|
| XRP | Yes, from anyone | It is the holder's and harmless. The danger is copying the sender's address from history, or a link in the memo |
| **An NFT on the XRPL** | **No.** Somebody can only make an *offer* (`NFTokenCreateOffer`, or `NFTokenMint` with `Destination`). It moves when the account signs [`NFTokenAcceptOffer`](https://xrpl.org/docs/references/protocol/transactions/types/nftokenacceptoffer.md), or when a buy offer it made earlier is taken | An open offer costs the receiver nothing and needs no answer. If the NFT is really held, look for the signature that accepted it |
| A URIToken or token on **Xahau** | Yes: `Remit` puts it into the account and the sender pays the reserve | Leave it, do not follow its link |
| A token on the XRPL | No: it needs a trust line, or for an MPT an authorization, that the holder signed | Do not add a trust line because a message says so |
| A check, an escrow | It can be made out to anyone. It pays only when cashed or finished | Ignore it. Links in memos are bait |

Four account settings (`AccountSet`, `SetFlag`) refuse new ones: `asfDisallowIncomingNFTokenOffer` (12), `asfDisallowIncomingCheck` (13), `asfDisallowIncomingPayChan` (14), `asfDisallowIncomingTrustline` (15). They also stop wanted ones.

## Freezing and taking back

- **XRP**: nobody can.
- **A frozen trust line**: the holder can still receive, and can send only to the issuer. **Deep freeze**: can do neither, except send to the issuer. **Clawback** takes the tokens. Each only for the issuer's own token ([freezes](https://xrpl.org/docs/concepts/tokens/fungible-tokens/freezes)). An MPT's lock works like a deep freeze.
- **RLUSD on the XRPL**, every one of its 105,433 trust lines read at ledger 109,198,788 (2026-12-24): one is frozen, `rnXyVQzgxZe7TR1EPzTkGj2jxH4LMJYh66`, with nothing on it: it belongs to a firm under US sanctions ([companies.md](companies.md)) (2026-08-18, `037B0D8FDF1FFA645CFBE6CA7FE804E8D35F03E36267DA9771D26D7EF5997682`). No global freeze. Whether it ever clawed anything back there was not established.
- **The large RLUSD freeze was on Ethereum**: about 40.5 million of the 88.5 million stolen from Binance on 2026-10-29 ([Crystal](https://crystalintelligence.com/stablecoins/stolen-stablecoins-binance)); see [history.md](history.md).
- Circle's USDC issuer on the XRPL can freeze but has clawback off. `xrpl_token` shows this for any issuer.

## Requests to sign that hide a loss

Besides those in [SKILL.md](../SKILL.md):

- **`NFTokenCreateOffer` with `tfSellNFToken` and `Amount` "0"** gives the NFT away.
- **A buy offer for an NFT in a token**: check the token's issuer. A "USD" of the bidder's own making is worth nothing.
- **`TrustSet`** for an unknown token locks 0.2 XRP and is how fake airdrops begin.
- **`DelegateSet` with `Payment`**: the other account can then spend everything, and no key changes, so nothing looks different. Up to 10 permissions each. Find grants with `account_objects`, `type: "delegate"`; end one with a `DelegateSet` naming the same account and an empty `Permissions` list ([docs](https://xrpl.org/docs/concepts/accounts/permission-delegation)).
- `simulate` cannot run a `Batch`, so `xrpl_simulate` says nothing about what is inside one. Read each inner transaction.
