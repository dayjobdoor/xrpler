import { arr, compile, int, lit, num, opt, str, tuple } from "@earendil-works/pi-schema";
import { decimalDiv, decimalMul } from "../decimal.ts";
import { cleanText } from "../text.ts";
import { cachedJson, type Reading, open } from "./price.ts";

/** One venue's XRP perpetual as the venue reports it. */
export interface Perp {
  venue: string;
  instrument: string;
  /** A fraction per `fundingHours`, exact as the venue sent it. */
  fundingRate: string;
  fundingHours: number;
  /** Which rate the venue shows: the current period's, the next one's, or the last 8 hours'. */
  fundingBasis: string;
  /** fundingRate × periods in 365 days × 100: no compounding. */
  fundingAnnualPercent: number;
  openInterestXrp: string;
  /** Whole units of the contract's quote stablecoin (USDT or USDC), taken as dollars. */
  openInterestUsd: string;
  usdFrom: "venue" | "open interest × mark price";
  /** The venue's own timestamp; for Hyperliquid, which sends none, when it answered. */
  time: Date;
}

/** One market of the CFTC's Traders in Financial Futures report: positions in contracts. */
export interface CotRow {
  market: string;
  contractUnits: string;
  openInterest: string;
  /** null in a market's first reported week. */
  openInterestChange: string | null;
  dealers: { long: string; short: string };
  assetManagers: { long: string; short: string };
  leveragedFunds: { long: string; short: string };
}

export interface Derivatives {
  readAt: Date;
  perps: Perp[];
  /** The latest report's rows naming XRP; null when the CFTC did not answer. */
  cot: { reportDate: string; rows: CotRow[] } | null;
  failed: string[];
}

const decimal = str({ pattern: "^-?\\d+(\\.\\d+)?(e[+-]?\\d+)?$" });

const annualPercent = (rate: string, hours: number): number => Number(decimalDiv(decimalMul(rate, "876000"), String(hours), 6));
const wholeDollars = (value: string): string => decimalDiv(value, "1", 0);
const earliest = (...times: number[]): Date => new Date(Math.min(...times));
/** JSON numbers as exact decimal strings: what the venue sent, no float arithmetic on top. */
const exact = (value: number): string => decimalDiv(String(value), "1", 12);

function perp(fields: Omit<Perp, "fundingAnnualPercent">): Perp {
  return { ...fields, fundingAnnualPercent: annualPercent(fields.fundingRate, fields.fundingHours) };
}

const VENUES: Record<string, (reading: Reading) => Promise<Perp>> = {
  async Binance(reading) {
    const label = "Binance";
    const [premium, interest, hours] = await Promise.all([
      cachedJson({ url: "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=XRPUSDT", label, reading, schema: open({ lastFundingRate: decimal, markPrice: decimal, time: int() }), read: (b) => b }),
      cachedJson({ url: "https://fapi.binance.com/fapi/v1/openInterest?symbol=XRPUSDT", label, reading, schema: open({ openInterest: decimal, time: int() }), read: (b) => b }),
      // Lists only the symbols whose interval Binance set; the rest settle every 8 hours.
      cachedJson({
        url: "https://fapi.binance.com/fapi/v1/fundingInfo",
        label,
        reading,
        freshMs: 3_600_000,
        schema: arr(open({ symbol: str(), fundingIntervalHours: int({ minimum: 1 }) })),
        read: (rows) => rows.find((row) => row.symbol === "XRPUSDT")?.fundingIntervalHours ?? 8,
      }),
    ]);
    return perp({
      venue: label,
      instrument: "XRPUSDT",
      fundingRate: premium.lastFundingRate,
      fundingHours: hours,
      fundingBasis: "current period",
      openInterestXrp: interest.openInterest,
      openInterestUsd: wholeDollars(decimalMul(interest.openInterest, premium.markPrice)),
      usdFrom: "open interest × mark price",
      time: earliest(premium.time, interest.time),
    });
  },
  async Bybit(reading) {
    const label = "Bybit";
    const row = open({ fundingRate: decimal, fundingIntervalHour: str({ pattern: "^[1-9]\\d*$" }), openInterest: decimal, openInterestValue: decimal });
    const { list, time } = await cachedJson({
      url: "https://api.bybit.com/v5/market/tickers?category=linear&symbol=XRPUSDT",
      label,
      reading,
      schema: open({ retCode: lit(0), result: open({ list: arr(row, { minItems: 1, maxItems: 1 }) }), time: int() }),
      read: (b) => ({ list: b.result.list, time: b.time }),
    });
    const ticker = list[0]!;
    return perp({
      venue: label,
      instrument: "XRPUSDT",
      fundingRate: ticker.fundingRate,
      fundingHours: Number(ticker.fundingIntervalHour),
      fundingBasis: "next settlement",
      openInterestXrp: ticker.openInterest,
      openInterestUsd: wholeDollars(ticker.openInterestValue),
      usdFrom: "venue",
      time: new Date(time),
    });
  },
  async OKX(reading) {
    const label = "OKX";
    const ms = str({ pattern: "^\\d+$" });
    const one = { minItems: 1, maxItems: 1 };
    const [funding, interest] = await Promise.all([
      cachedJson({
        url: "https://www.okx.com/api/v5/public/funding-rate?instId=XRP-USDT-SWAP",
        label,
        reading,
        schema: open({ code: lit("0"), data: arr(open({ fundingRate: decimal, fundingTime: ms, nextFundingTime: ms, ts: ms }), one) }),
        read: (b) => b.data[0]!,
      }),
      cachedJson({
        url: "https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=XRP-USDT-SWAP",
        label,
        reading,
        schema: open({ code: lit("0"), data: arr(open({ oiCcy: decimal, oiUsd: decimal, ts: ms }), one) }),
        read: (b) => b.data[0]!,
      }),
    ]);
    const hours = (Number(funding.nextFundingTime) - Number(funding.fundingTime)) / 3_600_000;
    if (!(Number.isInteger(hours) && hours > 0)) throw new Error(`${label} sent an unexpected answer`);
    return perp({
      venue: label,
      instrument: "XRP-USDT-SWAP",
      fundingRate: funding.fundingRate,
      fundingHours: hours,
      fundingBasis: "current period",
      openInterestXrp: interest.oiCcy,
      openInterestUsd: wholeDollars(interest.oiUsd),
      usdFrom: "venue",
      time: earliest(Number(funding.ts), Number(interest.ts)),
    });
  },
  async Hyperliquid(reading) {
    const label = "Hyperliquid";
    const { ctx, readAt } = await cachedJson({
      url: "https://api.hyperliquid.xyz/info#metaAndAssetCtxs",
      label,
      reading,
      init: { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "metaAndAssetCtxs" }) },
      schema: tuple([open({ universe: arr(open({ name: str() })) }), arr(open({ funding: decimal, openInterest: decimal, markPx: decimal }))]),
      read: ([meta, ctxs], readAt) => ({ ctx: ctxs[meta.universe.findIndex((asset) => asset.name === "XRP")], readAt }),
    });
    if (!ctx) throw new Error(`${label} lists no XRP perpetual`);
    return perp({
      venue: label,
      instrument: "XRP",
      fundingRate: ctx.funding,
      // Hyperliquid pays funding every hour (hyperliquid.gitbook.io, Funding).
      fundingHours: 1,
      fundingBasis: "current hour",
      openInterestXrp: ctx.openInterest,
      openInterestUsd: wholeDollars(decimalMul(ctx.openInterest, ctx.markPx)),
      usdFrom: "open interest × mark price",
      // Its answer has no time of its own.
      time: readAt,
    });
  },
  async Deribit(reading) {
    const label = "Deribit";
    const ticker = await cachedJson({
      url: "https://www.deribit.com/api/v2/public/ticker?instrument_name=XRP_USDC-PERPETUAL",
      label,
      reading,
      // A linear (USDC) perpetual: open_interest is in XRP, not dollars as on Deribit's inverse ones.
      schema: open({ result: open({ funding_8h: num(), open_interest: num({ minimum: 0 }), mark_price: num({ exclusiveMinimum: 0 }), timestamp: int() }) }),
      read: (b) => b.result,
    });
    const openInterestXrp = exact(ticker.open_interest);
    return perp({
      venue: label,
      instrument: "XRP_USDC-PERPETUAL",
      fundingRate: exact(ticker.funding_8h),
      fundingHours: 8,
      fundingBasis: "paid over the last 8 hours",
      openInterestXrp,
      openInterestUsd: wholeDollars(decimalMul(openInterestXrp, exact(ticker.mark_price))),
      usdFrom: "open interest × mark price",
      time: new Date(ticker.timestamp),
    });
  },
};

/** Socrata dataset gpe5-46if: Traders in Financial Futures, futures only. Weekly, public domain. */
const COT_URL = (() => {
  const url = new URL("https://publicreporting.cftc.gov/resource/gpe5-46if.json");
  url.search = new URLSearchParams({ $where: "market_and_exchange_names like '%XRP%'", $order: "report_date_as_yyyy_mm_dd DESC", $limit: "20" }).toString();
  return url.toString();
})();

const count = str({ pattern: "^-?\\d+$" });
// Older weeks are only skipped, not checked: one odd row there must not hide this week's.
const CotDates = arr(open({ report_date_as_yyyy_mm_dd: str({ pattern: "^\\d{4}-\\d{2}-\\d{2}" }) }));
const CotRows = compile(
  arr(
    open({
      market_and_exchange_names: str(),
      report_date_as_yyyy_mm_dd: str(),
      contract_units: str(),
      open_interest_all: count,
      // Socrata leaves out null fields: a market's first week has no change.
      change_in_open_interest_all: opt(count),
      dealer_positions_long_all: count,
      dealer_positions_short_all: count,
      asset_mgr_positions_long: count,
      asset_mgr_positions_short: count,
      lev_money_positions_long: count,
      lev_money_positions_short: count,
    }),
  ),
);

function fetchCot(reading: Reading): Promise<NonNullable<Derivatives["cot"]>> {
  return cachedJson({
    url: COT_URL,
    label: "CFTC",
    reading,
    freshMs: 3_600_000,
    schema: CotDates,
    read(all) {
      const reportDate = all[0]?.report_date_as_yyyy_mm_dd.slice(0, 10);
      if (!reportDate) throw new Error("CFTC lists no XRP market");
      const latest = CotRows.validate(all.filter((row) => row.report_date_as_yyyy_mm_dd.startsWith(reportDate)));
      if (!latest.ok) throw new Error("CFTC sent an unexpected answer");
      return {
        reportDate,
        rows: latest.value.map((row) => ({
          market: cleanText(row.market_and_exchange_names, 100) ?? "unnamed market",
          contractUnits: cleanText(row.contract_units, 60)?.replace(/^\((.*)\)$/, "$1") ?? "unknown units",
          openInterest: row.open_interest_all,
          openInterestChange: row.change_in_open_interest_all ?? null,
          dealers: { long: row.dealer_positions_long_all, short: row.dealer_positions_short_all },
          assetManagers: { long: row.asset_mgr_positions_long, short: row.asset_mgr_positions_short },
          leveragedFunds: { long: row.lev_money_positions_long, short: row.lev_money_positions_short },
        })),
      };
    },
  });
}

/** Funding and open interest of XRP perpetuals on each venue, and the CFTC's latest weekly positions in XRP futures. */
export async function readDerivatives(reading: Reading = {}): Promise<Derivatives> {
  const readAt = (reading.now ?? (() => new Date()))();
  const names = Object.keys(VENUES);
  const [cot, ...perps] = await Promise.allSettled([fetchCot(reading), ...names.map((name) => VENUES[name]!(reading))]);
  const failed = [cot!, ...perps].flatMap((result) => (result.status === "rejected" ? [(result.reason as Error).message] : []));
  return {
    readAt,
    perps: perps.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
    cot: cot!.status === "fulfilled" ? cot!.value : null,
    failed,
  };
}
