import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { compile, int, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { readTool } from "../extensions/tool.ts";
import { NETWORKS } from "../extensions/wallet/ledger.ts";
import { handleMcp, type RpcResponse } from "../mcp/server.ts";
import { mcpTools } from "../mcp/tools.ts";
import { serveMcp } from "../mcp/worker.ts";
import { waitFor } from "./wait.ts";

const echo = readTool({
  name: "fake_echo",
  label: "Fake echo",
  description: "Echoes its text.",
  promptSnippet: "Echo",
  promptGuidelines: ["Echo only short text."],
  parameters: obj({ text: str({ minLength: 1 }), network: opt(oneOf(NETWORKS)) }),
  output: obj({ text: str(), network: str(), ledgerIndex: int() }),
  async run({ text, network }, context) {
    if (text === "throw") throw new Error("node unreachable");
    if (text === "break") return { text, structured: { text, network: "x", ledgerIndex: "1" as unknown as number } };
    return { text: `echo ${text}`, structured: { text, network: network ?? context.network, ledgerIndex: 1 } };
  },
});
const tools = [echo];

const MODERN = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const rpc = (method: string, params?: Record<string, unknown>, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, params });
const modern = (method: string, params: Record<string, unknown> = {}) => rpc(method, { ...params, _meta: MODERN });
const ask = (message: unknown) => handleMcp({ message, tools });
const result = (response: RpcResponse | undefined) => (response && "result" in response ? response.result : undefined) as Record<string, any>;
const error = (response: RpcResponse | undefined) => (response && "error" in response ? response.error : undefined);

test("legacy clients negotiate a 2025 revision through initialize and get results without modern fields", async () => {
  const init = result(await ask(rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })));
  expect(init).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "xrpler" } });
  // A revision it does not speak gets its newest legacy one; the client decides whether to go on.
  expect(result(await ask(rpc("initialize", { protocolVersion: "2024-11-05" }))).protocolVersion).toBe("2025-11-25");
  expect(await ask({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
  expect(result(await ask(rpc("ping")))).toEqual({});
  const list = result(await ask(rpc("tools/list")));
  expect(list.resultType).toBeUndefined();
  expect(list.ttlMs).toBeUndefined();
});

test("modern requests are served statelessly from their _meta, and a bad _meta is refused", async () => {
  const discover = result(await ask(modern("server/discover")));
  expect(discover).toMatchObject({ resultType: "complete", supportedVersions: ["2026-07-28", "2025-11-25", "2025-06-18"], capabilities: { tools: {} }, cacheScope: "public" });
  expect(discover._meta["io.modelcontextprotocol/serverInfo"].name).toBe("xrpler");

  const list = result(await ask(modern("tools/list")));
  expect(list).toMatchObject({ resultType: "complete", ttlMs: 3_600_000, cacheScope: "public" });
  expect(list.tools).toEqual([
    {
      name: "fake_echo",
      title: "Fake echo",
      description: "Echoes its text.\n\nEcho only short text.",
      inputSchema: echo.parameters,
      outputSchema: echo.output,
      annotations: { title: "Fake echo", readOnlyHint: true, openWorldHint: true },
    },
  ]);
  expect(JSON.parse(JSON.stringify(list.tools[0].inputSchema)).required).toEqual(["text"]);

  expect(error(await ask(modern("ping")))?.code).toBe(-32601);
  expect(error(await ask(modern("tools/list", { cursor: "x" })))?.code).toBe(-32602);
  const unsupported = error(await ask(rpc("tools/list", { _meta: { ...MODERN, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } })));
  expect(unsupported).toEqual({ code: -32022, message: "Unsupported protocol version", data: { supported: ["2026-07-28", "2025-11-25", "2025-06-18"], requested: "1900-01-01" } });
  expect(error(await ask(rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } })))?.code).toBe(-32602);
  expect(error(await ask(rpc("server/discover")))?.code).toBe(-32602);
});

test("tools/call: tool failures and bad arguments are isError results, protocol faults are JSON-RPC errors", async () => {
  const ok = result(await ask(modern("tools/call", { name: "fake_echo", arguments: { text: "hi" } })));
  expect(ok).toMatchObject({ resultType: "complete", isError: false, content: [{ type: "text", text: "echo hi" }] });
  expect(ok.structuredContent).toEqual({ text: "hi", network: "xrpl:mainnet", ledgerIndex: 1 });
  const lookupHost = async () => [];
  let given: unknown;
  await handleMcp({ message: rpc("tools/call", { name: "fake_echo", arguments: { text: "hi" } }), tools: [{ ...echo, run: (params, context) => ((given = context.lookupHost), echo.run(params, context)) }], lookupHost });
  expect(given).toBe(lookupHost);
  const testnet = await handleMcp({ message: rpc("tools/call", { name: "fake_echo", arguments: { text: "hi" } }), tools, defaultNetwork: "xrpl:testnet" });
  expect(result(testnet).structuredContent.network).toBe("xrpl:testnet");

  const invalid = result(await ask(rpc("tools/call", { name: "fake_echo", arguments: { text: "", network: "xrpl:moon", extra: 1 } })));
  expect(invalid.isError).toBe(true);
  expect(invalid.content[0].text).toStartWith("Invalid arguments for fake_echo: ");
  expect(invalid.content[0].text).toContain("/network");
  expect(result(await ask(rpc("tools/call", { name: "fake_echo" }))).isError).toBe(true);

  expect(result(await ask(rpc("tools/call", { name: "fake_echo", arguments: { text: "throw" } })))).toEqual({
    content: [{ type: "text", text: "node unreachable" }],
    isError: true,
  });
  expect(error(await ask(rpc("tools/call", { name: "fake_echo", arguments: { text: "break" } })))?.code).toBe(-32603);
  expect(error(await ask(rpc("tools/call", { name: "nope", arguments: {} })))).toEqual({ code: -32602, message: "Unknown tool: nope" });
  expect(error(await ask(rpc("tools/call", { name: "fake_echo", arguments: [] })))?.code).toBe(-32602);
  expect(error(await ask(rpc("resources/list")))?.code).toBe(-32601);
});

test("malformed messages get Invalid Request; notifications and stray responses get nothing", async () => {
  expect(await ask({ jsonrpc: "2.0", id: 7, method: 3 })).toEqual({ jsonrpc: "2.0", id: 7, error: { code: -32600, message: "Invalid Request" } });
  expect(error(await ask({ jsonrpc: "1.0", id: 1, method: "ping" }))?.code).toBe(-32600);
  expect(await ask({ jsonrpc: "2.0", id: null, method: "ping" })).toMatchObject({ id: null, error: { code: -32600 } });
  expect(error(await ask([rpc("ping")]))?.code).toBe(-32600);
  expect(await ask({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } })).toBeUndefined();
  expect(await ask({ jsonrpc: "2.0", id: 1, result: {} })).toBeUndefined();
});

const post = (body: unknown, headers: Record<string, string> = {}) =>
  serveMcp({
    request: new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    tools,
  });
const MODERN_HEADERS = { "MCP-Protocol-Version": "2026-07-28" };

test("Streamable HTTP: transport checks before the body is trusted", async () => {
  expect((await post(modern("ping"), { Origin: "https://evil.example" })).status).toBe(403);
  expect((await post(modern("ping"), { Origin: "http://localhost.evil.example" })).status).toBe(403);
  expect((await post(rpc("initialize", { protocolVersion: "2025-11-25" }), { Origin: "http://localhost:6274" })).status).toBe(200);
  const get = await serveMcp({ request: new Request("http://localhost/mcp"), tools });
  expect([get.status, get.headers.get("Allow")]).toEqual([405, "POST"]);
  expect((await post("{}", { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await post(JSON.stringify({ pad: "x".repeat(70_000) }))).status).toBe(413);
  const parse = await post("{oops");
  expect([parse.status, (await parse.json()).error.code]).toEqual([400, -32700]);
  const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  expect([note.status, await note.text()]).toEqual([202, ""]);
});

test("Streamable HTTP: modern headers must match the body; status codes follow the error", async () => {
  const call = modern("tools/call", { name: "fake_echo", arguments: { text: "hi" } });
  const ok = await post(call, { ...MODERN_HEADERS, "Mcp-Method": "tools/call", "Mcp-Name": "fake_echo" });
  expect([ok.status, ok.headers.get("Content-Type")?.split(";")[0], (await ok.json()).result.structuredContent.text]).toEqual([200, "application/json", "hi"]);
  // The Base64 sentinel form of Mcp-Name decodes before the comparison.
  expect((await post(call, { ...MODERN_HEADERS, "Mcp-Method": "tools/call", "Mcp-Name": `=?base64?${btoa("fake_echo")}?=` })).status).toBe(200);

  for (const headers of [
    { ...MODERN_HEADERS, "Mcp-Method": "tools/call", "Mcp-Name": "other" },
    { ...MODERN_HEADERS, "Mcp-Method": "tools/list", "Mcp-Name": "fake_echo" },
    { "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/call", "Mcp-Name": "fake_echo" },
  ]) {
    const response = await post(call, headers);
    expect([response.status, (await response.json()).error.code]).toEqual([400, -32020]);
  }
  const unsupported = await post(rpc("tools/list", { _meta: { ...MODERN, "io.modelcontextprotocol/protocolVersion": "2099-01-01" } }), { "MCP-Protocol-Version": "2099-01-01", "Mcp-Method": "tools/list" });
  expect([unsupported.status, (await unsupported.json()).error.code]).toEqual([400, -32022]);
  const missing = await post(modern("subscriptions/listen"), { ...MODERN_HEADERS, "Mcp-Method": "subscriptions/listen" });
  expect([missing.status, (await missing.json()).error.code]).toEqual([404, -32601]);
  const unknownTool = await post(modern("tools/call", { name: "nope" }), { ...MODERN_HEADERS, "Mcp-Method": "tools/call", "Mcp-Name": "nope" });
  expect([unknownTool.status, (await unknownTool.json()).error.code]).toEqual([200, -32602]);
});

test("Streamable HTTP: legacy clients initialize without the header and send it afterwards", async () => {
  expect((await post(rpc("initialize", { protocolVersion: "2025-11-25" }))).status).toBe(200);
  expect((await post(rpc("tools/list"), { "MCP-Protocol-Version": "2025-06-18" })).status).toBe(200);
  const refused = await Promise.all([rpc("tools/list"), rpc("tools/list", {}, "seven"), { ...rpc("tools/list"), id: {} }].map((message) => post(message)));
  expect(refused.map(({ status }) => status)).toEqual([400, 400, 400]);
  // The client finds its request by the id; one that is no id cannot be given back.
  expect(await Promise.all(refused.map(async (response) => (await response.json()).id))).toEqual([1, "seven", null]);
  expect((await post(rpc("tools/list"), { "MCP-Protocol-Version": "2025-03-26" })).status).toBe(400);
});

// The real process with the real tool list: what Claude Code, Cursor or OpenClaw start from mcp.json.
test("stdio: a spawned server answers line by line, keeps stdout clean and exits when stdin closes", async () => {
  // A proxy that refuses connections makes every node request fail at once, offline.
  const child = spawn("bun", ["mcp/stdio.ts"], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9" },
  });
  const exited = once(child, "exit");
  const lines = createInterface({ input: child.stdout });
  const pending = new Map<unknown, (message: any) => void>();
  const stray: unknown[] = [];
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    const resolve = pending.get(message.id);
    pending.delete(message.id);
    if (resolve) resolve(message);
    else stray.push(message);
  });
  const send = (message: unknown, id?: unknown): Promise<any> => {
    const answer = id === undefined ? Promise.resolve(undefined) : new Promise((resolve) => pending.set(id, resolve));
    child.stdin.write(`${typeof message === "string" ? message : JSON.stringify(message)}\n`);
    return answer;
  };

  expect((await send(rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } }, 1), 1)).result.protocolVersion).toBe("2025-11-25");
  await send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const listed = (await send(rpc("tools/list", {}, 2), 2)).result.tools;
  expect(listed.map((tool: { name: string }) => tool.name)).toContain("xrpl_simulate");
  expect(listed.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
  // xrpl_amm's output is a union of objects; 2025 clients refuse the whole list unless every root says "object".
  expect(listed.filter((tool: { outputSchema: { type?: string } }) => tool.outputSchema.type !== "object")).toEqual([]);

  expect(await send("{not json", null)).toEqual({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  expect((await send(rpc("tools/call", { name: "nope", arguments: {} }, 3), 3)).error.code).toBe(-32602);
  const invalid = (await send(rpc("tools/call", { name: "xrpl_simulate", arguments: { tx_json: {} } }, 4), 4)).result;
  expect([invalid.isError, invalid.content[0].text]).toEqual([true, expect.stringContaining("Invalid arguments for xrpl_simulate")]);
  const thrown = (await send(rpc("tools/call", { name: "xrpl_simulate", arguments: { tx_json: { TransactionType: "AccountSet", Account: "rrrrrrrrrrrrrrrrrrrrrhoLvTp" } } }, 5), 5)).result;
  expect(thrown.isError).toBe(true);
  expect(thrown.structuredContent).toBeUndefined();

  child.stdin.end();
  expect(await exited).toEqual([0, null]);
  expect(stray).toEqual([]);
});

test("stdio: a cancelled call stops its read and gets no answer, whether its id is a number or a string", async () => {
  // A proxy that takes the connection and never answers holds a node request open.
  const held = new Set<object>();
  let taken = 0;
  const proxy = createServer((socket) => {
    taken++;
    held.add(socket);
    socket.on("error", () => {}).on("data", () => {}).on("close", () => held.delete(socket));
  }).listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  const child = spawn("bun", ["mcp/stdio.ts"], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, HTTPS_PROXY: url, HTTP_PROXY: url } });
  try {
    const answered: unknown[] = [];
    createInterface({ input: child.stdout }).on("line", (line) => answered.push(JSON.parse(line).id));
    const send = (message: unknown) => child.stdin.write(`${JSON.stringify(message)}\n`);
    for (const id of [7, "seven"]) {
      const before = taken;
      send(rpc("tools/call", { name: "xrpl_simulate", arguments: { tx_json: { TransactionType: "AccountSet", Account: "rrrrrrrrrrrrrrrrrrrrrhoLvTp" } } }, id));
      await waitFor(`call ${id} to reach the network`, () => taken > before, 10_000);
      send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } });
      await waitFor(`call ${id} to let go of it`, () => held.size === 0);
    }
    send(rpc("ping", {}, "last"));
    await waitFor("the ping", () => answered.length > 0);
    expect(answered).toEqual(["last"]);
  } finally {
    child.kill();
    proxy.close();
  }
});

const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD_HEX = "524C555344000000000000000000000000000000";
const POOL = "rhWTXC2m2gGGA9WozUaoMm6kLAVPb1tcS3";
const HOLDER = "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG";
const FEE_SETTINGS = "4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A651";
const rlusd = (value: string) => ({ currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value });
const pool = (xrpDrops: string, usd: string, lp: string) => ({ account: POOL, amount: xrpDrops, amount2: rlusd(usd), lp_token: { currency: "03B245BE580EC4F4386A751C084489EC4B514A2F", issuer: POOL, value: lp }, trading_fee: 300 });
const features = (on: boolean) => ({ features: Object.fromEntries(["SingleAssetVault", "LendingProtocol", "LendingProtocolV1_1", "AMM"].map((name, i) => [String(i).padStart(64, "0"), { name, enabled: on || name === "AMM", supported: true }])) });
const bookOffer = (gives: unknown, takes: unknown, quality: string) => ({ Account: HOLDER, TakerGets: gives, TakerPays: takes, quality });

/** A node's answers by method; a string is the error code it answers with. */
type Answers = Record<string, (params: Record<string, any>) => object | string>;
const NODE: Answers = {
  ledger: () => ({ ledger_index: 100, ledger: { close_time: 851216330, ledger_index: "100", total_coins: "99985509405880894" }, validated: true }),
  feature: () => features(true),
  book_offers: (p) => ({ offers: p.taker_gets.currency === "XRP" ? [bookOffer("10000000", rlusd("6"), "0.0000006")] : [bookOffer(rlusd("5"), "10000000", "2000000")] }),
  amm_info: () => ({ amm: pool("1000000000", "500", "707") }),
  account_info: (p) => ({ account_data: { Account: p.account, Balance: "10000000", Flags: 0, OwnerCount: 1 } }),
  account_tx: () => ({ ledger_index_min: 1, transactions: [] }),
  gateway_balances: () => ({}),
  account_lines: () => ({ lines: [] }),
  account_objects: (p) => ({ account: p.account, account_objects: [] }),
  ledger_entry: (p) => (p.index === FEE_SETTINGS ? { node: { LedgerEntryType: "FeeSettings", BaseFee: "a", ReserveBase: 1000000, ReserveIncrement: 200000 } } : "entryNotFound"),
  simulate: () => ({ engine_result: "tesSUCCESS", engine_result_message: "ok", ledger_index: 101, applied: false, tx_json: { Fee: "12" }, meta: { AffectedNodes: [] } }),
};
const EMPTY_POOL: Answers = { amm_info: () => ({ amm: pool("0", "0", "0") }) };
const NO_POOL: Answers = { amm_info: () => "actNotFound" };

test("every served tool's answer fits its output schema, for the pool-less, empty, not-enabled and nothing-found answers too", async () => {
  const cases: [string, Record<string, unknown>, Answers?][] = [
    ["xrpl_account", { account: HOLDER }],
    ["xrpl_account", { account: HOLDER, network: "xahau:mainnet" }],
    ["xrpl_account", { account: HOLDER }, { account_info: () => "actNotFound" }],
    ["xrpl_token", { asset: "RLUSD" }],
    ["xrpl_token", { asset: `USD.${HOLDER}` }, { gateway_balances: () => "tooBusy" }],
    ["xrpl_supply", {}],
    ["xrpl_supply", { network: "xahau:mainnet" }, { fee: () => "tooBusy" }],
    ["xrpl_derivatives", {}],
    ["xrpl_ecosystem", {}],
    ["xrpl_markets", {}, EMPTY_POOL],
    ["xrpl_orderbook", { base: "XRP", quote: "RLUSD", side: "buy", amount: "5" }],
    ["xrpl_orderbook", { base: "XRP", quote: "RLUSD", side: "sell", amount: "5" }, EMPTY_POOL],
    ["xrpl_orderbook", { base: "XRP", quote: "RLUSD", side: "buy", amount: "5" }, NO_POOL],
    ["xrpl_amm", { asset: "XRP", asset2: "RLUSD", account: HOLDER, side: "buy", amount: "5" }],
    ["xrpl_amm", { asset: "XRP", asset2: "RLUSD", account: HOLDER, side: "buy", amount: "5" }, EMPTY_POOL],
    ["xrpl_amm", { asset: "XRP", asset2: "RLUSD" }, NO_POOL],
    ["xrpl_amm", { asset: "XAH", asset2: `USD.${RLUSD_ISSUER}`, network: "xahau:mainnet" }],
    ["xrpl_lending", {}, { feature: () => features(false) }],
    ["xrpl_lending", { id: "AB".repeat(32), network: "xrpl:devnet" }],
    ["xrpl_positions", { account: HOLDER, network: "xrpl:devnet" }],
    ["xrpl_simulate", { tx_json: { TransactionType: "AccountSet", Account: HOLDER } }],
  ];
  expect(new Set(cases.map(([name]) => name))).toEqual(new Set(mcpTools.map((tool) => tool.name)));
  const realFetch = globalThis.fetch;
  try {
    for (const [name, args, answers] of cases) {
      const node = { ...NODE, ...answers };
      globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
        const body = init?.body ? (JSON.parse(String(init.body)) as { method?: string; params?: [Record<string, unknown>] }) : {};
        // Exchanges and every other site are down: their failure is an answer too.
        if (!body.method) return new Response(null, { status: 503 });
        const answer = node[body.method]?.(body.params?.[0] ?? {}) ?? "unknownCmd";
        return Response.json({ result: typeof answer === "string" ? { status: "error", error: answer, error_message: answer } : { status: "success", ...answer } });
      }) as typeof fetch;
      const tool = mcpTools.find((t) => t.name === name)!;
      const { structured } = await tool.run(args as never, { network: "xrpl:mainnet" });
      expect([name, args, compile(tool.output).validate(structured).ok]).toEqual([name, args, true]);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the pages that list the server's tools name every one and no other", async () => {
  const served = mcpTools.map(({ name }) => name).sort();
  for (const [page, line] of [["README.md", "- `xrpler` is this package's own server"], ["skills/xrpler/SKILL.md", "only the read-only tools served by `xrpler-mcp` exist"]] as const) {
    const text = (await Bun.file(new URL(`../${page}`, import.meta.url)).text()).split("\n").find((l) => l.includes(line))!;
    const list = text.slice(text.indexOf(line)).split(/, read-only|, not the signing/)[0]!;
    expect([page, [...list.matchAll(/`(xrpl_\w+)`/g)].map(([, name]) => name!).sort()]).toEqual([page, served]);
  }
});
