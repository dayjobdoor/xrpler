import { arr, bool, compile, int, lit, nullable, num, obj, oneOf, opt, type Static, str, union, unknown, type Validator } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { isNodeError, type Network, NETWORKS } from "../wallet/ledger.ts";
import { decimalAdd, decimalCeil, decimalCompare, decimalDiv, decimalMul, decimalShift, decimalSub, decimalTenthBips } from "../decimal.ts";
import { accountObjects, ask, type Context, isEnabled, openContext, rippleTime } from "../ledger/read.ts";
import { assetId, assetName, readAsset, type ScaledAsset } from "./asset.ts";
import { paymentFactor, periodicRate, SECONDS_PER_YEAR } from "./loan-math.ts";
import { readAssetScale } from "./metadata.ts";

// Single Asset Vaults (XLS-65) and the Lending Protocol (XLS-66) as one reader. Field rules follow the specs with the
// LendingProtocolV1_1 patches (65.4.4 closed-ended vault, 66.4.1 cash-basis loans, 66.4.2 closed-ended loan gates);
// where they differ from what devnet answers, devnet and xrpld 3.5.0's source win and the spot says so.

export const LENDING_AMENDMENTS = ["SingleAssetVault", "LendingProtocol", "LendingProtocolV1_1"] as const;

/**
 * A NUMBER field of a Vault, LoanBroker or Loan in whole units. The ledger counts the native asset in drops and an MPT in
 * its smallest unit, with fractions of them in computed values such as PeriodicPayment; an issued currency is whole already.
 */
export function amountIn({ value, asset }: { value: string | undefined; asset: ScaledAsset }): string {
  if (value === undefined) return "0";
  return decimalShift(value, asset.kind === "issued" ? 0 : asset.kind === "native" ? 6 : asset.scale);
}

const percent = (tenthBips: number | undefined): number => (tenthBips ?? 0) / 1000;

const hex64 = str({ pattern: "^[0-9A-Fa-f]{64}$" });
const number = str({ pattern: "^-?[0-9.]+(e[+-]?[0-9]+)?$" });

export const VaultNode = compile(
  obj(
    {
      LedgerEntryType: lit("Vault"),
      index: hex64,
      Account: str(),
      Owner: str(),
      Asset: unknown(),
      Flags: opt(int()),
      AssetsTotal: opt(number),
      AssetsAvailable: opt(number),
      LossUnrealized: opt(number),
      AssetsMaximum: opt(number),
      ShareMPTID: str(),
      VaultKind: opt(int()),
      SubscriptionDate: opt(int()),
      RedemptionDate: opt(int()),
      LEVersion: opt(int()),
      Scale: opt(int()),
    },
    { open: true },
  ),
);

const Shares = obj({ OutstandingAmount: opt(number), AssetScale: opt(int()), DomainID: opt(str()) }, { open: true });
export const VaultInfo = compile(obj({ vault: obj({ shares: opt(Shares) }, { open: true }) }, { open: true }));

export const BrokerNode = compile(
  obj(
    {
      LedgerEntryType: lit("LoanBroker"),
      index: hex64,
      Account: str(),
      Owner: str(),
      VaultID: hex64,
      DebtTotal: opt(number),
      DebtMaximum: opt(number),
      CoverAvailable: opt(number),
      CoverRateMinimum: opt(int()),
      CoverRateLiquidation: opt(int()),
      ManagementFeeRate: opt(int()),
      OwnerCount: opt(int()),
    },
    { open: true },
  ),
);

export const LoanNode = compile(
  obj(
    {
      LedgerEntryType: lit("Loan"),
      index: hex64,
      Borrower: str(),
      LoanBrokerID: hex64,
      LoanSequence: opt(int()),
      Flags: opt(int()),
      PrincipalOutstanding: opt(number),
      TotalValueOutstanding: opt(number),
      ManagementFeeOutstanding: opt(number),
      PeriodicPayment: opt(number),
      LoanServiceFee: opt(number),
      LatePaymentFee: opt(number),
      ClosePaymentFee: opt(number),
      InterestRate: opt(int()),
      LateInterestRate: opt(int()),
      CloseInterestRate: opt(int()),
      OverpaymentInterestRate: opt(int()),
      PaymentInterval: opt(int()),
      GracePeriod: opt(int()),
      StartDate: opt(int()),
      NextPaymentDueDate: opt(int()),
      PreviousPaymentDueDate: opt(int()),
      PaymentRemaining: opt(int()),
      LoanScale: opt(int()),
    },
    { open: true },
  ),
);

type Node<V> = V extends Validator<infer T> ? T : never;
export type Vault = Node<typeof VaultNode>;
export type Broker = Node<typeof BrokerNode>;
export type Loan = Node<typeof LoanNode>;

const Entry = compile(obj({ node: obj({ LedgerEntryType: str() }, { open: true }) }, { open: true }));

/** Any ledger object by id in the context's ledger; undefined when it is not there. */
async function readEntry({ context, id }: { context: Context; id: string }): Promise<{ type: string; node: unknown } | undefined> {
  try {
    const answer = await ask({ context, method: "ledger_entry", params: { index: id, ledger_index: context.ledgerIndex }, schema: Entry });
    return { type: answer.node.LedgerEntryType, node: answer.node };
  } catch (error) {
    if (isNodeError(error, "entryNotFound")) return undefined;
    throw error;
  }
}

/** A ledger object that must be there and of this type (a broker's vault, a loan's broker). */
export async function readRequired<T>({ context, id, schema, type }: { context: Context; id: string; schema: Validator<T>; type: string }): Promise<T> {
  const entry = await readEntry({ context, id });
  const answer = schema.validate(entry?.node);
  if (!answer.ok) throw new Error(`${type} ${id} is ${entry ? `a ${entry.type} the reader cannot read` : "not"} in ledger ${context.ledgerIndex} on ${context.network}`);
  return answer.value;
}

/** The vault's asset, an MPT's scale read from its issuance (once per context). */
export async function vaultAsset({ vault, context }: { vault: Vault; context: Context }): Promise<ScaledAsset> {
  const asset = readAsset({ json: vault.Asset, network: context.network });
  if (!asset) throw new Error(`Vault ${vault.index} holds an asset the reader does not know: ${JSON.stringify(vault.Asset)}`);
  if (asset.kind !== "mpt") return asset;
  let scale = context.scales.get(asset.id);
  if (!scale) {
    scale = readAssetScale({ id: asset.id, ledgerIndex: context.ledgerIndex, request: (method, params) => context.client.request(method, params, { signal: context.signal }) });
    context.scales.set(asset.id, scale);
  }
  return { ...asset, scale: await scale };
}

// ---------------------------------------------------------------------------------------------------------------------
// Derived state.

export const PHASES = ["none", "subscription", "investment", "redemption"] as const;
export type Phase = (typeof PHASES)[number];

/** XLS-65.4.4 §3.1.2: Subscription includes SubscriptionDate, Redemption includes RedemptionDate; a kind other than 1 has no phase. */
export function vaultPhase({ vault, now }: { vault: Pick<Vault, "VaultKind" | "SubscriptionDate" | "RedemptionDate">; now: number }): Phase {
  if (vault.VaultKind !== 1 || vault.SubscriptionDate === undefined || vault.RedemptionDate === undefined) return "none";
  if (now <= vault.SubscriptionDate) return "subscription";
  return now >= vault.RedemptionDate ? "redemption" : "investment";
}

/** Assets per share as a double, in display units of both. */
// ponytail: a double, about 15 significant digits; a price for reading, not for computing a withdrawal.
export function sharePrice({ assets, shares, asset, shareScale }: { assets: string; shares: string; asset: ScaledAsset; shareScale: number }): number | null {
  const outstanding = Number(shares) / 10 ** shareScale;
  return outstanding > 0 ? Number(amountIn({ value: assets, asset })) / outstanding : null;
}

/** XLS-66.4.2 §3.1: a closed-ended vault's loans must make their last payment this long before RedemptionDate. */
const LOAN_REDEMPTION_BUFFER = 60;

const LSF_VAULT_PRIVATE = 0x0001_0000;
const LSF_LOAN_DEFAULT = 0x0001_0000;
const LSF_LOAN_IMPAIRED = 0x0002_0000;
const LSF_LOAN_OVERPAYMENT = 0x0004_0000;
const TF_LOAN_LATE_PAYMENT = 0x0004_0000;
const TF_LOAN_FULL_PAYMENT = 0x0002_0000;
/** How long after the ledger read an Amount for closing a loan still covers the interest that has accrued. */
const FULL_PAYMENT_SECONDS = 900;

export const LOAN_STATUSES = ["current", "due", "late", "defaultable", "defaulted", "paid"] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/**
 * Where a loan stands at `now`. `strict` is fixCleanup3_4_0: with it a payment exactly at NextPaymentDueDate is still on
 * time and a default needs now > due + grace; before it both boundaries are inclusive (xrpld isPaymentLate, LoanManage).
 * An impaired loan is always late or worse, so impairment is a flag of its own: xrpld refuses it before the due date, or
 * without the fix moves the due date to now (LoanManage), and any payment clears it (LoanPay).
 * "current" is paid ahead: the period the next payment belongs to has not started (now < NextPaymentDueDate - PaymentInterval).
 */
export function loanStatus({ loan, now, strict }: { loan: Loan; now: number; strict: boolean }): LoanStatus {
  const flags = loan.Flags ?? 0;
  if (flags & LSF_LOAN_DEFAULT) return "defaulted";
  if (!loan.PaymentRemaining) return "paid";
  const due = loan.NextPaymentDueDate ?? 0;
  const past = (time: number) => (strict ? now > time : now >= time);
  if (past(due + (loan.GracePeriod ?? 0))) return "defaultable";
  if (past(due)) return "late";
  return now >= due - (loan.PaymentInterval ?? 0) ? "due" : "current";
}

/**
 * An Amount that covers the next regular LoanPay, in ledger units: PeriodicPayment rounded up at LoanScale plus the
 * service fee. The ledger takes what is due by its own rounding, seen to be one unit less on devnet, not more. xrpld (LendingHelpers computePaymentComponents) makes the last payment, or any where TotalValueOutstanding is not
 * above the rounded payment, exactly TotalValueOutstanding; the spec's table leaves that out.
 */
export function paymentAmount({ loan, asset }: { loan: Loan; asset: ScaledAsset }): string {
  // XLS-66 §3.2.2: LoanScale is 0 for XRP and MPTs, whose amounts are whole.
  const rounded = decimalCeil(loan.PeriodicPayment ?? "0", asset.kind === "issued" ? (loan.LoanScale ?? 0) : 0);
  const total = loan.TotalValueOutstanding ?? "0";
  const payment = loan.PaymentRemaining === 1 || decimalCompare(total, rounded) <= 0 ? total : rounded;
  return decimalAdd(payment, loan.LoanServiceFee ?? "0");
}

/**
 * A late LoanPay's least amount at `now`, in ledger units: the regular payment, LatePaymentFee and late interest
 * (PrincipalOutstanding × LateInterestRate × seconds overdue / year, XLS-66 eq. 16), which grows every second. Interest is
 * rounded up to a whole drop or MPT unit, which cannot be split, and for an issued currency at LoanScale as xrpld does,
 * but no finer than 6 decimals.
 */
function latePaymentAmount({ loan, asset, now }: { loan: Loan; asset: ScaledAsset; now: number }): string {
  const overdue = Math.max(0, now - (loan.NextPaymentDueDate ?? 0));
  const interest = decimalDiv(decimalMul(decimalTenthBips(loan.PrincipalOutstanding ?? "0", loan.LateInterestRate ?? 0), String(overdue)), String(SECONDS_PER_YEAR), 15);
  return decimalAdd(decimalAdd(paymentAmount({ loan, asset }), loan.LatePaymentFee ?? "0"), decimalCeil(interest, asset.kind === "issued" ? Math.max(-6, loan.LoanScale ?? 0) : 0));
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer, as tools return it and panels draw it.

const Possible = obj({ allowed: bool(), reason: str() });
/**
 * What closing the loan `at` a time takes, in ledger units (xrpld computeFullPayment): the principal, ClosePaymentFee, and
 * on the principal the schedule stands at, interest since the last due date paid and CloseInterestRate. Rounded up, so
 * never less than the ledger asks.
 */
function fullPaymentAmount({ loan, asset, at }: { loan: Loan; asset: ScaledAsset; at: number }): string {
  const scale = asset.kind === "issued" ? (loan.LoanScale ?? 0) : 0;
  const interval = loan.PaymentInterval ?? 0;
  const rate = periodicRate({ rate: loan.InterestRate ?? 0, interval });
  const scheduled = Number(loan.PeriodicPayment ?? 0) / paymentFactor({ rate, count: loan.PaymentRemaining ?? 1 });
  // Paid ahead, the last due date paid is still to come and nothing has accrued.
  const elapsed = Math.max(0, at - Math.max(loan.PreviousPaymentDueDate ?? 0, loan.StartDate ?? 0));
  const interest = (interval ? (scheduled * rate * elapsed) / interval : 0) + (scheduled * (loan.CloseInterestRate ?? 0)) / 100_000;
  const fee = decimalCeil(loan.ClosePaymentFee ?? "0", scale);
  return decimalAdd(decimalAdd(loan.PrincipalOutstanding ?? "0", fee), decimalCeil(decimalShift(interest.toPrecision(15), 0), scale));
}

export const PayFlag = nullable(obj({ name: oneOf(["none", "tfLoanLatePayment"]), value: int() }, { description: "LoanPay's flag for the next payment; null when nothing can be paid" }));
const LoanSummary = obj({ id: str(), borrower: str(), principalOutstanding: str(), nextDue: nullable(str()), status: oneOf(LOAN_STATUSES) });

const VaultView = obj({
  kind: lit("vault"),
  id: str(),
  asset: str({ description: "As xrpl_* tools take it: XRP, CODE.rIssuer or an MPT issuance id" }),
  assetName: str(),
  owner: str(),
  pseudoAccount: str({ description: "The vault's own account, which holds the assets and issues the shares" }),
  vaultKind: oneOf(["open-ended", "closed-ended"]),
  phase: oneOf(PHASES, { description: "Measured on the validated ledger's close time; none for open-ended vaults" }),
  subscriptionDate: nullable(str({ description: "ISO; deposits close after it" })),
  redemptionDate: nullable(str({ description: "ISO; withdrawals reopen at it" })),
  accounting: oneOf(["legacy", "cash-basis"], { description: "cash-basis (LEVersion 1): loan interest counts in assetsTotal only once paid" }),
  assetsTotal: str(),
  assetsAvailable: str(),
  assetsLent: str({ description: "assetsTotal - assetsAvailable" }),
  lossUnrealized: str(),
  utilizationPercent: nullable(num()),
  assetsMaximum: nullable(str({ description: "Deposit cap; null for none" })),
  shareMptId: str(),
  sharesOutstanding: str(),
  depositSharePrice: nullable(num({ description: "Asset per share a deposit pays: assetsTotal / shares" })),
  withdrawalSharePrice: nullable(num({ description: "Asset per share a withdrawal gets: (assetsTotal - lossUnrealized) / shares" })),
  private: bool(),
  domainId: nullable(str()),
  brokers: arr(obj({ id: str(), debtTotal: str(), coverAvailable: str() })),
  brokersTruncated: bool(),
  deposit: Possible,
  withdraw: Possible,
  lend: Possible,
  lendMaturityBy: nullable(str({ description: "ISO; a new loan's last payment must fall on or before it" })),
});

const BrokerView = obj({
  kind: lit("broker"),
  id: str(),
  owner: str(),
  pseudoAccount: str({ description: "The broker's own account; its loans are listed under it" }),
  vaultId: str(),
  asset: str(),
  assetName: str(),
  debtTotal: str(),
  debtMaximum: nullable(str({ description: "null for no limit" })),
  coverAvailable: str(),
  coverMinimum: str({ description: "debtTotal × coverRateMinimum, rounded up" }),
  coverMet: bool(),
  coverRateMinimumPercent: num(),
  coverRateLiquidationPercent: num(),
  managementFeePercent: num(),
  loanCount: int(),
  loans: arr(LoanSummary),
  loansTruncated: bool(),
});

const TxAmount = union([str(), obj({ currency: str(), issuer: str(), value: str() }), obj({ mpt_issuance_id: str(), value: str() })]);

const LoanView = obj({
  kind: lit("loan"),
  id: str(),
  borrower: str(),
  brokerId: str(),
  vaultId: str(),
  asset: str(),
  assetName: str(),
  principalOutstanding: str(),
  totalValueOutstanding: str(),
  managementFeeOutstanding: str(),
  periodicPayment: str({ description: "As stored, unrounded" }),
  paymentAmount: str({ description: "An Amount that covers the next regular LoanPay: periodicPayment rounded up at LoanScale plus the service fee. Only what is due is taken" }),
  latePaymentEstimate: nullable(num({ description: "A late LoanPay's least amount at the ledger's close; grows every second" })),
  loanPayAmount: nullable(TxAmount, {
    description: "The next payment (paymentAmount, or latePaymentEstimate when late) as LoanPay's Amount in tx_json: drops, or an MPT's smallest unit. null when nothing can be paid",
  }),
  loanServiceFee: str(),
  latePaymentFee: str(),
  closePaymentFee: str(),
  interestRatePercent: num(),
  lateInterestRatePercent: num(),
  closeInterestRatePercent: num(),
  overpaymentInterestRatePercent: num(),
  paymentIntervalSeconds: int(),
  gracePeriodSeconds: int(),
  startDate: nullable(str()),
  nextDue: nullable(str()),
  paymentsRemaining: int(),
  status: oneOf(LOAN_STATUSES),
  impaired: bool(),
  payFlag: PayFlag,
  scheduledLeft: str({ description: "Everything still to pay if each payment is made on time, service fees included" }),
  lastDue: nullable(str({ description: "ISO; when the last payment is due" })),
  fullPaymentAllowed: bool({ description: "tfLoanFullPayment (0x00020000) would be accepted now" }),
  fullPayment: nullable(
    obj({
      amount: str({ description: "About what closing the loan costs at the ledger's close: principal, close fee, interest since the last payment and the close rate" }),
      saves: str({ description: "scheduledLeft - amount; negative when closing now costs more than keeping to the schedule" }),
      loanPayAmount: TxAmount,
      flag: int(),
    }),
    { description: "Closing the loan early; null when not allowed now. loanPayAmount is LoanPay's Amount in tx_json, with 15 more minutes of interest: only what is due is taken" },
  ),
  overpaymentAllowed: bool({ description: "tfLoanOverpayment (0x00010000) would be accepted now" }),
});

const AbsentView = obj({ kind: lit("absent"), id: str(), reason: str() });
const OtherView = obj({ kind: lit("other"), id: str(), type: str({ description: "Its LedgerEntryType" }) });

export const LendingViewSchema = obj({
  network: oneOf(NETWORKS),
  rpc: str(),
  ledgerIndex: int(),
  closeTime: str({ description: "ISO close time of the validated ledger everything was read from" }),
  amendments: arr(obj({ name: oneOf(LENDING_AMENDMENTS), enabled: nullable(bool({ description: "null when the node would not say" })) })),
  entry: nullable(union([VaultView, BrokerView, LoanView, AbsentView, OtherView])),
});
export type LendingView = Static<typeof LendingViewSchema>;
type VaultViewT = Static<typeof VaultView>;
type BrokerViewT = Static<typeof BrokerView>;
type LoanViewT = Static<typeof LoanView>;

export const sourceOf = (context: Context) => ({ network: context.network, rpc: context.rpc, ledgerIndex: context.ledgerIndex, closeTime: rippleTime(context.now) });

/** The lending amendments' state on the network and, with `id`, the vault, broker or loan it names. */
export async function readLending({ network, id, client, signal }: { network: Network; id?: string; client?: RpcClient; signal?: AbortSignal }): Promise<LendingView> {
  const context = await openContext({ network, client, signal });
  const head = { ...sourceOf(context), amendments: LENDING_AMENDMENTS.map((name) => ({ name, enabled: isEnabled(context, name) })) };
  if (!id) return { ...head, entry: null };
  const key = id.toUpperCase();
  if (isEnabled(context, "SingleAssetVault") === false)
    return { ...head, entry: { kind: "absent", id: key, reason: `SingleAssetVault is not enabled on ${network}, so no vault, loan broker or loan can exist there yet. xrpl:devnet has them.` } };
  const entry = await readEntry({ context, id: key });
  if (!entry) {
    const lending = isEnabled(context, "LendingProtocol") === false ? ` LendingProtocol is not enabled on ${network}, so no broker or loan can exist there yet; xrpl:devnet has them.` : "";
    return { ...head, entry: { kind: "absent", id: key, reason: `No object ${key} in ledger ${context.ledgerIndex} on ${network}: never created, deleted, or on another network.${lending}` } };
  }
  const read = <T>(schema: Validator<T>): T => {
    const answer = schema.validate(entry.node);
    if (!answer.ok) throw new Error(`${context.rpc} sent a ${entry.type} the reader cannot read`);
    return answer.value;
  };
  if (entry.type === "Vault") return { ...head, entry: await vaultView({ context, vault: read(VaultNode) }) };
  if (entry.type === "LoanBroker") return { ...head, entry: await brokerView({ context, broker: read(BrokerNode) }) };
  if (entry.type === "Loan") return { ...head, entry: await loanView({ context, loan: read(LoanNode) }) };
  return { ...head, entry: { kind: "other", id: key, type: entry.type } };
}

async function vaultView({ context, vault }: { context: Context; vault: Vault }): Promise<VaultViewT> {
  const lending = isEnabled(context, "LendingProtocol") !== false;
  const [asset, info, owned] = await Promise.all([
    vaultAsset({ vault, context }),
    ask({ context, method: "vault_info", params: { vault_id: vault.index, ledger_index: context.ledgerIndex }, schema: VaultInfo }),
    // LoanBrokerSet takes only the vault owner, so the owner's objects hold every broker of the vault.
    lending ? accountObjects({ context, account: vault.Owner, type: "loan_broker", schema: BrokerNode }) : { items: [], truncated: false },
  ]);
  const shares = info.vault.shares;
  const brokers = owned.items.filter((b) => b.VaultID === vault.index);
  return describeVault({ vault, asset, shares: { outstanding: shares?.OutstandingAmount ?? "0", scale: shares?.AssetScale ?? 0, domainId: shares?.DomainID ?? null }, brokers, brokersTruncated: owned.truncated, context });
}

/** The vault answer from its parts; separate from the reads so offline tests can drive every branch. */
export function describeVault({
  vault,
  asset,
  shares,
  brokers,
  brokersTruncated,
  context,
}: {
  vault: Vault;
  asset: ScaledAsset;
  shares: { outstanding: string; scale: number; domainId: string | null };
  brokers: Broker[];
  brokersTruncated: boolean;
  context: Pick<Context, "now" | "features">;
}): VaultViewT {
  const units = (value: string | undefined) => amountIn({ value, asset });
  const total = vault.AssetsTotal ?? "0";
  const available = vault.AssetsAvailable ?? "0";
  const loss = vault.LossUnrealized ?? "0";
  const lent = decimalSub(total, available);
  const phase = vaultPhase({ vault, now: context.now });
  const closed = phase !== "none";
  const cap = vault.AssetsMaximum && decimalCompare(vault.AssetsMaximum, "0") !== 0 ? vault.AssetsMaximum : undefined;
  const isPrivate = ((vault.Flags ?? 0) & LSF_VAULT_PRIVATE) !== 0;
  const subscription = vault.SubscriptionDate === undefined ? null : rippleTime(vault.SubscriptionDate);
  const redemption = vault.RedemptionDate === undefined ? null : rippleTime(vault.RedemptionDate);
  const noShares = decimalCompare(shares.outstanding, "0") <= 0;
  const nothingAvailable = decimalCompare(available, "0") <= 0;
  const name = assetName(asset);

  const deposit =
    phase === "investment" || phase === "redemption"
      ? { allowed: false, reason: `deposits closed at the end of Subscription, ${subscription}` }
      : cap && decimalCompare(total, cap) >= 0
        ? { allowed: false, reason: `the vault is at its cap of ${units(cap)} ${name}` }
        : {
            allowed: true,
            reason: [
              cap ? `up to ${units(decimalSub(cap, total))} ${name} more` : "no cap",
              phase === "subscription" ? `until ${subscription}` : undefined,
              isPrivate ? `only for accounts the owner authorised${shares.domainId ? ` or holding credentials for domain ${shares.domainId}` : ""}` : undefined,
            ]
              .filter(Boolean)
              .join(", "),
          };
  const withdraw =
    phase === "investment"
      ? { allowed: false, reason: `Investment phase: withdrawals reopen at ${redemption}` }
      : noShares
        ? { allowed: false, reason: "no shares outstanding" }
        : nothingAvailable
          ? { allowed: false, reason: decimalCompare(lent, "0") > 0 ? "nothing available: all assets are lent out" : "the vault holds nothing to withdraw" }
          : { allowed: true, reason: `up to ${units(available)} ${name} available` };

  const lendingOn = context.features?.get("LendingProtocol") ?? !context.features;
  const v1_1 = context.features?.get("LendingProtocolV1_1") === true;
  const maturity = closed && vault.RedemptionDate !== undefined ? vault.RedemptionDate - LOAN_REDEMPTION_BUFFER : undefined;
  const lend = !lendingOn
    ? { allowed: false, reason: "LendingProtocol is not enabled on this network" }
    : phase === "subscription"
      ? { allowed: false, reason: `loans start in the Investment phase, after ${subscription}` }
      : phase === "redemption"
        ? { allowed: false, reason: "Redemption phase: no new loans" }
        : nothingAvailable
          ? { allowed: false, reason: "nothing available to lend" }
          : !brokers.length && !brokersTruncated
            ? {
                allowed: false,
                reason: `no loan broker for this vault yet; the owner creates one with LoanBrokerSet${v1_1 && !closed ? ", which under LendingProtocolV1_1 needs a closed-ended vault" : ""}`,
              }
            : {
                allowed: true,
                reason: `up to ${units(available)} ${name} through its broker${brokers.length === 1 ? "" : "s"}${maturity === undefined ? "" : `; every loan must make its last payment by ${rippleTime(maturity)}`}`,
              };

  return {
    kind: "vault",
    id: vault.index,
    asset: assetId(asset),
    assetName: name,
    owner: vault.Owner,
    pseudoAccount: vault.Account,
    vaultKind: vault.VaultKind === 1 ? "closed-ended" : "open-ended",
    phase,
    subscriptionDate: subscription,
    redemptionDate: redemption,
    accounting: (vault.LEVersion ?? 0) >= 1 ? "cash-basis" : "legacy",
    assetsTotal: units(total),
    assetsAvailable: units(available),
    assetsLent: units(lent),
    lossUnrealized: units(loss),
    // ponytail: a double, fine for a percentage.
    utilizationPercent: Number(total) > 0 ? (Number(lent) / Number(total)) * 100 : null,
    assetsMaximum: cap ? units(cap) : null,
    shareMptId: vault.ShareMPTID,
    sharesOutstanding: decimalShift(shares.outstanding, shares.scale),
    depositSharePrice: sharePrice({ assets: total, shares: shares.outstanding, asset, shareScale: shares.scale }),
    withdrawalSharePrice: sharePrice({ assets: decimalSub(total, loss), shares: shares.outstanding, asset, shareScale: shares.scale }),
    private: isPrivate,
    domainId: shares.domainId,
    brokers: brokers.map((b) => ({ id: b.index, debtTotal: units(b.DebtTotal), coverAvailable: units(b.CoverAvailable) })),
    brokersTruncated,
    deposit,
    withdraw,
    lend,
    lendMaturityBy: lend.allowed && maturity !== undefined ? rippleTime(maturity) : null,
  };
}

/** fixCleanup3_4_0 moved both due-date boundaries; assume it when the node will not say (it is on wherever lending is). */
const strictDue = (context: Pick<Context, "features">): boolean => context.features?.get("fixCleanup3_4_0") ?? true;

async function brokerView({ context, broker }: { context: Context; broker: Broker }): Promise<BrokerViewT> {
  const [vault, loans] = await Promise.all([
    readRequired({ context, id: broker.VaultID, schema: VaultNode, type: "Vault" }),
    accountObjects({ context, account: broker.Account, type: "loan", schema: LoanNode }),
  ]);
  return describeBroker({ broker, vault, asset: await vaultAsset({ vault, context }), loans: loans.items, loansTruncated: loans.truncated, context });
}

/** An issued amount's STAmount exponent: 16 significant digits, and -100 for zero. */
function amountExponent(value: string): number {
  const [whole, fraction = ""] = decimalShift(value, 0).replace("-", "").split(".");
  if (whole !== "0") return whole!.length - 16;
  const zeros = fraction.search(/[1-9]/);
  return zeros < 0 ? -100 : -zeros - 16;
}

/** xrpld 3.5.0's getVaultBaseScale: FixedPrecision vaults (LEVersion 2) keep -Scale, older ones AssetsTotal's exponent. */
const vaultBaseExponent = (vault: Pick<Vault, "LEVersion" | "Scale" | "AssetsTotal">): number =>
  vault.LEVersion === 2 ? -(vault.Scale ?? 0) : amountExponent(vault.AssetsTotal ?? "0");

/** The loans a panel or answer lists at most; the count says how many there are. */
export const MAX_LISTED_LOANS = 20;

export function describeBroker({ broker, vault, asset, loans, loansTruncated, context }: { broker: Broker; vault: Pick<Vault, "LEVersion" | "Scale" | "AssetsTotal">; asset: ScaledAsset; loans: Loan[]; loansTruncated: boolean; context: Pick<Context, "now" | "features"> }): BrokerViewT {
  const units = (value: string | undefined) => amountIn({ value, asset });
  const debt = broker.DebtTotal ?? "0";
  // LendingHelpers.cpp minimumBrokerCover rounds the product up: whole units for XRP and MPTs, and for an issued
  // currency the vault's base scale or the product's own 16 digits, whichever is coarser.
  const minimumExact = decimalTenthBips(debt, broker.CoverRateMinimum ?? 0);
  const minimum = decimalCeil(minimumExact, asset.kind === "issued" ? Math.max(vaultBaseExponent(vault), amountExponent(minimumExact)) : 0);
  const strict = strictDue(context);
  return {
    kind: "broker",
    id: broker.index,
    owner: broker.Owner,
    pseudoAccount: broker.Account,
    vaultId: broker.VaultID,
    asset: assetId(asset),
    assetName: assetName(asset),
    debtTotal: units(debt),
    debtMaximum: broker.DebtMaximum && decimalCompare(broker.DebtMaximum, "0") !== 0 ? units(broker.DebtMaximum) : null,
    coverAvailable: units(broker.CoverAvailable),
    coverMinimum: units(minimum),
    coverMet: decimalCompare(broker.CoverAvailable ?? "0", minimum) >= 0,
    coverRateMinimumPercent: percent(broker.CoverRateMinimum),
    coverRateLiquidationPercent: percent(broker.CoverRateLiquidation),
    managementFeePercent: percent(broker.ManagementFeeRate),
    // OwnerCount is the broker's active loans; the listing may stop at MAX_OBJECTS.
    loanCount: Math.max(broker.OwnerCount ?? 0, loans.length),
    loans: loans.slice(0, MAX_LISTED_LOANS).map((loan) => ({
      id: loan.index,
      borrower: loan.Borrower,
      principalOutstanding: units(loan.PrincipalOutstanding),
      nextDue: loan.PaymentRemaining && loan.NextPaymentDueDate !== undefined ? rippleTime(loan.NextPaymentDueDate) : null,
      status: loanStatus({ loan, now: context.now, strict }),
    })),
    loansTruncated: loansTruncated || loans.length > MAX_LISTED_LOANS,
  };
}

async function loanView({ context, loan }: { context: Context; loan: Loan }): Promise<LoanViewT> {
  const broker = await readRequired({ context, id: loan.LoanBrokerID, schema: BrokerNode, type: "LoanBroker" });
  const vault = await readRequired({ context, id: broker.VaultID, schema: VaultNode, type: "Vault" });
  return describeLoan({ loan, vaultId: vault.index, asset: await vaultAsset({ vault, context }), context });
}

export function describeLoan({ loan, vaultId, asset, context }: { loan: Loan; vaultId: string; asset: ScaledAsset; context: Pick<Context, "now" | "features"> }): LoanViewT {
  const units = (value: string | undefined) => amountIn({ value, asset });
  const status = loanStatus({ loan, now: context.now, strict: strictDue(context) });
  const late = status === "late" || status === "defaultable";
  const open = status !== "defaulted" && status !== "paid";
  const remaining = loan.PaymentRemaining ?? 0;
  const regular = open ? paymentAmount({ loan, asset }) : "0";
  const next = late ? latePaymentAmount({ loan, asset, now: context.now }) : regular;
  const inTx = (value: string) => (asset.kind === "native" ? value : asset.kind === "mpt" ? { mpt_issuance_id: asset.id, value } : { currency: asset.currency, issuer: asset.issuer, value });
  const left = open ? decimalAdd(loan.TotalValueOutstanding ?? "0", decimalMul(loan.LoanServiceFee ?? "0", String(remaining))) : "0";
  // LoanPay refuses a full payment on the last one (tecKILLED) and checks lateness before either flag (tecEXPIRED).
  const fullPaymentAllowed = open && !late && remaining > 1;
  const full = fullPaymentAllowed ? fullPaymentAmount({ loan, asset, at: context.now }) : undefined;
  return {
    kind: "loan",
    id: loan.index,
    borrower: loan.Borrower,
    brokerId: loan.LoanBrokerID,
    vaultId,
    asset: assetId(asset),
    assetName: assetName(asset),
    principalOutstanding: units(loan.PrincipalOutstanding),
    totalValueOutstanding: units(loan.TotalValueOutstanding),
    managementFeeOutstanding: units(loan.ManagementFeeOutstanding),
    periodicPayment: units(loan.PeriodicPayment),
    paymentAmount: units(regular),
    latePaymentEstimate: late ? Number(units(next)) : null,
    loanPayAmount: open ? inTx(next) : null,
    loanServiceFee: units(loan.LoanServiceFee),
    latePaymentFee: units(loan.LatePaymentFee),
    closePaymentFee: units(loan.ClosePaymentFee),
    interestRatePercent: percent(loan.InterestRate),
    lateInterestRatePercent: percent(loan.LateInterestRate),
    closeInterestRatePercent: percent(loan.CloseInterestRate),
    overpaymentInterestRatePercent: percent(loan.OverpaymentInterestRate),
    paymentIntervalSeconds: loan.PaymentInterval ?? 0,
    gracePeriodSeconds: loan.GracePeriod ?? 0,
    startDate: loan.StartDate === undefined ? null : rippleTime(loan.StartDate),
    nextDue: remaining && loan.NextPaymentDueDate !== undefined ? rippleTime(loan.NextPaymentDueDate) : null,
    paymentsRemaining: remaining,
    status,
    impaired: ((loan.Flags ?? 0) & LSF_LOAN_IMPAIRED) !== 0,
    payFlag: !open ? null : late ? { name: "tfLoanLatePayment", value: TF_LOAN_LATE_PAYMENT } : { name: "none", value: 0 },
    scheduledLeft: units(left),
    lastDue: remaining && loan.NextPaymentDueDate !== undefined ? rippleTime(loan.NextPaymentDueDate + (remaining - 1) * (loan.PaymentInterval ?? 0)) : null,
    fullPaymentAllowed,
    fullPayment:
      full === undefined
        ? null
        : { amount: units(full), saves: units(decimalSub(left, full)), loanPayAmount: inTx(fullPaymentAmount({ loan, asset, at: context.now + FULL_PAYMENT_SECONDS })), flag: TF_LOAN_FULL_PAYMENT },
    overpaymentAllowed: open && !late && ((loan.Flags ?? 0) & LSF_LOAN_OVERPAYMENT) !== 0,
  };
}
