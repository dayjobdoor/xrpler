import { hexToBytes } from "xrp-dev/crypto";

// Text for the terminal and the model: what strangers wrote (issuers, feeds, validator operators) made safe, and short forms of ids and numbers.

// Control characters (C0, DEL, C1), format ones (bidi, zero-width, BOM, tags) and the Unicode line breaks.
const HIDDEN = "\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}";
const ANY_HIDDEN = new RegExp(`[${HIDDEN}]`, "u");
const EACH_HIDDEN = new RegExp(`[${HIDDEN}]`, "gu");
const HIDDEN_NOT_NEWLINE = new RegExp(`(?!\\n)[${HIDDEN}]`, "gu");

/** A ledger blob (hex) as UTF-8, control characters and all: for fields shown only after cleanText or showHidden. */
export function utf8(hex: string): string | undefined {
  if (!/^(?:[0-9A-Fa-f]{2})*$/.test(hex)) return undefined;
  try {
    // ignoreBOM keeps a leading BOM in the text, where the callers see it like any other hidden character.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(hexToBytes(hex));
  } catch {
    return undefined;
  }
}

/**
 * A ledger blob (hex) as text; undefined when it is not UTF-8 or holds control or bidi characters, which no URI has
 * and which could rewrite the terminal or the text around it (the caller shows the hex instead).
 */
export function hexToText(hex: string): string | undefined {
  const text = utf8(hex);
  return text === undefined || ANY_HIDDEN.test(text) ? undefined : text;
}

/** The text with every hidden character written out as its code, `\u{202E}`: for a signer, who must know that it is there. */
export function showHidden(text: string): string {
  return text.replace(EACH_HIDDEN, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`);
}

/** Untrusted text made safe to show and to hand the model: no control or bidi characters, one line unless asked, bounded length. */
export function cleanText(value: unknown, max: number, { multiline = false }: { multiline?: boolean } = {}): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const cleaned = String(value)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(HIDDEN_NOT_NEWLINE, "")
    .trim();
  // Not one pattern with \s* on both sides of the break: a stranger's long run of spaces would backtrack for minutes.
  const text = multiline ? cleaned : cleaned.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Why a read failed, for the screen and the model: a node or site words part of an error itself. */
export const failureText = (error: unknown): string => cleanText(error instanceof Error ? error.message : String(error), 200) ?? "no reason given";

/** "2027-01-21 00:47 UTC" of a Date, an ISO time or Unix milliseconds. */
export const utcMinute = (time: Date | string | number): string => `${new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** ISO 8601 in whole seconds, the ledger's resolution. */
export const isoSeconds = (date: Date): string => date.toISOString().replace(/\.\d+Z$/, "Z");

/** An address or ledger id for display: rMxCKb…m5De. */
export function shorten(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** MPT 00000001…7907: the sequence whole (its first 8 hex), as one issuer's MPTs differ only there; then its issuer's end. */
export const mptLabel = (id: string): string => `MPT ${id.slice(0, 8)}…${id.slice(-4)}`;

/** "1234567.5 XRP" → "1,234,567.5 XRP": only the integer part, so exact decimals stay exact. */
export function groupDigits(amount: string): string {
  return amount.replace(/^(-?)(\d+)/, (_, sign: string, whole: string) => sign + whole.replace(/\B(?=(\d{3})+$)/g, ","));
}

/**
 * A 40-hex currency code shown as its text when it is printable ASCII (RLUSD), else as is. Text that could pass for
 * something else (XRP, XAH, a three-letter code, words with a space) stays hex.
 */
export function currencyName(code: string): string {
  if (!/^[0-9A-F]{40}$/i.test(code)) return code;
  const text = String.fromCharCode(...hexToBytes(code)).replace(/\0+$/, "");
  return /^[\x21-\x7e]+$/.test(text) && text.length !== 3 && !/XRP|XAH/i.test(text) ? text : code;
}
