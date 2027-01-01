import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { compile } from "@earendil-works/pi-schema";
import evidence from "../extensions/evidence.ts";
import { diffDefinitions, findName, formatTx, lookupTx, parseDefinitions, parseTx, UNKNOWN_OFF } from "../extensions/evidence/node.ts";
import { existingFiles, implementationPaths, parseMacro, parseRetired, readMacro, readRetired, transactorHeader } from "../extensions/evidence/source.ts";
import { excerpt, findXls, loadXls, normalizeXls, parseSpec, searchXls, type XlsRepo, xlsRepo } from "../extensions/evidence/xls.ts";

const live = process.env.XRPLER_LIVE === "1";
/** CheckCash of 0.514768 RLUSD in XRPL mainnet ledger 109145000. */
const MAINNET_TX = "00C38232A09E4407A5975A2205B6FDF931D286670BF4B9D47C3E58F71207FB78";

type Tool = { execute: (id: string, params: object) => Promise<{ content: { text: string }[]; structuredContent: unknown }>; outputSchema: unknown };
const tools = new Map<string, Tool>();
evidence({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
/** Runs a tool and checks its structuredContent against the outputSchema it declares. */
async function run(name: string, params: object) {
  const tool = tools.get(name)!;
  const result = await tool.execute("id", params);
  expect(compile(tool.outputSchema as never).validate(result.structuredContent).ok).toBe(true);
  return { text: result.content[0]!.text, data: result.structuredContent as never };
}

const spec = (path: string, header: string, body = "# Title\n\n## 1. Abstract\n\nText") =>
  parseSpec({ path, fallbackNumber: String(Number(/XLS-(\d+)/.exec(path)![1])), content: `<pre>\n${header}\n</pre>\n\n${body}` });

const timedOut = (async () => {
  throw new DOMException("The operation timed out.", "TimeoutError");
}) as unknown as typeof fetch;

describe("xls", () => {
  const repo: XlsRepo = {
    commit: "a".repeat(40),
    specs: [
      spec("XLS-0030-automated-market-maker/README.md", "  xls: 30\n  title: Automated Market Maker on XRPL\n  category: Amendment\n  status: Final"),
      spec("XLS-0030-automated-market-maker/30.4-amm-clawback/README.md", "  xls: 30.4\n  title: AMM Changes Under AMMClawback\n  status: Final", "AMMClawback claws back"),
      spec("XLS-0096-confidential-mpt/README.md", "    title:  Confidential Transfers\n    status: Draft", "# Confidential"),
    ],
  };

  test("reads the <pre> header whatever its indentation, and falls back to the folder's number", () => {
    const [amm, , mpt] = repo.specs;
    expect(amm).toMatchObject({ number: "30", title: "Automated Market Maker on XRPL", status: "Final", category: "Amendment" });
    expect(parseSpec({ path: "XLS-0096-confidential-mpt/README.md", fallbackNumber: "96", content: "<pre>\n    title:  Confidential\n</pre>" }).number).toBe("96");
    expect(mpt!.title).toBe("Confidential Transfers");
  });

  test("accepts the ways people write an XLS number", () => {
    expect(["XLS-30", "xls-0030", "30", "XLS-30d", "xls 30"].map(normalizeXls)).toEqual(["30", "30", "30", "30", "30"]);
    expect(normalizeXls("30.4")).toBe("30.4");
    expect(normalizeXls("AMM")).toBeUndefined();
    expect(findXls({ repo, id: "XLS-30.4" })?.title).toBe("AMM Changes Under AMMClawback");
  });

  test("search needs every word, ranks title hits above body hits, and filters by status", () => {
    expect(searchXls({ repo, query: "ammclawback" }).map((s) => s.number)).toEqual(["30.4"]);
    // 30.4's folder sits under XLS-0030-automated-market-maker, so it matches too, after its parent.
    expect(searchXls({ repo, query: "market maker" }).map((s) => s.number)).toEqual(["30", "30.4"]);
    expect(searchXls({ repo, status: "draft" }).map((s) => s.number)).toEqual(["96"]);
  });

  test("an excerpt stops before maxChars, says where to continue, and lists headings outside code fences", () => {
    const content = ["# A", "x".repeat(50), "```", "# not a heading", "```", "## B", "y".repeat(50)].join("\n");
    const first = excerpt({ content, maxChars: 56 });
    expect([first.fromLine, first.toLine, first.nextLine]).toEqual([1, 2, 3]);
    expect(first.toc).toEqual([{ heading: "A", level: 1, line: 1 }, { heading: "B", level: 2, line: 6 }]);
    expect(excerpt({ content, fromLine: 6 }).nextLine).toBeNull();
  });

  test("loads specs and amendment specs from the repo tarball, not other READMEs", async () => {
    const archive = new Bun.Archive(
      {
        "XRPL-Standards-x/README.md": "# repo",
        "XRPL-Standards-x/XLS-0030-amm/README.md": "<pre>\n  xls: 30\n  title: AMM\n</pre>",
        "XRPL-Standards-x/XLS-0030-amm/30.4-clawback/README.md": "<pre>\n  xls: 30.4\n  title: Clawback\n</pre>",
        "XRPL-Standards-x/XLS-0030-amm/assets/README.md": "# assets",
      },
      { compress: "gzip" },
    );
    const bytes = await archive.bytes();
    const loaded = await loadXls({ commit: "b".repeat(40), fetcher: (async () => new Response(bytes)) as unknown as typeof fetch });
    expect(loaded.specs.map((s) => s.number)).toEqual(["30", "30.4"]);
  });

  test("reads paths past ustar's 100-byte name, through its prefix field and through a pax record", async () => {
    const paths: [string, string] = [`XLS-0031-${"a".repeat(100)}/README.md`, `XLS-0032-${"b".repeat(150)}/32.1-${"c".repeat(150)}/README.md`];
    expect(paths.map((path) => `XRPL-Standards-x/${path}`.length)).toEqual([136, 342]);
    const archive = new Bun.Archive(Object.fromEntries(paths.map((path) => [`XRPL-Standards-x/${path}`, "# spec"])), { compress: "gzip" });
    const bytes = await archive.bytes();
    const loaded = await loadXls({ commit: "b".repeat(40), fetcher: (async () => new Response(bytes)) as unknown as typeof fetch });
    expect(loaded.specs.map((s) => [s.number, s.path])).toEqual([
      ["31", paths[0]],
      ["32.1", paths[1]],
    ]);
  });

  test("one caller's abort stops only that caller's wait on the shared load", async () => {
    let fail!: () => void;
    const gate = new Promise<void>((resolve) => (fail = resolve));
    const fetcher = (async () => {
      await gate;
      throw new Error("fetch failed");
    }) as unknown as typeof fetch;
    const a = new AbortController();
    const first = xlsRepo({ fetcher, signal: a.signal }).catch((error: Error) => error.name);
    const second = xlsRepo({ fetcher, signal: new AbortController().signal }).catch((error: Error) => error.message);
    a.abort();
    expect(await first).toBe("AbortError");
    fail();
    expect(await second).toBe("github.com: fetch failed");
  });

  test("the commit is the head of master, not of another ref, and its absence is an error", async () => {
    const [head, other] = ["a".repeat(40), "b".repeat(40)];
    const asked: string[] = [];
    const git = (refs: string) =>
      (async (url: string | URL) => {
        asked.push(String(url));
        return String(url).includes("/info/refs") ? new Response(refs) : new Response("", { status: 503 });
      }) as unknown as typeof fetch;
    const refs = `001e# service=git-upload-pack\n0000015b${other} HEAD\0multi_ack\n003f${other} refs/heads/master-old\n003d${head} refs/heads/master\n003e${other} refs/pull/1/head\n0000`;
    await expect(xlsRepo({ fetcher: git(refs) })).rejects.toThrow("codeload.github.com answered 503");
    expect(asked.at(-1)).toBe(`https://codeload.github.com/XRPLF/XRPL-Standards/tar.gz/${head}`);
    await expect(xlsRepo({ fetcher: git("0000") })).rejects.toThrow("no master branch in the refs of XRPLF/XRPL-Standards");
  });

  test("a timed-out request names the site", async () => {
    await expect(xlsRepo({ fetcher: timedOut })).rejects.toThrow("github.com: The operation timed out.");
    await expect(loadXls({ commit: "0".repeat(40), fetcher: timedOut })).rejects.toThrow("codeload.github.com: The operation timed out.");
  });

  test.skipIf(!live)("live: reads XLS-30 (AMM) with a commit permalink", async () => {
    const { text, data } = await run("xrpl_xls", { xls: "XLS-30", maxChars: 3000 });
    const out = data as { commit: string; spec: { status: string; category: string; permalink: string; linesPermalink: string } };
    expect(out.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(out.spec).toMatchObject({ status: "Final", category: "Amendment" });
    expect(out.spec.permalink).toBe(`https://github.com/XRPLF/XRPL-Standards/blob/${out.commit}/XLS-0030-automated-market-maker/README.md`);
    expect((await fetch(out.spec.permalink, { method: "HEAD" })).ok).toBe(true);
    expect(text).toContain("Automated Market Maker");
    console.log(text.split("\n").slice(0, 8).join("\n"));
  });
});

describe("tx", () => {
  const answer = {
    hash: MAINNET_TX.toLowerCase(),
    validated: true,
    ledger_index: 109145000,
    ledger_hash: "A3C2E1B2E9AAE476C0686709A79739C364EA4F3C64893E87B77517A1501494F5",
    close_time_iso: "2026-12-21T18:27:10Z",
    meta: { TransactionResult: "tesSUCCESS", delivered_amount: { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", value: "0.514768" } },
    tx_json: { TransactionType: "CheckCash", Account: "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ", Fee: "12", TxnSignature: "AB", SigningPubKey: "ED" },
  };

  test("keeps what the transaction did, drops its signature, and links the explorer", () => {
    const tx = parseTx({ answer, network: "xrpl:mainnet" });
    expect(tx).toMatchObject({ hash: MAINNET_TX, type: "CheckCash", result: "tesSUCCESS", ledgerIndex: 109145000, validated: true });
    expect(Object.keys(tx.fields)).toEqual(["TransactionType", "Account", "Fee"]);
    const text = formatTx(tx);
    expect(text).toContain("delivered_amount  0.514768 RLUSD  issuer rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
    expect(text).toContain(`https://livenet.xrpl.org/transactions/${MAINNET_TX}`);
    expect(text).toContain("Fee               0.000012 XRP (12 drops)");
  });

  test("an aborted lookup stops instead of reporting each network as failed", async () => {
    const stop = new AbortController();
    stop.abort();
    const aborted = (async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    }) as unknown as typeof fetch;
    await expect(lookupTx({ hash: MAINNET_TX, fetcher: aborted, signal: stop.signal })).rejects.toThrow("aborted");
  });

  test("a validated answer without its result or ledger index is an unexpected shape", () => {
    const { meta: _meta, ...noMeta } = answer;
    expect(() => parseTx({ answer: noMeta, network: "xrpl:mainnet" })).toThrow("xrpl:mainnet answered tx in an unexpected shape: validated without a result or ledger index");
    const { ledger_index: _index, ...noIndex } = answer;
    expect(() => parseTx({ answer: noIndex, network: "xrpl:mainnet" })).toThrow("validated without a result or ledger index");
    expect(parseTx({ answer: { ...noMeta, validated: false }, network: "xrpl:mainnet" })).toMatchObject({ validated: false, result: null, ledgerIndex: 109145000 });
  });

  test("every amount field the network's codec knows is shown as an amount", () => {
    const tx = parseTx({ answer: { ...answer, tx_json: { TransactionType: "XChainCreateBridge", Account: "rBi1QrVjwaNofisZAQnovoXdHkS73FG1tJ", SignatureReward: "100", MinAccountCreateAmount: "10000000" } }, network: "xrpl:mainnet" });
    const text = formatTx(tx);
    expect(text).toContain("SignatureReward         0.0001 XRP (100 drops)");
    expect(text).toContain("MinAccountCreateAmount  10 XRP (10000000 drops)");
  });

  test("the tool's answer matches the schema it declares, with networks that do not know the hash", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => Response.json({ result: String(input).includes("xrplcluster") ? { ...answer, status: "success" } : { status: "error", error: "txnNotFound" } })) as unknown as typeof fetch;
    try {
      const { text, data } = await run("xrpl_tx", { hash: MAINNET_TX });
      expect((data as { found: { network: string }[] }).found.map((f) => f.network)).toEqual(["xrpl:mainnet"]);
      expect(text).toContain("not found on: ");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("an unvalidated transaction has no final result, and a malformed answer is refused", () => {
    expect(parseTx({ answer: { ...answer, validated: false }, network: "xrpl:mainnet" }).result).toBeNull();
    expect(() => parseTx({ answer: { hash: "zz", tx_json: {} }, network: "xahau:mainnet" })).toThrow("unexpected shape");
  });

  test.skipIf(!live)(
    "live: finds a known mainnet transaction when asked on every network",
    async () => {
      const { text, data } = await run("xrpl_tx", { hash: MAINNET_TX });
      const out = data as { found: { network: string; ledgerIndex: number; result: string }[]; notFound: string[] };
      expect(out.found).toEqual([expect.objectContaining({ network: "xrpl:mainnet", ledgerIndex: 109145000, result: "tesSUCCESS" })]);
      console.log(text);
    },
    30_000,
  );
});

describe("definitions", () => {
  const info = (build: string) => ({ info: { build_version: build, validated_ledger: { seq: 10, hash: "C".repeat(64) } } });
  const xrpl = parseDefinitions({
    network: "xrpl:mainnet",
    defs: { TRANSACTION_TYPES: { Invalid: -1, Payment: 0, AMMCreate: 35 }, LEDGER_ENTRY_TYPES: { AMM: 121 }, FIELDS: [["Amount", { type: "Amount" }]], hash: "H" },
    info: info("3.5.0"),
    feature: { features: { A1: { name: "AMM", enabled: true }, A2: { name: "Hooks", enabled: false } } },
    retired: { names: ["Escrow"], source: "S" },
    readAt: new Date(0),
  });
  const xahau = parseDefinitions({
    network: "xahau:mainnet",
    defs: { TRANSACTION_TYPES: { Payment: 0, SetHook: 22 }, LEDGER_ENTRY_TYPES: { Hook: 72 }, FIELDS: [["Amount", { type: "Amount" }]] },
    info: info("2026.12.7-release+4453"),
    feature: undefined,
    retired: { error: "x" },
    readAt: new Date(0),
  });
  // Trimmed from feature on xrplcluster.com (mainnet) and testnet.xrpl-labs.com, both 3.5.0, on 2026-12-23: a ledger
  // started after the reset never records retired Escrow and MultiSign as enabled.
  const features = (escrow: boolean) => ({
    features: {
      "07D43DCE529B15A10827E5E04943B496762F9A88E3268269D69C44BE49E21104": { enabled: escrow, name: "Escrow", supported: true },
      "4C97EBA926031A7CF7D7B36FDE3ED66DDA5421192D63DE53FFB46E43B9DC8373": { enabled: escrow, name: "MultiSign", supported: true },
      "7300E10109D19BF1E87ACE63D3A79CD4ED6B9851C37D93ED94DE9BD41CF56835": { enabled: false, name: "fixCleanup3_5_0", supported: true },
    },
  });
  const node = (network: "xrpl:mainnet" | "xrpl:testnet", escrow: boolean, retired: { names: string[]; source: string } | { error: string }) =>
    parseDefinitions({ network, defs: { TRANSACTION_TYPES: {}, LEDGER_ENTRY_TYPES: {}, FIELDS: [] }, info: info("3.5.0"), feature: features(escrow), retired, readAt: new Date(0) });
  const RETIRED = { names: ["Escrow", "MultiSign"], source: "https://github.com/XRPLF/xrpld/blob/3.5.0/include/xrpl/protocol/detail/features.macro" };

  test("retired amendments are enabled though a fresh ledger's node says not, and compare stops listing them", () => {
    const testnet = node("xrpl:testnet", false, RETIRED);
    expect(testnet.amendments!.find((a) => a.name === "Escrow")).toMatchObject({ enabled: true, retired: true });
    expect(testnet.amendments!.find((a) => a.name === "fixCleanup3_5_0")).toMatchObject({ enabled: false, retired: false });
    expect(findName({ defs: testnet, name: "multisign" })[0]!.detail).toStartWith("enabled (retired, always on)");
    expect(diffDefinitions({ a: node("xrpl:mainnet", true, RETIRED), b: testnet, kinds: ["amendments"] })).toEqual([{ kind: "amendments", onlyA: [], onlyB: [], both: 2 }]);
  });

  test("without the retired list, not enabled is unknown and amendments are not compared", () => {
    const testnet = node("xrpl:testnet", false, { error: "XRPLF/xrpld has no features.macro at ref 3.5.0 (HTTP 404)" });
    expect(testnet.amendments!.find((a) => a.name === "Escrow")).toMatchObject({ enabled: false, retired: null });
    expect(findName({ defs: testnet, name: "Escrow" })[0]!.detail).toStartWith(UNKNOWN_OFF);
    expect(testnet.retiredError).toContain("HTTP 404");
    expect(diffDefinitions({ a: node("xrpl:mainnet", true, RETIRED), b: testnet, kinds: ["amendments"] })).toEqual([]);
  });

  test("a Clio node reports the xrpld release it is built on", () => {
    // server_info on s1.ripple.com, 2026-12-23: Clio has no build_version.
    const clio = parseDefinitions({
      network: "xrpl:mainnet",
      defs: { TRANSACTION_TYPES: {}, LEDGER_ENTRY_TYPES: {}, FIELDS: [] },
      info: { info: { clio_version: "2.9.0", rippled_version: "3.5.0", libxrpl_version: "3.5.0" } },
      feature: undefined,
      retired: { error: "x" },
      readAt: new Date(0),
    });
    expect([clio.buildVersion, clio.clioVersion]).toEqual(["3.5.0", "2.9.0"]);
  });

  test("reads retired names in both macro dialects, and refuses a file that is not the macro", async () => {
    // Trimmed from features.macro at XRPLF/xrpld 3.5.0 and Xahau/xahaud 2026.12.7-release+4453.
    const xrpld = ["#if !defined(XRPL_RETIRE_FIX)", "XRPL_FIX    (Cleanup3_5_0, Supported::yes, VoteBehavior::DefaultNo)", "XRPL_RETIRE_FIX(1201)", "XRPL_RETIRE_FEATURE(Escrow)"].join("\n");
    const xahaud = ["#if !defined(XRPL_RETIRE)", "XRPL_FEATURE(Hooks, Supported::yes, VoteBehavior::DefaultNo)", "XRPL_RETIRE(fix1201)", "XRPL_RETIRE(PayChan)"].join("\n");
    expect(parseRetired(xrpld)).toEqual(["fix1201", "Escrow"]);
    expect(parseRetired(xahaud)).toEqual(["fix1201", "PayChan"]);
    const answer = (body: string) => (async () => new Response(body)) as unknown as typeof fetch;
    expect((await readRetired({ platform: "xahau", ref: "2026.12.7-release+4453", fetcher: answer(xahaud) })).source).toBe(
      "https://github.com/Xahau/xahaud/blob/2026.12.7-release%2B4453/include/xrpl/protocol/detail/features.macro",
    );
    await expect(readRetired({ platform: "xrpl", ref: "3.5.0", fetcher: answer("404: Not Found") })).rejects.toThrow("no amendment entries");
  });

  test("drops rippled's Invalid placeholder and keeps amendments with their state", () => {
    expect(Object.keys(xrpl.transactionTypes)).toEqual(["Payment", "AMMCreate"]);
    expect(xrpl.validatedLedger).toEqual({ ledgerIndex: 10, hash: "C".repeat(64) });
    expect(xahau.amendments).toBeNull();
    expect(findName({ defs: xrpl, name: "hooks" })).toEqual([{ kind: "amendments", name: "Hooks", detail: "not enabled, id A2" }]);
    expect(xrpl.retiredSource).toBe("S");
  });

  test("part of a name finds the names that contain it, an exact name only itself", () => {
    const names = (name: string) => findName({ defs: xrpl, name }).map((m) => `${m.kind} ${m.name}`);
    expect(names("create")).toEqual(["transactionTypes AMMCreate"]);
    expect(names("hook")).toEqual(["amendments Hooks"]);
    expect(names("AMM")).toEqual(["ledgerEntryTypes AMM", "amendments AMM"]);
    expect(names("a")).toEqual([]);
    expect(names("Vault")).toEqual([]);
  });

  test("the diff lists what only one network has", () => {
    const [tx, le] = diffDefinitions({ a: xrpl, b: xahau, kinds: ["transactionTypes", "ledgerEntryTypes"] });
    expect(tx).toEqual({ kind: "transactionTypes", onlyA: ["AMMCreate"], onlyB: ["SetHook"], both: 1 });
    expect(le).toEqual({ kind: "ledgerEntryTypes", onlyA: ["AMM"], onlyB: ["Hook"], both: 0 });
  });

  test("a node that did not answer feature leaves amendments unknown, not absent", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.body) return new Response("404: Not Found", { status: 404 });
      const { method } = JSON.parse(String(init.body)) as { method: string };
      if (method === "feature" && String(input).includes("xahau")) return Response.json({ result: { status: "error", error: "tooBusy" } });
      return Response.json({
        result: {
          status: "success",
          ...info("3.5.0"),
          TRANSACTION_TYPES: { Payment: 0 },
          LEDGER_ENTRY_TYPES: { AMM: 121 },
          FIELDS: [["Amount", { type: "Amount" }]],
          features: { A1: { name: "Clawback", enabled: true } },
        },
      });
    }) as unknown as typeof fetch;
    try {
      const listed = (await run("xrpl_definitions", { network: "xahau:mainnet" })).text;
      expect(listed).toContain("enabled amendments: unknown, the node did not answer feature");
      expect(listed).not.toContain("enabled amendments (0)");
      const named = (await run("xrpl_definitions", { network: "xahau:mainnet", name: "Clawback" })).text;
      expect(named).toContain("xahau:mainnet: no transaction type, ledger entry type or field named Clawback");
      expect(named).toContain("xahau:mainnet: whether Clawback is an amendment is unknown, the node did not answer feature");
      const known = (await run("xrpl_definitions", { network: "xahau:mainnet", name: "AMM" })).text;
      expect(known).toContain("AMM is in ledger entry types");
      expect(known).toContain("whether AMM is an amendment is unknown");
      const part = (await run("xrpl_definitions", { network: "xrpl:mainnet", name: "claw" })).text;
      expect(part).toContain("named claw; 1 contain it:\nxrpl:mainnet: Clawback is in amendments (enabled");
      const compared = await run("xrpl_definitions", { compare: "xahau:mainnet" });
      expect(compared.text).toContain("enabled amendments: not compared, xahau:mainnet did not answer feature");
      expect(compared.text).not.toContain("Clawback");
      expect((compared.data as { diff: { kind: string }[] }).diff.map((d) => d.kind)).not.toContain("amendments");
      expect((await run("xrpl_definitions", { compare: "xahau:mainnet", kinds: ["fields"] })).text).not.toContain("amendments");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("refuses an answer that is not server_definitions", () => {
    expect(() => parseDefinitions({ network: "xrpl:mainnet", defs: { TRANSACTION_TYPES: "x" }, info: info("1"), feature: undefined, retired: { error: "x" }, readAt: new Date(0) })).toThrow(
      "unexpected shape",
    );
  });

  test.skipIf(!live)(
    "live: only XRPL mainnet knows VaultCreate and only Xahau mainnet SetHook, each cited with a validated ledger",
    async () => {
      const { text, data } = await run("xrpl_definitions", { network: "xrpl:mainnet", compare: "xahau:mainnet", kinds: ["transactionTypes", "ledgerEntryTypes"] });
      const out = data as { nodes: { validatedLedger: { ledgerIndex: number } }[]; diff: { onlyA: string[]; onlyB: string[] }[] };
      // Not AMMCreate: xahaud inherits rippled's types, so Xahau's server_definitions lists it too.
      expect(out.diff[0]!.onlyA).toContain("VaultCreate");
      expect(out.diff[0]!.onlyB).toContain("SetHook");
      expect(out.nodes.every((n) => n.validatedLedger.ledgerIndex > 0)).toBe(true);
      console.log(text);
    },
    30_000,
  );

  test.skipIf(!live)(
    "live: testnet's Escrow is enabled as retired, and mainnet and testnet agree on it",
    async () => {
      const { text, data } = await run("xrpl_definitions", { network: "xrpl:testnet", compare: "xrpl:mainnet", kinds: ["amendments"] });
      const out = data as { nodes: { amendments: { name: string; enabled: boolean; retired: boolean | null }[] }[]; diff: { onlyA: string[]; onlyB: string[] }[] };
      expect(out.nodes[0]!.amendments.find((a) => a.name === "Escrow")).toMatchObject({ enabled: true, retired: true });
      expect([...out.diff[0]!.onlyA, ...out.diff[0]!.onlyB]).not.toContain("Escrow");
      console.log(text);
      console.log((await run("xrpl_definitions", { network: "xrpl:testnet", name: "MultiSign" })).text);
    },
    30_000,
  );
});

describe("source", () => {
  const macro = [
    " * TRANSACTION(tag, value, name, settings, fields)",
    "/** This transaction type executes a payment. */",
    "#if TRANSACTION_INCLUDE",
    "#   include <xrpl/tx/transactors/payment/Payment.h>",
    "#endif",
    "TRANSACTION(ttPAYMENT, 0, Payment,",
    "    ({.delegable = Delegation::Delegable}),",
    "    ({",
    "    {sfDestination, SoeRequired},",
    "}))",
    "",
    "/** This transaction type completes an existing escrow. */",
    "TRANSACTION(ttESCROW_FINISH, 2, EscrowFinish, ({}), ({}))",
    "/** This transaction type creates an AMM",
    " * instance */",
    "TRANSACTION(ttAMM_CREATE, 35, AMMCreate,",
    "    ({",
    "        .amendment = featureAMM,",
    "    }),",
    "    ({",
    "    {sfAmount, SoeRequired},",
    "}))",
  ].join("\n");

  test("reads each TRANSACTION with its doc, include in force and gating amendment", () => {
    const entries = parseMacro(macro);
    expect(entries.map((e) => [e.name, e.code, e.line, e.amendment])).toEqual([
      ["Payment", 0, 6, null],
      ["EscrowFinish", 2, 13, null],
      ["AMMCreate", 35, 16, "featureAMM"],
    ]);
    // EscrowFinish has no #include of its own: Payment.h is only the one in force there.
    const path = "xrpl/tx/transactors/payment/Payment.h";
    expect(entries.map((e) => e.include)).toEqual([{ path, own: true }, { path, own: false }, { path, own: false }]);
    expect(entries[1]!.doc).toBe("This transaction type completes an existing escrow.");
    expect(entries[2]!.doc).toBe("This transaction type creates an AMM instance");
  });

  test("xahaud names the gating amendment as the fourth argument", () => {
    // Trimmed from transactions.macro at Xahau/xahaud 2026.12.7-release+4453.
    const xahaud = ["TRANSACTION(ttPAYMENT, 0, Payment,", "    uint256{},", "    ({", "    {sfDestination, soeREQUIRED},", "}))", "TRANSACTION(ttHOOK_SET, 22, SetHook,", "    featureHooks,", "    ({", "    {sfHooks, soeREQUIRED},", "}))"].join("\n");
    expect(parseMacro(xahaud).map((e) => [e.name, e.amendment])).toEqual([["Payment", null], ["SetHook", "featureHooks"]]);
  });

  test("an inherited include is cited only when that header declares the type", async () => {
    const xahaud = [
      "#   include <xrpld/app/tx/detail/Escrow.h>",
      "TRANSACTION(ttESCROW_CREATE, 1, EscrowCreate, ({}))",
      "TRANSACTION(ttESCROW_FINISH, 2, EscrowFinish, ({}))",
      "#   include <xrpld/app/tx/detail/SetAccount.h>",
      "TRANSACTION(ttACCOUNT_SET, 3, AccountSet, ({}))",
      "TRANSACTION(ttESCROW_CANCEL, 4, EscrowCancel, ({}))",
      "#   include <xrpld/app/tx/detail/Change.h>",
      "TRANSACTION(ttAMENDMENT, 100, EnableAmendment, ({}))",
      "TRANSACTION(ttFEE, 101, SetFee, ({}))",
    ].join("\n");
    const headers: Record<string, string> = {
      "Escrow.h": "class EscrowCreate : public Transactor\n{\n};\nclass EscrowFinish : public Transactor\n{\n};\nclass EscrowCancel : public Transactor\n{\n};\n",
      // Mentioning a type is not declaring it.
      "SetAccount.h": "// unlike EscrowCancel\nclass EscrowCancel;\nclass SetAccount : public Transactor\n{\n};\nusing AccountSet = SetAccount;\n",
      "Change.h": "class Change : public Transactor\n{\n};\nusing EnableAmendment = Change;\nusing SetFee = Change;\n",
    };
    const reads: string[] = [];
    const answering = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const file = String(url).split("/").at(-1)!;
      if (init?.method !== "HEAD") reads.push(file);
      return new Response(file === "transactions.macro" ? xahaud : headers[file.replace(".cpp", ".h")]);
    }) as unknown as typeof fetch;
    const realFetch = globalThis.fetch;
    globalThis.fetch = answering;
    try {
      const source = async (type: string) => {
        const { text, data } = await run("xrpl_source", { type, platform: "xahau", ref: "r" });
        const { include, files } = (data as { entry: { include: string | null; files: string[] } }).entry;
        return { text, include, files: files.map((f) => f.split("/").at(-1)) };
      };
      expect(await source("EscrowFinish")).toMatchObject({ include: "xrpld/app/tx/detail/Escrow.h", files: ["Escrow.h", "Escrow.cpp"] });
      expect(await source("SetFee")).toMatchObject({ include: "xrpld/app/tx/detail/Change.h", files: ["Change.h", "Change.cpp"] });
      const cancel = await source("EscrowCancel");
      expect(cancel).toMatchObject({ include: null, files: [] });
      expect(cancel.text).toContain("transactor: unknown");
      expect(cancel.text).not.toContain("SetAccount");
      // An include of its own needs no reading.
      reads.length = 0;
      expect((await source("AccountSet")).files).toEqual(["SetAccount.h", "SetAccount.cpp"]);
      expect(reads).toEqual(["transactions.macro"]);
    } finally {
      globalThis.fetch = realFetch;
    }
    const [, finish] = parseMacro(xahaud);
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await transactorHeader({ platform: "xahau", ref: "r", entry: finish!, fetcher: down })).toEqual({ include: null, unread: "src/xrpld/app/tx/detail/Escrow.h" });
    const limited = (async (url: RequestInfo | URL) => new Response(null, { status: String(url).endsWith(".h") ? 429 : 404 })) as unknown as typeof fetch;
    expect(await existingFiles({ platform: "xahau", ref: "r", paths: implementationPaths("xrpld/app/tx/detail/Escrow.h"), fetcher: limited })).toEqual({
      files: [],
      unchecked: ["src/xrpld/app/tx/detail/Escrow.h"],
    });
  });

  test("without a ref, reads the source at the release the mainnet node reports", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes("/9.8.7-test/")
        ? new Response("TRANSACTION(ttPAYMENT, 0, Payment, ({}), ({}))")
        : Response.json({ result: { status: "success", info: { build_version: "9.8.7-test" } } })) as unknown as typeof fetch;
    try {
      expect((await run("xrpl_source", {})).data).toMatchObject({ ref: "9.8.7-test", refSource: "build_version of https://xrplcluster.com/", types: [{ name: "Payment" }] });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a node on a build nobody released: the latest release is read, and both tools say it is another one", async () => {
    const LATEST = "2026.12.7-release+4453";
    const answering = (latest: Response) =>
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.body) return Response.json({ result: { status: "success", info: { build_version: "2026.12.29-unl" }, TRANSACTION_TYPES: {}, LEDGER_ENTRY_TYPES: {}, FIELDS: [], features: { A1: { name: "Escrow", enabled: false } } } });
        if (url.endsWith("/releases/latest")) return latest;
        if (!url.includes(`/${encodeURIComponent(LATEST)}/`)) return new Response("404: Not Found", { status: 404 });
        return new Response(url.endsWith("features.macro") ? "XRPL_FEATURE(Hooks, Supported::yes, VoteBehavior::DefaultNo)\nXRPL_RETIRE(Escrow)" : "TRANSACTION(ttHOOK_SET, 22, SetHook,\n    featureHooks,\n    ({\n}))");
      }) as unknown as typeof fetch;
    const realFetch = globalThis.fetch;
    const differs = "the latest release; the node runs 2026.12.29-unl, which has no release, so its code can differ";
    globalThis.fetch = answering(new Response(null, { status: 302, headers: { location: `https://github.com/Xahau/xahaud/releases/tag/${LATEST}` } }));
    try {
      const source = await run("xrpl_source", { platform: "xahau" });
      expect(source.data).toMatchObject({ ref: LATEST, refSource: differs, types: [{ name: "SetHook" }] });
      expect(source.text).toContain(`Xahau/xahaud @ ${LATEST} (${differs})`);
      const defs = await run("xrpl_definitions", { network: "xahau:mainnet" });
      expect((defs.data as { nodes: object[] }).nodes[0]).toMatchObject({ buildVersion: "2026.12.29-unl", retiredNote: differs, retiredError: null, amendments: [{ name: "Escrow", enabled: true, retired: true }] });
      expect(defs.text).toContain(`features.macro (${differs})`);
      globalThis.fetch = answering(new Response("busy", { status: 503 }));
      await expect(run("xrpl_source", { platform: "xahau" })).rejects.toThrow("no release named 2026.12.29-unl");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  test("transactor files that are not there and ones that could not be checked are told apart", async () => {
    const macro = "#if TRANSACTION_INCLUDE\n#   include <xrpld/app/tx/detail/SetAccount.h>\n#endif\nTRANSACTION(ttACCOUNT_SET, 3, AccountSet, ({}))";
    const realFetch = globalThis.fetch;
    const answer = async (status: number) => {
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => (init?.method === "HEAD" ? new Response(null, { status }) : new Response(macro))) as unknown as typeof fetch;
      return (await run("xrpl_source", { type: "AccountSet", platform: "xahau", ref: "r" })).text;
    };
    try {
      expect(await answer(404)).toContain("SetAccount.h, by the macro; no file was found for it at this release.");
      const limited = await answer(429);
      expect(limited).toContain("SetAccount.h, by the macro; its files could not all be checked.");
      expect(limited).not.toContain("no file was found");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("a timed-out request names the repo", async () => {
    await expect(readMacro({ platform: "xahau", ref: "dev", fetcher: timedOut })).rejects.toThrow("Xahau/xahaud: The operation timed out.");
  });

  test("maps a transactor include to its header and implementation in each repo layout", () => {
    expect(implementationPaths("xrpl/tx/transactors/dex/AMMCreate.h")).toEqual([
      "include/xrpl/tx/transactors/dex/AMMCreate.h",
      "src/libxrpl/tx/transactors/dex/AMMCreate.cpp",
    ]);
    expect(implementationPaths("xrpld/app/tx/detail/SetHook.h")).toEqual(["src/xrpld/app/tx/detail/SetHook.h", "src/xrpld/app/tx/detail/SetHook.cpp"]);
  });

  test.skipIf(!live)(
    "live: AMMCreate in xrpld and SetHook in xahaud resolve to files at the running release",
    async () => {
      const xrpl = await run("xrpl_source", { type: "AMMCreate" });
      const xahau = await run("xrpl_source", { type: "SetHook", platform: "xahau" });
      expect((xrpl.data as { entry: { amendment: string; files: string[] } }).entry).toMatchObject({ amendment: "featureAMM" });
      expect((xrpl.data as { entry: { files: string[] } }).entry.files).toHaveLength(2);
      expect((xahau.data as { entry: { files: string[] } }).entry.files.length).toBeGreaterThan(0);
      console.log(`${xrpl.text}\n\n${xahau.text}`);
    },
    30_000,
  );
});
