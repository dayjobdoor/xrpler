import { abortable } from "../runtime.ts";
import type { Native } from "../wallet/ledger.ts";
import {
  type AmmQuote,
  type Chart,
  type Fiat,
  fetchAmmQuote,
  fetchChart,
  fetchQuotes,
  type PriceCache,
  type Quotes,
  type TradingViewLink,
  tradingViewLinks,
} from "./price.ts";
import { type Exchange, exchangeFiats, fetchExchangeQuotes } from "./venues.ts";

/** A source with nothing to answer (pair not traded there, chart or AMM off) is `skipped`, not an error. */
export type Sourced<T> = PromiseSettledResult<T> | { status: "skipped"; reason: string };

export interface PriceReport {
  quotes: PromiseSettledResult<Quotes>;
  /** Two last trades beside the average; xrpl_markets compares every exchange. */
  exchanges: Record<Extract<Exchange, "bitstamp" | "bitbank">, Sourced<Quotes>>;
  amm: Sourced<AmmQuote>;
  chart: Sourced<Chart>;
  tradingView: TradingViewLink[];
}

const settle = async <T>(read: (() => Promise<T>) | string): Promise<Sourced<T>> =>
  typeof read === "string"
    ? { status: "skipped", reason: read }
    : read().then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );

/** Every source is read independently, so one failing still reports the others. */
export async function readPrices({
  assets,
  fiats,
  amm,
  chart = false,
  signal,
  fetcher = abortable(signal),
  cache,
}: {
  signal?: AbortSignal;
  assets: readonly Native[];
  fiats: readonly Fiat[];
  amm: boolean;
  chart?: boolean;
  fetcher?: typeof fetch;
  cache?: PriceCache;
}): Promise<PriceReport> {
  const readExchange = (exchange: Exchange) => {
    const traded = exchangeFiats({ exchange, assets, fiats });
    return settle(traded.length ? () => fetchExchangeQuotes({ exchange, fiats: traded, fetcher, cache }) : "no such market there");
  };
  const [[quotes], bitstamp, bitbank, pool, history] = await Promise.all([
    Promise.allSettled([fetchQuotes({ assets, fiats, fetcher, cache })]),
    readExchange("bitstamp"),
    readExchange("bitbank"),
    // The pool prices XRP alone.
    settle(amm && assets.includes("XRP") ? () => fetchAmmQuote({ signal }) : "not asked"),
    settle(chart ? () => fetchChart({ asset: assets[0]!, fiat: fiats[0]!, fetcher, cache }) : "not asked"),
  ]);
  signal?.throwIfAborted();
  return { quotes: quotes!, exchanges: { bitstamp, bitbank }, amm: pool, chart: history, tradingView: tradingViewLinks({ assets, fiats }) };
}
