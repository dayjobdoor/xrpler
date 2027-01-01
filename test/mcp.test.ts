import { afterEach, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import mcp, { expandEnv } from "../extensions/mcp.ts";
import manifest from "../mcp.json" with { type: "json" };

const saved = process.env.XRPDEV_MCP_TOKEN;
afterEach(() => {
  if (saved === undefined) delete process.env.XRPDEV_MCP_TOKEN;
  else process.env.XRPDEV_MCP_TOKEN = saved;
});

function register() {
  const servers = new Map<string, Record<string, unknown>>();
  mcp({ registerMcpServer: (name: string, config: Record<string, unknown>) => servers.set(name, config) } as unknown as ExtensionAPI);
  return servers;
}

test("registers the public docs server always, xrpdev only once its token is set, and never its own xrpler server", () => {
  expect(Object.keys(manifest.mcpServers)).toContain("xrpler");
  delete process.env.XRPDEV_MCP_TOKEN;
  // Set, so only the explicit skip keeps xrpler out, not its unexpanded ${PLUGIN_ROOT}.
  process.env.PLUGIN_ROOT = "/plugin";
  try {
    expect([...register().keys()]).toEqual(["xrpl-docs"]);
  } finally {
    delete process.env.PLUGIN_ROOT;
  }

  process.env.XRPDEV_MCP_TOKEN = "t0ken";
  const xrpdev = register().get("xrpdev");
  expect(xrpdev?.headers).toEqual({ Authorization: "Bearer t0ken" });
  expect(xrpdev?.toolExposure).toEqual({ submit: "hidden" });
});

test("PI_OFFLINE disables the servers only when pi would read it as true", () => {
  const enabled = (value: string) => {
    process.env.PI_OFFLINE = value;
    try {
      return register().get("xrpl-docs")?.enabled;
    } finally {
      delete process.env.PI_OFFLINE;
    }
  };
  expect(["1", "true", "YES", "0", "false", ""].map(enabled)).toEqual([false, false, false, true, true, true]);
});

test("expandEnv keeps a value with quotes intact and refuses an entry with an unset variable", () => {
  expect(expandEnv({ a: "x ${V}" }, { V: 'q"uote' })).toEqual({ a: 'x q"uote' });
  expect(expandEnv({ a: "${V}", b: "${W}" }, { V: "1" })).toBeUndefined();
});
