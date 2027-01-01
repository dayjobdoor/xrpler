import { arr, bool, map, nullable, num, opt, str } from "@earendil-works/pi-schema";
import { decimalDiv } from "../decimal.ts";
import { cleanText } from "../text.ts";
import { cachedJson, type Reading, open } from "./price.ts";

export interface ChainTvl {
  /** DefiLlama's chain name: XRPL or XRPL EVM. */
  name: string;
  /** Whole dollars. */
  tvlUsd: string;
}

export interface DexVolume {
  volume24hUsd: string | null;
  volume7dUsd: string | null;
  /** Not `protocols`, nor is the TVL list: under one name a model reported these volumes as TVL. */
  volumeByProtocol: { name: string; category: string; volume24hUsd: string | null; countedInTotal: boolean }[];
  /** The 24h total less the counted protocols, when they differ by a dollar or more. */
  volume24hGap: { usd: string; reason: string } | null;
}

export interface Stablecoin {
  name: string;
  symbol: string;
  /** The currency it is pegged to as DefiLlama names it (USD, EUR, REAL…); `circulating` is in that unit. */
  peg: string;
  mechanism: string;
  circulating: string;
}

export interface Category {
  category: string;
  /** Largest first, at most 3; protocol TVL on the chain DefiLlama calls Ripple, whole dollars. */
  top: { name: string; tvlUsd: string }[];
  /** How many more protocols DefiLlama puts in this category on Ripple. */
  more: number;
}

export interface ServiceStatus {
  /** The page's own summary, e.g. "All Systems Operational". */
  description: string;
  components: { name: string; status: string }[];
  /** Incidents not yet resolved. */
  incidents: { name: string; status: string; impact: string; updated: string; link: string | null }[];
}

export interface Pool {
  /** DefiLlama's symbol, e.g. XRP-RLUSD. */
  symbol: string;
  /** XRP or CODE.rIssuer, as `xrpl_amm` takes them. */
  assets: string[];
  tvlUsd: string;
}

/** Each part is null when its source did not answer; `failed` then names it. */
export interface Ecosystem {
  readAt: Date;
  chains: ChainTvl[] | null;
  dex: DexVolume | null;
  stablecoins: Stablecoin[] | null;
  tvlByCategory: Category[] | null;
  status: ServiceStatus | null;
  /** Largest first, at most 15; undefined when not asked for. */
  pools?: Pool[] | null;
  failed: string[];
}

/** DefiLlama sends `cache-control: max-age=300`. */
const LLAMA_FRESH_MS = 300_000;
/** The protocol and pool lists run to 10 MB and more, too much for the 10 s other reads get. */
const LARGE_TIMEOUT_MS = 30_000;
const CHAINS = ["XRPL", "XRPL EVM"];

/** DefiLlama's floats cut to whole units, as exact strings from here on. */
const whole = (value: number): string => decimalDiv(String(value), "1", 0);
const name = (value: unknown): string => cleanText(value, 80) ?? "unnamed";

const readChains = (reading: Reading) =>
  cachedJson({
    url: "https://api.llama.fi/v2/chains",
    label: "DefiLlama chains",
    freshMs: LLAMA_FRESH_MS,
    reading,
    schema: arr(open({ name: str(), tvl: num() })),
    read: (rows) => CHAINS.flatMap((chain) => rows.filter((row) => row.name === chain).map((row) => ({ name: chain, tvlUsd: whole(row.tvl) }))),
  });

/**
 * The counted 7d figures add up to DefiLlama's 7d total; the 24h ones often do not. DefiLlama does not say why; on XRPL
 * the gap was Sologenic's previous day less its latest figure on 2026-12-29, hence "probably".
 */
function volumeGap(total: number | null | undefined, counted: (number | null | undefined)[]): DexVolume["volume24hGap"] {
  if (typeof total !== "number") return null;
  const gap = total - counted.reduce<number>((sum, volume) => sum + (volume ?? 0), 0);
  if (Math.abs(gap) < 1) return null;
  const missing = counted.some((volume) => typeof volume !== "number") ? ", or a counted protocol has no figure" : "";
  return { usd: whole(gap), reason: `Not rounding. Probably DefiLlama's total and its protocol figures are from different times${missing}; DefiLlama does not state the cause.` };
}

const readDex = (reading: Reading) =>
  cachedJson({
    url: "https://api.llama.fi/overview/dexs/XRPL?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true",
    label: "DefiLlama DEX volume",
    freshMs: LLAMA_FRESH_MS,
    reading,
    schema: open({
      total24h: opt(nullable(num())),
      total7d: opt(nullable(num())),
      protocols: arr(open({ displayName: opt(str()), name: str(), category: opt(nullable(str())), total24h: opt(nullable(num())), doublecounted: opt(nullable(bool())) })),
    }),
    read: (body): DexVolume => ({
      volume24hUsd: typeof body.total24h === "number" ? whole(body.total24h) : null,
      volume7dUsd: typeof body.total7d === "number" ? whole(body.total7d) : null,
      volumeByProtocol: body.protocols
        .map((row) => ({ name: name(row.displayName ?? row.name), category: name(row.category), volume24hUsd: typeof row.total24h === "number" ? whole(row.total24h) : null, countedInTotal: !row.doublecounted }))
        .sort((a, b) => Number(b.volume24hUsd ?? -1) - Number(a.volume24hUsd ?? -1)),
      // `doublecounted` and not the category: without those rows the 7d figures add up to the 7d total on each of nine
      // chains checked 2026-12-29, launchpads included.
      volume24hGap: volumeGap(
        body.total24h,
        body.protocols.filter((row) => !row.doublecounted).map((row) => row.total24h),
      ),
    }),
  });

const readStablecoins = (reading: Reading) =>
  cachedJson({
    url: "https://stablecoins.llama.fi/stablecoins",
    label: "DefiLlama stablecoins",
    freshMs: LLAMA_FRESH_MS,
    reading,
    schema: open({
      peggedAssets: arr(open({ name: str(), symbol: str(), pegType: str(), pegMechanism: opt(nullable(str())), chainCirculating: opt(map(open({ current: map(num()) }))) })),
    }),
    read: ({ peggedAssets }) =>
      peggedAssets
        .flatMap((asset) => {
          const amount = asset.chainCirculating?.XRPL?.current[asset.pegType];
          if (!(amount && amount >= 1)) return [];
          return [{ name: name(asset.name), symbol: name(asset.symbol), peg: name(asset.pegType.replace(/^pegged/, "")), mechanism: name(asset.pegMechanism), circulating: whole(amount), amount }];
        })
        // Dollar pegs first: amounts in different currencies do not rank against each other.
        .sort((a, b) => Number(b.peg === "USD") - Number(a.peg === "USD") || a.peg.localeCompare(b.peg) || b.amount - a.amount)
        .map(({ amount: _, ...coin }) => coin),
  });

const readProtocols = (reading: Reading) =>
  cachedJson({
    // ponytail: the whole list (about 10 MB) for one chain's rows; DefiLlama's keyless API has no per-chain filter.
    url: "https://api.llama.fi/protocols",
    label: "DefiLlama protocols",
    freshMs: LLAMA_FRESH_MS,
    timeoutMs: LARGE_TIMEOUT_MS,
    reading,
    schema: arr(open({ name: str(), category: opt(nullable(str())), chainTvls: opt(map(num())) })),
    read(rows): Category[] {
      const byCategory = new Map<string, { name: string; tvl: number }[]>();
      for (const row of rows) {
        const tvl = row.chainTvls?.Ripple;
        if (!tvl) continue;
        const category = name(row.category);
        byCategory.set(category, [...(byCategory.get(category) ?? []), { name: name(row.name), tvl }]);
      }
      for (const list of byCategory.values()) list.sort((a, b) => b.tvl - a.tvl);
      return [...byCategory]
        .sort(([, a], [, b]) => b[0]!.tvl - a[0]!.tvl)
        .map(([category, list]) => ({ category, top: list.slice(0, 3).map((p) => ({ name: p.name, tvlUsd: whole(p.tvl) })), more: Math.max(0, list.length - 3) }));
    },
  });

const readPools = (reading: Reading) =>
  cachedJson({
    // ponytail: every chain's pools (about 13 MB), so it is read only when asked for; no per-chain filter without a key.
    url: "https://yields.llama.fi/pools",
    label: "DefiLlama pools",
    freshMs: LLAMA_FRESH_MS,
    timeoutMs: LARGE_TIMEOUT_MS,
    reading,
    schema: open({ data: arr(open({ chain: str(), project: str(), symbol: str(), tvlUsd: nullable(num()), underlyingTokens: opt(nullable(arr(nullable(str())))) })) }),
    read: ({ data }): Pool[] =>
      data
        .filter((row) => row.chain === "XRPL" && row.project === "xrpl-dex")
        .sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0))
        .slice(0, 15)
        .map((row) => ({ symbol: name(row.symbol), assets: (row.underlyingTokens ?? []).map((token) => (token === "coingecko:ripple" ? "XRP" : name(token))), tvlUsd: whole(row.tvlUsd ?? 0) })),
  });

/** Statuspage's /index.json; robots.txt there disallows only /api/ and /embed/. */
const readStatus = (reading: Reading) =>
  cachedJson({
    url: "https://status.xrpl-labs.com/index.json",
    label: "status.xrpl-labs.com",
    freshMs: 60_000,
    reading,
    schema: open({
      status: open({ description: str() }),
      components: arr(open({ name: str(), status: str() })),
      incidents: arr(open({ name: str(), status: str(), impact: opt(nullable(str())), updated_at: str(), shortlink: opt(nullable(str())) })),
    }),
    read: (body): ServiceStatus => ({
      description: name(body.status.description),
      components: body.components.map((c) => ({ name: name(c.name), status: name(c.status) })),
      incidents: body.incidents
        .filter((i) => !["resolved", "postmortem", "completed"].includes(i.status))
        .map((i) => ({ name: name(i.name), status: name(i.status), impact: name(i.impact ?? "unknown"), updated: name(i.updated_at), link: i.shortlink?.startsWith("https://") ? name(i.shortlink) : null })),
    }),
  });

/** Value and trading on the XRP Ledger per DefiLlama, and XRPL Labs' service status; each source on its own. */
export async function readEcosystem({ pools: withPools = false, ...reading }: Reading & { pools?: boolean } = {}): Promise<Ecosystem> {
  const readAt = (reading.now ?? (() => new Date()))();
  const [chains, dex, stablecoins, protocols, status, pools] = await Promise.allSettled([readChains(reading), readDex(reading), readStablecoins(reading), readProtocols(reading), readStatus(reading), withPools ? readPools(reading) : undefined]);
  const settled = [chains, dex, stablecoins, protocols, status, pools];
  const value = <T,>(result: PromiseSettledResult<T>): T | null => (result.status === "fulfilled" ? result.value : null);
  return {
    readAt,
    chains: value(chains),
    dex: value(dex),
    stablecoins: value(stablecoins),
    tvlByCategory: value(protocols),
    status: value(status),
    ...(withPools ? { pools: value(pools) ?? null } : {}),
    failed: settled.flatMap((result) => (result.status === "rejected" ? [(result.reason as Error).message] : [])),
  };
}
