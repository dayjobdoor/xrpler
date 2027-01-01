import type { NetworkReport } from "../extensions/network/amendments.ts";
import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import market from "../extensions/market.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import { formatPrices } from "../extensions/market.ts";
import { type PriceReport, readPrices } from "../extensions/market/report.ts";
import { fetchNews, formatAge, parseRss } from "../extensions/market/news.ts";
import { renderPricePanel, sparkline } from "../extensions/market/panel.ts";
import { fetchChart, fetchQuotes, formatQuote, tradingViewLinks } from "../extensions/market/price.ts";
import type { BookView } from "../extensions/defi/book.ts";
import { formatComparison } from "../extensions/market/venue-tools.ts";
import { renderComparison } from "../extensions/market/venue-render.ts";
import { compareVenues, fetchExchangeQuotes } from "../extensions/market/venues.ts";
import { ansi, plain } from "./theme.ts";

const live = process.env.XRPLER_LIVE === "1";

describe("news", () => {
  test("reads RSS items, decodes entities and CDATA, drops Google's ' - Source' suffix and bad links", () => {
    const xml = `<rss><channel>
      <item><title>Ripple &amp; XRPL: a &quot;fix&quot; - Cryptonews</title><link>https://news.google.com/a</link>
        <pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate><source url="https://cryptonews.net">Cryptonews</source></item>
      <item><title><![CDATA[Xahau <hooks> update]]></title><link>https://example.com/b</link></item>
      <item><title>No link</title><link>javascript:alert(1)</link></item>
    </channel></rss>`;
    const items = parseRss(xml);
    expect(items.map((i) => i.title)).toEqual(['Ripple & XRPL: a "fix"', "Xahau <hooks> update"]);
    expect(items[0]!.source).toBe("Cryptonews");
    expect(items[0]!.published?.toISOString()).toBe("2026-12-21T10:00:00.000Z");
    expect(formatAge(items[0]!.published, new Date("2026-12-21T13:00:00Z"))).toBe("3h");
  });
});

describe("price", () => {
  test("maps CoinGecko's answer to quotes and rejects an unexpected shape", async () => {
    const answering = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
    const quotes = await fetchQuotes({
      assets: ["XRP", "XAH"],
      fiats: ["usd"],
      cache: new Map(),
      fetcher: answering({ ripple: { usd: 0.75, usd_24h_change: -4.5, usd_24h_vol: 1657952297.83 }, xahau: { usd: 0.0304 } }),
    });
    expect(quotes.quotes.map(formatQuote)).toEqual(["XRP 0.7500 USD (-4.50% 24h), 24h volume 1,657,952,298 USD", "XAH 0.0304 USD"]);
    await expect(fetchQuotes({ assets: ["XRP"], fiats: ["usd"], cache: new Map(), fetcher: answering({ ripple: { usd: "0.75" } }) })).rejects.toThrow("unexpected");
  });

  test("keeps an answer for a minute and stands it in for a rate limit, which is otherwise a plain message", async () => {
    const t0 = new Date("2026-12-22T00:00:00Z");
    let calls = 0;
    const cache = new Map();
    const counting = (response: () => Response) =>
      (async () => {
        calls++;
        return response();
      }) as unknown as typeof fetch;
    const first = await fetchQuotes({ assets: ["XAH"], fiats: ["eur"], now: () => t0, cache, fetcher: counting(() => Response.json({ xahau: { eur: 0.03 } })) });

    const limited = counting(() => new Response("", { status: 429 }));
    expect(await fetchQuotes({ assets: ["XAH"], fiats: ["eur"], now: () => new Date(t0.getTime() + 30_000), cache, fetcher: limited })).toBe(first);
    expect(calls).toBe(1);
    expect(await fetchQuotes({ assets: ["XAH"], fiats: ["eur"], now: () => new Date(t0.getTime() + 90_000), cache, fetcher: limited })).toBe(first);
    expect(calls).toBe(2);
    await expect(fetchQuotes({ assets: ["XAH"], fiats: ["jpy", "eur"], cache, fetcher: limited })).rejects.toThrow("rate limit: try again in a minute");
  });

  test("exchanges: Bitstamp quotes USD and EUR, bitbank JPY with its change worked out from the price 24h ago", async () => {
    // Bodies as the two APIs answered on 2026-12-22, shortened.
    const bodies: Record<string, unknown> = {
      "https://www.bitstamp.net/api/v2/ticker/xrpusd/": { last: "0.75277", bid: "0.75248", ask: "0.75249", volume: "14284368.4", percent_change_24: "-2.77" },
      "https://www.bitstamp.net/api/v2/ticker/xrpeur/": { last: "0.70344", bid: "0.70342", ask: "0.70343", volume: "2814939.9", percent_change_24: "" },
      "https://public.bitbank.cc/xrp_jpy/ticker": { success: 1, data: { sell: "121.907", buy: "121.906", last: "121.946", open: "125.099", vol: "4368043.4", timestamp: 1797899148907 } },
    };
    const asked: string[] = [];
    const fetcher = (async (url: URL) => {
      asked.push(url.toString());
      const body = bodies[url.toString()];
      return body ? Response.json(body) : new Response("", { status: 503 });
    }) as unknown as typeof fetch;
    const report = await readPrices({ assets: ["XRP", "XAH"], fiats: ["usd", "jpy", "eur"], amm: false, fetcher, cache: new Map() });
    expect(formatPrices(report).split("\n").slice(0, 5)).toEqual([
      "CoinGecko answered 503",
      "XRP 0.7528 USD (-2.77% 24h) · via Bitstamp",
      "XRP 0.7034 EUR · via Bitstamp",
      "XRP 121.95 JPY (-2.52% 24h) · via bitbank",
      expect.stringContaining("TradingView"),
    ]);

    asked.length = 0;
    const xahOnly = await readPrices({ assets: ["XAH"], fiats: ["usd", "jpy"], amm: false, fetcher, cache: new Map() });
    expect(xahOnly.exchanges.bitstamp).toEqual({ status: "skipped", reason: "no such market there" });
    expect(asked.map((url) => new URL(url).host)).toEqual(["api.coingecko.com"]);
  });

  test("XAH alone does not read the XRP/RLUSD pool, and an aborted read stops", async () => {
    const fetcher = (async () => Response.json({ xahau: { usd: 0.05 } })) as unknown as typeof fetch;
    const xah = await readPrices({ assets: ["XAH"], fiats: ["usd"], amm: true, fetcher, cache: new Map() });
    expect(xah.amm).toEqual({ status: "skipped", reason: "not asked" });
    const stop = new AbortController();
    stop.abort();
    const aborted = (async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as unknown as typeof fetch;
    await expect(readPrices({ assets: ["XAH"], fiats: ["usd"], amm: false, fetcher: aborted, cache: new Map(), signal: stop.signal })).rejects.toThrow("aborted");
  });

  test("a chart kept for its five minutes is not called rate-limited; one kept longer is", async () => {
    const prices = Array.from({ length: 3 }, (_, i) => [Date.parse("2026-12-22T00:00:00Z") + i * 300_000, 0.75]);
    const fetcher = (async (url: URL) => Response.json(url.pathname.endsWith("market_chart") ? { prices } : { ripple: { usd: 0.75 } })) as unknown as typeof fetch;
    const report = await readPrices({ assets: ["XRP"], fiats: ["usd"], amm: false, chart: true, fetcher, cache: new Map() });
    const aged = (minutes: number) => {
      if (report.chart.status !== "fulfilled") throw new Error("no chart");
      const chart = { ...report.chart, value: { ...report.chart.value, readAt: new Date(Date.now() - minutes * 60_000 - 1000) } };
      return formatPrices({ ...report, chart }).split("\n").find((line) => line.includes("24h ") && line.includes("low"))!;
    };
    expect(aged(4)).not.toContain("rate-limited");
    expect(aged(6)).toContain("(rate-limited: as of 6 min ago)");
  });

  test("CoinGecko: a null 24h change is no change shown; an answer without an asked asset is a failure, named", async () => {
    const answering = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
    const { quotes } = await fetchQuotes({ assets: ["XRP"], fiats: ["usd"], cache: new Map(), fetcher: answering({ ripple: { usd: 0.75, usd_24h_change: null } }) });
    expect(quotes).toEqual([{ asset: "XRP", fiat: "usd", price: 0.75, change24hPercent: undefined }]);
    await expect(fetchQuotes({ assets: ["XRP", "XAH"], fiats: ["usd"], cache: new Map(), fetcher: answering({ ripple: { usd: 0.75 } }) })).rejects.toThrow("CoinGecko sent no price for XAH");
    await expect(fetchQuotes({ assets: ["XRP"], fiats: ["usd"], cache: new Map(), fetcher: answering({}) })).rejects.toThrow("CoinGecko sent no price for XRP");
  });

  test("an exchange answer without a usable price is refused, not shown as 0 or NaN", async () => {
    const answering = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
    for (const last of ["0.00000", "n/a"]) {
      await expect(fetchExchangeQuotes({ exchange: "bitstamp", fiats: ["usd"], cache: new Map(), fetcher: answering({ last, bid: "1", ask: "1", volume: "1", percent_change_24: "" }) })).rejects.toThrow("Bitstamp sent an unexpected answer");
    }
    await expect(fetchExchangeQuotes({ exchange: "bitbank", fiats: ["jpy"], cache: new Map(), fetcher: answering({ success: 0, data: { code: 10000 } }) })).rejects.toThrow("bitbank sent an unexpected answer");
  });

  // One read for every source: CoinGecko's keyless limit is small, and all live tests share it.
  test.skipIf(!live)("live: Bitstamp, bitbank and the XRP/RLUSD AMM pool quote XRP near CoinGecko", async () => {
    const report = await readPrices({ assets: ["XRP"], fiats: ["usd", "jpy", "eur"], amm: true });
    if (report.quotes.status !== "fulfilled") throw report.quotes.reason;
    if (report.amm.status !== "fulfilled") throw new Error(`AMM: ${JSON.stringify(report.amm)}`);
    const market = new Map(report.quotes.value.quotes.map((quote) => [quote.fiat, quote.price]));
    const traded = Object.values(report.exchanges).flatMap((result) => (result.status === "fulfilled" ? result.value.quotes : []));
    expect(traded.map((quote) => quote.fiat)).toEqual(["usd", "eur", "jpy"]);
    for (const quote of traded) expect(Math.abs(quote.price / market.get(quote.fiat)! - 1)).toBeLessThan(0.05);
    expect(report.amm.value.ledgerIndex).toBeGreaterThan(0);
    expect(Math.abs(report.amm.value.price / market.get("usd")! - 1), "AMM pool against CoinGecko").toBeLessThan(0.05);
  });

  test("CoinGecko's market_chart becomes a series, and a wrong shape is refused", async () => {
    const chart = await fetchChart({
      asset: "XAH",
      fiat: "eur",
      cache: new Map(),
      fetcher: (async () => Response.json({ prices: [[1797792600000, 0.03], [1797792900000, 0.031], [1797793200000, 0.029]] })) as unknown as typeof fetch,
    });
    expect([chart.points, chart.from.toISOString(), chart.source]).toEqual([
      [0.03, 0.031, 0.029],
      "2026-12-20T18:50:00.000Z",
      "https://api.coingecko.com/api/v3/coins/xahau/market_chart?vs_currency=eur&days=1",
    ]);
    await expect(
      fetchChart({ asset: "XAH", fiat: "jpy", cache: new Map(), fetcher: (async () => Response.json({ prices: [[1, "x"]] })) as unknown as typeof fetch }),
    ).rejects.toThrow("unexpected chart");
  });

  test("TradingView links only pairs whose symbol page exists", () => {
    expect(tradingViewLinks({ assets: ["XRP", "XAH"], fiats: ["jpy", "usd"] }).map((l) => l.symbol)).toEqual(["XRPJPY", "XAHUSD"]);
    expect(tradingViewLinks({ assets: ["XRP"], fiats: ["usd"] })[0]!.technicals).toBe("https://www.tradingview.com/symbols/XRPUSD/technicals/");
  });

  test.skipIf(!live)("live: a 24h XRP chart has 5-minute points", async () => {
    const chart = await fetchChart({ asset: "XRP", fiat: "usd" });
    expect(chart.points.length).toBeGreaterThan(200);
    expect(chart.to.getTime() - chart.from.getTime()).toBeGreaterThan(20 * 3_600_000);
  });
});

describe("XRP across markets", () => {
  // What each exchange answered on 2026-12-22, cut to the fields read and a few that could be mistaken for them.
  const ANSWERS: Record<string, unknown> = {
    "api.kraken.com": { error: [], result: { XXRPZUSD: { a: ["0.74960000", "1400", "1400.000"], b: ["0.74955000", "2331", "2331.000"], c: ["0.74960000", "126.18"], v: ["679524.4", "24457482.4"], o: "0.75125" } } },
    "api.exchange.coinbase.com": { ask: "0.7496", bid: "0.7495", volume: "54488247.1", price: "0.7497", size: "0.000014", rfq_volume: "941469.0" },
    "www.bitstamp.net": { last: "0.74950", bid: "0.74940", ask: "0.74960", volume: "14284368.4", percent_change_24: "-2.50", open: "0.75361", open_24: "0.77418" },
    "api-pub.bitfinex.com": [["tXRPUSD", 0.75045, 74440.4, 0.75084, 117041.4, -0.0188, -0.02441558, 0.7512, 745150.7, 0.77317, 0.7446, 1495216644000]],
    "api.gemini.com": { bid: "0.7495300", ask: "0.7501900", last: "0.7501900", volume: { USD: "297575.5", XRP: "396666.9", timestamp: 1797902580000 } },
    "api.crypto.com": { code: 0, result: { data: [{ i: "XRP_USD", h: "0.7725", l: "0.7431", a: "0.7497", v: "5192496.7", vv: "3924124.79", c: "-0.0236", b: "0.7498", k: "0.7499" }] } },
    "api.bitvavo.com": { market: "XRP-EUR", open: "0.717624", last: "0.700863", bid: "0.701032", ask: "0.701033", volume: "25026085.0", volumeQuote: "17670324.7" },
    "www.okx.com": { code: "0", data: [{ last: "0.701", askPx: "0.7014", bidPx: "0.7012", open24h: "0.7173", volCcy24h: "276653.7", vol24h: "391737.7" }] },
    "api.binance.com": { priceChangePercent: "-2.192", lastPrice: "121.38000000", bidPrice: "121.36000000", askPrice: "121.39000000", volume: "3109711.0", quoteVolume: "380908539.6" },
    "public.bitbank.cc": { success: 1, data: { sell: "121.394", buy: "121.393", open: "124.000", last: "121.394", vol: "4232131.2" } },
    "api.coin.z.com": { status: 0, data: [{ ask: "121.275", bid: "121.274", last: "121.275", symbol: "XRP", volume: "3591903" }] },
    "api.bitflyer.com": { product_code: "XRP_JPY", best_bid: 121.23, best_ask: 121.38, ltp: 121.39, volume: 890383.9, volume_by_product: 890383.9 },
    "api-cloud.bittrade.co.jp": { status: "ok", tick: { open: 124.215, close: 121.798, amount: 112182.2, vol: 13845131.2, bid: [121.292, 329.43], ask: [121.334, 75.9] } },
  };
  const answering = (down: string[] = []) =>
    (async (url: URL) => (down.includes(url.host) ? new Response("", { status: 503 }) : Response.json(ANSWERS[url.host]))) as unknown as typeof fetch;
  const book = { ledgerIndex: 109151530, rpc: "https://xrplcluster.com/", bestBid: 0.74999, bestAsk: 0.7505, amm: { status: "pool", spotPrice: 0.7518, tradingFeePercent: 0.5 } } as unknown as BookView;
  const readLedger = async () => book;

  test("reads each exchange's own shape: which field is bid, ask, XRP volume and the 24h change", async () => {
    const { markets } = await compareVenues({ fiats: ["usd", "jpy", "eur"], fetcher: answering(), cache: new Map(), readLedger });
    const [usd, jpy, eur] = markets.map((m) => Object.fromEntries(m.venues.map((v) => [v.name, [v.bid, v.ask, v.volume24hXrp, v.change24hPercent === null ? null : Number(v.change24hPercent.toFixed(2))]])));
    expect(usd).toEqual({
      Kraken: [0.74955, 0.7496, 24457482.4, null],
      Coinbase: [0.7495, 0.7496, 54488247.1, null],
      Bitstamp: [0.7494, 0.7496, 14284368.4, -2.5],
      Bitfinex: [0.75045, 0.75084, 745150.7, -2.44],
      Gemini: [0.74953, 0.75019, 396666.9, null],
      "Crypto.com": [0.7498, 0.7499, 5192496.7, -2.36],
      "XRPL order book": [0.74999, 0.7505, null, null],
      "XRPL AMM": [0.7518 * 0.995, 0.7518 / 0.995, null, null],
    });
    expect(jpy).toEqual({
      bitbank: [121.393, 121.394, 4232131.2, -2.1],
      "GMO Coin": [121.274, 121.275, 3591903, null],
      bitFlyer: [121.23, 121.38, 890383.9, null],
      BitTrade: [121.292, 121.334, 112182.2, -1.95],
      Binance: [121.36, 121.39, 3109711, -2.19],
    });
    expect(eur).toMatchObject({ Bitvavo: [0.701032, 0.701033, 25026085, -2.34], OKX: [0.7012, 0.7014, 391737.7, -2.27] });
  });

  test("ranks by bid, finds the lowest ask and the median, and names whoever did not answer", async () => {
    const [market] = (await compareVenues({ fiats: ["jpy"], fetcher: answering(["api.bitflyer.com"]), cache: new Map(), readLedger })).markets;
    expect(market!.venues.map((v) => v.name)).toEqual(["bitbank", "Binance", "BitTrade", "GMO Coin"]);
    expect([market!.current!.bestBid, market!.current!.bestAsk, market!.failed]).toEqual(["bitbank", "GMO Coin", ["bitFlyer answered 503"]]);
    // Middles 121.2745, 121.313, 121.375, 121.3935: the median is between the two in the middle.
    expect(market!.current!.median).toBeCloseTo(121.344, 6);
    expect(market!.venues[0]!.fromMedianPercent).toBeCloseTo((121.3935 / 121.344 - 1) * 100, 6);
  });

  test("an old answer standing in for a rate limit is labelled and kept out of the median and the best prices", async () => {
    const cache = new Map();
    const t0 = new Date("2026-12-22T00:00:00Z");
    const t3 = new Date("2026-12-22T03:00:00Z");
    const limited = (hosts?: string[]) =>
      (async (url: URL) => (!hosts || hosts.includes(url.host) ? new Response("", { status: 429 }) : Response.json(ANSWERS[url.host]))) as unknown as typeof fetch;
    await compareVenues({ fiats: ["jpy"], fetcher: answering(), cache, now: () => t0, readLedger });

    // bitbank has the highest bid and GMO Coin the lowest ask when all are fresh.
    const view = await compareVenues({ fiats: ["jpy"], fetcher: limited(["public.bitbank.cc", "api.coin.z.com"]), cache, now: () => t3, readLedger });
    const [market] = view.markets;
    expect(market!.venues.map((v) => [v.name, v.readAt.toISOString()])).toEqual([
      ["Binance", t3.toISOString()],
      ["BitTrade", t3.toISOString()],
      ["bitFlyer", t3.toISOString()],
      ["bitbank", t0.toISOString()],
      ["GMO Coin", t0.toISOString()],
    ]);
    expect([market!.current!.bestBid, market!.current!.bestAsk]).toEqual(["Binance", "BitTrade"]);
    expect(market!.current!.median).toBeCloseTo((121.292 + 121.334) / 2, 6);
    expect(market!.venues.map((v) => v.fromMedianPercent === null)).toEqual([false, false, false, true, true]);
    const text = formatComparison(view);
    expect(text).toMatch(/- bitbank: bid 121\.393.*\(rate-limited: as of 180 min ago\)/);
    expect(text.match(/rate-limited: as of/g)).toHaveLength(2);
    const theme = plain;
    const lines = renderComparison({ theme, width: 80, view });
    expect(lines.filter((line) => line.includes("180 min ago"))).toHaveLength(2);
    expect(lines.every((line) => visibleWidth(line) <= 80)).toBe(true);

    const allOld = await compareVenues({ fiats: ["jpy"], fetcher: limited(), cache: new Map([...cache].map(([key, value]) => [key, { ...value, readAt: t0 }])), now: () => t3, readLedger });
    expect(allOld.markets[0]).toMatchObject({ current: null });
    expect(formatComparison(allOld)).toContain("XRP/JPY: no current answer");
  });

  test("a timeout names the exchange once, and the caller's own abort passes through", async () => {
    const failing = (error: Error) =>
      (async (url: URL) => (url.host === "api.bitflyer.com" ? Promise.reject(error) : answering(["public.bitbank.cc"])(url))) as unknown as typeof fetch;
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    const [market] = (await compareVenues({ fiats: ["jpy"], fetcher: failing(timeout), cache: new Map(), readLedger })).markets;
    expect(market!.failed).toEqual(["bitbank answered 503", "bitFlyer: The operation timed out."]);
    const stalled = (async () => ({ ok: true, status: 200, json: () => Promise.reject(timeout) })) as unknown as typeof fetch;
    await expect(fetchExchangeQuotes({ exchange: "bitbank", fiats: ["jpy"], fetcher: stalled, cache: new Map() })).rejects.toThrow("bitbank: The operation timed out.");
    const abort = new DOMException("The operation was aborted.", "AbortError");
    await expect(fetchExchangeQuotes({ exchange: "bitflyer", fiats: ["jpy"], fetcher: failing(abort), cache: new Map() })).rejects.toBe(abort);
  });

  test("an aborted comparison stops instead of reporting every venue as failed", async () => {
    const stop = new AbortController();
    stop.abort();
    const aborted = (async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as unknown as typeof fetch;
    await expect(compareVenues({ fiats: ["jpy"], fetcher: aborted, cache: new Map(), readLedger, signal: stop.signal })).rejects.toThrow("aborted");
  });

  test("the ledger is read only for dollars, and its failure leaves the exchanges", async () => {
    let reads = 0;
    const failing = async () => (reads++, Promise.reject(new Error("node down")));
    const eur = await compareVenues({ fiats: ["eur"], fetcher: answering(), cache: new Map(), readLedger: failing });
    expect([reads, eur.ledger]).toEqual([0, null]);
    const usd = await compareVenues({ fiats: ["usd"], fetcher: answering(), cache: new Map(), readLedger: failing });
    expect([usd.markets[0]!.venues.length, usd.markets[0]!.failed]).toEqual([6, ["XRPL: node down"]]);
  });

  test("the panel fits, and text says that RLUSD is not a dollar and fees are left out", async () => {
    const view = await compareVenues({ fiats: ["usd", "jpy", "eur"], fetcher: answering(["www.okx.com"]), cache: new Map(), readLedger });
    const theme = plain;
    for (const width of [80, 120]) {
      const lines = renderComparison({ theme, width, view });
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(lines.some((line) => line.includes("not read: OKX answered 503"))).toBe(true);
    }
    const text = formatComparison(view);
    expect(text).toContain("can differ from a dollar");
    expect(text).toContain("a gap here is not a profit");
  });

  test.skipIf(!live)("live: every venue answers within 2% of its currency's median", async () => {
    const { markets, ledger } = await compareVenues({ fiats: ["usd", "jpy", "eur"], cache: new Map() });
    expect(markets.map((m) => [m.fiat, m.venues.length + m.failed.length])).toEqual([["usd", 8], ["jpy", 5], ["eur", 6]]);
    // One venue being down or rate-limited is not a fault here.
    expect(markets.flatMap((m) => m.failed).length).toBeLessThanOrEqual(1);
    for (const venue of markets.flatMap((m) => m.venues)) expect([venue.name, Math.abs(venue.fromMedianPercent!) < 2]).toEqual([venue.name, true]);
    expect(ledger!.ledgerIndex).toBeGreaterThan(0);
  });
});

describe("price panel", () => {
  test("a sparkline keeps the series' shape in at most the width given", () => {
    expect(sparkline([1, 2, 3, 4, 5, 6, 7, 8], 8)).toBe("▁▂▃▄▅▆▇█");
    expect(sparkline([1, 2, 3, 4, 5, 6, 7, 8], 4)).toBe("▁▃▆█");
    expect(sparkline([5, 5, 5], 10)).toBe("▄▄▄");
    expect(sparkline([1, 2], 0)).toBe("");
  });

  test("lines up every source and fits 80 and 120 columns", () => {
    const readAt = new Date("2026-12-22T09:30:00Z");
    const report: PriceReport = {
      quotes: { status: "fulfilled", value: { readAt, quotes: [{ asset: "XRP", fiat: "usd", price: 0.7506, change24hPercent: -4.93 }, { asset: "XRP", fiat: "jpy", price: 1121.3, change24hPercent: 0.5 }] } },
      exchanges: {
        bitstamp: { status: "rejected", reason: new Error("Bitstamp answered 503") },
        bitbank: { status: "fulfilled", value: { readAt, quotes: [{ asset: "XRP", fiat: "jpy", price: 121.946, change24hPercent: -2.52 }] } },
      },
      amm: { status: "rejected", reason: new Error("amm_info sent an unexpected answer") },
      chart: { status: "fulfilled", value: { asset: "XRP", fiat: "usd", points: Array.from({ length: 288 }, (_, i) => 0.75 + Math.sin(i / 20) / 50), from: readAt, to: readAt, readAt, source: "x" } },
      tradingView: tradingViewLinks({ assets: ["XRP"], fiats: ["usd"] }),
    };
    const theme = ansi;
    for (const width of [80, 120]) expect(renderPricePanel({ theme, width, report, now: readAt }).every((line) => visibleWidth(line) <= width)).toBe(true);
    const lines = renderPricePanel({ theme: plain, width: 80, report, now: readAt }).map((line) => line.replace(/^│ | *│$/g, ""));
    expect(lines.slice(1, 3)).toEqual(["XRP    0.7506 USD   ▼ 4.93%  CoinGecko", "XRP  1,121.30 JPY   ▲ 0.50%  CoinGecko"]);
    expect(lines[3]).toBe("XRP    121.95 JPY   ▼ 2.52%  bitbank");
    expect(lines).toContain("Bitstamp answered 503");
    expect(formatPrices(report)).toContain("\nBitstamp answered 503\n");
    expect(lines.some((line) => line.startsWith("XRP/USD 24h  ") && line.includes("low 0.7300  high 0.7700"))).toBe(true);
    expect(lines).toContain("XRPL AMM: amm_info sent an unexpected answer");
    // Answers reused across a rate limit, three hours on.
    const later = renderPricePanel({ theme: plain, width: 80, report, now: new Date("2026-12-22T12:30:00Z") });
    expect(later[3]!).toContain("121.95 JPY   ▼ 2.52%  bitbank · 180 min ago");
    expect(later.some((line) => line.startsWith("│ XRP/USD 24h · 180 min ago  "))).toBe(true);
  });
});

describe("news sources", () => {
  const rss = (items: { title: string; link: string; date: string }[]) =>
    `<rss><channel>${items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${i.date}</pubDate></item>`).join("")}</channel></rss>`;

  test("CoinPost: its own feed filtered to XRP articles, plus Google's index of the site, without duplicates", async () => {
    const fetcher = (async (url: URL) => {
      if (url.hostname === "coinpost.jp") {
        return new Response(
          rss([
            { title: "リップル社、新サービス", link: "https://coinpost.jp/?p=2", date: "Mon, 21 Dec 2026 10:00:00 +0900" },
            { title: "ビットコイン週報", link: "https://coinpost.jp/?p=3", date: "Mon, 21 Dec 2026 09:00:00 +0900" },
          ]),
        );
      }
      return new Response(
        rss([
          { title: "リップル社、新サービス - CoinPost", link: "https://news.google.com/a", date: "Mon, 21 Dec 2026 01:00:00 GMT" },
          { title: "XRPレジャーの量子対策 - CoinPost", link: "https://news.google.com/b", date: "Thu, 17 Dec 2026 13:00:00 GMT" },
        ]).replace(/<\/item>/g, "<source>CoinPost</source></item>"),
      );
    }) as unknown as typeof fetch;

    const { headlines } = await fetchNews({ source: "coinpost", fetcher });
    expect(headlines.map((h) => [h.title, h.source])).toEqual([
      ["リップル社、新サービス", "CoinPost"],
      ["XRPレジャーの量子対策", "CoinPost"],
    ]);
    expect(headlines[0]!.url).toBe("https://coinpost.jp/?p=2");
  });

  test("media: titles on the topic, each under its outlet's name, and the outlets that did not answer", async () => {
    const feeds: Record<string, Response> = {
      "crypto.news": new Response(rss([
        { title: "XRP Ledger &#8216;hooks&#8217; land", link: "https://crypto.news/a", date: "Mon, 21 Dec 2026 10:00:00 +0000" },
        { title: "Bitcoin weekly", link: "https://crypto.news/b", date: "Mon, 21 Dec 2026 11:00:00 +0000" },
      ])),
      "dev.to": new Response(rss([])),
      "decrypt.co": new Response(rss([{ title: "Ripple wins licence", link: "https://decrypt.co/c", date: "Mon, 21 Dec 2026 12:00:00 +0000" }])),
    };
    const fetcher = (async (url: URL) => feeds[url.hostname] ?? new Response("", { status: 503 })) as unknown as typeof fetch;
    const news = await fetchNews({ source: "media", lang: "en", fetcher });
    expect(news.headlines.map((h) => [h.title, h.source])).toEqual([
      ["Ripple wins licence", "Decrypt"],
      ["XRP Ledger ‘hooks’ land", "crypto.news"],
    ]);
    expect(news.failed).toEqual(["The Block answered 503"]);
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    await expect(fetchNews({ source: "media", lang: "ja", fetcher: down })).rejects.toThrow("CoinPost answered 503; 新しい経済 answered 503");
  });

  test("a feed that times out or cannot be reached is named", async () => {
    const fetcher = (async (url: URL) => {
      if (url.hostname === "decrypt.co") throw new DOMException("The operation timed out.", "TimeoutError");
      if (url.hostname === "dev.to") throw new Error("fetch failed");
      return url.hostname === "crypto.news" ? new Response(rss([])) : new Response("", { status: 503 });
    }) as unknown as typeof fetch;
    const { failed } = await fetchNews({ source: "media", lang: "en", fetcher });
    expect(failed).toEqual(["The Block answered 503", "Decrypt: The operation timed out.", "RippleX: fetch failed"]);
    const stalled = (async () => ({ ok: true, status: 200, text: () => Promise.reject(new Error("socket closed")) })) as unknown as typeof fetch;
    await expect(fetchNews({ source: "google", fetcher: stalled })).rejects.toThrow("Google News: socket closed");
  });

  test("a page that is not a feed counts as a failed source, named", async () => {
    const consent = (async () => new Response("<!doctype html><html><body>Before you continue</body></html>")) as unknown as typeof fetch;
    await expect(fetchNews({ source: "google", fetcher: consent })).rejects.toThrow("Google News did not send a feed");
  });

  // Trimmed from the real answers of 2026-12-23.
  const sidebar = `- group: Blog
  items:
    - group: '2026'
      items:
        - page: 2026/clio-2.9.0.md
        - page: 2026/xrpld-3.5.0.md
        - page: 2026/undated.md`;
  const post = (date: string, title: string) => `---\ncategory: 2026\ndate: "${date}"\nseo:\n    title: ${title}\n---\n# ${title}\n\nVersion …`;
  const release = (tag: string, published: string, extra: Record<string, unknown> = {}) => ({
    tag_name: tag,
    name: tag,
    draft: false,
    prerelease: false,
    published_at: published,
    html_url: `https://github.com/XRPLF/xrpld/releases/tag/${tag}`,
    ...extra,
  });
  const statusAtom = `<?xml version="1.0" encoding="UTF-8"?><feed xml:lang="en-US" xmlns="http://www.w3.org/2005/Atom">
    <link rel="alternate" type="text/html" href="https://status.xrpl-labs.com"/><title>Xaman XRPL Labs Status - Incident History</title>
    <entry><id>tag:status.xrpl-labs.com,2005:Incident/31905776</id><published>2026-11-12T03:21:21+01:00</published><updated>2026-11-12T03:57:24+01:00</updated>
    <link rel="alternate" type="text/html" href="https://status.xrpl-labs.com/incidents/n3w5wmtvlq7z"/><title>Partial Payload creation &amp; xApp outage</title></entry></feed>`;
  const officialAnswers = (url: string, github: () => Response): Response => {
    if (url.endsWith("/blog/sidebars.yaml")) return new Response(sidebar);
    if (url.endsWith("/clio-2.9.0.md")) return new Response(post("2026-12-15", "Introducing Clio version 2.9.0"));
    if (url.endsWith("/xrpld-3.5.0.md")) return new Response(post("2026-12-04", "Introducing XRP Ledger version 3.5.0"));
    if (url.endsWith("/undated.md")) return new Response("---\ncategory: 2026\n---\n# No date");
    if (url.startsWith("https://status.xrpl-labs.com/")) return new Response(statusAtom);
    if (url === "https://registry.npmjs.org/xrpl") {
      return Response.json({
        versions: { "4.2.5": {}, "4.2.4": { deprecated: "Compromised" }, "6.0.0": {}, "6.0.0-beta.1": {} },
        // Withdrawn versions stay in `time`.
        time: { created: "2015-01-01T00:00:00Z", "4.2.1": "2025-04-21T20:53:10Z", "4.2.4": "2025-04-21T21:46:19Z", "4.2.5": "2025-04-22T13:00:00Z", "6.0.0-beta.1": "2026-12-01T00:00:00Z", "6.0.0": "2026-12-16T20:56:52.331Z" },
      });
    }
    if (url.startsWith("https://pypi.org/rss/")) {
      const item = (version: string, date: string) => `<item><title>${version}</title><link>https://pypi.org/project/xrpl-py/${version}/</link><pubDate>${date}</pubDate></item>`;
      return new Response(`<rss><channel><title>x</title>${item("5.2.3b0", "Mon, 21 Dec 2026 21:14:26 GMT")}${item("5.2.2", "Thu, 17 Dec 2026 20:51:17 GMT")}</channel></rss>`);
    }
    if (url.startsWith("https://github.com/Xahau/xahaud/info/refs")) {
      return new Response(["001e# service=git-upload-pack", `003d${"a".repeat(40)} refs/heads/dev`, `004d${"b".repeat(40)} refs/tags/2026.10.13-release+4119`, `004d${"c".repeat(40)} refs/tags/2026.12.7-release+4453`, `004d${"d".repeat(40)} refs/tags/2026.12.9-dev+4460`].join("\n"));
    }
    return github();
  };
  const githubAnswers = (url: string): Response => {
    if (url.includes("/XRPLF/xrpld/releases")) {
      return Response.json([
        release("3.6.0-b1", "2026-12-20T00:00:00Z", { prerelease: true }),
        release("3.5.1", "2026-12-21T00:00:00Z", { draft: true }),
        release("nightly-2026-12-22", "2026-12-22T03:00:00Z"),
        release("3.5.0", "2026-12-04T22:22:15Z"),
      ]);
    }
    if (url.includes("/XRPL-Standards/pulls")) {
      return Response.json([
        { number: 811, title: "docs(XLS-0033): correct the on-ledger size comparison", state: "closed", created_at: "2026-12-18T23:05:55Z", merged_at: "2026-12-19T00:33:42Z", html_url: "https://github.com/XRPLF/XRPL-Standards/pull/811" },
      ]);
    }
    if (url.includes("/XRPLF/clio/")) {
      return Response.json({ message: "API rate limit exceeded for 104.28.243.105." }, { status: 403, headers: { "x-ratelimit-remaining": "0" } });
    }
    return Response.json([]);
  };

  /** Both ledgers' reports; xrpl's has the majority of 2026-12-17 and two activations, one undated. */
  const amendments = async (network: "xrpl:mainnet" | "xahau:mainnet") => {
    if (network === "xahau:mainnet") throw new Error("node unreachable");
    return {
      network,
      votes: { status: "read" },
      ledger: { ledgerIndex: 109176443 },
      threshold: { needed: 29, of: 35 },
      enabled: [
        { id: "A", name: "BatchV1_1", enabledAt: { date: new Date("2026-10-09T14:44:00Z"), ledgerIndex: 107540993, tx: "1717BD8B" } },
        { id: "B", name: "Escrow", enabledAt: undefined },
      ],
      pending: [
        { id: "C", name: "fixCleanup3_5_0", voters: Array.from({ length: 33 }, () => "n"), majority: { since: new Date("2026-12-17T20:28:50Z"), activates: new Date("2026-12-31T20:28:50Z") }, minVersion: "3.5.0" },
        { id: "D", name: "Sponsor", voters: ["n"], majority: undefined, minVersion: "3.3.0" },
      ],
    } as unknown as NetworkReport;
  };

  test("official: primary items with their publishers' dates; drafts, prereleases, nightlies and undated posts left out; a rate-limited repo named", async () => {
    const fetcher = (async (url: URL | string) => officialAnswers(String(url), () => githubAnswers(String(url)))) as unknown as typeof fetch;
    const news = await fetchNews({ source: "official", limit: 20, fetcher, cache: new Map(), now: () => new Date("2026-12-23T00:00:00Z"), amendments });
    expect(news.headlines.map((h) => [h.title, h.source, h.published?.toISOString()])).toEqual([
      ["XRPL-Standards PR #811 (merged): docs(XLS-0033): correct the on-ledger size comparison", "XRPL-Standards", "2026-12-18T23:05:55.000Z"],
      ["xrpl-py 5.2.2", "PyPI", "2026-12-17T20:51:17.000Z"],
      [
        "XRPL amendment fixCleanup3_5_0 activates 2026-12-31 20:28 UTC if it keeps its majority (data.xrpl.org counts 33 yes votes of 35, 29 needed); servers older than xrpld 3.5.0 stop following the ledger then",
        "XRPL ledger 109176443",
        "2026-12-17T20:28:50.000Z",
      ],
      ["xrpl.js 6.0.0", "npm", "2026-12-16T20:56:52.331Z"],
      ["Introducing Clio version 2.9.0", "xrpl.org blog", "2026-12-15T00:00:00.000Z"],
      ["xahaud 2026.12.7-release+4453", "xahaud's git tags", "2026-12-07T00:00:00.000Z"],
      ["xrpld 3.5.0", "GitHub releases", "2026-12-04T22:22:15.000Z"],
      ["Introducing XRP Ledger version 3.5.0", "xrpl.org blog", "2026-12-04T00:00:00.000Z"],
      ["XRPL Labs / Xaman incident: Partial Payload creation & xApp outage", "status.xrpl-labs.com", "2026-11-12T02:21:21.000Z"],
      ["xahaud 2026.10.13-release+4119", "xahaud's git tags", "2026-10-13T00:00:00.000Z"],
      ["XRPL amendment BatchV1_1 is enabled", "ledger 107540993", "2026-10-09T14:44:00.000Z"],
      ["xrpl.js 4.2.5", "npm", "2025-04-22T13:00:00.000Z"],
    ]);
    expect(news.headlines.find((h) => h.title.startsWith("Introducing Clio"))!.url).toBe("https://xrpl.org/blog/2026/clio-2.9.0");
    expect(news.failed).toEqual(["Clio releases: refused, GitHub's keyless limit is 60 requests an hour per IP", "xahau:mainnet amendments: node unreachable"]);
  });

  test("official: when the votes that date activations cannot be read, that is said; a hidden character makes no link", async () => {
    const unread = async (network: "xrpl:mainnet" | "xahau:mainnet") => ({ ...(await amendments(network)), enabled: [], votes: { status: "failed", source: "", error: "data.xrpl.org answered 503" } }) as unknown as NetworkReport;
    const fetcher = (async (url: URL | string) =>
      String(url).includes("status.xrpl-labs.com")
        ? new Response('<feed><entry><title>x</title><link href="https://status.xrpl-labs.com/i\u001b]8;;https://evil.example\u0007x"/><published>2026-12-20T00:00:00Z</published></entry></feed>')
        : officialAnswers(String(url), () => githubAnswers(String(url)))) as unknown as typeof fetch;
    const news = await fetchNews({ source: "official", limit: 20, fetcher, cache: new Map(), amendments: unread });
    expect(news.failed).toContain("xrpl:mainnet amendment activations: data.xrpl.org answered 503");
    const cut = async (network: "xrpl:mainnet" | "xahau:mainnet") => ({ ...(await amendments("xrpl:mainnet")), network, ledger: { ledgerIndex: 1, activations: network === "xahau:mainnet" ? { found: new Map(), error: "txnNotFound" } : undefined } }) as unknown as NetworkReport;
    expect((await fetchNews({ source: "official", limit: 20, fetcher, cache: new Map(), amendments: cut })).failed).toContain("xahau:mainnet amendment activations: txnNotFound");
    expect(news.headlines.some((h) => h.url.includes("evil.example"))).toBe(false);
  });

  test("official: GitHub refusing all of its lists is one line that names each", async () => {
    const fetcher = (async (url: URL | string) => officialAnswers(String(url), () => new Response("", { status: 403 }))) as unknown as typeof fetch;
    const { failed } = await fetchNews({ source: "official", fetcher, cache: new Map(), amendments });
    expect(failed[0]).toBe("xrpld releases, Clio releases, XRPL-Standards pull requests: refused, GitHub's keyless limit is 60 requests an hour per IP");
    expect(failed.filter((reason) => reason.includes("GitHub"))).toHaveLength(1);
  });

  test("official: GitHub's answers are kept for 10 minutes, then asked again", async () => {
    let githubCalls = 0;
    let clock = new Date("2026-12-23T00:00:00Z");
    const fetcher = (async (url: URL | string) =>
      officialAnswers(String(url), () => {
        githubCalls++;
        return githubAnswers(String(url));
      })) as unknown as typeof fetch;
    const options = { source: "official" as const, fetcher, cache: new Map(), now: () => clock, amendments };
    await fetchNews(options);
    expect(githubCalls).toBe(3);
    clock = new Date("2026-12-23T00:09:00Z");
    await fetchNews(options);
    // The rate-limited repo kept nothing, so it alone is asked again.
    expect(githubCalls).toBe(4);
    clock = new Date("2026-12-23T00:11:00Z");
    await fetchNews(options);
    expect(githubCalls).toBe(7);
  });

  test("official: when GitHub's limit is reached, the lists read before stand in and say since when nothing newer was read", async () => {
    let limited = false;
    let clock = new Date("2026-12-23T00:00:00Z");
    const fetcher = (async (url: URL | string) =>
      officialAnswers(String(url), () => (limited ? new Response("{}", { status: 403 }) : githubAnswers(String(url))))) as unknown as typeof fetch;
    const options = { source: "official" as const, limit: 20, fetcher, cache: new Map(), now: () => clock, amendments };
    await fetchNews(options);
    limited = true;
    clock = new Date("2026-12-23T01:00:00Z");
    const { headlines, failed } = await fetchNews(options);
    expect(headlines.map((h) => h.title)).toContain("xrpld 3.5.0");
    expect(failed[0]).toBe("xrpld releases since 2026-12-23T00:00Z, XRPL-Standards pull requests since 2026-12-23T00:00Z, Clio releases: refused, GitHub's keyless limit is 60 requests an hour per IP");
  });

  // Trimmed from SEC's answer of 2026-12-23: an 8-K matches twice (the form and its exhibit).
  const edgarHit = (id: string, form: string, date: string) => ({
    _id: id,
    _source: { adsh: id.split(":")[0], ciks: ["0002092592"], display_names: ["Evernorth Holdings Inc.  (XRPN, XRPNW)  (CIK 0002092592)"], file_date: date, form, root_forms: [form] },
  });
  const fsaFeed = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>金融庁</title>
    <item><title>「令和8年熊本地震復興支援投資事業有限責任組合」の設立等について公表しました。</title><link>https://www.fsa.go.jp/ordinary/earthquake202607/fund2.html</link><pubDate>Wed, 23 Dec 2026 10:30:00 JST</pubDate></item>
    <item><title>暗号資産交換業者に関する内閣府令の改正案を公表しました。</title><link>https://www.fsa.go.jp/news/r8/sonota/20261222.html</link><pubDate>Tue, 22 Dec 2026 08:00:00 JST</pubDate></item>
    </channel></rss>`;
  const jvceaFeed = `<rss version="2.0"><channel><item><title>取扱廃止銘柄のお知らせ</title><link>https://jvcea.or.jp/information/statistics-reports/20261218-001/</link>
    <pubDate>Fri, 18 Dec 2026 00:30:00 +0000</pubDate><description><![CDATA[<a href="https://jvcea.or.jp" title="x">JVCEA</a>]]></description></item></channel></rss>`;
  const filingsFetcher = (edgar: () => Response, seen: { url?: string; agent?: string } = {}) =>
    (async (url: URL, init?: RequestInit) => {
      if (url.hostname === "efts.sec.gov") {
        seen.url = String(url);
        seen.agent = (init?.headers as Record<string, string>)["User-Agent"];
        return edgar();
      }
      return new Response(url.hostname === "www.fsa.go.jp" ? fsaFeed : jvceaFeed);
    }) as unknown as typeof fetch;

  test("filings: one line per EDGAR filing under the user's contact, FSA kept to crypto with its JST dates fixed, JVCEA", async () => {
    const seen: { url?: string; agent?: string } = {};
    const fetcher = filingsFetcher(
      () =>
        Response.json({
          hits: {
            total: { value: 3 },
            hits: [
              edgarHit("0000950103-26-019242:dp258598_8k.htm", "8-K", "2026-12-15"),
              edgarHit("0000950103-26-019242:dp258598_ex9901.htm", "8-K", "2026-12-15"),
              edgarHit("0001213900-26-129389:ea0315225-424b3.htm", "424B3", "2026-12-21"),
            ],
          },
        }),
      seen,
    );
    const news = await fetchNews({ source: "filings", limit: 20, fetcher, env: { XRPLER_SEC_CONTACT: "me@example.com" }, now: () => new Date("2026-12-23T05:00:00Z") });
    expect(news.headlines.map((h) => [h.title, h.source, h.published?.toISOString(), h.url])).toEqual([
      ["暗号資産交換業者に関する内閣府令の改正案を公表しました。", "金融庁 (FSA)", "2026-12-21T23:00:00.000Z", "https://www.fsa.go.jp/news/r8/sonota/20261222.html"],
      ["424B3 filed by Evernorth Holdings Inc. (XRPN, XRPNW) (CIK 0002092592)", "SEC EDGAR", "2026-12-21T00:00:00.000Z", "https://www.sec.gov/Archives/edgar/data/2092592/000121390026129389/ea0315225-424b3.htm"],
      ["取扱廃止銘柄のお知らせ", "JVCEA", "2026-12-18T00:30:00.000Z", "https://jvcea.or.jp/information/statistics-reports/20261218-001/"],
      ["8-K filed by Evernorth Holdings Inc. (XRPN, XRPNW) (CIK 0002092592)", "SEC EDGAR", "2026-12-15T00:00:00.000Z", "https://www.sec.gov/Archives/edgar/data/2092592/000095010326019242/dp258598_8k.htm"],
    ]);
    expect(news.failed).toEqual([]);
    expect(seen.agent).toBe("xrpler me@example.com");
    const asked = new URL(seen.url!).searchParams;
    expect([asked.get("q"), asked.get("forms"), asked.get("startdt"), asked.get("enddt")]).toEqual(['"XRP"', "8-K,S-1,10-Q,10-K,424B3", "2026-11-23", "2026-12-23"]);
  });

  test("filings: no SEC request without a usable contact, said by name; SEC failing does not hide FSA and JVCEA", async () => {
    for (const [env, reason] of [
      [{}, "SEC EDGAR needs a contact in every request: set XRPLER_SEC_CONTACT to your email"],
      [{ XRPLER_SEC_CONTACT: "me@example.com\r\nX-Evil: 1" }, "SEC EDGAR not asked: XRPLER_SEC_CONTACT must be an email address, without control characters"],
      [{ XRPLER_SEC_CONTACT: "xrpler user" }, "SEC EDGAR not asked: XRPLER_SEC_CONTACT must be an email address, without control characters"],
    ] as const) {
      const seen: { url?: string } = {};
      const news = await fetchNews({ source: "filings", fetcher: filingsFetcher(() => Response.json({}), seen), env });
      expect(seen.url).toBeUndefined();
      expect(news.failed).toEqual([reason]);
      expect(news.headlines.map((h) => h.source)).toEqual(["金融庁 (FSA)", "JVCEA"]);
    }
    const down = await fetchNews({ source: "filings", fetcher: filingsFetcher(() => new Response("Internal server error", { status: 500 })), env: { XRPLER_SEC_CONTACT: "me@example.com" } });
    expect(down.failed).toEqual(["SEC EDGAR answered 500"]);
    const odd = await fetchNews({ source: "filings", fetcher: filingsFetcher(() => Response.json({ hits: { hits: [{ _id: 1 }] } })), env: { XRPLER_SEC_CONTACT: "me@example.com" } });
    expect(odd.failed).toEqual(["SEC EDGAR sent an unexpected answer"]);
  });

  test("xrpl_news reads official by default, says its items are primary and dates every line", async () => {
    const tools = new Map<string, { execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; structuredContent?: unknown }> }>();
    market({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
    const realFetch = globalThis.fetch;
    // Every GitHub answer fails, so the shared cache keeps nothing for later tests.
    globalThis.fetch = (async (url: URL | string) => (/npmjs|pypi/.test(String(url)) ? new Response("", { status: 503 }) : officialAnswers(String(url), () => new Response("", { status: 503 })))) as unknown as typeof fetch;
    try {
      const result = await tools.get("xrpl_news")!.execute("id", { limit: 1 });
      const [note, line, link] = result.content[0]!.text.split("\n");
      expect(note).toStartWith("Primary sources");
      expect(line).toMatch(/^- Introducing Clio version 2\.9\.0 \(xrpl\.org blog, 2026-12-15, \d+d ago\)$/);
      expect(link).toBe("  https://xrpl.org/blog/2026/clio-2.9.0");
      expect(result.structuredContent).toMatchObject({ primary: true, headlines: [{ published: "2026-12-15T00:00:00.000Z" }] });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test.skipIf(!live)("live: official and filings answer, each item dated", async () => {
    const official = await fetchNews({ source: "official", limit: 20 });
    expect(official.headlines.some((h) => h.source === "xrpl.org blog"), `not read: ${official.failed.join("; ")}`).toBe(true);
    expect(official.headlines.every((h) => h.published)).toBe(true);
    // No contact is sent to SEC from tests: EDGAR is reported as not asked, the Japanese feeds still answer.
    const filings = await fetchNews({ source: "filings", limit: 20, env: {} });
    expect(filings.failed[0]).toStartWith("SEC EDGAR needs a contact");
    expect(filings.failed.length).toBe(1);
  }, 30_000);

  test("a title cannot carry terminal escapes, written raw or as an entity", () => {
    const [item] = parseRss(rss([{ title: "XRP &#27;[2J&#x202E;up\u001b]0;x\u0007 &#1114112;", link: "https://example.com/a", date: "" }]));
    expect(item!.title).toBe("XRP [2Jup]0;x &#1114112;");
  });

  test.skipIf(!live)("live: every outlet's feed still answers with articles", async () => {
    // One outlet may be slow or down on a given day; it is then named in `failed`. Two at once, or a feed that answers empty, fails here.
    const names = async (options: Parameters<typeof fetchNews>[0]) => {
      const { headlines, failed } = await fetchNews({ limit: 500, ...options });
      expect(failed.length).toBeLessThanOrEqual(1);
      return { answered: new Set(headlines.map((h) => h.source)).size, failed: failed.length };
    };
    // A query of common letters keeps nearly every title, so this checks the feeds rather than today's topics.
    for (const [lang, query] of [["en", "a OR e"], ["ja", "の OR を OR e"]] as const) {
      const { answered, failed } = await names({ source: "media", lang, query });
      expect([lang, answered + failed]).toEqual([lang, 4]);
    }
  }, 30_000);

  test("xrpl_price gives each source as read, failed or skipped", async () => {
    const tools = new Map<string, { execute: (...args: unknown[]) => Promise<{ structuredContent?: unknown }> }>();
    market({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
    const realFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => Response.json({ xahau: { eur: 0.01, eur_24h_change: 1.5 } })) as unknown as typeof fetch;
      const read = await tools.get("xrpl_price")!.execute("id", { assets: ["XAH", "XAH"], fiats: ["eur", "eur"], amm: false });
      expect(read.structuredContent).toMatchObject({
        coingecko: { status: "read", quotes: [{ asset: "XAH", fiat: "eur", price: 0.01, change24hPercent: 1.5 }] },
        bitstamp: { status: "skipped" },
        bitbank: { status: "skipped" },
        amm: { status: "skipped" },
        chart: { status: "skipped" },
      });
      globalThis.fetch = (async () => new Response("down", { status: 500 })) as unknown as typeof fetch;
      const failed = await tools.get("xrpl_price")!.execute("id", { assets: ["XAH"], fiats: ["jpy"], amm: false });
      expect(failed.structuredContent).toMatchObject({ coingecko: { status: "failed", error: expect.any(String) } });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("xrpl_news gives codemode scripts structured headlines", async () => {
    const tools = new Map<string, { execute: (...args: unknown[]) => Promise<{ structuredContent?: unknown }> }>();
    market({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(rss([{ title: "XRPL news - Outlet", link: "https://example.com/n", date: "Mon, 21 Dec 2026 10:00:00 GMT" }]))) as unknown as typeof fetch;
    try {
      const result = await tools.get("xrpl_news")!.execute("id", { source: "google" });
      expect(result.structuredContent).toEqual({
        primary: false,
        headlines: [{ title: "XRPL news - Outlet", source: null, url: "https://example.com/n", published: "2026-12-21T10:00:00.000Z" }],
        failed: [],
      });
      const stop = AbortSignal.abort();
      await expect(tools.get("xrpl_news")!.execute("id", { source: "google" }, stop)).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
