import { compile } from "@earendil-works/pi-schema";
import { decimalAdd, decimalCompare, decimalSub } from "../decimal.ts";
import { filingDeadline, fromJst, jstDate, jstYear } from "./time.ts";
import { type Answer, type AssetYear, type Category, type Entry, feeTreatment, type Holding, isLpToken, isNft, isPosition, type Line, type Movement, type Opening, Quote, selfDropsValue, type Settings, USD_TOKENS, type Message, type YearReport } from "./types.ts";

// The year's figures from entries, the user's answers and yen quotes. Pure: no clock but `now`, no network but `quotes`.
//
// Rounding follows 国税庁's own 計算書 (S3 in docs), so a user who types the same trades into them gets the same yen:
// - Market values (proceeds, income, what a swap pays for B) are cut to whole yen, as 収入金額 is in 002.xlsx
//   (ROUNDDOWN of the 収入金額 sum).
// - 総平均法: the cost of what went out is rounded up, as 002.xlsx rounds 必要経費 (ROUNDUP of 売却原価 (G) + 手数料),
//   sales before fees, so that (G) is what the form computes;
//   the closing value is what is left, so opening + acquired - cost = closing to the yen.
// - 移動平均法: after each sale the balance is rounded up (001.xlsx 残高 価額: ROUNDUP(単価 × 残高数量)), the unit
//   price stays unrounded, and the sale's cost is the drop in the balance.
// Each line's cost is the difference of these running figures, so lines add up to their asset row and rows to totals.

export type Suggest = (entry: Entry) => { category: Category; sure: boolean } | null;
export type Quotes = (query: { asset: string; time: string }) => Quote | undefined;

const QuoteCheck = compile(Quote);
const DECIMAL = /^\d+(\.\d+)?$/;

const STABLECOIN_NOTE: Message = {
  en: "RLUSD and USDC are redeemable for US dollars, so 資金決済法 2条14項 leaves them out of 暗号資産, and 国税庁 has not published how an individual's income from them is computed; these figures treat them like the other assets.",
  ja: "RLUSD と USDC は米ドルで償還されるので、法律上の暗号資産に当たりません（資金決済法 2条14項）。個人の所得の計算方法を国税庁は示していないため、ほかの銘柄と同じ方法で計算しています。",
};

// --- exact arithmetic: quantities are decimal strings, yen whole numbers, unit prices ratios ---------------------------

type Ratio = { n: bigint; d: bigint };

function ratio(text: string): Ratio {
  const m = DECIMAL.exec(text);
  if (!m) throw new Error(`Not a non-negative decimal: ${JSON.stringify(text)}`);
  const [whole, fraction = ""] = text.split(".");
  return { n: BigInt(whole + fraction), d: 10n ** BigInt(fraction.length) };
}
const floorTimes = (a: Ratio, b: Ratio): number => Number((a.n * b.n) / (a.d * b.d));
const ceilTimes = (a: Ratio, b: Ratio): number => Number((a.n * b.n + a.d * b.d - 1n) / (a.d * b.d));
const isZero = (quantity: string): boolean => decimalCompare(quantity, "0") === 0;
const min = (a: string, b: string): string => (decimalCompare(a, b) <= 0 ? a : b);
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

/** `total` split in proportion to `weights`, largest remainders first, so the parts add up to it exactly. */
function allocate(total: number, weights: number[]): number[] {
  const whole = sum(weights);
  if (whole === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map((w) => (BigInt(total) * BigInt(w) * 1_000_000n) / BigInt(whole));
  const parts = exact.map((x) => Number(x / 1_000_000n));
  const order = exact.map((x, i) => [x % 1_000_000n, i] as const).sort((a, b) => (b[0] > a[0] ? 1 : b[0] < a[0] ? -1 : a[1] - b[1]));
  for (let k = 0, left = total - sum(parts); k < left; k++) parts[order[k % order.length]![1]]! += 1;
  return parts;
}

// --- pools ------------------------------------------------------------------------------------------------------------

interface Inflow {
  t: number;
  seq: number;
  quantity: string;
  yen: () => number;
}
const OUT_KINDS = ["dispose", "fee", "move", "quantityFee"] as const;
type OutKind = (typeof OUT_KINDS)[number];
interface Outflow {
  t: number;
  seq: number;
  quantity: string;
  kind: OutKind;
  /** For 5% of the proceeds when the cost is missing. */
  proceeds: number;
  settle: (cost: number, unrecorded?: number) => void;
  /** Told the quantity that went out beyond the holding, when some did. */
  short: (excess: string) => void;
}
interface Pool {
  asset: string;
  opening: Holding;
  ins: Inflow[];
  outs: Outflow[];
  /** 移動平均法 for this asset this year; else 総平均法. */
  moving: boolean;
  result?: { acquired: Holding; closing: Holding; average: number | null; unexplained: string };
  resolving?: boolean;
}

function resolvePool({ pool, settings }: { pool: Pool; settings: Settings }): NonNullable<Pool["result"]> {
  if (pool.result) return pool.result;
  if (pool.resolving) throw new Error(`Cost of ${pool.asset} depends on itself`);
  pool.resolving = true;
  // Within one second, inflows first and then outflows by kind, so the order records list them in cannot oversell or
  // move cost between a sale and a fee.
  const rank = (event: { e: Inflow; out: false } | { e: Outflow; out: true }): number => (event.out ? 1 + OUT_KINDS.indexOf(event.e.kind) : 0);
  const events = [...pool.ins.map((e) => ({ e, out: false as const })), ...pool.outs.map((e) => ({ e, out: true as const }))].sort(
    (a, b) => a.e.t - b.e.t || rank(a) - rank(b) || a.e.seq - b.e.seq,
  );
  // Never a negative holding: what goes out beyond what is held is `unexplained`, its cost set by `missingCost`.
  const missing = (out: Outflow, excess: string): number =>
    out.kind === "dispose" && settings.missingCost === "fivePercent" && !isZero(excess)
      ? // 所得税基本通達 48の2-4: 収入金額の100分の5; rounded up as 002.xlsx rounds 必要経費.
        ceilTimes({ n: BigInt(out.proceeds) * 5n, d: 100n }, divide(ratio(excess), ratio(out.quantity)))
      : 0;
  let held = pool.opening.quantity;
  let unexplained = "0";
  const split = new Map<Outflow, { held: string; excess: string }>();
  let acquiredQuantity = "0";
  for (const { e, out } of events) {
    if (!out) {
      held = decimalAdd(held, e.quantity);
      acquiredQuantity = decimalAdd(acquiredQuantity, e.quantity);
      continue;
    }
    const part = min(e.quantity, held);
    const excess = decimalSub(e.quantity, part);
    held = decimalSub(held, part);
    unexplained = decimalAdd(unexplained, excess);
    split.set(e, { held: part, excess });
    if (!isZero(excess)) e.short(excess);
  }

  let acquiredYen = 0;
  let closingYen: number;
  let average: number | null;
  if (!pool.moving) {
    // 総平均法 (所得税法施行令 119条の2①一, FAQ 2-4): unit = (年始評価額 + 年中取得価額) / 総量 over the JST year;
    // cost of what went out = 年始 + 取得 - 年末 (FAQ 2-4 ①+②-③).
    acquiredYen = sum(pool.ins.map((i) => i.yen()));
    const total = pool.opening.yen + acquiredYen;
    let quantity = decimalAdd(pool.opening.quantity, acquiredQuantity);
    const quantityFees = pool.outs.filter((o) => o.kind === "quantityFee");
    for (const fee of quantityFees) quantity = decimalSub(quantity, split.get(fee)!.held);
    const unit: Ratio | null = isZero(quantity) ? null : divide({ n: BigInt(total), d: 1n }, ratio(quantity));
    let out = "0";
    let spent = 0;
    // Whole yen go to sales first, then to fees: the form rounds 単価 × 売却数量 up, whenever a fee was paid.
    const outs = events.flatMap(({ e, out: isOut }) => (isOut && e.kind !== "quantityFee" ? [e] : [])).sort((a, b) => OUT_KINDS.indexOf(a.kind) - OUT_KINDS.indexOf(b.kind));
    for (const o of outs) {
      const { held: part, excess } = split.get(o)!;
      out = decimalAdd(out, part);
      const cost = unit ? ceilTimes(unit, ratio(out)) - spent : 0;
      spent += cost;
      const gap = missing(o, excess);
      o.settle(cost + gap, gap);
    }
    closingYen = total - spent;
    if (isZero(held) && closingYen > 0 && quantityFees.length) {
      // Fees that only lower the quantity took the last coins: what they cost has nowhere left to stay.
      quantityFees.at(-1)!.settle(closingYen);
      for (const fee of quantityFees.slice(0, -1)) fee.settle(0);
      closingYen = 0;
    } else for (const fee of quantityFees) fee.settle(0);
    average = unit && Number(unit.n) / Number(unit.d);
  } else {
    // 移動平均法 (同二, FAQ 2-4): a new unit price at each acquisition; the year starts from the carried balance, as
    // 001.xlsx's 前年繰越 row does.
    let quantity = pool.opening.quantity;
    let yen = pool.opening.yen;
    let unit: Ratio | null = isZero(quantity) ? null : divide({ n: BigInt(yen), d: 1n }, ratio(quantity));
    for (const { e, out } of events) {
      if (!out) {
        const value = e.yen();
        acquiredYen += value;
        quantity = decimalAdd(quantity, e.quantity);
        yen += value;
        unit = isZero(quantity) ? null : divide({ n: BigInt(yen), d: 1n }, ratio(quantity));
        continue;
      }
      const { held: part, excess } = split.get(e)!;
      const left = decimalSub(quantity, part);
      if (e.kind === "quantityFee") {
        quantity = left;
        const cost = isZero(left) ? yen : 0;
        yen -= cost;
        unit = isZero(left) ? null : divide({ n: BigInt(yen), d: 1n }, ratio(left));
        e.settle(cost);
        continue;
      }
      const after = isZero(left) || !unit ? 0 : ceilTimes(unit, ratio(left));
      const gap = missing(e, excess);
      e.settle(yen - after + gap, gap);
      quantity = left;
      yen = after;
    }
    closingYen = yen;
    average = unit && Number(unit.n) / Number(unit.d);
  }
  pool.resolving = false;
  pool.result = {
    acquired: { quantity: acquiredQuantity, yen: acquiredYen },
    closing: { quantity: held, yen: closingYen },
    average,
    unexplained,
  };
  return pool.result;
}

function divide(a: Ratio, b: Ratio): Ratio {
  return { n: a.n * b.d, d: a.d * b.n };
}

// --- the year -----------------------------------------------------------------------------------------------------------

type Value = { yen: number; quote: Quote | null };

export function calculateYears({
  entries,
  answers,
  quotes,
  opening,
  settings,
  suggest,
  until,
  now,
}: {
  entries: Entry[];
  answers: Answer[];
  quotes: Quotes;
  opening: Opening;
  settings: Settings;
  suggest: Suggest;
  /** The last moment to count, UTC ISO 8601; a later `now` does not extend it. */
  until: string;
  now: Date;
}): YearReport[] {
  const cutoff = Math.min(Date.parse(until), now.getTime());
  const latest = new Map<string, Answer>();
  for (const answer of answers) {
    const before = latest.get(answer.entry);
    if (!before || answer.at >= before.at) latest.set(answer.entry, answer);
  }
  const sorted = entries
    .filter((e) => Date.parse(e.time) <= cutoff)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const first = jstYear(sorted[0]?.time ?? cutoff);
  // The year each asset was first acquired in these records; unknown for what the opening already holds.
  const acquiredFirst = new Map<string, number>();
  for (const e of sorted) {
    for (const m of e.received) if (!acquiredFirst.has(m.asset) && !(m.asset in opening)) acquiredFirst.set(m.asset, jstYear(e.time));
  }
  const reports: YearReport[] = [];
  let carried = opening;
  for (let year = first; year <= jstYear(cutoff); year++) {
    const inYear = sorted.filter((e) => jstYear(e.time) === year);
    const report = calculateYear({ year, entries: inYear, latest, quotes, opening: carried, settings, suggest, cutoff, acquiredFirst });
    reports.push(report);
    carried = Object.fromEntries(report.assets.map((row) => [row.asset, row.closing]));
  }
  return reports;
}

function calculateYear({
  year,
  entries,
  latest,
  quotes,
  opening,
  settings,
  suggest,
  cutoff,
  acquiredFirst,
}: {
  year: number;
  entries: Entry[];
  latest: Map<string, Answer>;
  quotes: Quotes;
  opening: Opening;
  settings: Settings;
  suggest: Suggest;
  cutoff: number;
  acquiredFirst: Map<string, number>;
}): YearReport {
  const end = fromJst(year + 1, 1, 1);
  const complete = cutoff >= end - 1;
  const pools = new Map<string, Pool>();
  const positions = new Map<string, { opening: string; balance: string }>();
  // 所得税法施行令 119条の3①: the method is chosen per asset, 総平均法 without a notification (119条の5①). A
  // notification by the 確定申告期限 of the year the asset was first acquired counts from that year (119条の3②);
  // after that it is a change, applied for by 15 March of the year it is to start and counted only once approved
  // (119条の4, FAQ 2-6).
  const late = new Set<string>();
  const changed = new Set<string>();
  const moving = (asset: string): boolean => {
    const filed = settings.movingAverage[asset];
    if (filed === undefined) return false;
    const y0 = acquiredFirst.get(asset);
    if (y0 !== undefined && year >= y0 && filed <= filingDeadline(y0 + 1)) return true;
    if (filed <= filingDeadline(year)) {
      if (filed > filingDeadline(year - 1)) changed.add(asset);
      return true;
    }
    late.add(asset);
    return false;
  };
  for (const [asset, holding] of Object.entries(opening)) {
    if (isPosition(asset)) positions.set(asset, { opening: holding.quantity, balance: holding.quantity });
    else pools.set(asset, { asset, opening: holding, ins: [], outs: [], moving: moving(asset) });
  }
  const pool = (asset: string): Pool => {
    let found = pools.get(asset);
    if (!found) pools.set(asset, (found = { asset, opening: { quantity: "0", yen: 0 }, ins: [], outs: [], moving: moving(asset) }));
    return found;
  };
  const books: Books = { settings, quotes, pool, positions, lines: [], warnings: [], lost: [], finals: [], income: 0, deficits: new Map(), seq: 0 };
  const open: YearReport["open"] = [];
  const ignored: string[] = [];

  for (const entry of entries) {
    const stored = latest.get(entry.id)?.category;
    // Answered before xrpl_tax refused it: kept in the records, but the entry is an open question again, or the exchange it was where the other account is registered or the ledger shows both sides.
    const answered = stored?.kind === "self" && selfDropsValue(entry) ? undefined : stored;
    const suggestion = answered ? null : suggest(entry);
    const category = answered ?? (suggestion?.sure ? suggestion.category : undefined);
    const assetsOf = (): string[] => [...new Set([...entry.sent, ...entry.received, ...(entry.fee ? [entry.fee] : [])].map((m) => m.asset))];
    if (!category) open.push({ entry, reason: "category", assets: assetsOf() });
    else if (category.kind === "ignore") {
      ignored.push(entry.id);
      // The network fee is burned whatever the rest was worth. An imported record's fee was part of the ignored trade.
      if (entry.account !== null) post({ books, entry, category }).remainingFee();
    } else {
      const posting = post({ books, entry, category });
      // Every handler prices everything before it books anything, so an entry without a price leaves no trace.
      if (bookEntry(posting)) posting.remainingFee();
      else open.push({ entry, reason: "price", assets: assetsOf() });
    }
  }

  for (const p of pools.values()) resolvePool({ pool: p, settings });
  for (const final of books.finals) final();

  const { lines, income, warnings, lost } = books;
  const assets = [...assetRows({ pools, lines, deficits: books.deficits }), ...positionRows(positions)];

  // NFTs stay out of the totals: a resale is in principle 譲渡所得 (NFT FAQ 問4), another kind of income than crypto's
  // 雑所得, and outside FAQ 2-2's 300万円 measure. Their rows carry the figures; a warning sums them.
  const proceeds = sum(lines.filter((l) => l.effect === "disposed" && !isNft(l.asset)).map((l) => l.yen));
  const cost = sum(assets.filter((a) => !isNft(a.asset)).map((a) => a.cost));
  const expenses = sum(lines.filter((l) => l.effect === "fee").map((l) => l.cost));
  const revenue = proceeds + income;
  return {
    year,
    settings,
    through: jstDate(Math.min(cutoff, end - 1)),
    complete,
    assets,
    lines,
    revenue,
    income,
    cost,
    expenses,
    profit: revenue - cost - expenses,
    open,
    warnings: [...warnings, ...yearWarnings({ year, complete, settings, assets, late, changed, lost, ignored })],
  };
}

// --- one entry ----------------------------------------------------------------------------------------------------------

/** The year as entries are booked into it, one after another. */
interface Books {
  readonly settings: Settings;
  readonly quotes: Quotes;
  /** The asset's pool, opened on first use. */
  readonly pool: (asset: string) => Pool;
  /** Principal by `vault:` or `loan:` row. */
  readonly positions: Map<string, { opening: string; balance: string }>;
  readonly lines: Line[];
  readonly warnings: Message[];
  /** Entry ids. */
  readonly lost: string[];
  /** Run once every pool is resolved: figures that need a cost. */
  readonly finals: (() => void)[];
  /** What LP tokens cost beyond what came back for them, by asset. */
  readonly deficits: Map<string, number>;
  income: number;
  /** Breaks ties between movements of one moment. */
  seq: number;
}

function marketValue({ quotes, movement: { asset, quantity }, time }: { quotes: Quotes; movement: Movement; time: string }): Value | undefined {
  if (asset === "JPY") return { yen: floorTimes(ratio(quantity), { n: 1n, d: 1n }), quote: null };
  if (isLpToken(asset)) return undefined;
  const quote = quotes({ asset, time });
  if (!quote) return undefined;
  if (!QuoteCheck.check(quote) || !DECIMAL.test(quote.yen)) throw new Error(`Invalid quote for ${asset} at ${time}: ${JSON.stringify(quote)}`);
  return { yen: floorTimes(ratio(quantity), ratio(quote.yen)), quote };
}

const crypto = (movements: Movement[]): Movement[] => movements.filter((m) => m.asset !== "JPY");

/** What a handler can do with one entry: value its movements, and book them as lines and into the pools. */
function post({ books, entry, category }: { books: Books; entry: Entry; category: Category }) {
  const t = Date.parse(entry.time);
  const atMarket = (movements: Movement[]): (Value | undefined)[] => movements.map((movement) => marketValue({ quotes: books.quotes, movement, time: entry.time }));
  /** Each at market; undefined when any has no price. */
  const values = (movements: Movement[]): Value[] | undefined => {
    const found = atMarket(movements);
    return found.every((v): v is Value => v !== undefined) ? found : undefined;
  };
  const yenOf = (movements: Movement[]): number => sum(values(movements.filter((m) => m.asset === "JPY"))!.map((v) => v.yen));
  /**
   * Yen for `movements` in total (a given price) or each at market. A total for several is split by market value; when one
   * has no price, the others take theirs and it takes the rest (docs rules.md §3 `liquidity`). Undefined when two have
   * none, or when the total does not even cover the priced ones: any split would be made up.
   */
  const priced = (movements: Movement[], yen: number | undefined): Value[] | undefined => {
    if (yen === undefined) return values(movements);
    if (movements.length <= 1) return movements.map(() => ({ yen, quote: null }));
    const market = atMarket(movements);
    const unpriced = market.filter((v) => !v).length;
    const known = market.map((v) => v?.yen ?? 0);
    if (!unpriced) return allocate(yen, known).map((part) => ({ yen: part, quote: null }));
    const rest = yen - sum(known);
    return unpriced > 1 || rest < 0 ? undefined : market.map((v) => v ?? { yen: rest, quote: null });
  };

  const line = (asset: string, quantity: string, effect: Line["effect"], yen: number, quote: Quote | null): Line => {
    const made: Line = { entry, category, asset, quantity, effect, yen, cost: 0, quote };
    books.lines.push(made);
    return made;
  };
  /** `yen` is a function when it is another pool's cost, known only later. */
  const acquire = (m: Movement, yen: number | (() => number), quote: Quote | null): Line => {
    const made = line(m.asset, m.quantity, "acquired", typeof yen === "number" ? yen : 0, quote);
    const read = typeof yen === "number" ? () => made.yen : () => (made.yen = yen());
    books.pool(m.asset).ins.push({ t, seq: books.seq++, quantity: m.quantity, yen: read });
    return made;
  };
  /** Takes it out of the pool; the line's `cost` is filled in when the pool is resolved. */
  const out = (m: Movement, kind: OutKind, effect: Line["effect"], proceeds: number, quote: Quote | null): Line => {
    const made = line(m.asset, m.quantity, effect, proceeds, quote);
    const settle = (cost: number, unrecorded = 0): void => {
      made.cost = cost;
      if (unrecorded) made.unrecorded = unrecorded;
    };
    const short = (excess: string): void => void (made.unexplained = excess);
    books.pool(m.asset).outs.push({ t, seq: books.seq++, quantity: m.quantity, kind, proceeds, settle, short });
    return made;
  };
  const dispose = (m: Movement, proceeds: number, quote: Quote | null): void => void out(m, "dispose", "disposed", proceeds, quote);

  let feeDone = false;
  /** FAQ 1-5: a fee paid in yen for a purchase joins the cost; returns it, or books it as a selling expense (FAQ 2-3). */
  const yenFee = (buying: boolean): number => {
    if (!entry.fee || entry.fee.asset !== "JPY") return 0;
    feeDone = true;
    const yen = yenOf([entry.fee]);
    if (buying) return yen;
    line("JPY", entry.fee.quantity, "fee", 0, null).cost = yen;
    return 0;
  };
  /**
   * The fee no handler has taken. Burned network fees and fees paid in crypto: `expense` takes the coins out at cost into
   * expenses, `quantity` only lowers the holding (no official view: docs rules.md C).
   */
  const remainingFee = (): void => {
    if (feeDone || !entry.fee) return;
    const expense = feeTreatment({ entry, settings: books.settings }) === "expense";
    if (entry.fee.asset !== "JPY") out(entry.fee, expense ? "fee" : "quantityFee", "fee", 0, null);
    // Yen are no holding, so a yen fee that only lowers one changes nothing.
    else if (expense) yenFee(false);
  };

  return { books, entry, category, sent: crypto(entry.sent), received: crypto(entry.received), values, yenOf, priced, acquire, out, dispose, yenFee, remainingFee };
}
type Posting = ReturnType<typeof post>;

/** What left the sending account and did not reach the other one, in the same asset. */
function keptByIssuer({ sent, received, otherSide = [] }: Entry): Movement[] {
  const [left, arrived] = sent.length ? [sent, otherSide] : [otherSide, received];
  return left.flatMap(({ asset, quantity }) => {
    const there = arrived.find((m) => m.asset === asset);
    const gap = there ? decimalSub(quantity, there.quantity) : "0";
    return decimalCompare(gap, "0") > 0 ? [{ asset, quantity: gap }] : [];
  });
}

/** Books an entry as its category says; false when a value it needs has no price. */
function bookEntry(posting: Posting): boolean {
  const { books, entry, category, sent, received, values, priced, acquire, out, dispose, yenFee } = posting;
  const { settings } = books;
  switch (category.kind) {
    case "self":
      // What the issuer kept on the way (TransferRate, TransferFee) was paid to it: a cost whatever `networkFee` says of burned fees.
      for (const kept of keptByIssuer(entry)) out(kept, "fee", "fee", 0, null);
      return true;
    case "none":
    case "ignore":
      return true;
    case "trade":
    case "liquidity": {
      // An LP token follows `liquidity` in a `trade` too: that is how the user gives the yen for one without a price.
      const given = category.kind === "trade" ? category.yen : undefined;
      return settings.liquidity === "exchange" ? swap(posting, given) : holdLiquidity(posting, given);
    }
    case "buy": {
      const parts = priced(received, category.yen);
      if (!parts) return false;
      const withFee = allocate(yenFee(true), parts.map((p) => p.yen));
      received.forEach((m, i) => acquire(m, parts[i]!.yen + withFee[i]!, null));
      return true;
    }
    case "sell":
    case "spend": {
      // FAQ 1-1 (sold for yen), 1-2 (paid for goods: their price is the proceeds, else the market value).
      const parts = priced(sent, category.yen);
      if (!parts) return false;
      sent.forEach((m, i) => dispose(m, parts[i]!.yen, parts[i]!.quote));
      yenFee(false);
      // FAQ 2-10 (所得税法 40条①二, 所得税法施行令 87条): a price below 70% of market value adds the shortfall to
      // 70% to 総収入金額. Warned, not added: the quote is the price source's, not the moment of the user's deal.
      const worth = sum((values(sent) ?? []).map((v) => v.yen));
      if (category.yen !== undefined && category.yen * 10 < worth * 7) {
        books.warnings.push({
          en: `${entry.id}: ${category.yen} yen is below 70% of the market value ${worth} yen (FAQ 2-10).`,
          ja: `${jstDate(entry.time)} の ${category.yen} 円は、時価 ${worth} 円の70%を下回っています（国税庁FAQ 2-10）。`,
        });
      }
      return true;
    }
    case "giftGiven": {
      // FAQ 2-10, 所得税法 40条: a gift is a disposal at its market value; the user's yen only where none was found.
      const parts = values(sent) ?? (category.yen === undefined ? undefined : priced(sent, category.yen));
      if (!parts) return false;
      sent.forEach((m, i) => dispose(m, parts[i]!.yen, parts[i]!.quote));
      return true;
    }
    case "income":
    case "airdrop":
    case "giftReceived":
    case "inherited":
    case "split": {
      // income: FAQ 1-7, its value on arrival is income and its cost. giftReceived: FAQ 1-5③ market or the
      // given yen; inherited: 1-5④ the deceased's value; split: FAQ 1-6, cost 0 and no income.
      const zero = category.kind === "split" || (category.kind === "airdrop" && settings.airdrop === "zero");
      const given = "yen" in category ? category.yen : undefined;
      const parts = zero ? received.map(() => ({ yen: 0, quote: null })) : priced(received, given);
      if (!parts) return false;
      received.forEach((m, i) => acquire(m, parts[i]!.yen, parts[i]!.quote));
      if (category.kind === "income" || (category.kind === "airdrop" && !zero)) books.income += sum(parts.map((p) => p.yen));
      return true;
    }
    case "lost": {
      // Out of the holding at cost; not deducted, since whether a loss counts is the user's case to take up.
      for (const m of sent) out(m, "move", "moved", 0, null);
      books.lost.push(entry.id);
      return true;
    }
    case "vault":
    case "loan":
      return movePrincipal(posting, category);
  }
}

/** FAQ 1-3: A is sold for the market value of B, and B bought at that value: yen on either side, else `given`, else B's price, else A's. */
function swap({ entry, sent, received, values, yenOf, priced, acquire, dispose, yenFee }: Posting, given?: number): boolean {
  const onlyYen = (side: Movement[]): boolean => side.length > 0 && side.every((m) => m.asset === "JPY");
  let total: number | undefined;
  let got: Value[] | undefined;
  let gave: Value[] | undefined;
  if (onlyYen(entry.sent)) total = yenOf(entry.sent);
  else if (onlyYen(entry.received)) total = yenOf(entry.received);
  else if (given !== undefined) total = given;
  else if (entry.received.length && (got = values(entry.received))) total = sum(got.map((v) => v.yen));
  else if (entry.sent.length && (gave = values(entry.sent))) total = sum(gave.map((v) => v.yen));
  else return false;

  // One asset for one: both lines carry the quote the value came from.
  const quoted = got ?? gave;
  const quote = quoted?.length === 1 ? quoted[0]!.quote : null;
  /** The side valued at market keeps its own values, without the yen that came with it; the other side shares the total. */
  const share = (side: Movement[], all: Movement[], known: Value[] | undefined): Value[] | undefined => {
    if (known) return known.filter((_, i) => all[i]!.asset !== "JPY");
    return side.length <= 1 ? side.map(() => ({ yen: total, quote })) : priced(side, total);
  };
  const [bought, sold] = [share(received, entry.received, got), share(sent, entry.sent, gave)];
  if (!bought || !sold) return false;
  const fee = yenFee(received.length > 0);
  const withFee = fee ? allocate(fee, bought.map((v) => v.yen)) : [];
  sent.forEach((m, i) => dispose(m, sold[i]!.yen, sold[i]!.quote));
  received.forEach((m, i) => {
    const made = acquire(m, bought[i]!.yen + (withFee[i] ?? 0), bought[i]!.quote);
    if (sent.length && withFee[i]) made.yenFee = withFee[i];
  });
  return true;
}

/**
 * An AMM under `hold`: deposits move cost into the LP token, withdrawals move it back; value withdrawn beyond that cost is
 * income at market value, or at what the user gave for all of it (no official view: docs rules.md B). A swap without an LP
 * token is just a swap.
 */
function holdLiquidity(posting: Posting, given?: number): boolean {
  const { books, sent, received, priced, acquire, out } = posting;
  const lpIn = received.filter((m) => isLpToken(m.asset));
  const lpOut = sent.filter((m) => isLpToken(m.asset));
  if (lpIn.length === 1 && received.length === 1 && lpOut.length === 0) {
    const deposited = sent.map((m) => out(m, "move", "moved", 0, null));
    const cost = () => {
      for (const { asset } of deposited) resolvePool({ pool: books.pool(asset), settings: books.settings });
      return sum(deposited.map((line) => line.cost));
    };
    acquire(lpIn[0]!, cost, null);
    return true;
  }
  if (lpOut.length === 1 && sent.length === 1 && lpIn.length === 0) {
    const back = priced(received, given);
    if (!back) return false;
    const burned = out(lpOut[0]!, "move", "moved", 0, null);
    received.forEach((m, i) => acquire(m, back[i]!.yen, back[i]!.quote));
    const worth = sum(back.map((v) => v.yen));
    books.finals.push(() => {
      // Less back than the LP tokens cost: the shortfall is a cost of the LP token, not a negative income.
      if (worth >= burned.cost) books.income += worth - burned.cost;
      else books.deficits.set(burned.asset, (books.deficits.get(burned.asset) ?? 0) + burned.cost - worth);
    });
    return true;
  }
  return swap(posting, given);
}

/**
 * Vaults and loans: what goes in stays the user's holding, so nothing moves in the pools; what comes back beyond the
 * principal is income at market value (FAQ 1-7). Balances are signed: shares received and loans taken are negative until
 * returned. A borrower paying back more than was borrowed pays interest in crypto: a disposal at market value, as paying
 * for anything with it is (FAQ 1-2); whether that interest is an expense is not settled, so it is not deducted and a
 * warning names it.
 */
function movePrincipal({ books, entry, sent, received, values, priced, acquire, dispose }: Posting, { kind, yen }: Extract<Category, { kind: "vault" | "loan" }>): boolean {
  const { positions } = books;
  const key = (asset: string) => `${kind}:${entry.position ?? entry.counterparty ?? "unknown"}:${asset}`;
  const next = new Map<string, string>();
  const balance = (asset: string) => next.get(asset) ?? positions.get(key(asset))?.balance ?? "0";
  // Shares a deposit brought are given back: with the principal already returned, all that comes for them is yield.
  const redeemed = entry.type === "VaultWithdraw" && sent.some(({ asset }) => decimalCompare(balance(asset), "0") < 0);
  const beyond: Movement[] = [];
  const interest: Movement[] = [];
  for (const { asset, quantity } of sent) {
    const before = balance(asset);
    const after = decimalAdd(before, quantity);
    const overpaid = kind === "loan" && decimalCompare(before, "0") < 0 && decimalCompare(after, "0") > 0;
    if (overpaid) interest.push({ asset, quantity: after });
    next.set(asset, overpaid ? "0" : after);
  }
  for (const { asset, quantity } of received) {
    const before = balance(asset);
    const after = decimalSub(before, quantity);
    const principal = decimalCompare(before, "0");
    const gained = (principal > 0 || (redeemed && principal === 0)) && decimalCompare(after, "0") < 0;
    if (gained) beyond.push({ asset, quantity: decimalSub("0", after) });
    next.set(asset, gained ? "0" : after);
  }
  // The user's yen, for where no price was found, is for what came back beyond the principal, else for the interest paid.
  const atMarketOr = (movements: Movement[], given: number | undefined) => values(movements) ?? (given === undefined ? undefined : priced(movements, given));
  const income = atMarketOr(beyond, yen);
  const paid = atMarketOr(interest, beyond.length ? undefined : yen);
  if (!income || !paid) return false;
  for (const [asset, after] of next) positions.set(key(asset), { opening: positions.get(key(asset))?.opening ?? "0", balance: after });
  beyond.forEach((m, i) => acquire(m, income[i]!.yen, income[i]!.quote));
  books.income += sum(income.map((v) => v.yen));
  interest.forEach((m, i) => dispose(m, paid[i]!.yen, paid[i]!.quote));
  if (interest.length)
    books.warnings.push({
      en: `${entry.id}: interest paid in crypto on a loan, counted as a disposal at market value and not deducted.`,
      ja: `${jstDate(entry.time)} に暗号資産で払った借入の利息は、時価での譲渡として数え、経費には入れていません。`,
    });
  return true;
}

// --- the year's rows and warnings ---------------------------------------------------------------------------------------

/** What came in, went out and is left of each asset, from its pool once every cost is known. */
function assetRows({ pools, lines, deficits }: { pools: Map<string, Pool>; lines: Line[]; deficits: Map<string, number> }): AssetYear[] {
  const rows: AssetYear[] = [];
  for (const p of [...pools.values()].sort((a, b) => (a.asset < b.asset ? -1 : 1))) {
    const result = p.result!;
    const mine = lines.filter((l) => l.asset === p.asset);
    if (!mine.length && isZero(p.opening.quantity) && p.opening.yen === 0) continue;
    const disposed = mine.filter((l) => l.effect === "disposed");
    rows.push({
      asset: p.asset,
      method: p.moving ? "moving" : "total",
      opening: p.opening,
      acquired: result.acquired,
      disposed: { quantity: disposed.reduce((q, l) => decimalAdd(q, l.quantity), "0"), yen: sum(disposed.map((l) => l.yen)) },
      cost: sum(disposed.map((l) => l.cost)) + (deficits.get(p.asset) ?? 0),
      closing: result.closing,
      average: result.average,
      unexplained: result.unexplained,
    });
  }
  return rows;
}

/** The principal in each vault and loan, carried from year to year at 0 yen. */
function positionRows(positions: Map<string, { opening: string; balance: string }>): AssetYear[] {
  const zero = { quantity: "0", yen: 0 };
  return [...positions]
    .filter(([, { opening, balance }]) => !isZero(opening) || !isZero(balance))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([asset, { opening, balance }]) => ({ asset, method: "total", opening: { quantity: opening, yen: 0 }, acquired: zero, disposed: zero, cost: 0, closing: { quantity: balance, yen: 0 }, average: null, unexplained: "0" }));
}

/** What stays in a vault whose shares are all given back: it was deposited and did not come back. */
function unreturned(assets: AssetYear[]): { vault: string; asset: string; quantity: string }[] {
  const held = assets.flatMap(({ asset, closing }) => {
    const [, vault, name] = /^vault:([^:]*):(.*)$/.exec(asset) ?? [];
    return vault !== undefined && name !== undefined ? [{ vault, asset: name, quantity: closing.quantity }] : [];
  });
  return held.filter(({ vault, quantity }) => decimalCompare(quantity, "0") > 0 && !held.some((other) => other.vault === vault && decimalCompare(other.quantity, "0") < 0));
}

function yearWarnings({
  year,
  complete,
  settings,
  assets,
  late,
  changed,
  lost,
  ignored,
}: Pick<YearReport, "year" | "complete" | "settings" | "assets"> & {
  /** Assets whose 移動平均法 notification does not reach the year, and those it changes the method of. */
  late: Set<string>;
  changed: Set<string>;
  /** Entry ids. */
  lost: string[];
  ignored: string[];
}): Message[] {
  const warnings: Message[] = [];
  const zero = settings.missingCost === "zero";
  const costed = { en: zero ? "0 yen" : "5% of the proceeds (所得税基本通達 48の2-4)", ja: zero ? "0円" : "売却額の5%（所得税基本通達 48の2-4）" };
  const short = assets.filter(({ unexplained }) => !isZero(unexplained));
  // Each NFT is an asset of its own: said one by one, a collector's would bury every other warning. The export's sheets name them.
  const nftsShort = short.filter(({ asset }) => isNft(asset)).length;
  for (const { asset, unexplained } of short) {
    if (isNft(asset)) continue;
    warnings.push({
      en: `${asset}: ${unexplained} more went out than these records hold, costed at ${costed.en}. The usual reason is a purchase made on an exchange whose records were not imported.`,
      ja: `${asset}: 記録にない ${unexplained} が出ています。取得費は${costed.ja}としました。多くは、取引所の購入履歴を取り込んでいないためです。`,
    });
  }
  if (nftsShort) {
    warnings.push({
      en: `${nftsShort} NFT${nftsShort === 1 ? "" : "s"} went out that these records never saw come in, costed at ${costed.en}.`,
      ja: `入手の記録がない NFT が ${nftsShort} 件出ています。取得費は${costed.ja}としました。`,
    });
  }
  for (const asset of late) {
    warnings.push({
      en: `${asset}: the 移動平均法 notification of ${settings.movingAverage[asset]} does not reach ${year}, so ${year} uses 総平均法 (所得税法施行令 119条の3②, 119条の4, 119条の5).`,
      ja: `${asset}: ${settings.movingAverage[asset]} の移動平均法の届出は ${year} 年分に間に合わないので、総平均法で計算しました（所得税法施行令 119条の3②、119条の4、119条の5）。`,
    });
  }
  for (const asset of changed) {
    warnings.push({
      en: `${asset}: 移動平均法 from ${year} is a change of method and counts only if it was approved (所得税法施行令 119条の4, FAQ 2-6).`,
      ja: `${asset}: ${year} 年からの移動平均法は計算方法の変更に当たり、承認を受けた場合だけ有効です（所得税法施行令 119条の4、国税庁FAQ 2-6）。`,
    });
  }
  const preview = assets.filter(({ asset, method }) => method === "total" && !isPosition(asset)).map(({ asset }) => asset);
  if (!complete && preview.length) {
    warnings.push({
      en: `${year} is not over: under 総平均法 (${preview.join(", ")}) the unit cost, every cost, the closing value and what depends on them (income from an AMM withdrawal under hold) are a preview until 31 December.`,
      ja: `${year} 年はまだ終わっていません。総平均法の取得費と残高は、12月31日まで変わります。`,
    });
  }
  if (assets.some((a) => USD_TOKENS.has(a.asset))) warnings.push(STABLECOIN_NOTE);
  const nfts = assets.filter((a) => isNft(a.asset));
  if (nfts.length) {
    const [nftProceeds, nftCost] = [sum(nfts.map((a) => a.disposed.yen)), sum(nfts.map((a) => a.cost))];
    warnings.push({
      en: `NFTs are in their own rows (国税庁's NFT FAQ, 令和5年1月). Income said to be received as an NFT is in the totals; NFT sales are not: proceeds ${nftProceeds} yen, cost ${nftCost} yen, gain ${nftProceeds - nftCost} yen.`,
      ja: `NFT は別の行に出しています（国税庁 NFT FAQ 令和5年1月）。NFT で受け取ったと答えた収入は合計に入っていますが、NFT の売却は入れていません。売却額 ${nftProceeds} 円、取得費 ${nftCost} 円、差し引き ${nftProceeds - nftCost} 円です。`,
    });
  }
  for (const { vault, asset, quantity } of unreturned(assets)) {
    warnings.push({
      en: `${asset}: ${quantity} put into the vault ${vault} did not come back, though every share was given back. It is still counted in the holdings at cost, and no loss is counted: xrpler has no rule for it. Ask the tax office or a 税理士 before filing.`,
      ja: `${asset}: Vault（${vault}）に預けた ${quantity} が戻っていません（持分はすべて返しています）。保有に取得価額のまま残していて、損失としては数えていません。xrpler にはこの場合の規則がありません。申告の前に、税務署か税理士に確かめてください。`,
    });
  }
  if (lost.length) warnings.push({ en: `Lost, taken out of the holdings at cost and not deducted: ${lost.join(", ")}.`, ja: `なくしたとした ${lost.length} 件は、保有から除きましたが、経費には入れていません。` });
  if (ignored.length) warnings.push({ en: `Ignored, in no figure but the network fee paid for them: ${ignored.join(", ")}.`, ja: `無視するとした ${ignored.length} 件は、払ったネットワーク手数料のほかは、どの数字にも入っていません。` });
  return warnings;
}
