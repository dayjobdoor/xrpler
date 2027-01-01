import { decimalAdd, decimalCompare, decimalDiv, decimalSub } from "../decimal.ts";
import { t } from "../i18n.ts";
import { jstDate, jstDateTime } from "./time.ts";
import { ENGLISH as CRYPTACT_HEADER } from "./import.ts";
import { type AssetYear, type Category, feeTreatment, isLpToken, isNft, isPosition, type Line, USD_TOKENS, type YearReport } from "./types.ts";

// Files for freee会計, the 国税庁 計算書, Cryptact and the 雑所得 return, written from a YearReport. Formats as published
// by each (checked 2026-12-22): UTF-8 without BOM, CRLF. The two that people open themselves start with a BOM, without
// which Excel reads their Japanese as Shift_JIS.

const EXCEL_BOM = "\uFEFF";

export interface ExportFile {
  name: string;
  text: string;
}

/** Account names in the journals, as they are, or will be created, in the user's freee 事業所. */
const ACCOUNTS = {
  crypto: "暗号資産",
  gain: "暗号資産売却益",
  loss: "暗号資産売却損",
  // NFTs are apart because the report keeps their gains out of the crypto totals.
  nftGain: "NFT売却益",
  nftLoss: "NFT売却損",
  fee: "支払手数料",
  income: "雑収入",
  // Crypto given away or lost, out of the books.
  ownerDraw: "事業主貸",
  // Crypto received as a gift or inheritance, or sold without a record of buying it.
  ownerContribution: "事業主借",
  // Crypto bought and sold, and what was paid for with it: the yen side is private money.
  buy: "事業主借",
  sell: "事業主貸",
  spend: "事業主貸",
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// CSV

const NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * RFC 4180 fields joined with CRLF. A cell that a spreadsheet would run as a formula (=, +, -, @, tab, CR first) gets a
 * leading apostrophe, as OWASP's CSV injection advice says; plain numbers, negative ones included, stay numbers.
 */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared

/** "2026/03/15", as freee and Cryptact write dates. */
const slashed = (text: string): string => text.replaceAll("-", "/");

/** XRP, RLUSD (from RLUSD.r…), or the id itself. */
const symbol = (asset: string): string => asset.split(".")[0]!;
/** An LP token's code is a hash, which tells the reader nothing. */
const named = (asset: string): string => (isLpToken(asset) ? `LPトークン ${asset}` : asset);
const issuer = (asset: string): string | undefined => (asset.includes(".") ? asset.slice(asset.indexOf(".") + 1) : undefined);
/** Characters as freee counts them (code points), not UTF-16 units. */
const cut = (text: string, max: number): string => [...text].slice(0, max).join("");

/** Lines of one entry together, entries in time order. */
function byEntry(lines: readonly Line[]): Line[][] {
  const groups = new Map<string, Line[]>();
  for (const line of [...lines].sort((a, b) => Date.parse(a.entry.time) - Date.parse(b.entry.time))) {
    const group = groups.get(line.entry.id);
    if (group) group.push(line);
    else groups.set(line.entry.id, [line]);
  }
  return [...groups.values()];
}

const filed = (asset: string): boolean => !isPosition(asset);

function assertFinal(report: YearReport): void {
  if (report.complete) return;
  // 総平均法 divides by the whole year's purchases, so every cost changes until 31 December is in.
  const total = report.assets.filter(({ asset, method }) => filed(asset) && method === "total").map(({ asset }) => asset);
  if (total.length)
    throw new Error(
      t({
        en: `${report.year} is not complete (through ${report.through}): 総平均法 costs of ${total.join(", ")} are final only once the year is. Export after the year ends.`,
        ja: `${report.year} 年はまだ終わっていません（${report.through} まで）。総平均法の取得費は年末に決まるので、年が明けてから出力してください。`,
      }),
    );
}

// ---------------------------------------------------------------------------------------------------------------------
// freee会計: 他社会計ソフト仕訳のインポート (support.freee.co.jp/hc/ja/articles/50792412666137)

/**
 * freee's template header ("仕訳インポート（UTF-8）.csv") without its four code columns, which freee selects in place
 * of the name columns whenever both are present and accepts only with 各種コード使用設定 on.
 */
export const FREEE_HEADER = [
  "[表題行]", "日付", "伝票番号", "決算整理仕訳", "借方勘定科目", "借方補助科目", "借方取引先", "借方部門", "借方品目", "借方メモタグ",
  "借方セグメント1", "借方セグメント2", "借方セグメント3", "借方金額", "借方税区分", "借方税額", "貸方勘定科目", "貸方補助科目", "貸方取引先",
  "貸方部門", "貸方品目", "貸方メモタグ", "貸方セグメント1", "貸方セグメント2", "貸方セグメント3", "貸方金額", "貸方税区分", "貸方税額", "摘要",
] as const;

/** "ファイルサイズの上限は64MB、行数の上限は50,000行": the header counted, to be safe. */
const FREEE_MAX_ROWS = 50_000;
const DESCRIPTION_MAX = 1024;
const ITEM_MAX = 30;

interface Leg {
  side: "debit" | "credit";
  account: string;
  amount: number;
  item: string;
}

const ACQUIRED_COUNTER: Partial<Record<Category["kind"], keyof typeof ACCOUNTS>> = {
  income: "income",
  airdrop: "income",
  // What a vault or loan gives back beyond the principal; the principal itself makes no line.
  vault: "income",
  loan: "income",
  giftReceived: "ownerContribution",
  inherited: "ownerContribution",
  split: "ownerContribution",
};
// loan: interest paid in crypto. Whether it is an expense is not settled, so it is paid out of the owner's own money.
const DISPOSED_COUNTER: Partial<Record<Category["kind"], keyof typeof ACCOUNTS>> = { spend: "spend", loan: "spend", giftGiven: "ownerDraw" };
const VERB: Record<Line["effect"], string> = { acquired: "取得", disposed: "譲渡", moved: "移動", fee: "手数料" };

function legsOf(lines: readonly Line[]): Leg[] {
  const kind = lines[0]!.category.kind;
  const legs: Leg[] = [];
  const add = (side: Leg["side"], account: string, amount: number, item = "") => {
    const yen = Math.round(amount);
    if (yen !== 0) legs.push(yen > 0 ? { side, account, amount: yen, item } : { side: side === "debit" ? "credit" : "debit", account, amount: -yen, item });
  };
  let [paid, proceeds, moved, nftGain] = [0, 0, 0, 0];
  const effects = new Set(lines.map((line) => line.effect));
  const [acquired, disposed] = [effects.has("acquired"), effects.has("disposed")];
  for (const line of lines) {
    const item = cut(symbol(line.asset), ITEM_MAX);
    if (line.effect === "acquired") {
      add("debit", ACCOUNTS.crypto, line.yen, item);
      add("credit", ACCOUNTS.buy, line.yenFee ?? 0);
      paid += Math.round(line.yen);
    } else if (line.effect === "disposed") {
      add("credit", ACCOUNTS.crypto, line.cost - (line.unrecorded ?? 0), item);
      // Never bought in these books, so its assumed cost comes from outside them.
      add("credit", ACCOUNTS.ownerContribution, line.unrecorded ?? 0, item);
      proceeds += Math.round(line.yen);
      if (isNft(line.asset)) nftGain += Math.round(line.yen) - Math.round(line.cost);
    } else if (line.effect === "moved") {
      add("credit", ACCOUNTS.crypto, line.cost, item);
      moved += Math.round(line.cost);
    } else if (line.effect === "fee") {
      add("debit", ACCOUNTS.fee, line.cost, item);
      // A fee in yen was kept back from the proceeds, or paid beside a purchase.
      if (line.asset === "JPY") add("credit", disposed ? ACCOUNTS.sell : ACCOUNTS.buy, line.cost);
      else add("credit", ACCOUNTS.crypto, line.cost, item);
    }
  }
  // Moved and acquired in one entry is an AMM under `hold`: the cost goes from one asset to the other.
  const holding = acquired && effects.has("moved");
  if (acquired && !disposed && !holding) add("credit", ACCOUNTS[ACQUIRED_COUNTER[kind] ?? "buy"], paid);
  if (disposed && !acquired) add("debit", ACCOUNTS[DISPOSED_COUNTER[kind] ?? "sell"], proceeds);
  if (kind === "lost") add("debit", ACCOUNTS.ownerDraw, moved);
  if (nftGain > 0) add("credit", ACCOUNTS.nftGain, nftGain);
  if (nftGain < 0) add("debit", ACCOUNTS.nftLoss, -nftGain);
  const balance = legs.reduce((sum, leg) => sum + (leg.side === "debit" ? leg.amount : -leg.amount), 0);
  if (balance > 0) add("credit", holding ? ACCOUNTS.income : ACCOUNTS.gain, balance);
  if (balance < 0) add("debit", ACCOUNTS.loss, -balance);
  return legs;
}

function describe(lines: readonly Line[]): string {
  const parts = lines
    .filter((line) => line.effect !== "moved")
    .map((line) => {
      // Both lines of a swap carry the quote its value came from, which prices only one of the two assets.
      const price = line.quote?.asset === line.asset ? ` @${line.quote.yen}円 (${line.quote.source})` : line.yen > 0 ? ` @${unit(line.yen, line.quantity)}円 (取引額から)` : "";
      const from = issuer(line.asset);
      return `${VERB[line.effect]} ${symbol(line.asset)} ${line.quantity}${price}${from ? ` issuer ${from}` : ""}`;
    });
  const entry = lines[0]!.entry;
  return cut([lines[0]!.category.kind, ...parts, entry.hash ? `tx ${entry.hash}` : entry.id].join(" / "), DESCRIPTION_MAX);
}

/**
 * The year's lines as freee 振替伝票, one 伝票 per entry, balanced, amounts whole yen of at least 1. Files are split
 * between 伝票 at 50,000 rows. Refuses a 総平均法 year that is not over.
 */
export function freeeJournals({ report, maxRows = FREEE_MAX_ROWS }: { report: YearReport; maxRows?: number }): ExportFile[] {
  assertFinal(report);
  const files: string[][][] = [];
  let rows: string[][] = [];
  let number = 0;
  for (const lines of byEntry(report.lines.filter((line) => filed(line.asset)))) {
    const legs = legsOf(lines);
    if (legs.length === 0) continue;
    number++;
    const [date, description] = [slashed(jstDate(lines[0]!.entry.time)), describe(lines)];
    const voucher = legs.map((leg) => {
      const row: Record<string, string> = { "[表題行]": "[明細行]", 日付: date, 伝票番号: String(number), 摘要: description };
      const side = leg.side === "debit" ? "借方" : "貸方";
      Object.assign(row, { [`${side}勘定科目`]: leg.account, [`${side}品目`]: leg.item, [`${side}金額`]: String(leg.amount), [`${side}税区分`]: "対象外", [`${side}税額`]: "0" });
      return FREEE_HEADER.map((column) => row[column] ?? "");
    });
    if (voucher.length + 1 > maxRows) throw new Error(`伝票 ${number} alone has more than ${maxRows - 1} rows`);
    if (rows.length + voucher.length + 1 > maxRows) {
      files.push(rows);
      rows = [];
    }
    rows.push(...voucher);
  }
  if (rows.length) files.push(rows);
  return files.map((body, i) => ({ name: `freee-journals-${report.year}${files.length > 1 ? `-${i + 1}` : ""}.csv`, text: toCsv([[...FREEE_HEADER], ...body]) }));
}

// ---------------------------------------------------------------------------------------------------------------------
// 国税庁「暗号資産の計算書」(総平均法用 002.xlsx, 移動平均法用 001.xlsx at
// nta.go.jp/publication/pamph/shotoku/kakuteishinkokukankei/kasoutuka/), field names and letters as on the forms.

/** Yen per unit, cut at `decimals`. */
const unit = (yen: number, quantity: string, decimals = 8): string => (decimalCompare(quantity, "0") <= 0 || yen < 0 ? "0" : decimalDiv(String(Math.round(yen)), quantity, decimals));

const feesOf = (lines: readonly Line[], asset: string): number => lines.filter((line) => line.asset === asset && line.effect === "fee").reduce((sum, line) => sum + Math.round(line.cost), 0);

/** Fees paid in yen, by the asset whose sale they were for, as the form asks for them; `rest` was for no sale. */
function yenFeesOf(lines: readonly Line[]): { bySale: Map<string, number>; rest: number } {
  const sold = new Map<string, string>();
  for (const { effect, entry, asset } of lines) if (effect === "disposed" && !sold.has(entry.id)) sold.set(entry.id, asset);
  const bySale = new Map<string, number>();
  let rest = 0;
  for (const { effect, entry, asset, cost } of lines) {
    if (effect !== "fee" || asset !== "JPY") continue;
    const sale = sold.get(entry.id);
    if (sale === undefined) rest += cost;
    else bySale.set(sale, (bySale.get(sale) ?? 0) + cost);
  }
  return { bySale, rest };
}

function totalBlock({ report, row, yenFees }: { report: YearReport; row: AssetYear; yenFees: number }): string[][] {
  const coinFees = feesOf(report.lines, row.asset);
  const fees = coinFees + yenFees;
  const rows = [
    ["暗号資産の計算書（総平均法用）", `${report.year}年分`],
    ["１　暗号資産の名称", named(row.asset)],
    ["４　暗号資産の売却原価の計算", "", "数量", "", "金額"],
    ["年始残高(※)", "(A)", row.opening.quantity, "(B)", String(row.opening.yen)],
    ["購入等", "(C)", row.acquired.quantity, "(D)", String(row.acquired.yen)],
    ["総平均単価", "", "－", "(E)", row.average === null ? "" : decimalDiv(row.average.toFixed(10), "1", 8)],
    ["売却原価(※)", "(F)", row.disposed.quantity, "(G)", String(row.cost)],
    ["年末残高・翌年繰越", "(H)", row.closing.quantity, "(I)", String(row.closing.yen)],
  ];
  // Lost coins, and those moved into an AMM under `hold`: as in movingBlock, what they cost is what the form's other fields leave over.
  const mine = report.lines.filter((line) => line.asset === row.asset);
  const moved = mine.filter((line) => line.effect === "moved").reduce((sum, line) => decimalAdd(sum, decimalSub(line.quantity, line.unexplained ?? "0")), "0");
  const unrecorded = mine.reduce((sum, line) => sum + (line.unrecorded ?? 0), 0);
  const kept = row.opening.yen + row.acquired.yen - row.closing.yen + Math.round(unrecorded) - row.cost - coinFees;
  const anyMoved = decimalCompare(moved, "0") !== 0;
  if (anyMoved) rows.push(["※ 移動した分の取得価額（売却原価に入れない）", "", moved, "", String(kept)]);
  // (F) counts what was sold beyond the records; it never was in (A) or (C).
  const beyond = mine.filter((line) => line.effect === "disposed").reduce((sum, line) => decimalAdd(sum, line.unexplained ?? "0"), "0");
  const out = decimalAdd(decimalSub(row.disposed.quantity, beyond), row.closing.quantity);
  const left = decimalSub(decimalSub(decimalAdd(row.opening.quantity, row.acquired.quantity), out), moved);
  if (decimalCompare(left, "0") !== 0) rows.push([`※ (A)+(C)-(F)-(H)${anyMoved ? "-移動した分" : ""}（手数料で減った数量など）`, "", left]);
  if (decimalCompare(row.unexplained, "0") !== 0) rows.push(["※ 記録にない数量（残高から引かない）", "", row.unexplained]);
  rows.push(
    ["５　暗号資産の所得金額の計算"],
    ["収入金額", "売却価額", "", "", String(row.disposed.yen)],
    ["必要経費", "売却原価(※)", "", "", String(row.cost)],
    ["必要経費", "手数料等", "", "", String(fees)],
    ["所得金額", "", "", "", String(row.disposed.yen - row.cost - fees)],
  );
  return rows;
}

const EFFECTS: readonly Line["effect"][] = ["acquired", "disposed", "fee", "moved"];

function movingBlock({ report, row, yenFees }: { report: YearReport; row: AssetYear; yenFees: number }): string[][] {
  let [quantity, yen] = [row.opening.quantity, row.opening.yen];
  const [inQ, inY, outQ, outY] = [[row.opening.quantity], [row.opening.yen], [] as string[], [] as number[]];
  const rows = [
    ["暗号資産の計算書（移動平均法用）", `${report.year}年分`],
    ["１　暗号資産の名称", named(row.asset)],
    ["２　取引に関する事項"],
    ["月", "日", "取引先", "摘要", "購入等 数量", "購入等 価額", "売却等 数量", "売却等 売却価額", "残高 数量", "残高 価額", "残高 単価"],
    ["1", "1", "―", "前年繰越", quantity, String(yen), "―", "―", quantity, String(yen), unit(yen, quantity)],
  ];
  // Within one second in the engine's order: otherwise the balance could dip below 0, or a row be a yen off 単価 × 残高.
  const lines = report.lines
    .filter((line) => line.asset === row.asset)
    .sort((a, b) => Date.parse(a.entry.time) - Date.parse(b.entry.time) || EFFECTS.indexOf(a.effect) - EFFECTS.indexOf(b.effect));
  let unrecorded = 0;
  for (const line of lines) {
    const [, month, day] = jstDate(line.entry.time).split("-").map(Number);
    const what = line.effect === "moved" ? `${VERB.moved} ${line.quantity}（残高だけを減らす行。売却等に入れない）` : VERB[line.effect];
    const head = [String(month), String(day), line.entry.counterparty ?? line.entry.source, `${what} ${line.entry.hash ?? line.entry.id}${line.unexplained ? `（うち記録にない数量 ${line.unexplained}）` : ""}`];
    if (line.effect !== "acquired") {
      // Only what was held leaves the balance; the rest never was in it.
      quantity = decimalSub(quantity, decimalSub(line.quantity, line.unexplained ?? "0"));
      yen -= Math.round(line.cost - (line.unrecorded ?? 0));
      unrecorded += line.unrecorded ?? 0;
    }
    if (line.effect === "moved") rows.push([...head, "", "", "", "", quantity, String(yen), unit(yen, quantity)]);
    else if (line.effect === "acquired") {
      [quantity, yen] = [decimalAdd(quantity, line.quantity), yen + Math.round(line.yen)];
      inQ.push(line.quantity);
      inY.push(Math.round(line.yen));
      rows.push([...head, line.quantity, String(Math.round(line.yen)), "", "", quantity, String(yen), unit(yen, quantity)]);
    } else {
      // A fee leaves like a sale for nothing: the form's 売却原価 (購入等価額 − 残高価額) then counts its cost once.
      const proceeds = line.effect === "fee" ? 0 : Math.round(line.yen);
      outQ.push(line.quantity);
      outY.push(proceeds);
      rows.push([...head, "", "", line.quantity, String(proceeds), quantity, String(yen), unit(yen, quantity)]);
    }
  }
  const sum = (values: string[]) => values.reduce(decimalAdd, "0");
  const total = (values: number[]) => values.reduce((a, b) => a + b, 0);
  rows.push(["合計", "", "", "", sum(inQ), String(total(inY)), sum(outQ), String(total(outY)), quantity, String(yen), unit(yen, quantity)]);
  if (decimalCompare(quantity, row.closing.quantity) !== 0 || yen !== row.closing.yen)
    rows.push(["※ 残高が集計（年末 " + `${row.closing.quantity} / ${row.closing.yen}円）と一致しません`]);
  const cost = row.cost + feesOf(report.lines, row.asset);
  // The form takes 購入等 価額 − 残高 価額 as 売却原価; what makes it differ here is named, so that the sum can be checked.
  const kept = total(inY) - yen + unrecorded - cost;
  if (kept !== 0) rows.push(["※ 移動した分の取得価額（売却原価に入れない）", String(kept)]);
  if (decimalCompare(row.unexplained, "0") !== 0) rows.push(["※ 記録にない数量（残高から引かない）とその取得費（売却原価に入れる）", row.unexplained, String(unrecorded)]);
  rows.push(
    ["３　暗号資産の所得金額の計算"],
    ["収入金額", "売却価額", String(total(outY))],
    ["必要経費", "売却原価（取得価額）", String(cost)],
    ["必要経費", "手数料等", String(yenFees)],
    ["所得金額", "", String(total(outY) - cost - yenFees)],
  );
  return rows;
}

/**
 * The 計算書 figures, one block per asset on the form of its method (総平均法用 or 移動平均法用), to copy from. The form has
 * no field for income in crypto or for a cost of no sale: a note at the end names both. NFT sales, which the report
 * keeps out of its totals, are left out of the blocks and named apart.
 */
export function ntaSheet({ report }: { report: YearReport }): ExportFile {
  assertFinal(report);
  const { bySale, rest } = yenFeesOf(report.lines);
  const nfts = report.assets.filter((row) => isNft(row.asset));
  const blocks = report.assets
    .filter((row) => filed(row.asset) && !isNft(row.asset))
    .flatMap((row) => [...(row.method === "moving" ? movingBlock : totalBlock)({ report, row, yenFees: bySale.get(row.asset) ?? 0 }), []]);
  if (report.income || rest) {
    blocks.push(["※ 計算書に欄がなく、上のどの所得金額にも入っていない金額（summary には入っています）"]);
    if (report.income) blocks.push(["※ 暗号資産で受け取った収入（報酬・利息など）", String(report.income)]);
    if (rest) blocks.push(["※ 売却に結び付かない円の費用", String(rest)]);
  }
  if (nfts.length) {
    const [proceeds, cost] = [nfts.reduce((sum, row) => sum + row.disposed.yen, 0), nfts.reduce((sum, row) => sum + row.cost, 0)];
    blocks.push(
      ["※ NFT の売却は、この計算書にも summary にも入れていません（国税庁 NFT FAQ 令和5年1月）。売却額・取得費・差し引きは次のとおりです"],
      ["※ NFT の売却", String(proceeds), String(cost), String(proceeds - cost)],
    );
  }
  return { name: `nta-keisansho-${report.year}.csv`, text: EXCEL_BOM + toCsv(blocks) };
}

// ---------------------------------------------------------------------------------------------------------------------
// クリプタクト custom file (support.cryptact.com/hc/ja/articles/360002571312): an independent second calculation.

// What each action does to the figures is in support.cryptact.com/hc/ja/articles/12814753146777. Gifts received are BUY,
// since they are a cost without income; gifts given are SELL, a disposal at market value.
const ACQUIRED_ACTION: Partial<Record<Category["kind"], string>> = { income: "BONUS", airdrop: "BONUS", split: "BONUS", vault: "LENDING", loan: "LENDING" };
const DISPOSED_ACTION: Partial<Record<Category["kind"], string>> = { spend: "PAY", loan: "PAY" };
/** "小数点以下15桁以上" needs their Excel file. */
const CRYPTACT_DECIMALS = 14;

/**
 * Exchange symbols as imported, and the coins Cryptact itself prices, keep their symbol, so that they are one holding
 * with what the user's exchanges report: XRP, XAH, RLUSD and USDC (grid.cryptact.com/coins, 2026-12-22). Everything else
 * becomes a custom coin, "USER-" and up to 120 of 0-9, A-Z and #: another issuer's USDC is another coin.
 */
function cryptactCoin(asset: string): string {
  const dollar = USD_TOKENS.get(asset);
  if (dollar) return dollar;
  if (/^[A-Z0-9]{1,20}$/.test(asset)) return asset;
  return `USER-${asset.toUpperCase().replace(/[.:]/g, "#").replace(/[^0-9A-Z#]/g, "").slice(0, 120)}`;
}

const stamp = (time: string): string => slashed(jstDateTime(time));

/**
 * The report's lines as a Cryptact custom file, times in JST. A swap between coins Cryptact prices stays a swap, so it
 * values it itself; everything else carries the yen xrpler used, since a custom coin has no price and may only be a Base.
 * What the year began with is not in it: Cryptact takes that as 「年度初めの残高入力」. It rejects ', " and \ in comments.
 */
export function cryptactFile({ report }: { report: YearReport }): ExportFile & { dropped: string[] } {
  const rows: string[][] = [];
  /** Rows whose quantity is gone once cut to CRYPTACT_DECIMALS, by entry. */
  const dropped: string[] = [];
  for (const lines of byEntry(report.lines.filter((line) => filed(line.asset)))) {
    const { entry, category } = lines[0]!;
    const comment = `${entry.hash ?? entry.id}${lines.some((l) => issuer(l.asset)) ? ` ${lines.map((l) => l.asset).join(" ")}` : ""}`.replace(/['"\\]/g, "").replace(/^[=+\-@]+/, "");
    const row = ({ action, asset, volume, price, counter = "JPY", fee = "0" }: { action: string; asset: string; volume: string; price: string; counter?: string; fee?: string }) => {
      // Toward zero, so no row holds more than was there.
      const cut = volume.replace(new RegExp(`(\\.\\d{${CRYPTACT_DECIMALS}})\\d+$`), "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
      if (decimalCompare(cut, "0") === 0 && decimalCompare(volume, "0") !== 0) {
        dropped.push(`${entry.hash ?? entry.id} ${volume} ${asset}`);
        return [];
      }
      return [stamp(entry.time), action, entry.source, cryptactCoin(asset), cut, price, counter, fee, "JPY", comment];
    };
    const yenRow = (action: string, l: Line, yen: number) => row({ action, asset: l.asset, volume: l.quantity, price: unit(yen, l.quantity, CRYPTACT_DECIMALS) });
    const acquired = lines.filter((l) => l.effect === "acquired");
    const disposed = lines.filter((l) => l.effect === "disposed");
    const moved = lines.filter((l) => l.effect === "moved");
    if (acquired.length === 1 && disposed.length === 1 && [...acquired, ...disposed].every((l) => !cryptactCoin(l.asset).startsWith("USER-"))) {
      const [a, d] = [acquired[0]!, disposed[0]!];
      // The fee joins the cost of what was bought, so that is the Base.
      if (a.yenFee) rows.push(row({ action: "BUY", asset: a.asset, volume: a.quantity, price: decimalDiv(d.quantity, a.quantity, CRYPTACT_DECIMALS), counter: cryptactCoin(d.asset), fee: String(a.yenFee) }));
      else rows.push(row({ action: "SELL", asset: d.asset, volume: d.quantity, price: decimalDiv(a.quantity, d.quantity, CRYPTACT_DECIMALS), counter: cryptactCoin(a.asset) }));
    } else {
      for (const d of disposed) rows.push(yenRow(DISPOSED_ACTION[category.kind] ?? "SELL", d, d.yen));
      for (const a of acquired) rows.push(yenRow(ACQUIRED_ACTION[category.kind] ?? "BUY", a, a.yen));
    }
    if (category.kind === "lost") for (const l of moved) rows.push(row({ action: "REDUCE", asset: l.asset, volume: l.quantity, price: "" }));
    else if (acquired.length) {
      // An AMM under `hold`. Paying in is a sale at cost, which gains nothing; paying out sells the LP token for what came back.
      const paidOut = moved.length === 1 && isLpToken(moved[0]!.asset);
      const back = acquired.reduce((sum, l) => sum + l.yen, 0);
      for (const l of moved) rows.push(yenRow("SELL", l, paidOut ? back : l.cost));
    }
    for (const f of lines.filter((l) => l.effect === "fee")) {
      // CASH takes a yen cost in its fee column; DEFIFEE deducts coins at cost, SENDFEE only lowers the holding.
      if (f.asset === "JPY") rows.push(row({ action: "CASH", asset: "JPY", volume: "0", price: "0", fee: String(f.cost) }));
      else rows.push(row({ action: (f.asset !== entry.fee?.asset || feeTreatment({ entry, settings: report.settings }) === "expense") ? "DEFIFEE" : "SENDFEE", asset: f.asset, volume: f.quantity, price: "" }));
    }
  }
  return { name: `cryptact-${report.year}.csv`, text: toCsv([CRYPTACT_HEADER, ...rows.filter((r) => r.length)]), dropped };
}

// ---------------------------------------------------------------------------------------------------------------------
// 雑所得: what goes into freee申告 (「仮想通貨の取引はありますか？」) or e-Tax (雑所得（その他）).

/** The few figures a 雑所得 filer types in, as rows and as CSV. */
export function summary({ report }: { report: YearReport }): ExportFile & { rows: string[][] } {
  const rows = [
    ["項目", "金額", "説明"],
    ["収入金額", String(report.revenue), "売却価額と、暗号資産で受け取った収入の合計"],
    ["必要経費", String(report.cost + report.expenses), `売却原価 ${report.cost} 円 + 手数料等 ${report.expenses} 円`],
    ["所得金額", String(report.profit), "収入金額 − 必要経費"],
  ];
  for (const { ja } of report.warnings) rows.push(["※", "", ja]);
  if (!report.complete) rows.push(["※", "", `${report.year}年は ${report.through} までの途中の集計です`]);
  if (report.open.length) rows.push(["※", "", `説明のない取引・価格のない取引 ${report.open.length} 件は含まれていません`]);
  return { name: `summary-${report.year}.csv`, text: EXCEL_BOM + toCsv(rows), rows };
}
