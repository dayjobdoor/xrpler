import { describe, expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { ClientError, NETWORK_PRESETS, type RpcClient } from "xrp-dev/client";
import type { ScaledAsset } from "../extensions/defi/asset.ts";
import {
  amountIn,
  type Broker,
  describeBroker,
  describeLoan,
  describeVault,
  type Loan,
  loanStatus,
  MAX_LISTED_LOANS,
  paymentAmount,
  readLending,
  type Vault,
  vaultPhase,
} from "../extensions/defi/lending.ts";
import { renderLending, renderPositions } from "../extensions/defi/lending-render.ts";
import { formatLending, formatPositions } from "../extensions/defi/lending-tools.ts";
import { readPositions } from "../extensions/defi/positions.ts";
import { MAX_OBJECTS, rippleTime } from "../extensions/ledger/read.ts";
import type { Network } from "../extensions/wallet/ledger.ts";
import { ansi, plain } from "./theme.ts";
import { newer } from "./rpc.ts";

const live = process.env.XRPLER_LIVE === "1";

// xrpl:devnet, captured 2026-12-22 at validated ledger 703098 (closed 851215832): a closed-ended XRP vault in its
// Investment phase, its broker and one of the broker's two loans, with bookkeeping fields (PreviousTxnID, OwnerNode, ...)
// left out.
const LEDGER = 703098;
const CLOSE = 851215832;
const LENDER = "rGrbMinaGg6GGrdLxeB5T6rpPn7drQs7GG";
const BORROWER = "rUL25uwRZNQUi7qsDdZmcUp1fE1BXGTRn6";
const VAULT_ID = "CB0565F9012DB6E0D82CA76250091F0B03761C7F92B9369C9B66CDC73962A842";
const BROKER_ID = "D3B7DE824A8BAC0763CF8CA4B62B15DC3FE04E458899C2F3B61EEB46697595DD";
const LOAN_ID = "D7A531B8569B9B3874370BE6CA8E061DED716060B3C28151294F189E72F7E476";
const LOAN2_ID = "E245864357E61228137C9EED486A75A61BDF63A09EA9B5A88DA543340432BE01";
const SHARE_MPT = "000000014D4FC54C5EEDA9E8CD7D5802C2B681FC8CACA41D";
const VAULT_ACCOUNT = "r3s8bLVCjwwydL34bTFqmNPGVQeUbwzJUy";
const BROKER_ACCOUNT = "rGEZBTyHS8xvL3HCCXi3mK3QXPrGqFP95C";

const VAULT: Vault = {
  LedgerEntryType: "Vault",
  index: VAULT_ID,
  Account: VAULT_ACCOUNT,
  Owner: LENDER,
  Asset: { currency: "XRP" },
  AssetsAvailable: "11667567",
  AssetsTotal: "20001357",
  Flags: 0,
  LEVersion: 1,
  RedemptionDate: 853807652,
  ShareMPTID: SHARE_MPT,
  SubscriptionDate: 851215652,
  VaultKind: 1,
};
const SHARES = { Issuer: VAULT_ACCOUNT, LedgerEntryType: "MPTokenIssuance", OutstandingAmount: "20000000", mpt_issuance_id: SHARE_MPT, Flags: 56 };
const BROKER: Broker = {
  LedgerEntryType: "LoanBroker",
  index: BROKER_ID,
  Account: BROKER_ACCOUNT,
  Owner: LENDER,
  VaultID: VAULT_ID,
  CoverAvailable: "2000000",
  DebtTotal: "8333790",
  ManagementFeeRate: 1000,
  OwnerCount: 2,
};
const LOAN: Loan = {
  LedgerEntryType: "Loan",
  index: LOAN_ID,
  Borrower: BORROWER,
  LoanBrokerID: BROKER_ID,
  LoanSequence: 1,
  Flags: 0,
  GracePeriod: 3600,
  InterestRate: 10000,
  LoanServiceFee: "10",
  ManagementFeeOutstanding: "14",
  NextPaymentDueDate: 851388471,
  PaymentInterval: 86400,
  PaymentRemaining: 2,
  PeriodicPayment: "1667579.992065472064",
  PrincipalOutstanding: "3333790",
  StartDate: 851215671,
  TotalValueOutstanding: "3335160",
};
const LOAN2: Loan = { ...LOAN, index: LOAN2_ID, LoanSequence: 2, NextPaymentDueDate: 851302080, PaymentRemaining: 3, PrincipalOutstanding: "5000000", TotalValueOutstanding: "5002740", ManagementFeeOutstanding: "27", StartDate: 851215680 };

// devnet's `feature` answer, cut to what the readers look at; mainnet's has the same names with lending disabled.
const features = (enabled: Partial<Record<string, boolean>>) => ({
  features: Object.fromEntries(
    Object.entries({ SingleAssetVault: true, LendingProtocol: true, LendingProtocolV1_1: true, fixCleanup3_4_0: true, AMM: true, ...enabled }).map(([name, on], i) => [
      String(i).padStart(64, "0"),
      { name, enabled: on, supported: true },
    ]),
  ),
});
const DEVNET_FEATURES = features({});
const MAINNET_FEATURES = features({ SingleAssetVault: false, LendingProtocol: false, LendingProtocolV1_1: false });

type Call = { method: string; params: Record<string, unknown> };
const notFound = () => new ClientError({ reason: "rippled_error", code: "entryNotFound", message: "entryNotFound" });

/** A node answering from `objects` (ledger_entry by index), `owned` (account_objects by account and type) and `extra`. */
function fakeNode({
  objects = {},
  owned = {},
  featureAnswer = DEVNET_FEATURES,
  extra = {},
  calls = [],
}: {
  objects?: Record<string, unknown>;
  owned?: Record<string, unknown[]>;
  featureAnswer?: unknown;
  extra?: Record<string, (params: Record<string, unknown>) => unknown>;
  calls?: Call[];
}): RpcClient {
  return newer({
    async request(method: string, params: object = {}) {
      const p = params as Record<string, unknown>;
      calls.push({ method, params: p });
      if (extra[method]) return extra[method](p);
      switch (method) {
        case "ledger":
          return { ledger_index: LEDGER, ledger: { close_time: CLOSE, ledger_index: String(LEDGER) }, validated: true };
        case "feature":
          return featureAnswer;
        case "ledger_entry": {
          const node = objects[(p.index ?? p.mpt_issuance) as string];
          if (!node) throw notFound();
          return { index: p.index, ledger_index: LEDGER, node, validated: true };
        }
        case "account_objects":
          return { account: p.account, account_objects: owned[`${p.account}/${p.type}`] ?? [], ledger_index: LEDGER };
        case "vault_info": {
          const vault = objects[p.vault_id as string] as Vault | undefined;
          if (!vault) throw notFound();
          return { ledger_index: LEDGER, vault: { ...vault, shares: SHARES } };
        }
      }
      throw new Error(`fake node: no ${method}`);
    },
  });
}

const devnetNode = (calls?: Call[]) =>
  fakeNode({
    objects: { [VAULT_ID]: VAULT, [BROKER_ID]: BROKER, [LOAN_ID]: LOAN },
    owned: { [`${LENDER}/loan_broker`]: [BROKER], [`${BROKER_ACCOUNT}/loan`]: [LOAN, LOAN2] },
    calls,
  });

const XRP: ScaledAsset = { kind: "native", native: "XRP" };
const USD: ScaledAsset = { kind: "issued", currency: "USD", issuer: "rhZh8XNnexQ7DokNZN4QfPYZHuVefaWUrU" };
const at = (now: number) => ({ now, features: new Map([["fixCleanup3_4_0", true], ["LendingProtocol", true], ["LendingProtocolV1_1", true]]) });

describe("xrpl_lending on devnet objects", () => {
  test("a closed-ended XRP vault in Investment: share prices, utilisation, its broker, and only lending open", async () => {
    const calls: Call[] = [];
    const view = await readLending({ network: "xrpl:devnet", id: VAULT_ID.toLowerCase(), client: devnetNode(calls) });
    expect(view).toMatchObject({ network: "xrpl:devnet", rpc: NETWORK_PRESETS["xrpl:devnet"].rpc, ledgerIndex: LEDGER, closeTime: "2026-12-22T00:50:32Z" });
    expect(view.amendments).toEqual([
      { name: "SingleAssetVault", enabled: true },
      { name: "LendingProtocol", enabled: true },
      { name: "LendingProtocolV1_1", enabled: true },
    ]);
    const vault = view.entry;
    if (vault?.kind !== "vault") throw new Error("expected a vault");
    expect(vault).toMatchObject({
      id: VAULT_ID,
      asset: "XRP",
      vaultKind: "closed-ended",
      phase: "investment",
      accounting: "cash-basis",
      assetsTotal: "20.001357",
      assetsAvailable: "11.667567",
      assetsLent: "8.33379",
      lossUnrealized: "0",
      assetsMaximum: null,
      sharesOutstanding: "20000000",
      brokers: [{ id: BROKER_ID, debtTotal: "8.33379", coverAvailable: "2" }],
      deposit: { allowed: false },
      withdraw: { allowed: false },
      lend: { allowed: true },
      lendMaturityBy: "2027-01-21T00:46:32Z",
    });
    expect(vault.utilizationPercent).toBeCloseTo(41.6661, 3);
    expect(vault.depositSharePrice).toBeCloseTo(0.00000100006785, 18);
    // Every request after the first is pinned to the ledger the first one answered.
    expect(calls.filter((c) => c.method !== "ledger" && c.method !== "feature").every((c) => c.params.ledger_index === LEDGER)).toBe(true);
    // Only an MPT has a scale to ask for.
    expect(calls.some((c) => c.params.mpt_issuance)).toBe(false);
    expect(formatLending(view)).toContain("lend yes");
  });

  test("the broker: cover against its minimum and its loans with status", async () => {
    const view = await readLending({ network: "xrpl:devnet", id: BROKER_ID, client: devnetNode() });
    expect(view.entry).toMatchObject({
      kind: "broker",
      vaultId: VAULT_ID,
      debtTotal: "8.33379",
      coverAvailable: "2",
      coverMinimum: "0",
      coverMet: true,
      managementFeePercent: 1,
      loanCount: 2,
      loans: [
        { id: LOAN_ID, borrower: BORROWER, principalOutstanding: "3.33379", status: "current", nextDue: "2026-12-24T00:47:51Z" },
        { id: LOAN2_ID, status: "due", nextDue: "2026-12-23T00:48:00Z" },
      ],
      loansTruncated: false,
    });
  });

  test("the loan: least LoanPay amount, no flag, and full repayment open", async () => {
    const view = await readLending({ network: "xrpl:devnet", id: LOAN_ID, client: devnetNode() });
    expect(view.entry).toMatchObject({
      kind: "loan",
      asset: "XRP",
      vaultId: VAULT_ID,
      principalOutstanding: "3.33379",
      totalValueOutstanding: "3.33516",
      periodicPayment: "1.667579992065472064",
      // ceil(1667579.992…) + 10 drops of service fee.
      paymentAmount: "1.66759",
      interestRatePercent: 10,
      paymentsRemaining: 2,
      status: "current",
      payFlag: { name: "none", value: 0 },
      fullPaymentAllowed: true,
      overpaymentAllowed: false,
      latePaymentEstimate: null,
    });
    expect(view.entry).toMatchObject({ loanPayAmount: "1667590" });
    expect(formatLending(view)).toContain("Amount 1.66759 XRP covers it");
    expect(formatLending(view)).toContain('In tx_json: "Amount": "1667590".');
    // XLS-66: only the interest and late rates are yearly (eq. 20 and 28 charge the others once).
    expect(formatLending(view)).toContain("Rates: interest 10% a year, late 0% a year; charged once: close 0% of the principal left, overpayment 0% of the amount overpaid.");
  });

  test("an id that is gone, and one that is something else", async () => {
    const node = fakeNode({ objects: { ["A".repeat(64)]: { LedgerEntryType: "AccountRoot" } } });
    expect((await readLending({ network: "xrpl:devnet", id: "B".repeat(64), client: node })).entry).toMatchObject({ kind: "absent" });
    expect((await readLending({ network: "xrpl:devnet", id: "A".repeat(64), client: node })).entry).toEqual({ kind: "other", id: "A".repeat(64), type: "AccountRoot" });
  });

  test("a node answer that does not fit is refused, not believed", async () => {
    const node = fakeNode({ objects: { [VAULT_ID]: { ...VAULT, AssetsTotal: 20001357 } } });
    await expect(readLending({ network: "xrpl:devnet", id: VAULT_ID, client: node })).rejects.toThrow("cannot read");
  });
});

describe("an MPT vault, whose ledger numbers count the smallest unit", () => {
  const MPT = "0000000169D5BE43C3031DFB13528F78273FE1F11A0B7907";
  const mptNode = ({ issuance = { LedgerEntryType: "MPTokenIssuance", AssetScale: 2 } as unknown, loan = LOAN, calls }: { issuance?: unknown; loan?: Loan; calls?: Call[] } = {}) =>
    fakeNode({
      objects: { [VAULT_ID]: { ...VAULT, Asset: { mpt_issuance_id: MPT } }, [BROKER_ID]: { ...BROKER, DebtTotal: "12345", CoverRateMinimum: 10000 }, [LOAN_ID]: loan, [MPT]: issuance },
      owned: { [`${LENDER}/loan_broker`]: [BROKER] },
      calls,
    });
  const read = async (id: string, options?: Parameters<typeof mptNode>[0]) => readLending({ network: "xrpl:devnet", id, client: mptNode(options) });

  test("the vault: amounts, reasons and share price in whole units, the scale read once", async () => {
    const calls: Call[] = [];
    const { entry } = await read(VAULT_ID, { calls });
    expect(entry).toMatchObject({ asset: MPT, assetsTotal: "200013.57", assetsAvailable: "116675.67", assetsLent: "83337.9", brokers: [{ debtTotal: "83337.9", coverAvailable: "20000" }] });
    // 200013.57 for 20000000 shares.
    expect(entry).toMatchObject({ depositSharePrice: expect.closeTo(0.0100006785, 12), lend: { reason: expect.stringContaining("up to 116675.67 MPT 00000001…7907") } });
    expect(calls.filter((c) => c.params.mpt_issuance).map((c) => c.params)).toEqual([{ mpt_issuance: MPT, ledger_index: LEDGER }]);
  });

  test("the broker: its minimum cover rounds up in the smallest unit", async () => {
    // 12345 × 10% = 1234.5 → 1235.
    expect((await read(BROKER_ID)).entry).toMatchObject({ debtTotal: "123.45", coverMinimum: "12.35", coverAvailable: "20000" });
  });

  test("the loan: whole units to read, the smallest unit in LoanPay's Amount", async () => {
    const view = await read(LOAN_ID);
    expect(view.entry).toMatchObject({ principalOutstanding: "33337.9", paymentAmount: "16675.9", loanServiceFee: "0.1", loanPayAmount: { mpt_issuance_id: MPT, value: "1667590" } });
    expect(formatLending(view)).toContain(`Amount 16675.9 MPT 00000001…7907 covers it`);
    expect(formatLending(view)).toContain(`In tx_json: "Amount": {"mpt_issuance_id":"${MPT}","value":"1667590"}.`);
  });

  test("the late loan: interest rounded up to the smallest unit", async () => {
    const { entry } = await read(LOAN_ID, { loan: { ...LOAN, NextPaymentDueDate: CLOSE - 1000, LatePaymentFee: "1000", LateInterestRate: 50000 } });
    // 1667590 + 1000 + ⌈3333790 × 50% × 1000 s / year = 52.86⌉.
    expect(entry).toMatchObject({ status: "late", latePaymentEstimate: 16686.43, loanPayAmount: { mpt_issuance_id: MPT, value: "1668643" } });
  });

  test("a scale the node cannot give fails instead of showing raw numbers", async () => {
    await expect(read(VAULT_ID, { issuance: { AssetScale: "two" } })).rejects.toThrow("unexpected issuance");
  });
});

describe("amendments off", () => {
  test("mainnet: says no object can exist yet, points to devnet and the vote, and reads nothing more", async () => {
    const calls: Call[] = [];
    const node = fakeNode({ featureAnswer: MAINNET_FEATURES, calls });
    const bare = await readLending({ network: "xrpl:mainnet", client: node });
    expect(bare.amendments.every((a) => a.enabled === false)).toBe(true);
    expect(bare.entry).toBeNull();
    expect(formatLending(bare)).toContain("xrpl:devnet has them.");
    // The MCP server serves this text too, and has no xrpl_amendments.
    expect(formatLending(bare)).not.toContain("xrpl_amendments");
    const withId = await readLending({ network: "xrpl:mainnet", id: VAULT_ID, client: node });
    expect(withId.entry).toMatchObject({ kind: "absent", reason: expect.stringContaining("xrpl:devnet has them") });
    expect(calls.some((c) => c.method === "ledger_entry")).toBe(false);
  });

  test("Xahau's node does not know the amendments at all: not enabled", async () => {
    const view = await readLending({ network: "xahau:mainnet", client: fakeNode({ featureAnswer: { features: { ["0".repeat(64)]: { name: "Hooks", enabled: true } } } }) });
    expect(view.amendments.map((a) => a.enabled)).toEqual([false, false, false]);
    expect(formatLending(view)).toContain("Xahau has no vaults");
  });

  test("a node that will not answer `feature`: unknown, and the object is still read", async () => {
    const node = devnetNode();
    const quiet: RpcClient = { request: (method, params, options) => (method === "feature" ? Promise.reject(new Error("forbidden")) : node.request(method, params, options)) };
    const view = await readLending({ network: "xrpl:devnet", id: LOAN_ID, client: quiet });
    expect(view.amendments.every((a) => a.enabled === null)).toBe(true);
    expect(view.entry?.kind).toBe("loan");
  });
});

describe("vault phases", () => {
  const closed = { VaultKind: 1, SubscriptionDate: 1000, RedemptionDate: 2000 };
  test.each([
    [999, "subscription"],
    [1000, "subscription"],
    [1001, "investment"],
    [1999, "investment"],
    [2000, "redemption"],
    [2001, "redemption"],
  ] as const)("at %d: %s", (now, phase) => {
    expect(vaultPhase({ vault: closed, now })).toBe(phase);
  });

  test("open-ended and unknown kinds have no phase", () => {
    expect(vaultPhase({ vault: {}, now: 5 })).toBe("none");
    expect(vaultPhase({ vault: { ...closed, VaultKind: 2 }, now: 1500 })).toBe("none");
  });

  test("what each phase allows", () => {
    const vault = { ...VAULT, SubscriptionDate: 1000, RedemptionDate: 2000 };
    const run = (now: number) => {
      const v = describeVault({ vault, asset: XRP, shares: { outstanding: "20000000", scale: 0, domainId: null }, brokers: [BROKER], brokersTruncated: false, context: at(now) });
      return [v.deposit.allowed, v.withdraw.allowed, v.lend.allowed];
    };
    expect(run(1000)).toEqual([true, true, false]);
    expect(run(1001)).toEqual([false, false, true]);
    expect(run(2000)).toEqual([false, true, false]);
  });
});

describe("vault accounting", () => {
  test("an unrealised loss lowers only the withdrawal share price", () => {
    const vault = describeVault({
      vault: { ...VAULT, AssetsTotal: "1000000", AssetsAvailable: "400000", LossUnrealized: "100000" },
      asset: XRP,
      shares: { outstanding: "1000000", scale: 0, domainId: null },
      brokers: [],
      brokersTruncated: false,
      context: at(CLOSE),
    });
    expect(vault.depositSharePrice).toBe(0.000001);
    expect(vault.withdrawalSharePrice).toBeCloseTo(0.0000009, 15);
    expect(vault.lossUnrealized).toBe("0.1");
  });

  test("an issued-currency vault counts in plain decimals and scales its shares", () => {
    // Shaped like devnet's USD vault 841FF9FE…807E (Scale 6), here with assets in it.
    const vault = describeVault({
      vault: { ...VAULT, Asset: { currency: "USD", issuer: USD.issuer }, AssetsTotal: "40.5", AssetsAvailable: "40.5", AssetsMaximum: "100" },
      asset: USD,
      shares: { outstanding: "40000000", scale: 6, domainId: null },
      brokers: [],
      brokersTruncated: false,
      context: at(851215652),
    });
    expect(vault).toMatchObject({ asset: `USD.${USD.issuer}`, assetsTotal: "40.5", sharesOutstanding: "40", assetsMaximum: "100", deposit: { allowed: true } });
    expect(vault.depositSharePrice).toBe(1.0125);
    expect(vault.deposit.reason).toContain("up to 59.5 USD more");
  });

  test("an empty vault stores no zero fields and still reads", () => {
    const { AssetsTotal: _t, AssetsAvailable: _a, ...empty } = VAULT;
    const vault = describeVault({ vault: empty, asset: XRP, shares: { outstanding: "0", scale: 0, domainId: null }, brokers: [], brokersTruncated: false, context: at(851215652) });
    expect(vault).toMatchObject({ assetsTotal: "0", assetsLent: "0", utilizationPercent: null, depositSharePrice: null, withdraw: { allowed: false, reason: "no shares outstanding" } });
  });

  test("a vault at its cap takes no deposit", () => {
    const vault = describeVault({ vault: { ...VAULT, AssetsMaximum: "20001357" }, asset: XRP, shares: { outstanding: "1", scale: 0, domainId: null }, brokers: [], brokersTruncated: false, context: at(851215652) });
    expect(vault.deposit).toEqual({ allowed: false, reason: "the vault is at its cap of 20.001357 XRP" });
  });
});

describe("broker cover", () => {
  const broker = (fields: Partial<Broker>) => describeBroker({ broker: { ...BROKER, CoverRateMinimum: 10000, ...fields }, vault: VAULT, asset: XRP, loans: [], loansTruncated: false, context: at(CLOSE) });

  test("the minimum is DebtTotal × CoverRateMinimum, rounded up to a whole drop", () => {
    expect(broker({ CoverAvailable: "833379" })).toMatchObject({ coverMinimum: "0.833379", coverMet: true, coverRateMinimumPercent: 10 });
    expect(broker({ CoverAvailable: "833378" }).coverMet).toBe(false);
    expect(broker({ DebtTotal: "8333791", CoverAvailable: "833379" })).toMatchObject({ coverMinimum: "0.83338", coverMet: false });
  });

  test("issued currencies round up to the vault's base scale, as LendingHelpers.cpp minimumBrokerCover", () => {
    const usd = (vault: Partial<Vault>) =>
      describeBroker({ broker: { ...BROKER, DebtTotal: "123.456789", CoverAvailable: "12.3456789", CoverRateMinimum: 10000 }, vault: { ...VAULT, ...vault }, asset: USD, loans: [], loansTruncated: false, context: at(CLOSE) });
    // AssetsTotal 1000.5 has exponent -12: finer than the product, which stays as it is.
    expect(usd({ AssetsTotal: "1000.5" })).toMatchObject({ debtTotal: "123.456789", coverMinimum: "12.3456789", coverMet: true });
    // 12345678901.5 has exponent -5.
    expect(usd({ AssetsTotal: "12345678901.5" })).toMatchObject({ coverMinimum: "12.34568", coverMet: false });
    // A FixedPrecision vault (LEVersion 2) rounds at -Scale whatever it holds.
    expect(usd({ LEVersion: 2, Scale: 2, AssetsTotal: "1000.5" })).toMatchObject({ coverMinimum: "12.35", coverMet: false });
  });

  test("absent fields are zero: no debt, no cover, no maximum", () => {
    const { DebtTotal: _d, CoverAvailable: _c, ...bare } = BROKER;
    expect(describeBroker({ broker: bare, vault: VAULT, asset: XRP, loans: [], loansTruncated: false, context: at(CLOSE) })).toMatchObject({ debtTotal: "0", coverAvailable: "0", coverMinimum: "0", coverMet: true, debtMaximum: null });
  });

  test("a long loan list is cut, counted and flagged", () => {
    const loans = Array.from({ length: MAX_LISTED_LOANS + 5 }, (_, i) => ({ ...LOAN, index: i.toString(16).padStart(64, "0") }));
    const view = describeBroker({ broker: { ...BROKER, OwnerCount: loans.length }, vault: VAULT, asset: XRP, loans, loansTruncated: false, context: at(CLOSE) });
    expect(view.loans).toHaveLength(MAX_LISTED_LOANS);
    expect(view).toMatchObject({ loanCount: MAX_LISTED_LOANS + 5, loansTruncated: true });
  });

  test("markers are followed up to the cap, then the rest is reported cut", async () => {
    let pages = 0;
    const node = fakeNode({
      objects: { [BROKER_ID]: BROKER, [VAULT_ID]: VAULT },
      extra: {
        account_objects: () => ({ account_objects: Array.from({ length: 200 }, (_, i) => ({ ...LOAN, index: (pages * 200 + i).toString(16).padStart(64, "0") })), marker: `page${++pages}` }),
      },
    });
    const view = await readLending({ network: "xrpl:devnet", id: BROKER_ID, client: node });
    expect(pages).toBe(MAX_OBJECTS / 200);
    expect(view.entry).toMatchObject({ kind: "broker", loanCount: MAX_OBJECTS, loansTruncated: true });
  });

  test("a vault whose owner has more brokers than are read says its list may be incomplete", async () => {
    const other = { ...BROKER, VaultID: "F".repeat(64) };
    const node = fakeNode({ objects: { [VAULT_ID]: VAULT }, extra: { account_objects: ({ marker }) => ({ account_objects: Array(200).fill(other), marker: `${marker ?? ""}+` }) } });
    const view = await readLending({ network: "xrpl:devnet", id: VAULT_ID, client: node });
    expect(view.entry).toMatchObject({ kind: "vault", brokers: [], brokersTruncated: true, lend: { allowed: true } });
  });
});

describe("loan status", () => {
  const due = 1_000_000;
  const loan = (fields: Partial<Loan> = {}): Loan => ({ ...LOAN, NextPaymentDueDate: due, PaymentInterval: 86400, GracePeriod: 3600, ...fields });
  const status = (now: number, strict = true, fields: Partial<Loan> = {}) => loanStatus({ loan: loan(fields), now, strict });

  test("with fixCleanup3_4_0 (devnet): the due instant is on time, late after it, defaultable after the grace period", () => {
    expect(status(due - 86400 - 1)).toBe("current");
    expect(status(due - 86400)).toBe("due");
    expect(status(due)).toBe("due");
    expect(status(due + 1)).toBe("late");
    expect(status(due + 3600)).toBe("late");
    expect(status(due + 3601)).toBe("defaultable");
  });

  test("before fixCleanup3_4_0 both boundaries are inclusive", () => {
    expect(status(due - 1, false)).toBe("due");
    expect(status(due, false)).toBe("late");
    expect(status(due + 3599, false)).toBe("late");
    expect(status(due + 3600, false)).toBe("defaultable");
  });

  test("closing a loan early: what it costs, against keeping to the schedule", () => {
    // Two loans of 10 XRP at 100% a year over 12 payments, made and closed on devnet on 2026-12-25. xrpld took 10001003
    // drops from the one without a close rate, 12050006 from the one at 20%, each a few seconds after this reading.
    const start = 851_502_640;
    const made = (fields: Partial<Loan>) => loan({ StartDate: start, NextPaymentDueDate: start + 2_592_000, PaymentInterval: 2_592_000, PaymentRemaining: 12, PeriodicPayment: "1342058.191120356727", InterestRate: 100_000, LoanServiceFee: "500", PrincipalOutstanding: "10000000", TotalValueOutstanding: "16104699", ...fields });
    const view = (fields: Partial<Loan>, now = start + 10) => describeLoan({ loan: made(fields), vaultId: VAULT_ID, asset: XRP, context: at(now) });
    const cheap = view({ ClosePaymentFee: "1000" });
    expect([cheap.scheduledLeft, cheap.lastDue]).toEqual(["16.110699", rippleTime(start + 12 * 2_592_000)]);
    expect(cheap.fullPayment).toEqual({ amount: "10.001004", saves: "6.109695", loanPayAmount: "10001289", flag: 131072 });
    expect(view({ ClosePaymentFee: "50000", CloseInterestRate: 20_000 }).fullPayment).toMatchObject({ amount: "12.050004", saves: "4.060695" });
    // A close rate can make leaving dearer than staying.
    expect(view({ CloseInterestRate: 80_000 }).fullPayment!.saves).toBe("-1.889305");
    // Both the model's text and the panel say which way it goes.
    const told = (entry: ReturnType<typeof view>) => {
      const shown: Parameters<typeof formatLending>[0] = { network: "xrpl:devnet", rpc: "", ledgerIndex: LEDGER, closeTime: rippleTime(CLOSE)!, amendments: [], entry };
      return [formatLending(shown), renderLending({ theme: plain, width: 100, view: shown }).join("\n")];
    };
    const [saving, savingPanel] = told(cheap);
    expect(saving).toContain("6.109695 less than keeping to the schedule");
    expect(savingPanel).toContain("saves 6.109695");
    const [dearer, dearerPanel] = told(view({ CloseInterestRate: 80_000 }));
    expect(dearer).toContain("1.889305 more than keeping to the schedule");
    expect(dearerPanel).toContain("costs 1.889305 more");
    // Impairment is no status of its own, so it stands beside the status.
    const impaired = told(view({ Flags: 0x0002_0000 }, start + 2_592_001));
    expect(impaired[0]).toContain("Status late (impaired)");
    expect(impaired[1]).toContain("impaired");
    expect(saving + savingPanel!).not.toContain("impaired");
    // Paid ahead, nothing has accrued since the last due date paid.
    expect(view({ PreviousPaymentDueDate: start + 2_592_000 }).fullPayment!.amount).toBe("10");
    expect(view({ PaymentRemaining: 1 }).fullPayment).toBeNull();
    expect(view({}, start + 2_592_001).fullPayment).toBeNull();
  });

  test("flags and an empty schedule", () => {
    expect(status(due + 1, true, { Flags: 0x0002_0000 })).toBe("late");
    expect(status(due + 99999, true, { Flags: 0x0001_0000 })).toBe("defaulted");
    // A paid loan stores no zero PaymentRemaining, NextPaymentDueDate or outstanding amounts.
    const { PaymentRemaining: _p, NextPaymentDueDate: _n, PrincipalOutstanding: _o, TotalValueOutstanding: _v, ...paid } = LOAN;
    expect(loanStatus({ loan: paid, now: due, strict: true })).toBe("paid");
    expect(describeLoan({ loan: paid, vaultId: VAULT_ID, asset: XRP, context: at(due) })).toMatchObject({ status: "paid", nextDue: null, payFlag: null, paymentAmount: "0", principalOutstanding: "0", fullPaymentAllowed: false });
  });

  test("the LoanPay flag follows the status", () => {
    const view = (now: number, fields: Partial<Loan> = {}) => describeLoan({ loan: loan(fields), vaultId: VAULT_ID, asset: XRP, context: at(now) });
    expect(view(due).payFlag).toEqual({ name: "none", value: 0 });
    const late = view(due + 3601, { LatePaymentFee: "1000", LateInterestRate: 50000 });
    expect(late).toMatchObject({ status: "defaultable", payFlag: { name: "tfLoanLatePayment", value: 0x0004_0000 }, fullPaymentAllowed: false, overpaymentAllowed: false });
    // 1.66759 + 0.001 late fee + ⌈3333790 drops × 50% × 3601 s / year = 190.3⌉.
    expect(late).toMatchObject({ latePaymentEstimate: 1.668781, loanPayAmount: "1668781" });
    expect(view(due, { Flags: 0x0004_0000 }).overpaymentAllowed).toBe(true);
    expect(view(due, { PaymentRemaining: 1 }).fullPaymentAllowed).toBe(false);
    expect(view(due, { Flags: 0x0001_0000 }).payFlag).toBeNull();
  });
});

describe("amounts", () => {
  test("the least payment rounds the periodic payment up at LoanScale and adds the service fee", () => {
    expect(paymentAmount({ loan: LOAN, asset: XRP })).toBe("1667590");
    expect(paymentAmount({ loan: { ...LOAN, PeriodicPayment: "12.3450001", LoanServiceFee: "0.5", LoanScale: -4, TotalValueOutstanding: "100" }, asset: USD })).toBe("12.8451");
    // xrpld makes the last payment exactly what is left.
    expect(paymentAmount({ loan: { ...LOAN, PaymentRemaining: 1, TotalValueOutstanding: "1667000" }, asset: XRP })).toBe("1667010");
    expect(paymentAmount({ loan: { ...LOAN, TotalValueOutstanding: "1667500" }, asset: XRP })).toBe("1667510");
  });

  test("a large issued loan's late interest rounds up at its LoanScale, so the amount still encodes", () => {
    const due = LOAN.NextPaymentDueDate!;
    const loan = { ...LOAN, PrincipalOutstanding: "1000000000000", TotalValueOutstanding: "2000000000000", PeriodicPayment: "1000.5", LoanServiceFee: "0", LoanScale: -3, LateInterestRate: 50000 };
    // 1000.5 + ⌈1e12 × 50% × 3601 s / year = 57093480.4667…⌉ at 10^-3.
    expect(describeLoan({ loan, vaultId: VAULT_ID, asset: USD, context: at(due + 3601) }).loanPayAmount).toEqual({ currency: "USD", issuer: USD.issuer, value: "57094480.967" });
  });

  test("native amounts are drops, issued ones plain decimals, fractions of a drop kept exactly", () => {
    expect(amountIn({ value: "20001357", asset: XRP })).toBe("20.001357");
    expect(amountIn({ value: "1667579.992065472064", asset: XRP })).toBe("1.667579992065472064");
    expect(amountIn({ value: "20001357", asset: USD })).toBe("20001357");
    expect(amountIn({ value: "1667579.992", asset: { kind: "mpt", id: SHARE_MPT, scale: 3 } })).toBe("1667.579992");
    expect(amountIn({ value: undefined, asset: USD })).toBe("0");
  });
});

// A shortened account built from real shapes: devnet's lender and borrower, and mainnet's XRP/RLUSD AMM as captured
// 2026-12-22 at ledger 109151183.
const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD_HEX = "524C555344000000000000000000000000000000";
const AMM_ACCOUNT = "rhWTXC2m2gGGA9WozUaoMm6kLAVPb1tcS3";
const LP_CURRENCY = "03B245BE580EC4F4386A751C084489EC4B514A2F";
const offer = (index: string, gets: unknown, pays: unknown, extra: object = {}) => ({ LedgerEntryType: "Offer", index, Sequence: Number.parseInt(index, 16), TakerGets: gets, TakerPays: pays, Flags: 0, ...extra });

function positionsNode({ lines = [] as object[], lineMarker = false, frozen = false, loan = LOAN, vault = VAULT, vaults = [VAULT], issuances = {} as Record<string, unknown>, calls = [] as Call[] } = {}) {
  return fakeNode({
    calls,
    objects: { ...issuances, [VAULT_ID]: vault, [BROKER_ID]: BROKER, "4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A651": { LedgerEntryType: "FeeSettings", BaseFee: "a", ReserveBase: 1000000, ReserveIncrement: 200000 } },
    owned: {
      [`${LENDER}/offer`]: [
        offer("1", "2000000", { currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value: "1.5" }, { Expiration: CLOSE - 1 }),
        offer("2", "9000000", { currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value: "6" }, { Flags: 0x0002_0000 }),
        offer("3", { currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value: "10" }, "1000000"),
        offer("4", { currency: "USD", issuer: LENDER, value: "10" }, "1000000"),
      ],
      [`${LENDER}/mptoken`]: [{ LedgerEntryType: "MPToken", MPTokenIssuanceID: SHARE_MPT, MPTAmount: "10000000" }],
      [`${LENDER}/vault`]: vaults,
      [`${LENDER}/loan_broker`]: [BROKER],
      [`${LENDER}/loan`]: [loan],
    },
    extra: {
      account_info: (p) =>
        p.account === VAULT_ACCOUNT ? { account_data: { Account: VAULT_ACCOUNT, Balance: "11667567", VaultID: VAULT_ID } } : { account_data: { Account: LENDER, Balance: "10000000", OwnerCount: 5 } },
      account_lines: ({ marker }) => ({ lines: [{ account: RLUSD_ISSUER, currency: RLUSD_HEX, balance: "4", freeze_peer: frozen }, { account: AMM_ACCOUNT, currency: LP_CURRENCY, balance: "15392582.68416744" }, ...lines], ...(lineMarker ? { marker: `${marker ?? ""}+` } : {}) }),
      amm_info: () => ({
        amm: {
          account: AMM_ACCOUNT,
          amount: "2119697209599",
          amount2: { currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value: "1595646.391010874" },
          lp_token: { currency: LP_CURRENCY, issuer: AMM_ACCOUNT, value: "1539258268.416744" },
          trading_fee: 315,
        },
      }),
    },
  });
}

describe("xrpl_positions", () => {
  test("offers with funding against the spendable balance, LP tokens, vault shares, what it owns and borrows", async () => {
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode() });
    expect(view).toMatchObject({ account: LENDER, ledgerIndex: LEDGER, truncated: [] });
    // 10 XRP balance - (1 + 5 × 0.2) reserve = 8 XRP spendable; 4 RLUSD on the line; USD it issues itself.
    expect(view.offers.map((o) => [o.sequence, o.tfSell, o.funded, o.expired])).toEqual([
      [1, false, "funded", true],
      [2, true, "partly", false],
      [3, false, "partly", false],
      [4, false, "funded", false],
    ]);
    expect(view.offers[0]).toMatchObject({ gives: { asset: "XRP", value: "2" }, wants: { assetName: "RLUSD", value: "1.5" }, price: 0.75 });
    expect(view.lpTokens).toHaveLength(1);
    expect(view.lpTokens[0]!.poolSharePercent).toBeCloseTo(1, 9);
    expect(view.lpTokens[0]!.tradingFeePercent).toBe(0.315);
    expect(view.lpTokens[0]!.redeemable!.map((r) => [r.asset, Math.round(r.value * 100) / 100])).toEqual([
      ["XRP", 21196.97],
      [`RLUSD.${RLUSD_ISSUER}`, 15956.46],
    ]);
    expect(view.vaultShares).toEqual([{ vaultId: VAULT_ID, shareMptId: SHARE_MPT, shares: "10000000", asset: "XRP", assetName: "XRP", valueEstimate: expect.closeTo(10.0006785, 9), phase: "investment" }]);
    expect(view.vaultsOwned).toEqual([{ id: VAULT_ID, asset: "XRP", assetName: "XRP", assetsTotal: "20.001357", assetsAvailable: "11.667567", phase: "investment" }]);
    expect(view.brokersOwned).toMatchObject([{ id: BROKER_ID, debtTotal: "8.33379", coverMet: true, loanCount: 2 }]);
    expect(view.loans).toEqual([{ id: LOAN_ID, brokerId: BROKER_ID, asset: "XRP", assetName: "XRP", principalOutstanding: "3.33379", paymentAmount: "1.66759", latePaymentEstimate: null, payFlag: { name: "none", value: 0 }, nextDue: "2026-12-24T00:47:51Z", status: "current" }]);
    expect(formatPositions(view)).toContain("pay 1.66759 XRP");
    expect(formatPositions(view)).toContain("#2: gives 9 XRP, wants 6 RLUSD (0.66666667 RLUSD per XRP), tfSell, partly");
    expect(formatPositions(view)).toContain("#1: gives 2 XRP, wants 1.5 RLUSD (0.75 RLUSD per XRP), funded");
    const theme = plain;
    const panel = renderPositions({ theme, width: 200, view }).join("\n");
    expect(panel).toMatch(/9 XRP → 6 RLUSD tfSell /);
    expect(panel.match(/tfSell/g)).toHaveLength(1);
    expect(panel).not.toMatch(/\b(buy|sell)\b|買い|売り/);
  });

  test("an LP token line at 0 or below is no holding", async () => {
    const lines = [
      { account: "rhWTXC2m2gGGA9WozUaoMm6kLAVPb1tcS3", currency: "0300000000000000000000000000000000000001", balance: "0" },
      { account: "rhWTXC2m2gGGA9WozUaoMm6kLAVPb1tcS3", currency: "0300000000000000000000000000000000000002", balance: "-55" },
    ];
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ lines }) });
    expect(view.lpTokens.map((l) => l.currency)).toEqual([LP_CURRENCY]);
  });

  test("a trust line its issuer froze funds no offer", async () => {
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ frozen: true }) });
    expect(view.offers.map((o) => [o.sequence, o.funded])).toEqual([
      [1, "funded"],
      [2, "partly"],
      [3, "unfunded"],
      [4, "funded"],
    ]);
  });

  test("a late loan shows what a late payment takes, not the regular one", async () => {
    const loan = { ...LOAN, NextPaymentDueDate: CLOSE - 1000, LatePaymentFee: "1000", LateInterestRate: 50000 };
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ loan }) });
    expect(view.loans).toMatchObject([{ status: "late", latePaymentEstimate: 1.668643, payFlag: { name: "tfLoanLatePayment", value: 0x0004_0000 } }]);
    expect(formatPositions(view)).toContain("pay about 1.668643 XRP or more with tfLoanLatePayment (262144)");
    expect(formatPositions(view)).not.toContain("pay 1.66759");
    const theme = plain;
    expect(renderPositions({ theme, width: 200, view }).join("\n")).toContain("≈ 1.66864 XRP+ · tfLoanLatePayment");
  });

  test("MPT vaults, brokers and loans count in whole units, each issuance asked once and at most ten", async () => {
    const id = (i: number) => i.toString(16).toUpperCase().padStart(48, "0");
    const vault = { ...VAULT, Asset: { mpt_issuance_id: id(1) } };
    const others = Array.from({ length: 11 }, (_, i) => ({ ...VAULT, index: i.toString(16).padStart(64, "0"), Asset: { mpt_issuance_id: id(i + 1) } }));
    const issuances = Object.fromEntries(others.map((v) => [v.Asset.mpt_issuance_id, { LedgerEntryType: "MPTokenIssuance", AssetScale: 2 }]));
    const calls: Call[] = [];
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ vault, vaults: [vault, ...others], issuances, calls }) });
    expect(view.vaultsOwned).toHaveLength(11);
    expect(view.vaultsOwned[0]).toMatchObject({ asset: id(1), assetsTotal: "200013.57" });
    expect(view.vaultShares[0]!.valueEstimate).toBeCloseTo(100006.785, 6);
    expect(view.brokersOwned).toMatchObject([{ debtTotal: "83337.9" }]);
    expect(view.loans).toMatchObject([{ principalOutstanding: "33337.9", paymentAmount: "16675.9" }]);
    expect(calls.filter((c) => c.params.mpt_issuance)).toHaveLength(10);
    expect(view.truncated).toEqual(["vaults owned: 11 of 12 listed, those of 10 of 11 MPTs"]);
  });

  test("cut lists are reported, and an unknown line balance leaves funding unknown", async () => {
    const view = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ lineMarker: true }) });
    expect(view.truncated).toContain(`trust lines: only the first ${MAX_OBJECTS} were read`);
    const lp = Array.from({ length: 12 }, (_, i) => ({ account: AMM_ACCOUNT, currency: `03${i.toString(16).padStart(38, "0")}`, balance: "1" }));
    const many = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode({ lines: lp }) });
    expect(many.lpTokens).toHaveLength(13);
    expect(many.lpTokens.filter((l) => l.redeemable === null)).toHaveLength(3);
    expect(many.truncated).toContain("LP tokens: pools read for 10 of 13");
  });

  test("on a network without vaults it does not ask for vault objects", async () => {
    const calls: Call[] = [];
    const node = fakeNode({ featureAnswer: MAINNET_FEATURES, calls, extra: { account_info: () => ({ account_data: { Balance: "1000000" } }), account_lines: () => ({ lines: [] }) } });
    const view = await readPositions({ network: "xrpl:mainnet", account: LENDER, client: node });
    expect(calls.filter((c) => c.method === "account_objects").map((c) => c.params.type)).toEqual(["offer"]);
    expect(formatPositions(view)).toContain("Vault shares: none");
  });

  test("without an account it says what it needs", async () => {
    await expect(readPositions({ network: "xrpl:devnet", account: undefined, client: positionsNode() })).rejects.toThrow("needs an account");
    await expect(readPositions({ network: "xrpl:devnet", account: "rNotAnAddress", client: positionsNode() })).rejects.toThrow("Not a classic address");
  });
});

describe("panels", () => {

  test("every panel fits 80 and 120 columns in at most 24 lines and keeps the source line", async () => {
    const views = await Promise.all([undefined, VAULT_ID, BROKER_ID, LOAN_ID].map((id) => readLending({ network: "xrpl:devnet", id, client: devnetNode() })));
    const positions = await readPositions({ network: "xrpl:devnet", account: LENDER, client: positionsNode() });
    for (const width of [80, 120])
      for (const theme of [plain, ansi]) {
        const panels = [...views.map((view) => renderLending({ theme, width, view })), renderPositions({ theme, width, view: positions })];
        for (const lines of panels) {
          expect(lines.length).toBeLessThanOrEqual(24);
          expect(Math.max(...lines.map(visibleWidth))).toBeLessThanOrEqual(width);
          expect(Bun.stripANSI(lines[0]!)).toMatch(/^╭─ ◆ xrpl:devnet  .* ledger 703,098 ─╮$/);
          expect(lines.at(-1)).toContain("s.devnet.rippletest.net:51234 · 20");
        }
      }
    expect(renderLending({ theme: plain, width: 120, view: views[3]! }).join("\n")).toContain("1.66759 XRP · no flag");
  });
});

test("the panel says vaults cannot exist only when their own amendment is off", () => {
  const view = (enabled: [boolean, boolean, boolean]) =>
    ({ network: "xrpl:mainnet", rpc: "https://node.example", ledgerIndex: 1, closeTime: "2026-12-22T00:00:00Z", entry: null, amendments: ["SingleAssetVault", "LendingProtocol", "LendingProtocolV1_1"].map((name, i) => ({ name, enabled: enabled[i] })) }) as never;
  const theme = plain;
  const text = (enabled: [boolean, boolean, boolean]) => renderLending({ theme, width: 120, view: view(enabled) }).join("\n");
  expect(text([true, true, false])).toContain("Give a vault");
  expect(text([false, false, false])).toContain("no vault or loan can exist yet");
  expect(text([true, false, false])).toContain("Give a vault");
  expect(text([false, true, true])).toContain("no vault or loan can exist yet");
});


describe.skipIf(!live)("live", () => {
  /** The first object of a type in devnet's state, paging ledger_data a little; devnet is reset now and then. */
  async function findOnDevnet(type: string): Promise<string | undefined> {
    const { createRpcClient } = await import("xrp-dev/client");
    const client = createRpcClient({ url: NETWORK_PRESETS["xrpl:devnet"].rpc });
    let marker: unknown;
    for (let page = 0; page < 20; page++) {
      const answer = (await client.request("ledger_data", { type, ledger_index: "validated", limit: 200, ...(marker ? { marker } : {}) })) as { state: { index: string }[]; marker?: unknown };
      if (answer.state[0]) return answer.state[0].index;
      marker = answer.marker;
      if (!marker) return undefined;
    }
    return undefined;
  }

  async function devnetObject(id: string, type: string): Promise<string | undefined> {
    const view = await readLending({ network: "xrpl:devnet", id });
    if (view.entry?.kind !== "absent") return id;
    console.warn(`devnet no longer has ${type} ${id} (reset?); looking for another`);
    return findOnDevnet(type);
  }

  test("devnet: the lending amendments are on and a vault, broker and loan read", async () => {
    let read = 0;
    for (const [id, type, kind] of [
      [VAULT_ID, "vault", "vault"],
      [BROKER_ID, "loan_broker", "broker"],
      [LOAN_ID, "loan", "loan"],
    ] as const) {
      const found = await devnetObject(id, type);
      if (!found) {
        console.warn(`skipped: devnet has no ${type} now`);
        continue;
      }
      const view = await readLending({ network: "xrpl:devnet", id: found });
      expect(view.amendments.every((a) => a.enabled)).toBe(true);
      expect(view.entry?.kind).toBe(kind);
      read++;
      console.log(formatLending(view));
    }
    // A reset devnet may lack some of them, but reading none would test nothing.
    expect(read).toBeGreaterThan(0);
  }, 60_000);

  test("devnet: a vault owner's positions list the vault", async () => {
    const found = await devnetObject(VAULT_ID, "vault");
    if (!found) throw new Error("devnet has no vault to read");
    const { entry } = await readLending({ network: "xrpl:devnet", id: found });
    if (entry?.kind !== "vault") throw new Error(`not a vault: ${entry?.kind}`);
    const view = await readPositions({ network: "xrpl:devnet", account: entry.owner });
    expect(view.vaultsOwned.length).toBeGreaterThan(0);
    console.log(formatPositions(view));
  }, 60_000);

  test("mainnet: an id from devnet is absent, and an account's positions read", async () => {
    for (const network of ["xrpl:mainnet", "xahau:mainnet"] as Network[]) {
      const view = await readLending({ network, id: VAULT_ID });
      expect(view.entry?.kind).toBe("absent");
      expect(view.amendments.every((a) => typeof a.enabled === "boolean")).toBe(true);
    }
    // The XRP/RLUSD AMM's auction slot holder at capture; it holds LP tokens and trust lines.
    const positions = await readPositions({ network: "xrpl:mainnet", account: "r4uKh2rHuarMZdAgSBYqqicX7MxPBegttw" });
    expect(positions.vaultShares).toEqual([]);
    console.log(formatPositions(positions));
  }, 60_000);
});
