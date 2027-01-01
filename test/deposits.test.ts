import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// accepting.md prints a whole Python program that credits customers' deposits, and says to copy it. This runs it as
// printed against a scripted node. xrpl-py is replaced by the four names it imports, so nothing is installed.
const ours = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const python = Bun.which("python3");
const page = readFileSync(resolve(import.meta.dir, "../skills/xrpl-knowledge/references/accepting.md"), "utf8");
const work = mkdtempSync(join(tmpdir(), "xrpler-deposits-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

mkdirSync(join(work, "xrpl/models"), { recursive: true });
writeFileSync(join(work, "program.py"), page.match(/```python\n([\s\S]*?)```/)![1]!);
writeFileSync(join(work, "xrpl/clients.py"), "class JsonRpcClient: pass\n");
writeFileSync(
  join(work, "xrpl/models/requests.py"),
  `from dataclasses import dataclass
@dataclass
class Ledger:
    ledger_index: object
@dataclass
class AccountTx:
    account: str
    ledger_index_min: int
    ledger_index_max: int
    forward: bool
    marker: object
`,
);
writeFileSync(
  join(work, "drive.py"),
  `import json, sys
from program import open_db, poll
class Answer:
    def __init__(self, result): self.result = result
    def is_successful(self): return "error" not in self.result
class Node:
    def __init__(self, answers): self.answers, self.asked = answers, []
    def request(self, request):
        self.asked.append({"method": type(request).__name__, **vars(request)})
        return Answer(self.answers.pop(0))
db, out = open_db(":memory:"), []
for answers in json.load(sys.stdin):
    node = Node(answers)
    try: outcome = poll(node, db, "${ours}", 101)
    except RuntimeError as error: outcome = str(error)
    out.append({"outcome": outcome, "asked": node.asked, "credits": db.execute("SELECT * FROM credit ORDER BY hash").fetchall()})
print(json.dumps(out))
`,
);

type Poll = { outcome: number | string; asked: Record<string, unknown>[]; credits: [string, number, number | null][] };

/** One database, polled once per list of answers the node gives in turn. */
function run(polls: object[][]): Poll[] {
  const { stdout, stderr } = spawnSync(python!, ["drive.py"], { cwd: work, input: JSON.stringify(polls), encoding: "utf8" });
  expect(stderr).toBe("");
  return JSON.parse(stdout);
}

const customer = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";

/** An account_tx entry as API v2 answers it, by default one XRP to us with tag 7. */
const entry = (hash: string, { tx = {}, meta = {}, validated = true }: { tx?: object; meta?: object; validated?: boolean } = {}) => ({
  hash,
  validated,
  ledger_index: 105,
  tx_json: { TransactionType: "Payment", Account: customer, Destination: ours, DestinationTag: 7, DeliverMax: "1000000", Fee: "10", ...tx },
  meta: { TransactionIndex: 1, TransactionResult: "tesSUCCESS", delivered_amount: "1000000", ...meta },
});
const usd = { currency: "USD", issuer: customer, value: "1000000" };

describe.skipIf(!python)("the deposit program printed in accepting.md", () => {
  test("credits the XRP that was delivered to the account, from every page", () => {
    const [poll] = run([
      [
        { ledger_index: 120 },
        {
          marker: { ledger: 105, seq: 1 },
          transactions: [
            entry("GOOD"),
            entry("PARTIAL", { tx: { DeliverMax: "9000000", Flags: 131072 }, meta: { delivered_amount: "3" } }),
            entry("FAILED", { meta: { TransactionResult: "tecUNFUNDED_PAYMENT" } }),
            entry("UNVALIDATED", { validated: false }),
            entry("OUTGOING", { tx: { Account: ours, Destination: customer } }),
            entry("TOKEN", { meta: { delivered_amount: usd } }),
            entry("UNKNOWN", { meta: { delivered_amount: "unavailable" } }),
            entry("CHECK", { tx: { TransactionType: "CheckCash", Destination: undefined } }),
          ],
        },
        { transactions: [entry("UNTAGGED", { tx: { DestinationTag: undefined } })] },
      ],
    ]);
    expect(poll!.credits).toEqual([
      ["GOOD", 1000000, 7],
      ["PARTIAL", 3, 7],
      ["UNTAGGED", 1000000, null],
    ]);
    expect(poll!.outcome).toBe(3);
    expect(poll!.asked).toEqual([
      { method: "Ledger", ledger_index: "validated" },
      { method: "AccountTx", account: ours, ledger_index_min: 101, ledger_index_max: 120, forward: true, marker: null },
      { method: "AccountTx", account: ours, ledger_index_min: 101, ledger_index_max: 120, forward: true, marker: { ledger: 105, seq: 1 } },
    ]);
  });

  test("a read cut short credits nothing until it is read again, and no deposit is credited twice", () => {
    const [cut, again, next, idle] = run([
      [{ ledger_index: 120 }, { marker: 1, transactions: [entry("A")] }, { error: "lgrIdxMalformed" }],
      [{ ledger_index: 121 }, { marker: 1, transactions: [entry("A")] }, { transactions: [entry("B")] }],
      [{ ledger_index: 130 }, { transactions: [entry("B"), entry("C")] }],
      [{ ledger_index: 130 }],
    ]);
    expect(cut).toMatchObject({ outcome: "lgrIdxMalformed", credits: [] });
    expect(again).toMatchObject({ outcome: 2, credits: [["A", 1000000, 7], ["B", 1000000, 7]] });
    expect(again!.asked[1]).toMatchObject({ ledger_index_min: 101, ledger_index_max: 121 });
    expect(next).toMatchObject({ outcome: 1, credits: [["A", 1000000, 7], ["B", 1000000, 7], ["C", 1000000, 7]] });
    expect(next!.asked[1]).toMatchObject({ ledger_index_min: 122, ledger_index_max: 130 });
    expect(idle).toMatchObject({ outcome: 0, asked: [{ method: "Ledger" }] });
  });
});
