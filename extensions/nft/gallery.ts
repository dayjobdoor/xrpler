import { type Component, getCapabilities, Image, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { sha256 } from "xrp-dev/crypto";
import { t } from "../i18n.ts";
import { shorten } from "../text.ts";
import { link } from "../ui/card.ts";
import { hostOf, ledgerText, networkBadge, type Paint, panel, spread, wrapped } from "../ui/panel.ts";
import type { DidView, Gallery, GalleryItem } from "./load.ts";
import type { Nft, Source } from "./read.ts";
import { classifyUri } from "./resolve.ts";

const GAP = 2;
const TWO_COLUMNS_FROM = 100;
const ICON_FROM = 44;
const THUMB = { maxWidthCells: 20, maxHeightCells: 8 };

/**
 * The gallery as lines for `width`. Cards sit two to a row from 100 columns; a card whose `images[i]` is given draws
 * that image above it, in one column, since an inline image owns the cells it is drawn in.
 */
export function renderNftGallery({
  theme,
  width,
  items,
  images = [],
}: {
  theme: Paint;
  width: number;
  items: readonly GalleryItem[];
  images?: readonly (Component | undefined)[];
}): string[] {
  if (items.length === 0) return [truncateToWidth(theme.fg("muted", t({ en: "No NFTs.", ja: "NFT はありません。" })), width)];
  const columns = width >= TWO_COLUMNS_FROM && images.every((image) => !image) ? 2 : 1;
  const cardWidth = columns === 2 ? Math.floor((width - GAP) / 2) : width;
  const cards = items.map((item) => card({ theme, width: cardWidth, item }));
  const lines: string[] = [];
  for (let i = 0; i < cards.length; i += columns) {
    if (columns === 1) {
      const image = images[i];
      if (image) lines.push(...image.render(Math.min(width, THUMB.maxWidthCells)));
      lines.push(...cards[i]!);
      continue;
    }
    const [left, right = []] = [cards[i]!, cards[i + 1]];
    for (let row = 0; row < Math.max(left.length, right.length); row++) {
      lines.push(truncateToWidth(truncateToWidth(left[row] ?? "", cardWidth, "", true) + " ".repeat(GAP) + (right[row] ?? ""), width, ""));
    }
  }
  // Cards are cut to their width as they are built; image lines are escape sequences and must not be cut.
  return lines;
}

/**
 * The gallery with a header and the source line, as a widget or dialog body; images are made once, not per render.
 * Cards are cut to `maxLines()` (whole cards only), so a large collection cannot push the source line off screen.
 */
export function nftGallery({ theme, gallery, maxLines }: { theme: Paint; gallery: Gallery; maxLines: () => number }): Component {
  const images = getCapabilities().images
    ? gallery.items.map((item) =>
        item.metadata.status === "read" && item.metadata.thumbnail
          ? new Image(item.metadata.thumbnail.base64, item.metadata.thumbnail.mime, { fallbackColor: (s) => theme.fg("muted", s) }, THUMB)
          : undefined,
      )
    : [];
  return {
    invalidate() {
      for (const image of images) image?.invalidate();
    },
    render(width: number): string[] {
      const plus = gallery.truncated ? "+" : "";
      const count = t({ en: `${gallery.items.length}${plus} NFT${gallery.items.length === 1 && !plus ? "" : "s"}`, ja: `NFT ${gallery.items.length}${plus} 件` });
      let shown = gallery.items.length;
      let body = renderNftGallery({ theme, width, items: gallery.items, images });
      // ponytail: re-renders with one card fewer until it fits; at most 24 cards, so the quadratic cost stays small.
      while (shown > 1 && body.length > maxLines()) body = renderNftGallery({ theme, width, items: gallery.items.slice(0, --shown), images });
      const hidden = gallery.items.length - shown;
      return [
        spread({
          left: `${networkBadge(theme, gallery.network)}  ${theme.fg("text", shorten(gallery.account))}  ${theme.fg("muted", count)}`,
          right: theme.fg("dim", `${ledgerOf(gallery.source)} · ${hostOf(gallery.source.rpc)}`),
          width,
        }),
        ...body,
        ...(hidden
          ? [truncateToWidth(theme.fg("muted", t({ en: `…${hidden}${plus} more: ask for xrpl_nfts`, ja: `…ほか ${hidden}${plus} 件(xrpl_nfts で一覧)` })), width)]
          : []),
      ];
    },
  };
}

const ledgerOf = ({ ledgerIndex }: Source): string => (ledgerIndex === null ? t({ en: "last validated ledger", ja: "最新の検証済みレジャー" }) : ledgerText(ledgerIndex));

/** A boxed card; below 24 columns the box would leave no room, so the lines go bare. */
function card({ theme, width, item }: { theme: Paint; width: number; item: GalleryItem }): string[] {
  const { nft } = item;
  const metadata = item.metadata.status === "read" ? item.metadata.metadata : undefined;
  const title = metadata?.name ?? (nft.standard === "XLS-20" ? `#${nft.serial}` : shorten(nft.id));
  const body = [
    item.metadata.status === "failed"
      ? theme.fg("warning", `${t({ en: "metadata", ja: "メタデータ" })}: ${item.metadata.error}`)
      : metadata
        ? theme.fg("muted", firstLine(metadata.description ?? metadata.collection ?? t({ en: "no description", ja: "説明なし" })))
        : theme.fg("dim", t({ en: "no metadata", ja: "メタデータなし" })),
    theme.fg("text", idLine(nft)),
    traitsLine(theme, nft),
    linkLine(theme, item),
  ];
  if (width < 24) return [theme.bold(theme.fg("accent", title)), ...body].map((line) => truncateToWidth(line, width, "…"));

  const inner = width - 4;
  const icon =
    inner >= ICON_FROM ? identicon(nft.id).map((row) => row.replace(/█+/g, (s) => theme.fg("accent", s)).replace(/░+/g, (s) => theme.fg("dim", s))) : [];
  const textWidth = icon.length ? inner - ICON_WIDTH - 2 : inner;
  const rows = body.map((line, i) => (icon.length ? `${icon[i]}  ` : "") + truncateToWidth(line, textWidth, "…", true));
  return [
    topBorder({ theme, width, title, tag: nft.standard }),
    ...rows.map((row) => `${theme.fg("border", "│")} ${truncateToWidth(row, inner, "", true)} ${theme.fg("border", "│")}`),
    theme.fg("border", `╰${"─".repeat(width - 2)}╯`),
  ];
}

/** `╭─ Title ───────── XLS-20 ─╮`, the title cut first when the card is narrow. */
function topBorder({ theme, width, title, tag }: { theme: Paint; width: number; title: string; tag: string }): string {
  const room = width - 4 - (tag.length + 4);
  const shown = truncateToWidth(title, Math.max(1, room - 2), "…");
  const fill = Math.max(0, width - 2 - 1 - (visibleWidth(shown) + 2) - (tag.length + 3));
  return (
    theme.fg("border", "╭─ ") +
    theme.bold(theme.fg("accent", shown)) +
    theme.fg("border", ` ${"─".repeat(fill)} `) +
    theme.fg("dim", tag) +
    theme.fg("border", " ─╮")
  );
}

function idLine(nft: Nft): string {
  if (nft.standard === "URIToken") return `${t({ en: "issuer", ja: "発行者" })} ${shorten(nft.issuer)} · ${t({ en: "owner", ja: "所有者" })} ${shorten(nft.owner)}`;
  return `${t({ en: "issuer", ja: "発行者" })} ${shorten(nft.issuer)} · taxon ${nft.taxon} · #${nft.serial}`;
}

function traitsLine(theme: Paint, nft: Nft): string {
  const parts = [
    ...(nft.standard === "XLS-20" && nft.transferFeePercent > 0 ? [`${t({ en: "royalty", ja: "ロイヤリティ" })} ${nft.transferFeePercent}%`] : []),
    ...nft.flags,
  ];
  const traits = theme.fg("dim", parts.join(" · ") || t({ en: "no flags", ja: "フラグなし" }));
  return nft.standard === "XLS-20" && nft.burned ? `${theme.fg("error", t({ en: "burned", ja: "焼却済み" }))} ${traits}` : traits;
}

function linkLine(theme: Paint, item: GalleryItem): string {
  const id = link({ text: shorten(item.nft.id), url: item.explorer });
  const uri = item.nft.uri?.text;
  if (!uri) return `${theme.fg("muted", id)}${item.nft.uri ? theme.fg("dim", ` · URI ${item.nft.uri.hex.slice(0, 16)}…`) : ""}`;
  const shown = shortUri(uri);
  return `${theme.fg("muted", id)} ${theme.fg("dim", "·")} ${theme.fg("accent", item.resolvedUrl ? link({ text: shown, url: item.resolvedUrl }) : shown)}`;
}

const firstLine = (text: string): string => text.split("\n").find((line) => line.trim()) ?? "";

/** ipfs://bafy…ee/3351.json: CIDs are long and say nothing to a reader; the path does. */
function shortUri(uri: string): string {
  const ref = classifyUri(uri);
  if (ref.kind === "ipfs") return `ipfs://${ref.cid.slice(0, 4)}…${ref.cid.slice(-2)}${ref.path}`;
  if (ref.kind === "data") return `data:${ref.mime}`;
  return uri;
}

const ICON_WIDTH = 8;

/** A 4×8 mirrored pattern from the NFT id, so cards tell apart at a glance where no image can be drawn. */
export function identicon(id: string): string[] {
  // A hash, since ids from one collection share all but their last bytes.
  const [high = 0, low = 0] = sha256(new TextEncoder().encode(id));
  const bits = (high << 8) | low;
  return Array.from({ length: 4 }, (_, row) => {
    const half = Array.from({ length: 4 }, (_, col) => ((bits >> (row * 4 + col)) & 1 ? "█" : "░")).join("");
    return half + [...half].reverse().join("");
  });
}

export function renderDid({ theme, width, view }: { theme: Paint; width: number; view: DidView }): string[] {
  const frame = { theme, network: view.network, title: "DID", right: ledgerOf(view.source), note: hostOf(view.source.rpc), width };
  const row = (label: string, value: string) => `${theme.fg("muted", label.padEnd(10))}${value}`;
  if (!view.did) {
    const lines = [theme.fg("text", view.account), theme.fg("muted", t({ en: "No DID on this account.", ja: "このアカウントに DID はありません。" }))];
    return panel({ ...frame, lines });
  }
  const uri = view.did.uri;
  const lines = [
    row("DID", theme.fg("text", view.did.did)),
    row("URI", uri ? theme.fg("accent", view.resolvedUrl ? link({ text: uri.text ?? uri.hex, url: view.resolvedUrl }) : (uri.text ?? `hex ${uri.hex}`)) : theme.fg("dim", "—")),
    ...(view.uriDocument.status === "read" ? view.uriDocument.lines.map((line) => row("", theme.fg("text", line))) : []),
    ...(view.uriDocument.status === "failed" ? wrapped(theme.fg("warning", view.uriDocument.error), width) : []),
    row("Data", view.data ? theme.fg("text", view.dataUrl ? link({ text: view.data, url: view.dataUrl }) : view.data) : theme.fg("dim", "—")),
    ...(view.document?.length
      ? view.document.map((line, i) => row(i === 0 ? "Document" : "", theme.fg("text", line)))
      : [row("Document", theme.fg("dim", "—"))]),
  ];
  return panel({ ...frame, lines });
}
