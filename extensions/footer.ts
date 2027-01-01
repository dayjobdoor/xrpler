import type { ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, truncateToWidth } from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { t } from "./i18n.ts";
import { spread } from "./ui/panel.ts";

// pi's footer is replaced as a whole, so this one carries the built-in one's path, branch, context, model, thinking level
// and every extension's setStatus text, but not its token totals and cost, and lays xrpler's own status out first.
// XRPLER_FOOTER=0 keeps pi's footer; `/xrp footer` switches at runtime.

/** Statuses that lead the second line, in this order: xrpler's own, then what the opi package's /dj plays. */
const FIRST_KEYS = ["xrp", "dj"] as const;

// pi loads each extension on its own, so wallet.ts's toggleFooter may see another copy of this module: the state lives
// in a process-wide slot, as in wallet/current.ts.
const SLOT = Symbol.for("xrpler.footer");
type Slot = { enabled: boolean; apply?: (ctx: ExtensionContext) => void };
const slot = ((globalThis as Record<symbol, Slot>)[SLOT] ??= { enabled: process.env.XRPLER_FOOTER !== "0" });

/** Turns xrpler's footer on or off for this pi process; returns the new state. */
export function toggleFooter(ctx: ExtensionContext): boolean {
  slot.enabled = !slot.enabled;
  slot.apply?.(ctx);
  return slot.enabled;
}

export default function footer(pi: ExtensionAPI) {
  slot.apply = (ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter(slot.enabled ? (tui, theme, data) => xrplerFooter({ tui, theme, data, ctx, thinking: () => pi.getThinkingLevel() }) : undefined);
  };
  pi.on("session_start", async (_event, ctx) => slot.apply?.(ctx));
}

export function xrplerFooter({
  tui,
  theme,
  data,
  ctx,
  thinking,
}: {
  tui: { requestRender(): void };
  theme: Theme;
  data: ReadonlyFooterDataProvider;
  ctx: Pick<ExtensionContext, "cwd" | "model" | "getContextUsage">;
  thinking: () => string;
}): Component & { dispose(): void } {
  const unsubscribe = data.onBranchChange(() => tui.requestRender());
  return {
    dispose: unsubscribe,
    invalidate() {},
    render(width: number): string[] {
      const branch = data.getGitBranch();
      const place = `${theme.fg("muted", shortPath(ctx.cwd))}${branch ? theme.fg("dim", ` (${branch})`) : ""}`;
      const usage = ctx.getContextUsage();
      const context = usage ? `${usage.percent === null ? "?" : usage.percent.toFixed(1)}%/${compact(usage.contextWindow)}` : "";
      const model = ctx.model ? `${ctx.model.id}${theme.fg("dim", ` • ${thinking()}`)}` : t({ en: "no model", ja: "モデルなし" });
      const right = [context && theme.fg("dim", context), theme.fg("muted", model)].filter(Boolean).join(theme.fg("dim", "  "));

      const statuses = data.getExtensionStatuses();
      const ours = FIRST_KEYS.flatMap((key) => {
        const text = statuses.get(key);
        return text ? [styleStatus({ key, text, theme })] : [];
      });
      const others = [...statuses].filter(([key]) => !(FIRST_KEYS as readonly string[]).includes(key)).map(([, text]) => text);
      const second = [...ours, ...others].join(theme.fg("dim", " │ "));

      return [spread({ left: place, right, width }), ...(second ? [truncateToWidth(second, width, "…")] : [])];
    },
  };
}

/** These get color from what they say: a mainnet is red, the music line is quiet. */
function styleStatus({ key, text, theme }: { key: string; text: string; theme: Theme }): string {
  if (key === "dj") return theme.fg("muted", text);
  const [badge = "", ...rest] = text.split(" · ");
  const mainnet = badge.startsWith("●");
  return [theme.fg(mainnet ? "error" : "success", badge), ...rest.map((part) => theme.fg("text", part))].join(theme.fg("dim", " · "));
}

function shortPath(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function compact(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(tokens);
}
