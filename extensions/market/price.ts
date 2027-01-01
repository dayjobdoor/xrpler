import { arr, compile, map, nullable, num, obj, type Properties, type Schema, type Static } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { isFrozenPool, poolNumbers, readAmm } from "../defi/amm.ts";
import { parseAsset } from "../defi/asset.ts";
import { get, named } from "../runtime.ts";
import { groupDigits } from "../text.ts";
import type { Native } from "../wallet/ledger.ts";

export const FIATS = ["usd", "jpy", "eur"] as const;
export type Fiat = (typeof FIATS)[number];

const COINGECKO_IDS: Record<Native, string> = { XRP: "ripple", XAH: "xahau" };
const COINGECKO = "https://api.coingecko.com/api/v3";

export interface Quote {
  asset: Native;
  fiat: Fiat;
  price: number;
  change24hPercent: number | undefined;
  /** What traded in 24 hours over every venue CoinGecko counts, in `fiat`; the exchanges' own tickers do not have it. */
  volume24h?: number;
}

// CoinGecko sends null for a change it has no data for.
const Prices = compile(map(map(nullable(num()))));

export interface Quotes {
  quotes: Quote[];
  /** When the source answered; older than a minute only when a rate limit made the last answer stand in. */
  readAt: Date;
}

const FRESH_MS = 60_000;
/** CoinGecko's own sampling step for a day. */
export const CHART_FRESH_MS = 5 * 60_000;
// Keyless and free APIs allow a few calls a minute, and a model may ask for prices again and again.
// pi loads each extension on its own, so a module variable would give each its own cache: one process-wide slot instead.
export type PriceCache = Map<string, { readAt: Date }>;
/** An object of a stranger's answer: the fields named are checked, any others let through. */
export const open = <const P extends Properties>(properties: P) => obj(properties, { open: true });

const processCache = ((globalThis as Record<symbol, PriceCache>)[Symbol.for("xrpler.priceCache")] ??= new Map());

/** Whole minutes since a source answered; 0 while the answer is still kept for `freshMs`, so more only when a rate limit made it stand in. */
export const staleMinutes = ({ readAt, now = new Date(), freshMs = FRESH_MS }: { readAt: Date; now?: Date; freshMs?: number }): number => {
  const age = now.getTime() - readAt.getTime();
  return age < freshMs ? 0 : Math.floor(age / 60_000);
};

export function staleness(read: Parameters<typeof staleMinutes>[0]): string {
  const minutes = staleMinutes(read);
  return minutes ? ` (rate-limited: as of ${minutes} min ago)` : "";
}

/** One GET kept for `freshMs` by URL; on a rate limit (429, or GitHub's 403, which for public data means one of its limits) the last answer stands in if there is one. */
export async function cachedGet<T extends { readAt: Date }>({
  url,
  label,
  freshMs = FRESH_MS,
  timeoutMs = 10_000,
  fetcher,
  now,
  read,
  cache = processCache,
}: {
  cache?: PriceCache;
  url: URL;
  label: string;
  freshMs?: number;
  timeoutMs?: number;
  fetcher: typeof fetch;
  now: () => Date;
  read: (json: unknown, readAt: Date) => T;
}): Promise<T> {
  const key = url.toString();
  const cached = cache.get(key) as T | undefined;
  if (cached && now().getTime() - cached.readAt.getTime() < freshMs) return cached;

  const response = await get({ url, fetcher, timeoutMs }).catch(named(label));
  if (response.status === 429 || (response.status === 403 && url.hostname === "api.github.com")) {
    if (cached) return cached;
    throw new Error(`${label}'s rate limit: try again in a minute`);
  }
  if (!response.ok) throw new Error(`${label} answered ${response.status}`);
  const result = read(await response.json().catch(named(label)), now());
  cache.set(key, result);
  return result;
}

export interface Reading {
  fetcher?: typeof fetch;
  now?: () => Date;
  cache?: PriceCache;
}

/** One GET kept like the prices (cachedGet), validated against `schema`, read as `read` says. */
export function cachedJson<S extends Schema, T>({
  url,
  label,
  schema,
  freshMs = FRESH_MS,
  timeoutMs,
  read,
  reading,
  init,
}: { url: string; label: string; schema: S; freshMs?: number; timeoutMs?: number; read: (body: Static<S>, readAt: Date) => T; reading: Reading; init?: RequestInit }): Promise<T> {
  const shape = compile(schema);
  const now = reading.now ?? (() => new Date());
  const base = reading.fetcher ?? fetch;
  // cachedGet only GETs; a POST source (Hyperliquid) gets its body through the fetcher, and its cache key through the fragment, which fetch never sends.
  const fetcher = init ? (((input: string | URL | Request, own: RequestInit = {}) => base(input, { ...own, ...init, headers: { ...(own.headers as Record<string, string>), ...(init.headers as Record<string, string>) } })) as typeof fetch) : base;
  return cachedGet({
    url: new URL(url),
    label,
    freshMs,
    timeoutMs,
    cache: reading.cache,
    fetcher,
    now,
    read(json, readAt) {
      const answer = shape.validate(json);
      if (!answer.ok) throw new Error(`${label} sent an unexpected answer`);
      return { value: read(answer.value, readAt), readAt };
    },
  }).then(({ value, readAt }) => {
    // cachedGet stands an old answer in for a rate limit; these reports carry one time for all, so old is named, not shown.
    if (now().getTime() - readAt.getTime() > freshMs) throw new Error(`${label} is limiting requests (its last answer is from ${readAt.toISOString()})`);
    return value;
  });
}

/** Market prices from CoinGecko's keyless API, kept for a minute; on a rate limit the last answer is reused if any. */
export async function fetchQuotes({
  assets,
  fiats,
  fetcher = fetch,
  now = () => new Date(),
  cache,
}: {
  assets: readonly Native[];
  fiats: readonly Fiat[];
  fetcher?: typeof fetch;
  now?: () => Date;
  cache?: PriceCache;
}): Promise<Quotes> {
  const url = new URL(`${COINGECKO}/simple/price`);
  url.search = new URLSearchParams({
    ids: assets.map((asset) => COINGECKO_IDS[asset]).join(","),
    vs_currencies: fiats.join(","),
    include_24hr_change: "true",
    include_24hr_vol: "true",
  }).toString();
  return cachedGet({
    url,
    label: "CoinGecko",
    cache,
    fetcher,
    now,
    read(json, readAt) {
      const answer = Prices.validate(json);
      if (!answer.ok) throw new Error("CoinGecko sent an unexpected answer");
      const quotes = assets.flatMap((asset) => {
        const row = answer.value[COINGECKO_IDS[asset]];
        const found = fiats.flatMap((fiat) => {
          const price = row?.[fiat];
          if (typeof price !== "number") return [];
          const volume24h = row?.[`${fiat}_24h_vol`] ?? undefined;
          return [{ asset, fiat, price, change24hPercent: row?.[`${fiat}_24h_change`] ?? undefined, ...(volume24h === undefined ? {} : { volume24h }) }];
        });
        if (!found.length) throw new Error(`CoinGecko sent no price for ${asset}`);
        return found;
      });
      return { quotes, readAt };
    },
  });
}

const MarketChart = compile(obj({ prices: arr(arr(num(), { minItems: 2, maxItems: 2 })) }, { open: true }));

export interface Chart {
  asset: Native;
  fiat: Fiat;
  /** Prices oldest first; CoinGecko samples a 1-day chart every 5 minutes. */
  points: number[];
  from: Date;
  to: Date;
  readAt: Date;
  source: string;
}

/** The last 24 hours of prices from CoinGecko's keyless market_chart, kept for 5 minutes (its own sampling step). */
export async function fetchChart({
  asset,
  fiat,
  fetcher = fetch,
  now = () => new Date(),
  cache,
}: {
  asset: Native;
  fiat: Fiat;
  fetcher?: typeof fetch;
  now?: () => Date;
  cache?: PriceCache;
}): Promise<Chart> {
  const url = new URL(`${COINGECKO}/coins/${COINGECKO_IDS[asset]}/market_chart`);
  url.search = new URLSearchParams({ vs_currency: fiat, days: "1" }).toString();
  return cachedGet({
    url,
    label: "CoinGecko",
    freshMs: CHART_FRESH_MS,
    cache,
    fetcher,
    now,
    read(json, readAt) {
      const answer = MarketChart.validate(json);
      if (!answer.ok || answer.value.prices.length < 2) throw new Error("CoinGecko sent an unexpected chart");
      const prices = answer.value.prices;
      return {
        asset,
        fiat,
        points: prices.map(([, price]) => price!),
        from: new Date(prices[0]![0]!),
        to: new Date(prices.at(-1)![0]!),
        readAt,
        source: url.toString(),
      };
    },
  });
}

/**
 * TradingView has no public data API, so it is offered as links only. Pairs whose symbol page exists (checked
 * 2026-12-22: XRPUSD, XRPJPY, XRPEUR, XAHUSD answer 200; XAHJPY, XAHEUR 404).
 */
const TRADINGVIEW_FIATS: Record<Native, readonly Fiat[]> = { XRP: ["usd", "jpy", "eur"], XAH: ["usd"] };

export interface TradingViewLink {
  symbol: string;
  chart: string;
  technicals: string;
}

/** One link per asset, in the first asked fiat TradingView lists, else USD. */
export function tradingViewLinks({ assets, fiats }: { assets: readonly Native[]; fiats: readonly Fiat[] }): TradingViewLink[] {
  return assets.map((asset) => {
    const fiat = fiats.find((f) => TRADINGVIEW_FIATS[asset].includes(f)) ?? "usd";
    const symbol = `${asset}${fiat.toUpperCase()}`;
    const chart = `https://www.tradingview.com/symbols/${symbol}/`;
    return { symbol, chart, technicals: `${chart}technicals/` };
  });
}

export interface AmmQuote {
  /** RLUSD per XRP in the pool: the price a small swap would get before the pool's fee. */
  price: number;
  tradingFeePercent: number;
  ledgerIndex: number;
}

/** XRP's price in RLUSD from the XRP/RLUSD AMM pool in the last validated mainnet ledger: no third party involved. */
export async function fetchAmmQuote({ client, signal }: { client?: RpcClient; signal?: AbortSignal } = {}): Promise<AmmQuote> {
  const network = "xrpl:mainnet";
  const view = await readAmm({ network, asset: parseAsset({ text: "XRP", network }), asset2: parseAsset({ text: "RLUSD", network }), client, signal });
  if (view.status !== "pool") throw new Error(view.status === "none" ? "there is no XRP/RLUSD pool" : view.status === "notEnabled" ? "the network has no AMM" : "the XRP/RLUSD pool holds nothing");
  if (isFrozenPool(view.pool)) throw new Error("the XRP/RLUSD pool has a frozen asset: nobody can trade with it, so its ratio is no price");
  const { base, quote } = poolNumbers(view.pool);
  return { price: quote / base, tradingFeePercent: view.pool.tradingFee / 1000, ledgerIndex: view.ledgerIndex };
}

export const priceDigits = (price: number): number => (price < 1 ? 4 : 2);

export function formatQuote(quote: Quote): string {
  const digits = priceDigits(quote.price);
  const change = quote.change24hPercent === undefined ? "" : ` (${quote.change24hPercent >= 0 ? "+" : ""}${quote.change24hPercent.toFixed(2)}% 24h)`;
  const volume = quote.volume24h === undefined ? "" : `, 24h volume ${groupDigits(quote.volume24h.toFixed(0))} ${quote.fiat.toUpperCase()}`;
  return `${quote.asset} ${quote.price.toFixed(digits)} ${quote.fiat.toUpperCase()}${change}${volume}`;
}
