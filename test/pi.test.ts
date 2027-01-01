import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { parseClassicAddress } from "xrp-dev/address";
import { detectLang } from "../extensions/i18n.ts";
import footer, { toggleFooter, xrplerFooter } from "../extensions/footer.ts";
import prompt, { PROMPT_LINE } from "../extensions/prompt.ts";
import { groupDigits } from "../extensions/text.ts";
import { accountCard } from "../extensions/ui/card.ts";
import { clip, panel, spread } from "../extensions/ui/panel.ts";
import { addressQr } from "../extensions/ui/qr.ts";

const theme = { fg: (_color: string, s: string) => s, bold: (s: string) => s, appearance: "dark" } as never;

describe("i18n", () => {
  test("XRPLER_LANG wins, then the locale; anything else is English", () => {
    expect(detectLang({ XRPLER_LANG: "en", LANG: "ja_JP.UTF-8" })).toBe("en");
    expect(detectLang({ LC_ALL: "ja_JP.UTF-8" })).toBe("ja");
    expect(detectLang({ LANG: "ja_JP.UTF-8" })).toBe("ja");
    expect(detectLang({ LANG: "C" })).toBe("en");
  });
});

describe("ui", () => {
  test("groups the integer part only, so exact decimals stay exact", () => {
    expect(groupDigits("1234567.000001 XRP")).toBe("1,234,567.000001 XRP");
    expect(groupDigits("-1000")).toBe("-1,000");
    expect(groupDigits("999.5 XAH")).toBe("999.5 XAH");
  });

  test("the card tells trust lines it could not read, or read only in part, from none", () => {
    const address = parseClassicAddress("rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe");
    const balance = (tokens: { currency: string; issuer: string; balance: string }[] | null, partial = false) =>
      accountCard({ theme, network: "xrpl:testnet", wallet: { status: "ready", address }, account: { status: "funded", balance: 1_000_000n, tokens, partial } })
        .render(200)
        .find((line) => line.includes("1 XRP"))
        ?.replace(/^.*(?=1 XRP)| *│$/g, "")
        .split("  ·  ");
    const usd = Array.from({ length: 5 }, () => ({ currency: "USD", issuer: address, balance: "1" }));
    expect(balance(null)).toEqual(["1 XRP", "tokens not read"]);
    expect(balance([])).toEqual(["1 XRP"]);
    expect(balance(usd, true)).toEqual(["1 XRP", "1 USD", "1 USD", "1 USD", "+2…"]);
  });

  test("the QR code fits the width it is given, beside its caption when there is room", () => {
    const qr = addressQr({ theme, address: parseClassicAddress("rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe"), network: "xrpl:testnet" });
    const address = (lines: readonly string[]) => lines.findIndex((line) => line.includes("rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe"));
    const blocks = /[█▀▄]/;
    const wide = qr.render(120);
    expect(wide[address(wide)]).toMatch(blocks);
    expect(Math.max(...wide.map(visibleWidth))).toBeLessThanOrEqual(120);
    const narrow = qr.render(40);
    expect(narrow[address(narrow)]).not.toMatch(blocks);
    expect(address(narrow)).toBeGreaterThan(narrow.findLastIndex((line) => blocks.test(line)));
    expect(Math.max(...narrow.map(visibleWidth))).toBeLessThanOrEqual(40);
    expect(qr.render(10).join("\n")).toContain("Terminal");
  });
});

describe("panel", () => {
  const draw = (width: number, lines: (string | null)[] = ["one", null, "two"]) =>
    panel({ theme, network: "xrpl:mainnet", title: "A long title", right: "ledger 109,164,391", note: "xrplcluster.com", lines, width });

  test("every line of a frame has the width it is given; the ledger goes before the title is cut away", () => {
    for (const width of [40, 45, 60, 80, 200]) expect(new Set(draw(width).map(visibleWidth))).toEqual(new Set([width]));
    expect(draw(80)[0]).toMatch(/^╭─ ● xrpl:mainnet  A long title ─+ ledger 109,164,391 ─╮$/);
    expect(draw(40)[0]).toBe("╭─ ● xrpl:mainnet  A long title ───────╮");
    expect(draw(80)[2]).toBe(`├${"─".repeat(78)}┤`);
  });

  test("too narrow for a frame, it is plain lines", () => {
    expect(draw(30)).toEqual(["● xrpl:mainnet  A long title", "ledger 109,164,391", "one", "two", "xrplcluster.com"]);
  });

  test("one too tall is cut above its bottom edge and says by how much", () => {
    const lines = draw(60, Array.from({ length: 20 }, (_, i) => `row ${i}`));
    const cut = clip({ theme, lines, width: 60, rows: 10 });
    expect(cut).toHaveLength(10);
    expect(cut.at(-3)).toContain("row 6");
    expect(cut.at(-2)).toContain("+13 more lines");
    expect(cut.at(-1)).toBe(lines.at(-1)!);
    expect(clip({ theme, lines, width: 60, rows: 22 })).toEqual(lines);
    const unframed = draw(30, Array.from({ length: 20 }, (_, i) => `row ${i}`));
    expect(clip({ theme, lines: unframed, width: 30, rows: 4 })).toEqual(unframed.slice(0, 4));
  });
});

describe("footer", () => {
  test("keeps pi's segments and every extension status, xrpler's first, within the width", () => {
    const data = {
      getGitBranch: () => "main",
      getExtensionStatuses: () => new Map([["other", "lint ok"], ["dj", "♪ 123.mp3"], ["xrp", "● xrpl:mainnet · rPT1Sj…zpAYe · 10 XRP"]]),
      getAvailableProviderCount: () => 1,
      onBranchChange: () => () => {},
    };
    const ctx = { cwd: "/tmp/project", model: { id: "glm-5.3" }, getContextUsage: () => ({ tokens: 120_000, contextWindow: 1_000_000, percent: 12 }) };
    const footerComponent = xrplerFooter({ tui: { requestRender() {} }, theme, data, ctx: ctx as never, thinking: () => "high" });
    for (const width of [60, 120]) {
      const lines = footerComponent.render(width);
      expect(lines).toHaveLength(2);
      expect(Math.max(...lines.map(visibleWidth))).toBeLessThanOrEqual(width);
    }
    const [first, second] = footerComponent.render(120);
    expect(first).toStartWith("/tmp/project (main)");
    expect(first).toEndWith("12.0%/1M  glm-5.3 • high");
    expect(second).toBe("● xrpl:mainnet · rPT1Sj…zpAYe · 10 XRP │ ♪ 123.mp3 │ lint ok");
  });

  test("a cramped header cuts its left side so the ledger on the right stays", () => {
    expect(Bun.stripANSI(spread({ left: "● XRPL mainnet  amendments", right: "ledger 1,234", width: 30 }))).toBe("● XRPL mainnet …  ledger 1,234");
  });

  test("/xrp footer hands the footer back to pi and takes it again", async () => {
    let start: ((event: unknown, ctx: unknown) => Promise<void>) | undefined;
    footer({ on: (_name: string, h: typeof start) => (start = h), getThinkingLevel: () => "high" } as unknown as ExtensionAPI);
    const set: string[] = [];
    const ctx = { mode: "tui", ui: { setFooter: (factory: unknown) => set.push(factory ? "xrpler" : "pi") } } as never;
    await start!({}, ctx);
    expect([toggleFooter(ctx), toggleFooter(ctx)]).toEqual([false, true]);
    expect(set).toEqual(["xrpler", "pi", "xrpler"]);
  });
});

describe("system prompt", () => {
  test("adds xrpler's one line once, through promptGuidelines", async () => {
    let handler: ((event: unknown) => Promise<void>) | undefined;
    prompt({ on: (_name: string, h: typeof handler) => (handler = h) } as unknown as ExtensionAPI);
    const event = { systemPromptOptions: {} as { promptGuidelines?: string[] } };
    await handler!(event);
    await handler!(event);
    expect(event.systemPromptOptions.promptGuidelines).toEqual([PROMPT_LINE]);
  });
});

