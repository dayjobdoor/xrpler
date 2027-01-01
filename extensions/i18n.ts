// User-facing text in English or Japanese. Tool results stay English: they are read by the model, which answers in the
// user's language anyway. XRPLER_LANG (en | ja) wins; otherwise the locale (LC_ALL, LC_MESSAGES, LANG) decides.

import { processEnv } from "./runtime.ts";

export const LANGS = ["en", "ja"] as const;
export type Lang = (typeof LANGS)[number];

export function detectLang(env: Record<string, string | undefined> = processEnv()): Lang {
  const chosen = env.XRPLER_LANG?.toLowerCase();
  if (chosen === "en" || chosen === "ja") return chosen;
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || "";
  return locale.toLowerCase().startsWith("ja") ? "ja" : "en";
}

const lang = detectLang();

/** The variant for the user's language: `t({ en: "Paused.", ja: "一時停止しました。" })`. */
export function t(text: Record<Lang, string>): string {
  return text[lang];
}

export function currentLang(): Lang {
  return lang;
}
