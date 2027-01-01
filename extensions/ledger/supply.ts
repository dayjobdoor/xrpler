import { arr, compile, int, num, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { decimalAdd, decimalShift, decimalSub } from "../decimal.ts";
import { abortable, fromRippleTime, get, named } from "../runtime.ts";
import { clientFor, followMarkers, isNodeError, type MainNetwork, rpcOf } from "../wallet/ledger.ts";
import type { LookupHost } from "../nft/resolve.ts";
import { cleanText, failureText } from "../text.ts";
import { readFeeSettings } from "./read.ts";
import { type IssuerToml, readIssuerToml } from "./toml.ts";

const GENESIS_XRP = "100000000000";
/** About a day of ledgers at ~3.9 s each. */
const DAY_LEDGERS = 22_000;
const ESCROW_FRESH_MS = 10 * 60_000;
/** Ripple's wallets hold about a dozen escrows each; this many pages means the node is looping. */
const MAX_PAGES = 20;
export const XAHAU_SUPPLY_URL = "https://data.xahau.network/v1/ledgers/supply_info";
const ESCROW_WALLET = /^Ripple Escrow Wallet\b/;

const drops = str({ pattern: "^\\d+$" });
const Header = compile(obj({ ledger: obj({ ledger_index: str({ pattern: "^\\d+$" }), close_time: int(), total_coins: drops }, { open: true }) }, { open: true }));
const FeeAnswer = compile(
  obj(
    {
      ledger_current_index: int(),
      current_ledger_size: drops,
      current_queue_size: drops,
      expected_ledger_size: drops,
      drops: obj({ open_ledger_fee: drops, median_fee: drops, minimum_fee: drops }, { open: true }),
    },
    { open: true },
  ),
);
const EscrowPage = compile(
  obj({ account_objects: arr(obj({ Account: str(), Amount: unknown(), FinishAfter: opt(int()), PreviousTxnLgrSeq: int() }, { open: true })), marker: opt(unknown()) }, { open: true }),
);
const AccountInfo = compile(obj({ account_data: obj({ Balance: drops }, { open: true }) }, { open: true }));
const amount = num({ minimum: 0 });
const XahauSupply = compile(
  obj(
    {
      ledger: int(),
      closeTimeHuman: str(),
      xahExisting: amount,
      xah: obj({ xahInCirculation: amount, xahInTreasuryLocked: amount, xahInBlackholedAccounts: amount, xahInEscrow: amount }, { open: true }),
    },
    { open: true },
  ),
);

const toNative = (value: string): string => decimalShift(value, 6);

export interface LedgerPoint {
  ledgerIndex: number;
  closeTime: Date;
  /** Native units, exact. */
  totalCoins: string;
}

export interface Fees {
  ledgerIndex: number;
  openLedgerDrops: string;
  medianDrops: string;
  minimumDrops: string;
  queued: number;
  inOpenLedger: number;
  expected: number;
}

/** Read whole or not at all: the nulls are the tool's own output, so one that could not be read is never shown as 0. */
export type EscrowWallet = { address: string; name: string } & (
  | { escrowed: string; escrows: number; liquid: string; error: null }
  | { escrowed: null; escrows: null; liquid: null; error: string }
);

export interface EscrowRead {
  /** Whether every wallet was read. Not a `status`: a model took "complete" to mean the escrow had ended. */
  allWalletsRead: boolean;
  toml: string;
  ledger: { ledgerIndex: number; closeTime: Date };
  readAt: Date;
  wallets: EscrowWallet[];
  /** Of the wallets read: below the truth unless `allWalletsRead`. */
  total: string;
  liquid: string;
  schedule: { month: string; first: Date; amount: string; escrows: number }[];
  /** XRP in escrows with no FinishAfter, which no date releases. */
  undated: string;
  next: { date: Date; amount: string } | null;
  /** The tranche furthest out, which each month's re-lock creates, and the ledgers that created it. */
  newest: { month: string; amount: string; created: { ledgerIndex: number; closeTime: Date | null }[] } | null;
  /** Escrows of tokens (TokenEscrow), left out of every total. */
  tokenEscrows: number;
}

export interface XahauFigures {
  url: string;
  ledgerIndex: number;
  closeTime: string;
  existing: string;
  circulating: string;
  treasuryLocked: string;
  blackholed: string;
  inEscrow: string;
}

export interface Supply {
  network: MainNetwork;
  rpc: string;
  now: LedgerPoint;
  /** XRPL only: 100 billion XRP less what exists now. */
  burned: string | null;
  dayAgo: LedgerPoint | null;
  reserves: { base: string; increment: string; baseFeeDrops: string } | null;
  fees: Fees | null;
  escrow: EscrowRead | null;
  xahau: XahauFigures | null;
  failed: string[];
}

type EscrowCache = Map<string, EscrowRead>;
// Like the price cache: one process-wide slot, as pi loads each extension on its own.
const processCache = ((globalThis as Record<symbol, EscrowCache>)[Symbol.for("xrpler.escrowCache")] ??= new Map());

async function header(client: RpcClient, ledger: number | "validated", signal?: AbortSignal): Promise<LedgerPoint> {
  const answer = Header.validate(await client.request("ledger", { ledger_index: ledger }, { signal }));
  if (!answer.ok) throw new Error("ledger sent an unexpected answer");
  const { ledger_index, close_time, total_coins } = answer.value.ledger;
  return { ledgerIndex: Number(ledger_index), closeTime: fromRippleTime(close_time), totalCoins: toNative(total_coins) };
}

async function fees(client: RpcClient, signal?: AbortSignal): Promise<Fees> {
  const answer = FeeAnswer.validate(await client.request("fee", {}, { signal }));
  if (!answer.ok) throw new Error("fee sent an unexpected answer");
  const { ledger_current_index, current_ledger_size, current_queue_size, expected_ledger_size, drops: d } = answer.value;
  return {
    ledgerIndex: ledger_current_index,
    openLedgerDrops: d.open_ledger_fee,
    medianDrops: d.median_fee,
    minimumDrops: d.minimum_fee,
    queued: Number(current_queue_size),
    inOpenLedger: Number(current_ledger_size),
    expected: Number(expected_ledger_size),
  };
}

type Escrow = { drops: string; finishAfter: number | undefined; createdIn: number };

/** Every Escrow an account owns at one ledger; markers are followed through empty pages, which nodes do send. */
async function escrowsOf(client: RpcClient, account: string, ledger: number, signal?: AbortSignal): Promise<{ xrp: Escrow[]; tokens: number }> {
  const xrp: Escrow[] = [];
  let tokens = 0;
  let pages = 0;
  const read = async (marker: { marker?: unknown }) => {
    const answer = EscrowPage.validate(await client.request("account_objects", { account, type: "escrow", ledger_index: ledger, limit: 200, ...marker }, { signal }));
    if (!answer.ok) throw new Error("account_objects sent an unexpected answer");
    return answer.value;
  };
  for await (const page of followMarkers(read)) {
    for (const e of page.account_objects) {
      // An escrow is in its destination's directory too, and anyone can send one there.
      if (e.Account !== account) continue;
      if (typeof e.Amount === "string" && /^\d+$/.test(e.Amount)) xrp.push({ drops: e.Amount, finishAfter: e.FinishAfter, createdIn: e.PreviousTxnLgrSeq });
      else tokens++;
    }
    if (++pages === MAX_PAGES && page.marker !== undefined) throw new Error(`account_objects still had more after ${MAX_PAGES} pages`);
  }
  return { xrp, tokens };
}

async function liquidOf(client: RpcClient, account: string, ledger: number, signal?: AbortSignal): Promise<string> {
  try {
    const answer = AccountInfo.validate(await client.request("account_info", { account, ledger_index: ledger }, { signal }));
    if (!answer.ok) throw new Error("account_info sent an unexpected answer");
    return toNative(answer.value.account_data.Balance);
  } catch (error) {
    if (isNodeError(error, "actNotFound")) return "0";
    throw error;
  }
}

const monthOf = (date: Date): string => date.toISOString().slice(0, 7);

/**
 * The XRP in escrow owned by the accounts ripple.com's toml calls "Ripple Escrow Wallet", all at one validated ledger.
 * A wallet that cannot be read makes `allWalletsRead` false: its share is missing, not zero.
 */
export async function readRippleEscrow({
  client,
  toml,
  signal,
  now = () => new Date(),
  cache = processCache,
}: {
  client: RpcClient;
  toml: () => Promise<IssuerToml>;
  signal?: AbortSignal;
  now?: () => Date;
  cache?: EscrowCache;
}): Promise<EscrowRead> {
  const cached = cache.get("ripple");
  if (cached && now().getTime() - cached.readAt.getTime() < ESCROW_FRESH_MS) return cached;
  const readAt = now();
  const claim = await toml().catch(named("ripple.com xrp-ledger.toml"));
  const listed = claim.accounts.filter((a) => a.name && ESCROW_WALLET.test(a.name));
  if (!listed.length) throw new Error(`${claim.url} names no "Ripple Escrow Wallet" account`);
  const point = await header(client, "validated", signal);
  const tokenCount = { n: 0 };
  const all: Escrow[] = [];
  const wallets = await Promise.all(
    listed.map(async ({ address, name }): Promise<EscrowWallet> => {
      try {
        const [owned, liquid] = await Promise.all([
          escrowsOf(client, address, point.ledgerIndex, signal).catch((error: unknown) => {
            if (isNodeError(error, "actNotFound")) return { xrp: [], tokens: 0 };
            throw error;
          }),
          liquidOf(client, address, point.ledgerIndex, signal),
        ]);
        all.push(...owned.xrp);
        tokenCount.n += owned.tokens;
        const escrowed = owned.xrp.reduce((sum, e) => decimalAdd(sum, e.drops), "0");
        return { address, name: name!, escrowed: toNative(escrowed), escrows: owned.xrp.length, liquid, error: null };
      } catch (error) {
        signal?.throwIfAborted();
        return { address, name: name!, escrowed: null, escrows: null, liquid: null, error: failureText(error) };
      }
    }),
  );
  const months = new Map<string, { first: Date; drops: string; escrows: number }>();
  let undated = "0";
  for (const e of all) {
    if (e.finishAfter === undefined) {
      undated = decimalAdd(undated, e.drops);
      continue;
    }
    const date = fromRippleTime(e.finishAfter);
    const month = months.get(monthOf(date));
    if (month) {
      if (date < month.first) month.first = date;
      month.drops = decimalAdd(month.drops, e.drops);
      month.escrows++;
    } else months.set(monthOf(date), { first: date, drops: e.drops, escrows: 1 });
  }
  const schedule = [...months]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, m]) => ({ month, first: m.first, amount: toNative(m.drops), escrows: m.escrows }));
  const upcoming = all.filter((e) => e.finishAfter !== undefined && fromRippleTime(e.finishAfter) > point.closeTime);
  const nextTime = Math.min(...upcoming.map((e) => e.finishAfter!));
  const next = upcoming.length
    ? { date: fromRippleTime(nextTime), amount: toNative(upcoming.filter((e) => e.finishAfter === nextTime).reduce((sum, e) => decimalAdd(sum, e.drops), "0")) }
    : null;
  const last = schedule.at(-1);
  let newest: EscrowRead["newest"] = null;
  if (last) {
    const seqs = [...new Set(all.filter((e) => e.finishAfter !== undefined && monthOf(fromRippleTime(e.finishAfter)) === last.month).map((e) => e.createdIn))].sort((a, b) => a - b);
    // ponytail: one header per creating ledger, few as the newest tranche is made in one go; cap if that changes.
    const created = await Promise.all(seqs.slice(0, 8).map(async (ledgerIndex) => ({ ledgerIndex, closeTime: await header(client, ledgerIndex, signal).then((h) => h.closeTime, () => null) })));
    newest = { month: last.month, amount: last.amount, created };
  }
  const read: EscrowRead = {
    allWalletsRead: wallets.every((w) => w.error === null),
    toml: claim.url,
    ledger: { ledgerIndex: point.ledgerIndex, closeTime: point.closeTime },
    readAt,
    wallets,
    total: wallets.reduce((sum, w) => (w.escrowed ? decimalAdd(sum, w.escrowed) : sum), "0"),
    liquid: wallets.reduce((sum, w) => (w.liquid ? decimalAdd(sum, w.liquid) : sum), "0"),
    schedule,
    undated: toNative(undated),
    next,
    newest,
    tokenEscrows: tokenCount.n,
  };
  signal?.throwIfAborted();
  // A partial read is not kept, so the next call tries again what is missing.
  if (read.allWalletsRead && newest?.created.every((c) => c.closeTime) !== false) cache.set("ripple", read);
  return read;
}

async function readXahauFigures({ fetcher, signal }: { fetcher: typeof fetch; signal?: AbortSignal }): Promise<XahauFigures> {
  const response = await get({ url: XAHAU_SUPPLY_URL, fetcher, signal, timeoutMs: 15_000 }).catch(named("data.xahau.network"));
  if (!response.ok) throw new Error(`data.xahau.network answered ${response.status}`);
  const answer = XahauSupply.validate(await response.json().catch(named("data.xahau.network")));
  if (!answer.ok) throw new Error("data.xahau.network sent an unexpected answer");
  const { ledger, closeTimeHuman, xahExisting, xah } = answer.value;
  return {
    url: XAHAU_SUPPLY_URL,
    ledgerIndex: ledger,
    closeTime: cleanText(closeTimeHuman, 40) ?? "unknown",
    // Floats in InFTF's answer: their rounding, not exact ledger amounts.
    existing: String(xahExisting),
    circulating: String(xah.xahInCirculation),
    treasuryLocked: String(xah.xahInTreasuryLocked),
    blackholed: String(xah.xahInBlackholedAccounts),
    inEscrow: String(xah.xahInEscrow),
  };
}

/** One failing source is reported by name; only the validated ledger header itself is required. */
export async function readSupply({
  network,
  client = clientFor(network),
  signal,
  fetcher = abortable(signal),
  lookupHost,
  toml = () => readIssuerToml({ domain: "ripple.com", signal, lookupHost }),
  now,
  cache,
}: {
  network: MainNetwork;
  client?: RpcClient;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  lookupHost?: LookupHost;
  toml?: () => Promise<IssuerToml>;
  now?: () => Date;
  cache?: EscrowCache;
}): Promise<Supply> {
  const failed: string[] = [];
  const soft =
    (label: string) =>
    (error: unknown): null => {
      signal?.throwIfAborted();
      failed.push(`${label}: ${failureText(error)}`);
      return null;
    };
  const point = await header(client, "validated", signal);
  const xrpl = network === "xrpl:mainnet";
  const [dayAgo, reserveSet, feeSet, escrow, xahau] = await Promise.all([
    header(client, point.ledgerIndex - DAY_LEDGERS, signal).catch(soft(`ledger ${point.ledgerIndex - DAY_LEDGERS}`)),
    readFeeSettings({ client, rpc: rpcOf(network), ledgerIndex: point.ledgerIndex, signal }).then(
      ({ base, increment, baseFee }) => ({ base: toNative(String(base)), increment: toNative(String(increment)), baseFeeDrops: String(baseFee) }),
      soft("FeeSettings"),
    ),
    fees(client, signal).catch(soft("fee")),
    xrpl ? readRippleEscrow({ client, toml, signal, now, cache }).catch(soft("Ripple escrow")) : null,
    xrpl ? null : readXahauFigures({ fetcher, signal }).catch(soft("InFTF supply_info")),
  ]);
  return {
    network,
    rpc: rpcOf(network),
    now: point,
    burned: xrpl ? decimalSub(GENESIS_XRP, point.totalCoins) : null,
    dayAgo,
    reserves: reserveSet,
    fees: feeSet,
    escrow,
    xahau,
    failed,
  };
}

/** Positive when coins left existence between the two points. */
export const destroyedBetween = (from: LedgerPoint, to: LedgerPoint): string => decimalSub(from.totalCoins, to.totalCoins);
