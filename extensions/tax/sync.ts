import { MAIN_NETWORKS } from "../wallet/ledger.ts";
import { calculateYears } from "./engine.ts";
import { type History, readHistory } from "./history.ts";
import { NotYetPublished, type QuoteCache, RateLimited, readQuote } from "./prices.ts";
import { type Progress, progressKey, type Records, type TaxStore } from "./store.ts";
import { suggest } from "./suggest.ts";
import { fromJst, jstDateTime } from "./time.ts";
import { type Entry, isNft, type Message, type Movement, type Quote, type Settings, USD_TOKENS, type YearReport } from "./types.ts";

export interface SyncResult {
  added: number;
  priced: number;
  /** What could not be read. The cause a node or price site gave stays as it came. */
  problems: Message[];
  /** Why nobody knows yet if this entry has a price: a site did not answer, or was not asked. Undefined once all did. */
  priceProblem: (entry: Entry) => Message | undefined;
}

const NOT_ASKED: Message = { en: "Its price has not been asked for yet: run this again.", ja: "まだ値段を調べていません。もう一度実行してください。" };

interface Sources {
  history?: typeof readHistory;
  quote?: typeof readQuote;
  now?: () => Date;
}

/**
 * Records what is new on both mainnets for every address, and its yen values. Safe to run again or in two sessions.
 * `records`: as just read, if they were. `pricesOnly`: no node is asked, and what is recorded or imported gets its price.
 */
export async function sync({ store, signal, records, pricesOnly = false, history = readHistory, quote = readQuote, now = () => new Date() }: { store: TaxStore; signal?: AbortSignal; records?: Records; pricesOnly?: boolean } & Sources): Promise<SyncResult> {
  const before = records ?? store.read();
  const problems: Message[] = [];
  const recorded = before.current;
  const reached: Progress[] = [];
  let added = 0;
  for (const account of pricesOnly ? [] : before.settings.addresses) {
    for (const network of MAIN_NETWORKS) {
      const known = before.progress.get(progressKey({ source: network, account }));
      try {
        const read: History = await history({ network, account, after: known?.ledgerIndex, signal });
        const fresh = read.entries.filter(({ id }) => !recorded.has(id));
        store.append("entries", fresh, now());
        added += fresh.length;
        if (read.complete) reached.push({ source: network, account, ledgerIndex: read.through.ledgerIndex, time: read.through.time });
        // Not marked as read: the next run asks again, perhaps of a node that has the missing ledgers.
        else problems.push({ en: `${network} ${account}: the node lacks part of the history, so the records are incomplete.`, ja: `${network} ${account}: ノードに履歴の一部がないため、記録に抜けがあります。` });
      } catch (error) {
        const { message } = error as Error;
        problems.push({ en: `${network} ${account}: ${message}`, ja: `${network} ${account} の取引を読めませんでした: ${message}` });
      }
    }
  }
  // Trades imported while this read is pricing are not in it: they must count as added after it.
  const asOf = now();
  const { priced, failed, asked } = await price({ store, records: store.read(), quote, now, signal, problems });
  // Marked only now, and only with every price asked for: a session closed while pricing, or a price site that was
  // down, must not make the next one think everything is up to date.
  if (!signal?.aborted && !failed.size) store.append("progress", reached, asOf);
  const problemOf = (key: string) => failed.get(key) ?? (asked.has(key) ? undefined : NOT_ASKED);
  return { added, priced, problems, priceProblem: (entry) => assetsToPrice(entry).map((asset) => problemOf(quoteKey({ asset, time: entry.time }))).find((problem) => problem !== undefined) };
}

/** When every recorded account was last read to the end on both networks, prices included; undefined while one never was. */
export function lastRead({ settings, progress }: Records): Date | undefined {
  const times = settings.addresses.flatMap((account) => MAIN_NETWORKS.map((source) => progress.get(progressKey({ source, account }))?.at));
  const known = times.filter((at) => at !== undefined);
  return known.length && known.length === times.length ? new Date(Math.min(...known.map((at) => Date.parse(at)))) : undefined;
}

/**
 * What an export of `year` must say when some recorded account was not read past its end; undefined once all were, and for
 * a year still running. By the ledger's own time, not the clock's: a read begun before midnight can end after it.
 * `progress` is kept only once every price came too, so the text names both: either can be what is missing.
 */
export function unreadEnd({ records: { settings, progress }, year, now }: { records: Records; year: number; now: Date }): Message | undefined {
  const end = fromJst(year + 1, 1, 1);
  if (now.getTime() < end) return undefined;
  const times = settings.addresses.flatMap((account) => MAIN_NETWORKS.map((source) => progress.get(progressKey({ source, account }))?.time));
  const known = times.filter((time) => time !== undefined).map((time) => Date.parse(time));
  const through = Math.min(...known);
  if (known.length === times.length && through >= end) return undefined;
  const off: Message = settings.recording ? { en: "", ja: "" } : { en: " Recording is off: /xrp tax on reads them.", ja: "記録はオフです。/xrp tax on で読み込めます。" };
  return known.length === times.length
    ? { en: `Transactions and their prices were last read in full up to ${jstDateTime(through)} (JST): any later ones of ${year} can be missing or without a price.${off.en}`, ja: `取引とその値段をすべて読めているのは ${jstDateTime(through)}（日本時間）までです。それより後の ${year} 年の取引は、抜けているか、値段が付いていないかもしれません。${off.ja}` }
    : { en: `Not every recorded account has been read in full yet, prices included: transactions of ${year} can be missing or without a price.${off.en}`, ja: `記録するアドレスの中に、取引とその値段をまだすべて読めていないものがあります。${year} 年の取引は、抜けているか、値段が付いていないかもしれません。${off.ja}` };
}

/** One at a time: the sources are free and slow, and a first run can need hundreds of values. */
async function price({ store, records, quote, now, signal, problems }: { store: TaxStore; records: Records; quote: typeof readQuote; now: () => Date; signal?: AbortSignal; problems: Message[] }): Promise<{ priced: number; failed: Map<string, Message>; asked: Set<string> }> {
  const cache: QuoteCache = new Map();
  const failed = new Map<string, Message>();
  const have = new Set(records.quotes.map(quoteKey));
  const limited = new Set<string>();
  let priced = 0;
  for (const entry of records.entries) {
    for (const asset of assetsToPrice(entry)) {
      if (signal?.aborted) return { priced, failed, asked: have };
      if (have.has(quoteKey({ asset, time: entry.time }))) continue;
      have.add(quoteKey({ asset, time: entry.time }));
      try {
        const found = await quote({ asset, time: entry.time, priceSource: records.settings.priceSource, now, cache });
        if (!found) continue;
        // Appended one by one, so an interrupted first run keeps what it has.
        store.append("quotes", [found], now());
        priced++;
      } catch (error) {
        const { message } = error as Error;
        const cause: Message = error instanceof NotYetPublished || error instanceof RateLimited ? error.text : { en: message, ja: message };
        const problem = { en: `${asset} at ${entry.time}: ${cause.en}`, ja: `${asset} の円の値段（日本時間 ${jstDateTime(entry.time)}）を読めませんでした: ${cause.ja}` };
        failed.set(quoteKey({ asset, time: entry.time }), problem);
        if (!(error instanceof RateLimited)) problems.push(problem);
        else if (!limited.has(message)) {
          limited.add(message);
          problems.push(cause);
        }
      }
    }
  }
  return { priced, failed, asked: have };
}

const quoteKey = ({ asset, time }: Pick<Quote, "asset" | "time">): string => `${asset} ${time}`;
/** What needs a yen value. An imported trade against yen states its own, so no site is asked for it. */
const assetsToPrice = (entry: Entry): string[] => {
  const { received, sent } = asOneCoin(entry);
  const assets = [...received, ...sent].map(({ asset }) => asset);
  if (entry.account === null && assets.includes("JPY")) return [];
  return assets.filter((asset) => asset !== "JPY" && !isNft(asset));
};

/** RLUSD and USDC as an exchange's file names them (import.ts upper-cases it, a written issuer too) by their id on the ledger; anything else as it is. */
function ledgerId(asset: string): string {
  const name = asset.toUpperCase();
  return [...USD_TOKENS].find(([id, symbol]) => name === symbol || name === id.toUpperCase())?.[0] ?? asset;
}

/** An imported entry with the ids the ledger's own have, so that a coin bought on an exchange and sold here is one holding. The stored line keeps the file's name. */
function asOneCoin(entry: Entry): Entry {
  if (entry.account !== null) return entry;
  const named = (movement: Movement): Movement => ({ ...movement, asset: ledgerId(movement.asset) });
  return { ...entry, received: entry.received.map(named), sent: entry.sent.map(named), fee: entry.fee && named(entry.fee) };
}

/** A method chosen for the exchange's name counts for the coin; one given for the ledger's id wins. */
function methodsById(movingAverage: Settings["movingAverage"]): Settings["movingAverage"] {
  return { ...Object.fromEntries(Object.entries(movingAverage).map(([asset, filed]) => [ledgerId(asset), filed])), ...Object.fromEntries(Object.entries(movingAverage).filter(([asset]) => ledgerId(asset) === asset)) };
}

/** Assets of `movingAverage` that no entry has, each with the recorded ones whose name differs only in capitals. */
export function unrecordedMethods({ entries, movingAverage }: { entries: Entry[]; movingAverage: Settings["movingAverage"] }): { asset: string; alike: string[] }[] {
  const recorded = new Set(entries.map(asOneCoin).flatMap(({ received, sent, fee }) => [...received, ...sent, ...(fee ? [fee] : [])].map(({ asset }) => asset)));
  return Object.keys(movingAverage)
    .filter((asset) => !recorded.has(ledgerId(asset)))
    .map((asset) => ({ asset, alike: [...recorded].filter((other) => other.toUpperCase() === asset.toUpperCase()) }));
}

/**
 * Something arrived that is worth less than a yen, as advertising payments of 0.000001 XRP are. Whatever it was, it
 * is 0 yen of income and of cost, so the user is not asked; `xrpl_tax` can still record an answer for it.
 */
function isDust({ entry: { received, sent, time }, known }: { entry: Entry; known: Map<string, Quote> }): boolean {
  if (sent.length || !received.length) return false;
  return received.every(({ asset, quantity }) => {
    const quote = known.get(quoteKey({ asset, time }));
    return quote !== undefined && Number(quantity) * Number(quote.yen) < 1;
  });
}

/** Every year's figures from the records as they stand: a changed answer changes its year and those after it. */
export function reports({ records: { settings, entries, answers, quotes }, now }: { records: Records; now: Date }): YearReport[] {
  if (!entries.length) return [];
  const known = new Map(quotes.map((q) => [quoteKey(q), q]));
  return calculateYears({
    entries: entries.map(asOneCoin),
    answers: [...answers.values()],
    quotes: (query) => known.get(quoteKey(query)),
    opening: {},
    settings: { ...settings, movingAverage: methodsById(settings.movingAverage) },
    suggest: (entry) => {
      const guess = suggest({ entry, settings });
      return guess.sure || !isDust({ entry, known }) ? guess : { category: { kind: "income" }, sure: true };
    },
    until: now.toISOString(),
    now,
  });
}
