import { afterEach, describe, expect, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { encodeSeed } from "xrp-dev/address";
import { NETWORK_PRESETS } from "xrp-dev/client";
import { Wallet } from "xrp-dev/wallet";
import wallet from "../extensions/wallet.ts";
import { currentNetwork } from "../extensions/wallet/current.ts";
import { explorerUrl, parseNetwork } from "../extensions/wallet/ledger.ts";
import { formatPreview, preview } from "../extensions/wallet/preview.ts";
import { plain } from "./theme.ts";
import { waitFor } from "./wait.ts";

type Tool = { name: string; execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; details?: unknown; structuredContent?: unknown }> };

type Command = { handler: (args: string, ctx: ExtensionContext) => Promise<void>; getArgumentCompletions: (typed: string) => unknown };
const commands = new Map<string, Command>();
const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => Promise<void>>();

function load(seed: string | undefined) {
  if (seed) process.env.XRPL_SEED = seed;
  // A fresh pi process: the network comes from XRPL_NETWORK again, not from an earlier test's /xrp network.
  delete (globalThis as Record<symbol, { network?: string }>)[Symbol.for("xrpler.network")]?.network;
  const tools = new Map<string, Tool>();
  const pi = {
    on: (name: string, handler: never) => handlers.set(name, handler),
    registerCommand: (name: string, command: Command) => commands.set(name, command),
    registerTool: (tool: Tool) => tools.set(tool.name, tool),
  } as unknown as ExtensionAPI;
  wallet(pi);
  return tools;
}

/** `answer` is what the user picks; null is a cancelled dialog. */
function ui({ approve, answer = approve ? "Yes" : "No" }: { approve: boolean; answer?: string | null }) {
  const asked: string[] = [];
  const offered: string[][] = [];
  const notes: string[] = [];
  const statuses: string[] = [];
  const ctx = {
    hasUI: true,
    ui: {
      select: async (title: string, options: string[]) => {
        asked.push(title);
        offered.push(options);
        return answer ?? undefined;
      },
      notify: (message: string) => notes.push(message),
      setStatus: (_key: string, text: string) => statuses.push(text),
      setWidget: () => {},
    },
  } as unknown as ExtensionContext;
  return { ctx, asked, offered, notes, statuses };
}

/** A node that answers what signing asks, and validates whatever is submitted; `blob()` is what it was sent. */
function fakeNode() {
  const hash = "A".repeat(64);
  let blob = "";
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: [Record<string, unknown>] };
    const answers: Record<string, unknown> = {
      account_info: { account_data: { Balance: blob ? "90000000" : "100000000", Sequence: 5 }, ledger_current_index: 100, ledger_index: 100, validated: true },
      account_lines: { lines: [] },
      fee: { drops: { base_fee: "10", median_fee: "10", minimum_fee: "10", open_ledger_fee: "10" }, current_queue_size: "0", max_queue_size: "100" },
      ledger_current: { ledger_current_index: 100 },
      ledger: { ledger_index: 100, ledger: { ledger_index: "100" }, validated: true },
      server_info: { info: { validated_ledger: { seq: 100, base_fee_xrp: 0.00001 }, load_factor: 1 } },
      submit: { engine_result: "tesSUCCESS", tx_json: { hash } },
      tx: { hash, validated: true, ledger_index: 101, meta: { TransactionResult: "tesSUCCESS" } },
      account_tx: { transactions: [] },
    };
    if (method === "submit") blob = String(params[0]!.tx_blob);
    if (!(method in answers)) throw new Error(`unexpected ${method}`);
    return Response.json({ result: { status: "success", ...(answers[method] as object) } });
  }) as typeof fetch;
  return { blob: () => blob };
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.PI_OFFLINE;
  delete process.env.XRPL_NETWORK;
  delete (globalThis as Record<symbol, { network?: string }>)[Symbol.for("xrpler.network")]?.network;
});

const newSeed = () => encodeSeed(crypto.getRandomValues(new Uint8Array(16)), "ed25519");

test("explorer links take each network's own paths", () => {
  const [account, tx] = ["rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", "A".repeat(64)];
  expect(explorerUrl({ network: "xrpl:testnet", kind: "account", id: account })).toBe(`https://testnet.xrpl.org/accounts/${account}`);
  expect(explorerUrl({ network: "xrpl:testnet", kind: "tx", id: tx })).toBe(`https://testnet.xrpl.org/transactions/${tx}`);
  expect(explorerUrl({ network: "xahau:mainnet", kind: "account", id: account })).toBe(`${NETWORK_PRESETS["xahau:mainnet"].explorer}/${account}`);
  expect(explorerUrl({ network: "xahau:mainnet", kind: "tx", id: tx })).toBe(`${NETWORK_PRESETS["xahau:mainnet"].explorer}/tx/${tx}`);
});

describe("wallet", () => {
  test("parseNetwork accepts short and full XRPL names and refuses others", () => {
    expect(parseNetwork(undefined)).toBe("xrpl:testnet");
    expect(parseNetwork("mainnet")).toBe("xrpl:mainnet");
    expect(parseNetwork("xahau:testnet")).toBe("xahau:testnet");
    expect(() => parseNetwork("xahau")).toThrow("XRPL_NETWORK");
  });

  test("shows Xahau amounts in XAH", () => {
    const text = formatPreview(preview({ network: "xahau:testnet", tx: { TransactionType: "Payment", Amount: "2500000", Fee: "15" } }));
    expect(text).toContain("Amount             : 2.5 XAH (2500000 drops)");
    expect(text).toContain("Fee                : 0.000015 XAH (15 drops)");
  });

  test("a balance read for the old network never shows after /xrp network switches", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url).startsWith(NETWORK_PRESETS["xrpl:testnet"].rpc)) {
        await gate;
        return Response.json({ result: { status: "success", account_data: { Balance: "100000000" } } });
      }
      return Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } });
    }) as typeof fetch;
    const tools = load(newSeed());
    const statuses: string[] = [];
    const ctx = {
      hasUI: true,
      ui: { setStatus: (_key: string, text: string) => statuses.push(text), setWidget: () => {}, notify: () => {}, select: async () => "Yes" },
    } as unknown as ExtensionContext;

    const slowTestnetRead = tools.get("xrpl_wallet")!.execute("id", {}, undefined, undefined, ctx);
    await commands.get("xrp")!.handler("network devnet", ctx);
    release();
    const answer = await slowTestnetRead;

    expect(answer.content[0]!.text).toContain("Network: xrpl:testnet");
    expect(statuses.at(-1)).toContain("xrpl:devnet");
    expect(statuses.at(-1)).toContain("unfunded");
    expect(statuses.some((s) => s.includes("100 XRP"))).toBe(false);
  });

  test("a session shows the balance as it starts, and with PI_OFFLINE asks no node for it", async () => {
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      return Response.json({ result: { status: "success", account_data: { Balance: "100000000" }, lines: [] } });
    }) as unknown as typeof fetch;
    load(newSeed());
    process.env.PI_OFFLINE = "1";
    await handlers.get("session_start")!({}, ui({ approve: true }).ctx);
    expect(requests).toBe(0);
    delete process.env.PI_OFFLINE;
    const { ctx, statuses } = ui({ approve: true });
    await handlers.get("session_start")!({}, ctx);
    await waitFor("the balance in the status", () => statuses.some((s) => s.includes("100 XRP")));
  });

  test("a balance that arrives after /new or /reload leaves the old session's screen alone", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let answered = 0;
    globalThis.fetch = (async () => {
      await gate;
      answered++;
      return Response.json({ result: { status: "success", account_data: { Balance: "100000000" }, lines: [] } });
    }) as unknown as typeof fetch;
    load(newSeed());
    let stale = false;
    let usedStale = false;
    const { ctx: live } = ui({ approve: true });
    const ctx = new Proxy(live, {
      get(target, property) {
        if (stale) {
          usedStale = true;
          throw new Error("This extension ctx is stale");
        }
        return Reflect.get(target, property);
      },
    });
    await handlers.get("session_start")!({}, ctx);
    await handlers.get("session_shutdown")!({}, ctx);
    stale = true;
    release();
    await waitFor("the balance to be read", () => answered >= 2);
    // A session started after that answer shows its balance by the same steps, so the old one is through them by then.
    const next = ui({ approve: true });
    load(newSeed());
    await handlers.get("session_start")!({}, next.ctx);
    await waitFor("the new session's balance", () => next.statuses.some((s) => s.includes("100 XRP")));
    expect(usedStale).toBe(false);
  });

  test("an older balance read answering late never replaces a newer one", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let infos = 0;
    let slowAnswered = false;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      if (!String(init.body).includes("account_info")) return Response.json({ result: { status: "success", lines: [] } });
      if (++infos === 1) {
        await gate;
        slowAnswered = true;
        return Response.json({ result: { status: "success", account_data: { Balance: "100000000" } } });
      }
      return Response.json({ result: { status: "success", account_data: { Balance: "90000000" } } });
    }) as unknown as typeof fetch;
    load(newSeed());
    const { ctx, statuses } = ui({ approve: true });
    await handlers.get("session_start")!({}, ctx);
    await commands.get("xrp")!.handler("refresh", ctx);
    release();
    await waitFor("the slow read to answer", () => slowAnswered);
    // A read begun after that answer takes the same steps, so the slow one is through them by then.
    await commands.get("xrp")!.handler("refresh", ctx);
    expect(statuses.at(-1)).toContain("90 XRP");
    expect(statuses.some((s) => s.includes("100 XRP"))).toBe(false);
  });

  test("/xrp fund on a funded account says so only once the new balance is validated", async () => {
    let infos = 0;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (String(url) === NETWORK_PRESETS["xrpl:testnet"].faucet) return Response.json({});
      if (!String(init.body).includes("account_info")) return Response.json({ result: { status: "success", lines: [] } });
      // Before the faucet and at the first look after it: the old balance.
      return Response.json({ result: { status: "success", account_data: { Balance: ++infos <= 2 ? "100000000" : "200000000" } } });
    }) as unknown as typeof fetch;
    load(newSeed());
    const { ctx, notes } = ui({ approve: true });
    const readsWhenTold: number[] = [];
    const notify = ctx.ui.notify;
    ctx.ui.notify = (message, type) => (readsWhenTold.push(infos), notify(message, type));
    await commands.get("xrp")!.handler("fund", ctx);
    expect(notes[0]).toStartWith("Funded ");
    expect(readsWhenTold).toEqual([3]);
  });

  test("/xrp network mainnet switches only once the user picks Yes in a dialog that starts on No, and a mainnet has no faucet", async () => {
    globalThis.fetch = (async () => Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } })) as unknown as typeof fetch;
    load(newSeed());
    const refused = ui({ approve: false });
    await commands.get("xrp")!.handler("network mainnet", refused.ctx);
    expect(refused.asked).toEqual(["Switch to xrpl:mainnet?\nTransactions you approve will move real funds."]);
    expect(refused.offered).toEqual([["No", "Yes"]]);
    expect(currentNetwork()).toBe("xrpl:testnet");
    await commands.get("xrp")!.handler("network mainnet", ui({ approve: true, answer: null }).ctx);
    expect(currentNetwork()).toBe("xrpl:testnet");
    const accepted = ui({ approve: true });
    await commands.get("xrp")!.handler("network mainnet", accepted.ctx);
    expect(currentNetwork()).toBe("xrpl:mainnet");
    await commands.get("xrp")!.handler("fund", accepted.ctx);
    expect(accepted.notes).toEqual(["xrpl:mainnet has no faucet."]);
  });

  test("/xrp fund reports the error Xahau's faucet answers with 200", async () => {
    globalThis.fetch = (async (url: string) => {
      if (String(url) === NETWORK_PRESETS["xahau:testnet"].faucet) return Response.json({ error: "you must wait 60 seconds" });
      return Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } });
    }) as unknown as typeof fetch;
    process.env.XRPL_NETWORK = "xahau:testnet";
    load(newSeed());
    const { ctx, notes } = ui({ approve: true });
    await commands.get("xrp")!.handler("fund", ctx);
    expect(notes).toEqual(["The faucet: you must wait 60 seconds"]);
  });

  test("a seed that did not parse is named as such, never echoed", async () => {
    const seed = "sNotAValidSeedAtAll123";
    load(seed);
    const { ctx, notes } = ui({ approve: true });
    await commands.get("xrp")!.handler("fund", ctx);
    await commands.get("xrp")!.handler("qr", ctx);
    expect(notes).toEqual(["XRPL_SEED did not parse: fix it and restart pi.", "XRPL_SEED did not parse: fix it and restart pi."]);
    // The seed outlives a load, as it does /reload: later tests expect a valid one.
    load(newSeed());
  });

  test("/xrp network without a valid name says where it is and does not switch", async () => {
    load(undefined);
    const { ctx, notes } = ui({ approve: true });
    await commands.get("xrp")!.handler("network", ctx);
    await commands.get("xrp")!.handler("network moon", ctx);
    expect(notes[0]).toStartWith("On xrpl:testnet. Switch with /xrp network <name>: xrpl:testnet, xrpl:devnet");
    expect(notes[1]).toStartWith("Unknown network moon. Use one of xrpl:testnet");
    expect(notes.join("\n")).not.toContain("XRPL_NETWORK");
    expect(currentNetwork()).toBe("xrpl:testnet");
  });

  test("a mistyped /xrp word is named with the ones there are, and does not toggle the card", async () => {
    load(undefined);
    const { ctx, notes } = ui({ approve: false });
    await commands.get("xrp")!.handler("prcie", ctx);
    expect(notes).toEqual([expect.stringMatching(/^No \/xrp prcie\. There is: .*price.*tax/)]);
  });

  test("a word typed in full runs on Enter; part of one is completed with what it does", () => {
    load(undefined);
    const complete = commands.get("xrp")!.getArgumentCompletions;
    for (const word of ["", "network", "book", "amm", "news", "tax"]) expect(complete(word)).toBeNull();
    expect(complete("va")).toEqual([{ value: "validators", label: "validators", description: "The default UNL" }]);
  });

  test("/xrp positions, nfts and did say in the user's words that an argument is not an address", async () => {
    load(undefined);
    const { ctx, notes } = ui({ approve: true });
    for (const word of ["positions", "nfts", "did"]) await commands.get("xrp")!.handler(`${word} rBad`, ctx);
    expect(notes).toEqual(Array(3).fill("rBad is not an XRPL address (r…)."));
  });

  test("/xrp book and amm say in the user's words that an asset is unknown or named twice", async () => {
    load(undefined);
    const { ctx, notes } = ui({ approve: true });
    await commands.get("xrp")!.handler("book FOO BAR", ctx);
    await commands.get("xrp")!.handler("amm XRP XRP", ctx);
    expect(notes[0]).toStartWith('"FOO" is not an asset on xrpl:testnet. Use XRP (XAH on Xahau)');
    expect(notes[1]).toBe("Name two different assets; both are XRP.");
  });

  test("xrpl_wallet tells unread or cut-short trust lines from none, reading every page it reads at one ledger", async () => {
    const account = { account_data: { Balance: "100000000", Sequence: 5 } };
    const line = (n: number) => ({ account: "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", currency: "USD", balance: String(n) });
    const run = async (lines: (params: { marker?: number; ledger_index: unknown }) => object) => {
      const asked: unknown[] = [];
      globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
        const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: [{ marker?: number; ledger_index: unknown }] };
        if (method === "account_lines") asked.push(params[0].ledger_index);
        return Response.json({ result: { status: "success", ...(method === "account_lines" ? lines(params[0]) : account) } });
      }) as typeof fetch;
      const answer = await load(newSeed()).get("xrpl_wallet")!.execute("id", {}, undefined, undefined, { hasUI: false });
      return { text: answer.content[0]!.text, out: answer.structuredContent as { tokens: unknown; tokensTruncated: boolean }, asked };
    };
    const busy = await run(() => ({ status: "error", error: "tooBusy" }));
    expect(busy.text).toContain("Tokens: not read (the node would not list the trust lines)");
    expect(busy.out).toMatchObject({ tokens: null, tokensTruncated: false });

    const odd = await run(() => ({ lines: [{ account: "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", currency: "U\u001b[2JSD", balance: "5876710967024854e-4" }] }));
    expect(odd.out.tokens).toEqual([{ currency: "U[2JSD", issuer: "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", balance: "587671096702.4854" }]);
    const notNumber = await run(() => ({ lines: [{ account: "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", currency: "USD", balance: "lots" }] }));
    expect(notNumber.out.tokens).toBeNull();

    const two = await run(({ marker }) => (marker === undefined ? { ledger_index: 7, lines: [line(1)], marker: 1 } : { ledger_index: 7, lines: [line(2)] }));
    expect(two.out).toMatchObject({ tokens: [line(1), line(2)].map(({ account, ...rest }) => ({ ...rest, issuer: account })), tokensTruncated: false });
    expect(two.asked).toEqual(["validated", 7]);

    const endless = await run(({ marker = 0 }) => ({ ledger_index: 7, lines: [line(marker)], marker: marker + 1 }));
    expect(endless.asked).toHaveLength(10);
    expect(endless.out.tokensTruncated).toBe(true);
    expect(endless.text).toContain("… and more, not read");
  });

  test("xrpl_wallet without a wallet knows of no tokens, which is not the same as holding none", async () => {
    // The seed of an earlier test lives on in the process.
    delete (globalThis as Record<symbol, { seed?: string }>)[Symbol.for("xrpler.wallet.seed")]?.seed;
    const answer = await load(undefined).get("xrpl_wallet")!.execute("id", {}, undefined, undefined, { hasUI: false });
    expect(answer.structuredContent).toMatchObject({ status: "none", address: null, balanceDrops: null, tokens: null });
  });

  test("xrpl_wallet whose account could not be read says its tokens were not read, never none, and cleans the node's reason", async () => {
    globalThis.fetch = (async () => Response.json({ result: { status: "error", error: "tooBusy", error_message: "The server is too busy\u001b[2J\u202e" } })) as unknown as typeof fetch;
    const answer = await load(newSeed()).get("xrpl_wallet")!.execute("id", {}, undefined, undefined, { hasUI: false });
    expect(answer.content[0]!.text).toContain("Balance: unknown (account_info: The server is too busy[2J)\nTokens: not read\n");
    expect(answer.structuredContent).toMatchObject({ status: "unknown", tokens: null });
  });

  test("/xrp amm shows the pool to a wallet that is not funded on that network", async () => {
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: [{ account?: string }] };
      if (method === "ledger") return Response.json({ result: { status: "success", ledger_index: 5, ledger: { close_time: 1 } } });
      if (method !== "amm_info" || params[0].account) return Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } });
      const [issuer, account] = ["rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J"];
      const amm = {
        account,
        amount: "1000000",
        amount2: { currency: "524C555344000000000000000000000000000000", issuer, value: "2" },
        trading_fee: 500,
        lp_token: { currency: "03930D02208264E2E40EC1B0C09E4DB96EE197B1", issuer: account, value: "1000" },
      };
      return Response.json({ result: { status: "success", ledger_index: 5, amm } });
    }) as typeof fetch;
    load(newSeed());
    const { ctx, notes } = ui({ approve: true });
    const widgets: string[] = [];
    ctx.ui.setWidget = ((id: string, widget: unknown) => widget && widgets.push(id)) as typeof ctx.ui.setWidget;
    await commands.get("xrp")!.handler("amm", ctx);
    expect(notes).toEqual([]);
    expect(widgets).toEqual(["xrp-amm"]);
  });

  test("every panel counts toward the screen the others share, and gives its lines back when hidden", async () => {
    const [issuer, account] = ["rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV", "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J"];
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const { method } = JSON.parse(String(init?.body)) as { method: string };
      if (method === "ledger") return Response.json({ result: { status: "success", ledger_index: 5, ledger: { close_time: 1 } } });
      if (method !== "amm_info") return Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } });
      const amm = {
        account,
        amount: "1000000",
        amount2: { currency: "524C555344000000000000000000000000000000", issuer, value: "2" },
        trading_fee: 500,
        lp_token: { currency: "03930D02208264E2E40EC1B0C09E4DB96EE197B1", issuer: account, value: "1000" },
        vote_slots: Array.from({ length: 8 }, () => ({ account: issuer, trading_fee: 500, vote_weight: 1000 })),
      };
      return Response.json({ result: { status: "success", ledger_index: 5, amm } });
    }) as typeof fetch;
    load(newSeed());
    const { ctx, notes } = ui({ approve: true });
    const widgets = new Map<string, Component>();
    ctx.ui.setWidget = ((id: string, make?: (tui: unknown, theme: unknown) => Component) => {
      if (make) widgets.set(id, make({ terminal: { rows: 40 } }, { ...plain, appearance: "dark" }));
      else widgets.delete(id);
    }) as typeof ctx.ui.setWidget;
    const run = (args: string) => commands.get("xrp")!.handler(args, ctx);
    const heightOf = (id: string) => widgets.get(id)!.render(100).length;

    await run("amm");
    const alone = heightOf("xrp-amm");
    await run("qr");
    const qr = heightOf("xrp-qr");
    expect(alone + qr).toBeGreaterThan(30);
    expect(heightOf("xrp-amm") + qr).toBeLessThanOrEqual(30);
    await run("qr");
    expect([...widgets.keys()]).toEqual(["xrp-amm"]);
    expect(heightOf("xrp-amm")).toBe(alone);
    expect(notes).toEqual([]);
  });

  test("without a wallet, a panel opened for a named address is hidden by the bare command", async () => {
    // The seed outlives a reload in a process-wide slot, so an earlier test's wallet would still be here.
    delete (globalThis as Record<symbol, { seed?: string }>)[Symbol.for("xrpler.wallet.seed")]?.seed;
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const { method } = JSON.parse(String(init?.body)) as { method: string };
      if (method === "ledger_entry") return Response.json({ result: { status: "error", error: "entryNotFound", error_message: "Entry not found." } });
      return Response.json({ result: { status: "success", ledger_index: 5, ledger: { close_time: 1 }, account_data: { Balance: "1" }, lines: [], account_objects: [] } });
    }) as typeof fetch;
    load(undefined);
    const { ctx, notes } = ui({ approve: true });
    const calls: [string, boolean][] = [];
    ctx.ui.setWidget = ((id: string, widget: unknown) => calls.push([id, widget !== undefined])) as typeof ctx.ui.setWidget;
    await commands.get("xrp")!.handler("positions rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", ctx);
    await commands.get("xrp")!.handler("positions", ctx);
    expect({ calls, notes }).toEqual({ calls: [["xrp-positions", true], ["xrp-positions", false]], notes: [] });
  });

  test("takes XRPL_SEED out of the environment and never shows it", async () => {
    const seed = newSeed();
    globalThis.fetch = (async () =>
      Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } })) as unknown as typeof fetch;
    const tools = load(seed);
    expect(process.env.XRPL_SEED).toBeUndefined();
    const answer = await tools.get("xrpl_wallet")!.execute("id", {}, undefined, undefined, { hasUI: false });
    expect(answer.content[0]!.text).toContain(Wallet.fromSeed(seed).address);
    expect(answer.content[0]!.text).not.toContain(seed);
    expect(answer.content[0]!.text).toContain("not funded yet");
    expect(answer.structuredContent).toMatchObject({ status: "unfunded", balanceDrops: null });
    expect(JSON.stringify(answer.structuredContent)).not.toContain(seed);
  });

  test("xrpl_sign_and_submit returns its outcome as structuredContent, without the seed or the signed blob, and shows the new balance", async () => {
    const seed = newSeed();
    const node = fakeNode();
    const sign = load(seed).get("xrpl_sign_and_submit")!;
    const tx = { tx_json: { TransactionType: "AccountSet" } };
    const declined = await sign.execute("id", tx, undefined, undefined, ui({ approve: false }).ctx);
    expect(declined.structuredContent).toEqual({ status: "declined" });
    for (const answer of [null, "yes"]) expect((await sign.execute("id", tx, undefined, undefined, ui({ approve: true, answer }).ctx)).structuredContent).toEqual({ status: "declined" });
    expect(node.blob()).toBe("");
    const { ctx, statuses } = ui({ approve: true });
    const approved = await sign.execute("id", tx, undefined, undefined, ctx);
    expect(approved.structuredContent).toMatchObject({ status: "validated", network: "xrpl:testnet", transactionResult: "tesSUCCESS", ledgerIndex: 101 });
    const out = JSON.stringify(approved.structuredContent);
    expect(node.blob()).not.toBe("");
    expect(out).not.toContain(seed);
    expect(out).not.toContain(node.blob());
    await waitFor("the balance after the payment", () => statuses.at(-1)!.includes("90 XRP"));
  });

  test("refuses to sign without a UI to ask in, or for another account", async () => {
    const tools = load(newSeed());
    const sign = tools.get("xrpl_sign_and_submit")!;
    await expect(sign.execute("id", { tx_json: { TransactionType: "AccountSet" } }, undefined, undefined, { hasUI: false })).rejects.toThrow(
      "approval",
    );
    const { ctx } = ui({ approve: true });
    await expect(
      sign.execute("id", { tx_json: { TransactionType: "AccountSet", Account: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe" } }, undefined, undefined, ctx),
    ).rejects.toThrow("this wallet is");
  });

  test("renders a result from another version's session as plain text instead of trusting its details", () => {
    const sign = load(undefined).get("xrpl_sign_and_submit") as unknown as {
      renderResult: (result: unknown, options: unknown, theme: unknown) => { render: (width: number) => string[] };
    };
    const theme = { fg: (_color: string, s: string) => s, bold: (s: string) => s };
    const foreign = sign.renderResult({ content: [{ type: "text", text: "old result" }], details: { result: "tesSUCCESS" } }, {}, theme);
    expect(foreign.render(80).join("")).toContain("old result");
    const declined = sign.renderResult({ content: [], details: { status: "declined" } }, {}, theme);
    expect(declined.render(80).join("")).toContain("declined · nothing signed");
  });

  for (const network of ["mainnet", "xahau:mainnet"]) {
    test(`refuses signing on ${network} unless the user opted in with XRPLER_ALLOW_MAINNET=1`, async () => {
      process.env.XRPL_NETWORK = network;
      try {
        const sign = load(newSeed()).get("xrpl_sign_and_submit")!;
        const { ctx, asked } = ui({ approve: true });
        await expect(sign.execute("id", { tx_json: { TransactionType: "AccountSet" } }, undefined, undefined, ctx)).rejects.toThrow("XRPLER_ALLOW_MAINNET=1");
        expect(asked).toEqual([]);

        process.env.XRPLER_ALLOW_MAINNET = "1";
        fakeNode();
        const allowed = ui({ approve: true });
        const answer = await sign.execute("id", { tx_json: { TransactionType: "AccountSet" } }, undefined, undefined, allowed.ctx);
        expect(answer.structuredContent).toMatchObject({ status: "validated", transactionResult: "tesSUCCESS" });
        const full = network === "mainnet" ? "xrpl:mainnet" : network;
        expect(allowed.asked[0]).toStartWith(`Sign on ${full}? Real funds move.\n`);
        expect(allowed.offered).toEqual([["No", "Yes"]]);
      } finally {
        delete process.env.XRPL_NETWORK;
        delete process.env.XRPLER_ALLOW_MAINNET;
      }
    });
  }

  for (const network of ["xrpl:testnet", "xahau:testnet"] as const) {
    test.skipIf(process.env.XRPLER_LIVE !== "1")(
      `live ${network}: /xrp fund waits for validation, then only an approved transaction is signed and validated`,
      async () => {
        process.env.XRPL_NETWORK = network;
        try {
          const seed = newSeed();
          const address = Wallet.fromSeed(seed).address;
          const sign = load(seed).get("xrpl_sign_and_submit")!;
          const funding = ui({ approve: true });
          await commands.get("xrp")!.handler("fund", funding.ctx);
          expect(funding.notes.at(-1)).toBe(`Funded ${address} on ${network}.`);

          // Xahau's testnet accounts may not exist under the same address; AccountSet needs no destination.
          const tx =
            network === "xrpl:testnet"
              ? { TransactionType: "Payment", Destination: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", Amount: "1000000" }
              : { TransactionType: "AccountSet" };

          const declined = ui({ approve: false });
          const answer0 = await sign.execute("id", { tx_json: tx }, undefined, undefined, declined.ctx);
          expect(answer0.details).toEqual({ status: "declined" });
          expect(declined.asked[0]).toContain(`From               : ${address}`);
          expect(declined.asked[0]).toContain(`Network            : ${network}`);

          const approved = ui({ approve: true });
          const answer = await sign.execute("id", { tx_json: tx }, undefined, undefined, approved.ctx);
          expect(answer.details).toMatchObject({ status: "validated", transactionResult: "tesSUCCESS" });
          expect(approved.asked[0]).toContain(network === "xrpl:testnet" ? "Amount             : 1 XRP (1000000 drops)" : " XAH (");
        } finally {
          delete process.env.XRPL_NETWORK;
        }
      },
      120_000,
    );
  }
});
