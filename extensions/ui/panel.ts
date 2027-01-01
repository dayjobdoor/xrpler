import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { t } from "../i18n.ts";
import { groupDigits } from "../text.ts";
import { isMainnet, type Network } from "../wallet/ledger.ts";

/** What drawing needs of pi's theme. */
export type Paint = Pick<Theme, "fg" | "bold">;

export const pad = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - visibleWidth(text)));
export const padStart = (text: string, width: number): string => " ".repeat(Math.max(0, width - visibleWidth(text))) + text;

/**
 * `left` and `right` on one line, at least two spaces apart, `right` flush with the edge. When both do not fit, `left`
 * is cut (with …) so `right` (a ledger, a model) stays; when `right` leaves `left` no room, only `left` is shown, cut.
 */
export function spread({ left, right, width }: { left: string; right: string; width: number }): string {
  const room = width - visibleWidth(right) - 2;
  if (room < 1) return truncateToWidth(left, width, "…");
  const cut = truncateToWidth(left, room, "…");
  return `${cut}${" ".repeat(width - visibleWidth(cut) - visibleWidth(right))}${right}`;
}

/** A meter `ratio` (0 to 1) full; anything above 0 fills at least one cell. */
export function bar({ theme, ratio, width, color }: { theme: Paint; ratio: number; width: number; color: "success" | "error" | "accent" }): string {
  const filled = Math.min(width, Math.max(ratio > 0 ? 1 : 0, Math.round(ratio * width)));
  return theme.fg(color, "█".repeat(filled)) + theme.fg("dim", "░".repeat(width - filled));
}

export const ledgerText = (index: number): string => `${t({ en: "ledger", ja: "レジャー" })} ${groupDigits(String(index))}`;

/** "15:12 UTC": every panel gives its time in UTC, as ledgers do. */
export const utcTime = (date: Date): string => `${date.toISOString().slice(11, 16)} UTC`;

/** The host of the node or API an answer came from. */
export const hostOf = (url: string): string => URL.parse(url)?.host ?? url;

/** A mainnet is a red dot, anything without real funds a green diamond, wherever a network is named. */
export const networkBadge = (theme: Paint, network: Network): string =>
  isMainnet(network) ? theme.fg("error", `● ${network}`) : theme.fg("success", `◆ ${network}`);

/** Below this width a frame would take more room than it is worth. */
const FRAMED_FROM = 40;

/** The columns a panel's lines have. */
export const innerWidth = (width: number): number => (width < FRAMED_FROM ? width : width - 4);

/** A sentence as a panel's lines: wrapped, where a table's row is cut. */
export const wrapped = (text: string, width: number): string[] => wrapTextWithAnsi(text, Math.max(10, innerWidth(width)));

/**
 * The one frame of xrpler's widgets. In the top edge: the network, the title and, `right`, the ledger or time it was read
 * at; in the bottom edge `note`, the source. `lines` are cut to fit, and a null line is a divider.
 */
export function panel({
  theme,
  network,
  title,
  right = "",
  note = "",
  lines,
  width,
}: {
  theme: Paint;
  network?: Network;
  title: string;
  right?: string;
  note?: string;
  lines: readonly (string | null)[];
  width: number;
}): string[] {
  const name = `${network ? `${networkBadge(theme, network)}  ` : ""}${theme.bold(theme.fg("accent", title))}`;
  const [corner, source] = [right && theme.fg("dim", right), note && theme.fg("dim", note)];
  if (width < FRAMED_FROM) {
    return [name, corner, ...lines.filter((line) => line !== null), source].filter(Boolean).map((line) => truncateToWidth(line, Math.max(0, width), "…"));
  }
  const border = (text: string) => theme.fg("border", text);
  const inner = innerWidth(width);
  const edge = ({ start, end, left, tail }: { start: string; end: string; left: string; tail: string }) => {
    // The title keeps at least half the edge; the ledger goes first when both do not fit.
    const shown = visibleWidth(tail) + 3 <= inner - Math.min(visibleWidth(left), inner / 2) - 3 ? tail : "";
    const room = inner - (shown ? visibleWidth(shown) + 3 : 0) - 2;
    const label = left && ` ${truncateToWidth(left, room, "…")} `;
    const close = shown && ` ${shown} `;
    const fill = width - 3 - visibleWidth(label) - visibleWidth(close) - (close ? 1 : 0);
    return border(`${start}─`) + label + border("─".repeat(fill)) + close + border(`${close ? "─" : ""}${end}`);
  };
  return [
    edge({ start: "╭", end: "╮", left: name, tail: corner }),
    ...lines.map((line) => (line === null ? border(`├${"─".repeat(width - 2)}┤`) : `${border("│")} ${truncateToWidth(line, inner, "…", true)} ${border("│")}`)),
    edge({ start: "╰", end: "╯", left: source, tail: "" }),
  ];
}

/** A panel taller than `rows`, cut above its bottom edge, which stays with the source. */
export function clip({ theme, lines, width, rows }: { theme: Paint; lines: string[]; width: number; rows: number }): string[] {
  if (lines.length <= rows || width < FRAMED_FROM) return lines.slice(0, rows);
  const kept = lines.slice(0, Math.max(1, rows - 2));
  const hidden = lines.length - kept.length - 1;
  const more = theme.fg("dim", t({ en: `+${hidden} more lines in a taller terminal`, ja: `ほか ${hidden} 行（端末を縦に広げると表示）` }));
  const border = theme.fg("border", "│");
  return [...kept, `${border} ${truncateToWidth(more, innerWidth(width), "…", true)} ${border}`, lines.at(-1)!];
}
