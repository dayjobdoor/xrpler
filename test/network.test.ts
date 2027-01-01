import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { encode } from "xrp-dev/codec";
import { bytesToHex, concatBytes, ed25519 } from "xrp-dev/crypto";
import network, { formatAmendments } from "../extensions/network.ts";
import type { RpcClient } from "xrp-dev/client";
import { buildReport, type LedgerActivations, type LedgerAmendments, quorum, readActivations, readNetworkReport, readVotes, threshold, type VoteRecord } from "../extensions/network/amendments.ts";
import { renderAmendments, renderValidators } from "../extensions/network/render.ts";
import { fetchList, mergeLists, type NodeKey, nodeKey, parseNodeKey, type Unl } from "../extensions/network/unl.ts";
import { failureText } from "../extensions/text.ts";
import { setCurrentNetwork } from "../extensions/wallet/current.ts";
import { ansi, plain } from "./theme.ts";
import { waitFor } from "./wait.ts";

const live = process.env.XRPLER_LIVE === "1";
const RIPPLE_EPOCH = 946_684_800;

// Real ed25519 keys and signatures, built the way a publisher builds them, so verification is tested for real.
function keyPair(byte: number) {
  const secret = new Uint8Array(32).fill(byte);
  return { secret, hex: `ED${bytesToHex(ed25519.getPublicKey(secret)).toUpperCase()}` };
}

/** Without a signing key, the manifest revokes the master key (sequence 0xFFFFFFFF, as xrpld writes it). */
function manifest({ master, signing, domain, forged, sequence = signing ? 1 : 0xffffffff }: { master: ReturnType<typeof keyPair>; signing?: ReturnType<typeof keyPair>; domain?: string; forged?: "master" | "signing"; sequence?: number }): string {
  const fields = {
    Sequence: sequence,
    PublicKey: master.hex,
    ...(signing ? { SigningPubKey: signing.hex } : {}),
    ...(domain ? { Domain: Buffer.from(domain).toString("hex").toUpperCase() } : {}),
  };
  const message = concatBytes(new TextEncoder().encode("MAN\0"), Buffer.from(encode(fields), "hex"));
  const sign = (by: "master" | "signing", key: ReturnType<typeof keyPair>) => bytesToHex(ed25519.sign(message, (forged === by ? keyPair(99) : key).secret)).toUpperCase();
  const signed = { ...fields, ...(signing ? { Signature: sign("signing", signing) } : {}), MasterSignature: sign("master", master) };
  return Buffer.from(encode(signed), "hex").toString("base64");
}

const publisher = { master: keyPair(1), signing: keyPair(2) };
const validator = { master: keyPair(3), signing: keyPair(4) };
const revoked = { master: keyPair(5) };

type Forged = "master" | "signing" | undefined;
function publishedList({ expiration = Date.parse("2027-06-01T00:00:00Z") / 1000 - RIPPLE_EPOCH, tamper = false, sequence = undefined as number | undefined, forged = {} as { publisher?: Forged; validator?: Forged } } = {}) {
  const blob = Buffer.from(
    JSON.stringify({
      sequence: 7,
      expiration,
      validators: [
        { validation_public_key: validator.master.hex, manifest: manifest({ ...validator, domain: "example.com", sequence, forged: forged.validator }) },
        { validation_public_key: revoked.master.hex, manifest: manifest(revoked) },
      ],
    }),
  );
  const signature = bytesToHex(ed25519.sign(blob, publisher.signing.secret)).toUpperCase();
  return {
    version: 1,
    public_key: publisher.master.hex,
    manifest: manifest({ ...publisher, forged: forged.publisher }),
    blob: (tamper ? Buffer.from(blob.toString().replace('"sequence":7', '"sequence":8')) : blob).toString("base64"),
    signature,
  };
}

const serving = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
const now = new Date("2026-12-22T00:00:00Z");

describe("validator lists", () => {
  test("decodes a signed list into master keys, signing keys, manifest sequences and domains, revocations included", async () => {
    const list = await fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(publishedList()), now });
    expect(list.sequence).toBe(7);
    expect(list.expires.toISOString()).toBe("2027-06-01T00:00:00.000Z");
    expect(list.validators).toEqual([
      { master: nodeKey(validator.master.hex), signing: nodeKey(validator.signing.hex), sequence: 1, domain: "example.com" },
      { master: nodeKey(revoked.master.hex), signing: undefined, sequence: 0xffffffff, domain: undefined },
    ]);
    expect(list.validators[0]!.master).toStartWith("nH");
  });

  test("as in xrpld, the last sequence and a missing signing key mean a revocation only together", async () => {
    const read = fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(publishedList({ sequence: 0xffffffff })), now });
    await expect(read).rejects.toThrow("neither a revocation nor a key");
  });

  test("lists that disagree: each validator's newest manifest wins, whichever list has it, and a revoked one is dropped", () => {
    const [v, w] = [nodeKey(keyPair(30).hex), nodeKey(keyPair(31).hex)];
    const [oldKey, newKey] = [nodeKey(keyPair(32).hex), nodeKey(keyPair(33).hex)];
    const merged = mergeLists([
      { site: "https://a.test/", validators: [{ master: v, signing: newKey, sequence: 2, domain: "new.example" }, { master: w, signing: oldKey, sequence: 1, domain: undefined }] },
      { site: "https://b.test/", validators: [{ master: v, signing: oldKey, sequence: 1, domain: "old.example" }, { master: w, signing: undefined, sequence: 0xffffffff, domain: undefined }] },
    ]);
    expect(merged).toEqual([{ master: v, signing: newKey, domain: "new.example", sites: ["https://a.test/", "https://b.test/"] }]);
    // The same answer with the lists the other way round.
    expect(mergeLists([
      { site: "https://b.test/", validators: [{ master: v, signing: oldKey, sequence: 1, domain: "old.example" }] },
      { site: "https://a.test/", validators: [{ master: v, signing: newKey, sequence: 2, domain: "new.example" }] },
    ])).toEqual([{ master: v, signing: newKey, domain: "new.example", sites: ["https://b.test/", "https://a.test/"] }]);
  });

  test("refuses a list from another publisher, a tampered blob, and an expired list", async () => {
    await expect(fetchList({ site: "https://vl.test/", key: keyPair(9).hex, fetcher: serving(publishedList()), now })).rejects.toThrow("known publisher key");
    await expect(fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(publishedList({ tamper: true })), now })).rejects.toThrow(
      "signature does not verify",
    );
    const expired = publishedList({ expiration: Date.parse("2026-12-01T00:00:00Z") / 1000 - RIPPLE_EPOCH });
    await expect(fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(expired), now })).rejects.toThrow("expired");
  });

  test("refuses a manifest that either of its keys did not sign, the publisher's or a validator's", async () => {
    for (const whose of ["publisher", "validator"] as const) {
      for (const by of ["master", "signing"] as const) {
        const body = publishedList({ forged: { [whose]: by } });
        await expect(fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(body), now })).rejects.toThrow(`is not signed by its ${by} key`);
      }
    }
  });

  test("a key from the validator history service is a NodeKey only when it decodes as one", () => {
    const key = nodeKey(`ED${"11".repeat(32)}`);
    expect(parseNodeKey(key)).toBe(key);
    expect([parseNodeKey(`${key.slice(0, -1)}x`), parseNodeKey("not a key"), parseNodeKey("")]).toEqual([undefined, undefined, undefined]);
  });

  test("a timed-out request names the site", async () => {
    const timeout = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as typeof fetch;
    await expect(fetchList({ site: "https://vl.test/", key: "ED00", fetcher: timeout })).rejects.toThrow("https://vl.test/: The operation timed out.");
  });

  test("a blob that is not base64 is reported with its site", async () => {
    const corrupt = { ...publishedList(), blob: "e30==" };
    await expect(fetchList({ site: "https://vl.test/", key: publisher.master.hex, fetcher: serving(corrupt), now })).rejects.toThrow(
      "https://vl.test/ sent a blob that is not base64",
    );
  });
});

describe("amendment report", () => {
  const keys = Array.from({ length: 5 }, (_, i) => nodeKey(keyPair(10 + i).hex));
  const outsider = nodeKey(keyPair(20).hex);
  const unl: Unl = {
    lists: [{ ok: true, site: "https://vl.ripple.com/", publisher: "ED", sequence: 1, expires: now, validators: [] }],
    validators: keys.map((master, i) => ({ master, signing: master, domain: i ? `v${i}.example` : undefined, sites: ["https://vl.ripple.com/"] })),
  };
  const ledger: LedgerAmendments = {
    rpc: "https://xrplcluster.com/",
    ledgerIndex: 100,
    hash: "AB",
    enabled: ["EE"],
    majorities: [{ id: "MM", since: new Date("2026-12-17T20:28:50Z") }],
    negativeUnl: { disabled: [keys[4]!], toDisable: undefined, toReEnable: undefined },
    names: new Map([
      ["EE", "Enabled"],
      ["MM", "HasMajority"],
    ]),
  };
  const votes: VoteRecord = {
    status: "read",
    source: "https://data.xrpl.org/v1/network/amendments/vote/main",
    votingLedger: 99,
    yes: new Map<string, Set<NodeKey>>([
      ["MM", new Set(keys)],
      ["AA", new Set([keys[0]!, keys[1]!, outsider])],
      ["OO", new Set([outsider])],
      ["EE", new Set(keys)],
    ]),
    names: new Map([["AA", "Voting"]]),
    activations: new Map([["EE", { date: new Date("2026-10-09T14:15:21Z"), ledgerIndex: 99, tx: "4A" }]]),
    minVersions: new Map([["MM", "3.5.0"]]),
    validators: new Map(),
  };

  test("a majority needs more than 80% of the UNL, as rippled's AmendmentSet counts", () => {
    expect(threshold(35)).toEqual({ needed: 29, of: 35 });
    expect(threshold(19)).toEqual({ needed: 16, of: 19 });
    expect(threshold(1)).toEqual({ needed: 1, of: 1 });
  });

  test("the quorum is 80% rounded up without the negative UNL, never under 60% of the whole list, as xrpld's calculateQuorum counts", () => {
    const of35 = (disabled: number) => quorum({ unlSize: 35, disabled });
    expect([of35(0), of35(1), of35(8), of35(9), of35(20)]).toEqual([28, 28, 22, 21, 21]);
    expect(quorum({ unlSize: 19, disabled: 0 })).toBe(16);
  });

  test("counts only UNL votes off the negative UNL, leaves out enabled ones, and dates activation two weeks after the majority", () => {
    const report = buildReport({ network: "xrpl:mainnet", ledger, unl, votes });
    expect(report.pending.map((p) => [p.name, p.voters?.length, p.majority?.activates.toISOString()])).toEqual([
      ["HasMajority", 4, "2026-12-31T20:28:50.000Z"],
      ["Voting", 2, undefined],
    ]);
    expect(report.votesSeen).toBe(4);
    expect(report.threshold).toEqual({ needed: 4, of: 4 });
    const none = buildReport({ network: "xrpl:mainnet", ledger: { ...ledger, negativeUnl: { ...ledger.negativeUnl, disabled: [] } }, unl, votes });
    expect([none.pending[0]!.voters?.length, none.votesSeen, none.threshold]).toEqual([5, 5, { needed: 5, of: 5 }]);
    expect(report.enabled).toEqual([{ id: "EE", name: "Enabled", enabledAt: { date: new Date("2026-10-09T14:15:21Z"), ledgerIndex: 99, tx: "4A" } }]);
    expect(buildReport({ network: "xahau:mainnet", ledger, unl, votes }).pending[0]!.majority?.activates.toISOString()).toBe(
      "2026-12-22T20:28:50.000Z",
    );
  });

  // Trimmed from data.xrpl.org/v1/network/amendments/vote/main and /xahau-main on 2026-12-23. The Xahau one names
  // Remit "Unknown" and carries XRPL's fixBatchV1_2 activation as if it were Xahau's.
  const vhs = (amendments: object[]) =>
    (async (url: string) => Response.json(url.includes("/amendments/") ? { amendments } : { validators: [] })) as unknown as typeof fetch;
  const BATCH = {
    id: "14A2B45E48A4A124D1BBA657AC7B0DC3D5EA8C256C89E8F0D8142D32960A7944",
    ledger_index: 107540481,
    tx_hash: "4A3B7683B30BE4E62FA6D8D92BFE9C5CC08627190286360DB42AC6CCDC7D3CD7",
    date: "2026-10-09T14:15:21.000Z",
    name: "fixBatchV1_2",
    rippled_version: "3.4.1",
  };
  const CLEANUP = { id: "7300E10109D19BF1E87ACE63D3A79CD4ED6B9851C37D93ED94DE9BD41CF56835", name: "fixCleanup3_5_0", rippled_version: "3.5.0", date: null, ledger_index: null, tx_hash: null, eta: "2026-12-31T20:28:51.000Z" };
  const REMIT = { id: "0D8BF22FF7570D58598D1EF19EBB6E142AD46E59A223FD3816262FBB69345BEA", name: "Unknown", rippled_version: null, voted: null };

  test("on the XRPL, the VHS dates activations and names the release a pending amendment needs", async () => {
    const read = await readVotes({ network: "xrpl:mainnet", unl: { lists: [], validators: [] }, fetcher: vhs([BATCH, CLEANUP, { ...BATCH, id: "BAD", tx_hash: "not a hash" }]) });
    expect(read.activations.get(BATCH.id)).toEqual({ date: new Date(BATCH.date), ledgerIndex: 107540481, tx: BATCH.tx_hash });
    expect([read.activations.size, read.minVersions.get(CLEANUP.id)]).toEqual([1, "3.5.0"]);
    const at = { ...ledger, ledgerIndex: 107540480, enabled: [BATCH.id], majorities: [{ id: CLEANUP.id, since: new Date("2026-12-17T20:28:51Z") }], names: undefined };
    const report = buildReport({ network: "xrpl:mainnet", ledger: at, unl, votes: { ...votes, ...read } });
    // The VHS's activation ledger is after the ledger read: not this ledger's.
    expect(report.enabled[0]!.enabledAt).toBeUndefined();
    expect(report.pending[0]).toMatchObject({ name: "fixCleanup3_5_0", minVersion: "3.5.0" });
    expect(formatAmendments(report, new Date("2026-12-23T00:00:00Z"))).toContain("fixCleanup3_5_0: 0/4 UNL yes (needs 4); majority since 2026-12-17T20:28:51.000Z, activates 2026-12-31T20:28:51.000Z if it holds; needs xrpld 3.5.0 or newer by 2026-12-31T20:28:51.000Z");
  });

  test("on Xahau, activations are read back from the ledger, one change naming the one before", async () => {
    // Xahau's changes of November and December 2026, cut to what is read; the third is a majority won, not an activation.
    const index = "7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4";
    const change = (Amendment: string, date: number, ledger_index: number, before?: string, Flags?: number) => ({ Amendment, date, ledger_index, Flags, meta: { AffectedNodes: [{ ModifiedNode: { LedgerIndex: index, PreviousTxnID: before } }] } });
    const txs: Record<string, object> = { T1: change("A1", 850307170, 27786497, "T2"), T2: change("A2", 850294801, 27783681, "T3"), T3: change("A1", 849874331, 27686913, undefined, 65536) };
    const client = { request: async (_method: string, { transaction }: { transaction: string }) => txs[transaction] ?? Promise.reject(new Error("txnNotFound")) } as unknown as RpcClient;
    const activations = await readActivations({ client, last: "T1" });
    expect(activations.error).toBeUndefined();
    expect([...activations.found]).toEqual([
      ["A1", { date: new Date("2026-12-11T12:26:10Z"), ledgerIndex: 27786497, tx: "T1" }],
      ["A2", { date: new Date("2026-12-11T09:00:01Z"), ledgerIndex: 27783681, tx: "T2" }],
    ]);
    const report = (activations: LedgerActivations) => buildReport({ network: "xahau:mainnet", ledger: { ...ledger, ledgerIndex: 27786500, enabled: ["A1", "OLD"], activations }, unl, votes });
    expect(report(activations).enabled.map((a) => a.enabledAt?.ledgerIndex)).toEqual([27786497, undefined]);
    const now = new Date("2026-12-23T00:00:00Z");
    expect(formatAmendments(report(activations), now)).toContain("2026-12-11 ");
    expect(formatAmendments(report({ found: new Map(), error: "node unreachable" }), now)).toContain("is unknown: node unreachable.");
    // A node without the older transactions: what was read before still stands, and the gap is named.
    delete txs.T2;
    const cut = formatAmendments(report(await readActivations({ client, last: "T1" })), now);
    expect(cut).toContain("ledger 27786497, tx T1\nOlder ones could not be read: txnNotFound.");
  });

  test("the walk back through activations runs only on Xahau, and only when its dates are wanted", async () => {
    const asked = async (options: { network: "xrpl:mainnet" | "xahau:mainnet"; dates?: boolean }) => {
      const methods: string[] = [];
      const client = { request: async (method: string) => (methods.push(method), method === "ledger_entry" ? { ledger_index: 100, ledger_hash: "AB", node: { Amendments: ["EE"], PreviousTxnID: "T1" } } : Promise.reject(new Error("txnNotFound"))) } as unknown as RpcClient;
      await readNetworkReport({ ...options, client, fetcher: (async () => new Response("", { status: 503 })) as unknown as typeof fetch });
      return methods.includes("tx");
    };
    expect([await asked({ network: "xahau:mainnet" }), await asked({ network: "xahau:mainnet", dates: false }), await asked({ network: "xrpl:mainnet" })]).toEqual([true, false, false]);
  });

  test("a validator on the negative UNL is shown with what it votes for, though its votes count for nothing", () => {
    // The last one is disabled, and alone in voting for OO.
    const report = buildReport({ network: "xrpl:mainnet", ledger, unl, votes: { ...votes, yes: new Map([...votes.yes, ["OO", new Set([keys[4]!])]]), names: new Map([...votes.names, ["OO", "Only"]]) } });
    expect(report.pending.map((p) => p.name)).not.toContain("Only");
    expect(report.votesFor!.get(keys[4]!)).toEqual(["HasMajority", "Only"]);
    expect(renderValidators({ theme: plain, width: 120, report }).find((line) => line.includes("v4.example"))).toMatch(/2 nUNL +│$/);
  });

  test("on Xahau, the VHS gives only votes: no names, dates or versions", async () => {
    const read = await readVotes({ network: "xahau:mainnet", unl: { lists: [], validators: [] }, fetcher: vhs([BATCH, REMIT, { ...BATCH, id: REMIT.id, name: "PermissionedDomains" }]) });
    expect([read.names.size, read.activations.size, read.minVersions.size]).toEqual([0, 0, 0]);
    // On the XRPL too, the node's name wins over the VHS's.
    const report = buildReport({ network: "xrpl:mainnet", ledger: { ...ledger, names: new Map([["AA", "NodeName"]]) }, unl, votes });
    expect(report.pending.find((p) => p.id === "AA")!.name).toBe("NodeName");
  });

  test("lists what was enabled in the last 365 days, newest first, with ledger and transaction", () => {
    const old = { date: new Date("2025-12-01T00:00:00Z"), ledgerIndex: 90, tx: "OLD" };
    const report = buildReport({
      network: "xrpl:mainnet",
      ledger: { ...ledger, enabled: ["EE", "E2", "E3"], names: new Map([...ledger.names!, ["E2", "Newer"], ["E3", "Old"]]) },
      unl,
      votes: { ...votes, activations: new Map([...votes.activations, ["E2", { date: new Date("2026-11-04T00:00:00Z"), ledgerIndex: 98, tx: "NEW" }], ["E3", old]]) },
    });
    const text = formatAmendments(report, new Date("2026-12-23T00:00:00Z"));
    expect(text).toContain("Enabled in the last 365 days (2; date, ledger and EnableAmendment tx per https://data.xrpl.org/v1/network/amendments/vote/main):\n- 2026-11-04 Newer: ledger 98, tx NEW\n- 2026-10-09 Enabled: ledger 99, tx 4A\n");
    expect(text).not.toContain("tx OLD");
    expect(formatAmendments(buildReport({ network: "xahau:mainnet", ledger, unl, votes }))).not.toContain("last 365 days");
  });

  test("without votes, majorities still come from the ledger and counts are unknown", () => {
    const report = buildReport({ network: "xrpl:mainnet", ledger, unl, votes: { status: "failed", source: votes.source, error: "data.xrpl.org answered 503" } });
    expect(report.pending.map((p) => [p.name, p.voters])).toEqual([["HasMajority", undefined]]);
  });

  test("widgets stay inside the width with colors on, at 60, 80 and 120 columns", () => {
    const theme = ansi;
    const report = buildReport({ network: "xrpl:mainnet", ledger, unl, votes });
    for (const width of [60, 80, 120]) {
      const lines = [...renderAmendments({ theme, width, report }), ...renderValidators({ theme, width, report })];
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
    expect(Bun.stripANSI(renderAmendments({ theme: plain, width: 30, report })[1]!)).toMatch(/^ledger [\d,]+$/);
    const text = renderAmendments({ theme: plain, width: 100, report }).join("\n");
    expect(text).toContain("HasMajority");
    expect(text).toContain("4/4");
    expect(text).toContain("2026-12-31 20:28 UTC");
    expect(text).toContain("nUNL 1");
  });

  test("shows 24h agreement as the percentage it holds, and failed votes as an error", () => {
    const scored = { ...votes, validators: new Map([[keys[0]!, { agreement24hPercent: 95.5, serverVersion: "2.4.0" }]]) };
    const rows = renderValidators({ theme: plain, width: 120, report: buildReport({ network: "xrpl:mainnet", ledger, unl, votes: scored }) }).join("\n");
    expect(rows).toContain("95.5%");
    const failed = buildReport({ network: "xrpl:mainnet", ledger, unl, votes: { status: "failed", source: votes.source, error: "VHS down" } });
    expect(renderAmendments({ theme: plain, width: 100, report: failed }).join("\n")).toContain("VHS down");
  });

  /** A node that has no NegativeUNL object, as while no validator is disabled, and refuses `feature`; no publisher answers. */
  const ledgerOnly = (async (_url: string | URL, init?: { body?: string }) => {
    if (!init?.body) return new Response("", { status: 503 });
    const { method, params } = JSON.parse(init.body) as { method: string; params: [{ index?: string }] };
    if (method !== "ledger_entry" || params[0].index!.startsWith("2E8A")) return Response.json({ result: { status: "error", error: method === "feature" ? "noPermission" : "entryNotFound" } });
    return Response.json({ result: { status: "success", ledger_index: 100, ledger_hash: "AB", node: { Amendments: ["EE"], Majorities: [{ Majority: { Amendment: "MM", CloseTime: 851_200_000 } }] } } });
  }) as unknown as typeof fetch;

  test("a vote signed with a signing key counts for its validator, and the VHS's 0-1 score becomes a percentage", async () => {
    const [master, signing] = [nodeKey(validator.master.hex), nodeKey(validator.signing.hex)];
    const fetcher = (async (url: string) =>
      Response.json(
        url.includes("/amendments/")
          ? { amendments: [{ id: "AA", name: "Voting", voted: { validators: [{ signing_key: signing, ledger_index: "99" }] } }] }
          : // The VHS may not know the master key; the UNL's manifest does.
            { validators: [{ master_key: null, signing_key: signing }, { master_key: keys[0], signing_key: "other", server_version: "3.5.0", agreement_24h: { score: "0.955" } }] },
      )) as unknown as typeof fetch;
    const read = await readVotes({ network: "xrpl:mainnet", unl: { lists: [], validators: [{ master, signing, domain: undefined, sites: [] }] }, fetcher });
    expect([[...read.yes.get("AA")!], read.votingLedger]).toEqual([[master], 99]);
    expect(read.validators.get(keys[0]!)).toEqual({ agreement24hPercent: 95.5, serverVersion: "3.5.0" });
  });

  test("without a validator list the ledger's part is still reported, and only the validators cannot be", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = ledgerOnly;
    try {
      const tools = new Map<string, { execute: (id: string, params: object, signal?: AbortSignal) => Promise<{ content: { text: string }[]; structuredContent: Record<string, unknown> }> }>();
      network({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
      setCurrentNetwork("xahau:testnet");
      const { content, structuredContent } = await tools.get("xrpl_amendments")!.execute("id", {});
      expect(structuredContent).toMatchObject({ network: "xahau:mainnet", threshold: null, votesSeen: null, enabled: [{ id: "EE" }], pending: [{ id: "MM", votes: null }], negativeUnl: { disabled: [] } });
      expect(content[0]!.text).toContain("how many is unknown, as no validator list could be read");
      await expect(tools.get("xrpl_validators")!.execute("id", {})).rejects.toThrow("no validator list could be read: https://vl.xahau.org/ answered 503");
    } finally {
      delete (globalThis as Record<symbol, { network?: string }>)[Symbol.for("xrpler.network")]!.network;
      globalThis.fetch = realFetch;
    }
    const empty: Unl = { lists: [{ ok: false, site: "https://vl.ripple.com/", error: "down" }], validators: [] };
    const report = buildReport({ network: "xrpl:mainnet", ledger, unl: empty, votes: { status: "failed", source: votes.source, error: "no list" } });
    const text = renderAmendments({ theme: plain, width: 100, report }).join("\n");
    expect(text).toContain("UNL not read");
    expect(text).not.toContain("0 of 0");
  });

  test("a name or id a source sends cannot write to the terminal", () => {
    const evil = "\u001b[2Jx";
    const report = buildReport({ network: "xrpl:mainnet", ledger: { ...ledger, majorities: [{ id: evil, since: new Date(0) }] }, unl, votes });
    expect(report.pending.map(({ name }) => name)).toContain("[2Jx");
    expect(failureText(new Error(`ledger: ${evil}`))).toBe("ledger: [2Jx");
  });

  test("votes that could not be read are unknown, not zero, in the table", () => {
    const failed = buildReport({ network: "xrpl:mainnet", ledger, unl, votes: { status: "failed", source: votes.source, error: "VHS down" } });
    const row = (report: ReturnType<typeof buildReport>) => renderValidators({ theme: plain, width: 120, report }).find((line) => line.includes("v1.example"))!;
    expect(row(failed)).toMatch(/— +│$/);
    expect(row(buildReport({ network: "xrpl:mainnet", ledger, unl, votes }))).toMatch(/2 +│$/);
  });

  test.each(["xrpl_amendments", "xrpl_validators"])("%s stops every request when the tool is aborted", async (name) => {
    const tools = new Map<string, { execute: (id: string, params: object, signal: AbortSignal) => Promise<unknown> }>();
    network({ registerTool: (tool: { name: string }) => tools.set(tool.name, tool as never) } as unknown as ExtensionAPI);
    const signals = new Map<string, AbortSignal>();
    const realFetch = globalThis.fetch;
    // Answers nothing until it is aborted.
    globalThis.fetch = ((url: string | URL, { signal }: { signal: AbortSignal }) => {
      signals.set(new URL(url).host, signal);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    }) as unknown as typeof fetch;
    try {
      const controller = new AbortController();
      const running = tools.get(name)!.execute("id", { network: "xrpl:mainnet" }, controller.signal).then(
        () => "answered",
        () => "stopped",
      );
      await waitFor("the node and both lists to be asked", () => signals.size === 3);
      expect([...signals.keys()].sort()).toEqual(["unl.xrplf.org", "vl.ripple.com", "xrplcluster.com"]);
      controller.abort();
      expect(await running).toBe("stopped");
      expect([...signals.values()].map((signal) => signal.aborted)).toEqual([true, true, true]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test.skipIf(!live)("live: XRPL mainnet UNL lists verify, and the ledger and votes agree on what is pending", async () => {
    const report = await readNetworkReport({ network: "xrpl:mainnet" });
    expect(report.unl.lists.every((list) => list.ok)).toBe(true);
    expect(report.unl.validators.length).toBeGreaterThanOrEqual(20);
    expect(report.ledger.ledgerIndex).toBeGreaterThan(100_000_000);
    expect(report.enabled.length).toBeGreaterThan(50);
    expect(report.votes.status === "read" && (report.votes.votingLedger + 1) % 256).toBe(0);
    expect(report.votesSeen).toBeGreaterThan(report.unl.validators.length / 2);
    for (const p of report.pending.filter((p) => p.majority)) expect(p.voters!.length).toBeGreaterThanOrEqual(report.threshold!.needed - 3);
  });

  test.skipIf(!live)("live: Xahau mainnet's list verifies and its ledger has amendments", async () => {
    const report = await readNetworkReport({ network: "xahau:mainnet" });
    expect(report.unl.lists.every((list) => list.ok)).toBe(true);
    expect(report.enabled.length).toBeGreaterThan(50);
  });
});
