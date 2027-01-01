import { compile } from "@earendil-works/pi-schema";
import { decimalAdd, decimalCompare, decimalMul } from "../decimal.ts";
import { fromJst, jstDate } from "./time.ts";
import { type Answer, type Category, Entry, type Message, type Movement } from "./types.ts";
import { isoSeconds } from "../text.ts";

// Exchange records a user downloads. Only Cryptact's custom file is read: its columns are published
// (support.cryptact.com/hc/ja/articles/360002571312). bitbank's and GMO コイン's own trade-history CSVs are not, as of
// 2026-12-22 (their help pages say only where to download them), so they are left out rather than guessed.

const ValidEntry = compile(Entry);

/** A quote opened at `line` that ends nowhere, or in the middle of a field: the rows after it are inside that field. */
class BrokenQuote extends Error {
  constructor(readonly line: number) {
    super(`The quote opened in line ${line} is not closed`);
  }
}

/**
 * RFC 4180 rows: quoted fields may hold commas, doubled quotes and line breaks. Each row keeps its first line number.
 * Throws BrokenQuote rather than return a file whose rows a stray quote swallowed.
 */
export function parseCsv(text: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let [cells, field, quoted, line, start, opened] = [[] as string[], "", false, 1, 1, 1];
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
        if (!/^[,\r\n]?$/.test(source[i + 1] ?? "")) throw new BrokenQuote(opened);
      } else {
        if (char === "\n") line++;
        field += char;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
      opened = line;
    } else if (char === ",") {
      cells.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      cells.push(field);
      rows.push({ line: start, cells });
      [cells, field] = [[], ""];
      start = ++line;
    } else field += char;
  }
  if (quoted) throw new BrokenQuote(opened);
  if (field !== "" || cells.length) {
    cells.push(field);
    rows.push({ line: start, cells });
  }
  return rows;
}

// English and Japanese headers of Cryptact's own samples (article_attachments 4441569243801 and 16258358690713); the
// Japanese 価格 column also appears without its explanation.
export const ENGLISH = ["Timestamp", "Action", "Source", "Base", "Volume", "Price", "Counter", "Fee", "FeeCcy", "Comment"];
const JAPANESE = ["日時", "種類", "ソース", "主軸通貨", "取引量", "価格", "決済通貨", "手数料", "手数料通貨", "コメント"];

const FOREIGN = new Set(["USD", "EUR", "GBP", "AUD", "NZD", "CAD", "CHF", "CNY", "HKD", "SGD", "KRW", "TWD", "THB", "INR", "IDR", "PHP", "VND", "TRY", "BRL", "MXN", "ZAR", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RUB", "AED"]);
const isFiat = (code: string): boolean => code === "JPY" || FOREIGN.has(code);
const DECIMAL = /^\d+(\.\d+)?$/;
// "YYYY/MM/DD HH:mm:ss 形式"; Cryptact's English sample writes 2017/1/2 12:23, so seconds and zero padding are optional.
const TIMESTAMP = /^(\d{4})\/(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Category for actions whose meaning the file states; BUY and SELL need none, their other side is in the entry. */
const INCOME = new Set(["BONUS", "MINING", "STAKING", "LENDING"]);
const FEE_ONLY = new Set(["SENDFEE", "DEFIFEE"]);
/** Lent coins stay the user's: Cryptact only locks them. */
const LENT = new Set(["LEND", "RECOVER"]);
const READ = new Set(["BUY", "SELL", "PAY", "LOSS", "REDUCE", "TIP", "CASH", ...INCOME, ...FEE_ONLY, ...LENT]);

const canonical = (value: string): string => decimalAdd(value, "0");

/** Whole yen, cut as the engine cuts every yen amount it reads (docs rules.md §2). */
const yenOf = (value: string): number => Number(value.split(".")[0]);

function headerOf(cells: string[]): boolean {
  const names = cells.map((cell) => cell.trim().replace(/（.*）$/, ""));
  return [ENGLISH, JAPANESE].some((header) => header.length === names.length && header.every((name, i) => name === names[i]));
}

/**
 * Cryptact custom file rows as entries, with the answers the file's own actions give. Times are read as JST, Cryptact's
 * default. Lines that cannot be read are reported and skipped; the others are kept. A broken quote refuses the whole file,
 * since nobody can tell which rows it swallowed.
 */
export function parseExchangeFile({
  text,
  name,
  sha256,
  now = () => new Date(),
}: {
  text: string;
  /** The exchange's name as the user gives it: Entry.source. */
  name: string;
  sha256: string;
  now?: () => Date;
}): { entries: Entry[]; answers: Answer[]; errors: { line: number; message: Message }[] } {
  const [entries, answers, errors] = [[] as Entry[], [] as Answer[], [] as { line: number; message: Message }[]];
  let rows: ReturnType<typeof parseCsv>;
  try {
    rows = parseCsv(text).filter(({ cells }) => cells.some((cell) => cell.trim() !== ""));
  } catch (error) {
    if (!(error instanceof BrokenQuote)) throw error;
    errors.push({ line: error.line, message: { en: 'A " is opened here and not closed. Nothing was read from the file; fix it and import again', ja: '引用符 " が閉じていません。ファイルからは何も読んでいません。直してから取り込み直してください' } });
    return { entries, answers, errors };
  }
  if (!rows.length || !headerOf(rows[0]!.cells)) {
    errors.push({ line: rows[0]?.line ?? 1, message: { en: `Not a Cryptact custom file: the header must be ${ENGLISH.join(",")} or ${JAPANESE.join(",")}`, ja: `クリプタクトのカスタムファイルではありません。1行目は ${JAPANESE.join(",")} か ${ENGLISH.join(",")} です` } });
    return { entries, answers, errors };
  }
  const at = now().toISOString();
  for (const { line, cells } of rows.slice(1)) {
    const fail = (message: Message) => errors.push({ line, message });
    if (cells.length !== ENGLISH.length) {
      fail({ en: `${cells.length} columns, expected ${ENGLISH.length}`, ja: `列が ${cells.length} 個です（${ENGLISH.length} 個必要）` });
      continue;
    }
    const [timestamp, action, venue, base, volume, price, counter, fee, feeCcy, comment] = cells.map((cell) => cell.trim()) as [string, string, string, string, string, string, string, string, string, string];
    const time = parseTime(timestamp);
    if (!time) {
      fail({ en: `Timestamp ${JSON.stringify(timestamp)} is not YYYY/MM/DD HH:mm:ss`, ja: `日時 ${JSON.stringify(timestamp)} が YYYY/MM/DD HH:mm:ss の形ではありません` });
      continue;
    }
    if (!READ.has(action)) {
      fail({ en: `Action ${JSON.stringify(action)} is not read; enter this one in xrpler by hand (read: ${[...READ].join(", ")})`, ja: `種類 ${JSON.stringify(action)} は読めません（読めるもの: ${[...READ].join("、")}）` });
      continue;
    }
    if (action === "CASH" && (base.toUpperCase() !== "JPY" || feeCcy.toUpperCase() !== "JPY" || !DECIMAL.test(fee) || decimalCompare(fee, "0") === 0)) {
      fail({ en: "CASH is read only as a cost in JPY, the amount above 0 in Fee; enter anything else in xrpler by hand", ja: "CASH は円の費用だけを読みます。手数料の列に 0 より大きい金額を入れてください" });
      continue;
    }
    if (action !== "CASH" && (!DECIMAL.test(volume) || decimalCompare(volume, "0") <= 0)) {
      fail({ en: `Volume ${JSON.stringify(volume)} is not a positive number`, ja: `取引量 ${JSON.stringify(volume)} が正の数ではありません` });
      continue;
    }
    if (price !== "" && !DECIMAL.test(price)) {
      fail({ en: `Price ${JSON.stringify(price)} is not a number`, ja: `価格 ${JSON.stringify(price)} が数ではありません` });
      continue;
    }
    if (!DECIMAL.test(fee)) {
      fail({ en: `Fee ${JSON.stringify(fee)} is not a number (write 0 when there was none)`, ja: `手数料 ${JSON.stringify(fee)} が数ではありません（なければ 0）` });
      continue;
    }
    if (!base || !counter || !feeCcy) {
      fail({ en: "Base, Counter and FeeCcy must not be empty", ja: "主軸通貨・決済通貨・手数料通貨は空にできません" });
      continue;
    }
    if ((action === "BUY" || action === "SELL") && price === "") {
      fail({ en: `${action} without a Price: write what one ${base} cost in ${counter}`, ja: `${action} に価格がありません。1 ${base} あたりの ${counter} を入れてください` });
      continue;
    }

    // Taken as an asset, a foreign currency would look like crypto sold without a purchase: all of it profit.
    const foreign = [base, ...((action === "BUY" || action === "SELL") && decimalCompare(price, "0") > 0 ? [counter] : []), ...(decimalCompare(fee, "0") > 0 ? [feeCcy] : [])].find((code) => FOREIGN.has(code.toUpperCase()));
    if (foreign) {
      fail({ en: `${foreign.toUpperCase()} is not read: write the price and the fee in JPY, at that day's rate`, ja: `${foreign.toUpperCase()} 建ては読めません。価格と手数料を、その日の相場で円に直してください` });
      continue;
    }

    // A CASH row's cost is its Fee alone: its Volume may be empty and is not read.
    const amount = action === "CASH" ? "0" : volume;
    const own: Movement = { asset: base.toUpperCase(), quantity: canonical(amount) };
    const other: Movement | undefined = price === "" || decimalCompare(price, "0") === 0 ? undefined : { asset: counter.toUpperCase(), quantity: canonical(decimalMul(amount, price)) };
    const yen = counter.toUpperCase() === "JPY" && price !== "" ? yenOf(decimalMul(amount, price)) : undefined;
    const movements: Record<string, { received: Movement[]; sent: Movement[] }> = {
      BUY: { received: [own], sent: other ? [other] : [] },
      SELL: { received: other ? [other] : [], sent: [own] },
    };
    const nothing = FEE_ONLY.has(action) || action === "CASH";
    const moved = nothing ? { received: [], sent: [] } : INCOME.has(action) || action === "RECOVER" ? { received: [own], sent: [] } : (movements[action] ?? { received: [], sent: [own] });
    const fees: Movement | null = FEE_ONLY.has(action) ? own : decimalCompare(fee, "0") > 0 ? { asset: feeCcy.toUpperCase(), quantity: canonical(fee) } : null;
    const entry = {
      id: `${name}:${sha256}:${line}`,
      time,
      source: name,
      account: null,
      hash: null,
      ledgerIndex: null,
      type: action,
      ...moved,
      fee: fees,
      counterparty: null,
      destinationTag: null,
      memo: [venue && `Source: ${venue}`, comment].filter(Boolean).join(" / ") || null,
    };
    const valid = ValidEntry.validate(entry);
    if (!valid.ok) {
      fail({ en: "The line does not make a valid entry", ja: "取引として読めません" });
      continue;
    }
    entries.push(valid.value);

    const category = categoryOf({ action, yen, fiat: isFiat(counter.toUpperCase()) && !other });
    if (category) answers.push({ entry: entry.id, category, note: `Cryptact ${action}`, at });
  }
  return { entries, answers, errors };
}

function categoryOf({ action, yen, fiat }: { action: string; yen: number | undefined; fiat: boolean }): Category | undefined {
  if (INCOME.has(action)) return yen === undefined ? { kind: "income" } : { kind: "income", yen };
  if (FEE_ONLY.has(action) || action === "CASH") return { kind: "none" };
  if (LENT.has(action)) return { kind: "self" };
  if (action === "PAY") return yen === undefined ? { kind: "spend" } : { kind: "spend", yen };
  if (action === "LOSS" || action === "REDUCE") return { kind: "lost" };
  // Given to someone else: a disposal at market value since 2021, as in Cryptact; the row's price where none is found.
  if (action === "TIP") return yen === undefined ? { kind: "giftGiven" } : { kind: "giftGiven", yen };
  // Bought or sold for 0 in a fiat currency (Cryptact's hard fork example): no fiat side to read the price from.
  if (fiat && action === "BUY") return { kind: "buy", yen: yen ?? 0 };
  if (fiat && action === "SELL") return { kind: "sell", yen: yen ?? 0 };
  return undefined;
}

/** JST wall time to UTC ISO 8601, or undefined for a malformed or impossible date. */
function parseTime(text: string): string | undefined {
  const match = TIMESTAMP.exec(text);
  if (!match) return undefined;
  const [y, mo, d, h, mi, s] = match.slice(1).map((part) => Number(part ?? 0)) as [number, number, number, number, number, number];
  if (h > 23 || mi > 59 || s > 59) return undefined;
  const ms = fromJst(y, mo, d, h, mi, s);
  // 2026-02-30 would come back as 2 March.
  if (jstDate(ms) !== [y, mo, d].map((part) => String(part).padStart(2, "0")).join("-")) return undefined;
  return isoSeconds(new Date(ms));
}
