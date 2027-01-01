import { paymentFactor, periodicRate } from "../defi/loan-math.ts";
import { dropsToXrp, type TxJson, XRPL_DEFINITIONS } from "xrp-dev/codec";
import { decimalShift } from "../decimal.ts";
import { t } from "../i18n.ts";
import { fromRippleTime } from "../runtime.ts";
import { currencyName, showHidden, utf8 } from "../text.ts";
import { definitionsOf, isMainnet, type Native, type Network, nativeOf } from "./ledger.ts";

// The preview follows XRPLF's xrpl-agent-wallet signing ceremony: the same rows in the same order every time, full
// addresses, XRP (XAH on Xahau) next to drops, flags by name, memos decoded, every asset-bearing field on its own row.
// The rows stay in that ceremony's English; the warnings are sentences to the user, in their language.

const AMOUNT_FIELDS = new Map<Network, ReadonlySet<string>>();
/** Every Amount field the network's codec knows, Fee among them, in the codec's order. */
function amountFields(network: Network): ReadonlySet<string> {
  let fields = AMOUNT_FIELDS.get(network);
  if (!fields) {
    fields = new Set([...(definitionsOf(network) ?? XRPL_DEFINITIONS).fieldByName.values()].flatMap(({ name, type }) => (type === "Amount" ? [name] : [])));
    AMOUNT_FIELDS.set(network, fields);
  }
  return fields;
}
export const isAmountField = (network: Network, name: string): boolean => amountFields(network).has(name);

/** Each MPT's AssetScale by issuance id; one that could not be read is missing. */
export type Scales = ReadonlyMap<string, number>;

type Format = (value: unknown, context: { native: Native; scales: Scales; tx: TxJson }) => string;
const asset: Format = (value) => {
  const a = value as { currency?: string; issuer?: string; mpt_issuance_id?: string } | null;
  if (a?.mpt_issuance_id) return `MPT ${a.mpt_issuance_id}`;
  return a?.currency ? `${currencyName(a.currency)}${a.issuer ? `  issuer ${a.issuer}` : ""}` : JSON.stringify(value);
};
const percentOf =
  (whole: number): Format =>
  (value) =>
    typeof value === "number" ? `${Number(((value / whole) * 100).toFixed(4))}% (${value})` : JSON.stringify(value);
const time: Format = (value) => (typeof value === "number" ? `${fromRippleTime(value).toISOString()} (${value})` : JSON.stringify(value));
/** Billionths of the amount sent: 1000000000 (or 0) charges nothing. */
const transferRate: Format = (value) =>
  value === 0 || value === 1_000_000_000 ? `no fee (${value})` : typeof value === "number" ? `${Number(((value / 1e9 - 1) * 100).toFixed(7))}% fee (${value})` : JSON.stringify(value);
const seconds: Format = (value) => (typeof value === "number" ? `${value} s${value >= 3600 ? ` (${Number((value / 86400).toFixed(2))} days)` : ""}` : JSON.stringify(value));
/** Vault and loan amounts carry no asset: it is the vault's, so only the unit can be said here. */
const vaultUnits: Format = (value, { native }) => `${String(value)} (in the vault's asset; drops if that is ${native})`;
/** A count of an MPT, which the ledger keeps in its smallest unit. */
const mptUnits = (value: unknown, scale: number | undefined): string =>
  scale !== undefined && typeof value === "string" && /^\d+$/.test(value) ? decimalShift(value, scale) : `${String(value)} (smallest units)`;
const asf: Format = (value, { native }) => `${ASF_FLAGS[native][Number(value)] ?? "unknown"} (${String(value)})`;

/** Fields a signer could misread: assets, rates, dates, unit-less amounts, account flags by number. */
const FIELD_FORMATS: Record<string, Format> = {
  Asset: asset,
  Asset2: asset,
  TradingFee: percentOf(100_000),
  TransferFee: percentOf(100_000),
  TransferRate: transferRate,
  ...Object.fromEntries(
    ["InterestRate", "LateInterestRate", "CloseInterestRate", "OverpaymentInterestRate", "OverpaymentFee", "ManagementFeeRate", "CoverRateMinimum", "CoverRateLiquidation"].map((f) => [f, percentOf(100_000)]),
  ),
  ...Object.fromEntries(["PrincipalRequested", "LoanOriginationFee", "LoanServiceFee", "LatePaymentFee", "ClosePaymentFee", "DebtMaximum", "AssetsMaximum"].map((f) => [f, vaultUnits])),
  Expiration: time,
  SubscriptionDate: time,
  RedemptionDate: time,
  FinishAfter: time,
  CancelAfter: time,
  PaymentInterval: seconds,
  SettleDelay: seconds,
  GracePeriod: seconds,
  VaultKind: (value) => (value === 1 ? "closed-ended (1)" : value === 0 ? "open-ended (0)" : JSON.stringify(value)),
  // Xahau's Remit sends several.
  Amounts: (value, { native, scales }) =>
    Array.isArray(value) ? value.map((entry) => formatAmount({ amount: (entry as { AmountEntry?: { Amount?: unknown } } | null)?.AmountEntry?.Amount, native, scales })).join(", ") : JSON.stringify(value),
  // The issuance is made by this very transaction, so its scale is here; the ledger takes a missing one as 0.
  MaximumAmount: (value, { tx }) => mptUnits(value, typeof tx.AssetScale === "number" ? tx.AssetScale : 0),
  MPTAmount: (value, { tx, scales }) => mptUnits(value, scales.get(String(tx.MPTokenIssuanceID))),
  SetFlag: asf,
  ClearFlag: asf,
};
/** Signatures are for the ledger to read; the preview says who signed in its warnings. */
const SIGNATURE_FIELDS = ["SigningPubKey", "TxnSignature", "CounterpartySignature"];
const ROW_FIELDS = new Set<string>([
  ...["TransactionType", "Account", "Destination", "DestinationTag", "Fee", "Sequence", "LastLedgerSequence", "Flags", "Memos"],
  ...Object.keys(FIELD_FORMATS),
  ...SIGNATURE_FIELDS,
]);
const LEDGER_SECONDS = 4;
const HIGH_FEE_DROPS = 100n;

const UNIVERSAL_FLAGS: Record<number, string> = { 0x80000000: "tfFullyCanonicalSig", 0x40000000: "tfInnerBatchTxn" };
/**
 * The XRPL's and Xahau's TRANSACTION_FLAGS (server_definitions) in one table: no bit means two things. Without Batch,
 * which is never signed. The live test in test/sign.test.ts compares it with both networks.
 */
export const FLAGS: Record<string, Record<number, string>> = {
  AccountSet: {
    0x00010000: "tfRequireDestTag",
    0x00020000: "tfOptionalDestTag",
    0x00040000: "tfRequireAuth",
    0x00080000: "tfOptionalAuth",
    0x00100000: "tfDisallowXRP",
    0x00200000: "tfAllowXRP",
  },
  Payment: { 0x00010000: "tfNoRippleDirect", 0x00020000: "tfPartialPayment", 0x00040000: "tfLimitQuality", 0x00080000: "tfSponsorCreatedAccount" },
  PaymentChannelClaim: { 0x00010000: "tfRenew", 0x00020000: "tfClose" },
  NFTokenMint: { 0x00000001: "tfBurnable", 0x00000002: "tfOnlyXRP", 0x00000004: "tfTrustLine", 0x00000008: "tfTransferable", 0x00000010: "tfMutable", 0x00008000: "tfStrongTSH" },
  NFTokenCreateOffer: { 0x00000001: "tfSellNFToken" },
  MPTokenAuthorize: { 0x00000001: "tfMPTUnauthorize" },
  MPTokenIssuanceCreate: {
    0x00000002: "tfMPTCanLock",
    0x00000004: "tfMPTRequireAuth",
    0x00000008: "tfMPTCanEscrow",
    0x00000010: "tfMPTCanTrade",
    0x00000020: "tfMPTCanTransfer",
    0x00000040: "tfMPTCanClawback",
    0x00000080: "tfMPTCanHoldConfidentialBalance",
  },
  MPTokenIssuanceSet: {
    0x00000001: "tfMPTLock",
    0x00000002: "tfMPTUnlock",
    0x00000004: "tfMPTSetCanLock",
    0x00000008: "tfMPTSetRequireAuth",
    0x00000010: "tfMPTSetCanEscrow",
    0x00000020: "tfMPTSetCanTrade",
    0x00000040: "tfMPTSetCanTransfer",
    0x00000080: "tfMPTSetCanClawback",
    0x00000100: "tfMPTSetCanHoldConfidentialBalance",
  },
  ConfidentialMPTHolderKeyUpdate: { 0x00010000: "tfHolderKeyRotation", 0x00020000: "tfHolderKeyRecovery", 0x00040000: "tfCancelRecovery" },
  SponsorshipSet: {
    0x00010000: "tfSponsorshipSetRequireSignForFee",
    0x00020000: "tfSponsorshipClearRequireSignForFee",
    0x00040000: "tfSponsorshipSetRequireSignForReserve",
    0x00080000: "tfSponsorshipClearRequireSignForReserve",
    0x00100000: "tfDeleteObject",
  },
  SponsorshipTransfer: { 0x00010000: "tfSponsorshipEnd", 0x00020000: "tfSponsorshipCreate", 0x00040000: "tfSponsorshipReassign" },
  XChainModifyBridge: { 0x00010000: "tfClearAccountCreateAmount" },
  URITokenMint: { 0x00000001: "tfBurnable" },
  ClaimReward: { 0x00000001: "tfOptOut" },
  CronSet: { 0x00000001: "tfCronUnset" },
  OfferCreate: { 0x00010000: "tfPassive", 0x00020000: "tfImmediateOrCancel", 0x00040000: "tfFillOrKill", 0x00080000: "tfSell", 0x00100000: "tfHybrid" },
  TrustSet: {
    0x00010000: "tfSetfAuth",
    0x00020000: "tfSetNoRipple",
    0x00040000: "tfClearNoRipple",
    0x00100000: "tfSetFreeze",
    0x00200000: "tfClearFreeze",
    0x00400000: "tfSetDeepFreeze",
    0x00800000: "tfClearDeepFreeze",
  },
  AMMDeposit: {
    0x00010000: "tfLPToken",
    0x00080000: "tfSingleAsset",
    0x00100000: "tfTwoAsset",
    0x00200000: "tfOneAssetLPToken",
    0x00400000: "tfLimitLPToken",
    0x00800000: "tfTwoAssetIfEmpty",
  },
  AMMWithdraw: {
    0x00010000: "tfLPToken",
    0x00020000: "tfWithdrawAll",
    0x00040000: "tfOneAssetWithdrawAll",
    0x00080000: "tfSingleAsset",
    0x00100000: "tfTwoAsset",
    0x00200000: "tfOneAssetLPToken",
    0x00400000: "tfLimitLPToken",
  },
  AMMClawback: { 0x00000001: "tfClawTwoAssets" },
  VaultCreate: { 0x00010000: "tfVaultPrivate", 0x00020000: "tfVaultShareNonTransferable" },
  LoanBrokerSet: { 0x00010000: "tfLoanBrokerPrivate" },
  LoanSet: { 0x00010000: "tfLoanOverpayment" },
  LoanPay: { 0x00010000: "tfLoanOverpayment", 0x00020000: "tfLoanFullPayment", 0x00040000: "tfLoanLatePayment" },
  LoanManage: { 0x00010000: "tfLoanDefault", 0x00020000: "tfLoanImpair", 0x00040000: "tfLoanUnimpair" },
};

const SHARED_ASF: Record<number, string> = {
  1: "asfRequireDest",
  2: "asfRequireAuth",
  3: "asfDisallowXRP",
  4: "asfDisableMaster",
  5: "asfAccountTxnID",
  6: "asfNoFreeze",
  7: "asfGlobalFreeze",
  8: "asfDefaultRipple",
  9: "asfDepositAuth",
  10: "asfAuthorizedNFTokenMinter",
  12: "asfDisallowIncomingNFTokenOffer",
  13: "asfDisallowIncomingCheck",
  14: "asfDisallowIncomingPayChan",
  15: "asfDisallowIncomingTrustline",
};
/** AccountSet's SetFlag and ClearFlag: 16 and 17 differ. The XRPL's from server_definitions, Xahau's from xahaud's TxFlags.h. */
export const ASF_FLAGS: Record<Native, Record<number, string>> = {
  XRP: { ...SHARED_ASF, 16: "asfAllowTrustLineClawback", 17: "asfAllowTrustLineLocking" },
  XAH: { ...SHARED_ASF, 11: "asfTshCollect", 16: "asfDisallowIncomingRemit", 17: "asfAllowTrustLineClawback" },
};
/** The two that xrpl.org's AccountSet page calls permanent; neither ledger's code has a way to clear them. */
const PERMANENT_ASF: Record<string, string> = {
  asfNoFreeze: t({ en: "this account gives up freezing trust lines and ending a global freeze for good", ja: "このアカウントは、トラストラインの凍結とグローバル凍結の解除が二度とできなくなります" }),
  asfAllowTrustLineClawback: t({ en: "this account can take back the tokens it issued from their holders for good", ja: "このアカウントは、発行したトークンを保有者からいつでも回収できるようになります" }),
};

export interface Preview {
  rows: [label: string, value: string][];
  warnings: string[];
}

/** The MPTs whose AssetScale `preview` needs to show the transaction's amounts in whole units. */
export function mptIssuances(tx: TxJson): string[] {
  const amounts = Object.values(tx).flatMap((field) => {
    const amount = field as { mpt_issuance_id?: unknown; value?: unknown } | null | undefined;
    return typeof amount?.mpt_issuance_id === "string" && amount.value !== undefined ? [amount.mpt_issuance_id] : [];
  });
  return [...new Set(tx.MPTAmount === undefined ? amounts : [...amounts, String(tx.MPTokenIssuanceID)])];
}

export function preview({ tx, network, ledgerIndex, scales = new Map() }: { tx: TxJson; network: Network; ledgerIndex?: number; scales?: Scales }): Preview {
  const warnings: string[] = [];
  const native = nativeOf(network);
  const type = String(tx.TransactionType);
  const rows: [string, string][] = [
    ["Network", network],
    ["Type", type],
    ["From", String(tx.Account ?? "—")],
    ["To", tx.Destination === undefined ? "—" : `${tx.Destination}${tx.DestinationTag === undefined ? "" : ` (tag ${tx.DestinationTag})`}`],
  ];
  if (type === "NFTokenCreateOffer") rows.push(["NFT offer", Number(tx.Flags ?? 0) & 1 ? "SELL: From gives the NFT and receives Amount" : "BUY: From pays Amount and receives the NFT"]);
  // Fee has a row of its own.
  const amounts = [...amountFields(network)].filter((field) => field !== "Fee" && tx[field] !== undefined);
  for (const field of amounts) {
    const text = formatAmount({ amount: tx[field], native, scales });
    // A Clawback's Amount names whom the tokens are taken from where every other one names their issuer, who signs this.
    rows.push([field, type === "Clawback" ? text.replace("  issuer ", "  holder ") : text]);
  }
  for (const [field, format] of Object.entries(FIELD_FORMATS)) if (tx[field] !== undefined) rows.push([field, format(tx[field], { native, scales, tx })]);

  if (type === "LoanSet") rows.push(...loanCost({ tx, native }));

  const fee = typeof tx.Fee === "string" && /^\d+$/.test(tx.Fee) ? BigInt(tx.Fee) : undefined;
  rows.push(["Fee", fee === undefined ? "—" : formatDrops({ drops: fee, native })]);
  if (fee !== undefined && fee > HIGH_FEE_DROPS) warnings.push(t({ en: `Fee is ${fee} drops, over ${HIGH_FEE_DROPS}: verify before signing.`, ja: `手数料が ${fee} drops で、${HIGH_FEE_DROPS} drops を超えています。署名の前に確かめてください。` }));
  rows.push(["Sequence", String(tx.Sequence ?? "—")]);

  const last = typeof tx.LastLedgerSequence === "number" ? tx.LastLedgerSequence : undefined;
  const left = last !== undefined && ledgerIndex !== undefined ? last - ledgerIndex : undefined;
  rows.push(["LastLedgerSequence", last === undefined ? "—" : `${last}${left === undefined ? "" : ` (expires in ~${left} ledgers, ~${left * LEDGER_SECONDS} s)`}`]);

  const flags = describeFlags({ type, value: tx.Flags });
  rows.push(["Flags", flags.text]);
  if (flags.unknown) warnings.push(t({ en: "Unknown flag bits are set: verify before signing.", ja: "意味の分からないフラグが立っています。署名の前に確かめてください。" }));
  if (flags.names.includes("tfPartialPayment")) warnings.push(t({ en: "Partial payment: the destination may receive less than Amount.", ja: "部分支払い: 宛先に届く額が Amount より少ないことがあります。" }));
  if (flags.names.includes("tfLoanDefault")) warnings.push(t({ en: "Defaults the loan: the vault takes the loss that the broker's cover does not absorb.", ja: "ローンを債務不履行にします。ブローカーのカバーで埋まらない損失は Vault が負います。" }));
  if (tx.VaultKind === 1) warnings.push(t({ en: "Closed-ended vault: deposits cannot be withdrawn between SubscriptionDate and RedemptionDate.", ja: "クローズドエンドの Vault: SubscriptionDate から RedemptionDate までは引き出せません。" }));
  const permanent = ASF_FLAGS[native][Number(tx.SetFlag)] ?? "";
  if (PERMANENT_ASF[permanent]) warnings.push(t({ en: `${permanent} cannot be undone: ${PERMANENT_ASF[permanent]}.`, ja: `${permanent} は取り消せません。${PERMANENT_ASF[permanent]}。` }));

  rows.push(["Memos", describeMemos(tx.Memos)]);
  const other = Object.keys(tx)
    .filter((key) => !ROW_FIELDS.has(key) && !amounts.includes(key))
    .sort()
    .map((key) => `${key}=${JSON.stringify(tx[key])}`);
  rows.push(["Other fields", other.length ? other.join(", ") : "—"]);

  // What the model wrote must neither move the terminal's cursor nor reorder the text around it, and the signer must know of it.
  const safe = rows.map(([label, value]): [string, string] => [label, showHidden(value)]);
  const hidden = safe.flatMap(([label, value], i) => (value === rows[i]![1] ? [] : [label]));
  if (hidden.length) warnings.push(t({ en: `Hidden characters in ${hidden.join(", ")}: shown by code, as \\u{202E}. Verify before signing.`, ja: `${hidden.join(", ")} に見えない文字があります。\\u{202E} のようにコードで示しました。署名の前に確かめてください。` }));

  if (isMainnet(network)) warnings.unshift(t({ en: "MAINNET: this moves real funds.", ja: "MAINNET: 実際の資金が動きます。" }));
  return { rows: safe, warnings };
}

/**
 * What the terms alone do not say, for either side to read: what the borrower gets, each payment, and how much of it is
 * interest and fees. xrpld's defaults stand in for what is left out (LoanSet: one payment, 60 s).
 */
function loanCost({ tx, native }: { tx: TxJson; native: Native }): [string, string][] {
  const number = (field: string, otherwise: number) => (tx[field] === undefined ? otherwise : Number(tx[field]));
  const [principal, count, interval] = [number("PrincipalRequested", NaN), number("PaymentTotal", 1), number("PaymentInterval", 60)];
  const payment = principal * paymentFactor({ rate: periodicRate({ rate: number("InterestRate", 0), interval }), count });
  const [service, origination] = [number("LoanServiceFee", 0), number("LoanOriginationFee", 0)];
  if (![payment, service, origination].every(Number.isFinite) || count < 1) return [["Loan cost", "cannot be worked out from these terms: verify before signing"]];
  const total = (payment + service) * count;
  const round = (value: number) => String(Number(value.toPrecision(10)));
  const units = `in the vault's asset; drops if that is ${native}`;
  return [
    ["Borrower gets", `${round(principal - origination)} (${units})`],
    ["Borrower pays", `about ${round(payment + service)} × ${count} = ${round(total)} if every payment is on time; with any fee taken at the start, interest and fees come to about ${round(total - principal + origination)} (${units})`],
  ];
}

export function formatPreview({ rows, warnings }: Preview): string {
  const width = Math.max(...rows.map(([label]) => label.length));
  // Warnings and the dry-run row carry a node's text too.
  return [...rows.map(([label, value]) => `${label.padEnd(width)} : ${showHidden(value)}`), ...warnings.map((w) => `! ${showHidden(w)}`)].join("\n");
}

/** 12500000 drops → "12.5 XRP" (or XAH), in integer math. */
export function formatNative({ drops, native }: { drops: bigint; native: Native }): string {
  return `${dropsToXrp(drops)} ${native}`;
}

/** 12500000 drops → "12.5 XRP (12500000 drops)": what a signer verifies. */
export function formatDrops({ drops, native }: { drops: bigint; native: Native }): string {
  return `${formatNative({ drops, native })} (${drops} drops)`;
}

/** An MPT is in whole units when `scales` has its AssetScale, and marked as in smallest units otherwise. */
export function formatAmount({ amount, native, scales }: { amount: unknown; native: Native; scales?: Scales }): string {
  if (typeof amount === "string" && /^\d+$/.test(amount)) return formatDrops({ drops: BigInt(amount), native });
  if (amount && typeof amount === "object") {
    const a = amount as { currency?: string; issuer?: string; value?: string; mpt_issuance_id?: string };
    if (a.mpt_issuance_id) {
      const scale = scales?.get(a.mpt_issuance_id);
      return scale === undefined ? `${a.value} MPT ${a.mpt_issuance_id} (smallest units)` : `${mptUnits(a.value, scale)} MPT ${a.mpt_issuance_id}`;
    }
    if (a.currency) return `${a.value} ${currencyName(a.currency)}${a.issuer ? `  issuer ${a.issuer}` : ""}`;
  }
  return JSON.stringify(amount);
}

function describeFlags({ type, value }: { type: string; value: unknown }): { text: string; names: string[]; unknown: boolean } {
  const flags = typeof value === "number" ? value >>> 0 : 0;
  if (!flags) return { text: "0", names: [], unknown: false };
  const known = { ...UNIVERSAL_FLAGS, ...FLAGS[type] };
  const names: string[] = [];
  let rest = flags;
  for (const [bit, name] of Object.entries(known)) {
    if (flags & Number(bit)) {
      names.push(name);
      rest = (rest & ~Number(bit)) >>> 0;
    }
  }
  const unknownText = rest ? ` + unknown 0x${rest.toString(16).toUpperCase()}` : "";
  return { text: `0x${flags.toString(16).toUpperCase()} (${names.join(", ") || "none known"}${unknownText})`, names, unknown: rest !== 0 };
}

function describeMemos(memos: unknown): string {
  if (!Array.isArray(memos) || !memos.length) return "—";
  return memos
    .map((entry) => {
      const { MemoData, MemoType, MemoFormat } = (entry as { Memo?: Record<string, unknown> } | null)?.Memo ?? {};
      const about = [...(MemoType ? [`type ${memoText(MemoType)}`] : []), ...(MemoFormat ? [`format ${memoText(MemoFormat)}`] : [])];
      return `${MemoData ? memoText(MemoData) : "(empty)"}${about.length ? ` (${about.join(", ")})` : ""}`;
    })
    .join(", ");
}

function memoText(value: unknown): string {
  const hex = String(value);
  const text = utf8(hex);
  return text !== undefined && /^[\P{Cc}\n\t]*$/u.test(text) ? JSON.stringify(text) : `(binary, ${hex.length / 2} bytes)`;
}
