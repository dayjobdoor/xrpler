import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkThemes, readTheme, resolveColor, THEME_SCHEMA } from "../scripts/themes.ts";

const FOLDER = join(import.meta.dir, "../themes");
// scripts/check.ts runs checkThemes over these; here is what it does not cover.
const THEMES = readdirSync(FOLDER).sort().map((name) => join(FOLDER, name));

const dir = mkdtempSync(join(tmpdir(), "xrpler-themes-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("checkThemes reports what pi rejects and the repo rules", () => {
  const { vars, colors, export: exported } = readTheme(THEMES[0]!);
  const { text: _, ...withoutText } = colors;
  const problems = (theme: object) => {
    writeFileSync(join(dir, "bad.json"), JSON.stringify(theme));
    return checkThemes([join(dir, "bad.json")]).map((error) => error.replace(`${dir}/bad.json: `, ""));
  };
  const shape = { $schema: THEME_SCHEMA, name: "bad", appearance: "dim", extra: true, vars, colors: { ...withoutText, sparkle: "#fff", accent: null }, export: exported };
  expect(problems(shape).map((error) => error.split(":")[0]!).sort()).toEqual(["/appearance", "/colors/accent", "/colors/sparkle", "/colors/text", "/extra"]);
  const rules = { name: "other", vars: { ...vars, loop: "loop", unused: "#000" }, colors: { ...colors, accent: "missing", muted: "loop" }, export: exported };
  expect(problems(rules)).toEqual([
    `$schema is undefined, want ${THEME_SCHEMA}`,
    "name is other, want bad (the file name)",
    'vars.loop: cyclic var "loop"',
    'colors.accent: unknown var "missing"',
    'colors.muted: cyclic var "loop"',
    'unused var "unused"',
  ]);
});

// WCAG 2 relative luminance; the themes use hex literals so their contrast can be computed here.
function luminance(hex: string): number {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (digit) => digit + digit) : hex;
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(full.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

// Panels pi paints behind text, plus the HTML export page and cards that stand in for the terminal background.
const BACKGROUNDS = ["selectedBg", "userMessageBg", "customMessageBg", "toolPendingBg", "toolSuccessBg", "toolErrorBg"];
// Non-text indicators, and the fence that names a code block's language, get WCAG's 3:1; subtle separators (pi: "Subtle borders") only need to stay visible.
const INDICATOR = /^(border$|borderAccent|mdQuoteBorder|mdCodeBlockBorder|scrollbarThumb|thinking(?!Text))/;
const SEPARATOR = /^(borderMuted|mdHr|scrollbarTrack)$/;

for (const path of THEMES) {
  const theme = readTheme(path);
  const color = (key: string) => String(resolveColor(theme.vars ?? {}, theme.colors[key] ?? theme.export?.[key] ?? ""));
  const backgrounds = [...BACKGROUNDS, "pageBg", "cardBg"];

  test(`${theme.name}: text >= 7, muted >= 4.5, dim >= 3 on every background`, () => {
    for (const bg of backgrounds) {
      expect({ bg, text: contrast(color("text"), color(bg)) >= 7 }).toEqual({ bg, text: true });
      expect({ bg, muted: contrast(color("muted"), color(bg)) >= 4.5 }).toEqual({ bg, muted: true });
      expect({ bg, dim: contrast(color("dim"), color(bg)) >= 3 }).toEqual({ bg, dim: true });
    }
  });

  test(`${theme.name}: other text >= 4.5, indicators >= 3, separators >= 1.2 on the page and cards`, () => {
    const foregrounds = Object.keys(theme.colors).filter((key) => !key.endsWith("Bg") && !["text", "muted", "dim"].includes(key));
    for (const key of foregrounds) {
      const min = SEPARATOR.test(key) ? 1.2 : INDICATOR.test(key) ? 3 : 4.5;
      for (const bg of ["pageBg", "cardBg"]) {
        expect({ key, bg, ok: contrast(color(key), color(bg)) >= min }).toEqual({ key, bg, ok: true });
      }
    }
  });

  test(`${theme.name}: diff lines read on the tool success panel`, () => {
    for (const key of ["toolDiffAdded", "toolDiffRemoved", "toolDiffContext", "toolOutput"]) {
      expect({ key, ok: contrast(color(key), color("toolSuccessBg")) >= 4.5 }).toEqual({ key, ok: true });
    }
  });
}
