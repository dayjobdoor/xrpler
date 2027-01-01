import { t } from "../i18n.ts";
import { currencyName, groupDigits, mptLabel, shorten } from "../text.ts";
import { pad, padStart, type Paint, panel, wrapped } from "../ui/panel.ts";
import { isLpToken, isNft, isPosition, ON_XAHAU, type YearReport } from "./types.ts";

export const yen = (amount: number): string => `${amount < 0 ? "-" : ""}${groupDigits(String(Math.abs(amount)))} 円`;

/** XRP, RLUSD (rMxCKb…m5De), MPT 0000016F…ED47: a code alone does not say whose token it is. */
export function assetLabel(asset: string): string {
  if (isNft(asset)) return `NFT ${shorten(asset.slice(4))}`;
  if (asset.startsWith(ON_XAHAU)) return `${assetLabel(asset.slice(ON_XAHAU.length))} Xahau`;
  const dot = asset.lastIndexOf(".");
  if (/^[0-9A-F]{48}$/i.test(asset)) return mptLabel(asset);
  if (isLpToken(asset)) return `${t({ en: "LP token", ja: "LPトークン" })} (${shorten(asset.slice(dot + 1))})`;
  return dot < 0 ? asset : `${currencyName(asset.slice(0, dot))} (${shorten(asset.slice(dot + 1))})`;
}

/** One year at a glance: the figures, what is held, and how many entries still need the user. */
export function renderYear({ theme, width, report, problems }: { theme: Paint; width: number; report: YearReport; problems: string[] }): string[] {
  const row = (label: string, amount: number, color: "text" | "success" | "error" = "text") => `${theme.fg("muted", pad(label, 14))} ${theme.fg(color, padStart(yen(amount), 18))}`;
  const held = report.assets.filter(({ asset, closing, disposed, acquired }) => !isPosition(asset) && (closing.quantity !== "0" || disposed.quantity !== "0" || acquired.quantity !== "0"));
  const shown = held.slice(0, 8);
  const lines = [
    row(t({ en: "revenue", ja: "収入" }), report.revenue),
    row(t({ en: "cost", ja: "取得費" }), report.cost),
    row(t({ en: "expenses", ja: "経費" }), report.expenses),
    row(t({ en: "difference", ja: "差し引き" }), report.profit, report.profit < 0 ? "error" : "success"),
    "",
    ...shown.map(({ asset, closing }) => `${theme.fg("text", pad(assetLabel(asset), 28))} ${theme.fg("muted", `${closing.quantity}  (${t({ en: "cost", ja: "簿価" })} ${yen(closing.yen)})`)}`),
    ...(held.length > shown.length ? [theme.fg("dim", t({ en: `…${held.length - shown.length} more`, ja: `…ほか ${held.length - shown.length} 件` }))] : []),
    ...(report.open.length ? ["", theme.fg("warning", t({ en: `${report.open.length} left out until you explain them: /xrp tax questions`, ja: `確認が必要な ${report.open.length} 件は含まれていません: /xrp tax questions` }))] : []),
    ...problems.slice(0, 2).flatMap((problem) => wrapped(theme.fg("warning", problem), width)),
    ...(report.warnings.length ? ["", ...report.warnings.flatMap((warning) => wrapped(theme.fg("muted", `※ ${t(warning)}`), width))] : []),
  ];
  const note = report.complete ? t({ en: "adds up your records and choices; not tax advice", ja: "記録と設定の集計です。税務相談ではありません" }) : t({ en: `running total to ${report.through}; final after 31 December`, ja: `${report.through} までの途中経過。年末に確定します` });
  return panel({ theme, title: t({ en: `${report.year} records`, ja: `${report.year} 年の記録` }), note, lines, width });
}
