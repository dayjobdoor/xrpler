// `bun run test:workerd` runs test/workerd/worker.ts on workerd, without nodejs_compat and without Node on this machine:
// every reader once against the live APIs, and every tool of the MCP server over HTTP. workerd is started directly,
// since `wrangler dev` needs Node to reach it. A source that is down fails its line, so a failure may be the source's.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mcpTools } from "../mcp/tools.ts";

// Pinned, as `bun x` would run whatever npm has that day. Raise it by hand.
const WORKERD = "workerd@1.20261223.1";

const ACCOUNT = "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J";
/** What each MCP tool is called with. A tool missing here fails, so a new one gets its line. */
const CALLS: Record<string, object> = {
  xrpl_account: { account: ACCOUNT },
  xrpl_token: { asset: "RLUSD" },
  xrpl_supply: {},
  xrpl_markets: { fiats: ["usd", "jpy"] },
  xrpl_derivatives: {},
  xrpl_ecosystem: {},
  xrpl_orderbook: { base: "XRP", quote: "RLUSD" },
  xrpl_amm: { asset: "XRP", asset2: "RLUSD" },
  xrpl_lending: {},
  xrpl_positions: { account: ACCOUNT },
  xrpl_simulate: { tx_json: { TransactionType: "AccountSet", Account: ACCOUNT } },
};

const dir = mkdtempSync(join(tmpdir(), "xrpler-workerd-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "../test/workerd/worker.ts")],
  outdir: dir,
  target: "browser",
  conditions: ["workerd", "worker"],
  plugins: [
    {
      name: "web APIs only",
      // The browser target would quietly bundle a stand-in for a Node module.
      setup(build) {
        build.onResolve({ filter: /^(node|bun):|^(fs|path|os|crypto|net|buffer|stream|util|child_process)$/ }, ({ path, importer }) => {
          throw new Error(`${importer} imports ${path}`);
        });
      },
    },
  ],
});
if (!built.success) throw new AggregateError(built.logs, "the Worker does not bundle");
writeFileSync(
  join(dir, "config.capnp"),
  `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .worker)],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")],
);
const worker :Workerd.Worker = (modules = [(name = "worker.js", esModule = embed "worker.js")], compatibilityDate = "2026-01-01");
`,
);

const workerd = Bun.spawn([process.execPath, "x", WORKERD, "serve", "--control-fd=1", join(dir, "config.capnp")], { stdout: "pipe", stderr: "inherit" });

/** The port workerd reports on its control channel, one JSON line per event. */
async function listening(): Promise<string> {
  const text = new TextDecoder();
  let output = "";
  for await (const chunk of workerd.stdout) {
    output += text.decode(chunk, { stream: true });
    const port = /"event":"listen".*?"port":(\d+)/.exec(output)?.[1];
    if (port) return `http://127.0.0.1:${port}/`;
  }
  throw new Error(`workerd ended before it listened: ${output}`);
}

let failed = 0;
const report = (name: string, error?: string) => {
  if (error !== undefined) failed++;
  console.log(`${error === undefined ? "ok  " : "FAIL"} ${name}${error === undefined ? "" : `: ${error}`}`);
};

try {
  const url = await listening();
  const readers = (await (await fetch(url, { signal: AbortSignal.timeout(120_000) })).json()) as Record<string, { ok?: unknown; error?: string }>;
  for (const [name, { error }] of Object.entries(readers)) report(name, error);

  const mcp = async (method: string, params: object = {}) => {
    const response = await fetch(new URL("/mcp", url), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(60_000),
    });
    return (await response.json()) as { result?: { tools?: { name: string }[]; isError?: boolean }; error?: { message: string } };
  };
  const listed = await mcp("tools/list");
  report("mcp tools/list", listed.result?.tools?.length === mcpTools.length ? undefined : JSON.stringify(listed).slice(0, 200));
  // One at a time: they share the same public nodes, which limit how often they answer.
  for (const { name } of mcpTools) {
    const args = CALLS[name];
    const called = args && (await mcp("tools/call", { name, arguments: args }));
    const error = !called ? "no arguments for it in CALLS" : called.result && !called.result.isError ? undefined : JSON.stringify(called).slice(0, 200);
    report(`mcp tools/call ${name}`, error);
  }
} finally {
  workerd.kill();
}
process.exit(failed ? 1 : 0);
