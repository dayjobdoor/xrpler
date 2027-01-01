import type { Theme } from "@earendil-works/pi-coding-agent";
import { type Component, visibleWidth } from "@earendil-works/pi-tui";
import { renderUnicodeCompact } from "uqr";
import type { ClassicAddress } from "xrp-dev/address";
import { t } from "../i18n.ts";
import type { Network } from "../wallet/ledger.ts";
import { innerWidth, panel } from "./panel.ts";

/**
 * The receive address as a QR code a phone wallet (Xaman, ...) scans, drawn with half blocks: two modules per
 * terminal row. Light modules are the drawn blocks, which suits dark themes; light themes get the inverted code.
 */
export function addressQr({ theme, address, network }: { theme: Theme; address: ClassicAddress; network: Network }): Component {
  const code = renderUnicodeCompact(address, { border: 2, invert: theme.appearance === "light" }).split("\n");
  const caption = [
    theme.fg("text", address),
    theme.fg("dim", t({ en: "Scan with Xaman or any XRPL wallet.", ja: "Xaman などの XRPL ウォレットで読み取れます。" })),
  ];
  return {
    invalidate() {},
    render(width: number): string[] {
      const framed = (lines: string[]) => panel({ theme, network, title: t({ en: "Receive", ja: "受け取り" }), note: t({ en: "/xrp qr hides this", ja: "/xrp qr で閉じる" }), lines, width });
      const qrWidth = visibleWidth(code[0] ?? "");
      const inner = innerWidth(width);
      if (inner < qrWidth) return framed([theme.fg("warning", t({ en: "Terminal too narrow for the QR code.", ja: "QR コードを表示するには端末の幅が足りません。" }))]);
      // Caption beside the code when it fits, under it otherwise.
      if (inner >= qrWidth + 2 + 40) return framed(code.map((row, i) => `${row}  ${caption[i - 1] ?? ""}`));
      return framed([...code, ...caption]);
    },
  };
}
