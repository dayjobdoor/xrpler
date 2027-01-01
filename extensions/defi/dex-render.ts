import { t } from "../i18n.ts";
import { groupDigits, shorten, utcMinute } from "../text.ts";
import { bar, hostOf, innerWidth, ledgerText, pad, padStart, type Paint, panel, wrapped } from "../ui/panel.ts";
import { assetName } from "./asset.ts";
import { type AmmView, type BookView, formatQuantity, formatPercent, formatPrice } from "./dex-tools.ts";

/**
 * The book as a ladder: asks above (the best nearest the middle), the spread, bids below, each level with a bar of its
 * base amount; then the AMM's price and fee, and depth within 2% of mid. At most 2·rows + 8 lines.
 */
export function renderBook({ theme, width, view, rows = 7 }: { theme: Paint; width: number; view: BookView; rows?: number }): string[] {
  const [b, q] = [assetName(view.base), assetName(view.quote)];
  const asks = view.asks.slice(0, rows).reverse();
  const bids = view.bids.slice(0, rows);
  const shown = [...asks, ...bids];
  const priceW = Math.max(8, ...shown.map((l) => formatPrice(l.price).length));
  const amountW = Math.max(8, ...shown.flatMap((l) => [formatQuantity(l.base).length, formatQuantity(l.quote).length]));
  const offersW = 4;
  const barW = Math.max(4, Math.min(30, innerWidth(width) - (priceW + 2 + amountW + 2 + amountW + 2 + offersW + 2)));
  const max = Math.max(0, ...shown.map((l) => l.base));
  const row = (l: BookView["bids"][number], color: "success" | "error") =>
    `${theme.fg(color, padStart(formatPrice(l.price), priceW))}  ${theme.fg("text", padStart(formatQuantity(l.base), amountW))}  ${theme.fg("muted", padStart(formatQuantity(l.quote), amountW))}  ${theme.fg("dim", padStart(String(l.offers), offersW))}  ${bar({ theme, ratio: l.base / max, width: barW, color })}`;
  const empty = (text: string) => theme.fg("dim", text);
  const { amm, mid } = view;
  const spreadText =
    mid === null
      ? t({ en: "no spread: one side is empty", ja: "片側が空のためスプレッドなし" })
      : `${t({ en: "spread", ja: "スプレッド" })} ${formatPercent(mid.spreadPercent)} · mid ${formatPrice(mid.price)}`;
  const ammText =
    amm.status === "pool"
      ? `AMM ${formatPrice(amm.spotPrice)} · ${t({ en: "fee", ja: "手数料" })} ${formatPercent(amm.tradingFeePercent)} · ${formatQuantity(Number(amm.reserve))} ${b} / ${formatQuantity(Number(amm.reserve2))} ${q}`
      : {
          empty: t({ en: "the AMM is empty: no reserves", ja: "AMM は空です（準備金なし）" }),
          frozen: t({ en: "the AMM holds a frozen asset: it trades nothing", ja: "AMM の資産が凍結されています（取引されません）" }),
          none: t({ en: "no AMM for this pair", ja: "このペアの AMM はありません" }),
          notEnabled: t({ en: "AMMs are not enabled here", ja: "このネットワークでは AMM は無効です" }),
          excluded: t({ en: "AMM not used in a permissioned domain", ja: "許可型ドメインでは AMM は使われません" }),
        }[amm.status];
  const pooled = amm.status === "pool" ? amm.depth : null;
  const depthText = mid
    ? `±2%: ${t({ en: "bids", ja: "買い" })} ${formatQuantity(mid.depth.bids.base + (pooled?.bidsBase ?? 0))} ${b} · ${t({ en: "asks", ja: "売り" })} ${formatQuantity(mid.depth.asks.base + (pooled?.asksBase ?? 0))} ${b}${amm.status === "pool" ? ` (${t({ en: "book + AMM", ja: "板 + AMM" })})` : ""}`
    : undefined;
  const lines = [
    theme.fg("dim", `${padStart(`${q}/${b}`, priceW)}  ${padStart(b, amountW)}  ${padStart(q, amountW)}  ${padStart("#", offersW)}`),
    ...(asks.length ? asks.map((l) => row(l, "error")) : [empty(t({ en: "no asks", ja: "売り注文なし" }))]),
    `${theme.fg("borderMuted", "──")} ${theme.fg("muted", spreadText)} ${theme.fg("borderMuted", "──")}`,
    ...(bids.length ? bids.map((l) => row(l, "success")) : [empty(t({ en: "no bids", ja: "買い注文なし" }))]),
    null,
    theme.fg(amm.status === "pool" ? "accent" : "dim", ammText),
    ...(depthText ? [theme.fg("muted", depthText)] : []),
  ];
  return panel({ theme, network: view.network, title: `${b}/${q} ${t({ en: "book", ja: "板" })}`, right: ledgerText(view.ledgerIndex), note: hostOf(view.rpc), lines, width });
}

/** The pool: reserves, price both ways, fee, LP supply, fee votes with weight bars, and the auction slot. */
export function renderAmm({ theme, width, view }: { theme: Paint; width: number; view: AmmView }): string[] {
  const [a, a2] = [assetName(view.asset), assetName(view.asset2)];
  const frame = { theme, network: view.network, title: `${a}/${a2} AMM`, right: ledgerText(view.ledgerIndex), note: hostOf(view.rpc), width };
  if (view.status !== "pool") {
    const text =
      view.status === "none"
        ? t({ en: "No AMM for this pair. AMMCreate makes one; its fee is one owner reserve.", ja: "このペアの AMM はありません。AMMCreate で作れます（手数料はオーナー準備金 1 つ分）。" })
        : view.status === "empty"
          ? t({ en: "The AMM is empty: no reserves, no price, no trades until refilled.", ja: "この AMM は空です。準備金がなく、補充されるまで価格も取引もありません。" })
          : t({ en: "AMMs are not enabled on Xahau.", ja: "Xahau では AMM は有効ではありません。" });
    return panel({ ...frame, lines: wrapped(theme.fg("muted", text), width) });
  }
  const { pool } = view;
  const [r, r2] = [Number(pool.reserve), Number(pool.reserve2)];
  const slot = pool.auctionSlot;
  const votes = pool.voteSlots.slice(0, 8);
  const accountW = 13;
  const barW = Math.max(4, Math.min(24, innerWidth(width) - (2 + accountW + 2 + 8 + 2 + 8 + 2)));
  const maxWeight = Math.max(0, ...votes.map((v) => v.weightPercent));
  const frozen = [pool.assetFrozen && a, pool.asset2Frozen && a2].filter(Boolean);
  const lines = [
    `${theme.fg("muted", t({ en: "pool", ja: "プール" }))} ${theme.fg("text", shorten(pool.account))}  ${theme.fg("muted", t({ en: "fee", ja: "手数料" }))} ${theme.fg("accent", formatPercent(pool.tradingFee / 1000))}`,
    `${theme.fg("text", `${groupDigits(pool.reserve)} ${a}`)}  ${theme.fg("dim", "·")}  ${theme.fg("text", `${groupDigits(pool.reserve2)} ${a2}`)}`,
    `${theme.fg("accent", `${formatPrice(r2 / r)} ${a2}/${a}`)}  ${theme.fg("dim", "·")}  ${theme.fg("muted", `${formatPrice(r / r2)} ${a}/${a2}`)}`,
    `${theme.fg("muted", "LP")} ${theme.fg("text", groupDigits(pool.lpToken.supply))}`,
    ...(frozen.length ? [`${theme.fg("error", `${t({ en: "frozen", ja: "凍結" })}: ${frozen.join(", ")}`)}`] : []),
    null,
    `${theme.fg("muted", `${t({ en: "fee votes", ja: "手数料投票" })} (${pool.voteSlots.length})`)}`,
    ...votes.map(
      (v) =>
        `  ${theme.fg("text", pad(shorten(v.account), accountW))}  ${theme.fg("accent", padStart(formatPercent(v.tradingFeePercent), 8))}  ${theme.fg("muted", padStart(formatPercent(v.weightPercent), 8))}  ${bar({ theme, ratio: v.weightPercent / maxWeight, width: barW, color: "accent" })}`,
    ),
    null,
    slot
      ? `${theme.fg("muted", t({ en: "slot", ja: "オークション枠" }))} ${theme.fg("text", shorten(slot.account))} ${
          slot.active ? theme.fg("success", `${t({ en: "until", ja: "期限" })} ${utcMinute(slot.expires)}`) : theme.fg("dim", t({ en: "expired", ja: "期限切れ" }))
        } · ${theme.fg("muted", `${t({ en: "fee", ja: "手数料" })} ${formatPercent(slot.discountedFeePercent)} · +${slot.authorized.length}`)}`
      : `${theme.fg("dim", t({ en: "auction slot empty", ja: "オークション枠は空です" }))}`,
  ];
  return panel({ ...frame, lines });
}
