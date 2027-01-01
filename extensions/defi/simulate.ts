import { arr, compile, int, lit, nullable, obj, oneOf, opt, str, union } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { dropsToXrp, type TxJson } from "xrp-dev/codec";
import { clientFor, isNodeError, nativeOf, type Network, rpcOf } from "../wallet/ledger.ts";
import { decimalCompare, decimalShift, decimalSub } from "../decimal.ts";
import { type Asset, assetId, readAsset } from "./asset.ts";
import { AffectedNode, type Fields, type NodeChange, nodeChange, readAssetScale } from "./metadata.ts";
import { networkParam, type ReadTool, readTool } from "../tool.ts";

export interface BalanceChange {
  account: string;
  asset: Asset;
  /** Signed decimal in whole units: XRP or XAH, not drops, and an MPT's AssetScale applied. The sender's native change includes the fee. */
  change: string;
}

export interface Simulation {
  network: Network;
  rpc: string;
  ledgerIndex: number;
  /** tesSUCCESS, or the code the ledger would answer now. */
  result: string;
  message: string;
  /** What the node would charge for this transaction, special fees (AMMCreate) and second signatures (LoanSet) included. */
  feeDrops: string | undefined;
  changes: BalanceChange[];
  objects: { change: "created" | "deleted"; type: string; id: string }[];
}

const Answer = compile(
  obj(
    {
      engine_result: str(),
      engine_result_message: opt(str()),
      ledger_index: int(),
      tx_json: opt(obj({ Fee: opt(str({ pattern: "^\\d+$" })) }, { open: true })),
      meta: opt(obj({ AffectedNodes: arr(AffectedNode) }, { open: true })),
    },
    { open: true },
  ),
);

export const OpenFee = compile(obj({ drops: obj({ open_ledger_fee: str({ pattern: "^\\d+$" }) }, { open: true }) }, { open: true }));

/** Transactions that burn an owner reserve as their fee. */
export const RESERVE_FEE: ReadonlySet<string> = new Set(["AMMCreate", "AccountDelete", "LedgerStateFix"]);

/** The fee is under what the ledger takes for this transaction now, too low or on a busy ledger, and it cannot wait in the queue. */
const LOW_FEE = "telCAN_NOT_QUEUE";

/** A LoanSet's second signature, empty: without the field the node answers temBAD_SIGNER instead of simulating. */
const NO_SIGNATURE = { SigningPubKey: "", TxnSignature: "" };

/** Runs the transaction against the current ledger without signing or submitting it (XLS-69). */
export async function simulate({ tx, network, client = clientFor(network), signal }: { tx: TxJson; network: Network; client?: RpcClient; signal?: AbortSignal }): Promise<Simulation> {
  // simulate refuses anything signed; Signers stay, blanked, since each one adds a base fee.
  const { TxnSignature: _signature, SigningPubKey: _key, ...unsigned } = tx;
  if (Array.isArray(tx.Signers)) unsigned.Signers = tx.Signers.map((entry: { Signer: object }) => ({ Signer: { ...entry.Signer, TxnSignature: "" } }));
  const run = (extra: Fields) => client.request("simulate", { tx_json: { ...unsigned, ...extra, ...(tx.TransactionType === "LoanSet" ? { CounterpartySignature: NO_SIGNATURE } : {}) } }, { signal });
  const attempt = async () =>
    Answer.validate(
      await run({}).catch(async (error: unknown) => {
        // On a busy ledger the node will not fill in a fee over ten times the usual one; naming the going rate is accepted.
        // It is the rate of a plain transaction, so one that burns a reserve would only fail on it.
        if (tx.Fee !== undefined || RESERVE_FEE.has(String(tx.TransactionType)) || !isNodeError(error, "highFee")) throw error;
        const fee = OpenFee.validate(await client.request("fee", {}, { signal }));
        if (!fee.ok) throw error;
        return run({ Fee: String(BigInt(fee.value.drops.open_ledger_fee) * (tx.TransactionType === "LoanSet" ? 2n : 1n)) });
      }),
    );
  let answer = await attempt();
  // The going rate rose between the node filling in the fee and applying the transaction: it fills in the new one next time.
  if (answer.ok && answer.value.engine_result === LOW_FEE && tx.Fee === undefined) answer = await attempt();
  if (!answer.ok) throw new Error(`${rpcOf(network)} sent an unexpected simulate answer`);
  const { engine_result, engine_result_message, ledger_index, tx_json, meta } = answer.value;
  const nodes = (meta?.AffectedNodes ?? []).map(nodeChange);
  const request = (method: string, params: object) => client.request(method, params, { signal });
  const mpts = [...new Set(nodes.flatMap(({ type, fields }) => (type === "MPToken" && typeof fields.MPTokenIssuanceID === "string" ? [fields.MPTokenIssuanceID] : [])))];
  const scales = new Map(await Promise.all(mpts.map(async (id) => [id, await readAssetScale({ id, ledgerIndex: "current", request })] as const)));
  const changes = nodes.flatMap((node) => balanceChange({ node, network, scales }) ?? []);
  return {
    network,
    rpc: rpcOf(network),
    ledgerIndex: ledger_index,
    result: engine_result,
    message: engine_result_message ?? "",
    feeDrops: tx_json?.Fee,
    changes,
    // Directory pages are bookkeeping.
    objects: nodes.flatMap(({ change, type, id }) => (change === "modified" || type === "DirectoryNode" ? [] : [{ change, type, id }])),
  };
}

/** What one ledger entry's change means for a holder's balance; undefined when it holds none or it did not move. `scales` holds every MPT's AssetScale. */
function balanceChange({
  node: { type, change: kind, fields: after, previous },
  network,
  scales,
}: {
  node: NodeChange;
  network: Network;
  scales: Map<string, number>;
}): BalanceChange | undefined {
  const created = kind === "created";
  const before = created ? {} : previous;
  if (!before) return undefined;
  if (type === "AccountRoot") {
    const change = integerChange({ after: after.Balance, before: before.Balance, created });
    if (change === undefined || typeof after.Account !== "string") return undefined;
    const drops = dropsToXrp(change < 0n ? -change : change);
    return { account: after.Account, asset: { kind: "native", native: nativeOf(network) }, change: change < 0n ? `-${drops}` : drops };
  }
  if (type === "MPToken") {
    // An empty MPTAmount is omitted: a first receipt shows as empty PreviousFields, and other fields alone as no change.
    if (!created && before.MPTAmount === undefined && Object.keys(before).length) return undefined;
    const change = BigInt(String(after.MPTAmount ?? 0)) - BigInt(String(before.MPTAmount ?? 0));
    if (!change || typeof after.Account !== "string" || typeof after.MPTokenIssuanceID !== "string") return undefined;
    return { account: after.Account, asset: { kind: "mpt", id: after.MPTokenIssuanceID }, change: decimalShift(String(change), scales.get(after.MPTokenIssuanceID)!) };
  }
  if (type === "RippleState") {
    const [now, low, high] = [value(after.Balance), issuer(after.LowLimit), issuer(after.HighLimit)];
    const was = created ? "0" : value(before.Balance);
    const currency = readAsset({ json: after.Balance, network });
    if (now === undefined || was === undefined || decimalCompare(now, was) === 0 || !low || !high || currency?.kind !== "issued") return undefined;
    // A trust line's balance is the low account's; negative means the high account holds the tokens.
    const lowHolds = (decimalCompare(now, "0") || decimalCompare(was, "0")) > 0;
    return { account: lowHolds ? low : high, asset: { kind: "issued", currency: currency.currency, issuer: lowHolds ? high : low }, change: lowHolds ? decimalSub(now, was) : decimalSub(was, now) };
  }
  return undefined;
}

function integerChange({ after, before, created }: { after: unknown; before: unknown; created: boolean }): bigint | undefined {
  if (typeof after !== "string" || (!created && typeof before !== "string")) return undefined;
  const change = BigInt(after) - (created ? 0n : BigInt(before as string));
  return change || undefined;
}

const value = (amount: unknown): string | undefined => {
  const text = (amount as { value?: unknown } | undefined)?.value;
  return typeof text === "string" && Number.isFinite(Number(text)) ? text : undefined;
};
const issuer = (limit: unknown): string | undefined => {
  const text = (limit as { issuer?: unknown } | undefined)?.issuer;
  return typeof text === "string" ? text : undefined;
};

/** What the ledger's answer means for whoever is about to sign. */
export function verdict(result: string): "succeeds" | "claims fee only" | "refused" {
  return result === "tesSUCCESS" ? "succeeds" : result.startsWith("tec") ? "claims fee only" : "refused";
}

function formatSimulation({ simulation, type }: { simulation: Simulation; type: string }): string {
  const { network, rpc, ledgerIndex, result, message, feeDrops, changes, objects } = simulation;
  const meaning = {
    succeeds: "it would succeed",
    "claims fee only": "it would be included, take the fee and do nothing else",
    refused: "the network would refuse it",
  }[verdict(result)];
  return [
    `${type} on ${network}, simulated at ledger ${ledgerIndex} via ${rpc}: ${result}, ${meaning}.${result === "tesSUCCESS" ? "" : ` ${message}`}`,
    ...(result === "temDISABLED" ? [`An amendment it needs is not enabled on ${network} (for vaults and lending, xrpl_lending says where they are).`] : []),
    ...(result === LOW_FEE
      ? ["The fee is under what the ledger takes for this transaction right now. If tx_json names a Fee, leave it out and the node fills it in (AMMCreate and AccountDelete cost an owner reserve). If it does not, the ledger is busy: simulate it again in a few seconds."]
      : []),
    `Fee: ${feeDrops === undefined ? "unknown" : `${feeDrops} drops`}`,
    ...(changes.length ? ["Balance changes (the sender's includes the fee):", ...changes.map((c) => `- ${c.account} ${c.change.startsWith("-") ? "" : "+"}${c.change} ${assetId(c.asset)}`)] : []),
    ...(objects.length ? ["Ledger objects:", ...objects.map((o) => `- ${o.change} ${o.type} ${o.id}`)] : []),
    "Nothing was signed or sent. Another transaction landing first can change the outcome.",
  ].join("\n");
}

export const simulateTools: ReadTool[] = [
  readTool({
    name: "xrpl_simulate",
    label: "XRPL simulate",
    description:
      "Dry-run any unsigned XRPL or Xahau transaction on a live node (XLS-69 simulate): the result code the ledger would give now, the fee it needs, every balance change, and the objects it would create. Signs and sends nothing, needs no key. Works for OfferCreate, all AMM transactions, vaults, loan brokers, loans, payments and the rest.",
    promptSnippet: "Dry-run an unsigned transaction: result code, fee, balance changes; nothing is signed",
    promptGuidelines: ["Run xrpl_simulate on a transaction you built before offering it for signing; fix it when the result is not tesSUCCESS."],
    parameters: obj({
      tx_json: obj({ TransactionType: str(), Account: str({ description: "Who would send it" }) }, { open: true, description: "The unsigned transaction. Fee and Sequence may be left out." }),
      network: networkParam,
    }),
    output: obj({
      network: str(),
      rpc: str(),
      ledgerIndex: int(),
      result: str(),
      verdict: oneOf(["succeeds", "claims fee only", "refused"]),
      message: str(),
      feeDrops: nullable(str()),
      changes: arr(obj({ account: str(), asset: str(), change: str() })),
      objects: arr(obj({ change: union([lit("created"), lit("deleted")]), type: str(), id: str() })),
    }),
    async run({ tx_json, network }, context) {
      const simulation = await simulate({ tx: tx_json, network: network ?? context.network, signal: context.signal });
      return {
        text: formatSimulation({ simulation, type: tx_json.TransactionType }),
        structured: {
          ...simulation,
          verdict: verdict(simulation.result),
          feeDrops: simulation.feeDrops ?? null,
          changes: simulation.changes.map((c) => ({ ...c, asset: assetId(c.asset) })),
        },
      };
    },
  }),
];
