import { describe, expect, test } from "bun:test";
import { cryptactFile, FREEE_HEADER, freeeJournals, ntaSheet, summary, toCsv } from "../extensions/tax/export.ts";
import { parseCsv, parseExchangeFile } from "../extensions/tax/import.ts";
import { parseMufg, type QuoteCache, readQuote } from "../extensions/tax/prices.ts";
import { calculateYears } from "../extensions/tax/engine.ts";
import { suggest } from "../extensions/tax/suggest.ts";
import { type AssetYear, type Category, DEFAULT_SETTINGS, type Entry, type Line, type Movement, type Quote, type Settings, type YearReport } from "../extensions/tax/types.ts";
import { grown } from "./rpc.ts";

const live = process.env.XRPLER_LIVE === "1";
const RLUSD = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const NFT = `NFT:${"08".repeat(32)}`;
const NOW = new Date("2026-12-22T03:00:00Z");
const now = () => NOW;

// ---------------------------------------------------------------------------------------------------------------------
// Fixtures

function entry(id: string, time: string, more: Partial<Entry> = {}): Entry {
  return { id, time, source: "xrpl:mainnet", account: "rUser", hash: id.toUpperCase().padEnd(64, "0"), ledgerIndex: 1, type: "Payment", received: [], sent: [], fee: null, counterparty: null, destinationTag: null, memo: null, ...more };
}

const quote = (asset: string, yen: string, source = "bitbank XRP/JPY 1min candle close"): Quote => ({ asset, time: "", yen, source, url: "https://example.com", retrieved: NOW.toISOString() });

function line(e: Entry, category: Category, asset: string, quantity: string, effect: Line["effect"], yen: number, cost = 0, q: Quote | null = null): Line {
  return { entry: e, category, asset, quantity, effect, yen, cost, quote: q };
}

const buy = entry("a1", "2026-03-31T15:30:00Z"); // 2026/04/01 00:30 JST
const sell = entry("a2", "2026-06-10T03:00:00Z");
const swap = entry("a3", "2026-07-01T03:00:00Z");
const reward = entry("a4", "2026-08-01T03:00:00Z");
const gift = entry("a5", "2026-09-01T03:00:00Z");
const move = entry("a6", "2026-10-01T03:00:00Z");

const LINES: Line[] = [
  line(buy, { kind: "trade" }, "XRP", "1000", "acquired", 150000, 0, quote("XRP", "150")),
  line(sell, { kind: "trade" }, "XRP", "500", "disposed", 90000, 75000, quote("XRP", "180")),
  line(swap, { kind: "trade" }, "XRP", "100", "disposed", 20000, 15000, quote("XRP", "200")),
  line(swap, { kind: "trade" }, RLUSD, "130", "acquired", 20000, 0, quote(RLUSD, "153.84", "三菱UFJ銀行 TTM (USD, 2026-07-01); 1 RLUSD = 1 USD assumed")),
  line(reward, { kind: "income" }, "XRP", "10", "acquired", 1800, 0, quote("XRP", "180")),
  line(gift, { kind: "giftGiven" }, "XRP", "5", "disposed", 900, 750, quote("XRP", "180")),
  line(move, { kind: "self" }, "XRP", "0.2", "fee", 0, 30),
];

function report(more: Partial<YearReport> = {}, method: AssetYear["method"] = "moving"): YearReport {
  return {
    year: 2026,
    settings: { ...DEFAULT_SETTINGS, movingAverage: { XRP: "2025-03-15", [RLUSD]: "2025-03-15" } },
    through: "2026-12-31",
    complete: true,
    assets: [
      {
        asset: "XRP",
        method,
        opening: { quantity: "0", yen: 0 },
        acquired: { quantity: "1010", yen: 151800 },
        disposed: { quantity: "605", yen: 110900 },
        cost: 90750,
        closing: { quantity: "404.8", yen: 61020 },
        average: 150.29702970297,
        unexplained: "0",
      },
      { asset: RLUSD, method: "moving", opening: { quantity: "0", yen: 0 }, acquired: { quantity: "130", yen: 20000 }, disposed: { quantity: "0", yen: 0 }, cost: 0, closing: { quantity: "130", yen: 20000 }, average: 153.846, unexplained: "0" },
      // The engine's position bookkeeping: never in a file.
      { asset: "vault:rVau1tPositionAccountxxxxxx:XRP", method: "total", opening: { quantity: "0", yen: 0 }, acquired: { quantity: "0", yen: 0 }, disposed: { quantity: "0", yen: 0 }, cost: 0, closing: { quantity: "-20", yen: 0 }, average: null, unexplained: "0" },
    ],
    lines: LINES,
    revenue: 112700,
    income: 1800,
    cost: 90750,
    expenses: 30,
    profit: 21920,
    open: [],
    warnings: [],
    ...more,
  };
}

/** freee's own template header ("仕訳インポート（UTF-8）.csv", downloaded 2026-12-22), byte for byte. */
const FREEE_TEMPLATE =
  "[表題行],日付,伝票番号,決算整理仕訳,借方勘定科目,借方科目コード,借方補助科目,借方取引先,借方取引先コード,借方部門,借方品目,借方メモタグ,借方セグメント1,借方セグメント2,借方セグメント3,借方金額,借方税区分,借方税額,貸方勘定科目,貸方科目コード,貸方補助科目,貸方取引先,貸方取引先コード,貸方部門,貸方品目,貸方メモタグ,貸方セグメント1,貸方セグメント2,貸方セグメント3,貸方金額,貸方税区分,貸方税額,摘要";

type Voucher = { debit: number; credit: number; rows: Record<string, string>[] };

function vouchers(text: string): Map<string, Voucher> {
  const [header, ...rows] = parseCsv(text).map((r) => r.cells);
  const result = new Map<string, Voucher>();
  for (const cells of rows) {
    const row = Object.fromEntries(header!.map((name, i) => [name, cells[i]!]));
    const v = result.get(row["伝票番号"]!) ?? { debit: 0, credit: 0, rows: [] };
    v.debit += Number(row["借方金額"] || 0);
    v.credit += Number(row["貸方金額"] || 0);
    v.rows.push(row);
    result.set(row["伝票番号"]!, v);
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------------

describe("csv", () => {
  test("quotes commas, quotes and line breaks, and keeps formulas from running", () => {
    const cells = ["a,b", 'say "hi"', "two\r\nlines", "=1+1", "+cmd", "-2+3", "@SUM(A1)", "-123", "12.5", ""];
    const text = toCsv([cells]);
    expect(text.endsWith("\r\n")).toBe(true);
    const [back] = parseCsv(text);
    expect(back!.cells).toEqual(["a,b", 'say "hi"', "two\r\nlines", "'=1+1", "'+cmd", "'-2+3", "'@SUM(A1)", "-123", "12.5", ""]);
  });

  test("parseCsv keeps each row's first line number across quoted line breaks", () => {
    expect(parseCsv('a,"b\nc"\r\nd,e\n').map((r) => r.line)).toEqual([1, 3]);
  });
});

describe("freee 振替伝票", () => {
  const files = freeeJournals({ report: report() });
  const text = files[0]!.text;

  test("header is freee's template without the four code columns, UTF-8 without BOM, CRLF", () => {
    const template = FREEE_TEMPLATE.split(",").filter((c) => !/科目コード|取引先コード/.test(c));
    expect(text.split("\r\n")[0]).toBe(template.join(","));
    expect([...FREEE_HEADER] as string[]).toEqual(template);
    expect(text.charCodeAt(0)).toBe("[".charCodeAt(0));
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
  });

  test("every 伝票 balances in whole yen of at least 1, and the books follow the report", () => {
    const all = vouchers(text);
    for (const v of all.values()) {
      expect(v.debit).toBe(v.credit);
      for (const row of v.rows) {
        for (const amount of [row["借方金額"], row["貸方金額"]].filter(Boolean)) expect(amount).toMatch(/^[1-9]\d*$/);
        expect(row["[表題行]"]).toBe("[明細行]");
      }
    }
    const sale = [...all.values()].find((v) => v.rows[0]!["日付"] === "2026/06/10")!;
    const pairs = sale.rows.map((r) => [r["借方勘定科目"] || r["貸方勘定科目"], Number(r["借方金額"] || r["貸方金額"])]);
    expect(pairs).toEqual([
      ["暗号資産", 75000],
      ["事業主貸", 90000],
      ["暗号資産売却益", 15000],
    ]);
    const gains = [...all.values()].flatMap((v) => v.rows).filter((r) => r["貸方勘定科目"] === "暗号資産売却益").reduce((s, r) => s + Number(r["貸方金額"]), 0);
    expect(gains).toBe(15000 + 5000 + 150);
    // Given away: a disposal at market value, which leaves through 事業主貸.
    const given = [...all.values()].find((v) => v.rows[0]!["日付"] === "2026/09/01")!;
    expect(given.rows.map((r) => [r["借方勘定科目"] || r["貸方勘定科目"], r["借方金額"] || r["貸方金額"]])).toEqual([["暗号資産", "750"], ["事業主貸", "900"], ["暗号資産売却益", "150"]]);
    expect(text).not.toContain("暗号資産売却損");
  });

  test("dates are JST, 品目 is the symbol, 摘要 carries quantity, price, source, issuer and tx hash", () => {
    const all = [...vouchers(text).values()];
    expect(all[0]!.rows[0]!["日付"]).toBe("2026/04/01");
    const swapRows = all.find((v) => v.rows[0]!["日付"] === "2026/07/01")!.rows;
    expect(swapRows.map((r) => r["借方品目"] || r["貸方品目"])).toContain("RLUSD");
    const description = swapRows[0]!["摘要"]!;
    for (const part of ["譲渡 XRP 100 @200円", "取得 RLUSD 130 @153.84円", "1 RLUSD = 1 USD assumed", "issuer rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", `tx ${swap.hash}`]) expect(description).toContain(part);
  });

  test("摘要 shows a quote's rate only beside the asset it prices", () => {
    const e = entry("b2", "2026-05-01T00:00:00Z");
    const [xrp, category] = [quote("XRP", "300"), { kind: "trade" } as const];
    const text = freeeJournals({ report: report({ lines: [line(e, category, "TOK.rIssuer", "1000", "disposed", 3000, 0, xrp), line(e, category, "XRP", "10", "acquired", 3000, 0, xrp)] }) })[0]!.text;
    const description = [...vouchers(text).values()][0]!.rows[0]!["摘要"]!;
    expect(description).toContain("譲渡 TOK 1000 @3円 (取引額から)");
    expect(description).toContain("取得 XRP 10 @300円 (bitbank XRP/JPY 1min candle close)");
  });

  test("摘要 stops at 1,024 characters and 品目 at 30", () => {
    const long = "MPT".padEnd(48, "A");
    const e = entry("b1", "2026-05-01T00:00:00Z");
    const text = freeeJournals({ report: report({ lines: [line(e, { kind: "income" }, long, "1", "acquired", 500, 0, quote(long, "500", "長".repeat(2000)))] }) })[0]!.text;
    const row = [...vouchers(text).values()][0]!.rows[0]!;
    expect([...row["摘要"]!].length).toBe(1024);
    expect(row["借方品目"]).toBe(long.slice(0, 30));
  });

  test("splits between 伝票 at the row limit and numbers 伝票 across files", () => {
    const split = freeeJournals({ report: report(), maxRows: 5 });
    expect(split.length).toBeGreaterThan(1);
    const numbers: string[] = [];
    for (const file of split) {
      const rows = file.text.trimEnd().split("\r\n");
      expect(rows.length).toBeLessThanOrEqual(5);
      expect(rows[0]).toBe(FREEE_HEADER.join(","));
      for (const [n, v] of vouchers(file.text)) {
        expect(v.debit).toBe(v.credit);
        expect(numbers).not.toContain(n);
        numbers.push(n);
      }
    }
    expect(numbers).toEqual([...vouchers(files[0]!.text).keys()]);
    expect(split[0]!.name).toBe("freee-journals-2026-1.csv");
  });

  test("a 総平均法 year still running is refused; 移動平均法 costs are already final", () => {
    const running = { through: "2026-12-22", complete: false };
    expect(() => freeeJournals({ report: report(running, "total") })).toThrow("総平均法 costs of XRP are");
    expect(() => ntaSheet({ report: report(running, "total") })).toThrow("not complete");
    expect(freeeJournals({ report: report(running) })).toHaveLength(1);
  });
});

describe("国税庁 計算書", () => {
  test("総平均法用: (A) to (I) and the income section, per asset", () => {
    const total = report({}, "total");
    const rows = parseCsv(ntaSheet({ report: total }).text).map((r) => r.cells);
    expect(rows[0]).toEqual(["暗号資産の計算書（総平均法用）", "2026年分"]);
    expect(rows).toContainEqual(["年始残高(※)", "(A)", "0", "(B)", "0"]);
    expect(rows).toContainEqual(["購入等", "(C)", "1010", "(D)", "151800"]);
    expect(rows).toContainEqual(["総平均単価", "", "－", "(E)", "150.2970297"]);
    expect(rows).toContainEqual(["売却原価(※)", "(F)", "605", "(G)", "90750"]);
    expect(rows).toContainEqual(["年末残高・翌年繰越", "(H)", "404.8", "(I)", "61020"]);
    expect(rows).toContainEqual(["※ (A)+(C)-(F)-(H)（手数料で減った数量など）", "", "0.2"]);
    expect(rows).toContainEqual(["必要経費", "手数料等", "", "", "30"]);
    expect(rows).toContainEqual(["所得金額", "", "", "", String(110900 - 90750 - 30)]);
    expect(rows.filter((r) => r[0] === "１　暗号資産の名称").map((r) => r[1])).toEqual(["XRP", RLUSD]);
  });

  test("each asset on the form of the method its figures used, whatever was notified", () => {
    const rows = parseCsv(ntaSheet({ report: report({}, "total") }).text).map((r) => r.cells);
    expect(rows.filter((r) => r[0]?.startsWith("暗号資産の計算書")).map((r) => r[0])).toEqual(["暗号資産の計算書（総平均法用）", "暗号資産の計算書（移動平均法用）"]);
  });

  test("移動平均法用: running balance from 前年繰越 to the year end, matching the report", () => {
    const rows = parseCsv(ntaSheet({ report: report() }).text).map((r) => r.cells);
    expect(rows[0]).toEqual(["暗号資産の計算書（移動平均法用）", "2026年分"]);
    const total = rows.find((r) => r[0] === "合計")!;
    expect(total.slice(4)).toEqual(["1010", "151800", "605.2", "110900", "404.8", "61020", "150.74110671"]);
    expect(rows.some((r) => r[0]?.startsWith("※ 残高が"))).toBe(false);
    expect(rows).toContainEqual(["必要経費", "売却原価（取得価額）", String(151800 - 61020)]);
    expect(rows).toContainEqual(["所得金額", "", String(110900 - (151800 - 61020))]);
  });
});

/** The 移動平均法 block of one asset, as its rows of cells. */
function movingRows(year: YearReport, asset: string): string[][] {
  const rows = parseCsv(ntaSheet({ report: year }).text).map((r) => r.cells);
  const start = rows.findIndex((r) => r[0] === "１　暗号資産の名称" && r[1]!.endsWith(asset));
  const end = rows.findIndex((r, i) => i > start && r[0] === "所得金額");
  return rows.slice(start, end + 1);
}

test("the 計算書 counts a yen fee with the asset sold, and names what it has no field for", () => {
  const text = [
    "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
    "2025/01/10 10:00:00,BUY,x,XRP,1000,100,JPY,0,JPY,",
    "2025/01/11 10:00:00,BUY,x,BTC,1,5000,JPY,0,JPY,",
    "2025/06/10 10:00:00,SELL,x,XRP,1000,300,JPY,440,JPY,",
    "2025/07/10 10:00:00,STAKING,x,XRP,10,280,JPY,0,JPY,",
    "2025/08/10 10:00:00,CASH,x,JPY,0,0,JPY,2000,JPY,",
  ].join("\r\n");
  const { entries, answers } = parseExchangeFile({ text, name: "x", sha256: "f", now });
  const sheet = (movingAverage: Settings["movingAverage"]) => {
    const settings: Settings = { ...DEFAULT_SETTINGS, movingAverage };
    const [year] = calculateYears({ entries, answers, quotes: () => undefined, opening: {}, settings, suggest: (entry) => suggest({ entry, settings }), until: "2025-12-31T14:59:59.999Z", now: NOW });
    return parseCsv(ntaSheet({ report: year! }).text).map((r) => r.cells);
  };
  const [total, moving] = [sheet({}), sheet({ XRP: "2025-03-15" })];
  // 総平均法: 102,800 yen over 1,010 XRP, so the 1,000 sold cost 101,783.
  expect(total.filter((r) => r[1] === "手数料等" || r[0] === "所得金額").map((r) => r[4])).toEqual(["0", "0", "440", "197777"]);
  expect(moving.filter((r) => r[1] === "手数料等" || r[0] === "所得金額").slice(-2)).toEqual([["必要経費", "手数料等", "440"], ["所得金額", "", "199560"]]);
  for (const rows of [total, moving]) expect(rows.slice(-2)).toEqual([["※ 暗号資産で受け取った収入（報酬・利息など）", "2800"], ["※ 売却に結び付かない円の費用", "2000"]]);
});

test("総平均法用 names the quantity and cost of lost coins, apart from what fees took", () => {
  const xrp = (quantity: string): Movement[] => [{ asset: "XRP", quantity }];
  const sheet = (entries: Entry[]) => {
    const answers = entries.map(({ id }) => ({ entry: id, category: (id === "b" ? { kind: "buy", yen: 1000 } : { kind: "lost" }) as Category, note: null, at: NOW.toISOString() }));
    const [year] = calculateYears({ entries, answers, quotes: () => undefined, opening: {}, settings: DEFAULT_SETTINGS, suggest: () => null, until: "2025-12-31T14:59:59.999Z", now: NOW });
    return parseCsv(ntaSheet({ report: year! }).text).map((r) => r.cells);
  };
  const buy = entry("b", "2025-01-10T03:00:00Z", { received: xrp("10") });
  const lost = sheet([buy, entry("gone", "2025-02-10T03:00:00Z", { sent: xrp("5") })]);
  expect(lost).toContainEqual(["年末残高・翌年繰越", "(H)", "5", "(I)", "500"]);
  expect(lost).toContainEqual(["※ 移動した分の取得価額（売却原価に入れない）", "", "5", "", "500"]);
  expect(lost.some((r) => r[0]?.includes("手数料で減った"))).toBe(false);
  // 10 - 4 lost - 1 fee: the fee's 100 yen is in 手数料等, the lost coins' 400 in their own line.
  const both = sheet([buy, entry("gone", "2025-02-10T03:00:00Z", { sent: xrp("4"), fee: { asset: "XRP", quantity: "1" } })]);
  expect(both).toContainEqual(["※ 移動した分の取得価額（売却原価に入れない）", "", "4", "", "400"]);
  expect(both).toContainEqual(["※ (A)+(C)-(F)-(H)-移動した分（手数料で減った数量など）", "", "1"]);
  expect(both).toContainEqual(["必要経費", "手数料等", "", "", "100"]);
});

describe("国税庁 計算書 移動平均法用 follows the engine's balance", () => {
  const XRP = (quantity: string): Movement[] => [{ asset: "XRP", quantity }];
  const year = (entries: Entry[], categories: Record<string, Category>, settings: Partial<Settings> = {}) =>
    calculateYears({ entries, answers: Object.entries(categories).map(([id, category]) => ({ entry: id, category, note: null, at: NOW.toISOString() })), quotes: () => undefined, opening: {}, settings: { ...DEFAULT_SETTINGS, movingAverage: { XRP: "2025-03-15" }, ...settings }, suggest: () => null, until: "2025-12-31T14:59:59.999Z", now: NOW })[0]!;
  const buy = entry("b", "2025-01-10T03:00:00Z", { received: XRP("10") });

  test("lost coins lower the balance in a labelled row, in neither 売却等 nor 売却原価", () => {
    const rows = movingRows(year([buy, entry("gone", "2025-02-10T03:00:00Z", { sent: XRP("5") })], { b: { kind: "buy", yen: 1000 }, gone: { kind: "lost" } }), "XRP");
    const moved = rows.find((r) => r[3]?.startsWith("移動"))!;
    expect(moved[3]).toContain("移動 5（残高だけを減らす行。売却等に入れない）");
    expect(moved.slice(4)).toEqual(["", "", "", "", "5", "500", "100"]);
    expect(rows.find((r) => r[0] === "合計")!.slice(4)).toEqual(["10", "1000", "0", "0", "5", "500", "100"]);
    expect(rows).toContainEqual(["※ 移動した分の取得価額（売却原価に入れない）", "500"]);
    expect(rows).toContainEqual(["必要経費", "売却原価（取得価額）", "0"]);
  });

  test("coins sold beyond the records stop the balance at 0 and are named apart", () => {
    const sold = [buy, entry("s", "2025-02-10T03:00:00Z", { sent: XRP("15") })];
    const categories: Record<string, Category> = { b: { kind: "buy", yen: 1000 }, s: { kind: "sell", yen: 3000 } };
    for (const [missingCost, gap] of [["zero", 0], ["fivePercent", 50]] as const) {
      const rows = movingRows(year(sold, categories, { missingCost }), "XRP");
      expect(rows.find((r) => r[0] === "合計")!.slice(4)).toEqual(["10", "1000", "15", "3000", "0", "0", "0"]);
      expect(rows.find((r) => r[3]?.startsWith("譲渡"))![3]).toContain("うち記録にない数量 5");
      expect(rows).toContainEqual(["※ 記録にない数量（残高から引かない）とその取得費（売却原価に入れる）", "5", String(gap)]);
      expect(rows).toContainEqual(["必要経費", "売却原価（取得価額）", String(1000 + gap)]);
    }
  });

  test("a sale recorded before a purchase of the same second does not take the balance below 0", () => {
    const same = [entry("a", buy.time, { sent: XRP("10") }), buy];
    const rows = movingRows(year(same, { a: { kind: "sell", yen: 3000 }, b: { kind: "buy", yen: 1000 } }), "XRP");
    expect(rows.flatMap((r) => r.filter((cell) => cell.startsWith("-")))).toEqual([]);
  });

  test("総平均法用 names the quantity no record explains", () => {
    const report = year([buy, entry("s", "2025-02-10T03:00:00Z", { sent: XRP("15") })], { b: { kind: "buy", yen: 1000 }, s: { kind: "sell", yen: 3000 } }, { movingAverage: {} });
    // No fee took any: the 5 beyond the records must not show up as a quantity lost to fees, below zero.
    expect(parseCsv(ntaSheet({ report }).text).map((r) => r.cells).filter(([label]) => label?.startsWith("※"))).toEqual([["※ 記録にない数量（残高から引かない）", "", "5"]]);
  });
});

describe("Cryptact file and 雑所得 summary", () => {
  test("the Cryptact file reads back into entries: JPY trades with their yen, swaps as swaps", () => {
    const file = cryptactFile({ report: report() });
    expect(file.text.split("\r\n")[0]).toBe("Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment");
    const { entries, answers, errors } = parseExchangeFile({ text: file.text, name: "xrpler", sha256: "00", now });
    expect(entries.map((e) => [e.type, e.received, e.sent])).toEqual([
      ["BUY", [{ asset: "XRP", quantity: "1000" }], [{ asset: "JPY", quantity: "150000" }]],
      ["SELL", [{ asset: "JPY", quantity: "90000" }], [{ asset: "XRP", quantity: "500" }]],
      ["SELL", [{ asset: "RLUSD", quantity: "130" }], [{ asset: "XRP", quantity: "100" }]],
      ["BONUS", [{ asset: "XRP", quantity: "10" }], []],
      ["SELL", [{ asset: "JPY", quantity: "900" }], [{ asset: "XRP", quantity: "5" }]],
      ["DEFIFEE", [], []],
    ]);
    expect(entries[0]!.time).toBe("2026-03-31T15:30:00Z");
    expect(answers.map((a) => a.category)).toEqual([{ kind: "income", yen: 1800 }, { kind: "none" }]);
    expect(errors).toEqual([]);
  });

  test("a yen fee beside a swap is in the cost, paid out in freee, and in Cryptact's row", () => {
    const XRP = "XRP";
    const settings = { ...DEFAULT_SETTINGS, movingAverage: {} };
    const entries = [
      entry("b", "2025-02-01T00:00:00Z", { source: "ex", received: [{ asset: "BTC", quantity: "1" }], sent: [{ asset: "JPY", quantity: "100000" }] }),
      entry("s", "2025-03-01T00:00:00Z", { source: "ex", received: [{ asset: XRP, quantity: "1000" }], sent: [{ asset: "BTC", quantity: "1" }], fee: { asset: "JPY", quantity: "500" } }),
    ];
    const answers = entries.map(({ id }) => ({ entry: id, category: { kind: "trade" as const }, note: null, at: NOW.toISOString() }));
    const year = calculateYears({ entries, answers, quotes: ({ asset }) => (asset === XRP ? quote(XRP, "300") : undefined), opening: {}, settings, suggest: () => null, until: "2025-12-31T14:59:59.999Z", now: NOW })[0]!;
    expect([year.profit, year.assets.find((a) => a.asset === XRP)!.closing.yen]).toEqual([200000, 300500]);
    const swapped = [...vouchers(freeeJournals({ report: year })[0]!.text).values()][1]!;
    const credits = Object.fromEntries(swapped.rows.filter((r) => r["貸方勘定科目"]).map((r) => [r["貸方勘定科目"], r["貸方金額"]]));
    expect(credits).toEqual({ 暗号資産: "100000", 暗号資産売却益: "200000", 事業主借: "500" });
    expect(swapped.debit).toBe(swapped.credit);
    const back = parseExchangeFile({ text: cryptactFile({ report: year }).text, name: "xrpler", sha256: "00", now });
    expect(back.entries[1]).toMatchObject({ received: [{ asset: XRP, quantity: "1000" }], sent: [{ asset: "BTC", quantity: "1" }], fee: { asset: "JPY", quantity: "500" } });
  });

  test("a coin Cryptact does not price is a custom coin, only ever a Base, in yen; another issuer's RLUSD is one too", () => {
    const fake = "RLUSD.rvYAfWj5gh67oV6fW32ZzP3Aw4Eubs59B";
    const lines = [line(swap, { kind: "trade" }, "XRP", "100", "disposed", 20000, 15000), line(swap, { kind: "trade" }, fake, "130", "acquired", 20000)];
    const rows = parseCsv(cryptactFile({ report: report({ lines }) }).text).slice(1).map((r) => r.cells.slice(1, 7));
    // Prices are cut at 14 decimals.
    expect(rows).toEqual([
      ["SELL", "xrpl:mainnet", "XRP", "100", "200", "JPY"],
      ["BUY", "xrpl:mainnet", "USER-RLUSD#RVYAFWJ5GH67OV6FW32ZZP3AW4EUBS59B", "130", "153.84615384615384", "JPY"],
    ]);
    expect(cryptactFile({ report: report({ lines: [line(swap, { kind: "income" }, "XAH", "1", "acquired", 5)] }) }).text).toContain(",BONUS,xrpl:mainnet,XAH,1,5,JPY,");
  });

  test("Volume is cut toward zero at 14 decimals, and a row cut to nothing is left out and named", () => {
    const lines = [line(reward, { kind: "income" }, "TOK.rT", "0.00123456789012345678", "acquired", 5), line(gift, { kind: "income" }, "TOK.rT", "0.000000000000009", "acquired", 0)];
    const file = cryptactFile({ report: report({ lines }) });
    expect(parseCsv(file.text).slice(1).map((r) => r.cells[4])).toEqual(["0.00123456789012"]);
    expect(file.dropped).toEqual([`${gift.hash} 0.000000000000009 TOK.rT`]);
  });

  test("an imported TIP keeps its price as the gift's yen", () => {
    const { answers } = parseExchangeFile({ text: "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment\n2025/01/05 09:00:00,TIP,x,BTC,1,100,JPY,0,JPY,\n", name: "x", sha256: "00", now });
    expect(answers.map((a) => a.category)).toEqual([{ kind: "giftGiven", yen: 100 }]);
  });

  test("the files people open in Excel start with a BOM; an LP token is called one", () => {
    const lp = `03${"A".repeat(38)}.rAmm`;
    const year = everything({ movingAverage: { [lp]: "2025-03-15" } });
    for (const { text } of [summary({ report: year }), ntaSheet({ report: year })]) expect([...new TextEncoder().encode(text).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(parseCsv(ntaSheet({ report: year }).text).map((r) => r.cells)).toContainEqual(["１　暗号資産の名称", `LPトークン ${lp}`]);
  });

  test("summary has the three figures and says what is missing", () => {
    const { rows } = summary({ report: report({ complete: false, through: "2026-12-22", open: [{ entry: buy, reason: "price", assets: ["XRP"] }] }) });
    expect(rows.slice(1, 4)).toEqual([
      ["収入金額", "112700", "売却価額と、暗号資産で受け取った収入の合計"],
      ["必要経費", "90780", "売却原価 90750 円 + 手数料等 30 円"],
      ["所得金額", "21920", "収入金額 − 必要経費"],
    ]);
    expect(rows.map((r) => r[2]).join()).toContain("2026-12-22 までの途中");
    expect(rows.map((r) => r[2]).join()).toContain("1 件は含まれていません");
  });
});

describe("with the engine", () => {
  test("an imported year, calculated, exports balanced books whose gains match the report", () => {
    const text = [
      "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
      "2025/01/10 10:00:00,BUY,bitbank,XRP,1000,150,JPY,0,JPY,",
      "2025/03/10 10:00:00,BUY,bitbank,XRP,1000,250,JPY,0,JPY,",
      "2025/06/10 10:00:00,SELL,bitbank,XRP,500,300,JPY,0,JPY,",
      "2025/07/10 10:00:00,STAKING,bitbank,XRP,10,280,JPY,0,JPY,",
    ].join("\r\n");
    const { entries, answers, errors } = parseExchangeFile({ text, name: "bitbank", sha256: "77", now });
    expect(errors).toEqual([]);
    const reports = calculateYears({
      entries,
      answers,
      quotes: ({ asset, time }) => (asset === "XRP" ? { ...quote("XRP", "280"), time } : undefined),
      opening: {},
      settings: DEFAULT_SETTINGS,
      suggest: (entry) => suggest({ entry, settings: DEFAULT_SETTINGS }),
      until: "2025-12-31T14:59:59.999Z",
      now: NOW,
    });
    const year = reports.find((r) => r.year === 2025)!;
    expect(year.complete).toBe(true);
    expect(year.open).toEqual([]);
    const books = [...vouchers(freeeJournals({ report: year })[0]!.text).values()];
    for (const v of books) expect(v.debit).toBe(v.credit);
    expect(books[2]!.rows[0]!["摘要"]).toBe("trade / 譲渡 XRP 500 @300円 (取引額から) / bitbank:77:4");
    const sum = (account: string, side: "借方" | "貸方") => books.flatMap((v) => v.rows).filter((r) => r[`${side}勘定科目`] === account).reduce((s, r) => s + Number(r[`${side}金額`]), 0);
    expect(sum("暗号資産売却益", "貸方") - sum("暗号資産売却損", "借方")).toBe(year.revenue - year.income - year.cost);
    expect(sum("雑収入", "貸方")).toBe(year.income);
    const sheet = parseCsv(ntaSheet({ report: year }).text).map((r) => r.cells);
    expect(sheet).toContainEqual(["売却原価(※)", "(F)", "500", "(G)", String(year.cost)]);
    expect(summary({ report: year }).rows[3]).toEqual(["所得金額", String(year.profit), "収入金額 − 必要経費"]);
  });
});

/** One year with every category in it, calculated by the engine. */
function everything(settings: Partial<Settings> = {}): YearReport {
  const LP = `03${"A".repeat(38)}.rAmm`;
  const m = (asset: string, quantity: string): Movement => ({ asset, quantity });
  const [entries, answers]: [Entry[], { entry: string; category: Category; note: null; at: string }[]] = [[], []];
  const add = (category: Category, sent: Movement[], received: Movement[], more: Partial<Entry> = {}) => {
    const id = `e${String(entries.length).padStart(2, "0")}`;
    entries.push(entry(id, `2025-${String(1 + Math.floor(entries.length / 28)).padStart(2, "0")}-${String(1 + (entries.length % 28)).padStart(2, "0")}T03:00:00Z`, { sent, received, ...more }));
    answers.push({ entry: id, category, note: null, at: NOW.toISOString() });
  };
  const jpyFee = { fee: m("JPY", "500") };
  add({ kind: "trade" }, [m("JPY", "100000")], [m("XRP", "1000")], jpyFee);
  add({ kind: "trade" }, [m("JPY", "15000")], [m("BTC", "0.001")]);
  add({ kind: "trade" }, [m("XRP", "100")], [m("JPY", "15000")], jpyFee);
  add({ kind: "trade" }, [m("XRP", "50")], [m(RLUSD, "60")], { fee: m("XRP", "0.5") });
  add({ kind: "trade" }, [m("BTC", "0.0005")], [m("XRP", "70")]);
  add({ kind: "income" }, [], [m("XRP", "10")]);
  add({ kind: "airdrop" }, [], [m("XRP", "3")]);
  add({ kind: "split" }, [], [m("NEW.rIssuer", "7")]);
  add({ kind: "giftReceived" }, [], [m("XRP", "5")]);
  add({ kind: "inherited", yen: 777 }, [], [m("XRP", "6")]);
  add({ kind: "spend", yen: 1234 }, [m("XRP", "9")], []);
  add({ kind: "giftGiven" }, [m("XRP", "8")], []);
  add({ kind: "lost" }, [m("XRP", "20")], [], { fee: m("XRP", "0.1") });
  add({ kind: "none" }, [], [], { fee: m("XRP", "0.2") });
  add({ kind: "self" }, [m("XRP", "11")], [], { fee: m("XRP", "0.1") });
  add({ kind: "self" }, [m(RLUSD, "20")], [], { fee: m("XRP", "0.1"), otherSide: [m(RLUSD, "19.5")] });
  add({ kind: "trade" }, [m("XRP", "40")], [m(NFT, "1")]);
  add({ kind: "trade" }, [m(NFT, "1")], [m("XRP", "30")]);
  add({ kind: "liquidity" }, [m("XRP", "100"), m(RLUSD, "30")], [m(LP, "50")]);
  add({ kind: "liquidity" }, [m(LP, "20")], [m("XRP", "60"), m(RLUSD, "10")]);
  add({ kind: "vault" }, [m("XRP", "100")], [], { position: "V" });
  add({ kind: "vault" }, [], [m("XRP", "104")], { position: "V" });
  add({ kind: "loan" }, [], [m("XRP", "5")], { position: "L" });
  add({ kind: "loan" }, [m("XRP", "5.4")], [], { position: "L" });
  // More than was ever acquired: `missingCost` decides its cost.
  add({ kind: "sell", yen: 4000 }, [m("NEW.rIssuer", "9")], []);
  const yen: Record<string, string> = { XRP: "150", BTC: "15000000", [RLUSD]: "155", "NEW.rIssuer": "400", [NFT]: "5000" };
  const all = { ...DEFAULT_SETTINGS, ...settings };
  const [year] = calculateYears({ entries, answers, quotes: ({ asset, time }) => (yen[asset] ? { ...quote(asset, yen[asset]), time } : undefined), opening: {}, settings: all, suggest: () => null, until: "2025-12-31T14:59:59.999Z", now: NOW });
  expect(year!.open).toEqual([]);
  return year!;
}

const VARIANTS: Partial<Settings>[] = [{}, { liquidity: "hold" }, { networkFee: "quantity" }, { missingCost: "fivePercent" }, { airdrop: "zero" }, { liquidity: "hold", missingCost: "fivePercent", movingAverage: { XRP: "2025-03-15", [RLUSD]: "2025-03-15" } }];

describe("a year with everything in it", () => {
  for (const settings of VARIANTS) {
    test(`freee's books hold what the report holds: ${JSON.stringify(settings)}`, () => {
      const year = everything(settings);
      const all = [...vouchers(freeeJournals({ report: year })[0]!.text).values()];
      for (const v of all) expect(v.debit).toBe(v.credit);
      const rows = all.flatMap((v) => v.rows);
      const balance = (account: string) => rows.reduce((s, r) => s + (r["借方勘定科目"] === account ? Number(r["借方金額"]) : 0) - (r["貸方勘定科目"] === account ? Number(r["貸方金額"]) : 0), 0);
      expect(balance("暗号資産")).toBe(year.assets.reduce((s, a) => s + a.closing.yen, 0));
      expect(balance("支払手数料")).toBe(year.expenses);
      expect(-["暗号資産売却益", "暗号資産売却損", "雑収入", "支払手数料"].reduce((s, a) => s + balance(a), 0)).toBe(year.profit);
      const nft = year.assets.find((a) => a.asset === NFT)!;
      expect(balance("NFT売却損") + balance("NFT売却益")).toBe(nft.cost - nft.disposed.yen);
    });
  }

  for (const variant of VARIANTS) {
    test(`the 計算書 of every asset under 移動平均法 closes where the engine does: ${JSON.stringify(variant)}`, () => {
      const LP = `03${"A".repeat(38)}.rAmm`;
      const year = everything({ ...variant, movingAverage: Object.fromEntries(["XRP", "BTC", RLUSD, "NEW.rIssuer", LP].map((a) => [a, "2025-03-15"])) });
      expect(ntaSheet({ report: year }).text).not.toContain("一致しません");
      for (const a of year.assets.filter((a) => a.method === "moving")) {
        const rows = movingRows(year, a.asset);
        expect(rows.find((r) => r[0] === "合計")!.slice(8, 10)).toEqual([a.closing.quantity, String(a.closing.yen)]);
        const fees = year.lines.filter((l) => l.asset === a.asset && l.effect === "fee").reduce((s, l) => s + l.cost, 0);
        expect(rows).toContainEqual(["必要経費", "売却原価（取得価額）", String(a.cost + fees)]);
        // The form's own sum: 購入等 - 残高, less what only moved, plus what no record explains.
        const [moved, unrecorded] = [rows.find((r) => r[0]?.startsWith("※ 移動した分"))?.[1], rows.find((r) => r[0]?.startsWith("※ 記録にない数量"))?.[2]];
        const total = rows.find((r) => r[0] === "合計")!;
        expect(Number(total[5]) - Number(total[9]) - Number(moved ?? 0) + Number(unrecorded ?? 0)).toBe(a.cost + fees);
      }
    });
  }

  for (const variant of VARIANTS) {
    test(`the 計算書 adds up to the summary, NFTs named apart, and 総平均法用 sums to (I): ${JSON.stringify(variant)}`, () => {
      const year = everything(variant);
      const rows = parseCsv(ntaSheet({ report: year }).text).map((r) => r.cells);
      expect(rows.some((r) => r[0] === "１　暗号資産の名称" && r[1]!.startsWith("NFT"))).toBe(false);
      // The NFT came in at its own price, 5,000 yen, and went for 30 XRP at 150 yen.
      expect(rows).toContainEqual(["※ NFT の売却", "4500", "5000", "-500"]);
      const income = rows.filter((r) => r[0] === "所得金額").reduce((s, r) => s + Number(r.at(-1)), 0);
      const notes = ["※ 暗号資産で受け取った収入（報酬・利息など）", "※ 売却に結び付かない円の費用"].map((label) => Number(rows.find((r) => r[0] === label)?.[1] ?? 0));
      expect(income + notes[0]! - notes[1]!).toBe(year.profit);
      for (const a of year.assets.filter((a) => a.method === "total" && !a.asset.startsWith("NFT"))) {
        const start = rows.findIndex((r) => r[0] === "１　暗号資産の名称" && r[1]!.endsWith(a.asset));
        if (start < 0) continue;
        const block = rows.slice(start, rows.findIndex((r, i) => i > start && r[0] === "所得金額"));
        const cell = (label: string) => Number(block.find((r) => r[0] === label)?.at(-1) ?? 0);
        const fees = year.lines.filter((l) => l.asset === a.asset && l.effect === "fee").reduce((s, l) => s + Math.round(l.cost), 0);
        const unrecorded = Math.round(year.lines.filter((l) => l.asset === a.asset).reduce((s, l) => s + (l.unrecorded ?? 0), 0));
        expect(cell("年始残高(※)") + cell("購入等") + unrecorded - cell("売却原価(※)") - fees - cell("※ 移動した分の取得価額（売却原価に入れない）")).toBe(cell("年末残高・翌年繰越"));
      }
    });
  }

  for (const variant of VARIANTS) {
    test(`the 計算書 of every asset under 総平均法 adds up in yen: ${JSON.stringify(variant)}`, () => {
      const year = everything({ ...variant, movingAverage: {} });
      const rows = parseCsv(ntaSheet({ report: year }).text).map((r) => r.cells);
      const starts = rows.flatMap((r, i) => (r[0] === "暗号資産の計算書（総平均法用）" ? [i] : []));
      expect(starts.length).toBeGreaterThan(3);
      for (const [n, start] of starts.entries()) {
        const block = rows.slice(start, starts[n + 1]);
        const yen = (label: string) => Number(block.find((r) => r[0]?.startsWith(label) || r[1] === label)?.[4] ?? 0);
        const asset = year.assets.find((a) => block[1]![1]!.endsWith(a.asset))!;
        const mine = year.lines.filter((l) => l.asset === asset.asset);
        const coinFees = mine.filter((l) => l.effect === "fee").reduce((s, l) => s + l.cost, 0);
        const unrecorded = mine.reduce((s, l) => s + (l.unrecorded ?? 0), 0);
        expect(yen("年始残高") + yen("購入等") + unrecorded - yen("(F)") - coinFees - yen("※ 移動した分")).toBe(yen("年末残高"));
      }
    });
  }

  test("Cryptact, following its own table of actions, reaches the same profit from its file", () => {
    for (const settings of [{}, { liquidity: "hold" }] as Partial<Settings>[]) {
      const year = everything(settings);
      const rows = parseCsv(cryptactFile({ report: year }).text).slice(1).map((r) => r.cells);
      const price: Record<string, number> = { XRP: 150, BTC: 15_000_000, RLUSD: 155 };
      const coins = new Map<string, { inQ: number; inY: number; outs: number }>();
      const coin = (name: string) => coins.get(name) ?? coins.set(name, { inQ: 0, inY: 0, outs: 0 }).get(name)!;
      let profit = 0;
      const buy = (name: string, quantity: number, yen: number) => ((coin(name).inQ += quantity), (coin(name).inY += yen));
      const kinds = new Set<string>();
      for (const [, action, , base, volume, priced, counter, fee] of rows as string[][]) {
        kinds.add(action!);
        expect(base).toMatch(/^(USER-[0-9A-Z#]{1,120}|XRP|BTC|RLUSD|JPY)$/);
        expect(counter).toMatch(/^(JPY|XRP|BTC|RLUSD)$/);
        const [q, p] = [Number(volume), Number(priced)];
        const yen = q * p * (counter === "JPY" ? 1 : price[counter!]!);
        if (action === "CASH") profit -= Number(fee);
        else if (action === "BUY") buy(base!, q, yen);
        else if (action === "BONUS" || action === "LENDING") (buy(base!, q, yen), (profit += yen));
        else if (action === "SELL" || action === "PAY") {
          coin(base!).outs += q;
          // The coins sold without a record cost nothing.
          profit += yen;
          if (counter !== "JPY") buy(counter!, q * p, yen);
        } else if (action === "DEFIFEE") coin(base!).outs += q;
        // REDUCE lowers the holding and is in no figure.
        else if (action !== "REDUCE") throw new Error(`Unknown action ${action}`);
      }
      for (const [name, { inQ, inY, outs }] of coins) if (!name.startsWith("USER-NFT")) profit -= (inY / inQ) * Math.min(outs, inQ);
      const nft = year.assets.find((a) => a.asset === NFT)!;
      expect(Math.abs(profit - nft.disposed.yen - year.profit)).toBeLessThan(15);
      expect([...kinds].sort()).toEqual(["BONUS", "BUY", "CASH", "DEFIFEE", "LENDING", "PAY", "REDUCE", "SELL"]);
    }
  });

  test("a notification that came too late: figures, form and refusal all follow 総平均法", () => {
    const late = everything({ movingAverage: { XRP: "2027-01-10" } });
    expect(late.assets.find((a) => a.asset === "XRP")!.method).toBe("total");
    expect(ntaSheet({ report: late }).text).not.toContain("移動平均法用");
    expect(() => freeeJournals({ report: { ...late, complete: false } })).toThrow("not complete");
    expect(summary({ report: late }).text).toContain("総平均法で計算しました");
  });
});

describe("Cryptact import", () => {
  const FILE = [
    "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
    "2026/4/1 9:00,BUY,bitbank,XRP,1000,150.5,JPY,0.1,XRP,first",
    '2026/06/10 12:00:00,SELL,bitbank,XRP,2.5,180,JPY,0,JPY,"note, with comma\nand a line"',
    "2026/06/11 08:30:00,STAKING,XRPL,XRP,1.25,180.4,JPY,0,JPY,",
    "2026/06/12 08:30:00,SENDFEE,XRPL,XRP,0.000012,,JPY,0,JPY,",
    "2026/02/30 08:30:00,BUY,bitbank,XRP,1,100,JPY,0,JPY,no such day",
    "2026/06/13 08:30:00,REBRAND,XRPL,XRP,1,,JPY,0,JPY,",
    "2026/06/14 08:30:00,BUY,bitbank,XRP,-1,100,JPY,0,JPY,",
    "2026/06/15 08:30:00,BUY,bitbank,XRP,1,,JPY,0,JPY,",
    "2026/06/16 08:30:00,BUY,bitbank,XRP,1,100,JPY",
    "2017/01/02 12:23:00,BUY,any,BCH,10,0,JPY,0,JPY,hard fork",
  ].join("\r\n");

  test("good lines become entries; bad lines are reported with their line number", () => {
    const { entries, answers, errors } = parseExchangeFile({ text: FILE, name: "bitbank", sha256: "ab12", now });
    expect(entries.map((e) => e.id)).toEqual(["bitbank:ab12:2", "bitbank:ab12:3", "bitbank:ab12:5", "bitbank:ab12:6", "bitbank:ab12:12"]);
    const [b, s, stake, fee, fork] = entries as [Entry, Entry, Entry, Entry, Entry];
    expect([b.time, b.received, b.sent, b.fee]).toEqual(["2026-04-01T00:00:00Z", [{ asset: "XRP", quantity: "1000" }], [{ asset: "JPY", quantity: "150500" }], { asset: "XRP", quantity: "0.1" }]);
    expect(s.memo).toBe("Source: bitbank / note, with comma\nand a line");
    expect(stake.received).toEqual([{ asset: "XRP", quantity: "1.25" }]);
    expect(fee.fee).toEqual({ asset: "XRP", quantity: "0.000012" });
    expect(fork.received).toEqual([{ asset: "BCH", quantity: "10" }]);
    expect(fork.sent).toEqual([]);
    // JPY BUY and SELL need no answer; staking 1.25 × 180.4 = 225.5, cut to 225 yen as every market value is.
    expect(answers.map((a) => [a.entry, a.category])).toEqual([
      ["bitbank:ab12:5", { kind: "income", yen: 225 }],
      ["bitbank:ab12:6", { kind: "none" }],
      ["bitbank:ab12:12", { kind: "buy", yen: 0 }],
    ]);
    expect(answers[0]!.at).toBe(NOW.toISOString());
    expect(errors.map((e) => e.line)).toEqual([7, 8, 9, 10, 11]);
    expect(errors[1]!.message.en).toContain("REBRAND");
    expect(errors[1]!.message.ja).toContain("REBRAND");
  });

  test("a stray quote refuses the file and names its line, instead of swallowing the trades after it", () => {
    const row = (comment: string) => `2025/01/01 09:00:00,BUY,x,XRP,1,100,JPY,0,JPY,${comment}`;
    const header = "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment";
    const read = (...comments: string[]) => parseExchangeFile({ text: [header, ...comments.map(row)].join("\n"), name: "x", sha256: "f", now });
    // Never closed; closed by the opening quote of a later comment.
    for (const broken of [read("", '"first', "", ""), read("", '"first', "", '"second"')]) {
      expect([broken.entries, broken.errors.map((e) => e.line)]).toEqual([[], [3]]);
      expect(broken.errors[0]!.message.en).toContain("not closed");
    }
    expect(read('"a ""quoted"" word"', '"two\nlines"', '""').entries).toHaveLength(3);
  });

  test("reads the Japanese header with BOM, its 価格 explanation and padded numbers", () => {
    const text = "\uFEFF日時,種類,ソース,主軸通貨,取引量,価格（主軸通貨1枚あたりの価格）,決済通貨,手数料,手数料通貨,コメント\r\n2017/01/02 12:23:34,BUY,取引所,ETH,2.0000000000 ,0.5000000000 ,BTC,0.0100000000 ,ETH,2.1.1.売買\r\n";
    const { entries, errors } = parseExchangeFile({ text, name: "cryptact", sha256: "cd", now });
    expect(errors).toEqual([]);
    expect([entries[0]!.received, entries[0]!.sent, entries[0]!.fee]).toEqual([[{ asset: "ETH", quantity: "2" }], [{ asset: "BTC", quantity: "1" }], { asset: "ETH", quantity: "0.01" }]);
  });

  test("SENDFEE and DEFIFEE come back out as they went in, under either networkFee", () => {
    const text = [
      "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
      "2025/01/01 09:00:00,BUY,x,XRP,10,100,JPY,0,JPY,",
      "2025/01/02 09:00:00,SENDFEE,x,XRP,1,,JPY,0,JPY,",
      "2025/01/03 09:00:00,DEFIFEE,x,XRP,2,,JPY,0,JPY,",
    ].join("\r\n");
    const { entries, answers } = parseExchangeFile({ text, name: "x", sha256: "f", now });
    for (const networkFee of ["expense", "quantity"] as const) {
      const settings: Settings = { ...DEFAULT_SETTINGS, networkFee };
      const [report] = calculateYears({ entries, answers, quotes: () => undefined, opening: {}, settings, suggest: (entry) => suggest({ entry, settings }), until: "2025-12-31T14:59:59.999Z", now: NOW });
      expect(parseCsv(cryptactFile({ report: report! }).text).slice(1).map((r) => [r.cells[1], r.cells[4]])).toEqual([["BUY", "10"], ["SENDFEE", "1"], ["DEFIFEE", "2"]]);
      // 1,000 yen over the 9 left by SENDFEE.
      expect([report!.expenses, report!.assets[0]!.closing]).toEqual([223, { quantity: "7", yen: 777 }]);
    }
  });

  test("a payment and a tip keep the yen their row's price gives; a tip's is only for when no market value is found", () => {
    const text = [
      "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
      "2025/01/01 09:00:00,PAY,x,XRP,3,250,JPY,0,JPY,",
      "2025/01/02 09:00:00,TIP,x,XRP,2,300,JPY,0,JPY,",
      "2025/01/03 09:00:00,PAY,x,XRP,3,,JPY,0,JPY,",
    ].join("\r\n");
    const { answers } = parseExchangeFile({ text, name: "x", sha256: "f", now });
    expect(answers.map((a) => a.category)).toEqual([{ kind: "spend", yen: 750 }, { kind: "giftGiven", yen: 600 }, { kind: "spend" }]);
  });

  test("lent coins, tips, reductions and yen costs are read; foreign currency is refused, not taken for crypto", () => {
    const text = [
      "Timestamp,Action,Source,Base,Volume,Price,Counter,Fee,FeeCcy,Comment",
      "2025/01/01 09:00:00,LEND,x,XRP,10,,JPY,0,JPY,",
      "2025/01/02 09:00:00,RECOVER,x,XRP,10,,JPY,0,JPY,",
      "2025/01/03 09:00:00,TIP,x,XRP,1,,JPY,0,JPY,",
      "2025/01/04 09:00:00,REDUCE,x,XRP,2,,JPY,0,JPY,",
      "2025/01/05 09:00:00,CASH,x,JPY,0,0,JPY,2000,JPY,",
      "2025/01/06 09:00:00,CASH,x,JPY,0,0,JPY,-2000,JPY,",
      // Its Volume says nothing, so leaving it out must not stop the file.
      "2025/01/06 10:00:00,CASH,x,JPY,,,JPY,3000,JPY,",
      "2025/01/07 09:00:00,BUY,kraken,XRP,100,2,USD,0,JPY,",
      "2025/01/08 09:00:00,SELL,kraken,XRP,100,2,EUR,0,JPY,",
      "2025/01/09 09:00:00,BUY,kraken,XRP,100,300,JPY,1,USD,",
      "2025/01/10 09:00:00,SENDFEE,x,USD,5,,JPY,0,JPY,",
    ].join("\r\n");
    const { entries, answers, errors } = parseExchangeFile({ text, name: "x", sha256: "f", now });
    expect(answers.map((a) => a.category.kind)).toEqual(["self", "self", "giftGiven", "lost", "none", "none"]);
    expect(entries.slice(-2).map((entry) => entry.fee)).toEqual([{ asset: "JPY", quantity: "2000" }, { asset: "JPY", quantity: "3000" }]);
    expect(errors.map((e) => [e.line, e.message.en.slice(0, 3)])).toEqual([[7, "CAS"], [9, "USD"], [10, "EUR"], [11, "USD"], [12, "USD"]]);
  });

  test("anything else is not read", () => {
    const { entries, errors } = parseExchangeFile({ text: "注文ID,取引ID,通貨ペア\r\n1,2,xrp_jpy\r\n", name: "bitbank", sha256: "ef", now });
    expect(entries).toEqual([]);
    expect(errors[0]!.message.en).toContain("Not a Cryptact custom file");
  });
});

// ---------------------------------------------------------------------------------------------------------------------

/** A fetcher answering by URL prefix, counting requests and how many ran at once. */
function fake(routes: [string, (url: string) => Response | Promise<Response>][]) {
  const calls: string[] = [];
  let [running, most] = [0, 0];
  const fetcher = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    running++;
    most = Math.max(most, running);
    try {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const route = routes.find(([prefix]) => url.startsWith(prefix));
      return route ? route[1](url) : new Response("not found", { status: 500 });
    } finally {
      running--;
    }
  }) as unknown as typeof fetch;
  return { fetcher, calls, most: () => most };
}

const candles = (start: number, width: number, count: number, close = (i: number) => `${100 + i}.5`) =>
  Response.json({ success: 1, data: { candlestick: [{ type: "x", ohlcv: Array.from({ length: count }, (_, i) => [close(i), "0", "0", close(i), "1", start + i * width]) }] } });

function mufgPage({ asOf, tts, ttb }: { asOf: string; tts: string; ttb: string }): Response {
  const html = `<p>As of ${asOf}</p><table><tr>\n\t\t\t\t\t<td class="t_center">USD</td>\n\t\t\t\t\t<td class="t_right">${tts} </td>\n\t\t\t\t\t<td class="t_right">${ttb} </td></tr></table>`;
  // The real page is Shift_JIS; bytes above 0x7f around the row must not matter.
  return new Response(new Uint8Array([0x95, 0x5c, ...new TextEncoder().encode(html), 0x82, 0xa0]));
}

describe("prices", () => {
  test("XRP: bitbank's 1min candle containing the moment, one request per day", async () => {
    const day = Date.UTC(2026, 5, 10);
    const { fetcher, calls } = fake([["https://public.bitbank.cc/xrp_jpy/candlestick/1min/20260610", () => candles(day, 60_000, 1440)]]);
    const cache: QuoteCache = new Map();
    const q = await readQuote({ asset: "XRP", time: "2026-06-10T00:02:30Z", priceSource: "bitbank", fetcher, now, cache });
    expect(q).toEqual({ asset: "XRP", time: "2026-06-10T00:02:30Z", yen: "102.5", source: "bitbank XRP/JPY 1min candle close (2026-06-10 00:02 UTC)", url: "https://public.bitbank.cc/xrp_jpy/candlestick/1min/20260610", retrieved: NOW.toISOString() });
    await readQuote({ asset: "XRP", time: "2026-06-10T23:59:59Z", priceSource: "bitbank", fetcher, now, cache });
    expect(calls).toHaveLength(1);
  });

  test("XRP: falls back to 1hour when 1min is not served, and says so", async () => {
    const day = Date.UTC(2017, 4, 25);
    const { fetcher, calls } = fake([
      ["https://public.bitbank.cc/xrp_jpy/candlestick/1min/", () => Response.json({ success: 0, data: { code: 10000 } }, { status: 404 })],
      ["https://public.bitbank.cc/xrp_jpy/candlestick/1hour/20170525", () => candles(day, 3600_000, 24)],
    ]);
    const q = await readQuote({ asset: "XRP", time: "2017-05-25T05:10:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() });
    expect(q?.yen).toBe("105.5");
    expect(q?.source).toStartWith("bitbank XRP/JPY 1hour candle close");
    expect(calls).toHaveLength(2);
  });

  test("XRP: no candle contains the moment, an unexpected answer, a future time", async () => {
    const { fetcher } = fake([["https://public.bitbank.cc/", () => candles(Date.UTC(2026, 5, 10), 60_000, 10)]]);
    expect(await readQuote({ asset: "XRP", time: "2026-06-10T12:00:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() })).toBeUndefined();
    const odd = fake([["https://public.bitbank.cc/", () => Response.json({ success: 1, data: { candlestick: [{ type: "1min", ohlcv: [["x"]] }] } })]]);
    await expect(readQuote({ asset: "XRP", time: "2026-06-10T12:00:00Z", priceSource: "bitbank", fetcher: odd.fetcher, now, cache: new Map() })).rejects.toThrow("unexpected");
    const future = fake([]);
    expect(await readQuote({ asset: "XRP", time: "2027-01-01T00:00:00Z", priceSource: "bitbank", fetcher: future.fetcher, now, cache: new Map() })).toBeUndefined();
    // Before each site has XRP: bitbank from 2017-05-25, GMO コイン from 2019-01-30 04:00 UTC.
    expect(await readQuote({ asset: "XRP", time: "2017-05-24T23:59:59Z", priceSource: "bitbank", fetcher: future.fetcher, now, cache: new Map() })).toBeUndefined();
    expect(await readQuote({ asset: "XRP", time: "2019-01-30T03:59:59Z", priceSource: "gmo", fetcher: future.fetcher, now, cache: new Map() })).toBeUndefined();
    expect(future.calls).toEqual([]);
  });

  test("a timed-out request names the site", async () => {
    const timeout = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    const message = (asset: string) => readQuote({ asset, time: "2026-06-10T03:00:00Z", priceSource: "bitbank", fetcher: timeout, now, cache: new Map() }).then(String, (error: Error) => error.message);
    expect(await Promise.all([message("XRP"), message("RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De")])).toEqual(["bitbank: The operation timed out.", "三菱UFJリサーチ&コンサルティング: The operation timed out."]);
  });

  test("XRP from GMO コイン: its date starts at 06:00 JST", async () => {
    const start = Date.UTC(2026, 5, 10, 21);
    const { fetcher, calls } = fake([["https://api.coin.z.com/public/v1/klines?symbol=XRP&interval=1min&date=20260611", () => Response.json(grown({ status: 0, data: Array.from({ length: 1440 }, (_, i) => ({ openTime: String(start + i * 60_000), close: `${200 + i}` })) }))]]);
    const q = await readQuote({ asset: "XRP", time: "2026-06-10T22:00:10Z", priceSource: "gmo", fetcher, now, cache: new Map() });
    expect(q?.yen).toBe("260");
    expect(calls).toEqual(["https://api.coin.z.com/public/v1/klines?symbol=XRP&interval=1min&date=20260611"]);
  });

  test("GMO コイン's 4hour series changes year at 00:00 UTC, not at 06:00 JST as its days do", async () => {
    const url = "https://api.coin.z.com/public/v1/klines?symbol=XRP&interval=";
    const none = () => Response.json({ status: 2, messages: [] }, { status: 404 });
    // The last candle of 2019 and the first of 2020, as the API serves them (2027-01-01).
    const { fetcher } = fake([
      [`${url}1min`, none],
      [`${url}1hour`, none],
      [`${url}4hour&date=2019`, () => Response.json({ status: 0, data: [{ openTime: "1577822400000", close: "20.934" }] })],
      [`${url}4hour&date=2020`, () => Response.json({ status: 0, data: [{ openTime: "1577836800000", close: "21.058" }] })],
    ]);
    const at = async (time: string) => (await readQuote({ asset: "XRP", time, priceSource: "gmo", fetcher, now, cache: new Map() }))?.yen;
    expect([await at("2019-12-31T22:00:00Z"), await at("2020-01-01T01:00:00Z")]).toEqual(["20.934", "21.058"]);
  });

  test("RLUSD: TTM of the JST day, the nearest earlier day with rates on a holiday, one MUFG request at a time", async () => {
    const pages: Record<string, Response | (() => Response)> = {
      // A day without rates shows today's, with real numbers: only its date tells.
      "251227": () => mufgPage({ asOf: "December 22, 2026", tts: "157.10", ttb: "155.10" }),
      // Real rates, as the page shows them (checked 2026-12-25).
      "251226": () => mufgPage({ asOf: "December 26, 2025", tts: "157.51", ttb: "155.51" }),
      "251230": () => mufgPage({ asOf: "December 30, 2025", tts: "157.56", ttb: "155.56" }),
    };
    const { fetcher, calls, most } = fake([["https://www.murc-kawasesouba.jp/fx/past/index.php?id=", (url) => (pages[url.slice(-6)] as () => Response)()]]);
    const cache: QuoteCache = new Map();
    // 2025-12-26T16:00Z is Saturday 27 December in Japan.
    const [holiday, weekday] = await Promise.all([
      readQuote({ asset: RLUSD, time: "2025-12-26T16:00:00Z", priceSource: "bitbank", fetcher, now, cache }),
      readQuote({ asset: "USDC.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE", time: "2025-12-30T05:00:00Z", priceSource: "bitbank", fetcher, now, cache }),
    ]);
    expect(holiday?.yen).toBe("156.51");
    expect(holiday?.source).toBe("三菱UFJ銀行 TTM (USD, 2025-12-26, the nearest earlier day with rates for 2025-12-27); 1 RLUSD = 1 USD assumed");
    expect(weekday?.yen).toBe("156.56");
    expect(weekday?.source).toContain("1 USDC = 1 USD assumed");
    expect(most()).toBe(1);
    expect(calls.map((u) => u.slice(-6)).sort()).toEqual(["251226", "251227", "251230"]);
  });

  test("RLUSD: today's rates not yet published are said to be missing, not taken from yesterday", async () => {
    const { fetcher, calls } = fake([["https://www.murc-kawasesouba.jp/", () => mufgPage({ asOf: "December 22, 2026", tts: "-", ttb: "-" })]]);
    await expect(readQuote({ asset: RLUSD, time: "2026-12-22T01:00:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() })).rejects.toThrow("for today, 2026-12-22, is not out yet");
    expect(calls).toHaveLength(1);
    expect(() => parseMufg({ html: "<p>nothing</p>", url: "", retrieved: "", date: "20251230" })).toThrow("without its date");
  });

  test("XAH: CoinGecko's hourly point at or before the moment; older than 365 days is not asked for", async () => {
    const day = Date.UTC(2026, 5, 10);
    const { fetcher, calls } = fake([
      [`https://api.coingecko.com/api/v3/coins/xahau/market_chart/range?vs_currency=jpy&from=${day / 1000}`, () => Response.json({ prices: Array.from({ length: 25 }, (_, i) => [day + i * 3600_000, 2.9 + i / 100]) })],
      ["https://api.coingecko.com/", () => Response.json({ error: { status: { error_code: 10012 } } }, { status: 401 })],
    ]);
    const q = await readQuote({ asset: "XAH", time: "2026-06-10T02:30:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() });
    expect(q?.yen).toBe("2.92");
    expect(q?.source).toBe("CoinGecko XAH/JPY hourly snapshot (2026-06-10 02:00 UTC)");
    // NOW is 2026-12-22 03:00 UTC: 2025-12-23 is the oldest day asked for.
    expect(await readQuote({ asset: "XAH", time: "2025-12-23T02:30:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() })).toBeUndefined();
    expect(calls).toHaveLength(2);
    expect(await readQuote({ asset: "XAH", time: "2025-12-22T23:59:59Z", priceSource: "bitbank", fetcher, now, cache: new Map() })).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  test("XAH: after a 429, CoinGecko is not asked again with that cache", async () => {
    const { fetcher, calls } = fake([["https://api.coingecko.com/", () => new Response("", { status: 429 })]]);
    const cache: QuoteCache = new Map();
    for (const time of ["2026-06-10T02:30:00Z", "2026-06-11T02:30:00Z"]) await expect(readQuote({ asset: "XAH", time, priceSource: "bitbank", fetcher, now, cache })).rejects.toThrow("CoinGecko limits how often it is asked (429)");
    expect(calls).toHaveLength(1);
  });

  test("anything else is undefined without a request", async () => {
    const { fetcher, calls } = fake([]);
    expect(await readQuote({ asset: "SOLO.rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz", time: "2026-06-10T02:30:00Z", priceSource: "bitbank", fetcher, now, cache: new Map() })).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test.skipIf(!live)(
    "live: bitbank, GMO コイン, 三菱UFJ銀行 TTM and CoinGecko XAH answer for past moments",
    async () => {
      const cache: QuoteCache = new Map();
      const bb = await readQuote({ asset: "XRP", time: "2025-12-30T03:00:30Z", priceSource: "bitbank", cache });
      expect(bb?.source).toStartWith("bitbank XRP/JPY 1min candle close (2025-12-30 03:00 UTC)");
      expect(Number(bb?.yen)).toBeGreaterThan(100);
      const gmo = await readQuote({ asset: "XRP", time: "2025-12-30T03:00:30Z", priceSource: "gmo", cache });
      expect(Math.abs(Number(gmo?.yen) - Number(bb?.yen))).toBeLessThan(10);
      const rlusd = await readQuote({ asset: RLUSD, time: "2025-12-30T03:00:00Z", priceSource: "bitbank", cache });
      expect(rlusd?.yen).toBe("156.56");
      const xah = await readQuote({ asset: "XAH", time: new Date(Date.now() - 30 * 86400_000).toISOString(), priceSource: "bitbank", cache });
      expect(Number(xah?.yen)).toBeGreaterThan(0);
    },
    120_000,
  );
});
