import type { ReadTool } from "../extensions/tool.ts";
import { fromBase64 } from "../extensions/runtime.ts";
import { type Era, ERROR, handleMcp, LEGACY_VERSIONS, MODERN_VERSIONS, PARSE_ERROR, readEra } from "./server.ts";
import { mcpTools } from "./tools.ts";

// The MCP server over Streamable HTTP for workerd (no nodejs_compat), stateless and JSON-only: no session ids, no SSE,
// no GET stream (2026-07-28 basic/transports/streamable-http, which also covers the 2025 revisions it replaced).

const MAX_BODY_BYTES = 64 * 1024;
// DNS rebinding hands a page on any host the loopback address, so only loopback origins pass; clients that are not
// browsers send no Origin. Browser clients on another origin, even loopback on another port, cannot use it as is: it answers
// OPTIONS with 405 and sends no CORS headers. Serving them would take a CORS preflight and headers, and their origins listed here.
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export default {
  fetch: (request: Request): Promise<Response> =>
    new URL(request.url).pathname === "/mcp" ? serveMcp({ request, tools: mcpTools }) : Promise.resolve(new Response(null, { status: 404 })),
};

export async function serveMcp({ request, tools }: { request: Request; tools: readonly ReadTool[] }): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (origin !== null && !isLoopback(origin)) return refuse({ status: 403, code: ERROR.invalidRequest, message: "Origin not allowed" });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return refuse({ status: 415, code: ERROR.invalidRequest, message: "Content-Type must be application/json" });
  }
  const body = await readBody(request);
  if (body === undefined) return refuse({ status: 413, code: ERROR.invalidRequest, message: `Body over ${MAX_BODY_BYTES} bytes` });

  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    return Response.json(PARSE_ERROR, { status: 400 });
  }
  const { id, method, params } = (message ?? {}) as { id?: unknown; method?: unknown; params?: unknown };
  const rpcId = typeof id === "string" || typeof id === "number" ? id : null;
  let modern = false;
  if (typeof method === "string" && id !== undefined) {
    const era = readEra({ method, params });
    const fault = "error" in era ? era.error : checkHeaders({ headers: request.headers, method, params, era });
    if (fault) return Response.json({ jsonrpc: "2.0", id: rpcId, error: fault }, { status: 400 });
    modern = "era" in era && era.era === "modern";
  }

  const response = await handleMcp({ message, tools, signal: request.signal });
  if (!response) return new Response(null, { status: 202 });
  if (!("error" in response)) return Response.json(response);
  const code = response.error.code;
  const status = code === ERROR.invalidRequest ? 400 : code === ERROR.methodNotFound && modern ? 404 : 200;
  return Response.json(response, { status });
}

/** The error a request's headers earn against its body, undefined when they agree. */
function checkHeaders({ headers, method, params, era }: { headers: Headers; method: string; params: unknown; era: Era }) {
  const version = headers.get("MCP-Protocol-Version");
  const mismatch = (message: string) => ({ code: ERROR.headerMismatch, message: `Header mismatch: ${message}` });
  if (era.era === "legacy") {
    // Legacy clients send the header on every request after initialize; one without it predates 2025-06-18.
    if (method === "initialize") return undefined;
    if (version !== null && MODERN_VERSIONS.includes(version)) return mismatch(`MCP-Protocol-Version ${version} but no version in _meta`);
    if (version === null || !LEGACY_VERSIONS.includes(version)) {
      return { code: ERROR.invalidRequest, message: `Unsupported MCP-Protocol-Version ${version ?? "(missing)"}; supported: ${LEGACY_VERSIONS.join(", ")}` };
    }
    return undefined;
  }
  if (version !== era.version) return mismatch(`MCP-Protocol-Version ${version ?? "(missing)"} but _meta says ${era.version}`);
  if (headers.get("Mcp-Method") !== method) return mismatch(`Mcp-Method ${headers.get("Mcp-Method") ?? "(missing)"} but body method ${method}`);
  if (method === "tools/call") {
    const name = decodeHeader(headers.get("Mcp-Name"));
    const bodyName = (params as { name?: unknown } | undefined)?.name;
    if (name === undefined || name !== bodyName) return mismatch(`Mcp-Name ${name ?? "(missing)"} but body name ${String(bodyName)}`);
  }
  return undefined;
}

/** A header value, Base64 sentinel (`=?base64?...?=`) decoded; undefined when missing or not decodable. */
function decodeHeader(value: string | null): string | undefined {
  const encoded = value === null ? undefined : /^=\?base64\?(.*)\?=$/.exec(value)?.[1];
  if (encoded === undefined) return value ?? undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(encoded));
  } catch {
    return undefined;
  }
}

/** The body as text, undefined when it is over the cap (Content-Length may be absent or lie). */
async function readBody(request: Request): Promise<string | undefined> {
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function isLoopback(origin: string): boolean {
  try {
    return LOOPBACK.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

// The spec allows these transport refusals to carry a JSON-RPC error without an id.
const refuse = ({ status, code, message }: { status: number; code: number; message: string }) => Response.json({ jsonrpc: "2.0", error: { code, message } }, { status });
