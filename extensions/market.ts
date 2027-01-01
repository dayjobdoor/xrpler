import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { arr, bool, int, lit, nullable, num, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-schema";
import { currentLang, LANGS } from "./i18n.ts";
import { abortable } from "./runtime.ts";
import { DEFAULT_NEWS_QUERY, DEFAULT_NEWS_SOURCE, fetchNews, formatAge, type News, NEWS_SOURCES, PRIMARY_NOTE, TOPIC } from "./market/news.ts";
import { quoteSources, sparkline } from "./market/panel.ts";
import { CHART_FRESH_MS, FIATS, formatQuote, priceDigits, type Quotes, staleness } from "./market/price.ts";
import { type PriceReport, readPrices, type Sourced } from "./market/report.ts";
import { outputSchema, XRPLER } from "./namespace.ts";
import { utcMinute } from "./text.ts";

const PriceParams = obj({
  assets: opt(arr(oneOf(["XRP", "XAH"]), { minItems: 1, description: "Default: XRP and XAH" })),
  fiats: opt(arr(oneOf(FIATS), { minItems: 1, description: "Default: usd and jpy" })),
  amm: opt(bool({ description: "Also read XRP's price in RLUSD from the XRPL mainnet AMM pool (default true)" })),
  chart: opt(bool({ description: "Also return the last 24h of the first asset in the first fiat (CoinGecko market_chart) as a sparkline (default false)" })),
});
const NewsParams = obj({
  source: opt(oneOf(NEWS_SOURCES, {
    description:
      "official: primary sources only, each with its publisher's date: the xrpl.org blog, GA releases of xrpld, Clio, xrpl.js, xrpl-py and xahaud, new XRPL-Standards (XLS) pull requests, XRPL Labs / Xaman status incidents, amendments gaining a majority or activating; start here for what is new. Default. filings: SEC EDGAR filings naming XRP (8-K, S-1 and S-1/A, 10-Q, 10-K, 424B3; needs XRPLER_SEC_CONTACT) and Japanese regulators' notices (金融庁 on crypto, JVCEA). media: crypto outlets' own feeds (en: crypto.news, The Block, Decrypt, RippleX; ja: CoinPost, 新しい経済, Crypto Times, plus crypto.news in English), their latest articles with titles matching the query. coinpost: CoinPost's XRP articles (Japanese); only when the user names CoinPost. google: Google News search; only when the user names Google News",
  })),
  query: opt(
    str({
      description: `Search words. Default: official, all (a query keeps titles with any of its words); filings, SEC full-text search for "XRP" (a query replaces it; the FSA and JVCEA notices are not narrowed); media and coinpost, titles with any of ${TOPIC}; google ${DEFAULT_NEWS_QUERY}`,
    }),
  ),
  lang: opt(oneOf(LANGS, { description: "For google and media: en or ja; default the user's language" })),
  limit: opt(int({ minimum: 1, maximum: 20, description: "Default 8" })),
});

// What codemode scripts receive instead of the text (outputSchema + structuredContent).
const QuotesRead = { readAt: str(), quotes: arr(obj({ asset: str(), fiat: str(), price: num(), change24hPercent: nullable(num()), volume24h: nullable(num({ description: "All venues CoinGecko counts, in fiat; null from the exchanges' own tickers" })) })) };
const Failed = obj({ status: lit("failed"), error: str() });
const Skipped = obj({ status: lit("skipped"), reason: str({ description: "Not asked for, or not traded there" }) });
const PriceOutput = obj({
  coingecko: union([obj({ status: lit("read"), ...QuotesRead }), Failed]),
  bitstamp: union([obj({ status: lit("read"), ...QuotesRead }), Failed, Skipped]),
  bitbank: union([obj({ status: lit("read"), ...QuotesRead }), Failed, Skipped]),
  amm: union([obj({ status: lit("read"), pair: str(), price: num(), ledgerIndex: num(), tradingFeePercent: num() }), Failed, Skipped]),
  chart: union([
    obj({ status: lit("read"), asset: str(), fiat: str(), from: str(), to: str(), low: num(), high: num(), points: arr(num()), source: str() }),
    Failed,
    Skipped,
  ]),
  tradingView: arr(obj({ symbol: str(), chart: str(), technicals: str() }), { description: "Links only: TradingView has no public data API" }),
});
const NewsOutput = obj({
  primary: bool({ description: "Primary sources (official, filings): the publishers' own posts, releases and filings, not press" }),
  headlines: arr(obj({ title: str(), source: nullable(str()), url: str(), published: nullable(str()) })),
  failed: arr(str(), { description: "Feeds that did not answer: headlines may be missing" }),
});

export default function market(pi: ExtensionAPI) {
  pi.registerTool({
    name: "xrpl_price",
    label: "XRP / XAH price",
    description:
      "How much XRP and XAH are worth now in dollars, yen (JPY) or euros, with the 24h change and the worldwide 24h trading volume: CoinGecko's prices, XRP's last trade on Bitstamp (USD, EUR) and bitbank (JPY), XRP's price in RLUSD from the XRPL mainnet XRP/RLUSD AMM pool, an optional 24h sparkline, and TradingView chart/technicals links. Say which source each number comes from.",
    promptSnippet: "XRP and XAH prices and worldwide 24h volume: CoinGecko, Bitstamp, bitbank, XRPL AMM pool; 24h sparkline; TradingView links",
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: PriceParams,
    outputSchema: outputSchema(PriceOutput),
    async execute(_id, params: Static<typeof PriceParams>, signal) {
      const report = await readPrices({ assets: [...new Set(params.assets ?? (["XRP", "XAH"] as const))], fiats: [...new Set(params.fiats ?? (["usd", "jpy"] as const))], amm: params.amm ?? true, chart: params.chart ?? false, signal });
      return { content: [{ type: "text" as const, text: formatPrices(report) }], details: undefined, structuredContent: priceOutput(report) };
    },
  });

  pi.registerTool({
    name: "xrpl_news",
    label: "XRPL news",
    description:
      "What is new on the XRP Ledger, XRP and Xahau (or any query), newest first, each with its date, source and link. The default source, official, has primary sources only (xrpl.org blog, GA releases of xrpld, Clio, xrpl.js, xrpl-py and xahaud, XLS pull requests, XRPL Labs status incidents, amendments gaining a majority or activating). filings: SEC EDGAR filings naming XRP and Japanese regulators' (FSA, JVCEA) notices. Press: crypto outlets' own feeds, CoinPost (Japanese), Google News in English or Japanese. All free, no key. Press headlines are third-party reporting, not verified facts.",
    promptSnippet: "What's new on XRPL / XRP / Xahau: official primary sources first (xrpl.org blog, releases, XLS PRs, status incidents), SEC / FSA / JVCEA filings, then press headlines",
    promptGuidelines: [
      "For what is new on the XRPL, call xrpl_news with source official first; filings for ETFs, SEC filings or Japanese regulation; press (media) only for what primary sources lack; coinpost or google only when the user names them.",
      "For a named project, an incident or a theft, read the xrpl-knowledge skill as well: feeds and searches miss or confuse them. Dates and rates of law or tax come from that skill or xrpl-tax, never from a headline: outlets still print a superseded 2027 start of Japan's 20% tax. Evernode (hosting on Xahau) is not Evernorth (a company that holds XRP).",
      "Say what an XLS number is about only from the item itself or xrpl_xls, not from memory.",
      "Present press headlines as reporting by the named outlet, with its link; never as established fact. Give every item's date.",
    ],
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: NewsParams,
    outputSchema: outputSchema(NewsOutput),
    async execute(_id, params: Static<typeof NewsParams>, signal) {
      const news = await fetchNews({ source: params.source, query: params.query, lang: params.lang ?? currentLang(), limit: params.limit, fetcher: abortable(signal) });
      // Feeds cut off by it count as failed, which would read as an answer.
      signal?.throwIfAborted();
      const source = params.source ?? DEFAULT_NEWS_SOURCE;
      const lines = news.headlines.map((h) => `- ${h.title} (${[h.source, newsDate(h.published)].filter(Boolean).join(", ")})\n  ${h.url}`);
      if (!lines.length) lines.push("No headlines found.");
      if (news.failed.length) lines.push(`Not read: ${news.failed.join("; ")}`);
      const note = PRIMARY_NOTE[source];
      if (note) lines.unshift(note);
      return { content: [{ type: "text" as const, text: lines.join("\n") }], details: undefined, structuredContent: newsOutput(news, note !== undefined) };
    },
  });
}

const failure = (result: { reason: unknown }): string => (result.reason as Error).message;

export function formatPrices({ quotes, exchanges, amm, chart, tradingView }: PriceReport): string {
  const lines =
    quotes.status === "fulfilled"
      ? quotes.value.quotes.map((quote) => `${formatQuote(quote)} · via CoinGecko${staleness({ readAt: quotes.value.readAt })}`)
      : [failure(quotes)];
  for (const { name, result } of quoteSources({ exchanges })) {
    if (result.status === "fulfilled") lines.push(...result.value.quotes.map((quote) => `${formatQuote(quote)} · via ${name}${staleness({ readAt: result.value.readAt })}`));
    else if (result.status === "rejected") lines.push(failure(result));
  }
  if (amm.status === "rejected") lines.push(`XRPL AMM: ${failure(amm)}`);
  else if (amm.status === "fulfilled") lines.push(`XRP ${amm.value.price.toFixed(4)} RLUSD · XRPL mainnet AMM pool, ledger ${amm.value.ledgerIndex}, fee ${amm.value.tradingFeePercent}%`);
  if (chart.status === "fulfilled") {
    const { asset, fiat, points, from, to, source, readAt } = chart.value;
    const digits = priceDigits(points[0]!);
    lines.push(
      `${asset}/${fiat.toUpperCase()} 24h ${sparkline(points, 48)} low ${Math.min(...points).toFixed(digits)} high ${Math.max(...points).toFixed(digits)} (${from.toISOString()} – ${to.toISOString()}) · via CoinGecko ${source}${staleness({ readAt, freshMs: CHART_FRESH_MS })}`,
    );
  } else if (chart.status === "rejected") lines.push(`Chart: ${failure(chart)}`);
  if (tradingView.length) lines.push(`TradingView (links only, no data API): ${tradingView.map((link) => `${link.symbol} ${link.chart}`).join(" · ")}`);
  return lines.join("\n");
}

const quotesOutput = (quotes: Quotes) => ({
  status: "read" as const,
  readAt: quotes.readAt.toISOString(),
  quotes: quotes.quotes.map((q) => ({ ...q, change24hPercent: q.change24hPercent ?? null, volume24h: q.volume24h ?? null })),
});

/** A settled source as codemode sees it: read, failed, or skipped (not asked for). */
function sourced<T, R>(result: Sourced<T>, read: (value: T) => R): R | { status: "failed"; error: string } | { status: "skipped"; reason: string } {
  if (result.status === "fulfilled") return read(result.value);
  return result.status === "rejected" ? { status: "failed", error: failure(result) } : result;
}

function priceOutput({ quotes, exchanges, amm, chart, tradingView }: PriceReport): Static<typeof PriceOutput> {
  return {
    coingecko: quotes.status === "fulfilled" ? quotesOutput(quotes.value) : { status: "failed", error: failure(quotes) },
    bitstamp: sourced(exchanges.bitstamp, quotesOutput),
    bitbank: sourced(exchanges.bitbank, quotesOutput),
    amm: sourced(amm, (value) => ({ status: "read" as const, pair: "XRP/RLUSD", ...value })),
    chart: sourced(chart, ({ asset, fiat, from, to, points, source }) => ({
      status: "read" as const,
      asset,
      fiat,
      from: from.toISOString(),
      to: to.toISOString(),
      low: Math.min(...points),
      high: Math.max(...points),
      points,
      source,
    })),
    tradingView,
  };
}

/** The time and the age. A source dated by day only (blog posts, filings) reads as that day's midnight UTC, shown as the day. */
function newsDate(published: Date | undefined): string {
  if (!published) return "undated";
  return `${utcMinute(published).replace(" 00:00 UTC", "")}, ${formatAge(published)} ago`;
}

function newsOutput({ headlines, failed }: News, primary: boolean): Static<typeof NewsOutput> {
  return { primary, headlines: headlines.map((h) => ({ title: h.title, source: h.source ?? null, url: h.url, published: h.published?.toISOString() ?? null })), failed };
}
