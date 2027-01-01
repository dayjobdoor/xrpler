import { describe, expect, test } from "bun:test";
import { decimalAdd, decimalCompare, decimalSub } from "../extensions/decimal.ts";
import { calculateYears, type Quotes } from "../extensions/tax/engine.ts";
import { suggest } from "../extensions/tax/suggest.ts";
import { type Answer, type Category, DEFAULT_SETTINGS, type Entry, type Movement, type Opening, type Quote, type Settings, type YearReport } from "../extensions/tax/types.ts";

// Worked examples from 国税庁「暗号資産等に関する税務上の取扱いについて（情報）」令和8年12月版
// (https://www.nta.go.jp/publication/pamph/pdf/virtual_currency_faq_03.pdf), then properties over random histories.

const NOW = new Date("2026-12-22T00:00:00Z");
const END_2025 = "2025-12-31T14:59:59.999Z";
const [V1, V2, L1] = ["A".repeat(64), "B".repeat(64), "C".repeat(64)];

function entry({ id, time, received = [], sent = [], fee = null, account = "rUser" }: { id: string; time: string; received?: Movement[]; sent?: Movement[]; fee?: Movement | null; account?: string | null }): Entry {
  return { id, time, source: account ? "xrpl:mainnet" : "exchange", account, hash: null, ledgerIndex: null, type: "Payment", received, sent, fee, counterparty: null, destinationTag: null, memo: null };
}
const m = (asset: string, quantity: string): Movement => ({ asset, quantity });
const quote = (asset: string, yen: string, time: string): Quote => ({ asset, time, yen, source: "test", url: "https://example.test", retrieved: time });
const prices =
  (table: Record<string, string>): Quotes =>
  ({ asset, time }) =>
    table[asset] === undefined ? undefined : quote(asset, table[asset]!, time);

function run({
  entries,
  categories,
  quotes = prices({}),
  opening = {},
  settings = {},
  until = END_2025,
  suggest = () => null,
}: {
  entries: Entry[];
  categories: Record<string, Category>;
  quotes?: Quotes;
  opening?: Opening;
  settings?: Partial<Settings>;
  until?: string;
  suggest?: (e: Entry) => { category: Category; sure: boolean } | null;
}): YearReport[] {
  const answers: Answer[] = Object.entries(categories).map(([id, category]) => ({ entry: id, category, note: null, at: "2026-01-01T00:00:00Z" }));
  return calculateYears({ entries, answers, quotes, opening, settings: { ...DEFAULT_SETTINGS, ...settings }, suggest, until, now: NOW });
}
const only = (reports: YearReport[]): YearReport => {
  expect(reports).toHaveLength(1);
  return reports[0]!;
};
const row = (report: YearReport, asset: string) => report.assets.find((a) => a.asset === asset)!;
/** 移動平均法 for these assets, notified in time for 2025 and 2026. */
const moving = (...assets: string[]): Partial<Settings> => ({ movingAverage: Object.fromEntries(assets.map((a) => [a, "2025-03-15"])) });

// FAQ 2-4's trades, also used by the per-asset method tests.
const faq24Entries = [
  entry({ id: "1", time: "2025-03-01T01:00:00Z", received: [m("BTC", "4")] }),
  entry({ id: "2", time: "2025-06-20T01:00:00Z", received: [m("BTC", "2")] }),
  entry({ id: "3", time: "2025-07-10T01:00:00Z", sent: [m("BTC", "2")] }),
  entry({ id: "4", time: "2025-09-15T01:00:00Z", received: [m("BTC", "0.5")] }),
  entry({ id: "5", time: "2025-11-30T01:00:00Z", sent: [m("BTC", "3")] }),
];
const faq24Categories: Record<string, Category> = {
  "1": { kind: "buy", yen: 1_845_000 },
  "2": { kind: "buy", yen: 1_650_000 },
  "3": { kind: "sell", yen: 2_400_000 },
  "4": { kind: "buy", yen: 542_800 },
  "5": { kind: "sell", yen: 2_895_000 },
};

describe("国税庁 FAQ worked examples", () => {
  // 1-1: 4 BTC for 4,000,000円, 0.2 BTC sold for 210,000円 → 10,000円.
  test("1-1 a sale for yen", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-04-02T01:00:00Z", received: [m("BTC", "4")] }), entry({ id: "sell", time: "2025-04-20T01:00:00Z", sent: [m("BTC", "0.2")] })],
        categories: { buy: { kind: "buy", yen: 4_000_000 }, sell: { kind: "sell", yen: 210_000 } },
      }),
    );
    expect([report.revenue, report.cost, report.profit]).toEqual([210_000, 200_000, 10_000]);
  });

  // 1-2: 0.3 BTC paid for goods priced 403,000円 → 103,000円.
  test("1-2 paying for goods", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-04-02T01:00:00Z", received: [m("BTC", "4")] }), entry({ id: "pay", time: "2025-10-05T01:00:00Z", sent: [m("BTC", "0.3")] })],
        categories: { buy: { kind: "buy", yen: 4_000_000 }, pay: { kind: "spend", yen: 403_000 } },
        quotes: prices({ BTC: "1350000" }),
      }),
    );
    expect([report.revenue, report.cost, report.profit]).toEqual([403_000, 300_000, 103_000]);
  });

  // 1-3: 1 BTC for 40 XRP at 1 XRP = 30,000円 → 200,000円; the XRP cost 1,200,000円.
  test("1-3 a swap is a sale at the value of what was received", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-04-02T01:00:00Z", received: [m("BTC", "4")] }), entry({ id: "swap", time: "2025-11-02T01:00:00Z", sent: [m("BTC", "1")], received: [m("XRP", "40")] })],
        categories: { buy: { kind: "buy", yen: 4_000_000 }, swap: { kind: "trade" } },
        // BTC's own price differs: B's value decides.
        quotes: prices({ XRP: "30000", BTC: "1100000" }),
      }),
    );
    expect([report.revenue, report.cost, report.profit]).toEqual([1_200_000, 1_000_000, 200_000]);
    expect(row(report, "XRP").acquired).toEqual({ quantity: "40", yen: 1_200_000 });
    expect(row(report, "XRP").closing).toEqual({ quantity: "40", yen: 1_200_000 });
  });

  // 1-3, valued by A when B has no price; open when neither has one.
  test("1-3 falls back to the price of what was given, else stays open", () => {
    const entries = [entry({ id: "buy", time: "2025-04-02T01:00:00Z", received: [m("BTC", "4")] }), entry({ id: "swap", time: "2025-11-02T01:00:00Z", sent: [m("BTC", "1")], received: [m("ABC.rIssuer", "40")] })];
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 4_000_000 }, swap: { kind: "trade" } };
    const byA = only(run({ entries, categories, quotes: prices({ BTC: "1100000" }) }));
    expect(row(byA, "ABC.rIssuer").acquired.yen).toBe(1_100_000);
    expect(byA.profit).toBe(100_000);
    const none = only(run({ entries, categories }));
    expect(none.open.map((o) => [o.entry.id, o.reason])).toEqual([["swap", "price"]]);
    expect([none.revenue, none.cost, row(none, "BTC").closing.quantity]).toEqual([0, 0, "4"]);
  });

  // 1-5: 2 BTC for 2,000,000円 with a 550円 fee → acquired at 2,000,550円.
  test("1-5 a purchase fee joins the cost", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-10-02T01:00:00Z", account: null, received: [m("BTC", "2")], sent: [m("JPY", "2000000")], fee: m("JPY", "550") })],
        categories: { buy: { kind: "trade" } },
      }),
    );
    expect(row(report, "BTC").acquired).toEqual({ quantity: "2", yen: 2_000_550 });
    expect(report.expenses).toBe(0);
  });

  // 2-3: a selling fee is an expense.
  test("2-3 a selling fee is an expense", () => {
    const report = only(
      run({
        entries: [
          entry({ id: "buy", time: "2025-10-02T01:00:00Z", received: [m("BTC", "2")] }),
          entry({ id: "sell", time: "2025-10-03T01:00:00Z", account: null, sent: [m("BTC", "1")], received: [m("JPY", "1200000")], fee: m("JPY", "440") }),
        ],
        categories: { buy: { kind: "buy", yen: 2_000_000 }, sell: { kind: "trade" } },
      }),
    );
    expect([report.revenue, report.cost, report.expenses, report.profit]).toEqual([1_200_000, 1_000_000, 440, 199_560]);
  });

  // 1-6: a split brings no income and costs 0円; the whole sale price is then the gain.
  test("1-6 coins from a split cost 0 yen", () => {
    const report = only(
      run({
        entries: [entry({ id: "split", time: "2025-08-01T01:00:00Z", received: [m("BCH", "4")] }), entry({ id: "sell", time: "2025-09-01T01:00:00Z", sent: [m("BCH", "1")] })],
        categories: { split: { kind: "split" }, sell: { kind: "sell", yen: 50_000 } },
        quotes: prices({ BCH: "60000" }),
      }),
    );
    expect(row(report, "BCH").acquired.yen).toBe(0);
    expect([report.income, report.revenue, report.cost, report.profit]).toEqual([0, 50_000, 0, 50_000]);
  });

  // 2-4: the same trades give 3,106,000円 under 総平均法 and 3,080,200円 under 移動平均法; the 計算書 example on
  // page 27 (2-8) adds proceeds of 5,295,000円 and 所得金額 2,189,000円.
  const faq24 = faq24Entries;
  const faq24Answers = faq24Categories;
  test("2-4 総平均法: 3,106,000 yen", () => {
    const report = only(run({ entries: faq24, categories: faq24Answers }));
    const btc = row(report, "BTC");
    expect(btc.acquired).toEqual({ quantity: "6.5", yen: 4_037_800 });
    expect(btc.average).toBe(621_200);
    expect(btc.closing).toEqual({ quantity: "1.5", yen: 931_800 });
    expect([report.revenue, report.cost, report.profit]).toEqual([5_295_000, 3_106_000, 2_189_000]);
  });
  test("2-4 移動平均法: 3,080,200 yen", () => {
    // Notified on the last day for the year of the first purchase (所得税法施行令 119条の3②).
    const report = only(run({ entries: faq24, categories: faq24Answers, settings: { movingAverage: { BTC: "2026-03-15" } } }));
    const btc = row(report, "BTC");
    expect(btc.average).toBe(638_400);
    expect(btc.closing).toEqual({ quantity: "1.5", yen: 957_600 });
    expect(report.cost).toBe(3_080_200);
    expect(report.lines.filter((l) => l.effect === "disposed").map((l) => l.cost)).toEqual([1_165_000, 1_915_200]);
  });
});

describe("method per asset (所得税法施行令 119条の3①)", () => {
  // FAQ 2-4's trades for BTC under 総平均法 and the same trades for ETH under 移動平均法, in one year.
  const both = faq24Entries.flatMap((e) => [e, { ...e, id: `eth-${e.id}`, received: e.received.map((x) => m("ETH", x.quantity)), sent: e.sent.map((x) => m("ETH", x.quantity)) }]);
  const answers = Object.fromEntries(Object.entries(faq24Categories).flatMap(([id, c]) => [[id, c], [`eth-${id}`, c]]));
  test("each asset keeps its own method", () => {
    const report = only(run({ entries: both, categories: answers, settings: { movingAverage: { ETH: "2025-06-01" } } }));
    expect([row(report, "BTC").closing.yen, row(report, "ETH").closing.yen]).toEqual([931_800, 957_600]);
    expect(report.cost).toBe(3_106_000 + 3_080_200);
  });
  test("the first year's deadline moves past a weekend (国税通則法 10条②): 15 March 2026 is a Sunday", () => {
    const report = only(run({ entries: both, categories: answers, settings: { movingAverage: { ETH: "2026-03-16" } } }));
    expect(row(report, "ETH").closing.yen).toBe(957_600);
    expect(report.warnings.map((w) => w.en).some((w) => w.startsWith("ETH:"))).toBe(false);
  });
  test("a notification after the first year's deadline leaves that year on 総平均法, with a warning", () => {
    const report = only(run({ entries: both, categories: answers, settings: { movingAverage: { ETH: "2026-03-17" } } }));
    expect(row(report, "ETH").closing.yen).toBe(931_800);
    expect(report.warnings.map((w) => w.en).filter((w) => w.startsWith("ETH:"))).toEqual([
      "ETH: the 移動平均法 notification of 2026-03-17 does not reach 2025, so 2025 uses 総平均法 (所得税法施行令 119条の3②, 119条の4, 119条の5).",
    ]);
  });
  test("filed late, it is a change from the next year, counted only if approved (所得税法施行令 119条の4)", () => {
    // First acquired in 2024, notified 2025-05-01: 2025 stays on 総平均法, 2026 is the year of the change.
    const shifted = both.map((e) => ({ ...e, time: e.time.replace("2025-", "2024-") }));
    const later = [
      entry({ id: "eth-6", time: "2026-02-01T01:00:00Z", received: [m("ETH", "1")] }),
      entry({ id: "eth-7", time: "2026-03-01T01:00:00Z", sent: [m("ETH", "1")] }),
    ];
    const reports = run({
      entries: [...shifted, ...later],
      categories: { ...answers, "eth-6": { kind: "buy", yen: 1_000_000 }, "eth-7": { kind: "sell", yen: 1_000_000 } },
      settings: { movingAverage: { ETH: "2025-05-01" } },
      until: "2026-06-01T00:00:00Z",
    });
    expect(reports.map((r) => r.year)).toEqual([2024, 2025, 2026]);
    expect(reports[0]!.warnings.map((w) => w.en).some((w) => w.startsWith("ETH: the 移動平均法 notification"))).toBe(true);
    expect(reports[1]!.warnings.map((w) => w.en).some((w) => w.startsWith("ETH: the 移動平均法 notification"))).toBe(true);
    expect(reports[2]!.warnings.map((w) => w.en).filter((w) => w.startsWith("ETH:"))).toEqual(["ETH: 移動平均法 from 2026 is a change of method and counts only if it was approved (所得税法施行令 119条の4, FAQ 2-6)."]);
    // Moving average in 2026: the 1 ETH bought at 1,000,000 joins 1.5 ETH carried at 931,800 → unit 772,720;
    // selling 1 leaves ceil(772,720 × 1.5) = 1,159,080.
    expect(row(reports[2]!, "ETH").closing).toEqual({ quantity: "1.5", yen: 1_159_080 });
  });
  test("a running year is a preview only for the assets under 総平均法", () => {
    const [, running] = run({ entries: both, categories: answers, settings: { movingAverage: { ETH: "2025-06-01" } }, until: "2026-12-31T00:00:00Z" });
    expect(running!.warnings.map((w) => w.en).filter((w) => w.includes("preview"))).toEqual([
      "2026 is not over: under 総平均法 (BTC) the unit cost, every cost, the closing value and what depends on them (income from an AMM withdrawal under hold) are a preview until 31 December.",
    ]);
  });
});

describe("whole yen between a sale and a fee", () => {
  const buy = entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "3")] });
  const fee = (time: string) => entry({ id: "fee", time, fee: m("XRP", "1") });
  const sell = (time: string) => entry({ id: "sell", time, sent: [m("XRP", "1")] });
  const categories: Record<string, Category> = { buy: { kind: "buy", yen: 100 }, fee: { kind: "none" }, sell: { kind: "sell", yen: 50 } };

  // 002.xlsx: 売却原価 (G) = 総平均単価 × 売却数量, rounded up: 33.33… × 1 is 34, whenever the fee was paid.
  test("総平均法: the sale costs what the form computes, before or after a fee", () => {
    const [early, late] = ["2025-02-01T01:00:00Z", "2025-03-01T01:00:00Z"];
    const figures = [[fee(early), sell(late)], [sell(early), fee(late)]].map((rest) => only(run({ entries: [buy, ...rest], categories }))).map(({ cost, expenses, profit }) => ({ cost, expenses, profit }));
    expect(figures).toEqual([{ cost: 34, expenses: 33, profit: -17 }, { cost: 34, expenses: 33, profit: -17 }]);
  });
});

describe("USD stablecoins", () => {
  test("holding or trading RLUSD adds one note", () => {
    const rlusd = "RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const report = only(
      run({
        entries: [entry({ id: "a", time: "2025-01-10T01:00:00Z", received: [m(rlusd, "10")] }), entry({ id: "b", time: "2025-01-11T01:00:00Z", received: [m(rlusd, "5")] })],
        categories: { a: { kind: "income" }, b: { kind: "income" } },
        quotes: prices({ [rlusd]: "150" }),
      }),
    );
    expect(report.warnings.map((w) => w.en).filter((w) => w.includes("資金決済法 2条14項"))).toHaveLength(1);
    const other = only(run({ entries: [entry({ id: "a", time: "2025-01-10T01:00:00Z", received: [m("RLUSD.rSomeoneElse", "10")] })], categories: { a: { kind: "split" } } }));
    expect(other.warnings.map((w) => w.en).some((w) => w.includes("資金決済法"))).toBe(false);
    const usdc = only(run({ entries: [entry({ id: "a", time: "2025-01-10T01:00:00Z", received: [m("USDC.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE", "10")] })], categories: { a: { kind: "split" } } }));
    expect(usdc.warnings.map((w) => w.en).filter((w) => w.includes("資金決済法 2条14項"))).toHaveLength(1);
  });
});

describe("rounding as the 計算書 round", () => {
  const entries = [entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("X", "3")] }), entry({ id: "sell", time: "2025-02-10T01:00:00Z", sent: [m("X", "1")] })];
  const categories: Record<string, Category> = { buy: { kind: "buy", yen: 100 }, sell: { kind: "sell", yen: 50 } };
  test("総平均法 rounds the cost up (002.xlsx ROUNDUP)", () => {
    const report = only(run({ entries, categories }));
    expect([report.cost, row(report, "X").closing.yen]).toEqual([34, 66]);
  });
  test("移動平均法 rounds the balance up (001.xlsx ROUNDUP)", () => {
    const report = only(run({ entries, categories, settings: moving("X") }));
    expect([report.cost, row(report, "X").closing.yen]).toEqual([33, 67]);
  });
  test("market values are cut to whole yen", () => {
    const report = only(run({ entries: [entry({ id: "in", time: "2025-01-10T01:00:00Z", received: [m("XRP", "1.5")] })], categories: { in: { kind: "income" } }, quotes: prices({ XRP: "333.33" }) }));
    expect([report.income, row(report, "XRP").acquired.yen]).toEqual([499, 499]);
  });
});

describe("categories", () => {
  test("an entry without an answer or a sure suggestion is open and in no figure", () => {
    const entries = [entry({ id: "a", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "b", time: "2025-01-11T01:00:00Z", received: [m("XRP", "5")] })];
    const report = only(
      run({
        entries,
        categories: {},
        quotes: prices({ XRP: "100" }),
        suggest: (e) => ({ category: { kind: "income" }, sure: e.id === "b" }),
      }),
    );
    expect(report.open.map((o) => [o.entry.id, o.reason, o.assets])).toEqual([["a", "category", ["XRP"]]]);
    expect([report.income, row(report, "XRP").closing.quantity]).toEqual([500, "5"]);
  });

  test("the latest answer wins", () => {
    const entries = [entry({ id: "a", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] })];
    const answers: Answer[] = [
      { entry: "a", category: { kind: "income" }, note: null, at: "2026-02-01T00:00:00Z" },
      { entry: "a", category: { kind: "self" }, note: null, at: "2026-01-01T00:00:00Z" },
    ];
    const income = (given: Answer[]) => calculateYears({ entries, answers: given, quotes: prices({ XRP: "100" }), opening: {}, settings: DEFAULT_SETTINGS, suggest: () => null, until: END_2025, now: NOW })[0]!.income;
    expect([income(answers), income(answers.toReversed())]).toEqual([1000, 1000]);
  });

  test("a gift given is a disposal at market value (FAQ 2-10)", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "gift", time: "2025-02-10T01:00:00Z", sent: [m("XRP", "4")] })],
        categories: { buy: { kind: "buy", yen: 1000 }, gift: { kind: "giftGiven" } },
        quotes: prices({ XRP: "300" }),
      }),
    );
    expect([report.revenue, report.cost, report.profit]).toEqual([1200, 400, 800]);
  });

  // 2-10: 1 BTC bought for 450,000円 and sold for 450,000円 when it was worth 1,000,000円: below 70%.
  test("2-10 a sale below 70% of market value is warned about", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-04-09T01:00:00Z", received: [m("BTC", "1")] }), entry({ id: "sell", time: "2025-05-20T01:00:00Z", sent: [m("BTC", "1")] })],
        categories: { buy: { kind: "buy", yen: 450_000 }, sell: { kind: "sell", yen: 450_000 } },
        quotes: prices({ BTC: "1000000" }),
      }),
    );
    expect(report.warnings.map((w) => w.en).filter((w) => w.includes("70%"))).toEqual(["sell: 450000 yen is below 70% of the market value 1000000 yen (FAQ 2-10)."]);
    // Exactly 70% is not below it.
    const atSeventy = only(
      run({
        entries: [entry({ id: "buy", time: "2025-04-09T01:00:00Z", received: [m("BTC", "1")] }), entry({ id: "sell", time: "2025-05-20T01:00:00Z", sent: [m("BTC", "1")] })],
        categories: { buy: { kind: "buy", yen: 450_000 }, sell: { kind: "sell", yen: 700_000 } },
        quotes: prices({ BTC: "1000000" }),
      }),
    );
    expect(atSeventy.warnings.filter((w) => w.en.includes("70%"))).toEqual([]);
  });

  test("within one second a sale takes the coins before a fee does, whichever was recorded first", () => {
    for (const networkFee of ["expense", "quantity"] as const) {
      const report = only(
        run({
          entries: [
            entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }),
            entry({ id: "fee", time: "2025-02-10T01:00:00Z", fee: m("XRP", "1") }),
            entry({ id: "sell", time: "2025-02-10T01:00:00Z", sent: [m("XRP", "10")] }),
          ],
          categories: { buy: { kind: "buy", yen: 1000 }, fee: { kind: "none" }, sell: { kind: "sell", yen: 3000 } },
          settings: { networkFee },
        }),
      );
      const sale = report.lines.find((l) => l.entry.id === "sell")!;
      expect([sale.cost, sale.unexplained]).toEqual([1000, undefined]);
      expect(report.lines.find((l) => l.entry.id === "fee")!.unexplained).toBe("1");
    }
  });

  test("lost coins leave the holding at cost, are not deducted, and are named in a warning", () => {
    const report = only(
      run({
        entries: [entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "gone", time: "2025-02-10T01:00:00Z", sent: [m("XRP", "4")] })],
        categories: { buy: { kind: "buy", yen: 1000 }, gone: { kind: "lost" } },
      }),
    );
    expect([report.cost, report.expenses, row(report, "XRP").closing.yen]).toEqual([0, 0, 600]);
    expect(report.warnings.map((w) => w.en).some((w) => w.includes("gone"))).toBe(true);
  });

  test("ignore leaves only the fee it burned, and is listed; self moves nothing but its fee", () => {
    const report = only(
      run({
        entries: [
          entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }),
          entry({ id: "skip", time: "2025-01-11T01:00:00Z", received: [m("XRP", "99")], fee: m("XRP", "1") }),
          entry({ id: "move", time: "2025-01-12T01:00:00Z", sent: [m("XRP", "5")], fee: m("XRP", "1") }),
        ],
        categories: { buy: { kind: "buy", yen: 1000 }, skip: { kind: "ignore" }, move: { kind: "self" } },
      }),
    );
    expect(row(report, "XRP").closing).toEqual({ quantity: "8", yen: 800 });
    expect(report.expenses).toBe(200);
    expect(report.lines.filter((l) => l.entry.id === "skip").map((l) => [l.effect, l.quantity, l.cost])).toEqual([["fee", "1", 100]]);
    expect(report.warnings.map((w) => w.en).some((w) => w.includes("skip"))).toBe(true);
  });

  test("ignore on a received or an imported trade books nothing; a burned fee follows networkFee", () => {
    const buy = entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] });
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 1000 }, skip: { kind: "ignore" } };
    const skip = { id: "skip", time: "2025-01-11T01:00:00Z", received: [m("XRP", "99")] };
    const of = (e: Entry, settings: Partial<Settings> = {}) => {
      const report = only(run({ entries: [buy, e], categories, settings }));
      return [row(report, "XRP").closing, report.expenses];
    };
    expect(of(entry(skip))).toEqual([{ quantity: "10", yen: 1000 }, 0]);
    // A trading fee belongs to the ignored trade; nothing was burned.
    expect(of(entry({ ...skip, account: null, fee: m("XRP", "1") }))).toEqual([{ quantity: "10", yen: 1000 }, 0]);
    expect(of(entry({ ...skip, fee: m("XRP", "1") }), { networkFee: "quantity" })).toEqual([{ quantity: "9", yen: 1000 }, 0]);
  });

  test("Cryptact's SENDFEE and DEFIFEE keep their own meaning, whatever networkFee says", () => {
    const buy = entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] });
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 1000 }, fee: { kind: "none" } };
    for (const networkFee of ["expense", "quantity"] as const) {
      const expenses = (type: string, fee = m("XRP", "1")) => only(run({ entries: [buy, { ...entry({ id: "fee", time: "2025-01-11T01:00:00Z", account: null, fee }), type }], categories, settings: { networkFee } })).expenses;
      expect([expenses("SENDFEE"), expenses("DEFIFEE")]).toEqual([0, 100]);
      const yen = m("JPY", "2000");
      expect([expenses("SENDFEE", yen), expenses("DEFIFEE", yen), expenses("CASH", yen)]).toEqual([0, 2000, 2000]);
      // The trading fee of any other row follows the setting.
      expect(expenses("BUY")).toBe(networkFee === "expense" ? 100 : 0);
    }
  });

  test("under 総平均法 a quantity-only fee that takes the last coins leaves no yen behind", () => {
    const entries = [
      entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }),
      entry({ id: "sell", time: "2025-01-11T01:00:00Z", sent: [m("XRP", "8")] }),
      entry({ id: "f1", time: "2025-01-12T01:00:00Z", fee: m("XRP", "1") }),
      entry({ id: "f2", time: "2025-01-13T01:00:00Z", fee: m("XRP", "2") }),
    ];
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 1000 }, sell: { kind: "sell", yen: 900 }, f1: { kind: "none" }, f2: { kind: "none" } };
    const all = only(run({ entries, categories, settings: { networkFee: "quantity" } }));
    expect([row(all, "XRP").closing, all.cost, all.expenses]).toEqual([{ quantity: "0", yen: 0 }, 1000, 0]);
    // Nothing sold: the cost has nowhere to go but the fee.
    const fees = only(run({ entries: [entries[0]!, { ...entries[3]!, fee: m("XRP", "10") }], categories, settings: { networkFee: "quantity" } }));
    expect([row(fees, "XRP").closing, fees.cost, fees.expenses]).toEqual([{ quantity: "0", yen: 0 }, 0, 1000]);
  });

  test("network fee as quantity only lowers the holding", () => {
    const entries = [entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "set", time: "2025-01-12T01:00:00Z", fee: m("XRP", "2") }), entry({ id: "sell", time: "2025-01-13T01:00:00Z", sent: [m("XRP", "8")] })];
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 1000 }, set: { kind: "none" }, sell: { kind: "sell", yen: 1000 } };
    for (const method of [{}, moving("XRP")]) {
      const report = only(run({ entries, categories, settings: { networkFee: "quantity", ...method } }));
      expect([report.cost, report.expenses, row(report, "XRP").closing.yen]).toEqual([1000, 0, 0]);
    }
  });

  test("airdrop follows its setting", () => {
    const entries = [entry({ id: "drop", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] })];
    const market = only(run({ entries, categories: { drop: { kind: "airdrop" } }, quotes: prices({ XRP: "100" }) }));
    const zero = only(run({ entries, categories: { drop: { kind: "airdrop" } }, settings: { airdrop: "zero" } }));
    expect([market.income, row(market, "XRP").acquired.yen, zero.income, row(zero, "XRP").acquired.yen]).toEqual([1000, 1000, 0, 0]);
  });

  test("inherited and gifts received take the given yen as cost and bring no income", () => {
    const report = only(
      run({
        entries: [entry({ id: "will", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "gift", time: "2025-01-11T01:00:00Z", received: [m("XRP", "5")] })],
        categories: { will: { kind: "inherited", yen: 700 }, gift: { kind: "giftReceived" } },
        quotes: prices({ XRP: "100" }),
      }),
    );
    expect([report.income, row(report, "XRP").acquired.yen]).toEqual([0, 1200]);
  });
});

describe("more sold than held", () => {
  const entries = [entry({ id: "buy", time: "2025-01-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "sell", time: "2025-02-10T01:00:00Z", sent: [m("XRP", "15")] })];
  const categories: Record<string, Category> = { buy: { kind: "buy", yen: 1000 }, sell: { kind: "sell", yen: 3000 } };
  test("the excess is unexplained, costed by missingCost, with a warning, never negative", () => {
    const zero = only(run({ entries, categories }));
    expect(row(zero, "XRP").unexplained).toBe("5");
    expect(row(zero, "XRP").closing).toEqual({ quantity: "0", yen: 0 });
    expect(zero.cost).toBe(1000);
    expect(zero.warnings.map((w) => w.en).some((w) => w.includes("exchange"))).toBe(true);
    const five = only(run({ entries, categories, settings: { missingCost: "fivePercent" } }));
    // 5% of the proceeds of the 5 unexplained of 15: 3000 × 5/15 × 5% = 50.
    expect(five.cost).toBe(1050);
  });
  test("a move that cost the issuer's fee leaves what arrived, not what was sent", () => {
    const entries = [
      entry({ id: "buy", time: "2025-03-01T01:00:00Z", received: [m("TOK.rI", "1002")] }),
      { ...entry({ id: "move", time: "2025-03-02T01:00:00Z", sent: [m("TOK.rI", "1002")] }), otherSide: [m("TOK.rI", "1000")] },
    ];
    const categories: Record<string, Category> = { buy: { kind: "buy", yen: 100_200 }, move: { kind: "self" } };
    // Paid to the issuer, not burned: `networkFee` does not decide it.
    for (const networkFee of ["expense", "quantity"] as const) {
      const report = only(run({ entries, categories, settings: { networkFee } }));
      expect([row(report, "TOK.rI").closing, report.expenses]).toEqual([{ quantity: "1000", yen: 100_000 }, 200]);
    }
  });

  test("a stored `self` is not applied where what was sent and what arrived differ", () => {
    const time = "2025-03-02T01:00:00Z";
    const [xrp, tok] = [m("XRP", "10"), m("TOK.rI", "5")];
    const self: Record<string, Category> = { move: { kind: "self" } };
    const base = entry({ id: "move", time });
    const asked = (e: Entry) => only(run({ entries: [e], categories: self })).open.map((o) => o.reason);
    expect(asked({ ...base, sent: [xrp], otherSide: [tok] })).toEqual(["category"]);
    expect(asked({ ...base, received: [tok], otherSide: [xrp] })).toEqual(["category"]);
    // Only part of it was changed on the way.
    expect(asked({ ...base, sent: [xrp], otherSide: [m("XRP", "4"), tok] })).toEqual(["category"]);
    for (const same of [{ sent: [xrp] }, { received: [tok] }, { sent: [xrp], otherSide: [m("XRP", "9")] }, { received: [tok], otherSide: [m("TOK.rI", "6")] }]) expect(asked({ ...base, ...same })).toEqual([]);
    // Both sides in one record, as once the other account is registered: the exchange it was.
    const report = only(run({ entries: [{ ...base, sent: [xrp], received: [tok] }], categories: self, quotes: prices({ "TOK.rI": "100" }), suggest: () => ({ category: { kind: "trade" }, sure: true }) }));
    expect([report.open, report.revenue, row(report, "TOK.rI").closing]).toEqual([[], 500, { quantity: "5", yen: 500 }]);
  });

  test("NFTs without a record of coming in are one warning, however many", () => {
    const ids = ["0A", "0B", "0C"].map((byte) => `NFT:${byte.repeat(32)}`);
    const report = only(run({ entries: ids.map((id, i) => entry({ id: `s${i}`, time: `2025-03-0${i + 1}T01:00:00Z`, sent: [m(id, "1")] })), categories: Object.fromEntries(ids.map((_, i) => [`s${i}`, { kind: "sell", yen: 1000 }])) }));
    expect(ids.map((id) => row(report, id).unexplained)).toEqual(["1", "1", "1"]);
    expect(report.warnings.map((w) => w.en).filter((w) => w.includes("went out"))).toEqual(["3 NFTs went out that these records never saw come in, costed at 0 yen."]);
  });

  test("a purchase in the same second counts before the sale, whatever the record order", () => {
    const same = [entry({ id: "z-buy", time: "2025-02-10T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "a-sell", time: "2025-02-10T01:00:00Z", sent: [m("XRP", "10")] })];
    const report = only(run({ entries: same, categories: { "z-buy": { kind: "buy", yen: 1000 }, "a-sell": { kind: "sell", yen: 3000 } }, settings: moving("XRP") }));
    expect([row(report, "XRP").unexplained, report.cost]).toEqual(["0", 1000]);
  });
});

describe("liquidity, vaults, NFTs", () => {
  const LP = `03${"A".repeat(38)}.rAMM`;
  const deposit = entry({ id: "dep", time: "2025-02-01T01:00:00Z", sent: [m("XRP", "10"), m("USD.rIssuer", "20")], received: [m(LP, "7")] });
  const withdraw = entry({ id: "wd", time: "2025-03-01T01:00:00Z", sent: [m(LP, "7")], received: [m("XRP", "9"), m("USD.rIssuer", "25")] });
  const buy = [entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "b2", time: "2025-01-01T02:00:00Z", received: [m("USD.rIssuer", "20")] })];
  const categories: Record<string, Category> = { b1: { kind: "buy", yen: 1000 }, b2: { kind: "buy", yen: 3000 }, dep: { kind: "liquidity" }, wd: { kind: "liquidity" } };
  const quotes = prices({ XRP: "200", "USD.rIssuer": "150" });

  test("exchange: deposit and withdrawal are swaps valued at the assets put in and taken out", () => {
    const report = only(run({ entries: [...buy, deposit, withdraw], categories, quotes, settings: moving("XRP", "USD.rIssuer") }));
    // Deposit: XRP 2000 and USD 3000 disposed (cost 1000 + 3000), LP acquired at 5000. Withdrawal: LP disposed at
    // 1800 + 3750 = 5550 (cost 5000).
    expect([report.revenue, report.cost, report.profit]).toEqual([10_550, 9_000, 1_550]);
    expect(row(report, LP).closing).toEqual({ quantity: "0", yen: 0 });
  });

  test("hold: cost moves into the LP token, and value beyond it on withdrawal is income", () => {
    const report = only(run({ entries: [...buy, deposit, withdraw], categories, quotes, settings: { liquidity: "hold", ...moving("XRP", "USD.rIssuer") } }));
    expect(row(report, LP).acquired.yen).toBe(4000);
    expect([report.revenue, report.income, report.cost]).toEqual([1550, 1550, 0]);
    expect(row(report, "XRP").closing).toEqual({ quantity: "9", yen: 1800 });
  });

  test("hold: less back than the LP token cost is a cost of the LP token, not a negative income", () => {
    const poor = { ...withdraw, received: [m("XRP", "5"), m("USD.rIssuer", "10")] };
    const report = only(run({ entries: [...buy, deposit, poor], categories, quotes, settings: { liquidity: "hold", ...moving("XRP", "USD.rIssuer") } }));
    // 4,000 yen of LP tokens gave back 1,000 + 1,500.
    expect([report.revenue, report.income, report.cost, report.profit]).toEqual([0, 0, 1500, -1500]);
    expect(row(report, LP)).toMatchObject({ cost: 1500, closing: { quantity: "0", yen: 0 } });
  });

  describe("one asset of the pool has no price", () => {
    const xrpOnly = prices({ XRP: "200" });
    const yenOf = (report: YearReport, id: string) => Object.fromEntries(report.lines.filter((l) => l.entry.id === id).map((l) => [l.asset, [l.effect, l.yen]]));
    const at = (more: Record<string, Category>, settings: Partial<Settings> = {}, table = xrpOnly) => only(run({ entries: [...buy, deposit, withdraw], categories: { ...categories, ...more }, quotes: table, settings }));

    test("exchange: the given yen is the whole side; the priced asset takes its market value, the other the rest", () => {
      expect(at({}).open.map((o) => [o.entry.id, o.reason])).toEqual([["dep", "price"], ["wd", "price"]]);
      const report = at({ dep: { kind: "trade", yen: 5000 }, wd: { kind: "trade", yen: 6000 } });
      expect(report.open).toEqual([]);
      expect(yenOf(report, "dep")).toEqual({ XRP: ["disposed", 2000], "USD.rIssuer": ["disposed", 3000], [LP]: ["acquired", 5000] });
      expect(yenOf(report, "wd")).toEqual({ [LP]: ["disposed", 6000], XRP: ["acquired", 1800], "USD.rIssuer": ["acquired", 4200] });
      expect(row(report, LP).cost).toBe(5000);
    });

    test("hold: the given yen values a withdrawal, whose cost still leaves the LP token; only the excess is income", () => {
      expect(at({}, { liquidity: "hold" }).open.map((o) => o.entry.id)).toEqual(["wd"]);
      const report = at({ wd: { kind: "trade", yen: 6000 } }, { liquidity: "hold", ...moving("XRP", "USD.rIssuer") });
      expect(report.open).toEqual([]);
      expect(yenOf(report, "wd")).toEqual({ [LP]: ["moved", 0], XRP: ["acquired", 1800], "USD.rIssuer": ["acquired", 4200] });
      expect([report.revenue, report.income, report.cost]).toEqual([2000, 2000, 0]);
    });

    test("a total below the priced asset's value, or a second unpriced asset, stays open; exactly its value gives 0", () => {
      for (const liquidity of ["exchange", "hold"] as const) {
        expect(at({ wd: { kind: "trade", yen: 1799 } }, { liquidity }).open.some((o) => o.entry.id === "wd")).toBe(true);
        expect(at({ wd: { kind: "trade", yen: 6000 } }, { liquidity }, prices({})).open.some((o) => o.entry.id === "wd")).toBe(true);
        expect(yenOf(at({ wd: { kind: "trade", yen: 1800 } }, { liquidity }), "wd")["USD.rIssuer"]).toEqual(["acquired", 0]);
      }
    });
  });

  test("hold under 総平均法 waits for the deposited asset's yearly average", () => {
    const later = entry({ id: "b3", time: "2025-06-01T01:00:00Z", received: [m("XRP", "10")] });
    const report = only(run({ entries: [...buy, deposit, later], categories: { ...categories, b3: { kind: "buy", yen: 3000 } }, quotes, settings: { liquidity: "hold" } }));
    // XRP average for the year (1000 + 3000) / 20 = 200, so 10 XRP move at 2000; USD 3000.
    expect(row(report, LP).closing.yen).toBe(5000);
    expect(row(report, "XRP").closing).toEqual({ quantity: "10", yen: 2000 });
  });

  test("vault: principal is moved, only interest is income, and the position carries into the next call", () => {
    const vault = (id: string, time: string, sent: Movement[], received: Movement[]): Entry => ({ ...entry({ id, time, sent, received }), counterparty: "rVau1tPositionAccountxxxxxx" });
    const entries = [
      entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
      vault("in", "2025-02-01T01:00:00Z", [m("XRP", "100")], [m("SHARE", "100")]),
      vault("out", "2026-02-01T01:00:00Z", [m("SHARE", "100")], [m("XRP", "104")]),
    ];
    const answers: Record<string, Category> = { b1: { kind: "buy", yen: 10_000 }, in: { kind: "vault" }, out: { kind: "vault" } };
    const reports = run({ entries, categories: answers, quotes: prices({ XRP: "150" }), until: "2026-06-01T00:00:00Z" });
    expect(reports.map((r) => r.income)).toEqual([0, 600]);
    expect(row(reports[0]!, "XRP").closing).toEqual({ quantity: "100", yen: 10_000 });
    expect(row(reports[0]!, "vault:rVau1tPositionAccountxxxxxx:XRP").closing.quantity).toBe("100");
    const opening = Object.fromEntries(reports[0]!.assets.map((a) => [a.asset, a.closing]));
    const second = only(run({ entries: entries.slice(2), categories: answers, quotes: prices({ XRP: "150" }), opening, until: "2026-06-01T00:00:00Z" }));
    expect(second.income).toBe(600);
    expect(row(second, "XRP").closing).toEqual({ quantity: "104", yen: 10_600 });
  });

  const vaultAt = (id: string, time: string, sent: Movement[], received: Movement[]): Entry => ({ ...entry({ id, time, sent, received }), type: sent.some((s) => s.asset === "SHARE") ? "VaultWithdraw" : "VaultDeposit", position: V1 });

  test("vault: what comes back after the principal is income too, also in a later year", () => {
    const entries = [
      entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
      vaultAt("in", "2025-02-01T01:00:00Z", [m("XRP", "100")], [m("SHARE", "100")]),
      // The shares have doubled in value: 50 return the principal, 25 bring 50 more, and the last 25 another 50.
      vaultAt("out1", "2025-03-01T01:00:00Z", [m("SHARE", "50")], [m("XRP", "100")]),
      vaultAt("out2", "2025-04-01T01:00:00Z", [m("SHARE", "25")], [m("XRP", "50")]),
      vaultAt("out3", "2026-02-01T01:00:00Z", [m("SHARE", "25")], [m("XRP", "50")]),
    ];
    const answers: Record<string, Category> = { b1: { kind: "buy", yen: 10_000 }, in: { kind: "vault" }, out1: { kind: "vault" }, out2: { kind: "vault" }, out3: { kind: "vault" } };
    const reports = run({ entries, categories: answers, quotes: prices({ XRP: "150" }), until: "2026-06-01T00:00:00Z" });
    expect(reports.map((r) => r.income)).toEqual([7500, 7500]);
    expect(row(reports[1]!, "XRP").closing).toEqual({ quantity: "200", yen: 25_000 });
    expect(reports[1]!.assets.filter((a) => a.asset.startsWith("vault:") && a.closing.quantity !== "0")).toEqual([]);
  });

  test("vault: principal that did not come back stays at cost, and every year says so until it does", () => {
    const vault: Category = { kind: "vault" };
    const entries = [
      entry({ id: "b1", time: "2024-01-01T01:00:00Z", received: [m("XRP", "100")] }),
      vaultAt("in", "2024-02-01T01:00:00Z", [m("XRP", "100")], [m("SHARE", "100")]),
      vaultAt("half", "2024-03-01T01:00:00Z", [m("SHARE", "50")], [m("XRP", "45")]),
      vaultAt("rest", "2025-02-01T01:00:00Z", [m("SHARE", "50")], [m("XRP", "45")]),
      entry({ id: "b2", time: "2026-02-01T01:00:00Z", received: [m("XRP", "1")] }),
    ];
    const reports = run({ entries, categories: { b1: { kind: "buy", yen: 10_000 }, in: vault, half: vault, rest: vault, b2: { kind: "buy", yen: 100 } }, quotes: prices({ XRP: "150" }), until: "2026-06-01T00:00:00Z" });
    const warned = reports.map((r) => r.warnings.filter(({ en }) => en.includes("did not come back")).map(({ en }) => en.slice(0, 7)));
    // While shares are still out in 2024, what is missing is not known.
    expect(warned).toEqual([[], ["XRP: 10"], ["XRP: 10"]]);
    expect(reports.map((r) => r.profit)).toEqual([0, 0, 0]);
    expect(row(reports[2]!, "XRP").closing).toEqual({ quantity: "101", yen: 10_100 });
  });

  test("vault: paid out to someone else is an open question on both sides, and settled between one's own accounts", () => {
    const paid = (over: Partial<Entry>): Entry => ({ ...vaultAt("out", "2025-03-01T01:00:00Z", [m("SHARE", "100")], []), type: "VaultWithdraw", counterparty: "rOther", ...over });
    const entries = (out: Entry) => [entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }), vaultAt("in", "2025-02-01T01:00:00Z", [m("XRP", "100")], [m("SHARE", "100")]), out];
    const year = (out: Entry, settings: Partial<Settings> = {}) =>
      only(run({ entries: entries(out), categories: { b1: { kind: "buy", yen: 10_000 } }, quotes: prices({ XRP: "150" }), settings, suggest: (e) => suggest({ entry: e, settings: { ...DEFAULT_SETTINGS, ...settings } }) }));
    const other = year(paid({}));
    expect(other.open.map((o) => [o.entry.id, o.reason])).toEqual([["out", "category"]]);
    // It says itself what is open; "did not come back" would name the wrong reason.
    expect(other.warnings.filter(({ en }) => en.includes("did not come back"))).toEqual([]);
    expect(year(paid({}), { ownAddresses: ["rOther"] }).open).toEqual([]);
    expect(year(paid({ counterparty: null, received: [m("XRP", "100")] })).open).toEqual([]);
    // Out of someone else's vault: a payment in, which only the user can explain.
    expect(year(paid({ sent: [], received: [m("XRP", "7")] })).open.map((o) => o.entry.id)).toEqual(["out"]);
  });

  test("vault: shares no deposit here brought make neither a later deposit nor a withdrawal yield", () => {
    const entries = [
      entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
      // Shares sent here from outside: what they cost is not in the vault's balance, so it goes below zero.
      vaultAt("foreign", "2025-02-01T01:00:00Z", [m("SHARE", "200")], [m("XRP", "200")]),
      vaultAt("in1", "2025-03-01T01:00:00Z", [m("XRP", "50")], [m("SHARE", "200")]),
      vaultAt("in2", "2025-04-01T01:00:00Z", [m("XRP", "50")], [m("SHARE", "50")]),
      vaultAt("out", "2025-05-01T01:00:00Z", [m("SHARE", "50")], [m("XRP", "50")]),
    ];
    const vault: Category = { kind: "vault" };
    const report = only(run({ entries, categories: { b1: { kind: "buy", yen: 10_000 }, foreign: vault, in1: vault, in2: vault, out: vault }, quotes: prices({ XRP: "150" }) }));
    expect([report.open, report.income]).toEqual([[], 0]);
    expect(row(report, `vault:${V1}:XRP`).closing.quantity).toBe("-150");
  });

  test("without a price, the user's yen values a vault's yield and a gift, and the position closes", () => {
    const vault = (id: string, time: string, sent: Movement[], received: Movement[]): Entry => ({ ...entry({ id, time, sent, received }), position: "V" });
    const entries = [
      entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("TOK.rT", "100")] }),
      vault("in", "2025-02-01T01:00:00Z", [m("TOK.rT", "100")], []),
      vault("out", "2025-03-01T01:00:00Z", [], [m("TOK.rT", "104")]),
      entry({ id: "gift", time: "2025-04-01T01:00:00Z", sent: [m("TOK.rT", "4")] }),
    ];
    const report = only(run({ entries, categories: { b1: { kind: "buy", yen: 10_000 }, in: { kind: "vault" }, out: { kind: "vault", yen: 1000 }, gift: { kind: "giftGiven", yen: 500 } } }));
    expect([report.open, report.income, report.revenue]).toEqual([[], 1000, 1500]);
    expect(row(report, "TOK.rT").acquired).toEqual({ quantity: "104", yen: 11_000 });
    expect(row(report, "TOK.rT").disposed).toEqual({ quantity: "4", yen: 500 });
    expect(report.assets.filter((a) => a.asset.startsWith("vault:"))).toEqual([]);
  });

  test("yen beside crypto on one side of a swap counts in what was sold, not in what the crypto cost", () => {
    const entries = [entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "10")] }), entry({ id: "s", time: "2025-02-01T01:00:00Z", sent: [m("XRP", "10")], received: [m("JPY", "500"), m("USD.rA", "10")] })];
    const report = only(run({ entries, categories: { b1: { kind: "buy", yen: 1000 }, s: { kind: "trade" } }, quotes: prices({ XRP: "200", "USD.rA": "150" }) }));
    expect(row(report, "XRP").disposed.yen).toBe(2000);
    expect(row(report, "USD.rA").acquired.yen).toBe(1500);
  });

  test("a swap no source prices waits, then uses the yen the user gives", () => {
    const entries = [entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("AAA.rA", "10")] }), entry({ id: "s", time: "2025-02-01T01:00:00Z", sent: [m("AAA.rA", "4")], received: [m("BBB.rB", "7")] })];
    const b1: Category = { kind: "buy", yen: 1000 };
    expect(only(run({ entries, categories: { b1, s: { kind: "trade" } }, quotes: prices({}) })).open.map((o) => [o.entry.id, o.reason])).toEqual([["s", "price"]]);
    const report = only(run({ entries, categories: { b1, s: { kind: "trade", yen: 900 } }, quotes: prices({}) }));
    expect([report.open, report.revenue, report.cost]).toEqual([[], 900, 400]);
    expect(row(report, "BBB.rB").closing).toEqual({ quantity: "7", yen: 900 });
  });

  test("each vault and loan is its own position, matched by its id when the ledger names no counterparty", () => {
    const at = (id: string, time: string, position: string, sent: Movement[], received: Movement[], counterparty: string | null = null): Entry => ({ ...entry({ id, time, sent, received }), position, counterparty });
    const report = only(
      run({
        entries: [
          entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
          at("in1", "2025-02-01T01:00:00Z", V1, [m("XRP", "10")], []),
          at("in2", "2025-02-01T01:00:00Z", V2, [m("XRP", "10")], []),
          // V1 pays 2 of interest; V2 has lost 2, which does not take V1's interest away.
          at("out1", "2025-03-01T01:00:00Z", V1, [], [m("XRP", "12")]),
          at("out2", "2025-03-01T01:00:00Z", V2, [], [m("XRP", "8")]),
          at("borrow", "2025-04-01T01:00:00Z", L1, [], [m("XRP", "5")], "rLender"),
          at("pay1", "2025-05-01T01:00:00Z", L1, [m("XRP", "2.6")], []),
          at("pay2", "2025-06-01T01:00:00Z", L1, [m("XRP", "2.6")], []),
        ],
        categories: { b1: { kind: "buy", yen: 10_000 }, in1: { kind: "vault" }, in2: { kind: "vault" }, out1: { kind: "vault" }, out2: { kind: "vault" }, borrow: { kind: "loan" }, pay1: { kind: "loan" }, pay2: { kind: "loan" } },
        quotes: prices({ XRP: "100" }),
      }),
    );
    expect(report.income).toBe(200);
    expect(row(report, "XRP")).toMatchObject({ disposed: { quantity: "0.2", yen: 20 }, closing: { quantity: "101.8" } });
    expect(report.assets.filter((a) => /^(vault|loan):/.test(a.asset)).map((a) => [a.asset, a.closing.quantity])).toEqual([[`vault:${V2}:XRP`, "2"]]);
    expect(report.warnings.some((w) => w.en.startsWith("pay2: interest paid") && w.ja.includes("2025-06-01"))).toBe(true);
  });

  test("loan: interest a borrower pays in crypto is a disposal at market value (FAQ 1-2), not deducted", () => {
    const loan = (id: string, time: string, sent: Movement[], received: Movement[]): Entry => ({ ...entry({ id, time, sent, received }), counterparty: "rBroker" });
    const report = only(
      run({
        entries: [
          entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "10")] }),
          loan("borrow", "2025-02-01T01:00:00Z", [], [m("XRP", "100")]),
          loan("repay", "2025-03-01T01:00:00Z", [m("XRP", "105")], []),
        ],
        categories: { b1: { kind: "buy", yen: 1000 }, borrow: { kind: "loan" }, repay: { kind: "loan" } },
        quotes: prices({ XRP: "150" }),
      }),
    );
    expect([report.revenue, report.cost, report.expenses, report.income]).toEqual([750, 500, 0, 0]);
    expect(row(report, "XRP").closing).toEqual({ quantity: "5", yen: 500 });
    expect(report.assets.some((a) => a.asset.startsWith("loan:"))).toBe(false);
    expect(report.warnings.map((w) => w.en).some((w) => w.startsWith("repay: interest paid"))).toBe(true);
  });

  test("an NFT sale is disposed at its proceeds in its own row, kept out of the totals (NFT FAQ 問4)", () => {
    const nft = `NFT:${"08".repeat(32)}`;
    const report = only(
      run({
        entries: [
          entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
          entry({ id: "mint", time: "2025-01-02T01:00:00Z", sent: [m("XRP", "50")], received: [m(nft, "1")] }),
          entry({ id: "sale", time: "2025-03-02T01:00:00Z", sent: [m(nft, "1")], received: [m("XRP", "80")] }),
        ],
        categories: { b1: { kind: "buy", yen: 10_000 }, mint: { kind: "trade" }, sale: { kind: "trade" } },
        quotes: prices({ XRP: "100" }),
      }),
    );
    expect(row(report, nft)).toMatchObject({ acquired: { quantity: "1", yen: 5000 }, disposed: { quantity: "1", yen: 8000 }, cost: 5000 });
    // Only the XRP paid for it is in the totals: 50 XRP disposed at 5,000 yen, cost 5,000 yen.
    expect([report.revenue, report.cost, report.profit]).toEqual([5000, 5000, 0]);
    expect(report.warnings.map((w) => w.en).some((w) => w.includes("NFT FAQ") && w.endsWith("proceeds 8000 yen, cost 5000 yen, gain 3000 yen."))).toBe(true);
  });

  test("a token whose name starts like an NFT's id is still a token, in the totals", () => {
    const named = `NFT:${"08".repeat(6)}.rIssuer`;
    const report = only(
      run({
        entries: [
          entry({ id: "b1", time: "2025-01-01T01:00:00Z", received: [m("XRP", "100")] }),
          entry({ id: "swap", time: "2025-01-02T01:00:00Z", sent: [m("XRP", "50")], received: [m(named, "1")] }),
          entry({ id: "sale", time: "2025-03-02T01:00:00Z", sent: [m(named, "1")], received: [m("XRP", "80")] }),
        ],
        categories: { b1: { kind: "buy", yen: 10_000 }, swap: { kind: "trade" }, sale: { kind: "trade" } },
        quotes: prices({ XRP: "100" }),
      }),
    );
    expect([report.revenue, report.cost, report.profit]).toEqual([13000, 10000, 3000]);
    expect(report.warnings.some((w) => w.en.includes("NFT FAQ"))).toBe(false);
  });
});

describe("years", () => {
  test("the year turns at JST midnight", () => {
    const entries = [entry({ id: "a", time: "2025-12-31T14:59:59Z", received: [m("XRP", "1")] }), entry({ id: "b", time: "2025-12-31T15:00:00Z", received: [m("XRP", "2")] })];
    const reports = run({ entries, categories: { a: { kind: "split" }, b: { kind: "split" } }, until: "2026-03-01T00:00:00Z" });
    expect(reports.map((r) => [r.year, r.lines.map((l) => l.entry.id)])).toEqual([
      [2025, ["a"]],
      [2026, ["b"]],
    ]);
    expect(reports[1]!.assets[0]!.opening.quantity).toBe("1");
  });

  test("a running year is incomplete and, under 総平均法, a preview", () => {
    const reports = run({ entries: [entry({ id: "a", time: "2025-06-01T00:00:00Z", received: [m("XRP", "1")] })], categories: { a: { kind: "split" } }, until: "2026-12-31T00:00:00Z" });
    expect(reports.map((r) => [r.year, r.through, r.complete])).toEqual([
      [2025, "2025-12-31", true],
      [2026, "2026-12-22", false],
    ]);
    expect(reports[1]!.warnings.map((w) => w.en).some((w) => w.includes("preview"))).toBe(true);
    expect(reports[0]!.warnings.map((w) => w.en).some((w) => w.includes("preview"))).toBe(false);
  });
});

// --- properties over random histories ---------------------------------------------------------------------------------

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ASSETS = ["XRP", "USD.rA", "EUR.rB"];
const varyingPrices: Quotes = ({ asset, time }) => {
  const day = Math.floor(Date.parse(time) / 86_400_000);
  const base = { XRP: 300, "USD.rA": 150, "EUR.rB": 160 }[asset];
  return base === undefined ? undefined : quote(asset, `${base + (day % 37)}.${day % 100}`, time);
};

function history(seed: number): { entries: Entry[]; categories: Record<string, Category> } {
  const rand = random(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const quantity = () => `${Math.floor(rand() * 50)}.${String(Math.floor(rand() * 1e6)).padStart(6, "0")}`.replace(/\.?0+$/, "") || "1";
  const times = Array.from({ length: 12 }, () => new Date(Date.UTC(2025, 0, 1) + Math.floor(rand() * 2 * 365 * 86_400_000) - 9 * 3600_000).toISOString());
  const entries: Entry[] = [];
  const categories: Record<string, Category> = {};
  for (let i = 0; i < 60; i++) {
    const id = `e${String(i).padStart(3, "0")}`;
    const kind = pick(["buy", "buy", "sell", "trade", "income", "spend", "giftGiven", "lost", "split", "none"] as const);
    const a = pick(ASSETS);
    const b = pick(ASSETS.filter((x) => x !== a));
    const fee = rand() < 0.5 ? m("XRP", `0.0000${1 + Math.floor(rand() * 9)}`) : null;
    const base = { id, time: pick(times), fee };
    const yen = Math.floor(rand() * 100_000);
    switch (kind) {
      case "buy":
      case "income":
      case "split":
        entries.push(entry({ ...base, received: [m(a, quantity())] }));
        categories[id] = kind === "buy" ? { kind, yen } : { kind };
        break;
      case "sell":
      case "spend":
        entries.push(entry({ ...base, sent: [m(a, quantity())] }));
        categories[id] = { kind, yen };
        break;
      case "trade":
        entries.push(entry({ ...base, sent: [m(a, quantity())], received: [m(b, quantity())] }));
        categories[id] = { kind };
        break;
      case "giftGiven":
      case "lost":
        entries.push(entry({ ...base, sent: [m(a, quantity())] }));
        categories[id] = { kind };
        break;
      case "none":
        entries.push(entry({ ...base, fee: m("XRP", "0.00001") }));
        categories[id] = { kind };
    }
  }
  return { entries, categories };
}

const UNTIL = "2026-12-31T14:59:59.999Z";
const SEEDS = Array.from({ length: 25 }, (_, i) => i + 1);
const METHODS: Partial<Settings>[] = [
  {},
  moving(...ASSETS),
  { networkFee: "quantity" },
  { ...moving(...ASSETS), networkFee: "quantity" },
  moving("USD.rA"),
];
const figures = (r: YearReport) => ({ assets: r.assets, revenue: r.revenue, income: r.income, cost: r.cost, expenses: r.expenses, profit: r.profit, open: r.open.map((o) => o.entry.id) });

describe("properties over random histories", () => {
  test("no negative quantity; quantities and yen balance exactly; rows, lines and totals agree", () => {
    for (const seed of SEEDS)
      for (const settings of METHODS) {
        const { entries, categories } = history(seed);
        for (const report of run({ entries, categories, quotes: varyingPrices, settings, until: UNTIL })) {
          for (const a of report.assets) {
            for (const q of [a.opening.quantity, a.acquired.quantity, a.disposed.quantity, a.closing.quantity, a.unexplained]) expect(q.startsWith("-")).toBe(false);
            const mine = report.lines.filter((l) => l.asset === a.asset);
            const out = mine.filter((l) => l.effect !== "acquired");
            const outQuantity = out.reduce((q, l) => decimalAdd(q, l.quantity), "0");
            expect(decimalCompare(decimalSub(decimalAdd(decimalAdd(a.opening.quantity, a.acquired.quantity), a.unexplained), outQuantity), a.closing.quantity)).toBe(0);
            // missingCost "zero": the unexplained add no yen.
            expect(a.opening.yen + a.acquired.yen - out.reduce((y, l) => y + l.cost, 0)).toBe(a.closing.yen);
            expect(a.acquired.yen).toBe(mine.filter((l) => l.effect === "acquired").reduce((y, l) => y + l.yen, 0));
            expect(a.disposed.yen).toBe(mine.filter((l) => l.effect === "disposed").reduce((y, l) => y + l.yen, 0));
            expect(a.cost).toBe(mine.filter((l) => l.effect === "disposed").reduce((y, l) => y + l.cost, 0));
            expect(Number.isInteger(a.closing.yen) && a.closing.yen >= 0).toBe(true);
            if (decimalCompare(a.closing.quantity, "0") === 0) expect(a.closing.yen).toBe(0);
          }
          for (const l of report.lines) expect(Number.isInteger(l.yen) && Number.isInteger(l.cost)).toBe(true);
          expect(report.cost).toBe(report.assets.reduce((y, a) => y + a.cost, 0));
          expect(report.revenue).toBe(report.assets.reduce((y, a) => y + a.disposed.yen, 0) + report.income);
          expect(report.expenses).toBe(report.lines.filter((l) => l.effect === "fee").reduce((y, l) => y + l.cost, 0));
          expect(report.profit).toBe(report.revenue - report.cost - report.expenses);
        }
      }
  });

  test("reordering entries of the same time does not change 総平均法 figures", () => {
    for (const seed of SEEDS) {
      const { entries, categories } = history(seed);
      const base = run({ entries, categories, quotes: varyingPrices, until: UNTIL }).map(figures);
      // Swap ids within each same-time group, so the engine's own tie-break order flips too.
      const rand = random(seed * 7);
      const byTime = new Map<string, Entry[]>();
      for (const e of entries) byTime.set(e.time, [...(byTime.get(e.time) ?? []), e]);
      const renamed: Entry[] = [];
      const answers: Record<string, Category> = {};
      for (const group of byTime.values()) {
        const ids = group.map((e) => e.id).sort(() => rand() - 0.5);
        group.forEach((e, i) => {
          renamed.push({ ...e, id: ids[i]! });
          answers[ids[i]!] = categories[e.id]!;
        });
      }
      const shuffled = run({ entries: renamed.reverse(), categories: answers, quotes: varyingPrices, until: UNTIL }).map(figures);
      expect(shuffled.map((r) => ({ ...r, open: r.open.length }))).toEqual(base.map((r) => ({ ...r, open: r.open.length })));
    }
  });

  test("two calls with the carried opening give the same second year", () => {
    for (const seed of SEEDS)
      for (const settings of METHODS) {
        const { entries, categories } = history(seed);
        const whole = run({ entries, categories, quotes: varyingPrices, settings, until: UNTIL });
        const first = run({ entries: entries.filter((e) => e.time <= END_2025), categories, quotes: varyingPrices, settings, until: END_2025 });
        const opening = Object.fromEntries(first.at(-1)!.assets.map((a) => [a.asset, a.closing]));
        const second = run({ entries: entries.filter((e) => e.time > END_2025), categories, quotes: varyingPrices, settings, opening, until: UNTIL });
        expect(figures(second.at(-1)!)).toEqual(figures(whole.at(-1)!));
      }
  });
});
