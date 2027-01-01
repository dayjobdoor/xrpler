import { describe, expect, test } from "bun:test";
import { compile } from "@earendil-works/pi-schema";
import { grown, newer } from "./rpc.ts";
import { ClientError, type RpcClient } from "xrp-dev/client";
import { formatSupply, scheduleRuns, supplyTools } from "../extensions/ledger/supply-tools.ts";
import { readRippleEscrow, readSupply, XAHAU_SUPPLY_URL } from "../extensions/ledger/supply.ts";
import type { IssuerToml } from "../extensions/ledger/toml.ts";

const live = process.env.XRPLER_LIVE === "1";

// Trimmed from xrplcluster.com answers at ledger 109175732 / 109175738 (2026-12-23).
const LEDGER = 109175732;
const header = (index: number, total: string, close = 851311981) => ({
  ledger: { ledger_index: String(index), close_time: close, total_coins: total, closed: true },
  ledger_index: index,
  validated: true,
});
const FEE_SETTINGS = {
  node: { BaseFeeDrops: "10", LedgerEntryType: "FeeSettings", ReserveBaseDrops: "1000000", ReserveIncrementDrops: "200000" },
  ledger_index: LEDGER,
};
const FEE = {
  current_ledger_size: "507",
  current_queue_size: "41",
  drops: { base_fee: "10", median_fee: "5000", minimum_fee: "10", open_ledger_fee: "5141" },
  expected_ledger_size: "500",
  ledger_current_index: LEDGER + 1,
};
const W2 = "r9UUEXn3cx2seufBkDa8F86usfjWM6HiYp";
const W3 = "rB3WNZc45gxzW31zxfXdkx8HusAhoqscPn";
const escrow = (amount: unknown, finishAfter: number | undefined, seq = 80849278) => ({
  Account: W2,
  Amount: amount,
  Destination: W2,
  ...(finishAfter === undefined ? {} : { FinishAfter: finishAfter }),
  LedgerEntryType: "Escrow",
  PreviousTxnLgrSeq: seq,
});
const JAN_2027 = 852076800;
const FEB_2027 = 854755200;
const TOML: IssuerToml = {
  url: "https://ripple.com/.well-known/xrp-ledger.toml",
  accounts: [
    { address: W2, name: "Ripple Escrow Wallet #02" },
    { address: W3, name: "Ripple Escrow Wallet #03" },
    { address: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", name: "RLUSD issuer" },
  ],
  tokens: [],
};

const notFound = () => new ClientError({ reason: "rippled_error", message: "Account not found.", code: "actNotFound" });

function node({ failW3 = false, emptyPageWithMarker = false, calls = [] as string[] } = {}): RpcClient {
  return newer({
    async request(method: string, params: Record<string, unknown> = {}) {
      calls.push(`${method} ${String(params.account ?? params.ledger_index ?? "")}`);
      if (method === "ledger") return params.ledger_index === "validated" ? header(LEDGER, "99985509405880894") : header(Number(params.ledger_index), "99985510626230894", 851226180);
      if (method === "ledger_entry") return FEE_SETTINGS;
      if (method === "fee") return FEE;
      if (method === "account_info") {
        if (params.account === W3 && failW3) throw new Error("timed out");
        return { account_data: { Account: params.account, Balance: params.account === W2 ? "500000219726595" : "208052674000" } };
      }
      if (method === "account_objects") {
        if (params.account === W3) {
          if (failW3) throw new Error("timed out");
          throw notFound();
        }
        if (emptyPageWithMarker && params.marker === undefined) return { account_objects: [], marker: "next" };
        return {
          account_objects: [
            escrow("500000000000000", JAN_2027),
            escrow("500000000000000", FEB_2027 + 86_400),
            escrow("300000000000000", FEB_2027, 108699375),
            escrow({ currency: "USD", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", value: "5" }, JAN_2027),
            escrow("7000000", undefined),
            // Anyone can send an escrow to the wallet: it is in this answer, and not Ripple's.
            { ...escrow("1000000000000", 851400000), Account: "rJqiMb94hyz41SBTNr2AyPNW8AzELa8nE" },
          ],
        };
      }
      throw new Error(`unexpected ${method}`);
    },
  });
}

const at = (iso: string) => () => new Date(iso);

describe("Ripple's escrow", () => {
  test("sums XRP escrows only, by UTC month, with the next release and the newest tranche's creation", async () => {
    const read = await readRippleEscrow({ client: node(), toml: async () => TOML, now: at("2026-12-23T03:33:00Z"), cache: new Map() });
    expect(read.allWalletsRead).toBe(true);
    expect(read.wallets.map((w) => w.address)).toEqual([W2, W3]);
    expect(read.total).toBe("1300000007");
    expect(read.tokenEscrows).toBe(1);
    expect(read.undated).toBe("7");
    expect(read.schedule.map(({ month, amount, escrows }) => ({ month, amount, escrows }))).toEqual([
      { month: "2027-01", amount: "500000000", escrows: 1 },
      { month: "2027-02", amount: "800000000", escrows: 2 },
    ]);
    expect(read.next).toEqual({ date: new Date("2027-01-01T00:00:00Z"), amount: "500000000" });
    // February's first escrow is listed second: the month still starts at its earliest date.
    expect(read.schedule[1]!.first).toEqual(new Date("2027-02-01T00:00:00Z"));
    expect(read.newest?.created.map((c) => c.ledgerIndex)).toEqual([80849278, 108699375]);
    expect(read.liquid).toBe("500208272.400595");
    expect(read.wallets[1]).toMatchObject({ escrowed: "0", escrows: 0, liquid: "208052.674" });
  });

  test("an empty page that still has a marker is not the end", async () => {
    const read = await readRippleEscrow({ client: node({ emptyPageWithMarker: true }), toml: async () => TOML, cache: new Map() });
    expect(read.total).toBe("1300000007");
  });

  test("a wallet that cannot be read makes the total partial and is not cached", async () => {
    const cache = new Map();
    const read = await readRippleEscrow({ client: node({ failW3: true }), toml: async () => TOML, cache });
    expect(read.allWalletsRead).toBe(false);
    expect(read.wallets[1]).toMatchObject({ escrowed: null, liquid: null, error: "timed out" });
    expect(cache.size).toBe(0);
    const supply = await readSupply({ network: "xrpl:mainnet", client: node({ failW3: true }), toml: async () => TOML, cache: new Map() });
    const text = formatSupply(supply, null);
    expect(text).toContain("In escrow: at least 1,300,000,007 XRP (PARTIAL: 1 wallets not read");
    expect(text).toContain(`Not read: Ripple Escrow Wallet #03 ${W3}: timed out`);
    for (const line of ["Next release", "Schedule by UTC month (FinishAfter)", "The furthest tranche"]) expect(text).toContain(`${line} (PARTIAL: of the wallets read`);
  });

  test("a ledger's time that could not be read, or a cancelled read, is not cached", async () => {
    const cache = new Map();
    const base = node();
    const without = { request: (method: string, params: Record<string, unknown> = {}) => (method === "ledger" && params.ledger_index === 108699375 ? Promise.reject(new Error("timed out")) : base.request(method, params)) } as RpcClient;
    const read = await readRippleEscrow({ client: without, toml: async () => TOML, cache });
    expect([read.newest?.created.map((c) => c.closeTime === null), cache.size]).toEqual([[false, true], 0]);
    const stop = new AbortController();
    const stopping = { request: (method: string, params: Record<string, unknown> = {}) => (method === "ledger" && params.ledger_index !== "validated" && stop.abort(), base.request(method, params)) } as RpcClient;
    await expect(readRippleEscrow({ client: stopping, toml: async () => TOML, cache, signal: stop.signal })).rejects.toThrow("abort");
    expect(cache.size).toBe(0);
  });

  test("a complete read is reused for 10 minutes, then read again", async () => {
    const cache = new Map();
    const calls: string[] = [];
    const client = node({ calls });
    await readRippleEscrow({ client, toml: async () => TOML, cache, now: at("2026-12-23T03:00:00Z") });
    const first = calls.length;
    await readRippleEscrow({ client, toml: async () => TOML, cache, now: at("2026-12-23T03:09:00Z") });
    expect(calls.length).toBe(first);
    await readRippleEscrow({ client, toml: async () => TOML, cache, now: at("2026-12-23T03:11:00Z") });
    expect(calls.length).toBeGreaterThan(first);
  });

  test("a toml naming no escrow wallet is an error, not zero escrow", async () => {
    const supply = await readSupply({ network: "xrpl:mainnet", client: node(), toml: async () => ({ ...TOML, accounts: TOML.accounts.slice(2) }), cache: new Map() });
    expect(supply.escrow).toBeNull();
    expect(supply.failed).toEqual(['Ripple escrow: https://ripple.com/.well-known/xrp-ledger.toml names no "Ripple Escrow Wallet" account']);
  });
});

describe("xrpl_supply", () => {
  test("total, burned, a day's burn, reserves and fees from the node", async () => {
    const supply = await readSupply({ network: "xrpl:mainnet", client: node(), toml: async () => TOML, cache: new Map() });
    expect(supply.now.totalCoins).toBe("99985509405.880894");
    expect(supply.burned).toBe("14490594.119106");
    expect(supply.reserves).toEqual({ base: "1", increment: "0.2", baseFeeDrops: "10" });
    const text = formatSupply(supply, null);
    expect(text).toContain("Burned in fees: 1,220.35 XRP in 23.8 h since ledger 109153732");
    expect(text).toContain("1 XRP per account plus 0.2 XRP per owned object");
    expect(text).toContain("5141 drops to get into the open ledger, median 5000, minimum 10; 507 transactions in it against 500 expected, 41 queued");
    expect(text).toContain("it is not a sale");
  });

  test("a failing source is named and the rest still answers", async () => {
    const base = node();
    const client = { request: (method: string, params?: Record<string, unknown>) => (method === "fee" ? Promise.reject(new Error("slowDown")) : base.request(method, params)) } as RpcClient;
    const supply = await readSupply({ network: "xrpl:mainnet", client, toml: async () => TOML, cache: new Map() });
    expect(supply.fees).toBeNull();
    expect(supply.failed).toEqual(["fee: slowDown"]);
    expect(supply.reserves).not.toBeNull();
  });

  test("Xahau: InFTF's figures are labelled theirs, no burn since genesis, no Ripple escrow", async () => {
    const fetcher = (async (url: string) => {
      expect(String(url)).toBe(XAHAU_SUPPLY_URL);
      return Response.json(grown({
        ledger: 28014830,
        closeTimeHuman: "2026-12-23T03:20:00.000Z",
        xahExisting: 660976173.148764,
        xah: { xahInCirculation: 288799405.334165, xahInTreasuryLocked: 339598854.496176, xahInBlackholedAccounts: 20961680.017934, xahInEscrow: 11329927.704196 },
      }));
    }) as unknown as typeof fetch;
    const supply = await readSupply({ network: "xahau:mainnet", client: node(), fetcher, toml: () => Promise.reject(new Error("must not read")) });
    expect(supply.burned).toBeNull();
    expect(supply.escrow).toBeNull();
    const text = formatSupply(supply, null);
    expect(text).toContain("InFTF's figures (https://data.xahau.network/v1/ledgers/supply_info, ledger 28014830");
    expect(text).toContain("in circulation 288,799,405.334165 XAH");
    expect(text).not.toContain("Burned since");
  });

  test("Xahau: a malformed supply_info is reported, not shown as zero", async () => {
    const fetcher = (async () => Response.json({ ledger: 1, xah: {} })) as unknown as typeof fetch;
    const supply = await readSupply({ network: "xahau:mainnet", client: node(), fetcher });
    expect(supply.xahau).toBeNull();
    expect(supply.failed).toEqual(["InFTF supply_info: data.xahau.network sent an unexpected answer"]);
  });

  test.skipIf(!live)("live: XRPL mainnet from a testnet context, output matches its schema", async () => {
    const tool = supplyTools[0]!;
    const { text, structured } = await tool.run({}, { network: "xrpl:testnet" });
    expect(text).toStartWith("The current network is xrpl:testnet");
    expect(compile(tool.output).validate(structured).ok).toBe(true);
    expect((structured as { escrow: { allWalletsRead: boolean } }).escrow.allWalletsRead).toBe(true);
  }, 60_000);

  test.skipIf(!live)("live: Xahau", async () => {
    const tool = supplyTools[0]!;
    const { structured } = await tool.run({ network: "xahau:mainnet" }, { network: "xrpl:mainnet" });
    expect(compile(tool.output).validate(structured).ok).toBe(true);
    expect((structured as { failed: string[] }).failed).toEqual([]);
  }, 60_000);
});

test("equal months in a row are one line; a gap, another amount or another day starts a new one", () => {
  const month = (first: string, amount: string) => ({ month: first.slice(0, 7), first: new Date(first), amount, escrows: 1 });
  const schedule = [month("2028-11-01", "1000"), month("2028-12-01", "1000"), month("2029-01-01", "1000"), month("2029-03-01", "1000"), month("2029-04-02", "1000"), month("2029-05-02", "800")];
  expect(scheduleRuns(schedule).map(({ first, last }) => [first.month, last.month, first.amount])).toEqual([
    ["2028-11", "2029-01", "1000"],
    ["2029-03", "2029-03", "1000"],
    ["2029-04", "2029-04", "1000"],
    ["2029-05", "2029-05", "800"],
  ]);
});
