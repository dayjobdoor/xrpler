import { describe, expect, spyOn, test } from "bun:test";
import { compile } from "@earendil-works/pi-schema";
import { readDerivatives } from "../extensions/market/derivatives.ts";
import { readEcosystem } from "../extensions/market/ecosystem.ts";
import { formatDerivatives, formatEcosystem, structureTools } from "../extensions/market/structure-tools.ts";

const live = process.env.XRPLER_LIVE === "1";
const now = () => new Date("2026-12-23T03:40:00Z");

/** Answers by the first key the URL contains; anything else is a 404. Records what was asked. */
function fake(bodies: Record<string, unknown>) {
  const asked: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, init });
    const key = Object.keys(bodies).find((k) => url.includes(k));
    const body = key === undefined ? undefined : bodies[key];
    if (body instanceof Response) return body;
    return body === undefined ? new Response("", { status: 404 }) : Response.json(body);
  }) as unknown as typeof fetch;
  return { fetcher, asked };
}

// Answers as the venues gave them on 2026-12-23, shortened.
const cotRow = (date: string, market: string, units: string, oi: string, change: string | undefined, lev: [string, string]) => ({
  market_and_exchange_names: market,
  report_date_as_yyyy_mm_dd: `${date}T00:00:00.000`,
  contract_units: units,
  open_interest_all: oi,
  ...(change === undefined ? {} : { change_in_open_interest_all: change }),
  dealer_positions_long_all: "2821",
  dealer_positions_short_all: "1169",
  asset_mgr_positions_long: "413",
  asset_mgr_positions_short: "967",
  lev_money_positions_long: lev[0],
  lev_money_positions_short: lev[1],
});
const DERIVATIVES = {
  "fapi/v1/premiumIndex": { symbol: "XRPUSDT", markPrice: "0.76250000", lastFundingRate: "0.00010000", nextFundingTime: 1798012800000, time: 1797996782000 },
  "fapi/v1/openInterest": { symbol: "XRPUSDT", openInterest: "235897973.7", time: 1797996778905 },
  "fapi/v1/fundingInfo": [{ symbol: "BTCUSDT", fundingIntervalHours: 4 }, { symbol: "XRPUSDT", fundingIntervalHours: 8, adjustedFundingRateCap: "0.00375" }],
  "api.bybit.com": {
    retCode: 0,
    retMsg: "OK",
    result: { category: "linear", list: [{ symbol: "XRPUSDT", markPrice: "0.7624", openInterest: "170484185.8", openInterestValue: "129977143.25", fundingRate: "0.00003152", fundingIntervalHour: "8", nextFundingTime: "1798012800000" }] },
    time: 1797996787000,
  },
  "public/funding-rate": { code: "0", data: [{ fundingRate: "0.0001000000000000", fundingTime: "1798012800000", nextFundingTime: "1798041600000", instId: "XRP-USDT-SWAP", ts: "1797996739078" }], msg: "" },
  "public/open-interest": { code: "0", data: [{ instId: "XRP-USDT-SWAP", oi: "746404.89999999988", oiCcy: "74640489.999999988", oiUsd: "56913373.62499999085", ts: "1797996785747" }], msg: "" },
  "api.hyperliquid.xyz": [
    { universe: [{ name: "BTC", szDecimals: 5 }, { name: "XRP", szDecimals: 0, maxLeverage: 20 }] },
    [
      { funding: "0.0000100", openInterest: "31000.1", markPx: "88000" },
      { funding: "0.0000125", openInterest: "77475854.0", markPx: "0.7623", oraclePx: "0.76255" },
    ],
  ],
  "www.deribit.com": { jsonrpc: "2.0", result: { timestamp: 1797996787249, instrument_name: "XRP_USDC-PERPETUAL", open_interest: 9314001.0, mark_price: 0.76203, current_funding: 0.0, funding_8h: -0.00002 } },
  "publicreporting.cftc.gov": [
    cotRow("2026-12-16", "XRP - CHICAGO MERCANTILE EXCHANGE", "(Contracts of 50,000 XRP)", "4252", "-479", ["947", "1710"]),
    cotRow("2026-12-16", "NANO XRP - COINBASE DERIVATIVES, LLC", "(500 XRP x $2.00 = $1000)", "38996", undefined, ["36533", "38610"]),
    // An older week, with a field this week's rows must have: it is not read, so it must not fail the report.
    { ...cotRow("2026-12-08", "PERPETUAL XRP - NORTH AMERICAN DERIVATIVES EXCHANGE", "(1 XRP)", "1", undefined, ["0", "0"]), open_interest_all: null },
  ],
};

describe("derivatives", () => {
  test("each venue's funding over its own period, open interest in XRP and USD, and the latest CFTC week only", async () => {
    const { fetcher, asked } = fake(DERIVATIVES);
    const view = await readDerivatives({ fetcher, now, cache: new Map() });
    expect(view.failed).toEqual([]);
    const by = Object.fromEntries(view.perps.map((p) => [p.venue, p]));
    expect(Object.keys(by)).toEqual(["Binance", "Bybit", "OKX", "Hyperliquid", "Deribit"]);

    // 0.01% every 8h and 0.00125% every hour are the same 10.95% over a year.
    expect([by.Binance!.fundingAnnualPercent, by.Hyperliquid!.fundingAnnualPercent, by.OKX!.fundingAnnualPercent]).toEqual([10.95, 10.95, 10.95]);
    expect([by.Binance!.fundingHours, by.Hyperliquid!.fundingHours, by.OKX!.fundingHours]).toEqual([8, 1, 8]);
    expect(by.Bybit!.fundingAnnualPercent).toBe(3.45144);
    expect(by.Deribit!.fundingRate).toBe("-0.00002");
    expect(by.Deribit!.fundingAnnualPercent).toBe(-2.19);

    // OI × mark where the venue gives no dollar figure; the venue's own where it does.
    expect(by.Binance).toMatchObject({ openInterestXrp: "235897973.7", openInterestUsd: "179872204", usdFrom: "open interest × mark price" });
    expect(by.Bybit).toMatchObject({ openInterestXrp: "170484185.8", openInterestUsd: "129977143", usdFrom: "venue" });
    expect(by.OKX).toMatchObject({ openInterestXrp: "74640489.999999988", openInterestUsd: "56913373" });
    expect(by.Hyperliquid!.openInterestXrp).toBe("77475854.0");
    expect(by.Deribit).toMatchObject({ openInterestXrp: "9314001", openInterestUsd: "7097548" });
    expect(by.Binance!.time.toISOString()).toBe("2026-12-23T03:32:58.905Z");
    expect(by.Hyperliquid!.time).toEqual(now());

    const hyperliquid = asked.find((a) => a.url.includes("hyperliquid"))!;
    expect(hyperliquid.init?.method).toBe("POST");
    expect(JSON.parse(String(hyperliquid.init?.body))).toEqual({ type: "metaAndAssetCtxs" });

    expect(view.cot?.reportDate).toBe("2026-12-16");
    expect(view.cot?.rows.map((r) => [r.market, r.contractUnits, r.openInterest, r.openInterestChange])).toEqual([
      ["XRP - CHICAGO MERCANTILE EXCHANGE", "Contracts of 50,000 XRP", "4252", "-479"],
      ["NANO XRP - COINBASE DERIVATIVES, LLC", "500 XRP x $2.00 = $1000", "38996", null],
    ]);

    const text = formatDerivatives(view);
    expect(text).toContain("- Binance XRPUSDT: funding 0.01% per 8h (current period), 10.95% a year at that rate (× 1095, no compounding); open interest 235,897,973.7 XRP, $179,872,204 (open interest × mark price)");
    expect(text).toContain("- Hyperliquid XRP: funding 0.00125% per 1h");
    expect(text).toContain("open interest 4,252 (-479 on the previous report); leveraged funds 947 long / 1,710 short");
    expect(text).toContain("open interest 38,996 (change unknown)");
    expect(text).not.toContain("Not read");
  });

  test("a venue whose interval changed, one refusing and one sending something else are named; the rest still show", async () => {
    const { fetcher } = fake({
      ...DERIVATIVES,
      "fapi/v1/fundingInfo": [{ symbol: "XRPUSDT", fundingIntervalHours: 4 }],
      "api.bybit.com": { retCode: 10001, retMsg: "params error", result: {}, time: 1797996787000 },
      "www.deribit.com": new Response("", { status: 503 }),
      "publicreporting.cftc.gov": [cotRow("2026-12-16", "XRP - CHICAGO MERCANTILE EXCHANGE", "(Contracts of 50,000 XRP)", "4,252", "-479", ["947", "1710"])],
    });
    const view = await readDerivatives({ fetcher, now, cache: new Map() });
    expect(view.perps.map((p) => p.venue)).toEqual(["Binance", "OKX", "Hyperliquid"]);
    expect(view.perps[0]).toMatchObject({ fundingHours: 4, fundingAnnualPercent: 21.9 });
    expect(view.cot).toBeNull();
    expect(view.failed).toEqual(["CFTC sent an unexpected answer", "Bybit sent an unexpected answer", "Deribit answered 503"]);
    expect(formatDerivatives(view)).toContain("Not read: CFTC sent an unexpected answer; Bybit sent an unexpected answer; Deribit answered 503");
  });

  test("a value kept from before a rate limit is named as old, not shown under the time of this read", async () => {
    const cache = new Map();
    const first = await readDerivatives({ fetcher: fake(DERIVATIVES).fetcher, now, cache });
    expect(first.perps.find((p) => p.venue === "Hyperliquid")?.time).toEqual(now());
    const limited = (async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    const later = await readDerivatives({ fetcher: limited, now: () => new Date(now().getTime() + 3 * 3_600_000), cache });
    expect(later.perps).toEqual([]);
    expect(later.failed.join("; ")).toContain(`Hyperliquid is limiting requests (its last answer is from ${now().toISOString()})`);
  });

  test("Hyperliquid without an XRP market fails by name instead of reading another asset's row", async () => {
    const { fetcher } = fake({ ...DERIVATIVES, "api.hyperliquid.xyz": [{ universe: [{ name: "BTC" }] }, [{ funding: "0.00001", openInterest: "31000.1", markPx: "88000" }]] });
    const view = await readDerivatives({ fetcher, now, cache: new Map() });
    expect(view.failed).toEqual(["Hyperliquid lists no XRP perpetual"]);
  });

  test.skipIf(!live)("live: every venue and the CFTC answer", async () => {
    const view = await readDerivatives({ cache: new Map() });
    expect(view.failed).toEqual([]);
    expect(view.perps).toHaveLength(5);
    expect(view.cot!.rows.some((r) => r.market.includes("CHICAGO MERCANTILE"))).toBe(true);
  });
});

const ECOSYSTEM = {
  "api.llama.fi/v2/chains": [
    { gecko_id: "ripple", tvl: 24908363.36398287, tokenSymbol: "XRP", name: "XRPL", chainId: null },
    { gecko_id: "ethereum", tvl: 61000000000.5, tokenSymbol: "ETH", name: "Ethereum", chainId: 1 },
    { gecko_id: "ripple", tvl: 18119.88245914085, tokenSymbol: "XRP", name: "XRPL EVM", chainId: 1440000 },
  ],
  "overview/dexs/XRPL": {
    chain: "XRPL",
    total24h: 3498123,
    total7d: 28406449,
    protocols: [
      { name: "Sologenic", displayName: "Sologenic", category: "Dexs", total24h: 738, total7d: 16812 },
      { name: "XRPL DEX", displayName: "XRPL DEX", category: "Dexs", total24h: 3497385, total7d: 28389637 },
      { name: "MemeDeck", displayName: "MemeDeck", category: "Launchpad", total24h: null },
    ],
  },
  "stablecoins.llama.fi": {
    peggedAssets: [
      { name: "Tether", symbol: "USDT", pegType: "peggedUSD", pegMechanism: "fiat-backed", chainCirculating: { Ethereum: { current: { peggedUSD: 64842855438.02878 } } } },
      { name: "EUR CoinVertible", symbol: "EURCV", pegType: "peggedEUR", pegMechanism: "fiat-backed", chainCirculating: { XRPL: { current: { peggedEUR: 10688201.896639997 } } } },
      { name: "USD Coin", symbol: "USDC", pegType: "peggedUSD", pegMechanism: "fiat-backed", chainCirculating: { XRPL: { current: { peggedUSD: 1868025.045169547 } } } },
      { name: "Ripple USD", symbol: "RLUSD", pegType: "peggedUSD", pegMechanism: "fiat-backed", chainCirculating: { XRPL: { current: { peggedUSD: 666548071.4234958 } } } },
      { name: "Quantoz USDQ", symbol: "USDQ", pegType: "peggedUSD", pegMechanism: "fiat-backed", chainCirculating: { XRPL: { current: { peggedUSD: 0 } } } },
    ],
  },
  "api.llama.fi/protocols": [
    { name: "Binance CEX", category: "CEX", chainTvls: { Ripple: 1729736649.6408675, Ethereum: 50220831963.91989 } },
    { name: "Aave V3", category: "Lending", chainTvls: { Ethereum: 10597379459.100143 } },
    { name: "XRPL DEX", category: "Dexs", chainTvls: { Ripple: 22245577.166102774 } },
    { name: "FAssets", category: "Bridge", chainTvls: { Ripple: 114387842.53201713 } },
    { name: "Maple", category: "Lending", chainTvls: { Ripple: 195512252.4966876, Ethereum: 1081106714.0002637 } },
    { name: "Coinbase Bridge", category: "Bridge", chainTvls: { Ripple: 129311994.06910154 } },
    { name: "Wrapped", category: "Bridge", chainTvls: { Ripple: 13760481.129713565 } },
    { name: "Orbit Bridge", category: "Bridge", chainTvls: { Ripple: 4055543.249366761 } },
  ],
  "status.xrpl-labs.com/index.json": {
    page: { name: "Xaman XRPL Labs", url: "https://status.xrpl-labs.com" },
    status: { indicator: "minor", description: "Partially Degraded Service" },
    components: [
      { name: "Xaman API / SDK", status: "degraded_performance" },
      { name: "XRP Ledger - Public nodes", status: "operational" },
    ],
    incidents: [
      { name: "Sign requests slow", status: "investigating", impact: "minor", updated_at: "2026-12-23T04:01:00.000+01:00", shortlink: "https://stspg.io/abc" },
      { name: "Partial Payload creation & xApp outage", status: "resolved", impact: "none", updated_at: "2026-11-12T03:57:24.044+01:00", shortlink: "https://stspg.io/m8hbhqjs40rf" },
    ],
  },
};

describe("ecosystem", () => {
  test("XRPL's TVL, DEX volume, its stablecoins by peg and protocols on 'Ripple' by category, and open incidents only", async () => {
    const { fetcher, asked } = fake(ECOSYSTEM);
    const view = await readEcosystem({ fetcher, now, cache: new Map() });
    expect(view.failed).toEqual([]);
    expect(view.chains).toEqual([
      { name: "XRPL", tvlUsd: "24908363" },
      { name: "XRPL EVM", tvlUsd: "18119" },
    ]);
    expect(view.dex).toEqual({
      volume24hUsd: "3498123",
      volume7dUsd: "28406449",
      volumeByProtocol: [
        { name: "XRPL DEX", category: "Dexs", volume24hUsd: "3497385", countedInTotal: true },
        { name: "Sologenic", category: "Dexs", volume24hUsd: "738", countedInTotal: true },
        { name: "MemeDeck", category: "Launchpad", volume24hUsd: null, countedInTotal: true },
      ],
      volume24hGap: null,
    });
    // Only XRPL's circulation, nothing for an empty one, dollar pegs first, each in its own unit.
    expect(view.stablecoins?.map((s) => `${s.symbol} ${s.circulating} ${s.peg}`)).toEqual(["RLUSD 666548071 USD", "USDC 1868025 USD", "EURCV 10688201 EUR"]);
    expect(view.tvlByCategory).toEqual([
      { category: "CEX", top: [{ name: "Binance CEX", tvlUsd: "1729736649" }], more: 0 },
      { category: "Lending", top: [{ name: "Maple", tvlUsd: "195512252" }], more: 0 },
      {
        category: "Bridge",
        top: [
          { name: "Coinbase Bridge", tvlUsd: "129311994" },
          { name: "FAssets", tvlUsd: "114387842" },
          { name: "Wrapped", tvlUsd: "13760481" },
        ],
        more: 1,
      },
      { category: "Dexs", top: [{ name: "XRPL DEX", tvlUsd: "22245577" }], more: 0 },
    ]);
    expect(view.status?.incidents).toEqual([{ name: "Sign requests slow", status: "investigating", impact: "minor", updated: "2026-12-23T04:01:00.000+01:00", link: "https://stspg.io/abc" }]);
    // robots.txt there disallows /api/.
    expect(asked.some((a) => a.url.includes("status.xrpl-labs.com/api/"))).toBe(false);

    const text = formatEcosystem(view);
    expect(text).toContain("XRPL $24,908,363; XRPL EVM $18,119.");
    expect(text).toContain("RLUSD (Ripple USD, fiat-backed) 666,548,071 USD; USDC (USD Coin, fiat-backed) 1,868,025 USD; EURCV (EUR CoinVertible, fiat-backed) 10,688,201 EUR");
    expect(text).toContain("- Bridge: Coinbase Bridge $129,311,994; FAssets $114,387,842; Wrapped $13,760,481; 1 more");
    expect(text).toContain("Partially Degraded Service. Xaman API / SDK: degraded_performance; XRP Ledger - Public nodes: operational. Open incidents: Sign requests slow (investigating, impact minor");
  });

  test("DEX volume: a double-counted protocol is out of the total, and what still differs is given with its likely reason", async () => {
    const row = (name: string, category: string, total24h: number | null, doublecounted?: boolean) => ({ name, category, total24h, doublecounted });
    const read = async (total24h: number | null, protocols: object[]) => {
      const { fetcher } = fake({ ...ECOSYSTEM, "overview/dexs/XRPL": { total24h, total7d: 1, protocols } });
      return readEcosystem({ fetcher, now, cache: new Map() });
    };

    // As DefiLlama answered on 2026-12-29.
    const rows = [row("XRPL DEX", "Dexs", 3208621), row("Sologenic", "Dexs", 1803), row("Yellow Onchain", "Trading App", 516, true)];
    const view = await read(3212794, rows);
    expect(view.dex?.volumeByProtocol.map((p) => [p.name, p.countedInTotal])).toEqual([
      ["XRPL DEX", true],
      ["Sologenic", true],
      ["Yellow Onchain", false],
    ]);
    expect(view.dex?.volume24hGap?.usd).toBe("2370");
    const text = formatEcosystem(view);
    expect(text).toContain("Yellow Onchain (Trading App, not in the total: its trades are already counted under another protocol) $516");
    expect(text).toContain("The 24h total less the protocols counted in it: $2,370. Not rounding. Probably");

    const below = await read(3210000, rows);
    expect(below.dex?.volume24hGap?.usd).toBe("-424");
    expect(formatEcosystem(below)).toContain("counted in it: -$424.");
    expect((await read(3210424.4, rows)).dex?.volume24hGap).toBeNull();
    expect((await read(null, rows)).dex?.volume24hGap).toBeNull();
    expect((await read(3210500, [...rows, row("MemeDeck", "Launchpad", null)])).dex?.volume24hGap?.reason).toContain("a counted protocol has no figure");
  });

  test("pools: only when asked for, XRPL's DEX only, largest first, as assets xrpl_amm takes", async () => {
    const pool = (chain: string, project: string, symbol: string, tvlUsd: number | null, underlyingTokens: string[] | null) => ({ chain, project, symbol, tvlUsd, underlyingTokens });
    const rlusd = "524C555344000000000000000000000000000000.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
    const data = [
      pool("Ethereum", "uniswap-v3", "WETH-USDC", 9e8, null),
      pool("XRPL", "ondo-yield-assets", "OUSG", 169621204, []),
      pool("XRPL", "xrpl-dex", "XRP-EMPTY", null, null),
      pool("XRPL", "xrpl-dex", "XRP-WLBN", 990764.9, ["coingecko:ripple", "WLB.rDJz8WJhsKgydqJzSZXMpsJot3eRmSkR5"]),
      pool("XRPL", "xrpl-dex", "XRP-RLUSD", 3202647, ["coingecko:ripple", rlusd]),
    ];
    const { fetcher, asked } = fake({ ...ECOSYSTEM, "yields.llama.fi": { status: "success", data } });
    const without = await readEcosystem({ fetcher, now, cache: new Map() });
    expect(without.pools).toBeUndefined();
    expect(asked.some((a) => a.url.includes("yields"))).toBe(false);

    const view = await readEcosystem({ pools: true, fetcher, now, cache: new Map() });
    expect(view.pools?.map((p) => [p.symbol, p.tvlUsd])).toEqual([["XRP-RLUSD", "3202647"], ["XRP-WLBN", "990764"], ["XRP-EMPTY", "0"]]);
    expect(view.pools![0]!.assets).toEqual(["XRP", rlusd]);
    expect(formatEcosystem(view)).toContain(`1. XRP-RLUSD $3,202,647: XRP / ${rlusd}`);

    const refused = await readEcosystem({ pools: true, fetcher: fake(ECOSYSTEM).fetcher, now, cache: new Map() });
    expect(refused.pools).toBeNull();
    expect(refused.failed).toEqual(["DefiLlama pools answered 404"]);
  });

  test("15 seconds in, only the protocol and pool lists, 10 MB and more, are still waited for; at 30 nothing is", async () => {
    let seconds = 15;
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation((ms) => (ms <= seconds * 1000 ? AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError")) : new AbortController().signal));
    try {
      const { fetcher } = fake({ ...ECOSYSTEM, "yields.llama.fi": { status: "success", data: [] } });
      const slow = ((url: string, init: RequestInit) => (init.signal!.aborted ? Promise.reject(init.signal!.reason) : fetcher(url, init))) as unknown as typeof fetch;
      const read = () => readEcosystem({ pools: true, fetcher: slow, now, cache: new Map() });
      expect(await read()).toMatchObject({ chains: null, dex: null, stablecoins: null, status: null, tvlByCategory: expect.any(Array), pools: [] });
      seconds = 30;
      expect(await read()).toMatchObject({ tvlByCategory: null, pools: null });
    } finally {
      timeout.mockRestore();
    }
  });

  test("a failing source is named and its part is null, not zero", async () => {
    const { fetcher } = fake({ ...ECOSYSTEM, "api.llama.fi/protocols": new Response("", { status: 502 }), "overview/dexs/XRPL": { total24h: "3498123", protocols: [] } });
    const view = await readEcosystem({ fetcher, now, cache: new Map() });
    expect(view.tvlByCategory).toBeNull();
    expect(view.dex).toBeNull();
    expect(view.chains).not.toBeNull();
    expect(view.failed).toEqual(["DefiLlama DEX volume sent an unexpected answer", "DefiLlama protocols answered 502"]);
    const text = formatEcosystem(view);
    expect(text).not.toContain("DEX volume on XRPL");
    expect(text).toContain("Not read: DefiLlama DEX volume sent an unexpected answer; DefiLlama protocols answered 502");
  });

  test.skipIf(!live)("live: DefiLlama and the status page answer, and XRPL's chain and pools are found", async () => {
    const view = await readEcosystem({ pools: true, cache: new Map() });
    expect(view.failed).toEqual([]);
    expect(view.pools!.some((p) => p.symbol.includes("RLUSD") && p.assets.includes("XRP"))).toBe(true);
    expect(view.chains!.map((c) => c.name)).toContain("XRPL");
    expect(view.stablecoins!.some((s) => s.symbol === "RLUSD")).toBe(true);
  }, 60_000); // past the 30 s each list may take, so that a slow one is named instead of cutting the test off
});

test("both tools' structured results match their output schemas", async () => {
  const { fetcher } = fake({ ...DERIVATIVES, ...ECOSYSTEM });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetcher;
  try {
    for (const tool of structureTools) {
      const { structured } = await tool.run({}, { network: "xrpl:mainnet" });
      const result = compile(tool.output).validate(structured);
      expect(result.ok).toBe(true);
    }
  } finally {
    globalThis.fetch = realFetch;
    // The cache is the process's: these answers would stand in for a failing site in a later test file.
    (globalThis as Record<symbol, Map<string, unknown> | undefined>)[Symbol.for("xrpler.priceCache")]?.clear();
  }
});
