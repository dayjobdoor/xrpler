import { arr, bool, compile, int, map, obj, opt, str, unknown, type Validator } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { fromRippleTime } from "../runtime.ts";
import { clientFor, followMarkers, type Network, rpcOf } from "../wallet/ledger.ts";
import { isoSeconds } from "../text.ts";

// What every reader of the ledger shares: one validated ledger, every later request of the answer pinned to it.

export const rippleTime = (seconds: number): string => isoSeconds(fromRippleTime(seconds));

/** The validated ledger every request of one answer is pinned to. `closeTime` is in seconds since 2000 (the Ripple epoch). */
export interface Pin {
  ledgerIndex: number;
  closeTime: number;
}

const LedgerAnswer = compile(obj({ ledger_index: int({ minimum: 1 }), ledger: obj({ close_time: int() }, { open: true }) }, { open: true }));

export async function pinLedger({ client, rpc, signal }: { client: RpcClient; rpc: string; signal?: AbortSignal }): Promise<Pin> {
  const answer = LedgerAnswer.validate(await client.request("ledger", { ledger_index: "validated" }, { signal }));
  if (!answer.ok) throw new Error(`${rpc} sent an unexpected ledger answer`);
  return { ledgerIndex: answer.value.ledger_index, closeTime: answer.value.ledger.close_time };
}

export interface Context {
  network: Network;
  rpc: string;
  client: RpcClient;
  signal?: AbortSignal;
  ledgerIndex: number;
  /** The validated ledger's close time in Ripple seconds: the parent close time the next transaction is judged by. */
  now: number;
  /** Amendment name → enabled, from `feature`; undefined when the node would not say. */
  features: Map<string, boolean> | undefined;
  /** MPT issuance id → AssetScale, as far as asked. */
  scales: Map<string, Promise<number>>;
}

/** true or false from the node's `feature` answer (an amendment the node does not know cannot be enabled); null when unread. */
export function isEnabled(context: Context, name: string): boolean | null {
  return context.features ? (context.features.get(name) ?? false) : null;
}

export async function ask<T>({ context, method, params, schema }: { context: Context; method: string; params: object; schema: Validator<T> }): Promise<T> {
  const answer = schema.validate(await context.client.request(method, params, { signal: context.signal }));
  if (!answer.ok) throw new Error(`${context.rpc} sent an unexpected ${method} answer`);
  return answer.value;
}

const Features = compile(obj({ features: map(obj({ name: opt(str()), enabled: bool() }, { open: true })) }, { open: true }));

export async function openContext({ network, client = clientFor(network), signal }: { network: Network; client?: RpcClient; signal?: AbortSignal }): Promise<Context> {
  const rpc = rpcOf(network);
  const [pin, features] = await Promise.all([
    pinLedger({ client, rpc, signal }),
    client.request("feature", {}, { signal }).catch(() => undefined),
  ]);
  const list = Features.validate(features);
  return {
    network,
    rpc,
    client,
    signal,
    ledgerIndex: pin.ledgerIndex,
    now: pin.closeTime,
    features: list.ok ? new Map(Object.values(list.value.features).flatMap((f) => (f.name ? [[f.name, f.enabled] as const] : []))) : undefined,
    scales: new Map(),
  };
}

const ObjectsPage = compile(obj({ account_objects: arr(unknown()), marker: opt(unknown()) }, { open: true }));

/** Objects per page we ask for, and how many we follow markers for before reporting the rest as cut. */
const PAGE = 200;
export const MAX_OBJECTS = 600;

/** Every item of a paged answer, following markers up to MAX_OBJECTS. */
export async function allPages<T>(read: (page: { limit: number; marker?: unknown }) => Promise<{ items: T[]; marker?: unknown }>): Promise<{ items: T[]; truncated: boolean }> {
  const items: T[] = [];
  for await (const page of followMarkers((marker) => read({ limit: PAGE, ...marker }))) {
    items.push(...page.items);
    if (items.length >= MAX_OBJECTS) return { items, truncated: page.marker !== undefined };
  }
  return { items, truncated: false };
}

/** account_objects of one type. */
export async function accountObjects<T>({ context, account, type, schema }: { context: Context; account: string; type: string; schema: Validator<T> }): Promise<{ items: T[]; truncated: boolean }> {
  return allPages(async (page) => {
    const { account_objects, marker } = await ask({ context, method: "account_objects", params: { account, type, ledger_index: context.ledgerIndex, ...page }, schema: ObjectsPage });
    const items = account_objects.map((item) => {
      const entry = schema.validate(item);
      if (!entry.ok) throw new Error(`${context.rpc} sent an unexpected ${type} object`);
      return entry.value;
    });
    return { items, marker };
  });
}

/** keylet::fees(): the same on the XRPL and Xahau. */
const FEE_SETTINGS = "4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A651";
const drops = opt(str({ pattern: "^\\d+$" }));
const FeeSettings = compile(
  obj(
    { node: obj({ BaseFeeDrops: drops, ReserveBaseDrops: drops, ReserveIncrementDrops: drops, BaseFee: opt(str({ pattern: "^[0-9A-Fa-f]+$" })), ReserveBase: opt(int()), ReserveIncrement: opt(int()) }, { open: true }) },
    { open: true },
  ),
);

/**
 * What a transaction and a reserve cost at one ledger, in drops. The mainnets have the *Drops fields; a network that has
 * not voted on its fees since the XRPFees amendment (the test networks, 2027-01-01) still has the ones before, BaseFee in hex.
 */
export async function readFeeSettings({ client, rpc, ledgerIndex, signal }: { client: RpcClient; rpc: string; ledgerIndex: number; signal?: AbortSignal }): Promise<{ base: bigint; increment: bigint; baseFee: bigint }> {
  const answer = FeeSettings.validate(await client.request("ledger_entry", { index: FEE_SETTINGS, ledger_index: ledgerIndex }, { signal }));
  const node = answer.ok ? answer.value.node : {};
  const base = node.ReserveBaseDrops ?? node.ReserveBase;
  const increment = node.ReserveIncrementDrops ?? node.ReserveIncrement;
  const baseFee = node.BaseFeeDrops ?? (node.BaseFee === undefined ? undefined : `0x${node.BaseFee}`);
  if (base === undefined || increment === undefined || baseFee === undefined) throw new Error(`${rpc} sent an unexpected FeeSettings answer`);
  return { base: BigInt(base), increment: BigInt(increment), baseFee: BigInt(baseFee) };
}
