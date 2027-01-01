import { arr, bool, compile, int, lit, map, nul, nullable, obj, oneOf, opt, type Static, str, tuple, union, unknown } from "@earendil-works/pi-schema";
import { NETWORK_PRESETS } from "xrp-dev/client";
import { explorerUrl, isNodeError, nativeOf, type Network, NETWORKS, nodeClient, rpcOf } from "../wallet/ledger.ts";
import { formatAmount, isAmountField } from "../wallet/preview.ts";
import { type Platform, readRetired, releaseFor } from "./source.ts";

const request = ({ network, method, params, fetcher }: { network: Network; method: string; params?: object; fetcher?: typeof fetch }) =>
  nodeClient({ url: rpcOf(network), fetch: fetcher, timeoutMs: 15_000 }).request(method, params ?? {});

const HASH = "^[0-9A-Fa-f]{64}$";

// ---------------------------------------------------------------- tx

const TxAnswer = compile(
  obj(
    {
      hash: str({ pattern: HASH }),
      validated: opt(bool()),
      ledger_index: opt(int({ minimum: 1 })),
      ledger_hash: opt(str({ pattern: HASH })),
      close_time_iso: opt(str()),
      ctid: opt(str()),
      meta: opt(obj({ TransactionResult: str(), delivered_amount: opt(unknown()) }, { open: true })),
      tx_json: obj({ TransactionType: str(), Account: str() }, { open: true }),
    },
    { open: true },
  ),
);

const TxBase = {
  network: oneOf(NETWORKS),
  hash: str(),
  type: str(),
  account: str(),
  ledgerHash: nullable(str()),
  closeTime: nullable(str()),
  ctid: nullable(str()),
  fields: map(unknown(), { description: "Transaction fields without the signature and signing key" }),
  deliveredAmount: unknown(),
  explorer: str(),
  rpc: str(),
};
const TxOut = union([
  obj({ ...TxBase, validated: lit(true), result: str(), ledgerIndex: int() }),
  obj({ ...TxBase, validated: lit(false), result: nul({ description: "Not final until validated" }), ledgerIndex: nullable(int()) }),
]);
export type FoundTx = Static<typeof TxOut>;

/** The signature and where the transaction landed (hash, ledger, time): nothing about what it does. */
const NOISE = new Set(["SigningPubKey", "TxnSignature", "hash", "date", "ledger_index", "ctid"]);

/** `answer` is xrpld's `tx` result in API v2; throws when it is not one. */
export function parseTx({ answer, network }: { answer: unknown; network: Network }): FoundTx {
  const checked = TxAnswer.validate(answer);
  if (!checked.ok) throw new Error(`${network} answered tx in an unexpected shape`);
  const a = checked.value;
  const hash = a.hash.toUpperCase();
  const base = {
    network,
    hash,
    type: a.tx_json.TransactionType,
    account: a.tx_json.Account,
    ledgerHash: a.ledger_hash ?? null,
    closeTime: a.close_time_iso ?? null,
    ctid: a.ctid ?? null,
    fields: Object.fromEntries(Object.entries(a.tx_json).filter(([k]) => !NOISE.has(k))),
    deliveredAmount: a.meta?.delivered_amount ?? null,
    explorer: explorerUrl({ network, kind: "tx", id: hash }),
    rpc: rpcOf(network),
  };
  if (a.validated !== true) return { ...base, validated: false, result: null, ledgerIndex: a.ledger_index ?? null };
  if (!a.meta || a.ledger_index === undefined) throw new Error(`${network} answered tx in an unexpected shape: validated without a result or ledger index`);
  return { ...base, validated: true, result: a.meta.TransactionResult, ledgerIndex: a.ledger_index };
}

export const TxOutput = obj({ found: arr(TxOut), notFound: arr(oneOf(NETWORKS)), errors: arr(obj({ network: oneOf(NETWORKS), error: str() })) });
export type TxLookup = Static<typeof TxOutput>;

/** Asks each network's node (all five when `networks` is not given) at once; a node that fails is reported, not fatal. */
export async function lookupTx({
  hash,
  networks = NETWORKS,
  fetcher,
  signal,
}: { hash: string; networks?: readonly Network[]; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<TxLookup> {
  if (!new RegExp(HASH).test(hash)) throw new Error("hash must be 64 hex characters");
  const result: TxLookup = { found: [], notFound: [], errors: [] };
  await Promise.all(
    networks.map(async (network) => {
      try {
        const answer = await request({ network, method: "tx", params: { transaction: hash.toUpperCase(), api_version: 2 }, fetcher });
        result.found.push(parseTx({ answer, network }));
      } catch (error) {
        if (isNodeError(error, "txnNotFound")) result.notFound.push(network);
        else result.errors.push({ network, error: (error as Error).message });
      }
    }),
  );
  signal?.throwIfAborted();
  // xrp-dev's preset order (xrpl:mainnet first), not the wallet's testnet-first menu order.
  const order = (n: Network) => Object.keys(NETWORK_PRESETS).indexOf(n);
  result.found.sort((a, b) => order(a.network) - order(b.network));
  result.notFound.sort((a, b) => order(a) - order(b));
  return result;
}

export function formatTx(tx: FoundTx): string {
  const native = nativeOf(tx.network);
  const status = tx.validated ? `${tx.result} in validated ledger ${tx.ledgerIndex}` : "not yet in a validated ledger";
  const rows: [string, string][] = [
    ["network", tx.network],
    ["type", tx.type],
    ["result", status],
    ["hash", tx.hash],
  ];
  if (tx.closeTime) rows.push(["closed", tx.closeTime]);
  if (tx.ledgerHash) rows.push(["ledger hash", tx.ledgerHash]);
  for (const [k, v] of Object.entries(tx.fields)) {
    if (k === "TransactionType") continue;
    const text = isAmountField(tx.network, k) ? formatAmount({ amount: v, native }) : typeof v === "object" ? JSON.stringify(v) : String(v);
    rows.push([k, text.length > 200 ? `${text.slice(0, 199)}…` : text]);
  }
  if (tx.deliveredAmount !== null) rows.push(["delivered_amount", formatAmount({ amount: tx.deliveredAmount, native })]);
  rows.push(["explorer", tx.explorer], ["source", `tx (api_version 2) via ${tx.rpc}`]);
  const width = Math.max(...rows.map(([k]) => k.length));
  return rows.map(([k, v]) => `${k.padEnd(width)}  ${v}`).join("\n");
}

// ---------------------------------------------------------------- server_definitions

const DefinitionsAnswer = compile(
  obj(
    {
      TRANSACTION_TYPES: map(int()),
      LEDGER_ENTRY_TYPES: map(int()),
      FIELDS: arr(tuple([str(), obj({ type: str() }, { open: true })])),
      hash: opt(str()),
    },
    { open: true },
  ),
);
const InfoAnswer = compile(
  obj(
    {
      info: obj(
        {
          build_version: opt(str()),
          // Clio reports the xrpld it is built on here, and its own version in clio_version, instead of build_version.
          rippled_version: opt(str()),
          clio_version: opt(str()),
          network_id: opt(int()),
          validated_ledger: opt(obj({ seq: int({ minimum: 1 }), hash: str({ pattern: HASH }) }, { open: true })),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);
const FeatureAnswer = compile(obj({ features: map(obj({ name: opt(str()), enabled: bool() }, { open: true })) }, { open: true }));

/** The xrpld or xahaud release a server_info answer reports; throws when it reports none. */
function releaseOf({ network, info }: { network: Network; info: unknown }) {
  const i = InfoAnswer.validate(info);
  const version = i.ok ? (i.value.info.build_version ?? i.value.info.rippled_version) : undefined;
  if (!i.ok || !version) throw new Error(`${network} answered server_info in an unexpected shape`);
  return { info: i.value.info, version };
}

export type Retired = { names: string[]; source: string; note?: string | null } | { error: string };

export const NodeOut = obj({
  network: oneOf(NETWORKS),
  rpc: str(),
  buildVersion: str({ description: "The xrpld or xahaud release; for a Clio node, the xrpld it is built on" }),
  clioVersion: nullable(str({ description: "Set when the node is Clio" })),
  networkId: nullable(int()),
  validatedLedger: nullable(obj({ ledgerIndex: int(), hash: str() }), { description: "The validated ledger the node reported alongside, so a claim cites a point in the chain" }),
  definitionsHash: nullable(str()),
  readAt: str(),
  transactionTypes: map(int()),
  ledgerEntryTypes: map(int()),
  fields: arr(obj({ name: str(), type: str() })),
  amendments: nullable(
    arr(
      obj({
        id: str(),
        name: str(),
        enabled: bool({ description: "true also for retired ones; false with retired null: unknown, as the node says false of retired ones too" }),
        retired: nullable(bool({ description: "Retired in features.macro at the node's release: always on in its code" }), { description: "null: features.macro could not be read" }),
      }),
    ),
    { description: "null: the node did not answer feature, so its amendments are unknown" },
  ),
  retiredSource: nullable(str({ description: "Permalink of the features.macro whose XRPL_RETIRE entries were read" }), { description: "null: not read, see retiredError" }),
  retiredNote: nullable(str({ description: "Set when the node's build has no release of its own, so that retiredSource is the latest release's and can differ from its code" })),
  retiredError: nullable(str()),
});
export type NodeDefinitions = Static<typeof NodeOut>;

export async function readDefinitions({ network, fetcher }: { network: Network; fetcher?: typeof fetch }): Promise<NodeDefinitions> {
  const platform: Platform = network.startsWith("xahau:") ? "xahau" : "xrpl";
  const [defs, [info, retired], feature] = await Promise.all([
    request({ network, method: "server_definitions", fetcher }),
    request({ network, method: "server_info", fetcher }).then(async (info) => {
      const { version } = releaseOf({ network, info });
      const retired: Retired = await releaseFor({ platform, version, fetcher })
        .then(async ({ ref, note }) => ({ ...(await readRetired({ platform, ref, fetcher })), note }))
        .catch((error: unknown) => ({ error: (error as Error).message }));
      return [info, retired] as const;
    }),
    request({ network, method: "feature", fetcher }).catch(() => undefined),
  ]);
  return parseDefinitions({ network, defs, info, feature, retired, readAt: new Date() });
}

export function parseDefinitions({
  network,
  defs,
  info,
  feature,
  retired,
  readAt,
}: { network: Network; defs: unknown; info: unknown; feature: unknown; retired: Retired; readAt: Date }): NodeDefinitions {
  const d = DefinitionsAnswer.validate(defs);
  if (!d.ok) throw new Error(`${network} answered server_definitions in an unexpected shape`);
  const { info: i, version } = releaseOf({ network, info });
  const f = FeatureAnswer.validate(feature);
  const ledger = i.validated_ledger;
  const retiredNames = "names" in retired ? new Set(retired.names) : undefined;
  return {
    network,
    rpc: rpcOf(network),
    buildVersion: version,
    clioVersion: i.clio_version ?? null,
    networkId: i.network_id ?? null,
    validatedLedger: ledger ? { ledgerIndex: ledger.seq, hash: ledger.hash } : null,
    definitionsHash: d.value.hash ?? null,
    readAt: readAt.toISOString(),
    // -1 marks xrpld's "Invalid" placeholders, which are not types.
    transactionTypes: Object.fromEntries(Object.entries(d.value.TRANSACTION_TYPES).filter(([, code]) => code >= 0)),
    ledgerEntryTypes: Object.fromEntries(Object.entries(d.value.LEDGER_ENTRY_TYPES).filter(([, code]) => code >= 0)),
    fields: d.value.FIELDS.filter(([, v]) => v.type !== "Unknown" && v.type !== "Done").map(([name, v]) => ({ name, type: v.type })),
    amendments: f.ok
      ? Object.entries(f.value.features)
          .map(([id, v]) => {
            const isRetired = retiredNames ? retiredNames.has(v.name ?? id) : null;
            return { id, name: v.name ?? id, enabled: v.enabled || isRetired === true, retired: isRetired };
          })
          .sort((a, b) => a.name.localeCompare(b.name))
      : null,
    retiredSource: "source" in retired ? retired.source : null,
    retiredNote: "source" in retired ? (retired.note ?? null) : null,
    retiredError: "error" in retired ? retired.error : null,
  };
}

/** What the node's own word "not enabled" is worth: retired amendments are reported so too. */
export const UNKNOWN_OFF = "unknown: the node says not enabled, which it also says of retired ones";

/** The release of the mainnet node's build: 3.5.0, 2026.12.7-release+4453. */
export async function runningRelease({ platform, fetcher }: { platform: Platform; fetcher?: typeof fetch }): Promise<{ ref: string; refSource: string }> {
  const network = `${platform}:mainnet` as const;
  const { version } = releaseOf({ network, info: await request({ network, method: "server_info", fetcher }) });
  const { ref, note } = await releaseFor({ platform, version, fetcher });
  return { ref, refSource: note ?? `build_version of ${rpcOf(network)}` };
}

export const KINDS = ["transactionTypes", "ledgerEntryTypes", "fields", "amendments"] as const;
export type Kind = (typeof KINDS)[number];

/** The names a node knows of one kind (for amendments, the enabled ones); null when it did not answer `feature`. */
export function namesOf({ defs, kind }: { defs: NodeDefinitions; kind: Kind }): string[] | null {
  switch (kind) {
    case "transactionTypes":
      return Object.keys(defs.transactionTypes).sort();
    case "ledgerEntryTypes":
      return Object.keys(defs.ledgerEntryTypes).sort();
    case "fields":
      return defs.fields.map((f) => f.name).sort();
    case "amendments":
      return defs.amendments && defs.amendments.filter((a) => a.enabled).map((a) => a.name);
  }
}

export const DiffOut = obj({ kind: oneOf(KINDS), onlyA: arr(str()), onlyB: arr(str()), both: int() });
export type Diff = Static<typeof DiffOut>;

/**
 * A kind that one of the nodes did not answer is left out: everything would look like the other's alone. So are
 * amendments when a node's retired list is unread: a retired one would look enabled on one side only.
 */
export function diffDefinitions({ a, b, kinds = KINDS }: { a: NodeDefinitions; b: NodeDefinitions; kinds?: readonly Kind[] }): Diff[] {
  return kinds.flatMap((kind) => {
    const [inA, inB] = [namesOf({ defs: a, kind }), namesOf({ defs: b, kind })];
    if (!inA || !inB || (kind === "amendments" && (!a.retiredSource || !b.retiredSource))) return [];
    const [x, y] = [new Set(inA), new Set(inB)];
    return [{ kind, onlyA: [...x].filter((n) => !y.has(n)), onlyB: [...y].filter((n) => !x.has(n)), both: [...x].filter((n) => y.has(n)).length }];
  });
}

export type NameMatch = { kind: Kind; name: string; detail: string };

/**
 * Where `name` appears, case-insensitive: a transaction type, ledger entry type, field or amendment (not looked up when
 * `amendments` is null). Without an exact name, the names that contain it: "confidential" is not absent when
 * ConfidentialTransfer is there.
 */
export function findName({ defs, name }: { defs: NodeDefinitions; name: string }): NameMatch[] {
  const want = name.trim().toLowerCase();
  const exact = matching({ defs, test: (n) => n.toLowerCase() === want });
  return exact.length || want.length < 3 ? exact : matching({ defs, test: (n) => n.toLowerCase().includes(want) });
}

function matching({ defs, test }: { defs: NodeDefinitions; test: (name: string) => boolean }): NameMatch[] {
  const out: NameMatch[] = [];
  for (const [n, code] of Object.entries(defs.transactionTypes)) if (test(n)) out.push({ kind: "transactionTypes", name: n, detail: `code ${code}` });
  for (const [n, code] of Object.entries(defs.ledgerEntryTypes)) if (test(n)) out.push({ kind: "ledgerEntryTypes", name: n, detail: `code ${code}` });
  for (const f of defs.fields) if (test(f.name)) out.push({ kind: "fields", name: f.name, detail: `type ${f.type}` });
  for (const a of defs.amendments ?? [])
    if (test(a.name)) {
      const state = a.retired ? "enabled (retired, always on)" : a.enabled ? "enabled" : a.retired === null ? UNKNOWN_OFF : "not enabled";
      out.push({ kind: "amendments", name: a.name, detail: `${state}, id ${a.id}` });
    }
  return out;
}

export const sourceLine = (d: NodeDefinitions): string =>
  `${d.network} node ${d.rpc} (${d.clioVersion ? `Clio ${d.clioVersion} on xrpld ` : "build "}${d.buildVersion}${d.validatedLedger ? `, validated ledger ${d.validatedLedger.ledgerIndex} ${d.validatedLedger.hash}` : ""}, server_definitions hash ${d.definitionsHash ?? "n/a"}, read ${d.readAt})`;
