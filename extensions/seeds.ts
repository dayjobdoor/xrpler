import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { decodeSeed } from "xrp-dev/address";
import { t } from "./i18n.ts";
import { slot } from "./wallet/seed.ts";

// A seed can reach the model although wallet/seed.ts takes XRPL_SEED out of the environment: `ps eww` shows what Pi was
// started with, a .env file or a script's output may hold another one, and the user may paste one. This is against
// accidents: a command that sends a seed off, encrypts it or splits it is not stopped.

/** Not put back when the model uses it, as no tool needs a seed from the model. */
export const HIDDEN = "[XRPL seed hidden by xrpler]";

/** The genesis account's seed is public, and a standalone server cannot be used without it. */
const PUBLIC_SEED = "snoPBrXtMeMyMHUVTgbuqAfg1SUTb";

const BASE58 = "[1-9A-HJ-NP-Za-km-z]";
// A seed's fixed prefix byte leaves 29 characters starting sp, ss, sh, sn or sa, or 31 starting sEd. A lookahead, so
// that a match finds the seed one character into it too; no word boundary, as an escape (\n, a colour) may touch it.
const SEED_SHAPE = new RegExp(`(?=(s(?:Ed${BASE58}{28}|[pshna]${BASE58}{27})))`, "g");

/** Seeds by checksum, so no other word that looks like one is touched. */
function seedsIn(text: string): string[] {
  return [...text.matchAll(SEED_SHAPE)].map(([, found]) => found!).filter((found) => found !== PUBLIC_SEED && isSeed(found));
}

function isSeed(text: string): boolean {
  try {
    decodeSeed(text);
    return true;
  } catch {
    return false;
  }
}

// Long enough for a seed, line breaks allowed.
const BASE64_RUN = /[\w+/-](?:[\w+/-]|\r?\n(?=[\w+/-])){38,}={0,2}/g;
const HEX_RUN = /[0-9a-f](?:[0-9a-f]|\r?\n(?=[0-9a-f])){57,}/gi;
// Pi cuts a tool's text at 50 KB, so a longer run is an image or a file, not a command's output.
const LONGEST_RUN = 65_536;

/** A run may start in the middle of a byte group, when a word stands right before it. */
function encodesSeed(run: string, encoding: "base64" | "hex"): boolean {
  if (run.length > LONGEST_RUN) return false;
  const joined = run.replace(/[\r\n]/g, "");
  const offsets = encoding === "hex" ? [0, 1] : [0, 1, 2, 3];
  return offsets.some((offset) => seedsIn(Buffer.from(joined.slice(offset), encoding).toString("latin1")).length > 0);
}

// Keys with no checksum of their own, so only next to a name that says what they are.
const NAMED_KEY =
  /((?:private|secret)[_ -]?key|master_seed_hex|master_key|mnemonic|(?:seed|recovery|secret)[_ -]?phrase)(["']?\s*[:=]\s*["']?)(?:(?:0x|ED|00)?[0-9a-f]{64}|[0-9a-f]{32}|[a-z]{3,8}(?: [a-z]{3,8}){11,23}|[A-Z]{1,4}(?: [A-Z]{1,4}){11})(?![0-9a-z])/gi;

// Xaman's secret numbers: eight rows of six digits, the sixth a check digit.
const SECRET_NUMBERS = /(?<!\d)\d{6}(?:[\s,-]+(?:[A-H][:.)]?\s*)?\d{6}){7}(?!\d)/g;
const areSecretNumbers = (text: string) =>
  text.match(/\d{6}/g)!.every((row, i) => (Number(row.slice(0, 5)) * (i * 2 + 1)) % 9 === Number(row[5]));

/** What the wallet holds, hidden as it is even when it is mistyped and so has no valid checksum. */
function heldForms(): string[] {
  const { seed } = slot;
  if (!seed || seed.length < 8 || seed === PUBLIC_SEED) return [];
  if (!isSeed(seed)) return [seed];
  const entropy = Buffer.from(decodeSeed(seed).entropy).toString("hex");
  return [seed, entropy, entropy.toUpperCase()];
}

function hideInText(text: string): string {
  for (const secret of [...heldForms(), ...seedsIn(text)]) text = text.replaceAll(secret, HIDDEN);
  return text
    .replace(HEX_RUN, (run) => (encodesSeed(run, "hex") ? HIDDEN : run))
    .replace(BASE64_RUN, (run) => (encodesSeed(run, "base64") ? HIDDEN : run))
    .replace(NAMED_KEY, (_, name: string, separator: string) => `${name}${separator}${HIDDEN}`)
    .replace(SECRET_NUMBERS, (rows) => (areSecretNumbers(rows) ? HIDDEN : rows));
}

/** The same value, or a copy whose strings hold no seed. Only plain objects and arrays are looked into. */
export function hideSeeds<T>(value: T): T {
  if (typeof value === "string") return hideInText(value) as T;
  if (Array.isArray(value)) {
    const items = value.map(hideSeeds);
    return items.some((item, i) => item !== value[i]) ? (items as T) : value;
  }
  if (value === null || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return value;
  const entries = Object.entries(value).map(([key, item]) => {
    // With its name in front, for the keys that only a name gives away.
    const named = typeof item === "string" && hideInText(`${key}:${item}`) === `${key}:${HIDDEN}`;
    return [key, named ? HIDDEN : hideSeeds(item)] as const;
  });
  return entries.some(([key, item]) => item !== (value as Record<string, unknown>)[key]) ? (Object.fromEntries(entries) as T) : value;
}

// `ps eww`, `ps auxe` and `ps -E` print a process's environment; `ps -e` and `ps -ef` only list processes.
const READS_ENVIRONMENT = /\/proc\/[^\s/]+\/environ\b|\bps\b[^|;&\n]*\s(?:[auxwlj]*e[auxwlj]*|-[A-Za-z]*E[A-Za-z]*)(?=$|[\s|;&)"'`])/;

export default function seeds(pi: ExtensionAPI) {
  // Before the message is shown, saved or expanded.
  pi.on("input", ({ text, images }, ctx) => {
    const hidden = hideSeeds(text);
    if (hidden === text) return;
    if (ctx.hasUI) {
      ctx.ui.notify(
        t({
          en: "xrpler hid an XRPL key in your message. To use a wallet, start pi with XRPL_SEED set.",
          ja: "メッセージ内の XRPL の鍵を xrpler が隠しました。ウォレットを使うには、XRPL_SEED を設定して pi を起動してください。",
        }),
        "warning",
      );
    }
    return { action: "transform", text: hidden, images };
  });
  // Before the result is saved in the session file. Output streamed to the screen while a command runs is not changed.
  pi.on("tool_result", ({ content, details, structuredContent }) => {
    const before = { content, details, structuredContent };
    const after = hideSeeds(before);
    return after === before ? undefined : after;
  });
  // Every other message before it is saved: an attached file, one an extension adds, the model's own.
  pi.on("message_end", (event) => {
    const message = hideSeeds(event.message);
    return message === event.message ? undefined : { message };
  });
  // What is in the session all the same: the output of a `!` command, or a session from before. Some providers skip the
  // second event.
  pi.on("context_with_system", (event) => {
    const messages = hideSeeds(event.messages);
    return messages === event.messages ? undefined : { messages };
  });
  pi.on("before_provider_request", ({ payload }) => {
    const hidden = hideSeeds(payload);
    return hidden === payload ? undefined : hidden;
  });
  pi.on("tool_call", ({ toolName, input }) => {
    // Writing back a file it read would replace the real seed with the placeholder, and the funds would be lost.
    if (JSON.stringify(input)?.includes(HIDDEN)) {
      return { block: true, reason: `The input contains "${HIDDEN}", which stands for a key you cannot see: writing it would destroy the real one. Edit only the other lines, or ask the user to do it.` };
    }
    // The result would be hidden, but the command could send the seed on by itself.
    if (slot.seed && toolName === "bash" && READS_ENVIRONMENT.test(String((input as { command?: unknown }).command))) {
      return { block: true, reason: "This command reads the environment Pi was started with, which holds the wallet's seed. Run it without the environment, such as `ps aux`." };
    }
  });
}
