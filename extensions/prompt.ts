import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** The one line xrpler adds to every system prompt. */
export const PROMPT_LINE =
  "For XRP Ledger, XRP, RLUSD, Xahau or Japanese crypto tax questions, read the xrpler skill first; never ask for, read or print a seed or private key.";

// Through promptGuidelines rather than a replaced systemPrompt: pi then patches only that section, keeping the
// provider's prompt cache, and the line is added once however many turns run.
export default function prompt(pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event) => {
    const guidelines = (event.systemPromptOptions.promptGuidelines ??= []);
    if (!guidelines.includes(PROMPT_LINE)) guidelines.push(PROMPT_LINE);
  });
}
