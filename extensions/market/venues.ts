import { arr, compile, map, num, type Schema, type Static, str, tuple, unknown } from "@earendil-works/pi-schema";
import { parseAsset } from "../defi/asset.ts";
import { type BookView, readBook } from "../defi/book.ts";
import type { Native } from "../wallet/ledger.ts";
import { cachedGet, type Fiat, type Quotes, type Reading, staleMinutes, open } from "./price.ts";

/** One exchange's XRP market in one currency. */
export interface Ticker {
  last: number;
  bid: number;
  ask: number;
  volume24hXrp: number;
  /** Only where the exchange says it or gives the price 24 hours ago. */
  change24hPercent: number | undefined;
}

const text = str();

/** A ticker's shape and how to read it; undefined for any other answer. */
function reader<S extends Schema>(schema: S, read: (body: Static<S>) => { last: unknown; bid: unknown; ask: unknown; volume: unknown; change?: unknown; before?: unknown }) {
  const shape = compile(schema);
  return (json: unknown): Ticker | undefined => {
    const answer = shape.validate(json);
    if (!answer.ok) return undefined;
    const { last: lastText, change, before, ...rest } = read(answer.value);
    const [last, bid, ask, volume24hXrp] = [lastText, rest.bid, rest.ask, rest.volume].map(Number) as [number, number, number, number];
    if (!(last > 0 && bid > 0 && ask > 0 && volume24hXrp >= 0)) return undefined;
    const change24hPercent = change !== undefined && change !== "" ? Number(change) : Number(before) > 0 ? (last / Number(before) - 1) * 100 : undefined;
    return { last, bid, ask, volume24hXrp, change24hPercent };
  };
}

const binance = reader(open({ lastPrice: text, bidPrice: text, askPrice: text, volume: text, priceChangePercent: text }), (b) => ({
  last: b.lastPrice,
  bid: b.bidPrice,
  ask: b.askPrice,
  volume: b.volume,
  change: b.priceChangePercent,
}));

/**
 * Exchanges with a public ticker that needs no key, each checked to answer on 2026-12-22. Left out then: Coincheck (its
 * ticker refuses xrp_jpy), OKJ (403), SBI VC Trade (no public host answered). None of these lists XAH.
 */
const EXCHANGES = {
  kraken: {
    label: "Kraken",
    tickers: { usd: "https://api.kraken.com/0/public/Ticker?pair=XRPUSD", eur: "https://api.kraken.com/0/public/Ticker?pair=XRPEUR" },
    // `result` is keyed by Kraken's own pair name (XXRPZUSD); arrays are [today, last 24 hours]. `o` is today's opening, not 24 hours ago.
    read: reader(open({ result: map(open({ a: arr(text, { minItems: 1 }), b: arr(text, { minItems: 1 }), c: arr(text, { minItems: 1 }), v: tuple([text, text]) })) }), ({ result }) => {
      const pair = Object.values(result)[0];
      return { last: pair?.c[0], bid: pair?.b[0], ask: pair?.a[0], volume: pair?.v[1] };
    }),
  },
  coinbase: {
    label: "Coinbase",
    tickers: { usd: "https://api.exchange.coinbase.com/products/XRP-USD/ticker", eur: "https://api.exchange.coinbase.com/products/XRP-EUR/ticker" },
    read: reader(open({ price: text, bid: text, ask: text, volume: text }), (b) => ({ last: b.price, bid: b.bid, ask: b.ask, volume: b.volume })),
  },
  bitstamp: {
    label: "Bitstamp",
    tickers: { usd: "https://www.bitstamp.net/api/v2/ticker/xrpusd/", eur: "https://www.bitstamp.net/api/v2/ticker/xrpeur/" },
    read: reader(open({ last: text, bid: text, ask: text, volume: text, percent_change_24: text }), (b) => ({ ...b, change: b.percent_change_24 })),
  },
  bitfinex: {
    label: "Bitfinex",
    tickers: { usd: "https://api-pub.bitfinex.com/v2/tickers?symbols=tXRPUSD" },
    // [symbol, bid, size, ask, size, change, relative change, last, volume, high, low, …] (docs.bitfinex.com/reference/rest-public-tickers).
    read: reader(arr(arr(unknown(), { minItems: 11 }), { minItems: 1, maxItems: 1 }), ([row]) => ({ last: row![7], bid: row![1], ask: row![3], volume: row![8], change: Number(row![6]) * 100 })),
  },
  gemini: {
    label: "Gemini",
    tickers: { usd: "https://api.gemini.com/v1/pubticker/xrpusd" },
    read: reader(open({ last: text, bid: text, ask: text, volume: open({ XRP: text }) }), (b) => ({ ...b, volume: b.volume.XRP })),
  },
  cryptocom: {
    label: "Crypto.com",
    tickers: { usd: "https://api.crypto.com/exchange/v1/public/get-tickers?instrument_name=XRP_USD" },
    // a: last trade, b: bid, k: ask, v: XRP volume, c: 24-hour change as a fraction.
    read: reader(open({ result: open({ data: arr(open({ a: text, b: text, k: text, v: text, c: text }), { minItems: 1, maxItems: 1 }) }) }), ({ result: { data } }) => ({
      last: data[0]!.a,
      bid: data[0]!.b,
      ask: data[0]!.k,
      volume: data[0]!.v,
      change: Number(data[0]!.c) * 100,
    })),
  },
  bitvavo: {
    label: "Bitvavo",
    tickers: { eur: "https://api.bitvavo.com/v2/ticker/24h?market=XRP-EUR" },
    read: reader(open({ last: text, bid: text, ask: text, volume: text, open: text }), (b) => ({ ...b, before: b.open })),
  },
  okx: {
    label: "OKX",
    tickers: { eur: "https://www.okx.com/api/v5/market/ticker?instId=XRP-EUR" },
    read: reader(open({ data: arr(open({ last: text, bidPx: text, askPx: text, vol24h: text, open24h: text }), { minItems: 1, maxItems: 1 }) }), ({ data }) => ({
      last: data[0]!.last,
      bid: data[0]!.bidPx,
      ask: data[0]!.askPx,
      volume: data[0]!.vol24h,
      before: data[0]!.open24h,
    })),
  },
  binance: {
    label: "Binance",
    tickers: { eur: "https://api.binance.com/api/v3/ticker/24hr?symbol=XRPEUR", jpy: "https://api.binance.com/api/v3/ticker/24hr?symbol=XRPJPY" },
    read: binance,
  },
  bitbank: {
    label: "bitbank",
    tickers: { jpy: "https://public.bitbank.cc/xrp_jpy/ticker" },
    // sell is the best ask, buy the best bid; open is the price 24 hours ago (bitbank-api-docs, public-api.md).
    read: reader(open({ data: open({ last: text, buy: text, sell: text, vol: text, open: text }) }), ({ data }) => ({ last: data.last, bid: data.buy, ask: data.sell, volume: data.vol, before: data.open })),
  },
  gmo: {
    label: "GMO Coin",
    tickers: { jpy: "https://api.coin.z.com/public/v1/ticker?symbol=XRP" },
    read: reader(open({ data: arr(open({ last: text, bid: text, ask: text, volume: text }), { minItems: 1, maxItems: 1 }) }), ({ data }) => data[0]!),
  },
  bitflyer: {
    label: "bitFlyer",
    tickers: { jpy: "https://api.bitflyer.com/v1/ticker?product_code=XRP_JPY" },
    read: reader(open({ ltp: num(), best_bid: num(), best_ask: num(), volume_by_product: num() }), (b) => ({ last: b.ltp, bid: b.best_bid, ask: b.best_ask, volume: b.volume_by_product })),
  },
  bittrade: {
    label: "BitTrade",
    tickers: { jpy: "https://api-cloud.bittrade.co.jp/market/detail/merged?symbol=xrpjpy" },
    // amount is in XRP, vol in yen.
    read: reader(open({ tick: open({ close: num(), open: num(), amount: num(), bid: arr(num(), { minItems: 1 }), ask: arr(num(), { minItems: 1 }) }) }), ({ tick }) => ({
      last: tick.close,
      bid: tick.bid[0],
      ask: tick.ask[0],
      volume: tick.amount,
      before: tick.open,
    })),
  },
} as const satisfies Record<string, { label: string; tickers: Partial<Record<Fiat, string>>; read: (json: unknown) => Ticker | undefined }>;

export type Exchange = keyof typeof EXCHANGES;
const EXCHANGE_IDS = Object.keys(EXCHANGES) as Exchange[];
export const exchangeLabel = (exchange: Exchange): string => EXCHANGES[exchange].label;

/** One exchange's ticker in one currency, kept for a minute like every other price. */
async function fetchTicker({ exchange, fiat, fetcher = fetch, now = () => new Date(), cache }: { exchange: Exchange; fiat: Fiat } & Reading): Promise<{ ticker: Ticker; readAt: Date }> {
  const { label, tickers, read } = EXCHANGES[exchange] as { label: string; tickers: Partial<Record<Fiat, string>>; read: (json: unknown) => Ticker | undefined };
  const url = tickers[fiat];
  if (!url) throw new Error(`${label} has no XRP/${fiat.toUpperCase()} market`);
  return cachedGet({
    url: new URL(url),
    label,
    cache,
    fetcher,
    now,
    read(json, readAt) {
      const ticker = read(json);
      if (!ticker) throw new Error(`${label} sent an unexpected answer`);
      return { ticker, readAt };
    },
  });
}

/** The asked fiats this exchange trades XRP in; empty when it has nothing to say about the question. */
export function exchangeFiats({ exchange, assets, fiats }: { exchange: Exchange; assets: readonly Native[]; fiats: readonly Fiat[] }): Fiat[] {
  return assets.includes("XRP") ? fiats.filter((fiat) => fiat in EXCHANGES[exchange].tickers) : [];
}

/** XRP's last trade on one exchange as xrpl_price lists it, one call per fiat (from `exchangeFiats`). */
export async function fetchExchangeQuotes({ exchange, fiats, ...reading }: { exchange: Exchange; fiats: readonly Fiat[] } & Reading): Promise<Quotes> {
  const answers = await Promise.all(fiats.map(async (fiat) => ({ fiat, ...(await fetchTicker({ exchange, fiat, ...reading })) })));
  return {
    quotes: answers.map(({ fiat, ticker }) => ({ asset: "XRP", fiat, price: ticker.last, change24hPercent: ticker.change24hPercent })),
    readAt: new Date(Math.min(...answers.map((answer) => answer.readAt.getTime()))),
  };
}

/** One row of the comparison. `quote` is RLUSD on the ledger, which trades near a dollar but is not one. */
export interface Venue {
  name: string;
  kind: "exchange" | "ledger";
  quote: string;
  bid: number;
  ask: number;
  spreadPercent: number;
  /** The middle of bid and ask against the median venue of the currency; null for a stale row, which no longer compares. */
  fromMedianPercent: number | null;
  volume24hXrp: number | null;
  change24hPercent: number | null;
  /** When the venue answered; a minute or more before the comparison's `readAt` only when a rate limit made its last answer stand in. */
  readAt: Date;
}

export interface Market {
  fiat: Fiat;
  /** Highest bid first; stale rows after the current ones, and out of the median and the best prices. */
  venues: Venue[];
  /** null when no venue answered with a current price. */
  current: {
    median: number;
    /** Where XRP sells highest and buys lowest, before fees and transfers; exchanges and ledger alike. */
    bestBid: string;
    bestAsk: string;
  } | null;
  failed: string[];
}

export interface Comparison {
  /** When the reads began, so that no answer turns stale while a slower one is awaited. */
  readAt: Date;
  markets: Market[];
  /** The mainnet ledger behind the RLUSD rows; null when it was not read. */
  ledger: { ledgerIndex: number; rpc: string } | null;
}

type Side = Omit<Venue, "spreadPercent" | "fromMedianPercent">;

/** XRP's bid and ask on every exchange here, with the XRPL's own order book and AMM beside the dollar ones. */
export async function compareVenues({ fiats, signal, readLedger = () => readXrpRlusd(signal), ...reading }: { fiats: readonly Fiat[]; signal?: AbortSignal; readLedger?: () => Promise<BookView> } & Reading): Promise<Comparison> {
  const now = reading.now ?? (() => new Date());
  const readAt = now();
  // Read beside the exchanges, not before them.
  const reads = fiats.includes("usd") ? Promise.allSettled([readLedger()]).then(([result]) => result!) : undefined;
  const markets = await Promise.all(
    fiats.map(async (fiat) => {
      const asked = EXCHANGE_IDS.filter((exchange) => fiat in EXCHANGES[exchange].tickers);
      const results = await Promise.allSettled(asked.map((exchange) => fetchTicker({ exchange, fiat, ...reading })));
      const rows: Side[] = results.flatMap((result, i) => {
        if (result.status === "rejected") return [];
        const { bid, ask, volume24hXrp, change24hPercent } = result.value.ticker;
        return [{ name: exchangeLabel(asked[i]!), kind: "exchange", quote: fiat.toUpperCase(), bid, ask, volume24hXrp, change24hPercent: change24hPercent ?? null, readAt: result.value.readAt }];
      });
      const failed = results.flatMap((result) => (result.status === "rejected" ? [(result.reason as Error).message] : []));
      const ledger = fiat === "usd" ? await reads : undefined;
      if (ledger?.status === "fulfilled") rows.push(...ledgerRows({ book: ledger.value, readAt: now() }));
      if (ledger?.status === "rejected") failed.push(`XRPL: ${(ledger.reason as Error).message}`);
      return rank({ fiat, rows, failed, readAt });
    }),
  );
  const ledger = await reads;
  signal?.throwIfAborted();
  return { readAt, markets, ledger: ledger?.status === "fulfilled" ? { ledgerIndex: ledger.value.ledgerIndex, rpc: ledger.value.rpc } : null };
}

function readXrpRlusd(signal: AbortSignal | undefined): Promise<BookView> {
  const network = "xrpl:mainnet";
  return readBook({ network, base: parseAsset({ text: "XRP", network }), quote: parseAsset({ text: "RLUSD", network }), levels: 1, signal });
}

/** The book's best offers, and what the pool pays and asks for a small amount with its fee. */
function ledgerRows({ book: { bestBid, bestAsk, amm }, readAt }: { book: BookView; readAt: Date }): Side[] {
  const shared = { kind: "ledger", quote: "RLUSD", volume24hXrp: null, change24hPercent: null, readAt } as const;
  const fee = amm.status === "pool" ? amm.tradingFeePercent / 100 : 0;
  return [
    ...(bestBid !== null && bestAsk !== null ? [{ ...shared, name: "XRPL order book", bid: bestBid, ask: bestAsk }] : []),
    ...(amm.status === "pool" ? [{ ...shared, name: "XRPL AMM", bid: amm.spotPrice * (1 - fee), ask: amm.spotPrice / (1 - fee) }] : []),
  ];
}

const middle = ({ bid, ask }: { bid: number; ask: number }): number => (bid + ask) / 2;

function rank({ fiat, rows, failed, readAt }: { fiat: Fiat; rows: Side[]; failed: string[]; readAt: Date }): Market {
  const byBid = [...rows].sort((a, b) => b.bid - a.bid);
  const current = byBid.filter((row) => !staleMinutes({ readAt: row.readAt, now: readAt }));
  const mids = current.map(middle).sort((a, b) => a - b);
  const half = Math.floor(mids.length / 2);
  const median = mids.length % 2 ? mids[half]! : (mids[half - 1]! + mids[half]!) / 2;
  const spreadPercent = (row: Side) => ((row.ask - row.bid) / middle(row)) * 100;
  const venues = [
    ...current.map((row) => ({ ...row, spreadPercent: spreadPercent(row), fromMedianPercent: (middle(row) / median - 1) * 100 })),
    ...byBid.filter((row) => !current.includes(row)).map((row) => ({ ...row, spreadPercent: spreadPercent(row), fromMedianPercent: null })),
  ];
  if (!current.length) return { fiat, venues, current: null, failed };
  const cheapest = current.reduce((best, row) => (row.ask < best.ask ? row : best));
  return { fiat, venues, current: { median, bestBid: current[0]!.name, bestAsk: cheapest.name }, failed };
}
