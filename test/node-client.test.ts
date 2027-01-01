import { expect, test } from "bun:test";
import { clientFor, followMarkers, nodeClient, rpcOf } from "../extensions/wallet/ledger.ts";

const LAGGING = { result: { status: "error", error: "lgrNotFound", error_message: "ledgerNotFound" } };
const FOUND = { result: { status: "success", ledger_index: 7 } };

/** A node that sends these answers in order, the last one for good, and names `validated` as its newest ledger. */
function node(answers: object[], validated: object = FOUND) {
  const waits: number[] = [];
  let asked = 0;
  const fetch = (async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    if (method === "ledger" && params[0].ledger_index === "validated") return Response.json(validated);
    return Response.json(answers[Math.min(asked++, answers.length - 1)]);
  }) as unknown as typeof globalThis.fetch;
  const client = nodeClient({ url: "https://node.example/", fetch, wait: async (ms) => void waits.push(ms) });
  return { client, waits, asked: () => asked };
}

test("a pinned read is asked again while the node lacks the ledger", async () => {
  const { client, asked } = node([LAGGING, LAGGING, FOUND]);
  expect(await client.request("account_info", { ledger_index: 7 })).toMatchObject({ ledger_index: 7 });
  expect(asked()).toBe(3);
});

test("it gives up with the node's own error after longer than a ledger takes to close", async () => {
  const { client, asked, waits } = node([LAGGING]);
  await expect(client.request("account_info", { ledger_index: 7 })).rejects.toMatchObject({ code: "lgrNotFound" });
  expect(asked()).toBe(4);
  expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThan(4000);
});

test("other errors, and reads not pinned to a number, are not asked again", async () => {
  const missing = node([{ result: { status: "error", error: "actNotFound", error_message: "Account not found." } }]);
  await expect(missing.client.request("account_info", { ledger_index: 7 })).rejects.toMatchObject({ code: "actNotFound" });
  expect(missing.asked()).toBe(1);
  const latest = node([LAGGING]);
  await expect(latest.client.request("account_info", { ledger_index: "validated" })).rejects.toMatchObject({ code: "lgrNotFound" });
  expect(latest.asked()).toBe(1);
});

test("a ledger older than the node keeps fails at once, and one the node cannot place is asked again", async () => {
  const old = node([LAGGING], { result: { status: "success", ledger_index: 21_608 } });
  await expect(old.client.request("ledger", { ledger_index: 7 })).rejects.toMatchObject({ code: "lgrNotFound" });
  expect(old.asked()).toBe(1);
  expect(old.waits).toEqual([]);
  const silent = node([LAGGING, FOUND], LAGGING);
  expect(await silent.client.request("ledger", { ledger_index: 7 })).toMatchObject({ ledger_index: 7 });
});

test("a caller that stops ends the wait at once", async () => {
  const stop = new AbortController();
  const fetch = (async () => {
    setTimeout(() => stop.abort(), 5);
    return Response.json(LAGGING);
  }) as unknown as typeof globalThis.fetch;
  const start = performance.now();
  await expect(nodeClient({ url: "https://node.example/", fetch }).request("ledger", { ledger_index: 7 }, { signal: stop.signal })).rejects.toThrow();
  expect(performance.now() - start).toBeLessThan(900);
});

test("XRPL_MAINNET_RPC replaces the XRPL mainnet node only", () => {
  const env = { XRPL_MAINNET_RPC: "https://node.example/" };
  expect(rpcOf("xrpl:mainnet", env)).toBe("https://node.example/");
  expect(rpcOf("xrpl:testnet", env)).toBe(rpcOf("xrpl:testnet", {}));
  expect(rpcOf("xahau:mainnet", env)).toBe(rpcOf("xahau:mainnet", {}));
  expect(rpcOf("xrpl:mainnet", { XRPL_MAINNET_RPC: " " })).toBe(rpcOf("xrpl:mainnet", {}));
});

test("a node URL that is not https is refused without repeating it", () => {
  for (const url of ["http://node.example/s3cret", "s3cret"]) {
    expect(() => rpcOf("xrpl:mainnet", { XRPL_MAINNET_RPC: url })).toThrow(/^XRPL_MAINNET_RPC must be an https URL$/);
  }
});

test("clientFor asks the node XRPL_MAINNET_RPC names", async () => {
  const before = process.env.XRPL_MAINNET_RPC;
  const original = globalThis.fetch;
  const urls: string[] = [];
  process.env.XRPL_MAINNET_RPC = "https://node.example/";
  globalThis.fetch = (async (url: string) => (urls.push(url), Response.json(FOUND))) as unknown as typeof globalThis.fetch;
  try {
    await clientFor("xrpl:mainnet").request("ledger", {});
  } finally {
    globalThis.fetch = original;
    if (before === undefined) delete process.env.XRPL_MAINNET_RPC;
    else process.env.XRPL_MAINNET_RPC = before;
  }
  expect(urls).toEqual(["https://node.example/"]);
});

test("pages end with the marker, and a node that repeats one is an error, not an endless read", async () => {
  const walk = async (markers: (string | undefined)[]) => {
    const asked: unknown[] = [];
    for await (const _page of followMarkers(async ({ marker }) => (asked.push(marker), { marker: markers[asked.length - 1] }))) if (asked.length > 5) break;
    return asked;
  };
  expect(await walk(["a", "b", undefined])).toEqual([undefined, "a", "b"]);
  await expect(walk(["a", "a", "a", "a", "a", "a"])).rejects.toThrow("same page marker twice");
});
