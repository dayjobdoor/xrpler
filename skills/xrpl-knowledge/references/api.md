# Watching the ledger without gaps, and API errors

Checked 2026-12-25 against the source of [xrpld 3.5.0](https://github.com/XRPLF/xrpld/tree/3.5.0) and [Clio 2.9.0](https://github.com/XRPLF/clio/tree/2.9.0), and on testnet. Codes of transactions (`tec…`, `tef…`): [transactions.md](transactions.md).

## Which way to watch

- **Deposits of one account**: ask `account_tx` every few seconds from the last finished ledger. No subscription, nothing to lose. Tested code: [accepting.md](accepting.md) (Python), end of skill `xrp-dev` (TypeScript).
- **You need it within a ledger, or need every transaction**: the WebSocket program below.

## What a subscription does not tell you

- **`ledgerClosed` for ledger N comes before N's transactions** ([source](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/app/misc/NetworkOPs.cpp#L3562-L3596); the same in Clio). Saving "N is done" when it arrives loses N's transactions if the program then dies. N is done when N+1's `ledgerClosed` arrives; with the `transactions` stream, also count N's messages against its `txn_count`.
- **A server can skip ledgers while the connection stays up**: more than 100 behind, it [jumps ahead](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/app/ledger/detail/LedgerMaster.cpp#L87-L94). Compare each `ledger_index` with the last.
- **xrpl.js 6 reconnects by itself but does not subscribe again.** A stuck server may still answer its pings, so watch for silence: a ledger closes about every 4 seconds.
- Nothing is sent again for the time you were away. Fill it with `account_tx` or `ledger`. **With API v1, `account_tx` silently answers a smaller range than asked**; v2, which xrpl.js uses, refuses. Compare `ledger_index_min` and `ledger_index_max` with what you asked.
- Read slowly and the server hangs up: 100 messages waiting is the default limit.

## The program

For xrpl.js 6.0.0 and Node 22.18 or later (older ones do not run `.ts` files by themselves): `npm i xrpl@6`, then `node watch.ts account r…` or `node watch.ts ledger`. Run on testnet on 2026-12-25 with the connection cut, then frozen, then the process killed: all 347 transactions of 41 ledgers were kept. Killed between storing a payment and saving the position, it counted each of 6 payments once (before small later changes that a test covers). For mainnet set `WS` and `HISTORY` (a server with full history, such as `wss://s2.ripple.com`).

```ts
// Watch XRPL transactions over WebSocket and miss none. xrpl 6.0.0, Node >= 22.18 (runs .ts, has node:sqlite).
//   node watch.ts account rADDRESS [startLedger]   XRP payments credited to one account
//   node watch.ts ledger [startLedger]             every transaction of every ledger
// xrpld 3.5.0 (NetworkOPs::pubLedger) and Clio 2.9.0 send `ledgerClosed` for ledger N BEFORE N's `transaction`
// messages, then N+1's `ledgerClosed`. So N is complete when N+1's `ledgerClosed` arrives (for the whole ledger, also
// check that `txn_count` messages of N arrived). A server can skip ledgers on a live connection (more than 100 behind),
// and xrpl.js reconnects by itself but does not subscribe again.
import { Client } from "xrpl"
import { DatabaseSync } from "node:sqlite"

const [mode, ...args] = process.argv.slice(2)
const account = mode === "account" ? args.shift()! : undefined
const START = args[0] ? Number(args[0]) : undefined
const STREAM = process.env.WS ?? "wss://s.altnet.rippletest.net:51233"
const HISTORY = (process.env.HISTORY ?? "wss://clio.altnet.rippletest.net:51233").split(",") // full-history servers
const STALL_MS = 15_000 // a ledger closes every ~4 s; silence this long means a dead or stuck server

const db = new DatabaseSync(process.env.DB ?? "watch.db")
db.exec(`CREATE TABLE IF NOT EXISTS seen (hash TEXT PRIMARY KEY, ledger INTEGER NOT NULL, drops TEXT, tag INTEGER);
         CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), ledger INTEGER NOT NULL);`)
const insert = db.prepare("INSERT OR IGNORE INTO seen VALUES (?, ?, ?, ?)")
const save = db.prepare("INSERT INTO cursor VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET ledger = excluded.ledger")
let cursor = (db.prepare("SELECT ledger FROM cursor").get() as { ledger: number } | undefined)?.ledger // last complete ledger
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 23), ...a)

/** The business step. Idempotent by hash: a crash after it and before the cursor is saved makes it run again. */
function handle(hash: string, ledger: number, tx: any, meta: any) {
  if (!account) return void insert.run(hash, ledger, null, null)
  const drops = meta.delivered_amount // never Amount/DeliverMax (partial payments)
  if (meta.TransactionResult !== "tesSUCCESS" || tx.TransactionType !== "Payment" || tx.Destination !== account || typeof drops !== "string") return
  const fresh = insert.run(hash, ledger, drops, tx.DestinationTag ?? null).changes === 1
  log(fresh ? "credited" : "duplicate ignored", hash.slice(0, 12), "ledger", ledger, "drops", drops)
}

function commit(ledger: number) {
  save.run(ledger)
  cursor = ledger
}

// ---- filling gaps ------------------------------------------------------------------------------------------
class NoHistory extends Error {}
const RANGE_ERRORS = ["lgrIdxMalformed", "lgrNotFound", "lgrIdxsInvalid", "invalidParams"]
const code = (e: any) => e?.data?.error as string | undefined
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const historyClients = new Map<string, Client>()

async function completeLedgers(c: Client) {
  const { info } = (await c.request({ command: "server_info" })).result as any
  return String(info.complete_ledgers).split(",").map((p) => p.split("-").map(Number)).map(([x, y = x]) => [x, y])
}

/** Run `fetch`; if the server refuses the range, tell "not saved yet at the tip" (wait) from "does not have it" (NoHistory). */
async function withRange<T>(c: Client, a: number, b: number, fetch: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch()
    } catch (e) {
      if (!RANGE_ERRORS.includes(code(e)!)) throw e
      if (attempt === 5) throw new NoHistory(`${code(e)} for ${a}-${b}`)
      const ranges = await completeLedgers(c)
      const top = Math.max(...ranges.map(([, y]) => y))
      if (b <= top && !ranges.some(([x, y]) => x <= a && b <= y)) throw new NoHistory(`${code(e)}: has ${ranges.map((r) => r.join("-"))}`)
      await pause(1000)
    }
  }
}

async function fillFrom(c: Client, a: number, b: number) {
  if (account) {
    let marker: unknown
    do {
      const page = await withRange(c, a, b, async () => (await c.request({
        command: "account_tx", account, ledger_index_min: a, ledger_index_max: b, forward: true, limit: 200, marker,
      } as any)).result as any)
      // API v2 refuses a range it lacks; API v1 silently answers a smaller one. Never accept that.
      if (page.ledger_index_min > a || page.ledger_index_max < b) throw new NoHistory(`answered ${page.ledger_index_min}-${page.ledger_index_max}`)
      for (const t of page.transactions) if (t.validated) handle(t.hash, t.ledger_index, t.tx_json, t.meta)
      marker = page.marker
    } while (marker !== undefined)
  } else {
    for (let n = a; n <= b; n++) {
      const r = await withRange(c, n, n, async () => (await c.request({ command: "ledger", ledger_index: n, transactions: true, expand: true } as any)).result as any)
      if (!r.validated) throw new Error(`ledger ${n} not validated`)
      for (const t of r.ledger.transactions) handle(t.hash, n, t.tx_json, t.meta)
      commit(n) // a long gap survives a crash halfway
    }
  }
}

/** Ledgers a..b from the stream's server, else from a history server. Throws rather than skips. */
async function backfill(c: Client, a: number, b: number) {
  log("backfill", a, "-", b)
  for (const url of [undefined, ...HISTORY]) {
    let h = c
    if (url) {
      h = historyClients.get(url) ?? new Client(url)
      historyClients.set(url, h)
      if (!h.isConnected()) await h.connect()
    }
    try {
      await fillFrom(h, a, b)
      if (url) log("filled from", url)
      return
    } catch (e) {
      if (!(e instanceof NoHistory)) throw e
      log("no history on", url ?? "stream server", e.message)
    }
  }
  throw new Error(`no server has ledgers ${a}-${b}`)
}

// ---- the stream ----------------------------------------------------------------------------------------------
let current: Client | undefined
let queue: Promise<unknown> = Promise.resolve() // every step runs in arrival order, one at a time
const enqueue = (c: Client, step: () => unknown) =>
  (queue = queue.then(step).catch((e) => { log("error", e?.message ?? e); if (c === current) restart() }))
let stall: NodeJS.Timeout | undefined
const watchdog = () => {
  clearTimeout(stall)
  stall = setTimeout(() => { log(`no ledger for ${STALL_MS / 1000} s: reconnecting`); restart() }, STALL_MS)
}
let backoff = 1000

async function connect() {
  const c = new Client(STREAM, { connectionTimeout: 10_000 })
  current = c
  let liveFrom: number | undefined // first ledger whose ledgerClosed this connection delivered
  let last: { n: number; count: number; seen: number } | undefined

  c.on("ledgerClosed", (l: any) => {
    if (c !== current) return
    watchdog()
    enqueue(c, async () => {
      if (c !== current) return
      const since = (liveFrom ??= l.ledger_index)
      if (cursor === undefined) commit((START ?? l.ledger_index) - 1) // first run ever: from START, or from now
      const saved = cursor!
      const done = l.ledger_index - 1 // every message of `done` arrived before this one
      const complete = done >= since && (account !== undefined || (last?.n === done && last.seen === last.count))
      if (complete && saved === done - 1) commit(done)
      else if (done > saved) { await backfill(c, saved + 1, done); commit(done) }
      last = { n: l.ledger_index, count: l.txn_count, seen: 0 }
    })
  })
  c.on("transaction", (t: any) => {
    if (c !== current) return
    enqueue(c, () => {
      if (last && t.ledger_index === last.n) last.seen++
      if (t.validated) handle(t.hash, t.ledger_index, t.tx_json, t.meta)
    })
  })
  c.on("disconnected", (closeCode: number) => { if (c === current) { log("disconnected", closeCode); restart() } })
  // A ping in flight when we dropped this client makes xrpl.js reconnect it; close such a zombie again.
  c.on("connected", () => { if (c !== current) void c.disconnect().catch(() => {}) })
  c.on("error", (...e: unknown[]) => log("ws error", ...e.slice(0, 2)))

  try {
    await c.connect()
    await c.request({ command: "subscribe", streams: account ? ["ledger"] : ["ledger", "transactions"], ...(account && { accounts: [account] }) } as any)
    log("subscribed via", STREAM, "cursor", cursor)
    backoff = 1000
    watchdog()
  } catch (e: any) {
    log("connect failed:", e?.message)
    if (c === current) restart()
  }
}

let restarting = false
function restart() {
  if (restarting) return
  restarting = true
  clearTimeout(stall)
  const old = current
  current = undefined
  // After xrpl.js's close handler, which arms its own reconnect timer that disconnect() clears. A frozen socket may
  // never answer the close: do not wait for it. Its late events are ignored by the `c !== current` checks.
  setImmediate(() => void old?.disconnect().catch(() => {}))
  setTimeout(() => { restarting = false; void connect() }, backoff)
  backoff = Math.min(backoff * 2, 30_000)
}

void connect()
```

It counts XRP payments. For a token, `delivered_amount` is an object: compare `issuer` and `currency`. Watching every transaction of mainnet uses a public server's allowance quickly: run your own.

## API errors

**Decide by the `error` text, not by the HTTP status**: unless noted, errors come with HTTP 200. In xrpl.js it is `error.data.error`. "Seen" means on a live server; the rest is from the source.

| `error` | Meaning | Again? | What to do |
|---|---|---|---|
| `actNotFound` | No such account in that ledger: never funded, deleted, or the wrong network. Seen | No; a few seconds after funding it, yes | Treat as balance 0. It starts to exist with a payment of at least the [base reserve](wallets.md) |
| `actMalformed`, `invalidParams`, `unknownCmd` | The request is wrong. Seen. xrplcluster.com also says `invalidParams` when it lacks the ledgers asked for | No | Correct it, or ask another server for the ledgers |
| `txnNotFound` | Not in this server's records. Seen | Until `LastLedgerSequence` has passed | Send a new transaction only if `searched_all` is true for a range past `LastLedgerSequence` (give `min_ledger`, `max_ledger`, at most 1,000 apart). An empty ledger in the range makes xrpld say false: ask Clio |
| `lgrNotFound`, `lgrIdxMalformed`, `lgrIdxsInvalid` | The server does not have those ledgers. Seen | At the newest ledger, after a second | For old ones, a server with full history |
| `notSynced` (API v1: `noNetwork`, `noCurrent`, `noClosed`) | The server is not in step with the network | On another server | Switch |
| `amendmentBlocked`, `unlBlocked` | The server is too old, or its validator list ran out | On another server | Its operator has to act |
| `tooBusy` | The server is overloaded: xrpld answers so above 500 waiting jobs. **xrplcluster.com uses it for your own limit** | Yes, after a wait that doubles | Ask less, or elsewhere |
| `slowDown` | You ask too much. **xrpld never delivers this text**: it closes the WebSocket with code 1008 "threshold exceeded", or answers HTTP 503 "Server is overloaded" as plain text. Clio, which runs Ripple's s1 and s2, does send it | After seconds to minutes; asking on makes it longer | Subscribe instead of polling, cache, run a server. One IP address shares one limit |
| `highFee` | The server was asked to fill in the fee and it exceeds the limit | When the load falls | Set the fee yourself |
| `noPermission`, `notSupported` | A command for admins, or switched off there. Over HTTP xrpld says 403 "Forbidden" | No | Another command or server |
| `entryNotFound` | `ledger_entry` found nothing. Seen | No | It does not exist |
| Clio's 7000 to 7003 (`connectionError`, `timeout` …) | Clio could not pass the command on to xrpld | Yes | After a `submit`, look the hash up first, then send the **same** signed blob, never a new one |

Sources: [error codes](https://github.com/XRPLF/xrpld/blob/3.5.0/src/libxrpl/protocol/ErrorCodes.cpp), [request handling](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/rpc/detail/ServerHandler.cpp), [conditions](https://github.com/XRPLF/xrpld/blob/3.5.0/src/xrpld/rpc/detail/Handler.h), [Clio's errors](https://github.com/XRPLF/clio/blob/2.9.0/src/rpc/Errors.cpp), [xrpl.org on limits](https://xrpl.org/docs/references/http-websocket-apis/api-conventions/rate-limiting.md).

**Warnings come with good answers.** `warning: "load"`: near the limit, slow down now; xrpl.js does not act on it. In `warnings`: 1002, the server is amendment blocked, and 1003, its validator list expired: use another. 2001, this is Clio: harmless. 2002, Clio is more than a minute behind: use another. 2004, a field in your request is outdated.
