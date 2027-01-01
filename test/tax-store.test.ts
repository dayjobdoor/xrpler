import { afterAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTaxStore, progressKey, writeExports } from "../extensions/tax/store.ts";
import { type Answer, DEFAULT_SETTINGS, type Entry } from "../extensions/tax/types.ts";

const root = mkdtempSync(join(tmpdir(), "xrpler-tax-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const fresh = () => openTaxStore(join(mkdtempSync(join(root, "s-")), "tax"));

const entry = (id: string, time: string): Entry => ({
  id, time, source: "xrpl:mainnet", account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", hash: null, ledgerIndex: 1, type: "Payment",
  received: [{ asset: "XRP", quantity: "1.5" }], sent: [], fee: null, counterparty: null, destinationTag: null, memo: null,
});
const answer = (id: string, category: Answer["category"]): Answer => ({ entry: id, category, note: null, at: "2026-12-22T00:00:00Z" });

describe("tax store", () => {
  test("lines carry their format, and a newer xrpler's records stop the reading instead of vanishing from the figures", () => {
    const store = fresh();
    store.append("entries", [entry("a", "2026-01-01T00:00:00Z")]);
    const file = join(store.folder, "entries.jsonl");
    const line = readFileSync(file, "utf8");
    expect(JSON.parse(line).v).toBe(2);
    appendFileSync(file, line.replace('"v":2', '"v":3'));
    expect(() => store.read()).toThrow("written by a newer xrpler");
  });
  test("records of the first format are read again, and count until then", () => {
    const store = fresh();
    const token = { ...entry("x", "2026-01-02T00:00:00Z"), source: "xahau:mainnet", received: [{ asset: "USD.rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", quantity: "1" }] };
    const progress = { source: "xrpl:mainnet", account: "r1", ledgerIndex: 100, time: "2026-01-01T00:00:00Z" };
    store.append("entries", [entry("a", "2026-01-01T00:00:00Z"), token, { ...entry("imported", "2026-01-03T00:00:00Z"), account: null }]);
    store.append("progress", [progress]);
    for (const name of ["entries", "progress"]) {
      const file = join(store.folder, `${name}.jsonl`);
      writeFileSync(file, readFileSync(file, "utf8").replaceAll('"v":2', '"v":1'));
    }
    const old = store.read();
    expect([old.entries.length, [...old.current], old.progress.size, old.damaged]).toEqual([3, ["imported"], 0, []]);
    expect(old.entries.find(({ id }) => id === "x")!.received[0]!.asset).toBe("xahau/USD.rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J");
    store.append("entries", [{ ...entry("a", "2026-01-01T00:00:00Z"), received: [] }]);
    const now = store.read();
    expect([now.entries.length, now.entries[0]!.received, now.current.has("a")]).toEqual([3, [], true]);
  });

  test("off until something is recorded, and only this user can read it", () => {
    const store = fresh();
    expect(store.exists()).toBe(false);
    expect(store.read().settings).toEqual(DEFAULT_SETTINGS);
    store.append("settings", [{ ...DEFAULT_SETTINGS, addresses: ["rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J"] }]);
    expect(store.exists()).toBe(true);
    expect(statSync(store.folder).mode & 0o777).toBe(0o700);
    expect(statSync(join(store.folder, "settings.jsonl")).mode & 0o777).toBe(0o600);
  });

  test("reading the same history twice records it once, oldest first", () => {
    const store = fresh();
    store.append("entries", [entry("b", "2026-02-01T00:00:00Z"), entry("a", "2026-01-01T00:00:00Z")]);
    store.append("entries", [entry("b", "2026-02-01T00:00:00Z")]);
    expect(store.read().entries.map((e) => e.id)).toEqual(["a", "b"]);
  });

  test("the last answer counts, and the earlier one stays in the file", () => {
    const store = fresh();
    store.append("answers", [answer("a", { kind: "self" })]);
    store.append("answers", [answer("a", { kind: "buy", yen: 15000 })]);
    expect(store.read().answers.get("a")!.category).toEqual({ kind: "buy", yen: 15000 });
    expect(readFileSync(join(store.folder, "answers.jsonl"), "utf8")).toContain('"self"');
  });

  test("progress never goes back", () => {
    const store = fresh();
    const p = { source: "xrpl:mainnet", account: "r1", ledgerIndex: 100, time: "2026-01-01T00:00:00Z" };
    store.append("progress", [p, { ...p, ledgerIndex: 50 }]);
    expect(store.read().progress.get(progressKey(p))!.ledgerIndex).toBe(100);
  });

  test("a damaged line is named, and the rest is still read", () => {
    const store = fresh();
    store.append("entries", [entry("a", "2026-01-01T00:00:00Z")]);
    appendFileSync(join(store.folder, "entries.jsonl"), '{"at":"x","value":{"id":1}}\n{"half');
    const { entries, damaged } = store.read();
    expect(entries).toHaveLength(1);
    expect(damaged).toEqual(["entries.jsonl line 2", "entries.jsonl line 3"]);
  });

  test("a damaged line is no longer named once its record was written again after it", () => {
    const store = fresh();
    const torn = (file: string, value: object) => appendFileSync(join(store.folder, `${file}.jsonl`), JSON.stringify({ v: 2, at: "2026-01-01T00:00:00Z", value }).slice(0, -9));
    store.append("entries", [entry("a", "2026-01-01T00:00:00Z")]);
    torn("entries", entry("b", "2026-01-02T00:00:00Z"));
    store.append("entries", [entry("c", "2026-01-03T00:00:00Z")]);
    store.append("answers", [answer("one", { kind: "self" })]);
    torn("answers", answer("one", { kind: "none" }));
    // Another record, and an answer older than the damaged one, bring nothing back.
    expect(store.read().damaged).toEqual(["entries.jsonl line 2", "answers.jsonl line 2"]);
    store.append("entries", [entry("b", "2026-01-02T00:00:00Z")]);
    store.append("answers", [answer("one", { kind: "none" })]);
    expect(store.read().damaged).toEqual([]);
  });

  test("a write cut short loses only its own line, not the next one", () => {
    const store = fresh();
    store.append("answers", [answer("one", { kind: "self" })]);
    appendFileSync(join(store.folder, "answers.jsonl"), '{"v":1,"at":"2026-');
    store.append("answers", [answer("three", { kind: "self" }), answer("four", { kind: "self" })]);
    const { answers, damaged } = store.read();
    expect([[...answers.keys()], damaged]).toEqual([["one", "three", "four"], ["answers.jsonl line 2"]]);
  });

  test("an export never replaces an earlier one, only this user can read it, and an imported original is kept", () => {
    const store = fresh();
    const secret = join(root, "private");
    const [written] = writeExports({ folder: secret, files: [{ name: "a.csv", text: "x" }] });
    expect([statSync(secret).mode & 0o777, statSync(written!).mode & 0o777]).toEqual([0o700, 0o600]);
    const folder = join(root, "out");
    expect(writeExports({ folder, files: [{ name: "a.csv", text: "x" }] })).toEqual([join(folder, "a.csv")]);
    expect(() => writeExports({ folder, files: [{ name: "a.csv", text: "y" }] })).toThrow("exists already");
    const original = join(root, "bitbank.csv");
    writeFileSync(original, "csv");
    const kept = store.keep({ path: original, sha256: "ab".repeat(32) });
    expect([readFileSync(kept, "utf8"), statSync(kept).mode & 0o777]).toEqual(["csv", 0o600]);
  });
});
