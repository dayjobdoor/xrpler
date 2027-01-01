import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { arr, compile, lit, map, obj, opt, type Static, str, union } from "@earendil-works/pi-schema";
import { readFileSync } from "node:fs";
import { isOffline } from "./runtime.ts";

// mcp.json at the package root is the Agent Plugins manifest other hosts (OpenClaw, ...) read; pi does not read a
// package's mcp.json, so this registers the same servers, plus the ones that need a credential.

/** mcp.json's own server (mcp/stdio.ts): pi already has its tools natively, so it would only list them twice. */
const NATIVE_IN_PI = "xrpler";

const Server = union([
  obj({ type: lit("stdio"), command: str({ minLength: 1 }), args: opt(arr(str())), env: opt(map(str())) }),
  obj({ type: lit("streamable-http"), url: str({ minLength: 1 }), headers: opt(map(str())) }),
]);
const Manifest = compile(obj({ mcpServers: map(Server) }, { open: true }));

/**
 * Servers that need a token. The Agent Plugins spec forbids ${VAR} expansion in mcp.json headers (and secrets in
 * them), so these cannot live there; here a server whose ${VAR}s are not all set is skipped rather than left failing auth.
 */
const PI_ONLY_SERVERS: Record<string, Static<typeof Server>> = {
  xrpdev: { type: "streamable-http", url: "https://xrp.589.workers.dev/mcp", headers: { Authorization: "Bearer ${XRPDEV_MCP_TOKEN}" } },
};

/** What pi adds on top of the portable entry: how the model reaches each server's tools. */
const PI_OPTIONS: Record<string, { description: string; toolExposure?: Record<string, "hidden"> }> = {
  "xrpl-docs": { description: "XRP Ledger documentation and official client libraries: search, then read pages or sections." },
  xrpdev: {
    description: "Live XRP Ledger and Xahau data, unsigned transaction builders, codec and XLS lookup (xrpdev).",
    // The agent holds no keys; a signed blob reaching submit would come from outside its view.
    toolExposure: { submit: "hidden" },
  },
};

export default function mcp(pi: ExtensionAPI) {
  const manifest = Manifest.validate(JSON.parse(readFileSync(new URL("../mcp.json", import.meta.url), "utf8")));
  if (!manifest.ok) throw new Error(`xrpler mcp.json: ${manifest.errors.map((e) => `${e.path} ${e.message}`).join("; ")}`);

  for (const [name, server] of Object.entries({ ...manifest.value.mcpServers, ...PI_ONLY_SERVERS })) {
    if (name === NATIVE_IN_PI) continue;
    const expanded = expandEnv(server);
    if (!expanded) continue;
    // codemode exposure is what makes pi turn codemode on, which also reaches xrpler's own deferred tools.
    // PI_OFFLINE: registered but not connected at startup; /mcp can still enable them.
    pi.registerMcpServer(name, { ...expanded, exposure: "codemode", enabled: !isOffline(), ...PI_OPTIONS[name] });
  }
}

/** The entry with every ${VAR} replaced from the environment, or undefined when one of them is not set. */
export function expandEnv<T>(value: T, env: NodeJS.ProcessEnv = process.env): T | undefined {
  let missing = false;
  const json = JSON.stringify(value).replace(/\$\{([A-Z0-9_]+)\}/g, (_, name: string) => {
    const set = env[name];
    if (!set) missing = true;
    return JSON.stringify(set ?? "").slice(1, -1);
  });
  return missing ? undefined : (JSON.parse(json) as T);
}
