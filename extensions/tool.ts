import { oneOf, opt, type Schema, type Static } from "@earendil-works/pi-schema";
import type { ClassicAddress } from "xrp-dev/address";
import type { LookupHost } from "./nft/resolve.ts";
import { type Network, NETWORKS } from "./wallet/ledger.ts";

// The tools listed in mcp/tools.ts are described once, without pi, and served three ways: extensions/defi.ts registers
// them in pi (which gives them to codemode through `output`), mcp/ serves them to other hosts. All only read.

export interface ReadContext {
  /** The network to read when the call names none: the wallet's in pi, xrpl:mainnet over MCP. */
  network: Network;
  /** The account to read when the call names none: the wallet's in pi, none over MCP. */
  account?: ClassicAddress;
  signal?: AbortSignal;
  /** The host's own resolver, which its fetch uses; without one (workerd) a stranger's host is checked over DNS over HTTPS. */
  lookupHost?: LookupHost;
}

export interface ReadTool<P extends Schema = Schema, O extends Schema = Schema> {
  name: string;
  label: string;
  description: string;
  promptSnippet: string;
  promptGuidelines?: string[];
  /** Out of the prompt in pi: found through codemode or tool search. */
  deferred?: boolean;
  parameters: P;
  /** What codemode scripts and MCP clients receive beside the text. */
  output: O;
  run(params: Static<P>, context: ReadContext): Promise<{ text: string; structured: Static<O> }>;
}

/** The `network` parameter; when it is left out, `ReadContext.network` applies. */
export const networkParam = opt(oneOf(NETWORKS, { description: "Default: the wallet's network in pi, xrpl:mainnet over MCP" }));

/** Infers the parameter and output types of one tool, then forgets them so tools fit in one list. */
export const readTool = <P extends Schema, O extends Schema>(tool: ReadTool<P, O>): ReadTool => tool as unknown as ReadTool;
