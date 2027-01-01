// Checks pi theme files offline. Their shape is checked by the theme schema in the pinned pi devDependency, so it
// follows pi upgrades; the repo adds what pi does not enforce: $schema set, name == file name, no unused vars.
// `bun scripts/themes.ts` renders assets/themes/<name>.png, a mock pi session in each theme, for README and review.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { compile, type Schema } from "@earendil-works/pi-schema";

export const THEME_SCHEMA = "https://pi.dev/schemas/theme.schema.json";

type ColorValue = string | number;
type ColorMap = Record<string, ColorValue>;
export type ThemeFile = {
  $schema?: string;
  name: string;
  appearance?: "dark" | "light";
  vars?: ColorMap;
  colors: ColorMap;
  export?: ColorMap;
};

const themeSchema = compile(
  JSON.parse(readFileSync(join(import.meta.dir, "../node_modules/@earendil-works/pi-coding-agent/schemas/theme.schema.json"), "utf8")) as Schema<ThemeFile>,
);
const LITERAL = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6})|ok(?:lch|hsl)\(.+\))$/i;

const isLiteral = (value: unknown) =>
  value === "" || (typeof value === "string" && LITERAL.test(value)) || (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255);

/** Follows var references to the literal pi would draw. Throws on an unknown or cyclic reference. */
export function resolveColor(vars: ColorMap, value: ColorValue): ColorValue {
  const seen = new Set<ColorValue>();
  while (!isLiteral(value)) {
    if (typeof value !== "string" || !(value in vars)) throw new Error(`unknown var "${value}"`);
    if (seen.has(value)) throw new Error(`cyclic var "${value}"`);
    seen.add(value);
    value = vars[value]!;
  }
  return value;
}

export const readTheme = (path: string) => JSON.parse(readFileSync(path, "utf8")) as ThemeFile;

/** Theme files and directories of them (as in pi.themes) → one message per problem, empty when all are valid. */
export function checkThemes(paths: string[]): string[] {
  const files = paths.flatMap((path) =>
    statSync(path).isDirectory()
      ? readdirSync(path).filter((file) => file.endsWith(".json")).map((file) => join(path, file))
      : [path],
  );
  return files.flatMap((file) => checkTheme(file).map((message) => `${file}: ${message}`));
}

function checkTheme(file: string): string[] {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return [(error as Error).message];
  }
  const checked = themeSchema.validate(json);
  if (!checked.ok) return checked.errors.map(({ path, message }) => `${path || "/"}: ${message}`);
  const theme = checked.value;
  const errors: string[] = [];
  if (theme.$schema !== THEME_SCHEMA) errors.push(`$schema is ${theme.$schema}, want ${THEME_SCHEMA}`);
  const name = basename(file, ".json");
  if (theme.name !== name) errors.push(`name is ${theme.name}, want ${name} (the file name)`);
  if (name === "system") errors.push("system is a reserved theme name in pi");

  // The schema takes any string as a color; only following the references tells whether pi can draw it.
  const vars = theme.vars ?? {};
  for (const [section, map] of Object.entries({ vars, colors: theme.colors, export: theme.export ?? {} })) {
    for (const [key, value] of Object.entries(map)) {
      try {
        resolveColor(vars, value);
      } catch (error) {
        errors.push(`${section}.${key}: ${(error as Error).message}`);
      }
    }
  }
  // A var counts as used when some color or export entry reaches it, directly or through other vars.
  const reached = new Set<string>();
  for (const value of Object.values({ ...theme.colors, ...theme.export })) {
    for (let ref = value; typeof ref === "string" && ref in vars && !reached.has(ref); ref = vars[ref]!) reached.add(ref);
  }
  for (const key of Object.keys(vars)) if (!reached.has(key)) errors.push(`unused var "${key}"`);
  return errors;
}

type Span = [color: string, text: string];
type Line = { bg?: string; spans: Span[] };

// A mock pi session that puts every color role on screen at once.
const SESSION: Line[] = [
  { spans: [["accent", " xrpler"], ["dim", "  ·  "], ["muted", "~/Developer/xrpl-app"], ["dim", "  ·  testnet"]] },
  { spans: [["border", "─".repeat(96)]] },
  { bg: "userMessageBg", spans: [] },
  { bg: "userMessageBg", spans: [["userMessageText", "  Send 25 XRP to the faucet account and keep the reserve in mind."]] },
  { bg: "userMessageBg", spans: [] },
  { spans: [] },
  { spans: [["thinkingText", "  The base reserve is 1 XRP; the balance has to cover 25 XRP on top of it."]] },
  { spans: [] },
  { bg: "toolSuccessBg", spans: [["toolTitle", "  edit "], ["accent", "extensions/wallet.ts"]] },
  { bg: "toolSuccessBg", spans: [["toolDiffContext", "     const client = createRpcClient({ url: TESTNET });"]] },
  { bg: "toolSuccessBg", spans: [["toolDiffRemoved", "   - const tx = { TransactionType: \"Payment\", Amount: xrp };"]] },
  { bg: "toolSuccessBg", spans: [["toolDiffAdded", "   + const tx = { TransactionType: \"Payment\", Amount: xrpToDrops(xrp) };"]] },
  { spans: [] },
  { bg: "toolPendingBg", spans: [["toolTitle", "  $ bun test "], ["toolOutput", "test/wallet.test.ts  running…"]] },
  { spans: [] },
  { bg: "toolErrorBg", spans: [["toolTitle", "  xrpl_sign_and_submit  "], ["error", "tecUNFUNDED_PAYMENT"], ["toolOutput", "  dry run: not enough XRP above the reserve"]] },
  { spans: [] },
  { spans: [["mdHeading", "  ## Nothing was sent"]] },
  { spans: [["mdListBullet", "  • "], ["text", "The dry run said "], ["mdCode", "tecUNFUNDED_PAYMENT"], ["text", ": see "], ["mdLink", "the explorer"], ["mdLinkUrl", " (https://testnet.xrpl.org)"]] },
  { spans: [["mdQuoteBorder", "  │ "], ["mdQuote", "Testnet only: never paste a mainnet seed into a chat."]] },
  { spans: [["mdHr", "  " + "─".repeat(40)]] },
  { spans: [["mdCodeBlockBorder", "  ```ts"]] },
  { spans: [["syntaxComment", "  // sign only after pi asks you"]] },
  { spans: [["syntaxKeyword", "  export async function "], ["syntaxFunction", "pay"], ["syntaxPunctuation", "({ "], ["syntaxVariable", "to"], ["syntaxPunctuation", ", "], ["syntaxVariable", "drops"], ["syntaxPunctuation", " }: "], ["syntaxType", "Payment"], ["syntaxPunctuation", "): "], ["syntaxType", "Promise"], ["syntaxOperator", "<"], ["syntaxType", "string"], ["syntaxOperator", ">"], ["syntaxPunctuation", " {"]] },
  { spans: [["syntaxKeyword", "    const "], ["syntaxVariable", "fee "], ["syntaxOperator", "= "], ["syntaxNumber", "12"], ["syntaxPunctuation", "; "], ["syntaxKeyword", "return "], ["syntaxFunction", "submit"], ["syntaxPunctuation", "({ "], ["syntaxVariable", "Destination"], ["syntaxPunctuation", ": "], ["syntaxVariable", "to"], ["syntaxPunctuation", ", "], ["syntaxVariable", "Memo"], ["syntaxPunctuation", ": "], ["syntaxString", "\"invoice 42\""], ["syntaxPunctuation", " });"]] },
  { spans: [["syntaxPunctuation", "  }"]] },
  { spans: [["mdCodeBlockBorder", "  ```"]] },
  { spans: [] },
  { bg: "customMessageBg", spans: [["customMessageLabel", "  [xrpler] "], ["customMessageText", "xrpl:testnet · rPT1Sj…pAYe · 100 XRP"]] },
  { spans: [] },
  { bg: "selectedBg", spans: [["accent", "  › "], ["text", "/theme hamon"], ["dim", "    selected"]] },
  { spans: [["muted", "    /theme ripple   "], ["searchMatchText", "search: "], ["searchMatchBg", "wave"]] },
  { spans: [] },
  { spans: [["success", "  ✓ 11 pass   "], ["warning", "▲ reserve low   "], ["error", "✗ tefPAST_SEQ   "], ["muted", "muted   "], ["dim", "dim   "], ["bashMode", "! bash mode"]] },
  { spans: [] },
  { spans: [["thinkingOff", "  ━━ off "], ["thinkingMinimal", "━━ minimal "], ["thinkingLow", "━━ low "], ["thinkingMedium", "━━ medium "], ["thinkingHigh", "━━ high "], ["thinkingXhigh", "━━ xhigh "], ["thinkingMax", "━━ max"]] },
  { spans: [["thinkingMedium", "┌" + "─".repeat(94) + "┐"]] },
  { spans: [["thinkingMedium", "│"], ["text", " > pay the invoice "], ["dim", "(medium thinking)"], ["thinkingMedium", " ".repeat(58) + "│"]] },
  { spans: [["thinkingMedium", "└" + "─".repeat(94) + "┘"]] },
];

const escapeXml = (text: string) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

function previewSvg(theme: ThemeFile): string {
  const vars = theme.vars ?? {};
  const color = (key: string) => String(resolveColor(vars, theme.colors[key] ?? theme.export?.[key] ?? ""));
  const [width, lineHeight, top] = [850, 22, 28];
  const height = top * 2 + SESSION.length * lineHeight;
  const rows = SESSION.map((line, index) => {
    const y = top + index * lineHeight;
    const bg = line.bg ? `<rect x="0" y="${y}" width="${width - 14}" height="${lineHeight}" fill="${color(line.bg)}"/>` : "";
    const spans = line.spans
      .map(([key, text]) =>
        key === "searchMatchBg"
          ? `<tspan fill="${color("searchMatchText")}" style="text-decoration:underline">${escapeXml(text)}</tspan>`
          : `<tspan fill="${color(key)}"${key === "thinkingText" ? ' font-style="italic"' : ""}>${escapeXml(text)}</tspan>`,
      )
      .join("");
    return `${bg}<text x="12" y="${y + 15}" xml:space="preserve">${spans}</text>`;
  });
  const search = SESSION.findIndex((line) => line.spans.some(([key]) => key === "searchMatchBg"));
  const label = `${theme.name} · ${theme.appearance ?? ""}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Menlo, 'Hiragino Sans', monospace" font-size="14">
<rect width="100%" height="100%" fill="${color("pageBg")}"/>
<rect x="${width - 10}" y="${top}" width="6" height="${height - top * 2}" rx="3" fill="${color("scrollbarTrack")}"/>
<rect x="${width - 10}" y="${top + 40}" width="6" height="160" rx="3" fill="${color("scrollbarThumb")}"/>
<rect x="${12 + 28 * 8.43}" y="${top + search * lineHeight + 2}" width="${4 * 8.43}" height="${lineHeight - 4}" fill="${color("searchMatchBg")}"/>
${rows.join("\n")}
<text x="${width - 24}" y="${top - 8}" text-anchor="end" fill="${color("dim")}" font-size="12">${escapeXml(label)}</text>
</svg>`;
}

if (import.meta.main) {
  const { Resvg } = await import("@resvg/resvg-js");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const errors = checkThemes(["themes"]);
  if (errors.length) throw new Error(errors.join("\n"));
  mkdirSync("assets/themes", { recursive: true });
  for (const file of readdirSync("themes").filter((name) => name.endsWith(".json"))) {
    const theme = readTheme(join("themes", file));
    const png = new Resvg(previewSvg(theme), { font: { loadSystemFonts: true, defaultFontFamily: "Menlo" } }).render().asPng();
    writeFileSync(`assets/themes/${theme.name}.png`, png);
    console.log(`assets/themes/${theme.name}.png ${png.length} bytes`);
  }
}
