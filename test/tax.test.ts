import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, type Schema } from "@earendil-works/pi-schema";
import { visibleWidth } from "@earendil-works/pi-tui";
import { MAIN_NETWORKS } from "../extensions/wallet/ledger.ts";
import tax, { taxCommand } from "../extensions/tax.ts";
import { inFilingSeason } from "../extensions/tax/time.ts";
import { NotYetPublished, readQuote } from "../extensions/tax/prices.ts";
import { openTaxStore } from "../extensions/tax/store.ts";
import { toEntry } from "../extensions/tax/history.ts";
import { lastRead, sync } from "../extensions/tax/sync.ts";
import type { Entry } from "../extensions/tax/types.ts";
import { plain } from "./theme.ts";
import { waitFor } from "./wait.ts";

const ACCOUNT = "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J";
const root = mkdtempSync(join(tmpdir(), "xrpler-tax-pi-"));
const realFetch = globalThis.fetch;
let requests = 0;
let cwd = "";

beforeEach(() => {
  process.env.XRPLER_HOME = mkdtempSync(join(root, "home-"));
  cwd = mkdtempSync(join(root, "cwd-"));
  requests = 0;
  globalThis.fetch = (async () => (requests++, new Response("", { status: 404 }))) as unknown as typeof fetch;
});
afterEach(() => {
  setSystemTime();
  delete process.env.XRPLER_HOME;
  globalThis.fetch = realFetch;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A user who agrees or not, picks the first option holding `pick`, and types `typed`. */
function user({ agree = true, pick = "", typed }: { agree?: boolean; pick?: string; typed?: string } = {}) {
  const seen: { notes: string[]; asked: string[]; status: (string | undefined)[] } = { notes: [], asked: [], status: [] };
  const ctx = {
    hasUI: true,
    cwd,
    ui: {
      confirm: async (title: string, body: string) => (seen.asked.push(`${title}\n${body}`), agree),
      notify: (text: string) => seen.notes.push(text),
      select: async (title: string, options: string[]) => (seen.asked.push(title), options.find((o) => o.includes(pick))),
      input: async () => typed,
      setStatus: (_key: string, text: string | undefined) => seen.status.push(text),
    },
  } as unknown as ExtensionContext;
  return { ctx, ...seen };
}

const readToTheEnd = MAIN_NETWORKS.map((source) => ({ source, account: ACCOUNT, ledgerIndex: 1, time: "2026-01-01T00:00:00Z" }));

/** Recording is on and was just read, so nothing reaches the network. */
function recording(entries: Entry[] = []) {
  const store = openTaxStore();
  store.append("settings", [{ ...store.read().settings, recording: true, addresses: [ACCOUNT] }]);
  store.append("entries", entries);
  store.append("progress", readToTheEnd);
  return store;
}

const arrival = ({ id, quantity, time = "2025-05-01T00:00:00Z" }: { id: string; quantity: string; time?: string }): Entry => ({
  id, time, source: "xrpl:mainnet", account: ACCOUNT, hash: "AB".repeat(32), ledgerIndex: 5, type: "Payment",
  received: [{ asset: "XRP", quantity }], sent: [], fee: null, counterparty: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", destinationTag: null, memo: null,
});
const quote = (time = "2025-05-01T00:00:00Z") => ({ asset: "XRP", time, yen: "300", source: "bitbank XRP/JPY 1min candle close", url: "https://public.bitbank.cc/", retrieved: "2026-12-22T00:00:00Z" });

const TRADES = "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/04/01 09:00:00,BUY,bitbank,XRP,1000,150,JPY,0,JPY,\n2025/06/10 12:00:00,SELL,bitbank,XRP,500,180,JPY,0,JPY,\n";

function load() {
  const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => Promise<void>>();
  let tool: { outputSchema: Schema; execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; structuredContent: Record<string, unknown> }> } | undefined;
  tax({ on: (name: string, handler: never) => handlers.set(name, handler), registerTool: (t: never) => (tool = t) } as unknown as ExtensionAPI);
  return { start: (ctx: ExtensionContext) => handlers.get("session_start")!({}, ctx), run: (params: object) => tool!.execute("id", params, undefined, undefined, user().ctx), outputSchema: tool!.outputSchema };
}

describe("tax records in pi", () => {
  test("until the user turns them on, nothing is read, written or said", async () => {
    const me = user();
    await load().start(me.ctx);
    expect([requests, existsSync(join(process.env.XRPLER_HOME!, "tax")), me.notes, me.status]).toEqual([0, false, [], []]);
    expect((await load().run({ action: "report" })).content[0]!.text).toContain("recording is off");
  });

  test("turning them on says where records go and who sees the address; a no records nothing", async () => {
    const no = user({ agree: false });
    await taxCommand({ args: ["on", ACCOUNT], ctx: no.ctx });
    expect(openTaxStore().exists()).toBe(false);
    expect(no.asked[0]).toContain("does not give tax advice");
    expect(no.asked[0]).toContain("Public nodes see the address");
    const yes = user();
    await taxCommand({ args: ["on", ACCOUNT], ctx: yes.ctx });
    // While the first read runs, nobody waits for it, and nothing is exported from half of it.
    await expect(taxCommand({ args: [], ctx: yes.ctx })).rejects.toThrow(/Nothing is recorded.* still being read/);
    await waitFor("the first read", () => yes.notes.length >= 2);
    expect(yes.notes[1]).toContain("0 transactions read");
    expect(openTaxStore().read().settings.addresses).toEqual([ACCOUNT]);
    await expect(taxCommand({ args: ["on", "rNope"], ctx: user().ctx })).rejects.toThrow("rNope is not an address");
  });

  test("xrp lent to a friend and paid back with more is recorded as a loan; a swap is not", async () => {
    const lent = { ...arrival({ id: "lent", quantity: "1", time: "2025-06-01T00:00:00Z" }), received: [], sent: [{ asset: "XRP", quantity: "100" }] };
    const back = arrival({ id: "back", quantity: "105", time: "2025-07-01T00:00:00Z" });
    const swapped = { ...arrival({ id: "swapped", quantity: "1", time: "2025-08-01T00:00:00Z" }), type: "OfferCreate", sent: [{ asset: "FOO.rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", quantity: "1" }] };
    const store = recording([arrival({ id: "bought", quantity: "100" }), lent, back, swapped]);
    store.append("quotes", [quote(back.time)]);
    store.append("answers", [{ entry: "bought", category: { kind: "buy", yen: 10000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
    const { run } = load();
    for (const entry of ["lent", "back"]) await run({ action: "answer", entry, category: { kind: "loan" } });
    for (const kind of ["loan", "vault", "none"]) await expect(run({ action: "answer", entry: "swapped", category: { kind } })).rejects.toThrow();
    expect(store.read().answers.has("swapped")).toBe(false);
    store.append("answers", [{ entry: "swapped", category: { kind: "ignore" }, note: null, at: "2026-01-01T00:00:00Z" }]);
    // 5 XRP at 300 yen came back beyond the principal; nothing was sold.
    const { report } = (await run({ action: "report", year: 2025 })).structuredContent;
    expect(report).toMatchObject({ income: 1500, revenue: 1500, cost: 0, open: [] });
    expect((report as { assets: unknown[] }).assets).toContainEqual(expect.objectContaining({ asset: "XRP", closing: { quantity: "105", yen: 11500 } }));
  });

  test("the report fits the schema the tool declares, with a yen fee beside a swap", async () => {
    recording();
    writeFileSync(join(cwd, "swap.csv"), "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/04/01 09:00:00,BUY,x,BTC,1,10000000,JPY,0,JPY,\n2025/04/02 09:00:00,BUY,x,ETH,1,0.05,BTC,50,JPY,\n");
    await taxCommand({ args: ["import", "swap.csv", "x"], ctx: user().ctx });
    openTaxStore().append("quotes", [{ ...quote("2025-04-02T00:00:00Z"), asset: "BTC", yen: "10000000" }, { ...quote("2025-04-02T00:00:00Z"), asset: "ETH", yen: "500000" }]);
    const { run, outputSchema } = load();
    const { structuredContent } = await run({ action: "report", year: 2025 });
    expect((structuredContent.report as { lines: object[] }).lines).toContainEqual(expect.objectContaining({ asset: "ETH", yenFee: 50 }));
    expect(compile(outputSchema).validate(structuredContent)).toMatchObject({ ok: true });
  });

  test("an imported exchange file becomes a finished year's files, once; the original is kept", async () => {
    const store = recording();
    writeFileSync(join(cwd, "trades.csv"), TRADES);
    const me = user();
    await taxCommand({ args: ["import", "trades.csv", "bitbank"], ctx: me.ctx });
    expect(me.notes[0]).toContain("2 trades from bitbank added");
    expect(readdirSync(join(store.folder, "imports"))).toHaveLength(1);
    await expect(taxCommand({ args: ["import", "trades.csv", "bitbank"], ctx: me.ctx })).rejects.toThrow("imported before");
    expect(requests).toBe(0);

    await taxCommand({ args: ["export", "2025"], ctx: me.ctx });
    const folder = join(cwd, "xrpler-tax-2025");
    const files = readdirSync(folder).sort();
    expect(files).toHaveLength(4);
    const freee = readFileSync(join(folder, files.find((f) => f.includes("freee"))!), "utf8");
    expect(freee.startsWith("[表題行],日付,伝票番号")).toBe(true);
    // Bought 1000 at 150, sold 500 at 180: 90,000 in, 75,000 of cost.
    expect(freee).toContain("15000,対象外,0,");
    await expect(taxCommand({ args: ["export", "2025"], ctx: me.ctx })).rejects.toThrow("exists already");
  });

  for (const [symbol, id] of [["RLUSD", "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"], ["USDC", "USDC.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE"]] as const) {
    for (const base of [symbol, id]) {
      test(`${base} bought on an exchange keeps its cost when it is sold on the ledger, and the other way round`, async () => {
        const store = recording();
        writeFileSync(join(cwd, "trades.csv"), `Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/04/01 09:00:00,BUY,x,${base},1000,150,JPY,0,JPY,\n2025/09/01 09:00:00,SELL,x,${base},400,170,JPY,10,${base},\n`);
        await taxCommand({ args: ["import", "trades.csv", "x"], ctx: user().ctx });
        const sold = { ...arrival({ id: "sold", quantity: "1", time: "2025-06-01T00:00:00Z" }), received: [], sent: [{ asset: id, quantity: "600" }] };
        const back = { ...arrival({ id: "back", quantity: "1", time: "2025-07-01T00:00:00Z" }), received: [{ asset: id, quantity: "10" }] };
        store.append("entries", [sold, back]);
        store.append("answers", [
          { entry: "sold", category: { kind: "sell", yen: 96000 }, note: null, at: "2026-01-01T00:00:00Z" },
          { entry: "back", category: { kind: "buy", yen: 1500 }, note: null, at: "2026-01-01T00:00:00Z" },
        ]);
        store.append("progress", readToTheEnd);
        const report = async () => (await load().run({ action: "report", year: 2025 })).structuredContent.report as { assets: { asset: string }[] };
        // 1000 at 150 and 10 at 150; 600 and 400 sold, 10 paid as a fee.
        expect(await report()).toMatchObject({ revenue: 164000, cost: 150000, expenses: 1500, open: [], assets: [{ asset: id, method: "total", closing: { quantity: "0", yen: 0 }, unexplained: "0" }] });
        expect((await report()).assets).toHaveLength(1);
        // The record itself keeps the name the file gave.
        expect(store.read().entries[0]!.received[0]!.asset).toBe(base.toUpperCase());
        // A method set for the exchange's name counts for the coin.
        store.append("settings", [{ ...store.read().settings, movingAverage: { [symbol]: "2026-03-01" } }]);
        expect(await report()).toMatchObject({ assets: [{ asset: id, method: "moving" }] });
      });
    }
  }

  test("an exchange's RLUSD reward without a yen price is valued as the ledger's", async () => {
    const store = recording();
    writeFileSync(join(cwd, "pay.csv"), "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/05/01 09:00:00,STAKING,x,RLUSD,2,,JPY,0,JPY,\n");
    await taxCommand({ args: ["import", "pay.csv", "x"], ctx: user().ctx });
    const asked: string[] = [];
    await sync({
      store,
      history: async () => ({ entries: [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true }),
      quote: async ({ asset, time }) => (asked.push(asset), { ...quote(time), asset, yen: "150" }),
    });
    expect(asked).toEqual(["RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"]);
    expect((await load().run({ action: "report", year: 2025 })).structuredContent.report).toMatchObject({ open: [], income: 300 });
  });

  test("an exchange's RLUSD and USDC bought or sold for yen ask nobody for a price", async () => {
    const store = recording();
    writeFileSync(join(cwd, "yen.csv"), "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/05/01 09:00:00,BUY,x,USDC,2,150,JPY,0,JPY,\n2025/05/02 09:00:00,SELL,x,RLUSD,1,150,JPY,0,JPY,\n2025/05/03 09:00:00,BUY,x,USDC,2,1,RLUSD,0,JPY,\n");
    await taxCommand({ args: ["import", "yen.csv", "x"], ctx: user().ctx });
    const asked: string[] = [];
    const { problems } = await sync({
      store,
      history: async () => ({ entries: [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true }),
      quote: async ({ asset, time }) => (asked.push(`${asset.split(".")[0]} ${time}`), undefined),
    });
    expect(problems).toEqual([]);
    // Only the trade without yen in it.
    expect(asked.sort()).toEqual(["RLUSD 2025-05-03T00:00:00Z", "USDC 2025-05-03T00:00:00Z"]);
  });

  test("a method set for the ledger's id wins over one for the exchange's name; a ledger token of another code stays apart", async () => {
    const id = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const other = id.replace("RLUSD", "rlusd");
    const store = recording([
      { ...arrival({ id: "real", quantity: "1" }), received: [{ asset: id, quantity: "10" }] },
      { ...arrival({ id: "other", quantity: "1" }), received: [{ asset: other, quantity: "7" }] },
    ]);
    store.append("answers", ["real", "other"].map((entry) => ({ entry, category: { kind: "buy" as const, yen: 1500 }, note: null, at: "2026-01-01T00:00:00Z" })));
    // In time for the name, too late for the id.
    store.append("settings", [{ ...store.read().settings, movingAverage: { [id]: "2030-01-01", RLUSD: "2026-03-01" } }]);
    const { assets } = (await load().run({ action: "report", year: 2025 })).structuredContent.report as { assets: { asset: string; method: string; closing: { quantity: string } }[] };
    expect(assets.map(({ asset, method, closing }) => [asset, method, closing.quantity])).toEqual([[id, "total", "10"], [other, "total", "7"]]);
  });

  test("a year that is not over is refused before anything is asked", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const time = "2026-01-05T00:00:00Z";
    const store = recording([arrival({ id: "a", quantity: "100", time })]);
    store.append("answers", [{ entry: "a", category: { kind: "buy", yen: 30000 }, note: null, at: time }]);
    const me = user();
    await expect(taxCommand({ args: ["export", "2026"], ctx: me.ctx })).rejects.toThrow("not complete");
    expect([me.asked, readdirSync(cwd)]).toEqual([[], []]);
  });

  test("a read cut short while pricing is finished by the next one, and a third adds nothing", async () => {
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT] }]);
    const later = { ...arrival({ id: "b", quantity: "2" }), time: "2025-06-01T00:00:00Z" };
    const history = async ({ network, after }: { network: string; after?: number }) => ({
      entries: network === "xrpl:mainnet" && after === undefined ? [arrival({ id: "a", quantity: "1" }), later] : [],
      through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" },
      complete: true,
    });
    const closing = new AbortController();
    const first = await sync({ store, history, signal: closing.signal, quote: async ({ time }) => (closing.abort(), quote(time)) });
    expect([first.added, first.priced, lastRead(store.read())]).toEqual([2, 1, undefined]);
    const next = { store, history, quote: async ({ time }: { time: string }) => quote(time) };
    expect(await sync(next)).toMatchObject({ added: 0, priced: 1, problems: [] });
    expect(lastRead(store.read())).toBeDefined();
    expect(await sync(next)).toMatchObject({ added: 0, priced: 0, problems: [] });
    expect(readFileSync(join(store.folder, "entries.jsonl"), "utf8").trim().split("\n")).toHaveLength(2);
  });

  test("a file that is not UTF-8 is refused with what to do about it, and nothing is stored", async () => {
    const store = recording();
    // "日時,種類" as Excel's plain CSV writes it in Japan: Shift_JIS.
    writeFileSync(join(cwd, "sjis.csv"), Uint8Array.of(0x93, 0xfa, 0x8e, 0x9e, 0x2c, 0x8e, 0xed, 0x97, 0xde));
    await expect(taxCommand({ args: ["import", "sjis.csv", "bitbank"], ctx: user().ctx })).rejects.toThrow("sjis.csv is not UTF-8");
    expect([store.read().entries, existsSync(join(store.folder, "imports"))]).toEqual([[], false]);
  });

  test("what could not be read is told in both languages", async () => {
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT] }]);
    const history = async ({ network }: { network: string }) => {
      if (network === "xahau:mainnet") throw new Error("HTTP 503");
      return { entries: [arrival({ id: "a", quantity: "1" })], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true };
    };
    const { problems } = await sync({ store, history, quote: async () => Promise.reject(new Error("bitbank answered 503")) });
    expect(problems).toEqual([
      { en: `xahau:mainnet ${ACCOUNT}: HTTP 503`, ja: `xahau:mainnet ${ACCOUNT} の取引を読めませんでした: HTTP 503` },
      { en: "XRP at 2025-05-01T00:00:00Z: bitbank answered 503", ja: "XRP の円の値段（日本時間 2025-05-01 09:00:00）を読めませんでした: bitbank answered 503" },
    ]);
  });

  test("after CoinGecko's 429 it is not asked again in that read, and that is told once", async () => {
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT] }]);
    const xah = (id: string, time: string): Entry => ({ ...arrival({ id, quantity: "1", time }), source: "xahau:mainnet", received: [{ asset: "XAH", quantity: "1" }] });
    const history = async ({ network }: { network: string }) => ({ entries: network === "xahau:mainnet" ? [xah("a", "2025-05-01T00:00:00Z"), xah("b", "2025-05-02T00:00:00Z")] : [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true });
    const fetcher = (async () => (requests++, new Response("", { status: 429 }))) as unknown as typeof fetch;
    const { problems, priceProblem } = await sync({ store, history, now: () => new Date("2025-12-31T00:00:00Z"), quote: (args) => readQuote({ ...args, fetcher }) });
    expect(requests).toBe(1);
    expect(problems).toEqual([{ en: "CoinGecko limits how often it is asked (429): the prices left are asked for on the next read.", ja: "CoinGecko への問い合わせが多すぎると断られました（429）。残りの値段は、次に読むときに調べます。" }]);
    expect(store.read().entries.map((entry) => priceProblem(entry)?.en.startsWith("XAH at 2025-05-0"))).toEqual([true, true]);
  });

  test("part of a history is kept, told, and not marked as read", async () => {
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT] }]);
    const history = async ({ network }: { network: string }) => ({
      entries: network === "xrpl:mainnet" ? [arrival({ id: "a", quantity: "1" })] : [],
      through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" },
      complete: network !== "xrpl:mainnet",
    });
    const { added, problems } = await sync({ store, history, quote: async ({ time }) => quote(time) });
    expect([added, problems.map(({ en }) => en)]).toEqual([1, [`xrpl:mainnet ${ACCOUNT}: the node lacks part of the history, so the records are incomplete.`]]);
    expect(problems[0]!.ja).toContain("履歴の一部がない");
    expect([...store.read().progress.keys()]).toEqual([`xahau:mainnet ${ACCOUNT}`]);
    // One network alone does not make the records up to date.
    expect(lastRead(store.read())).toBeUndefined();
  });

  test("a price site that is down is told and asked again later, and its entries are not taken for ones without a price", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, recording: true, addresses: [ACCOUNT] }]);
    store.append("entries", [{ ...arrival({ id: "swap", quantity: "1" }), sent: [{ asset: "AAA.rA", quantity: "4" }] }]);
    const answering = (status: number) =>
      (globalThis.fetch = (async (url: string | URL) => (requests++, new Response("", { status: String(url).includes("bitbank") ? status : 404 }))) as unknown as typeof fetch);
    answering(500);
    const me = user({ pick: "Swapped", typed: "900" });
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect([me.asked, me.notes.length]).toEqual([[], 1]);
    // Its own reason, not the first problem of the read (here the ledger nodes failed too).
    expect(me.notes[0]).toBe("1 entries wait for their yen price and are not asked about yet. XRP at 2025-05-01T00:00:00Z: bitbank answered 500");

    // Just failed: told again, without asking the sites again.
    const before = requests;
    const { content } = await load().run({ action: "report", year: 2025 });
    expect(content[0]!.text).toContain("Problem: XRP at 2025-05-01T00:00:00Z: bitbank answered 500");
    expect(requests).toBe(before);

    // Minutes later the site answers that it has no price for that day: now only the user knows.
    setSystemTime(new Date("2026-12-22T00:06:00Z"));
    answering(404);
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect(me.asked[0]).toContain("No yen price was found");
  });

  for (const { day, before, after, rates } of [
    { day: "a working day before noon", before: "2026-07-15T00:40:00Z", after: "2026-07-15T05:00:00Z", rates: "July 15, 2026" },
    { day: "a Saturday", before: "2026-07-18T00:40:00Z", after: "2026-07-20T00:40:00Z", rates: "July 17, 2026" },
  ]) {
    test(`RLUSD received on ${day} waits for the dollar rate instead of being asked about`, async () => {
      const RLUSD = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
      const received = new Date(Date.parse(before) - 600_000).toISOString();
      setSystemTime(new Date(before));
      const store = openTaxStore();
      store.append("settings", [{ ...store.read().settings, recording: true, addresses: [ACCOUNT] }]);
      store.append("entries", [{ ...arrival({ id: "pay", quantity: "1", time: received }), received: [{ asset: RLUSD, quantity: "1000" }] }]);
      store.append("answers", [{ entry: "pay", category: { kind: "income" }, note: null, at: before }]);
      let page = { asOf: rates, tts: "151.00", ttb: "149.00" };
      const answered = page;
      if (rates === "July 15, 2026") page = { asOf: rates, tts: "-", ttb: "-" };
      globalThis.fetch = (async (url: string | URL) =>
        String(url).includes("murc-kawasesouba")
          ? new Response(`<p>As of ${page.asOf}</p><table><tr><td>USD</td><td>${page.tts}</td><td>${page.ttb}</td></tr></table>`)
          : new Response("", { status: 404 })) as unknown as typeof fetch;
      const me = user({ typed: "100000" });
      await taxCommand({ args: ["questions", "2026"], ctx: me.ctx });
      expect(me.asked).toEqual([]);
      expect(me.notes[0]).toContain("1 entries wait for their yen price and are not asked about yet.");
      expect(me.notes[0]).toContain("is not out yet");
      // Asked again soon after: still waiting, not a price nobody has.
      expect((await load().run({ action: "questions", year: 2026 })).structuredContent.questions).toEqual([]);

      setSystemTime(new Date(after));
      page = answered;
      expect((await load().run({ action: "report", year: 2026 })).structuredContent.report).toMatchObject({ open: [], income: 150000 });
    });
  }

  test("a dollar rate still to come is told in the user's language", async () => {
    const store = recording([arrival({ id: "pay", quantity: "1" })]);
    const { problems } = await sync({
      store,
      history: async () => ({ entries: [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true }),
      quote: async () => {
        throw new NotYetPublished({ en: "not out yet", ja: "まだ出ていません" });
      },
    });
    expect(problems).toEqual([{ en: "XRP at 2025-05-01T00:00:00Z: not out yet", ja: expect.stringMatching(/まだ出ていません$/) as unknown as string }]);
  });

  test("records of the first format are read again from the ledger, and the user hears once which finished years changed", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const hash = "AB".repeat(32);
    const id = `xrpl:mainnet:${ACCOUNT}:${hash}`;
    const store = recording([{ ...arrival({ id, quantity: "200" }), hash }]);
    store.append("answers", [{ entry: id, category: { kind: "income" }, note: null, at: "2026-01-01T00:00:00Z" }]);
    store.append("quotes", [quote()]);
    for (const name of ["entries", "progress"]) {
      const file = join(store.folder, `${name}.jsonl`);
      writeFileSync(file, readFileSync(file, "utf8").replaceAll('"v":2', '"v":1'));
    }
    const tx = {
      hash, ledger_index: 5, close_time_iso: "2025-05-01T00:00:00Z", tx_json: { TransactionType: "Payment", Account: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", Destination: ACCOUNT, Fee: "12" },
      meta: { TransactionResult: "tesSUCCESS", AffectedNodes: [{ CreatedNode: { LedgerEntryType: "AccountRoot", LedgerIndex: "AA", NewFields: { Account: ACCOUNT, Balance: "100000000" } } }] },
    };
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const { method } = JSON.parse(String(init?.body)) as { method: string };
      const mine = String(url).includes("xrplcluster");
      const result =
        method === "ledger" ? { ledger_index: 9, ledger: { close_time_iso: "2026-12-22T00:00:00Z" } }
        : method === "account_tx" ? { ledger_index_min: 1, ledger_index_max: 9, transactions: mine ? [tx] : [] }
        : { error: "actNotFound", error_message: "Account not found.", status: "error" };
      return Response.json({ result: { status: "success", ...result } });
    }) as unknown as typeof fetch;
    const said = (await load().run({ action: "report", year: 2025 })).content[0]!.text;
    expect(said).toContain("The records were read again with corrected rules");
    expect(said).toContain("2025 profit 60,000 円 → 30,000 円");
    expect(store.read().entries).toHaveLength(1);
    expect((await load().run({ action: "report", year: 2025 })).content[0]!.text).not.toContain("read again");
  });

  test("trades imported just after a full read are priced before anyone is asked about them", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const store = recording();
    setSystemTime(new Date("2026-12-22T00:01:00Z"));
    writeFileSync(join(cwd, "pay.csv"), "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/05/01 09:00:00,STAKING,x,XRP,2,,JPY,0,JPY,\n");
    await taxCommand({ args: ["import", "pay.csv", "x"], ctx: user().ctx });
    let status = 500;
    globalThis.fetch = (async (url: string | URL) => {
      if (!String(url).includes("bitbank")) return new Response("", { status: 404 });
      if (status !== 200) return new Response("", { status });
      const start = Date.parse("2025-05-01T00:00:00Z");
      return Response.json({ success: 1, data: { candlestick: [{ type: "1min", ohlcv: [["300", "300", "300", "300", "1", start]] }] } });
    }) as unknown as typeof fetch;
    const me = user();
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect([me.asked, me.notes.length]).toEqual([[], 1]);
    expect(me.notes[0]).toContain("bitbank answered 500");

    // A second import within the pause after that failure is not held back by it.
    setSystemTime(new Date("2026-12-22T00:02:00Z"));
    status = 200;
    writeFileSync(join(cwd, "more.csv"), "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/05/01 09:00:00,STAKING,x,XRP,3,,JPY,0,JPY,\n");
    await taxCommand({ args: ["import", "more.csv", "x"], ctx: user().ctx });
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect(me.asked).toEqual([]);
    expect(store.read().quotes.map((q) => q.yen)).toEqual(["300"]);
    expect((await load().run({ action: "report", year: 2025 })).structuredContent.report).toMatchObject({ open: [], income: 1500 });
  });

  test("trades imported while a read is pricing count as added after it", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT] }]);
    const history = async ({ network }: { network: string }) => ({ entries: network === "xrpl:mainnet" ? [arrival({ id: "a", quantity: "1" })] : [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true });
    const late = { ...arrival({ id: "late", quantity: "1", time: "2025-06-01T00:00:00Z" }), account: null };
    const { priceProblem } = await sync({
      store,
      history,
      quote: async ({ time }) => {
        setSystemTime(new Date("2026-12-22T00:01:00Z"));
        store.append("entries", [late]);
        return quote(time);
      },
    });
    const records = store.read();
    expect(Date.parse(records.lastAdded!)).toBeGreaterThan(lastRead(records)!.getTime());
    expect(records.entries.map((entry) => priceProblem(entry)?.en)).toEqual([undefined, "Its price has not been asked for yet: run this again."]);
  });

  test("an export says first which records are damaged", async () => {
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    store.append("answers", [{ entry: "a", category: { kind: "buy", yen: 30000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
    appendFileSync(join(store.folder, "entries.jsonl"), '{"v":1,"at":"20\n');
    const no = user({ agree: false });
    await taxCommand({ args: ["export", "2025"], ctx: no.ctx });
    expect(no.asked).toHaveLength(1);
    expect(no.asked[0]).toContain("entries.jsonl line 2 is damaged");
    expect(readdirSync(cwd)).toEqual([]);
    expect((await load().run({ action: "export", year: 2025 })).content[0]!.text).toContain("Problem: entries.jsonl line 2 is damaged");
    const late = user();
    await expect(taxCommand({ args: ["export", "2025"], ctx: late.ctx })).rejects.toThrow("exists already");
    expect(late.asked).toEqual([]);
  });

  describe("an export of a year whose end was never read", () => {
    /** Last read at 19:00 on 31 December in Japan; one entry, explained. */
    const readBeforeTheEnd = () => {
      const store = openTaxStore();
      const at = new Date("2025-12-31T10:00:00Z");
      store.append("settings", [{ ...store.read().settings, recording: true, addresses: [ACCOUNT] }]);
      store.append("entries", [arrival({ id: "a", quantity: "100" })], at);
      store.append("quotes", [quote()]);
      store.append("answers", [{ entry: "a", category: { kind: "buy", yen: 30000 }, note: null, at: at.toISOString() }]);
      store.append("progress", readToTheEnd.map((read) => ({ ...read, time: at.toISOString() })), at);
      return store;
    };
    const gap = "Transactions and their prices were last read in full up to 2025-12-31 19:00:00 (JST): any later ones of 2025 can be missing or without a price.";
    const written = () => existsSync(join(cwd, "xrpler-tax-2025"));

    test("reads again, however recent the last read was, and then has nothing to ask", async () => {
      const store = readBeforeTheEnd();
      setSystemTime(new Date("2025-12-31T15:30:00Z"));
      globalThis.fetch = (async (_url: string, init: RequestInit) => {
        requests++;
        const { method, params } = JSON.parse(String(init.body)) as { method: string; params: [{ ledger_index_min?: number }] };
        const result = method === "ledger" ? { ledger_index: 9, ledger: { close_time_iso: "2025-12-31T15:30:00Z" } } : { ledger_index_min: params[0].ledger_index_min, ledger_index_max: 9, transactions: [] };
        return Response.json({ result: { ...result, status: "success", validated: true } });
      }) as unknown as typeof fetch;
      const me = user();
      await taxCommand({ args: ["export", "2025"], ctx: me.ctx });
      expect([requests, me.asked, written()]).toEqual([4, [], true]);
      expect(store.read().progress.get(`xrpl:mainnet ${ACCOUNT}`)?.time).toBe("2025-12-31T15:30:00Z");
      // Covered now: the next one asks the nodes nothing.
      rmSync(join(cwd, "xrpler-tax-2025"), { recursive: true });
      expect((await load().run({ action: "export" })).structuredContent.problems).toEqual([]);
      expect(requests).toBe(4);
    });

    test("says so before writing when the nodes do not answer", async () => {
      readBeforeTheEnd();
      setSystemTime(new Date("2025-12-31T15:30:00Z"));
      const no = user({ agree: false });
      await taxCommand({ args: ["export"], ctx: no.ctx });
      expect(requests).toBeGreaterThan(0);
      expect(no.asked).toHaveLength(1);
      expect(no.asked[0]).toContain(gap);
      expect(written()).toBe(false);
    });

    test("does not blame the transactions alone when they were read and only a price was not", async () => {
      const store = readBeforeTheEnd();
      setSystemTime(new Date("2026-01-05T03:00:00Z"));
      store.append("entries", [{ ...arrival({ id: "b", quantity: "1" }), time: "2026-01-05T01:00:00Z" }]);
      globalThis.fetch = (async (_url: string, init?: RequestInit) => {
        if (!init?.body) return new Response("down", { status: 503 });
        const { method, params } = JSON.parse(String(init.body)) as { method: string; params: [{ ledger_index_min?: number }] };
        const result = method === "ledger" ? { ledger_index: 9, ledger: { close_time_iso: "2026-01-05T03:00:00Z" } } : { ledger_index_min: params[0].ledger_index_min, ledger_index_max: 9, transactions: [] };
        return Response.json({ result: { ...result, status: "success", validated: true } });
      }) as unknown as typeof fetch;
      const no = user({ agree: false });
      await taxCommand({ args: ["export", "2025"], ctx: no.ctx });
      expect(no.asked[0]).toContain("XRP at 2026-01-05T01:00:00Z: ");
      expect(no.asked[0]).not.toContain("xrpl:mainnet");
      expect(no.asked[0]).toContain(gap);
      const { structuredContent } = await load().run({ action: "export", year: 2025 });
      expect(structuredContent.problems).toContain(gap);
    });

    test("says so while recording is off, to the user and to the model, without reading", async () => {
      const store = readBeforeTheEnd();
      setSystemTime(new Date("2026-02-01T00:00:00Z"));
      await taxCommand({ args: ["off"], ctx: user().ctx });
      const no = user({ agree: false });
      await taxCommand({ args: ["export", "2025"], ctx: no.ctx });
      expect(no.asked[0]).toContain(`${gap} Recording is off: /xrp tax on reads them.`);
      expect(written()).toBe(false);
      const { content, structuredContent } = await load().run({ action: "export", year: 2025 });
      expect(content[0]!.text).toContain(`Problem: ${gap}`);
      expect([(structuredContent.files as string[]).length, requests]).toEqual([4, 0]);
      // An account whose first read never finished has no such date.
      rmSync(join(cwd, "xrpler-tax-2025"), { recursive: true });
      store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT, "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"] }]);
      expect((await load().run({ action: "export", year: 2025 })).content[0]!.text).toContain("Problem: Not every recorded account has been read in full yet, prices included: transactions of 2025 can be missing or without a price.");
    });

    test("has nothing to say to a user who only imports exchange files", async () => {
      const store = openTaxStore();
      store.append("settings", [store.read().settings]);
      writeFileSync(join(cwd, "trades.csv"), TRADES);
      const me = user();
      await taxCommand({ args: ["import", "trades.csv", "bitbank"], ctx: me.ctx });
      await taxCommand({ args: ["export", "2025"], ctx: me.ctx });
      expect([me.asked, requests, written()]).toEqual([[], 0, true]);
    });
  });

  test("the model hears how many entries its export leaves out", async () => {
    recording([arrival({ id: "a", quantity: "100" })]);
    expect((await load().run({ action: "export", year: 2025 })).content[0]!.text).toContain("1 entries the user has not explained");
  });

  test("pi loads this module once per extension: a read started in one copy is seen by the other", async () => {
    // Not a literal: tsc looks for a file of that name.
    const copy = "../extensions/tax.ts?copy";
    const other = (await import(copy)) as typeof import("../extensions/tax.ts");
    expect(other.taxCommand).not.toBe(taxCommand);
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    store.append("answers", [{ entry: "a", category: { kind: "buy", yen: 30000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    globalThis.fetch = (async () => (requests++, await held, new Response("", { status: 404 }))) as unknown as typeof fetch;
    const me = user();
    await taxCommand({ args: ["on", ACCOUNT], ctx: me.ctx });
    await expect(other.taxCommand({ args: ["export", "2025"], ctx: user().ctx })).rejects.toThrow("still being read");
    answer();
    await waitFor("the held read", () => me.notes.length >= 2);
    await other.taxCommand({ args: ["export", "2025"], ctx: user().ctx });
    expect(existsSync(join(cwd, "xrpler-tax-2025"))).toBe(true);
  });

  test("off stops the reading and nothing else, still prices what is recorded, and on again takes up the same accounts", async () => {
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    const me = user();
    // Read longer ago than a session waits before reading again.
    store.append("progress", readToTheEnd, new Date(Date.now() - 7 * 3_600_000));
    await taxCommand({ args: ["off"], ctx: me.ctx });
    expect(store.read().settings).toMatchObject({ recording: false, addresses: [ACCOUNT] });
    const asked: string[] = [];
    // bitbank without that day: the entry stays without a price, and nobody asks again for a while.
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => (asked.push(`${String(url)} ${String(init?.body ?? "")}`), Response.json({ success: 0, data: { code: 10000 } }, { status: 404 }))) as unknown as typeof fetch;
    expect(await taxCommand({ args: ["2025"], ctx: me.ctx })).toBeFunction();
    const once = asked.length;
    expect(once).toBeGreaterThan(0);
    expect(asked.every((request) => request.startsWith("https://public.bitbank.cc/") && !request.includes(ACCOUNT))).toBe(true);
    await taxCommand({ args: ["2025"], ctx: me.ctx });
    await load().start(me.ctx);
    expect(asked).toHaveLength(once);
    const second = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT, second] }]);
    await taxCommand({ args: ["on"], ctx: me.ctx });
    expect(me.asked.at(-1)).toContain(`${ACCOUNT}, ${second}`);
    expect(store.read().settings).toMatchObject({ recording: true, addresses: [ACCOUNT, second] });
    await waitFor("the read after turning on", () => me.notes.some((note) => note.includes("transactions read")));
  });

  test("a second file covering the same days adds only what is new, or everything when the user says so", async () => {
    const store = recording();
    const LATER = "2025/07/01 09:00:00,BUY,bitbank,XRP,1,200,JPY,0,JPY,\n";
    writeFileSync(join(cwd, "a.csv"), TRADES);
    writeFileSync(join(cwd, "b.csv"), TRADES + LATER);
    writeFileSync(join(cwd, "c.csv"), `${TRADES}\n`);
    await taxCommand({ args: ["import", "a.csv", "bitbank"], ctx: user().ctx });
    const skip = user({ pick: "Leave them out" });
    await taxCommand({ args: ["import", "b.csv", "bitbank"], ctx: skip.ctx });
    expect(skip.asked[0]).toContain("2 of 3 trades");
    expect(store.read().entries).toHaveLength(3);
    await taxCommand({ args: ["import", "c.csv", "bitbank"], ctx: user({ pick: "Add them" }).ctx });
    expect(store.read().entries).toHaveLength(5);
    // Escape adds nothing, and the file can be tried again.
    writeFileSync(join(cwd, "d.csv"), `${TRADES}\n\n`);
    await taxCommand({ args: ["import", "d.csv", "bitbank"], ctx: user({ pick: "no such option" }).ctx });
    expect(store.read().entries).toHaveLength(5);
  });

  test("a swap without a yen price is asked about, and its yen is needed", async () => {
    const store = recording([{ ...arrival({ id: "swap", quantity: "1" }), received: [{ asset: "BBB.rB", quantity: "7" }], sent: [{ asset: "AAA.rA", quantity: "4" }] }]);
    const me = user({ pick: "Swapped", typed: "900" });
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect(me.asked[0]).toContain("No yen price was found");
    expect(store.read().answers.get("swap")!.category).toEqual({ kind: "trade", yen: 900 });
    expect((await load().run({ action: "report", year: 2025 })).structuredContent.report).toMatchObject({ open: [], revenue: 900 });
  });

  for (const liquidity of ["exchange", "hold"] as const) {
    test(`an AMM withdrawal with one unpriced token is asked about and resolved by the yen for all of it: ${liquidity}`, async () => {
      const LP = `03${"A".repeat(38)}.rAMM`;
      const time = "2025-05-01T00:00:00Z";
      const store = recording([
        { ...arrival({ id: "lp", quantity: "1", time: "2025-04-01T00:00:00Z" }), received: [{ asset: LP, quantity: "7" }] },
        { ...arrival({ id: "wd", quantity: "10", time }), type: "AMMWithdraw", received: [{ asset: "XRP", quantity: "10" }, { asset: "TOK.rT", quantity: "4" }], sent: [{ asset: LP, quantity: "7" }], counterparty: null },
      ]);
      store.append("settings", [{ ...store.read().settings, liquidity }]);
      store.append("answers", [{ entry: "lp", category: { kind: "buy", yen: 1000 }, note: null, at: time }]);
      store.append("quotes", [quote(time)]);
      const { run } = load();
      const ask = async () => ((await run({ action: "questions", year: 2025 })).structuredContent.questions as { text: string; options: { category: { kind: string }; asks?: string }[] }[])[0]!;
      const first = await ask();
      expect(first.text).toContain("10 XRP + 4 TOK");
      expect(first.options.map((o) => [o.category.kind, o.asks])).toEqual([["trade", "yen"], ["ignore", undefined]]);

      // Below the 3,000 yen the XRP alone was worth: still open, and the question says why.
      await run({ action: "answer", entry: "wd", category: { ...first.options[0]!.category, yen: 2999 } });
      expect((await ask()).text).toContain("2999 yen");

      const me = user({ pick: "AMM", typed: "5000" });
      await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
      const report = (await run({ action: "report", year: 2025 })).structuredContent.report as { assets: { asset: string; acquired: unknown }[] };
      expect(report).toMatchObject(liquidity === "hold" ? { open: [], revenue: 4000, income: 4000, cost: 0 } : { open: [], revenue: 5000, income: 0, cost: 1000 });
      expect(report.assets.find((a) => a.asset === "TOK.rT")!.acquired).toEqual({ quantity: "4", yen: 2000 });
    });
  }

  test("the user explains an arrival in their own words, and the figures follow", async () => {
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    store.append("quotes", [quote()]);
    const report = async () => ((await load().run({ action: "report", year: 2025 })).structuredContent.report as { open: unknown[]; assets: { closing: unknown }[]; income: number });
    expect((await report()).open).toHaveLength(1);
    const me = user({ pick: "Bought", typed: "１５，０００円" });
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect(store.read().answers.get("a")?.category).toEqual({ kind: "buy", yen: 15000 });
    expect(await report()).toMatchObject({ open: [], income: 0, assets: [{ closing: { quantity: "100", yen: 15000 } }] });
    expect([me.asked.length, me.notes]).toEqual([1, ["Thank you. /xrp tax shows the new figures."]]);
    // Explained: not asked again.
    await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
    expect([me.asked.length, me.notes.at(-1)]).toEqual([1, "Nothing to explain."]);
  });

  test("a yen amount that is not a whole positive number, in either width, is refused", async () => {
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    store.append("quotes", [quote()]);
    for (const typed of ["１５００．５", "－１５００", "-1500", "1.5"]) {
      const me = user({ pick: "Bought", typed });
      await taxCommand({ args: ["questions", "2025"], ctx: me.ctx });
      expect(me.notes[0]).toBe(`Not a whole yen amount: ${typed}`);
    }
    expect(store.read().answers.has("a")).toBe(false);
  });

  test("a payment worth less than a yen is not asked about; one whose price is unknown is, an airdrop among the choices", async () => {
    const unpriced = { ...arrival({ id: "unpriced", quantity: "1" }), received: [{ asset: "FOO.rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", quantity: "0.000001" }] };
    const store = recording([arrival({ id: "dust", quantity: "0.000001" }), arrival({ id: "real", quantity: "2" }), unpriced]);
    store.append("quotes", [quote()]);
    const { structuredContent } = await load().run({ action: "questions", year: 2025 });
    const questions = structuredContent.questions as { entry: Entry; options: { category: { kind: string } }[] }[];
    expect(questions.map((q) => q.entry.id)).toEqual(["real", "unpriced"]);
    expect(questions[1]!.options.map((o) => o.category.kind)).toContain("airdrop");
  });

  test("the model can store what the user said, but not invent entries or settings", async () => {
    const store = recording([arrival({ id: "a", quantity: "100" })]);
    const { run } = load();
    await expect(run({ action: "answer", entry: "nope", category: { kind: "self" } })).rejects.toThrow("No recorded entry");
    await expect(run({ action: "answer", entry: "a", category: { kind: "sell", yen: 100 } })).rejects.toThrow("Not stored: sell is for something sent, and this entry only received.");
    await run({ action: "answer", entry: "a", category: { kind: "self" }, note: "my other wallet" });
    expect(store.read().answers.get("a")).toMatchObject({ category: { kind: "self" }, note: "my other wallet" });
    await expect(run({ action: "settings", settings: { taxRate: 20 } })).rejects.toThrow("Unknown settings: taxRate");
    for (const settings of [{ recording: true }, { addresses: ["rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J"], liquidity: "hold" }]) await expect(run({ action: "settings", settings })).rejects.toThrow("Only the user starts recording");
    for (const own of ["rNope", `${ACCOUNT}:`, `${ACCOUNT}:0x0`, `${ACCOUNT}:abc`]) await expect(run({ action: "settings", settings: { ownAddresses: [own] } })).rejects.toThrow();
    await run({ action: "settings", settings: { ownAddresses: [`${ACCOUNT}:12345`] } });
    await expect(run({ action: "settings", settings: { liquidity: "whatever" } })).rejects.toThrow("Settings:");
    expect(((await run({ action: "settings", settings: { liquidity: "hold" } })).structuredContent.settings as { liquidity: string }).liquidity).toBe("hold");
  });

  describe("a payment out in XRP that arrived as RLUSD", () => {
    const RLUSD = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const other = "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe";
    const at = "2025-06-01T00:00:00Z";
    type Report = { open: { entry: string; reason: string }[]; revenue: number; cost: number; assets: { asset: string; closing: unknown }[] };
    const setUp = (fields: Partial<Entry> = {}) => {
      const moved = { ...arrival({ id: "moved", quantity: "1", time: at }), received: [], sent: [{ asset: "XRP", quantity: "100" }], otherSide: [{ asset: RLUSD, quantity: "100" }], ...fields };
      const store = recording([arrival({ id: "bought", quantity: "1000" }), moved]);
      store.append("quotes", [{ ...quote(at), asset: RLUSD, yen: "150" }]);
      store.append("answers", [{ entry: "bought", category: { kind: "buy", yen: 100_000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
      const { run } = load();
      return { store, run, report: async () => (await run({ action: "report", year: 2025 })).structuredContent.report as Report };
    };
    const stored = { entry: "moved", category: { kind: "self" as const }, note: "my wallet", at: "2026-01-02T00:00:00Z" };
    const closing = ({ assets }: Report, asset: string) => assets.find((a) => a.asset === asset)?.closing;

    test("cannot be stored as a move between own accounts; the refusal says what arrived and what to do", async () => {
      const { store, run } = setUp();
      const refused = run({ action: "answer", entry: "moved", category: { kind: "self" } });
      await expect(refused).rejects.toThrow(/Not stored: .*100 XRP was sent and 100 RLUSD arrived.*\/xrp tax own rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe/);
      expect(store.read().answers.has("moved")).toBe(false);
      await run({ action: "answer", entry: "moved", category: { kind: "spend" } });
    });

    test("already stored as one, it is asked about again, and is the exchange once the address is registered", async () => {
      const { store, run, report } = setUp();
      store.append("answers", [stored]);
      const before = await report();
      expect(before.open).toMatchObject([{ entry: "moved", reason: "category" }]);
      expect([before.revenue, before.cost, closing(before, "XRP")]).toEqual([0, 0, { quantity: "1000", yen: 100_000 }]);
      const asked = (await run({ action: "questions", year: 2025 })).structuredContent.questions as { text: string; options: { category: { kind: string } }[] }[];
      expect(asked[0]!.text).toContain("100 RLUSD arrived");
      expect(asked[0]!.text).toContain("answered before");
      expect(asked[0]!.options.map((o) => o.category.kind)).toEqual(["spend", "sell", "giftGiven", "lost"]);

      await taxCommand({ args: ["own", other], ctx: user().ctx });
      const after = await report();
      expect(after.open).toEqual([]);
      expect([after.revenue, after.cost]).toEqual([15_000, 10_000]);
      expect([closing(after, "XRP"), closing(after, RLUSD)]).toEqual([{ quantity: "900", yen: 90_000 }, { quantity: "100", yen: 15_000 }]);
      // The answer itself is still what the user gave.
      expect(store.read().answers.get("moved")).toMatchObject({ category: { kind: "self" }, note: "my wallet" });
    });

    test("corrected from another answer, it is the exchange once registered and answered `trade`, as the refusal says", async () => {
      const { run, report } = setUp();
      await run({ action: "answer", entry: "moved", category: { kind: "spend" } });
      await expect(run({ action: "answer", entry: "moved", category: { kind: "self" } })).rejects.toThrow(/already has another answer.*after registering.*`trade`/);
      await taxCommand({ args: ["own", other], ctx: user().ctx });
      await run({ action: "answer", entry: "moved", category: { kind: "trade" } });
      const after = await report();
      expect([after.open, after.revenue, after.cost]).toEqual([[], 15_000, 10_000]);
      expect(closing(after, RLUSD)).toEqual({ quantity: "100", yen: 15_000 });
    });

    test("in one asset, whatever the issuer kept, it is still a move", async () => {
      const { store, run, report } = setUp({ sent: [{ asset: RLUSD, quantity: "100" }], otherSide: [{ asset: RLUSD, quantity: "99" }] });
      await run({ action: "answer", entry: "moved", category: { kind: "self" } });
      expect(store.read().answers.get("moved")?.category).toEqual({ kind: "self" });
      expect((await report()).open).toEqual([]);
    });
  });

  test("a 移動平均法 notification is refused for a day that does not exist, and warned about for an asset not on record", async () => {
    const store = recording([arrival({ id: "a", quantity: "1" }), { ...arrival({ id: "b", quantity: "1" }), account: null, received: [{ asset: "RLUSD", quantity: "1" }] }]);
    const { run } = load();
    const notify = async (movingAverage: Record<string, string>) => (await run({ action: "settings", settings: { movingAverage } })).content[0]!.text;
    for (const day of ["2027-13-45", "2026-02-29"]) await expect(notify({ XRP: day })).rejects.toThrow(`${day} (XRP) is not a day on the calendar.`);
    expect(store.read().settings.movingAverage).toEqual({});
    expect(await notify({ xrp: "2026-02-01" })).toStartWith("xrp is not in the records, so this 移動平均法 notification changes nothing until it is. The records have XRP: names must match, capitals included.\nSettings:");
    // Saved all the same: a notification can come before the first purchase.
    expect(await notify({ NOPE: "2026-02-01", XRP: "2026-02-01" })).toStartWith("NOPE is not in the records, so this 移動平均法 notification changes nothing until it is.\nSettings:");
    expect(store.read().settings.movingAverage).toEqual({ NOPE: "2026-02-01", XRP: "2026-02-01" });
    // An exchange's name and the ledger's id are one coin.
    expect(await notify({ XRP: "2026-02-01", RLUSD: "2026-02-01" })).toStartWith("Settings:");
    expect(await notify({ "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De": "2026-02-01" })).toStartWith("Settings:");
    // A day stored before it was checked does not stand in the way of another setting.
    store.append("settings", [{ ...store.read().settings, movingAverage: { XRP: "2027-13-45" } }]);
    expect((await run({ action: "settings", settings: { airdrop: "zero" } })).content[0]!.text).toStartWith("Settings:");
  });

  test("a new price source leaves the values already recorded, and says so", async () => {
    const store = recording([arrival({ id: "a", quantity: "1" })]);
    const { run } = load();
    const change = async (priceSource: string) => (await run({ action: "settings", settings: { priceSource } })).content[0]!.text;
    expect(await change("gmo")).toStartWith("Settings:");
    store.append("quotes", [quote()]);
    expect(await change("bitbank")).toStartWith("Yen values already recorded stay as they are; bitbank is used for what is priced from now on");
    expect(await change("bitbank")).toStartWith("Settings:");
    expect(store.read().quotes).toEqual([quote()]);
  });

  test("a settings change that rewrites a year that is over says which figures change", async () => {
    setSystemTime(new Date("2026-12-22T00:00:00Z"));
    const other = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const out = { ...arrival({ id: "out", quantity: "2", time: "2025-06-01T00:00:00Z" }), received: [], sent: [{ asset: "XRP", quantity: "2" }], fee: { asset: "XRP", quantity: "1" }, counterparty: other };
    recording([arrival({ id: "a", quantity: "10" }), out]).append("answers", [{ entry: "a", category: { kind: "buy", yen: 1000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
    const me = user();
    // Now a move between the user's own accounts, whose fee is an expense.
    await taxCommand({ args: ["own", other], ctx: me.ctx });
    expect(me.notes[1]).toBe("This changes years that are over, filed or not: 2025 profit 0 円 → -100 円, closing value 1,000 円 → 900 円.");
    const { run } = load();
    expect((await run({ action: "settings", settings: { networkFee: "quantity" } })).content[0]!.text).toStartWith("This changes years that are over, filed or not: 2025 profit -100 円 → 0 円, closing value 900 円 → 1,000 円.\nSettings:");
    expect((await run({ action: "settings", settings: { priceSource: "gmo" } })).content[0]!.text).toStartWith("Settings:");
  });

  test("typed arguments that are not right are answered in words", async () => {
    recording();
    await expect(taxCommand({ args: ["own", "notanaddress"], ctx: user().ctx })).rejects.toThrow("notanaddress is not an address. Give your other address: /xrp tax own r…");
    await expect(taxCommand({ args: ["own", `${ACCOUNT}:abc`], ctx: user().ctx })).rejects.toThrow(`${ACCOUNT}:abc is not an address.`);
    await expect(taxCommand({ args: ["own"], ctx: user().ctx })).rejects.toThrow("Give your other address");
    await expect(taxCommand({ args: ["import", "missing.csv", "x"], ctx: user().ctx })).rejects.toThrow("missing.csv cannot be read; nothing was added.");
  });

  test("the year's panel shows each figure in its own row, what is held, and how many entries it leaves out", async () => {
    const sold = { ...arrival({ id: "sold", quantity: "1", time: "2025-06-01T00:00:00Z" }), received: [], sent: [{ asset: "XRP", quantity: "40" }] };
    const store = recording([arrival({ id: "bought", quantity: "100" }), sold, arrival({ id: "open", quantity: "7", time: "2025-07-01T00:00:00Z" })]);
    const at = "2026-01-01T00:00:00Z";
    store.append("answers", [{ entry: "bought", category: { kind: "buy", yen: 30_000 }, note: null, at }, { entry: "sold", category: { kind: "sell", yen: 20_000 }, note: null, at }]);
    const draw = (await taxCommand({ args: ["2025"], ctx: user().ctx }))!;
    // 100 XRP at 300 yen each: the 40 sold cost 12,000 and the 60 left 18,000.
    expect(draw(plain, 80).slice(1, 9).map((line) => line.replace(/^│ | *│$/g, "").replace(/ {2,}/g, "  "))).toEqual([
      "revenue  20,000 円",
      "cost  12,000 円",
      "expenses  0 円",
      "difference  8,000 円",
      "",
      "XRP  60  (cost 18,000 円)",
      "",
      "1 left out until you explain them: /xrp tax questions",
    ]);
  });

  test("the year's panel fits, says it is not advice, and names coins sold without a purchase on record", async () => {
    recording([{ ...arrival({ id: "out", quantity: "1" }), received: [], sent: [{ asset: "XRP", quantity: "30" }], type: "SELL" }]).append("answers", [{ entry: "out", category: { kind: "sell", yen: 9000 }, note: null, at: "2026-01-01T00:00:00Z" }]);
    const draw = (await taxCommand({ args: ["2025"], ctx: user().ctx }))!;
    const theme = plain;
    for (const width of [80, 120]) expect(draw(theme, width).every((line) => visibleWidth(line) <= width)).toBe(true);
    const text = draw(theme, 120).join("\n");
    expect(text).toContain("not tax advice");
    expect(text).toContain("30 more went out than these records hold");
  });

  test("a payment between two recorded accounts is kept from both sides", async () => {
    const other = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const store = openTaxStore();
    store.append("settings", [{ ...store.read().settings, addresses: [ACCOUNT, other] }]);
    const tx = {
      hash: "AB".repeat(32), ledger_index: 5, close_time_iso: "2025-05-01T00:00:00Z",
      tx_json: { TransactionType: "Payment", Account: ACCOUNT, Destination: other, Fee: "12" },
      meta: { TransactionResult: "tesSUCCESS", AffectedNodes: [[ACCOUNT, "899999988", "1000000000"], [other, "200000000", "100000000"]].map(([Account, Balance, was], i) => ({ ModifiedNode: { LedgerEntryType: "AccountRoot", LedgerIndex: String(i), FinalFields: { Account, Balance }, PreviousFields: { Balance: was } } })) },
    };
    const result = await sync({
      store,
      history: async ({ network, account }) => ({ entries: network === "xrpl:mainnet" ? [toEntry({ network, account, tx, scales: new Map() })] : [], through: { ledgerIndex: 9, time: "2025-12-31T00:00:00Z" }, complete: true }),
      quote: async ({ time }) => quote(time),
    });
    expect(result.added).toBe(2);
    expect(store.read().entries.map((e) => [e.account, e.sent, e.received, e.fee?.quantity])).toEqual([
      [ACCOUNT, [{ asset: "XRP", quantity: "100" }], [], "0.000012"],
      [other, [], [{ asset: "XRP", quantity: "100" }], undefined],
    ]);
  });

  test("a session started in filing season says how many of last year's entries need explaining, until none does", async () => {
    const store = recording([arrival({ id: "a", quantity: "100", time: "2026-05-01T00:00:00Z" })]);
    const startedAt = async (iso: string) => {
      const now = new Date(iso);
      setSystemTime(now);
      // Just read, by that clock.
      store.append("progress", readToTheEnd, now);
      const me = user();
      await load().start(me.ctx);
      // The reminder comes after the start, which does not wait for it. A read that needs no request settles
      // in microtasks, so after one turn of the event loop the reminder has run, and out of season shown nothing.
      if (!inFilingSeason(now)) return Bun.sleep(0).then(() => me.status);
      await waitFor("the reminder", () => me.status.length > 0);
      return me.status;
    };
    expect(await startedAt("2027-06-01T00:00:00Z")).toEqual([]);
    expect(await startedAt("2027-02-01T00:00:00Z")).toEqual(["tax records: 1 to explain · /xrp tax"]);
    // Explained in the same session: the count goes with it.
    const me = user({ pick: "", typed: "30000" });
    await taxCommand({ args: ["questions"], ctx: me.ctx });
    expect(me.status).toEqual([undefined]);
    store.append("answers", [{ entry: "a", category: { kind: "buy", yen: 30000 }, note: null, at: "2027-02-01T00:00:00Z" }]);
    expect(await startedAt("2027-02-01T00:00:00Z")).toEqual([undefined]);
    expect(requests).toBe(0);
  });

  test("it only speaks up between 1 January and 15 March, Japan time", () => {
    const at = (iso: string) => inFilingSeason(new Date(iso));
    expect([at("2026-12-31T14:59:59Z"), at("2026-12-31T15:00:00Z"), at("2027-03-15T14:59:59Z"), at("2027-03-15T15:00:00Z")]).toEqual([false, true, true, false]);
    // 15 March 2026 is a Sunday: the deadline is Monday the 16th.
    expect([at("2026-03-16T14:59:59Z"), at("2026-03-16T15:00:00Z")]).toEqual([true, false]);
    // 15 March 2031 is a Saturday: the deadline is Monday the 17th.
    expect([at("2031-03-15T15:00:00Z"), at("2031-03-17T14:59:59Z"), at("2031-03-17T15:00:00Z")]).toEqual([true, true, false]);
  });
});
