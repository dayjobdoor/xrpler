import { arr, bool, compile, int, map, nullable, obj, opt, type Static, str } from "@earendil-works/pi-schema";
import { dropsToXrp } from "xrp-dev/codec";
import { decimalCompare, decimalDiv, decimalMul, decimalShift } from "../decimal.ts";
import { ask, type Context, rippleTime } from "./read.ts";
import { cleanText, failureText, hexToText } from "../text.ts";

// What Xahau adds to an account: hooks, Cron and balance rewards, by the rules of xahaud 2026.12.7-release+4453
// (applyHook.cpp canHookTT for HookOn and HookCanEmit, hook/genesis/reward.c for the reward).

export const GENESIS = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const ZERO_NAMESPACE = "0".repeat(64);
const TT_HOOK_SET = 22n;

/**
 * The transaction types a HookOn (or HookCanEmit) field lets through, by name. A cleared bit lets its type through,
 * except SetHook's (22), which lets it through when set.
 */
export function hookTypes({ field, types }: { field: string; types: Record<string, number> }): { on: string[]; off: string[] } {
  const blocked = BigInt(`0x${field}`) ^ (1n << TT_HOOK_SET);
  const set = { on: [] as string[], off: [] as string[] };
  for (const [name, code] of Object.entries(types).sort(([, a], [, b]) => a - b)) {
    if (code >= 0 && code < 256) set[(blocked >> BigInt(code)) & 1n ? "off" : "on"].push(name);
  }
  return set;
}

/** A hook's 8-byte XFL state value (stored little-endian, as hooks write it) as an exact decimal; undefined if malformed. */
export function xflDecimal(hex: string): string | undefined {
  if (!/^[0-9A-Fa-f]{16}$/.test(hex)) return undefined;
  const v = BigInt(`0x${hex.match(/../g)!.reverse().join("")}`);
  if (v === 0n) return "0";
  if (v >> 63n) return undefined;
  const mantissa = v & ((1n << 54n) - 1n);
  const exponent = Number((v >> 54n) & 0xffn) - 97;
  const value = exponent >= 0 ? String(mantissa * 10n ** BigInt(exponent)) : decimalShift(String(mantissa), -exponent);
  return (v >> 62n) & 1n ? value : `-${value}`;
}

const TypeSet = obj({ on: arr(str()), off: arr(str({ description: "The node's other transaction types" })) });

export const HookView = obj({
  hash: str(),
  namespace: str(),
  hookOnIncoming: str({ description: "HookOn as hex; HookOnIncoming when the hook tells directions apart" }),
  hookOnOutgoing: str({ description: "Equal to hookOnIncoming unless the hook tells directions apart" }),
  firesOn: nullable(obj({ incoming: TypeSet, outgoing: TypeSet }), { description: "Transaction type names; null when the node's server_definitions could not be read" }),
  canEmit: nullable(TypeSet, { description: "Transaction types it may emit; null as above" }),
  parameters: arr(obj({ name: str(), value: str({ description: "Text when printable, else hex prefixed 0x" }) })),
  fee: nullable(str({ description: "The definition's fee, in XAH; null when the definition could not be read" })),
  references: nullable(int({ description: "How many hook slots use this definition (ReferenceCount)" })),
});
export type HookView = Static<typeof HookView>;

export const CronView = obj({
  next: str({ description: "When it fires next (StartTime)" }),
  delaySeconds: int(),
  repeatsLeft: int(),
});

export const RewardsView = obj({
  optedIn: bool(),
  rate: nullable(str({ description: "RR, the share per claim, from genesis hook state" })),
  delaySeconds: nullable(int({ description: "RD, seconds between claims, from genesis hook state" })),
  nextClaim: nullable(str()),
  claimableNow: nullable(bool()),
  estimate: nullable(str({ description: "XAH an accepted ClaimReward would mint at the read ledger by reward.c's formula, fee refund left out; an estimate" })),
});
export type RewardsView = Static<typeof RewardsView>;

const HookEntry = compile(
  obj(
    {
      Hook: obj(
        {
          HookHash: str({ pattern: "^[0-9A-Fa-f]{64}$" }),
          HookNamespace: opt(str()),
          HookOn: opt(str({ pattern: "^[0-9A-Fa-f]{64}$" })),
          HookOnIncoming: opt(str({ pattern: "^[0-9A-Fa-f]{64}$" })),
          HookOnOutgoing: opt(str({ pattern: "^[0-9A-Fa-f]{64}$" })),
          HookCanEmit: opt(str({ pattern: "^[0-9A-Fa-f]{64}$" })),
          HookParameters: opt(arr(obj({ HookParameter: obj({ HookParameterName: opt(str()), HookParameterValue: opt(str()) }, { open: true }) }, { open: true }))),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);
const Definitions = compile(obj({ TRANSACTION_TYPES: map(int()) }, { open: true }));
const HookDefinition = compile(obj({ node: obj({ Fee: opt(str({ pattern: "^\\d+$" })), ReferenceCount: opt(str({ pattern: "^[0-9A-Fa-f]+$" })) }, { open: true }) }, { open: true }));
const CronEntry = compile(obj({ node: obj({ StartTime: int(), DelaySeconds: opt(int()), RepeatCount: opt(int()) }, { open: true }) }, { open: true }));
const HookState = compile(obj({ node: obj({ HookStateData: str() }, { open: true }) }, { open: true }));

const paramText = (hex: string | undefined): string => {
  if (!hex) return "";
  const text = hexToText(hex);
  return text !== undefined && /^[\x20-\x7e]+$/.test(text) ? cleanText(text, 100)! : `0x${hex.toUpperCase()}`;
};

/** The hooks account_info listed with `hooks: true` (each already merged with its definition), decoded. */
export async function readHooks({ context, hooks, failed }: { context: Context; hooks: unknown[]; failed: string[] }): Promise<HookView[]> {
  const entries = hooks.flatMap((hook) => {
    // Empty slots come back as {} or "".
    const entry = HookEntry.validate(hook);
    return entry.ok ? [entry.value.Hook] : [];
  });
  if (!entries.length) return [];
  const [types, definitions] = await Promise.all([
    ask({ context, method: "server_definitions", params: {}, schema: Definitions }).then(
      (answer) => answer.TRANSACTION_TYPES,
      (error: unknown) => (failed.push(`server_definitions: ${failureText(error)}`), undefined),
    ),
    Promise.all(
      [...new Set(entries.map((hook) => hook.HookHash.toUpperCase()))].map(async (hash) => {
        const answer = await ask({ context, method: "ledger_entry", params: { hook_definition: hash, ledger_index: context.ledgerIndex }, schema: HookDefinition }).catch((error: unknown) => {
          context.signal?.throwIfAborted();
          failed.push(`hook definition ${hash.slice(0, 8)}: ${failureText(error)}`);
          return undefined;
        });
        return [hash, answer?.node] as const;
      }),
    ).then((list) => new Map(list)),
  ]);
  return entries.map((hook) => {
    const incoming = (hook.HookOnIncoming ?? hook.HookOn ?? ZERO_NAMESPACE).toUpperCase();
    const outgoing = (hook.HookOnOutgoing ?? hook.HookOn ?? ZERO_NAMESPACE).toUpperCase();
    // account_info fills in the default (any type) when neither the hook nor its definition sets one.
    const canEmit = (hook.HookCanEmit ?? (1n << TT_HOOK_SET).toString(16).padStart(64, "0")).toUpperCase();
    const definition = definitions.get(hook.HookHash.toUpperCase());
    return {
      hash: hook.HookHash.toUpperCase(),
      namespace: (hook.HookNamespace ?? ZERO_NAMESPACE).toUpperCase(),
      hookOnIncoming: incoming,
      hookOnOutgoing: outgoing,
      firesOn: types ? { incoming: hookTypes({ field: incoming, types }), outgoing: hookTypes({ field: outgoing, types }) } : null,
      canEmit: types ? hookTypes({ field: canEmit, types }) : null,
      parameters: (hook.HookParameters ?? []).map(({ HookParameter: p }) => ({ name: paramText(p.HookParameterName), value: paramText(p.HookParameterValue) })),
      fee: definition?.Fee === undefined ? null : dropsToXrp(definition.Fee),
      references: definition?.ReferenceCount === undefined ? null : Number.parseInt(definition.ReferenceCount, 16),
    };
  });
}

export async function readCron({ context, id }: { context: Context; id: string }): Promise<Static<typeof CronView>> {
  const { node } = await ask({ context, method: "ledger_entry", params: { index: id, ledger_index: context.ledgerIndex }, schema: CronEntry });
  return { next: rippleTime(node.StartTime), delaySeconds: node.DelaySeconds ?? 0, repeatsLeft: node.RepeatCount ?? 0 };
}

export interface RewardFields {
  Balance: string;
  RewardAccumulator?: string;
  RewardLgrFirst?: number;
  RewardLgrLast?: number;
  RewardTime?: number;
}

/** RR and RD as the reward hook reads them: genesis hook state, namespace 0, keys "RR" and "RD". */
export async function readRewardRule(context: Context): Promise<{ rate: string; delay: string }> {
  const read = async (key: string) => {
    const keyHex = [...key].map((c) => c.charCodeAt(0).toString(16)).join("").padStart(64, "0");
    const { node } = await ask({ context, method: "ledger_entry", params: { hook_state: { account: GENESIS, key: keyHex, namespace_id: ZERO_NAMESPACE }, ledger_index: context.ledgerIndex }, schema: HookState });
    const value = xflDecimal(node.HookStateData);
    if (value === undefined) throw new Error(`genesis state ${key} is not an XFL: ${node.HookStateData}`);
    return value;
  };
  const [rate, delay] = await Promise.all([read("RR"), read("RD")]);
  return { rate, delay };
}

/**
 * reward.c's claim, worked out at the read ledger: RR × (RewardAccumulator + whole XAH × ledgers since RewardLgrLast)
 * ÷ ledgers since RewardLgrFirst, cut to drops. `rule` undefined: RR and RD could not be read.
 */
export function rewardsOf({ root, rule, context }: { root: RewardFields; rule: { rate: string; delay: string } | undefined; context: Pick<Context, "ledgerIndex" | "now"> }): RewardsView {
  const optedIn = root.RewardTime !== undefined && root.RewardLgrFirst !== undefined;
  const off = { optedIn, rate: rule?.rate ?? null, delaySeconds: rule ? Number(rule.delay.split(".")[0]) : null, nextClaim: null, claimableNow: null, estimate: null };
  if (!optedIn || !rule) return off;
  // Governance turns rewards off by setting either to 0 (or less); the hook then refuses every claim.
  if (decimalCompare(rule.rate, "0") <= 0 || decimalCompare(rule.delay, "0") <= 0) return { ...off, claimableNow: false };
  const delay = Number(rule.delay.split(".")[0]);
  const ready = root.RewardTime! + delay;
  const accumulator = BigInt(`0x${root.RewardAccumulator ?? "0"}`);
  const first = BigInt(root.RewardLgrFirst!);
  const last = BigInt(root.RewardLgrLast ?? root.RewardLgrFirst!);
  const current = BigInt(context.ledgerIndex);
  const whole = BigInt(root.Balance) / 1_000_000n;
  const total = accumulator + (whole > 0n && current > last ? whole * (current - last) : 0n);
  return {
    ...off,
    delaySeconds: delay,
    nextClaim: rippleTime(ready),
    claimableNow: context.now >= ready,
    estimate: current > first ? decimalDiv(decimalMul(rule.rate, String(total)), String(current - first), 6) : null,
  };
}
