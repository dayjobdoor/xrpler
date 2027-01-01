import { arr, compile, num, obj, str, tuple } from "@earendil-works/pi-schema";
import { decimalAdd, decimalDiv } from "../decimal.ts";
import { get, named } from "../runtime.ts";
import { jstDate } from "./time.ts";
import { type Message, type Quote, type Settings, USD_TOKENS } from "./types.ts";
import { utcMinute } from "../text.ts";

// Yen values for a moment, from sources that need no key (each measured with curl on 2026-12-22). 国税庁's FAQ 2-7
// (virtual_currency_faq_03.pdf) points at "あなたが主として利用する暗号資産交換業者の取引相場", so XRP comes from a
// Japanese exchange's own trades; dollar amounts go through TTM (所得税基本通達 57の3-2).

/** Answers kept by URL, as promises so concurrent readers share one request; `undefined` means "not served". MUFG_QUEUE is in it too: the last request to that site; and COINGECKO_LIMITED after a 429. */
export type QuoteCache = Map<string, Promise<unknown>>;

/** A site said 429. CoinGecko is then not asked again with this cache; sync reports it once. */
export class RateLimited extends Error {
  readonly text: Message;
  constructor(label: string) {
    const text = { en: `${label} limits how often it is asked (429): the prices left are asked for on the next read.`, ja: `${label} への問い合わせが多すぎると断られました（429）。残りの値段は、次に読むときに調べます。` };
    super(text.en);
    this.text = text;
  }
}

/** A price that will exist but does not yet: to be asked for again, not a moment without a price. */
export class NotYetPublished extends Error {
  readonly text: Message;
  constructor(text: Message) {
    super(text.en);
    this.text = text;
  }
}

interface Candle {
  start: number;
  end: number;
  close: string;
}

interface Series {
  url: string;
  retrieved: string;
  candles: Candle[];
}

const DECIMAL = "^\\d+(\\.\\d+)?$";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replaceAll("-", "");

/** Runs `task` once per URL; later callers get the same promise. */
function once<T>(cache: QuoteCache, url: string, task: () => Promise<T>): Promise<T> {
  let promise = cache.get(url) as Promise<T> | undefined;
  if (!promise) {
    promise = task();
    cache.set(url, promise);
    // A failed request is not an answer: drop it so a later call can try again.
    promise.catch(() => cache.delete(url));
  }
  return promise;
}

async function readJson({ url, fetcher, label, notServed }: { url: string; fetcher: typeof fetch; label: string; notServed: number[] }): Promise<unknown | undefined> {
  const response = await get({ url, fetcher, timeoutMs: 20_000 }).catch(named(label));
  if (notServed.includes(response.status)) return undefined;
  if (response.status === 429) throw new RateLimited(label);
  if (!response.ok) throw new Error(`${label} answered ${response.status}`);
  return response.json().catch(named(label));
}

// bitbank: https://github.com/bitbankinc/bitbank-api-docs/blob/master/public-api.md#candlestick. 1min to 1hour take a
// UTC date (YYYYMMDD); a date it does not serve answers 404 with success 0.
/** The first UTC date bitbank serves xrp_jpy candles for (1hour read with curl, 2026-12-25: 20170524 answers success 0). */
const BITBANK_FIRST = Date.UTC(2017, 4, 25);
const BitbankCandles = compile(
  obj(
    {
      success: num(),
      data: obj({ candlestick: arr(obj({ type: str(), ohlcv: arr(tuple([str({ pattern: DECIMAL }), str(), str(), str({ pattern: DECIMAL }), str(), num()])) }, { open: true })) }, { open: true }),
    },
    { open: true },
  ),
);

function bitbank({ type, width, time, fetcher, now, cache }: { type: string; width: number; time: number; fetcher: typeof fetch; now: () => Date; cache: QuoteCache }): Promise<Series | undefined> {
  const url = `https://public.bitbank.cc/xrp_jpy/candlestick/${type}/${ymd(time)}`;
  return once(cache, url, async () => {
    const json = await readJson({ url, fetcher, label: "bitbank", notServed: [404] });
    if (json === undefined) return undefined;
    const answer = BitbankCandles.validate(json);
    if (!answer.ok) throw new Error("bitbank sent an unexpected answer");
    if (answer.value.success !== 1) return undefined;
    const candles = answer.value.data.candlestick.flatMap(({ ohlcv }) => ohlcv.map(([, , , close, , start]) => ({ start, end: start + width, close })));
    return { url, retrieved: now().toISOString(), candles };
  });
}

// GMO コイン: https://api.coin.z.com/docs/#klines. "日本時間朝6：00に新しい日付に切り替わります" (so a date starts at 21:00
// UTC the day before), and 1min to 1hour only from 20210415; 4hour takes a year. Not served: 404 with status 2.
/** GMO コイン's first XRP candle: the 4hour series of 2019 starts here, and 2018 answers status 2 (curl, 2026-12-25). */
const GMO_FIRST = Date.UTC(2019, 0, 30, 4);
const GmoCandles = compile(obj({ status: num(), data: arr(obj({ openTime: str({ pattern: "^\\d+$" }), close: str({ pattern: DECIMAL }) }, { open: true })) }, { open: true }));

function gmo({ interval, width, date, fetcher, now, cache }: { interval: string; width: number; date: string; fetcher: typeof fetch; now: () => Date; cache: QuoteCache }): Promise<Series | undefined> {
  const url = `https://api.coin.z.com/public/v1/klines?symbol=XRP&interval=${interval}&date=${date}`;
  return once(cache, url, async () => {
    const json = await readJson({ url, fetcher, label: "GMO コイン", notServed: [404] });
    if (json === undefined) return undefined;
    const answer = GmoCandles.validate(json);
    if (!answer.ok) throw new Error("GMO コイン sent an unexpected answer");
    if (answer.value.status !== 0) return undefined;
    const candles = answer.value.data.map(({ openTime, close }) => ({ start: Number(openTime), end: Number(openTime) + width, close }));
    return { url, retrieved: now().toISOString(), candles };
  });
}

// CoinGecko's keyless market_chart/range: a range of one day comes back hourly; older than 365 days answers 401 with
// error_code 10012. It has no JPY market of its own: an aggregate, used only where no Japanese exchange lists the asset.
const MarketChart = compile(obj({ prices: arr(tuple([num(), num()])) }, { open: true }));
const COINGECKO_IDS: Record<string, string> = { XAH: "xahau" };
/** How far back the keyless API serves: asking for older days only spends its 5 to 15 requests a minute on a 401. */
const COINGECKO_KEYLESS_DAYS = 365;
/** Set in the cache by a 429 from CoinGecko, so that the rest of the read does not ask it again. */
const COINGECKO_LIMITED = "coingecko:429";

async function coingecko({ id, time, fetcher, now, cache }: { id: string; time: number; fetcher: typeof fetch; now: () => Date; cache: QuoteCache }): Promise<Series | undefined> {
  const from = Math.floor(time / DAY) * DAY;
  if (from < now().getTime() - COINGECKO_KEYLESS_DAYS * DAY) return undefined;
  if (cache.has(COINGECKO_LIMITED)) throw new RateLimited("CoinGecko");
  const url = `https://api.coingecko.com/api/v3/coins/${id}/market_chart/range?vs_currency=jpy&from=${from / 1000}&to=${(from + DAY) / 1000}`;
  return once(cache, url, async () => {
    const json = await readJson({ url, fetcher, label: "CoinGecko", notServed: [401] }).catch((error: unknown) => {
      if (error instanceof RateLimited) cache.set(COINGECKO_LIMITED, Promise.resolve());
      throw error;
    });
    if (json === undefined) return undefined;
    const answer = MarketChart.validate(json);
    if (!answer.ok) throw new Error("CoinGecko sent an unexpected answer");
    // A snapshot stands for the hour after it; the last point of the day for the rest of the day.
    const points = answer.value.prices;
    const candles = points.map(([start, price], i) => ({ start, end: points[i + 1]?.[0] ?? from + DAY, close: decimalOf(price) }));
    return { url, retrieved: now().toISOString(), candles };
  });
}

/** A float as the API gave it, as a plain decimal string (JSON numbers can arrive in exponent form). */
function decimalOf(value: number): string {
  if (!Number.isFinite(value) || value < 0) throw new Error(`Not a price: ${value}`);
  return value.toFixed(12).replace(/\.?0+$/, "");
}

// USD_TOKENS are read at par, not at their own market prices: no Japanese exchange lists them, and TTM is what 57の3-2
// asks for dollars.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const UsdRate = compile(obj({ date: str({ pattern: "^\\d{8}$" }), tts: str({ pattern: DECIMAL }), ttb: str({ pattern: DECIMAL }) }));
// 所得税基本通達 57の3-2 (注)3(1): "当該日に為替相場がない場合には、同日前の最も近い日の為替相場による". The New Year
// holidays and a weekend leave at most six days without a rate.
const MAX_DAYS_BACK = 7;
const MUFG_QUEUE = "mufg:queue";

/**
 * 三菱UFJ銀行's TTS and TTB for a JST date, from 三菱UFJリサーチ&コンサルティング's page. On a day without rates the
 * page shows today's instead, so its "As of" date is checked. The site takes 20 seconds a page: one request at a time.
 */
function mufg({ date, fetcher, now, cache }: { date: string; fetcher: typeof fetch; now: () => Date; cache: QuoteCache }): Promise<{ url: string; retrieved: string; tts: string; ttb: string } | undefined> {
  const url = `https://www.murc-kawasesouba.jp/fx/past/index.php?id=${date.slice(2)}`;
  return once(cache, url, () => {
    const previous = cache.get(MUFG_QUEUE) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(async () => {
      const label = "三菱UFJリサーチ&コンサルティング";
      const response = await get({ url, fetcher, timeoutMs: 60_000 }).catch(named(label));
      if (!response.ok) throw new Error(`${label} answered ${response.status}`);
      // The page is Shift_JIS; only its ASCII (dates, codes, rates) is read, which any ASCII-compatible decoding keeps.
      const html = new TextDecoder("utf-8").decode(await response.arrayBuffer().catch(named(label)));
      return parseMufg({ html, url, retrieved: now().toISOString(), date });
    });
    cache.set(MUFG_QUEUE, task);
    return task;
  });
}

/** The USD row of a 三菱UFJ銀行 rate page, when the page is for `date` (YYYYMMDD) and the rates are published. */
export function parseMufg({ html, url, retrieved, date }: { html: string; url: string; retrieved: string; date: string }): { url: string; retrieved: string; tts: string; ttb: string } | undefined {
  const asOf = /As of ([A-Z][a-z]+) (\d{1,2}), (\d{4})/.exec(html);
  if (!asOf) throw new Error("三菱UFJリサーチ&コンサルティング sent a page without its date");
  const month = MONTHS.indexOf(asOf[1]!) + 1;
  const shown = `${asOf[3]}${String(month).padStart(2, "0")}${asOf[2]!.padStart(2, "0")}`;
  if (shown !== date) return undefined;
  const row = /<td[^>]*>USD<\/td>\s*<td[^>]*>\s*([^<]*?)\s*<\/td>\s*<td[^>]*>\s*([^<]*?)\s*<\/td>/.exec(html);
  if (!row) throw new Error("三菱UFJリサーチ&コンサルティング sent a page without a USD row");
  // "-" until the day's rates are published.
  if (row[1] === "-" || row[2] === "-") return undefined;
  const answer = UsdRate.validate({ date: shown, tts: row[1], ttb: row[2] });
  if (!answer.ok) throw new Error("三菱UFJリサーチ&コンサルティング sent an unexpected USD row");
  return { url, retrieved, tts: answer.value.tts, ttb: answer.value.ttb };
}

/** "20260315", as 三菱UFJ's pages and GMO's API name a day. */
const compact = (date: string): string => date.replaceAll("-", "");

function pick(series: Series | undefined, time: number): Candle | undefined {
  return series?.candles.find((candle) => candle.start <= time && time < candle.end);
}

/**
 * Yen for one unit of `asset` at `time`: XRP from bitbank's (or GMO コイン's) candle containing the moment, the finest
 * it serves for that date; RLUSD and USDC at 1 USD × 三菱UFJ銀行 TTM of that JST day; XAH from CoinGecko's hourly
 * series. Anything else, or a moment no source covers, is undefined. Throws NotYetPublished for a dollar rate of today
 * before it is out.
 */
export async function readQuote({
  asset,
  time,
  priceSource,
  fetcher = fetch,
  now = () => new Date(),
  cache,
}: {
  asset: string;
  /** ISO 8601. */
  time: string;
  priceSource: Settings["priceSource"];
  fetcher?: typeof fetch;
  now?: () => Date;
  cache: QuoteCache;
}): Promise<Quote | undefined> {
  const at = Date.parse(time);
  if (Number.isNaN(at)) throw new Error(`Not a time: ${JSON.stringify(time)}`);
  if (at > now().getTime()) return undefined;
  const context = { fetcher, now, cache };

  if (asset === "XRP") {
    if (at < (priceSource === "bitbank" ? BITBANK_FIRST : GMO_FIRST)) return undefined;
    const tries =
      priceSource === "bitbank"
        ? [
            { label: "bitbank XRP/JPY 1min candle close", load: () => bitbank({ type: "1min", width: MINUTE, time: at, ...context }) },
            { label: "bitbank XRP/JPY 1hour candle close", load: () => bitbank({ type: "1hour", width: HOUR, time: at, ...context }) },
          ]
        : [
            { label: "GMO コイン XRP 1min candle close", load: () => gmo({ interval: "1min", width: MINUTE, date: ymd(at + 3 * HOUR), ...context }) },
            { label: "GMO コイン XRP 1hour candle close", load: () => gmo({ interval: "1hour", width: HOUR, date: ymd(at + 3 * HOUR), ...context }) },
            {
              label: "GMO コイン XRP 4hour candle close",
              // Its years are UTC's, though its days start at 06:00 JST.
              load: () => gmo({ interval: "4hour", width: 4 * HOUR, date: ymd(at).slice(0, 4), ...context }),
            },
          ];
    for (const { label, load } of tries) {
      const series = await load();
      const candle = pick(series, at);
      if (series && candle) return { asset, time, yen: candle.close, source: `${label} (${utcMinute(candle.start)})`, url: series.url, retrieved: series.retrieved };
    }
    return undefined;
  }

  const token = USD_TOKENS.get(asset);
  if (token) {
    const day = jstDate(at);
    for (let back = 0; back < MAX_DAYS_BACK; back++) {
      const date = jstDate(at - back * DAY);
      const rate = await mufg({ date: compact(date), ...context });
      // Today's rates not yet published is not a day without rates.
      if (!rate && date === jstDate(now().getTime())) {
        throw new NotYetPublished({
          en: `三菱UFJ銀行's dollar rate (TTM) for today, ${date}, is not out yet. It is read again later; on a day without rates, that is from tomorrow on, with the nearest earlier day's.`,
          ja: `今日（${date}）の三菱UFJ銀行の米ドルの相場（TTM）がまだ出ていません。あとで読み直します。相場のない日なら、明日以降に、その前のいちばん近い日の相場を使います。`,
        });
      }
      if (!rate) continue;
      const ttm = decimalDiv(decimalAdd(rate.tts, rate.ttb), "2", 4);
      const note = date === day ? "" : `, the nearest earlier day with rates for ${day}`;
      return {
        asset,
        time,
        yen: ttm,
        source: `三菱UFJ銀行 TTM (USD, ${date}${note}); 1 ${token} = 1 USD assumed`,
        url: rate.url,
        retrieved: rate.retrieved,
      };
    }
    return undefined;
  }

  const id = COINGECKO_IDS[asset];
  if (id) {
    const series = await coingecko({ id, time: at, ...context });
    const candle = pick(series, at);
    if (series && candle) return { asset, time, yen: candle.close, source: `CoinGecko ${asset}/JPY hourly snapshot (${utcMinute(candle.start)})`, url: series.url, retrieved: series.retrieved };
  }
  return undefined;
}
