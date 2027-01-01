import { arr, bool, compile, int, map, nullable, obj, opt, str } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { abortable, fromRippleTime, get } from "../runtime.ts";
import { cleanText, failureText } from "../text.ts";
import { isNodeError, type MainNetwork, nodeClient, rpcOf } from "../wallet/ledger.ts";
import { type NodeKey, nodeKey, parseNodeKey, readUnl, type Unl } from "./unl.ts";

// Singleton ledger objects: keylet::amendments() and keylet::negativeUNL(), the same on the XRPL and Xahau.
const AMENDMENTS_INDEX = "7DB0788C020F02780A673DC74757F23823FA3014C1866E72CC4CD8B226CD6EF4";
const NEGATIVE_UNL_INDEX = "2E8A59AA9D3B5B186B0B9E0F62E6C02587CA74A4D778938E957B6357D364B244";

/** How long a majority must hold: kDefaultAmendmentMajorityTime in xrpld (2 weeks), defaultAmendmentMajorityTime in xahaud (5 days). */
export const MAJORITY_DAYS: Record<MainNetwork, number> = { "xrpl:mainnet": 14, "xahau:mainnet": 5 };

/** xrpl.org's Validator History Service: keyless, and the only public record of each validator's votes. */
const VHS = "https://data.xrpl.org/v1/network";
const VHS_CHAIN: Record<MainNetwork, string> = { "xrpl:mainnet": "main", "xahau:mainnet": "xahau-main" };

const AmendmentsEntry = compile(
  obj(
    {
      ledger_index: int(),
      ledger_hash: str(),
      node: obj(
        {
          Amendments: opt(arr(str())),
          PreviousTxnID: opt(str()),
          Majorities: opt(arr(obj({ Majority: obj({ Amendment: str(), CloseTime: int() }, { open: true }) }, { open: true }))),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);
/** Its Flags say what it records: a majority won (65536) or lost (131072), none for an activation. */
const EnableAmendment = compile(
  obj(
    {
      Amendment: str(),
      Flags: opt(int()),
      date: int(),
      ledger_index: int(),
      meta: obj({ AffectedNodes: arr(obj({ ModifiedNode: opt(obj({ LedgerIndex: str(), PreviousTxnID: opt(str()) }, { open: true })) }, { open: true })) }, { open: true }),
    },
    { open: true },
  ),
);
const NegativeUnlEntry = compile(
  obj(
    {
      node: obj(
        {
          DisabledValidators: opt(arr(obj({ DisabledValidator: obj({ PublicKey: str(), FirstLedgerSequence: int() }, { open: true }) }, { open: true }))),
          ValidatorToDisable: opt(str()),
          ValidatorToReEnable: opt(str()),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);
const Features = compile(obj({ features: map(obj({ name: opt(str()), enabled: bool(), supported: bool() }, { open: true })) }, { open: true }));
const VhsVotes = compile(
  obj(
    {
      amendments: arr(
        obj(
          {
            id: str(),
            name: nullable(str()),
            voted: opt(nullable(obj({ validators: arr(obj({ signing_key: str(), ledger_index: str({ pattern: "^\\d+$" }) }, { open: true })) }, { open: true }))),
            date: opt(nullable(str())),
            ledger_index: opt(nullable(int())),
            tx_hash: opt(nullable(str())),
            rippled_version: opt(nullable(str())),
          },
          { open: true },
        ),
      ),
    },
    { open: true },
  ),
);
const VhsValidators = compile(
  obj(
    {
      validators: arr(
        obj(
          {
            master_key: nullable(str()),
            signing_key: str(),
            server_version: opt(nullable(str())),
            agreement_24h: opt(nullable(obj({ score: str() }, { open: true }))),
          },
          { open: true },
        ),
      ),
    },
    { open: true },
  ),
);

/** The transactions read back from the Amendments object for Xahau's activations: about a quarter of 2026's changes. */
const MAX_CHANGES = 16;

export interface LedgerAmendments {
  rpc: string;
  ledgerIndex: number;
  hash: string;
  enabled: string[];
  majorities: { id: string; since: Date }[];
  /** Validators the network has turned off for missing validations, and the pending changes; master keys. */
  negativeUnl: { disabled: NodeKey[]; toDisable: NodeKey | undefined; toReEnable: NodeKey | undefined };
  /** From the node's `feature` answer; undefined when the node will not give it. */
  names: Map<string, string> | undefined;
  /** Undefined on the XRPL, whose VHS has all of them, and where the caller asked for no dates. */
  activations?: LedgerActivations;
}

/** Xahau's latest activations, read back from the ledger; `error` says why the reading stopped before its limit. */
export interface LedgerActivations {
  found: Map<string, Activation>;
  error: string | undefined;
}

/**
 * The latest activations as the ledger tells them: each change of the Amendments object names the one before it.
 * ponytail: one request after another, as each answer names the next; a VHS that dates Xahau's would replace it.
 */
export async function readActivations({ client, last, signal }: { client: RpcClient; last: string | undefined; signal?: AbortSignal }): Promise<LedgerActivations> {
  const found = new Map<string, Activation>();
  let id = last;
  try {
    for (let i = 0; id && i < MAX_CHANGES; i++) {
      const change = EnableAmendment.validate(await client.request("tx", { transaction: id }, { signal }));
      if (!change.ok) throw new Error(`transaction ${id} is no EnableAmendment`);
      const { Amendment, Flags, date, ledger_index: ledger, meta } = change.value;
      if (!Flags) found.set(Amendment, { date: fromRippleTime(date), ledgerIndex: ledger, tx: id });
      id = meta.AffectedNodes.find(({ ModifiedNode }) => ModifiedNode?.LedgerIndex === AMENDMENTS_INDEX)?.ModifiedNode?.PreviousTxnID;
    }
  } catch (error) {
    signal?.throwIfAborted();
    // The newest come first, so what was read before still stands.
    return { found, error: failureText(error) };
  }
  return { found, error: undefined };
}

/** The Amendments and NegativeUNL objects of one validated ledger: what the network itself has recorded. */
async function readLedgerAmendments({ network, dates, client, signal, fetcher }: { network: MainNetwork; dates: boolean; client?: RpcClient; signal?: AbortSignal; fetcher: typeof fetch }): Promise<LedgerAmendments> {
  const rpc = rpcOf(network);
  client ??= nodeClient({ url: rpc, fetch: fetcher });
  const entry = AmendmentsEntry.validate(await client.request("ledger_entry", { index: AMENDMENTS_INDEX, ledger_index: "validated" }, { signal }));
  if (!entry.ok) throw new Error("ledger_entry Amendments sent an unexpected answer");
  const { ledger_index: ledgerIndex, ledger_hash: hash, node: amendments } = entry.value;
  const [nunl, features, activations] = await Promise.all([
    client.request("ledger_entry", { index: NEGATIVE_UNL_INDEX, ledger_index: ledgerIndex }, { signal }).catch((error: unknown) => {
      // No NegativeUNL object means no validator is disabled.
      if (isNodeError(error, "entryNotFound")) return { node: {} };
      throw error;
    }),
    client.request("feature", {}, { signal }).catch(() => undefined),
    dates && network === "xahau:mainnet" ? readActivations({ client, last: amendments.PreviousTxnID, signal }) : undefined,
  ]);
  const negative = NegativeUnlEntry.validate(nunl);
  if (!negative.ok) throw new Error("ledger_entry NegativeUNL sent an unexpected answer");
  const feature = Features.validate(features);
  const key = (hex: string | undefined) => (hex ? nodeKey(hex) : undefined);
  return {
    rpc,
    ledgerIndex,
    hash,
    enabled: amendments.Amendments ?? [],
    majorities: (amendments.Majorities ?? []).map(({ Majority }) => ({ id: Majority.Amendment, since: fromRippleTime(Majority.CloseTime) })),
    negativeUnl: {
      disabled: (negative.value.node.DisabledValidators ?? []).map(({ DisabledValidator }) => nodeKey(DisabledValidator.PublicKey)),
      toDisable: key(negative.value.node.ValidatorToDisable),
      toReEnable: key(negative.value.node.ValidatorToReEnable),
    },
    names: feature.ok ? new Map(Object.entries(feature.value.features).flatMap(([id, f]) => (f.name ? [[id, cleanText(f.name, 100) ?? id] as const] : []))) : undefined,
    activations,
  };
}

export interface ValidatorInfo {
  /** 0-100. */
  agreement24hPercent: number | undefined;
  serverVersion: string | undefined;
}

export interface VoteRecord {
  status: "read";
  source: string;
  /** The newest ledger whose validations carried votes: validators vote in the ledger before each flag ledger (every 256th). */
  votingLedger: number;
  /** Amendment id → master keys of the validators voting yes, by their last flag-ledger validation. */
  yes: Map<string, Set<NodeKey>>;
  /** Empty on Xahau, where the VHS names Xahau amendments "Unknown" and mixes in XRPL's activations as Xahau's. */
  names: Map<string, string>;
  activations: Map<string, Activation>;
  /** The oldest xrpld release that supports each amendment, as the VHS says. */
  minVersions: Map<string, string>;
  validators: Map<NodeKey, ValidatorInfo>;
}

export interface Activation {
  date: Date;
  ledgerIndex: number;
  tx: string;
}

async function getJson(url: string, fetcher: typeof fetch): Promise<unknown> {
  const response = await get({ url, fetcher, timeoutMs: 20_000 });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/**
 * Validators publish their votes only in flag-ledger validations, which no ledger object keeps; the VHS records them.
 * Its votes name signing keys, mapped here to master keys through the UNL's manifests and the VHS's own key table.
 */
export async function readVotes({ network, unl, fetcher = fetch }: { network: MainNetwork; unl: Unl; fetcher?: typeof fetch }): Promise<VoteRecord> {
  const chain = VHS_CHAIN[network];
  const [votesJson, validatorsJson] = await Promise.all([getJson(`${VHS}/amendments/vote/${chain}`, fetcher), getJson(`${VHS}/validators/${chain}`, fetcher)]);
  const votes = VhsVotes.validate(votesJson);
  const known = VhsValidators.validate(validatorsJson);
  if (!votes.ok || !known.ok) throw new Error("data.xrpl.org sent an unexpected answer");
  const master = new Map<string, NodeKey>();
  const validators = new Map<NodeKey, ValidatorInfo>();
  for (const v of known.value.validators) {
    const key = v.master_key ? parseNodeKey(v.master_key) : undefined;
    if (!key) continue;
    master.set(v.signing_key, key);
    // The VHS's score is a ratio (0-1).
    const score = v.agreement_24h ? Number(v.agreement_24h.score) * 100 : Number.NaN;
    validators.set(key, { agreement24hPercent: Number.isFinite(score) ? score : undefined, serverVersion: cleanText(v.server_version, 64) });
  }
  for (const v of unl.validators) master.set(v.signing, v.master);
  let votingLedger = 0;
  const yes = new Map<string, Set<NodeKey>>();
  for (const amendment of votes.value.amendments) {
    if (!amendment.voted) continue;
    const voters = new Set<NodeKey>();
    for (const vote of amendment.voted.validators) {
      const key = master.get(vote.signing_key);
      if (key) voters.add(key);
      votingLedger = Math.max(votingLedger, Number(vote.ledger_index));
    }
    yes.set(amendment.id, voters);
  }
  const source = `${VHS}/amendments/vote/${chain}`;
  if (network === "xahau:mainnet") return { status: "read", source, votingLedger, yes, names: new Map(), activations: new Map(), minVersions: new Map(), validators };
  const names = new Map<string, string>();
  const activations = new Map<string, Activation>();
  const minVersions = new Map<string, string>();
  for (const a of votes.value.amendments) {
    if (a.name && a.name !== "Unknown") names.set(a.id, cleanText(a.name, 100) ?? a.id);
    const date = a.date ? new Date(a.date) : undefined;
    if (date && Number.isFinite(date.getTime()) && a.ledger_index && /^[0-9A-F]{64}$/i.test(a.tx_hash ?? ""))
      activations.set(a.id, { date, ledgerIndex: a.ledger_index, tx: a.tx_hash!.toUpperCase() });
    if (/^\d+\.\d+\.\d+$/.test(a.rippled_version ?? "")) minVersions.set(a.id, a.rippled_version!);
  }
  return { status: "read", source, votingLedger, yes, names, activations, minVersions, validators };
}

export interface Majority {
  since: Date;
  activates: Date;
}

export interface PendingAmendment {
  id: string;
  name: string;
  /** UNL validators voting yes; undefined when the votes could not be read. */
  voters: NodeKey[] | undefined;
  majority: Majority | undefined;
  minVersion: string | undefined;
}

export interface NetworkReport {
  network: MainNetwork;
  ledger: LedgerAmendments;
  unl: Unl;
  votes: VoteRecord | { status: "failed"; source: string; error: string };
  enabled: { id: string; name: string; enabledAt: Activation | undefined }[];
  pending: PendingAmendment[];
  /** xrpld's AmendmentSet: more than floor(80% of trusted validations) yes votes, when every UNL validator not on the negative UNL validates. Undefined when no validator list could be read. */
  threshold: { needed: number; of: number } | undefined;
  /** UNL validators seen voting yes for anything: a validator voting for nothing is indistinguishable from an unseen one. */
  votesSeen: number | undefined;
  /** What each validator on the list votes yes for and is not enabled, by name: also one on the negative UNL, whose votes count for nothing. */
  votesFor: Map<NodeKey, string[]> | undefined;
}

export function threshold(unlSize: number): { needed: number; of: number } {
  return { needed: unlSize <= 1 ? 1 : Math.floor((unlSize * 80) / 100) + 1, of: unlSize };
}

/** Validations that make a ledger final, as xrpld's calculateQuorum counts them; not the votes an amendment needs. */
export function quorum({ unlSize, disabled }: { unlSize: number; disabled: number }): number {
  return Math.max(Math.ceil(((unlSize - disabled) * 80) / 100), Math.ceil((unlSize * 60) / 100));
}

/** What the ledger holds is reported even when no validator list or no votes could be read; `unlRequired` throws without a list. `dates: false` leaves out when Xahau's amendments went live, some seconds of reading. */
export async function readNetworkReport({
  network,
  unlRequired = false,
  dates = true,
  client,
  signal,
  fetcher = abortable(signal),
}: { network: MainNetwork; unlRequired?: boolean; dates?: boolean; client?: RpcClient; signal?: AbortSignal; fetcher?: typeof fetch }): Promise<NetworkReport> {
  const [ledger, unl] = await Promise.all([readLedgerAmendments({ network, dates, client, signal, fetcher }), readUnl({ network, fetcher })]);
  const failed = (error: string) => ({ status: "failed" as const, source: `${VHS}/amendments/vote/${VHS_CHAIN[network]}`, error });
  let votes: NetworkReport["votes"];
  if (unl.validators.length) votes = await readVotes({ network, unl, fetcher }).catch((error: unknown) => failed(failureText(error)));
  else {
    signal?.throwIfAborted();
    if (unlRequired) throw new Error(`no validator list could be read: ${unl.lists.map((l) => (l.ok ? l.site : l.error)).join("; ")}`);
    votes = failed("not read, as no validator list says whose votes count");
  }
  // An aborted read of names, a list or the votes is caught above, and would be reported as that source failing.
  signal?.throwIfAborted();
  return buildReport({ network, ledger, unl, votes });
}

/** Pending means not enabled in the ledger and either holding a majority or voted for by at least one UNL validator. */
export function buildReport({ network, ledger, unl, votes }: Pick<NetworkReport, "network" | "ledger" | "unl" | "votes">): NetworkReport {
  const read = votes.status === "read" ? votes : undefined;
  const names = new Map([...(read?.names ?? []), ...(ledger.names ?? [])]);
  const name = (id: string) => names.get(id) ?? cleanText(id, 9) ?? "?";
  const enabled = new Set(ledger.enabled);
  // xrpld leaves validators on the negative UNL out of the trusted set and the yes votes (negativeUNLFilter, AmendmentTable getVotes).
  const disabled = new Set(ledger.negativeUnl.disabled);
  const inUnl = new Set(unl.validators.map((v) => v.master).filter((key) => !disabled.has(key)));
  const majorities = new Map(ledger.majorities.map(({ id, since }) => [id, { since, activates: new Date(since.getTime() + MAJORITY_DAYS[network] * 86_400_000) }]));
  const unlYes = (id: string) => (read ? [...(read.yes.get(id) ?? [])].filter((key) => inUnl.has(key)) : undefined);
  const ids = new Set([...majorities.keys(), ...(read ? [...read.yes.keys()].filter((id) => (unlYes(id)?.length ?? 0) > 0) : [])]);
  // ponytail: a vote counts at whatever voting ledger the VHS last saw it; a stale one is not aged out.
  const pending = [...ids]
    .filter((id) => !enabled.has(id))
    .map((id) => ({ id, name: name(id), voters: unlYes(id), majority: majorities.get(id), minVersion: read?.minVersions.get(id) }))
    .sort((a, b) => (a.majority?.activates.getTime() ?? Infinity) - (b.majority?.activates.getTime() ?? Infinity) || (b.voters?.length ?? 0) - (a.voters?.length ?? 0));
  return {
    network,
    ledger,
    unl,
    votes,
    // An activation the VHS dates after the ledger read is not this ledger's.
    enabled: ledger.enabled
      .map((id) => {
        const at = (ledger.activations?.found ?? read?.activations)?.get(id);
        return { id, name: name(id), enabledAt: at && at.ledgerIndex <= ledger.ledgerIndex ? at : undefined };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    pending,
    threshold: unl.validators.length ? threshold(inUnl.size) : undefined,
    votesSeen: read ? new Set([...read.yes.values()].flatMap((set) => [...set]).filter((key) => inUnl.has(key))).size : undefined,
    votesFor: read && new Map(unl.validators.map(({ master }) => [master, [...read.yes].flatMap(([id, voters]) => (voters.has(master) && !enabled.has(id) ? [name(id)] : [])).sort()])),
  };
}
