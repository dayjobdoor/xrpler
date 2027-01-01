import { t } from "../i18n.ts";
import { groupDigits } from "../text.ts";
import { ledgerText, pad, padStart, type Paint, panel, utcTime, wrapped } from "../ui/panel.ts";
import { staleMinutes } from "./price.ts";
import { signed, venuePrice } from "./venue-tools.ts";
import type { Comparison, Market } from "./venues.ts";

/** Every venue of each currency, highest bid first, with the best bid and ask marked. */
export function renderComparison({ theme, width, view }: { theme: Paint; width: number; view: Comparison }): string[] {
  return panel({
    theme,
    title: t({ en: "XRP across markets", ja: "XRP の市場比較" }),
    right: utcTime(view.readAt),
    note: `${t({ en: "Fees and transfers not included", ja: "手数料と送金の費用は含みません" })}${view.ledger ? ` · XRPL ${ledgerText(view.ledger.ledgerIndex)} (RLUSD)` : ""}`,
    lines: view.markets.flatMap((market, i) => [...(i ? [null] : []), ...marketRows({ theme, width, market, readAt: view.readAt })]),
    width,
  });
}

function marketRows({ theme, width, market, readAt }: { theme: Paint; width: number; market: Market; readAt: Date }): string[] {
  const { fiat, venues, current, failed } = market;
  const head = `XRP/${fiat.toUpperCase()}${current === null ? "" : `  ${t({ en: "median", ja: "中央値" })} ${venuePrice(current.median)}`}`;
  return [
    `${theme.fg("text", pad(head, 34))}${theme.fg("dim", `${padStart(t({ en: "bid", ja: "売れる値" }), 8)} ${padStart(t({ en: "ask", ja: "買える値" }), 9)} ${padStart(t({ en: "spread", ja: "差" }), 7)} ${padStart(t({ en: "24h vol", ja: "24h 出来高" }), 12)}`)}`,
    ...venues.map((v) => {
      const minutes = staleMinutes({ readAt: v.readAt, now: readAt });
      const off =
        v.fromMedianPercent === null
          ? theme.fg("warning", pad(t({ en: `${minutes} min ago`, ja: `${minutes} 分前の値` }), 15))
          : theme.fg(Math.abs(v.fromMedianPercent) >= 0.5 ? "warning" : "dim", pad(padStart(signed(v.fromMedianPercent, 2), 7), 15));
      const bid = theme.fg(v.name === current?.bestBid ? "success" : "text", padStart(venuePrice(v.bid), 8));
      const ask = theme.fg(v.name === current?.bestAsk ? "success" : "text", padStart(venuePrice(v.ask), 9));
      const volume = v.volume24hXrp === null ? "—" : groupDigits(String(Math.round(v.volume24hXrp)));
      return `  ${theme.fg(v.kind === "ledger" ? "accent" : "muted", pad(v.name, 16))} ${off}${bid} ${ask} ${theme.fg("dim", `${padStart(`${v.spreadPercent.toFixed(3)}%`, 7)} ${padStart(volume, 12)}`)}`;
    }),
    ...(failed.length ? wrapped(theme.fg("warning", `${t({ en: "not read", ja: "読めなかった市場" })}: ${failed.join("; ")}`), width) : []),
  ];
}
