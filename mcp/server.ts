import { compile, type Validator } from "@earendil-works/pi-schema";
import type { ReadTool } from "../extensions/tool.ts";
import type { LookupHost } from "../extensions/nft/resolve.ts";
import type { Network } from "../extensions/wallet/ledger.ts";
import pkg from "../package.json" with { type: "json" };

// A dual-era MCP server (modelcontextprotocol.io/specification/2026-07-28/basic/versioning): a request whose _meta
// names a protocol version is served statelessly by that revision; one without is legacy (initialize handshake,
// 2025-06-18 or 2025-11-25, the first with outputSchema and structuredContent). Nothing here keeps state between
// messages, so every transport may run requests concurrently.

export const MODERN_VERSIONS = ["2026-07-28"];
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18"];
const SUPPORTED_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

const META = {
  protocolVersion: "io.modelcontextprotocol/protocolVersion",
  clientCapabilities: "io.modelcontextprotocol/clientCapabilities",
  serverInfo: "io.modelcontextprotocol/serverInfo",
} as const;

export const ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const;

export type RpcId = string | number;
export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}
export type RpcResponse = { jsonrpc: "2.0"; id: RpcId | null } & ({ result: Record<string, unknown> } | { error: RpcError });

export const PARSE_ERROR: RpcResponse = { jsonrpc: "2.0", id: null, error: { code: ERROR.parse, message: "Parse error" } };

const SERVER_INFO = { name: "xrpler", version: pkg.version };
const INSTRUCTIONS =
  "Read-only XRP Ledger and Xahau tools: accounts, tokens and whether an issuer is who it claims, supply and Ripple's escrow, XRP's price across exchanges, derivatives, the ecosystem, DEX order books, AMM pools, lending, an account's positions and transaction dry-runs. The ledger tools read xrpl:mainnet unless given `network`. Nothing is signed or submitted and no key is needed.";
// The list only changes with a new release of the server.
const CACHE = { ttlMs: 3_600_000, cacheScope: "public" };

/** The revision a request speaks, from its `_meta`; legacy when it names none. */
export type Era = { era: "modern"; version: string } | { era: "legacy" };

/**
 * The era of a request, or the error a malformed or unsupported `_meta` earns. Exported for Streamable HTTP, which
 * must answer these errors with 400 before it compares the headers with the body.
 */
export function readEra({ method, params }: { method: string; params: unknown }): Era | { error: RpcError } {
  const meta = isObject(params) && isObject(params._meta) ? params._meta : {};
  const version = meta[META.protocolVersion];
  if (version === undefined) {
    // server/discover exists only in the modern era, where every request names its version.
    if (method === "server/discover") return invalidParams(`_meta "${META.protocolVersion}" is required`);
    return { era: "legacy" };
  }
  if (typeof version !== "string") return invalidParams(`_meta "${META.protocolVersion}" must be a string`);
  if (!SUPPORTED_VERSIONS.includes(version)) {
    return { error: { code: ERROR.unsupportedVersion, message: "Unsupported protocol version", data: { supported: SUPPORTED_VERSIONS, requested: version } } };
  }
  if (!MODERN_VERSIONS.includes(version)) return { era: "legacy" };
  if (!isObject(meta[META.clientCapabilities])) return invalidParams(`_meta "${META.clientCapabilities}" is required`);
  return { era: "modern", version };
}

/**
 * The answer to one parsed JSON-RPC message, undefined for a notification or a stray response. Tool failures and
 * invalid arguments come back as `isError` results the model can act on; only protocol faults are JSON-RPC errors.
 */
export async function handleMcp({
  message,
  tools,
  defaultNetwork = "xrpl:mainnet",
  signal,
  lookupHost,
}: {
  message: unknown;
  tools: readonly ReadTool[];
  defaultNetwork?: Network;
  signal?: AbortSignal;
  /** See ReadContext. */
  lookupHost?: LookupHost;
}): Promise<RpcResponse | undefined> {
  if (!isObject(message)) return invalidRequest(null);
  const { id, method, params } = message;
  const validId = typeof id === "string" || Number.isInteger(id) ? (id as RpcId) : null;
  if (typeof method !== "string") return "id" in message && ("result" in message || "error" in message) ? undefined : invalidRequest(validId);
  if (message.jsonrpc !== "2.0" || (id !== undefined && validId === null)) return invalidRequest(validId);
  if (params !== undefined && !isObject(params)) return invalidRequest(validId);
  if (id === undefined) return undefined;

  const era = readEra({ method, params });
  if ("error" in era) return { jsonrpc: "2.0", id: validId, error: era.error };
  const modern = era.era === "modern";
  const reply = (outcome: Outcome): RpcResponse =>
    "error" in outcome
      ? { jsonrpc: "2.0", id: validId, error: outcome.error }
      : { jsonrpc: "2.0", id: validId, result: modern ? { resultType: "complete", ...outcome.result, _meta: { [META.serverInfo]: SERVER_INFO } } : outcome.result };

  switch (method) {
    case "initialize": {
      const requested = isObject(params) ? params.protocolVersion : undefined;
      const protocolVersion = typeof requested === "string" && LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
      return { jsonrpc: "2.0", id: validId, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
    }
    case "ping":
      return reply(modern ? methodNotFound(method) : { result: {} });
    case "server/discover":
      return reply({ result: { supportedVersions: SUPPORTED_VERSIONS, capabilities: { tools: {} }, instructions: INSTRUCTIONS, ...CACHE } });
    case "tools/list":
      // Never issues a cursor, so any cursor is one it did not give out.
      if (isObject(params) && params.cursor !== undefined) return reply(invalidParams("Unknown cursor"));
      return reply({ result: { tools: tools.map(describe), ...(modern ? CACHE : {}) } });
    case "tools/call":
      return reply(await call({ params, tools, defaultNetwork, signal, lookupHost }));
    default:
      return reply(methodNotFound(method));
  }
}

type Outcome = { result: Record<string, unknown> } | { error: RpcError };

function describe(tool: ReadTool) {
  const guidelines = tool.promptGuidelines?.length ? `\n\n${tool.promptGuidelines.join("\n")}` : "";
  return {
    name: tool.name,
    title: tool.label,
    description: tool.description + guidelines,
    inputSchema: tool.parameters,
    // 2025 revisions (and the SDKs built on them) reject an outputSchema without a root `type: "object"`, which a
    // union of objects (anyOf) lacks; adding it changes nothing about which values pass.
    outputSchema: { type: "object", ...tool.output },
    // Reads a public ledger over the network; never writes.
    annotations: { title: tool.label, readOnlyHint: true, openWorldHint: true },
  };
}

const validators = new WeakMap<ReadTool, { input: Validator; output: Validator }>();

async function call({
  params,
  tools,
  defaultNetwork,
  signal,
  lookupHost,
}: {
  params: unknown;
  tools: readonly ReadTool[];
  defaultNetwork: Network;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<Outcome> {
  if (!isObject(params) || typeof params.name !== "string") return invalidParams("params.name must be a tool name");
  const tool = tools.find((t) => t.name === params.name);
  if (!tool) return invalidParams(`Unknown tool: ${params.name}`);
  const args = params.arguments ?? {};
  if (!isObject(args)) return invalidParams("params.arguments must be an object");

  let check = validators.get(tool);
  if (!check) validators.set(tool, (check = { input: compile(tool.parameters), output: compile(tool.output) }));
  const input = check.input.validate(args);
  if (!input.ok) return failure(`Invalid arguments for ${tool.name}: ${input.errors.map((e) => `${e.path || "/"} ${e.message}`).join("; ")}`);

  let result: Awaited<ReturnType<ReadTool["run"]>>;
  try {
    result = await tool.run(input.value, { network: defaultNetwork, signal, lookupHost });
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
  const output = check.output.validate(result.structured);
  if (!output.ok) {
    return { error: { code: ERROR.internal, message: `${tool.name} returned structured content that breaks its outputSchema`, data: output.errors } };
  }
  // The spec suggests the JSON again as text for clients that ignore structuredContent; the text already carries the
  // same facts for the model, and doubling it costs every caller tokens.
  return { result: { content: [{ type: "text", text: result.text }], structuredContent: result.structured, isError: false } };
}

const failure = (text: string): Outcome => ({ result: { content: [{ type: "text", text }], isError: true } });
const invalidParams = (message: string): Outcome & { error: RpcError } => ({ error: { code: ERROR.invalidParams, message } });
const methodNotFound = (method: string): Outcome => ({ error: { code: ERROR.methodNotFound, message: `Method not found: ${method}` } });
const invalidRequest = (id: RpcId | null): RpcResponse => ({ jsonrpc: "2.0", id, error: { code: ERROR.invalidRequest, message: "Invalid Request" } });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
