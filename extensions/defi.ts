import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mcpTools } from "../mcp/tools.ts";
import { outputSchema, structuredContent, XRPLER } from "./namespace.ts";
import { nodeLookup } from "./nft/node-lookup.ts";
import { currentAddress, currentNetwork } from "./wallet/current.ts";

/** Every tool of mcp/tools.ts as a pi tool; mcp/ serves the same list to other hosts, so a tool added there is in both. */
export default function defi(pi: ExtensionAPI) {
  for (const tool of mcpTools) {
    pi.registerTool({
      name: tool.name,
      label: tool.label,
      description: tool.description,
      promptSnippet: tool.promptSnippet,
      promptGuidelines: tool.promptGuidelines,
      namespace: XRPLER,
      annotations: { readOnlyHint: true, openWorldHint: true },
      ...(tool.deferred ? { exposure: "deferred" as const } : {}),
      parameters: tool.parameters as never,
      outputSchema: outputSchema(tool.output),
      async execute(_id, params, signal) {
        const { text, structured } = await tool.run(params, { network: currentNetwork(), account: currentAddress(), signal, lookupHost: nodeLookup });
        return { content: [{ type: "text" as const, text }], details: undefined, structuredContent: structuredContent(structured) };
      },
    });
  }
}
