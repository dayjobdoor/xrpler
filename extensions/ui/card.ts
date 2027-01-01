import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, getCapabilities, hyperlink, Image } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import type { ClassicAddress } from "xrp-dev/address";
import { type Account, explorerUrl, isMainnet, type Native, type Network, nativeOf } from "../wallet/ledger.ts";
import { t } from "../i18n.ts";
import { currencyName, groupDigits } from "../text.ts";
import { formatNative } from "../wallet/preview.ts";
import { panel } from "./panel.ts";

/** The mark drawn in text, for terminals without an image protocol (PI_IMAGE_PROTOCOL=none, Apple Terminal, ...). */
// The XRP symbol, as in assets/icon.svg.
const LOGO_ASCII = [
  "▀▄       ▄▀",
  "  ▀▄▄▄▄▄▀  ",
  "  ▄▀▀▀▀▀▄  ",
  "▄▀       ▀▄",
];

const ICON_PNG = new URL("../../assets/icon.png", import.meta.url);
let iconBase64: string | undefined;

/** An OSC 8 link where the terminal supports it (pi's detection, PI_HYPERLINKS overrides), plain text otherwise. */
export function link({ text, url }: { text: string; url: string }): string {
  return getCapabilities().hyperlinks ? hyperlink(text, url) : text;
}

export function accountCard({
  theme,
  network,
  wallet,
  account,
}: {
  theme: Theme;
  network: Network;
  wallet: { status: "none" | "invalid" } | { status: "ready"; address: ClassicAddress };
  account: Account;
}): Component {
  const mainnet = isMainnet(network);
  const address = wallet.status === "ready" ? wallet.address : undefined;
  const lines = [
    address
      ? `${link({ text: address, url: explorerUrl({ network, kind: "account", id: address }) })}${mainnet ? `  ${theme.fg("error", t({ en: "real funds", ja: "実資金" }))}` : ""}`
      : theme.fg(
          "muted",
          wallet.status === "invalid"
            ? t({ en: "XRPL_SEED did not parse: fix it and restart pi", ja: "XRPL_SEED を読めません: 直して pi を起動し直してください" })
            : t({ en: "no wallet: start pi with XRPL_SEED set", ja: "ウォレットなし: XRPL_SEED を設定して pi を起動してください" }),
        ),
    ...(address ? [balanceLine({ theme, account, mainnet, native: nativeOf(network) })] : []),
  ];
  const note = `/xrp ${[...(address ? ["qr", ...(mainnet ? [] : ["fund"])] : []), "price", "markets", "news", "network"].join(" · ")}`;
  const image = getCapabilities().images ? iconImage(theme) : undefined;
  const framed = (shown: string[], width: number) => panel({ theme, network, title: "xrpler", note, lines: shown, width });

  return {
    invalidate() {
      image?.invalidate();
    },
    render(width: number): string[] {
      // An inline image owns the cells it is drawn in, so the frame goes below it rather than around it.
      if (image) return [...image.render(width), ...framed(lines, width)];
      if (width < MARK_FROM) return framed(lines, width);
      return framed(LOGO_ASCII.map((mark, i) => `${theme.fg("accent", mark)}  ${lines[i - 1] ?? ""}`), width);
    },
  };
}

/** Narrower than this, the mark would cut the address. */
const MARK_FROM = 55;
const MAX_TOKENS = 3;

function balanceLine({ theme, account, mainnet, native }: { theme: Theme; account: Account; mainnet: boolean; native: Native }): string {
  switch (account.status) {
    case "funded": {
      const listed = account.tokens ?? [];
      const tokens = listed.slice(0, MAX_TOKENS).map((token) => `${groupDigits(token.balance)} ${currencyName(token.currency)}`);
      const more =
        account.tokens === null
          ? [t({ en: "tokens not read", ja: "トークンは読み込めませんでした" })]
          : listed.length > MAX_TOKENS
            ? // A partial list is thousands long, so always past MAX_TOKENS.
              [`+${listed.length - MAX_TOKENS}${account.partial ? "…" : ""}`]
            : [];
      return [theme.fg("text", groupDigits(formatNative({ drops: account.balance, native }))), ...[...tokens, ...more].map((s) => theme.fg("muted", s))].join(
        theme.fg("dim", "  ·  "),
      );
    }
    case "unfunded":
      return theme.fg(
        "warning",
        mainnet ? t({ en: "not funded", ja: "未入金" }) : t({ en: "not funded · /xrp fund", ja: "未入金 · /xrp fund で testnet の資金を受け取れます" }),
      );
    case "unread":
      return theme.fg("muted", t({ en: "reading balance…", ja: "残高を読み込み中…" }));
    case "unknown":
      return theme.fg("muted", `${t({ en: "balance unknown", ja: "残高不明" })}: ${account.error}`);
  }
}

function iconImage(theme: Theme): Image | undefined {
  try {
    iconBase64 ??= readFileSync(ICON_PNG).toString("base64");
  } catch {
    return undefined;
  }
  return new Image(iconBase64, "image/png", { fallbackColor: (s) => theme.fg("muted", s) }, { maxWidthCells: 10, maxHeightCells: 4 });
}
