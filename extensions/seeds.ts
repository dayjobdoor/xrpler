import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { decodeSeed } from "xrp-dev/address";

// A seed can reach the model although wallet.ts takes XRPL_SEED out of the environment: `ps eww` shows what Pi was
// started with, and a .env file or a script's output may hold another one. This is against accidents: a seed that a
// command encodes or splits still gets through.

/** Not put back when the model uses it, as no tool needs a seed from the model. */
export const HIDDEN = "[XRPL seed hidden by xrpler]";

const SEED_SHAPE = /(?<![1-9A-HJ-NP-Za-km-z])s[1-9A-HJ-NP-Za-km-z]{24,34}(?![1-9A-HJ-NP-Za-km-z])/g;

/** By checksum, so no other word that looks like one is touched. */
function isSeed(text: string): boolean {
  try {
    decodeSeed(text);
    return true;
  } catch {
    return false;
  }
}

/** The same value, or a copy whose strings hold no seed. Only plain objects and arrays are looked into. */
export function hideSeeds<T>(value: T): T {
  if (typeof value === "string") return value.replace(SEED_SHAPE, (found) => (isSeed(found) ? HIDDEN : found)) as T;
  if (Array.isArray(value)) {
    const items = value.map(hideSeeds);
    return items.some((item, i) => item !== value[i]) ? (items as T) : value;
  }
  if (value === null || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return value;
  const entries = Object.entries(value).map(([key, item]) => [key, hideSeeds(item)] as const);
  return entries.some(([key, item]) => item !== (value as Record<string, unknown>)[key]) ? (Object.fromEntries(entries) as T) : value;
}

export default function seeds(pi: ExtensionAPI) {
  // Before the result is saved in the session file. Output streamed to the screen while a command runs is not changed.
  pi.on("tool_result", ({ content, details, structuredContent }) => {
    const before = { content, details, structuredContent };
    const after = hideSeeds(before);
    return after === before ? undefined : after;
  });
  // What came another way: typed into the chat, or saved by a session from before. Some providers skip the second event.
  pi.on("context_with_system", (event) => {
    const messages = hideSeeds(event.messages);
    return messages === event.messages ? undefined : { messages };
  });
  pi.on("before_provider_request", ({ payload }) => {
    const hidden = hideSeeds(payload);
    return hidden === payload ? undefined : hidden;
  });
  // Writing back a file it read would replace the real seed with the placeholder, and the funds would be lost.
  pi.on("tool_call", ({ input }) =>
    JSON.stringify(input)?.includes(HIDDEN)
      ? { block: true, reason: `The input contains "${HIDDEN}", which stands for a seed you cannot see: writing it would destroy the real one. Edit only the other lines, or ask the user to do it.` }
      : undefined,
  );
}
