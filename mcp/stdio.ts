#!/usr/bin/env bun
// The MCP server over stdio, one JSON-RPC message per line. `bun mcp/stdio.ts` anywhere; `node mcp/stdio.ts`
// (Node >= 22.19, type stripping) only from a checkout: Node refuses to strip types under node_modules, so an npm
// install needs bun.
import { createInterface } from "node:readline";
import { nodeLookup } from "../extensions/nft/node-lookup.ts";
import { handleMcp, PARSE_ERROR, type RpcId } from "./server.ts";
import { mcpTools } from "./tools.ts";

// stdout carries JSON-RPC only; a stray console.log in a dependency would break the stream.
console.log = console.info = console.debug = console.error;

const inFlight = new Map<RpcId, AbortController>();
const write = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => void answer(line));
// stdin closing is the shutdown signal: stop the reads in flight and drop their answers, then the process ends.
lines.on("close", () => {
  for (const controller of inFlight.values()) controller.abort();
  inFlight.clear();
});

async function answer(line: string) {
  if (!line.trim()) return;
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    write(PARSE_ERROR);
    return;
  }
  const { id, method, params } = (message ?? {}) as { id?: RpcId; method?: unknown; params?: { requestId?: RpcId } };
  if (method === "notifications/cancelled") {
    // The spec forbids any further message for a cancelled request.
    const requestId = params?.requestId;
    if (requestId === undefined) return;
    inFlight.get(requestId)?.abort();
    inFlight.delete(requestId);
    return;
  }
  const controller = new AbortController();
  const tracked = typeof method === "string" && (typeof id === "string" || typeof id === "number");
  if (tracked) inFlight.set(id, controller);
  const response = await handleMcp({ message, tools: mcpTools, signal: controller.signal, lookupHost: nodeLookup });
  if (tracked) {
    if (inFlight.get(id) !== controller) return;
    inFlight.delete(id);
  }
  if (response) write(response);
}
