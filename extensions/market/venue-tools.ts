import { arr, int, nullable, num, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { type ReadTool, readTool } from "../tool.ts";
import { abortable } from "../runtime.ts";
import { FIATS, staleness } from "./price.ts";
import { type Comparison, compareVenues, type Market } from "./venues.ts";

/** What rounds to nothing has no sign. */
export function signed(percent: number, digits: number): string {
  const text = percent.toFixed(digits);
  return `${Number(text) === 0 ? text.replace("-", "") : percent > 0 ? `+${text}` : text}%`;
}
/** Enough digits to tell venues apart: a tick is often the fifth. */
export const venuePrice = (value: number): string => (value < 10 ? value.toFixed(5) : value.toFixed(3));

export function formatComparison({ markets, ledger, readAt }: Comparison): string {
  return [
    ...markets.flatMap((market) => [marketTitle(market), ...market.venues.map((venue) => `${venueLine(venue)}${staleness({ readAt: venue.readAt, now: readAt })}`), ...(market.failed.length ? [`  Not read: ${market.failed.join("; ")}`] : []), ""]),
    ...(ledger ? [`XRPL rows: validated mainnet ledger ${ledger.ledgerIndex} via ${ledger.rpc}, priced in RLUSD, which can differ from a dollar. The AMM's bid and ask include its trading fee, for a small amount.`] : []),
    ...(markets.some((market) => market.venues.some((venue) => venue.fromMedianPercent === null))
      ? ["Rows marked rate-limited are the exchange's last answer, not its price now: they are not in the median, highest bid or lowest ask."]
      : []),
    `Read ${readAt.toISOString()}, exchange answers kept for up to a minute. Bids and asks leave out each exchange's trading fee, and moving XRP or money between venues costs more: a gap here is not a profit.`,
  ].join("\n");
}

const marketTitle = ({ fiat, venues, current }: Market): string =>
  current === null
    ? `XRP/${fiat.toUpperCase()}: no current answer from any venue.`
    : `XRP/${fiat.toUpperCase()}, ${venues.length} venues, median ${venuePrice(current.median)}. Highest bid: ${current.bestBid}. Lowest ask: ${current.bestAsk}.`;

const venueLine = (v: Market["venues"][number]): string =>
  `- ${v.name}: bid ${venuePrice(v.bid)} ask ${venuePrice(v.ask)} ${v.quote}, spread ${v.spreadPercent.toFixed(3)}%${v.fromMedianPercent === null ? "" : `, ${signed(v.fromMedianPercent, 3)} from median`}${v.volume24hXrp === null ? "" : `, 24h volume ${Math.round(v.volume24hXrp).toLocaleString("en-US")} XRP`}${v.change24hPercent === null ? "" : `, ${signed(v.change24hPercent, 2)} 24h`}`;

export const venueTools: ReadTool[] = [
  readTool({
    name: "xrpl_markets",
    label: "XRP across markets",
    description:
      "Compare XRP's live bid, ask, spread and 24h volume across exchanges, per currency: USD (Kraken, Coinbase, Bitstamp, Bitfinex, Gemini, Crypto.com), EUR (Kraken, Coinbase, Bitstamp, Bitvavo, OKX, Binance), JPY (bitbank, GMO Coin, bitFlyer, BitTrade, Binance), with the XRPL's own XRP/RLUSD order book and AMM beside the dollar venues. Public tickers, no keys.",
    promptSnippet: "XRP bid, ask, spread and volume compared across 13 exchanges, the XRPL DEX and the AMM",
    promptGuidelines: ["Do not call a gap between xrpl_markets venues a profit: fees, transfers and RLUSD's own price are not in it."],
    parameters: obj({ fiats: opt(arr(oneOf(FIATS), { minItems: 1, description: "Default: usd, jpy and eur" })) }),
    output: obj({
      readAt: str({ description: "When the reads began" }),
      markets: arr(
        obj({
          fiat: oneOf(FIATS),
          current: nullable(
            obj({
              median: num({ description: "Median of the current venues' mid prices" }),
              bestBid: str({ description: "Venue with the highest bid" }),
              bestAsk: str({ description: "Venue with the lowest ask" }),
            }),
            { description: "null when no venue answered with a current price" },
          ),
          venues: arr(
            obj({
              name: str(),
              kind: oneOf(["exchange", "ledger"]),
              quote: str({ description: "RLUSD on the ledger, else the currency" }),
              bid: num(),
              ask: num(),
              spreadPercent: num(),
              fromMedianPercent: nullable(num({ description: "null for a rate-limited venue's old answer, which is also out of current" })),
              volume24hXrp: nullable(num()),
              change24hPercent: nullable(num()),
              readAt: str({ description: "When this venue answered" }),
            }),
          ),
          failed: arr(str()),
        }),
      ),
      ledger: nullable(obj({ ledgerIndex: int(), rpc: str() })),
    }),
    async run({ fiats }, { signal }) {
      const comparison = await compareVenues({ fiats: [...new Set(fiats ?? FIATS)], signal, fetcher: abortable(signal) });
      const markets = comparison.markets.map((market) => ({ ...market, venues: market.venues.map((venue) => ({ ...venue, readAt: venue.readAt.toISOString() })) }));
      return { text: formatComparison(comparison), structured: { ...comparison, markets, readAt: comparison.readAt.toISOString() } };
    },
  }),
];
