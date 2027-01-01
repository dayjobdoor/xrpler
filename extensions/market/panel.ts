import { visibleWidth } from "@earendil-works/pi-tui";
import { t } from "../i18n.ts";
import type { PriceReport, Sourced } from "./report.ts";
import { groupDigits } from "../text.ts";
import { link } from "../ui/card.ts";
import { innerWidth, ledgerText, pad, padStart, type Paint, panel, utcTime, wrapped } from "../ui/panel.ts";
import { CHART_FRESH_MS, priceDigits, type Quotes, staleMinutes } from "./price.ts";
import { exchangeLabel } from "./venues.ts";

const BLOCKS = "▁▂▃▄▅▆▇█";

/** Prices as unicode blocks, at most `width` wide: each cell is the last price of its slice of the series. */
export function sparkline(points: readonly number[], width: number): string {
  const cells = Math.min(Math.max(0, Math.floor(width)), points.length);
  if (!cells) return "";
  const sampled = Array.from({ length: cells }, (_, i) => points[Math.floor(((i + 1) * points.length) / cells) - 1]!);
  const low = Math.min(...sampled);
  const high = Math.max(...sampled);
  return sampled.map((p) => BLOCKS[high === low ? 3 : Math.round(((p - low) / (high - low)) * (BLOCKS.length - 1))]).join("");
}

/** The sources that quote in fiat besides CoinGecko, by the name to show; the text and the panel list them in this order. */
export const quoteSources = ({ exchanges }: Pick<PriceReport, "exchanges">): { name: string; result: Sourced<Quotes> }[] => [
  { name: exchangeLabel("bitstamp"), result: exchanges.bitstamp },
  { name: exchangeLabel("bitbank"), result: exchanges.bitbank },
];

const price = (value: number): string => groupDigits(value.toFixed(priceDigits(value)));

function change(theme: Paint, percent: number | undefined): string {
  if (percent === undefined) return "";
  return percent >= 0 ? theme.fg("success", `▲ ${percent.toFixed(2)}%`) : theme.fg("error", `▼ ${Math.abs(percent).toFixed(2)}%`);
}

/**
 * Prices as a widget: one aligned row per quote with its source on the right, a 24h sparkline when the report has a
 * chart, TradingView links, and a note for each source that failed.
 */
export function renderPricePanel({ theme, width, report, now = new Date() }: { theme: Paint; width: number; report: PriceReport; now?: Date }): string[] {
  type Row = { asset: string; amount: string; unit: string; change: string; source: string };
  // An answer reused across a rate limit says how old it is, as the venue panel does.
  const ago = (readAt: Date, freshMs?: number): string => {
    const minutes = staleMinutes({ readAt, now, freshMs });
    return minutes ? ` · ${t({ en: `${minutes} min ago`, ja: `${minutes} 分前の値` })}` : "";
  };
  const quoteRows = ({ quotes, readAt }: Quotes, source: string): Row[] =>
    quotes.map((q) => ({ asset: q.asset, amount: price(q.price), unit: q.fiat.toUpperCase(), change: change(theme, q.change24hPercent), source: `${source}${ago(readAt)}` }));
  const rows: Row[] = [];
  const notes: string[] = [];
  const { quotes, amm, chart } = report;

  if (quotes.status === "fulfilled") rows.push(...quoteRows(quotes.value, "CoinGecko"));
  else notes.push(theme.fg("error", (quotes.reason as Error).message));
  for (const { name, result } of quoteSources(report)) {
    if (result.status === "fulfilled") rows.push(...quoteRows(result.value, name));
    else if (result.status === "rejected") notes.push(theme.fg("error", (result.reason as Error).message));
  }
  if (amm.status === "fulfilled") {
    rows.push({
      asset: "XRP",
      amount: price(amm.value.price),
      unit: "RLUSD",
      change: "",
      source: `● XRPL AMM · ${ledgerText(amm.value.ledgerIndex)} · ${t({ en: "fee", ja: "手数料" })} ${amm.value.tradingFeePercent}%`,
    });
  } else if (amm.status === "rejected") notes.push(theme.fg("error", `XRPL AMM: ${(amm.reason as Error).message}`));

  const amountWidth = Math.max(0, ...rows.map((r) => r.amount.length));
  const changeWidth = Math.max(0, ...rows.map((r) => visibleWidth(r.change)));
  const lines = rows.map((r) =>
    `${theme.fg("accent", pad(r.asset, 4))} ${theme.fg("text", padStart(r.amount, amountWidth))} ${theme.fg("muted", pad(r.unit, 5))} ${pad(r.change, changeWidth)}  ${theme.fg("dim", r.source)}`,
  );

  if (chart.status === "fulfilled") {
    const { asset, fiat, points, readAt } = chart.value;
    const label = `${asset}/${fiat.toUpperCase()} 24h${ago(readAt, CHART_FRESH_MS)}`;
    const stats = `${t({ en: "low", ja: "安値" })} ${price(Math.min(...points))}  ${t({ en: "high", ja: "高値" })} ${price(Math.max(...points))}`;
    const spark = sparkline(points, Math.min(60, innerWidth(width) - visibleWidth(label) - 2 - 2 - visibleWidth(stats)));
    const color = points.at(-1)! >= points[0]! ? "success" : "error";
    lines.push(`${theme.fg("muted", label)}  ${theme.fg(color, spark)}  ${theme.fg("dim", stats)}`);
  } else if (chart.status === "rejected") notes.push(theme.fg("error", `${t({ en: "chart", ja: "チャート" })}: ${(chart.reason as Error).message}`));

  if (report.tradingView.length) {
    const links = report.tradingView.map(
      (l) => `${link({ text: l.symbol, url: l.chart })} ${theme.fg("dim", "·")} ${link({ text: t({ en: "technicals", ja: "テクニカル" }), url: l.technicals })}`,
    );
    lines.push(`${theme.fg("muted", "TradingView")}  ${links.join(theme.fg("dim", "   "))}`);
  }
  return panel({ theme, title: t({ en: "Prices", ja: "価格" }), right: quotes.status === "fulfilled" ? utcTime(quotes.value.readAt) : "", lines: [...lines, ...notes.flatMap((note) => wrapped(note, width))], width });
}
