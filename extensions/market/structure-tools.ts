import { arr, bool, int, nullable, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { type ReadTool, readTool } from "../tool.ts";
import { decimalMul } from "../decimal.ts";
import { abortable } from "../runtime.ts";
import { groupDigits } from "../text.ts";
import { type Derivatives, readDerivatives } from "./derivatives.ts";
import { type Ecosystem, readEcosystem } from "./ecosystem.ts";

const usd = (whole: string): string => (whole.startsWith("-") ? `-$${groupDigits(whole.slice(1))}` : `$${groupDigits(whole)}`);

export function formatDerivatives({ readAt, perps, cot, failed }: Derivatives): string {
  const lines = [`XRP perpetuals, read ${readAt.toISOString()}. Each venue reports its own contract; the venues are not added up.`];
  for (const p of perps) {
    const usdNote = p.usdFrom === "venue" ? "" : " (open interest × mark price)";
    lines.push(
      `- ${p.venue} ${p.instrument}: funding ${decimalMul(p.fundingRate, "100")}% per ${p.fundingHours}h (${p.fundingBasis}), ${p.fundingAnnualPercent.toFixed(2)}% a year at that rate (× ${8760 / p.fundingHours}, no compounding); open interest ${groupDigits(p.openInterestXrp)} XRP, ${usd(p.openInterestUsd)}${usdNote}; at ${p.time.toISOString()}`,
    );
  }
  if (!perps.length) lines.push("No venue answered.");
  lines.push("Positive funding: longs pay shorts. The yearly figure repeats the current rate; it is not a forecast. The venues' caps and base rates are not in this answer.");
  if (cot) {
    lines.push("", `CFTC Commitments of Traders (Traders in Financial Futures, futures only), report date ${cot.reportDate}, positions in contracts:`);
    for (const r of cot.rows) {
      const change = r.openInterestChange === null ? "change unknown" : `${r.openInterestChange.startsWith("-") ? "" : "+"}${groupDigits(r.openInterestChange)} on the previous report`;
      const side = ({ long, short }: { long: string; short: string }) => `${groupDigits(long)} long / ${groupDigits(short)} short`;
      lines.push(`- ${r.market}, ${r.contractUnits}: open interest ${groupDigits(r.openInterest)} (${change}); leveraged funds ${side(r.leveragedFunds)}; asset managers ${side(r.assetManagers)}; dealers ${side(r.dealers)}`);
    }
    lines.push("Source: publicreporting.cftc.gov dataset gpe5-46if. Contract sizes differ per market, so the rows do not add up.");
  }
  if (failed.length) lines.push(`Not read: ${failed.join("; ")}`);
  return lines.join("\n");
}

export function formatEcosystem({ readAt, chains, dex, stablecoins, tvlByCategory, status, pools, failed }: Ecosystem): string {
  const lines = [`XRP Ledger value and trading, read ${readAt.toISOString()}.`];
  if (chains)
    lines.push(
      `TVL (DefiLlama chain totals by its default method, which leaves out exchange wallets, bridges and CeDeFi among others): ${chains.length ? chains.map((c) => `${c.name} ${usd(c.tvlUsd)}`).join("; ") : "DefiLlama lists neither XRPL nor XRPL EVM"}.`,
    );
  if (dex)
    lines.push(
      `DEX volume on XRPL (DefiLlama, in USD, counting what its adapters count): 24h ${dex.volume24hUsd === null ? "unknown" : usd(dex.volume24hUsd)}, 7d ${dex.volume7dUsd === null ? "unknown" : usd(dex.volume7dUsd)}. 24h by protocol: ${dex.volumeByProtocol.map((p) => `${p.name} (${p.category}${p.countedInTotal ? "" : ", not in the total: its trades are already counted under another protocol"}) ${p.volume24hUsd === null ? "unknown" : usd(p.volume24hUsd)}`).join("; ") || "none listed"}.${dex.volume24hGap ? ` The 24h total less the protocols counted in it: ${usd(dex.volume24hGap.usd)}. ${dex.volume24hGap.reason}` : ""} Token trackers count trades differently: name the source with any volume.`,
    );
  if (stablecoins)
    lines.push(
      `Stablecoins on XRPL (DefiLlama circulating, in each peg's own unit): ${stablecoins.map((s) => `${s.symbol} (${s.name}, ${s.mechanism}) ${groupDigits(s.circulating)} ${s.peg}`).join("; ") || "none listed"}.`,
    );
  if (tvlByCategory) {
    lines.push("Largest protocols by category (DefiLlama protocol TVL on the chain it calls Ripple, each by its own adapter, so they do not add up to the chain TVL; CEX rows are exchange wallets DefiLlama tracks):");
    for (const c of tvlByCategory) lines.push(`- ${c.category}: ${c.top.map((p) => `${p.name} ${usd(p.tvlUsd)}`).join("; ")}${c.more ? `; ${c.more} more` : ""}`);
  }
  if (pools) {
    lines.push("Largest AMM pools by value (DefiLlama's estimate in USD; `xrpl_amm` reads a pool's reserves from the ledger). Size says nothing about whether a token is real:");
    for (const [i, p] of pools.entries()) lines.push(`${i + 1}. ${p.symbol} ${usd(p.tvlUsd)}: ${p.assets.join(" / ")}`);
  }
  if (status) {
    const open = status.incidents.map((i) => `${i.name} (${i.status}, impact ${i.impact}, updated ${i.updated}${i.link ? `, ${i.link}` : ""})`);
    lines.push(
      `Service status (status.xrpl-labs.com, XRPL Labs' page for xrplcluster.com, its public nodes and Xaman): ${status.description}. ${status.components.map((c) => `${c.name}: ${c.status}`).join("; ")}. ${open.length ? `Open incidents: ${open.join("; ")}` : "No open incident."}`,
    );
  }
  if (failed.length) lines.push(`Not read: ${failed.join("; ")}`);
  return lines.join("\n");
}

const side = obj({ long: str(), short: str() });

export const structureTools: ReadTool[] = [
  readTool({
    name: "xrpl_derivatives",
    label: "XRP derivatives",
    description:
      "Funding rates and open interest of XRP perpetuals by venue, and CME/Coinbase positioning: Binance, Bybit, OKX, Hyperliquid and Deribit each with its funding rate, period, the rate over a year without compounding, open interest in XRP and USD and the venue's time; plus the CFTC's latest weekly Commitments of Traders rows that name XRP. Each venue reports its own numbers; none are summed. Public APIs, no keys.",
    promptSnippet: "XRP perpetual funding and open interest per venue, and the CFTC's weekly XRP futures positions",
    promptGuidelines: ["Never add xrpl_derivatives venues into one 'global' open interest or funding: each venue reports its own contract.", "For XRP funding or open interest call xrpl_derivatives, not an exchange's API by hand: it reads five venues and the CFTC at once."],
    parameters: obj({}),
    output: obj({
      readAt: str({ description: "When the reads began" }),
      perps: arr(
        obj({
          venue: str(),
          instrument: str(),
          fundingRate: str({ description: "Fraction per fundingHours, exact as the venue sent it" }),
          fundingHours: int(),
          fundingBasis: str({ description: "Which rate the venue shows: current period, next settlement, current hour, or paid over the last 8 hours" }),
          fundingAnnualPercent: num({ description: "fundingRate × periods in 365 days × 100, no compounding" }),
          openInterestXrp: str(),
          openInterestUsd: str({ description: "Whole units of the contract's quote stablecoin (USDT or USDC), taken as dollars" }),
          usdFrom: oneOf(["venue", "open interest × mark price"]),
          time: str({ description: "The venue's timestamp; Hyperliquid's is when it answered, as it sends none" }),
        }),
      ),
      cot: nullable(
        obj({
          reportDate: str(),
          rows: arr(obj({ market: str(), contractUnits: str(), openInterest: str(), openInterestChange: nullable(str({ description: "null in a market's first reported week" })), dealers: side, assetManagers: side, leveragedFunds: side })),
        }),
        { description: "CFTC Traders in Financial Futures, futures only; null when the CFTC did not answer" },
      ),
      failed: arr(str({ description: "Each source that did not answer, by name" })),
    }),
    async run(_, { signal }) {
      const view = await readDerivatives({ fetcher: abortable(signal) });
      signal?.throwIfAborted();
      return {
        text: formatDerivatives(view),
        structured: { ...view, readAt: view.readAt.toISOString(), perps: view.perps.map((p) => ({ ...p, time: p.time.toISOString() })) },
      };
    },
  }),
  readTool({
    name: "xrpl_ecosystem",
    label: "XRPL ecosystem",
    description:
      "How much value and trading is on the XRP Ledger: TVL of XRPL and XRPL EVM, XRPL DEX volume, stablecoins on XRPL by asset, the largest protocols by category and, with `pools`, the 15 largest AMM pools, each as DefiLlama counts it; plus XRPL Labs' status page for xrplcluster.com, its public nodes and Xaman. Public APIs, no keys.",
    promptSnippet: "XRPL TVL, DEX volume, stablecoins, largest protocols and largest AMM pools (DefiLlama), and xrplcluster/Xaman status",
    promptGuidelines: ["Name DefiLlama with every xrpl_ecosystem figure: other trackers count TVL and volume differently.", "To rank AMM pools call xrpl_ecosystem with pools: true: no ledger request lists them, so do not crawl a node or an explorer."],
    parameters: obj({ pools: opt(bool({ description: "Also list the 15 largest AMM pools (a larger download)" })) }),
    output: obj({
      readAt: str({ description: "When the reads began" }),
      chains: nullable(arr(obj({ name: str({ description: "DefiLlama's chain name" }), tvlUsd: str({ description: "Whole dollars" }) }))),
      dex: nullable(
        obj({
          volume24hUsd: nullable(str()),
          volume7dUsd: nullable(str()),
          volumeByProtocol: arr(
            obj({ name: str(), category: str(), volume24hUsd: nullable(str()), countedInTotal: bool({ description: "false: its trades are already counted under another protocol, so the totals leave it out" }) }),
          ),
          volume24hGap: nullable(
            obj({ usd: str({ description: "volume24hUsd less the protocols counted in it; may be negative" }), reason: str() }, { description: "null: they add up, or the total is unknown" }),
          ),
        }, { description: "Dollar figures are cut to whole dollars, so added up they can be a few dollars short" }),
      ),
      stablecoins: nullable(arr(obj({ name: str(), symbol: str(), peg: str({ description: "DefiLlama's peg name; circulating is in this unit" }), mechanism: str(), circulating: str() }))),
      tvlByCategory: nullable(
        arr(
          obj({
            category: str(),
            top: arr(obj({ name: str(), tvlUsd: str({ description: "On the chain DefiLlama calls Ripple, whole dollars" }) })),
            more: int(),
          }),
        ),
      ),
      status: nullable(
        obj({
          description: str(),
          components: arr(obj({ name: str(), status: str() })),
          incidents: arr(obj({ name: str(), status: str(), impact: str(), updated: str(), link: nullable(str()) })),
        }),
      ),
      pools: opt(nullable(arr(obj({ symbol: str(), assets: arr(str({ description: "XRP or CODE.rIssuer, as xrpl_amm takes them" })), tvlUsd: str({ description: "Whole dollars" }) })), { description: "Only when asked for" })),
      failed: arr(str({ description: "Each source that did not answer, by name" })),
    }),
    async run({ pools }, { signal }) {
      const view = await readEcosystem({ pools, fetcher: abortable(signal) });
      signal?.throwIfAborted();
      return { text: formatEcosystem(view), structured: { ...view, readAt: view.readAt.toISOString() } };
    },
  }),
];
