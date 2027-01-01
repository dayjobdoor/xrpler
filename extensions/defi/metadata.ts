import { compile, int, map, obj, opt, type Static, str, union, unknown } from "@earendil-works/pi-schema";
import { isNodeError } from "../wallet/ledger.ts";

// What a transaction, real or simulated, did to the ledger: one node per entry it touched.

export type Fields = Record<string, unknown>;
const Node = obj({ LedgerEntryType: str(), LedgerIndex: str(), FinalFields: opt(map(unknown())), PreviousFields: opt(map(unknown())), NewFields: opt(map(unknown())) }, { open: true });
export const AffectedNode = union([obj({ CreatedNode: Node }), obj({ ModifiedNode: Node }), obj({ DeletedNode: Node })]);
export type AffectedNode = Static<typeof AffectedNode>;

export interface NodeChange {
  change: "created" | "modified" | "deleted";
  type: string;
  id: string;
  /** The entry's last fields: as created, as left, or as they were when it was deleted. */
  fields: Fields;
  /** The earlier values of what changed; undefined when nothing did but the entry's place in a directory. */
  previous: Fields | undefined;
}

export function nodeChange(node: AffectedNode): NodeChange {
  const [change, entry] = "CreatedNode" in node ? (["created", node.CreatedNode] as const) : "DeletedNode" in node ? (["deleted", node.DeletedNode] as const) : (["modified", node.ModifiedNode] as const);
  return { change, type: entry.LedgerEntryType, id: entry.LedgerIndex, fields: (change === "created" ? entry.NewFields : entry.FinalFields) ?? {}, previous: entry.PreviousFields };
}

const Issuance = compile(obj({ node: obj({ AssetScale: opt(int({ minimum: 0 })) }, { open: true }) }, { open: true }));

/**
 * Decimals of an MPT: the ledger counts holdings in its smallest unit, and only the issuance says how small that is. 0
 * when there is no issuance to ask: destroyed, which needs every holding to be empty, or not made yet. For amounts moved in
 * the past pass `thenLedger`, a ledger of that time: a destroyed issuance is still there.
 */
export async function readAssetScale({ id, ledgerIndex, thenLedger, request }: { id: string; ledgerIndex: number | "validated" | "current"; thenLedger?: number; request: (method: string, params: object) => Promise<unknown> }): Promise<number> {
  const answer = await request("ledger_entry", { mpt_issuance: id, ledger_index: ledgerIndex }).catch((error: unknown) => {
    if (isNodeError(error, "entryNotFound")) return undefined;
    throw error;
  });
  if (answer === undefined) return thenLedger === undefined ? 0 : readAssetScale({ id, ledgerIndex: thenLedger, request });
  const issuance = Issuance.validate(answer);
  if (!issuance.ok) throw new Error(`The node sent an unexpected issuance for MPT ${id}`);
  return issuance.value.node.AssetScale ?? 0;
}
