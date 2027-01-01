import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// api.md prints a program that watches an account over WebSocket and says to copy it. This runs it as printed against a
// scripted server. xrpl.js is replaced by the one class it imports, so nothing is installed or reached.
const page = readFileSync(resolve(import.meta.dir, "../skills/xrpl-knowledge/references/api.md"), "utf8");
const work = mkdtempSync(join(tmpdir(), "xrpler-watch-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

mkdirSync(join(work, "node_modules/xrpl"), { recursive: true });
writeFileSync(join(work, "watch.ts"), page.match(/```ts\n([\s\S]*?)```/)![1]!);
writeFileSync(join(work, "node_modules/xrpl/package.json"), JSON.stringify({ name: "xrpl", main: "index.js", type: "module" }));
writeFileSync(
  join(work, "node_modules/xrpl/index.js"),
  `import { EventEmitter } from "node:events";
const { events, history, first } = JSON.parse(process.env.SCRIPT);
const asked = [];
export class Client extends EventEmitter {
  async connect() {}
  isConnected() { return true; }
  async disconnect() {}
  async request(r) {
    if (r.command === "server_info") return { result: { info: { complete_ledgers: "1-999" } } };
    if (r.command === "account_tx") {
      asked.push([r.ledger_index_min, r.ledger_index_max]);
      return { result: {
        ledger_index_min: Math.max(first, r.ledger_index_min), ledger_index_max: r.ledger_index_max,
        transactions: history.filter((t) => t.ledger_index >= r.ledger_index_min && t.ledger_index <= r.ledger_index_max),
      } };
    }
    setTimeout(() => {
      for (const [name, body] of events) this.emit(name, body);
      setTimeout(() => { process.stdout.write("ASKED " + JSON.stringify(asked) + "\\n"); process.exit(0); }, 150);
    }, 0);
    return { result: {} };
  }
}
`,
);

const us = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const paid = (hash: string, ledger_index: number, delivered_amount = "1000000") => ({
  hash,
  ledger_index,
  validated: true,
  tx_json: { TransactionType: "Payment", Destination: us, DestinationTag: 7, DeliverMax: "1000000" },
  meta: { TransactionResult: "tesSUCCESS", delivered_amount },
});
type Paid = ReturnType<typeof paid>;
const closed = (ledger_index: number) => ["ledgerClosed", { ledger_index, txn_count: 1 }] as const;
const arrives = (tx: Paid) => ["transaction", tx] as const;

/** One life of the program: the server sends `events`, then the process dies. */
function live(db: string, events: (ReturnType<typeof closed> | ReturnType<typeof arrives>)[], { history = [], first = 1 }: { history?: Paid[]; first?: number } = {}) {
  const { stdout, stderr } = spawnSync("bun", ["watch.ts", "account", us], {
    cwd: work,
    encoding: "utf8",
    env: { ...process.env, DB: db, HISTORY: "wss://history", SCRIPT: JSON.stringify({ events, history, first }) },
  });
  expect(stderr).toBe("");
  const store = new Database(join(work, db), { readonly: true });
  const credits = store.query("SELECT hash, drops FROM seen ORDER BY hash").values();
  const position = store.query("SELECT ledger FROM cursor").values()[0]?.[0];
  store.close();
  const credited = [...stdout.matchAll(/ credited (\w+) /g)].map((match) => match[1]);
  return { credits, credited, position, asked: JSON.parse(stdout.match(/^ASKED (.*)$/m)![1]!) };
}

test("a crash after a ledger closed, before all its payments arrived, loses none and credits none twice", () => {
  const [a, b, late, c] = [paid("A", 101), paid("B", 102), paid("B2", 102), paid("C", 104, "3")];
  // Of ledger 102 only B came before the process died: 101 is finished, 102 is not.
  expect(live("crash.db", [closed(101), arrives(a), closed(102), arrives(b)])).toEqual({
    credits: [["A", "1000000"], ["B", "1000000"]],
    credited: ["A", "B"],
    position: 101,
    asked: [],
  });
  expect(live("crash.db", [closed(104), arrives(c), closed(105)], { history: [a, b, late, c] })).toEqual({
    credits: [["A", "1000000"], ["B", "1000000"], ["B2", "1000000"], ["C", "3"]],
    credited: ["B2", "C"],
    position: 104,
    asked: [[102, 103]],
  });
});

test("a crash in the first ledger ever seen starts again from it", () => {
  expect(live("first.db", [closed(101)])).toMatchObject({ credits: [], position: 100 });
  expect(live("first.db", [closed(103)], { history: [paid("A", 101)] })).toMatchObject({ credited: ["A"], position: 102, asked: [[101, 102]] });
});

test("ledgers the server skipped on a live connection are read before the position moves", () => {
  const b = paid("B", 103);
  expect(live("skip.db", [closed(101), closed(105)], { history: [b] })).toMatchObject({ credited: ["B"], position: 104, asked: [[101, 104]] });
});

test("an answer for fewer ledgers than asked moves nothing", () => {
  live("short.db", [closed(101), closed(102)]);
  // Both servers start at 150, so 102 to 199 cannot be filled from either.
  expect(live("short.db", [closed(200)], { history: [paid("LATE", 180)], first: 150 })).toMatchObject({ credits: [], position: 101, asked: [[102, 199], [102, 199]] });
});
