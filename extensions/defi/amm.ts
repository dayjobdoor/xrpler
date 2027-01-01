import { arr, bool, compile, int, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import { isValidClassicAddress } from "xrp-dev/address";
import type { RpcClient } from "xrp-dev/client";
import { decimalShift } from "../decimal.ts";
import { clientFor, isNodeError, isXahau, type Network, rpcOf } from "../wallet/ledger.ts";
import { pinLedger, readFeeSettings } from "../ledger/read.ts";
import { type Asset, assetId, assetJson, readAmount, sameAsset } from "./asset.ts";

// ponytail: prices, depths and swap estimates are float64 (about 15 significant digits, so the last digit of a 16-digit
// issued amount can go); amounts read from the ledger stay exact decimal strings. Use decimals if estimates get summed or signed.

export type Side = "buy" | "sell";

export interface Pool {
  account: string;
  /** Exact, in the order the pair was asked: `reserve` is `asset`'s. The native asset in XRP or XAH. */
  reserve: string;
  reserve2: string;
  /** 1/100000: 1000 is 1%. */
  tradingFee: number;
  lpToken: { currency: string; issuer: string; supply: string };
  voteSlots: { account: string; tradingFeePercent: number; weightPercent: number }[];
  auctionSlot: AuctionSlot | null;
  assetFrozen: boolean;
  asset2Frozen: boolean;
}

export interface AuctionSlot {
  account: string;
  expires: string;
  /** rippled reports the 20th (past the last) interval once the 24-hour slot has run out. */
  active: boolean;
  pricePaid: string;
  discountedFeePercent: number;
  authorized: string[];
}

const LpAmount = obj({ currency: str(), issuer: str(), value: str() }, { open: true });
const AmmAnswer = compile(
  obj(
    {
      amm: obj(
        {
          account: str(),
          amount: unknown(),
          amount2: unknown(),
          trading_fee: int({ minimum: 0 }),
          lp_token: LpAmount,
          vote_slots: opt(arr(obj({ account: str(), trading_fee: int(), vote_weight: int() }, { open: true }))),
          auction_slot: opt(
            obj(
              {
                account: str(),
                expiration: str(),
                time_interval: int(),
                price: LpAmount,
                discounted_fee: int(),
                auth_accounts: opt(arr(obj({ account: str() }, { open: true }))),
              },
              { open: true },
            ),
          ),
          asset_frozen: opt(bool()),
          asset2_frozen: opt(bool()),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);

interface PoolRequest {
  client: RpcClient;
  rpc: string;
  network: Network;
  asset: Asset;
  asset2: Asset;
  ledgerIndex: number;
  signal?: AbortSignal;
}

/** `account` makes lp_token that account's balance instead of the supply. */
const askPool = ({ client, asset, asset2, ledgerIndex, signal }: PoolRequest, account?: string): Promise<unknown> =>
  client.request("amm_info", { asset: assetJson(asset), asset2: assetJson(asset2), ledger_index: ledgerIndex, ...(account ? { account } : {}) }, { signal });

/** The LP tokens `account` holds of a pool that exists; undefined when the account is not on the ledger. */
async function readLpBalance(request: PoolRequest, account: string): Promise<string | undefined> {
  let json: unknown;
  try {
    json = await askPool(request, account);
  } catch (error) {
    // The pool is there, so what the node did not find is the account. Clio says actNotFound, but rippled answers
    // actMalformed for a missing account too, so only the address itself tells the two apart.
    if (isNodeError(error, "actNotFound") || (isNodeError(error, "actMalformed") && isValidClassicAddress(account))) return undefined;
    throw error;
  }
  const answer = AmmAnswer.validate(json);
  if (!answer.ok) throw new Error(`${request.rpc} sent an unexpected amm_info answer`);
  return decimalShift(answer.value.amm.lp_token.value, 0);
}

/** The pair's AMM at the pinned ledger; undefined when there is none (the node answers actNotFound). */
export async function readPool(request: PoolRequest): Promise<Pool | undefined> {
  const { rpc, network, asset, asset2 } = request;
  let json: unknown;
  try {
    json = await askPool(request);
  } catch (error) {
    if (isNodeError(error, "actNotFound")) return undefined;
    throw error;
  }
  const answer = AmmAnswer.validate(json);
  const [first, second] = answer.ok ? [readAmount({ json: answer.value.amm.amount, network }), readAmount({ json: answer.value.amm.amount2, network })] : [];
  if (!answer.ok || !first || !second) throw new Error(`${rpc} sent an unexpected amm_info answer`);
  const { amm } = answer.value;
  // The node answers in the order asked; checked, since reversed reserves would invert every price.
  const flipped = sameAsset(first.asset, asset2) && !sameAsset(first.asset, asset);
  if (!sameAsset(flipped ? second.asset : first.asset, asset)) throw new Error(`${rpc} answered amm_info for another pair than ${assetId(asset)}/${assetId(asset2)}`);
  const slot = amm.auction_slot;
  return {
    account: amm.account,
    reserve: flipped ? second.value : first.value,
    reserve2: flipped ? first.value : second.value,
    tradingFee: amm.trading_fee,
    lpToken: { currency: amm.lp_token.currency, issuer: amm.lp_token.issuer, supply: decimalShift(amm.lp_token.value, 0) },
    voteSlots: (amm.vote_slots ?? []).map((v) => ({ account: v.account, tradingFeePercent: v.trading_fee / 1000, weightPercent: v.vote_weight / 1000 })),
    auctionSlot: slot
      ? {
          account: slot.account,
          expires: new Date(slot.expiration).toISOString(),
          active: slot.time_interval < 20,
          pricePaid: decimalShift(slot.price.value, 0),
          discountedFeePercent: slot.discounted_fee / 1000,
          authorized: (slot.auth_accounts ?? []).map((a) => a.account),
        }
      : null,
    assetFrozen: (flipped ? amm.asset2_frozen : amm.asset_frozen) ?? false,
    asset2Frozen: (flipped ? amm.asset_frozen : amm.asset2_frozen) ?? false,
  };
}

// --- Swap math: rippled's AMMHelpers.h, and the payment engine's walk over book and pool. ---

/** The pool as one swap direction sees it: the taker sends `in`, receives `out`; `fee` in 1/100000. */
export interface PoolSide {
  in: number;
  out: number;
  fee: number;
}

const feeMult = (fee: number): number => 1 - fee / 100_000;

/** swapAssetIn: what `amountIn` (fee included) gets out of the pool. */
export const swapIn = ({ pool, amountIn }: { pool: PoolSide; amountIn: number }): number => {
  const x = amountIn * feeMult(pool.fee);
  return (pool.out * x) / (pool.in + x);
};

/** swapAssetOut: what must go in (fee included) to take `amountOut`; Infinity when the pool does not hold it. */
export const swapOut = ({ pool, amountOut }: { pool: PoolSide; amountOut: number }): number =>
  amountOut >= pool.out ? Infinity : (pool.in * amountOut) / (pool.out - amountOut) / feeMult(pool.fee);

/** In per out at the margin, fee included: what the next tiny swap costs. */
const spotQuality = (pool: PoolSide): number => pool.in / (pool.out * feeMult(pool.fee));

/**
 * What goes in (fee included) until the pool's spot quality reaches `quality`, with the fee kept in the pool as rippled
 * keeps it: (in + x)(in + x·m) = quality·in·out·m, solved for x.
 */
function inUntil({ pool, quality }: { pool: PoolSide; quality: number }): number {
  if (spotQuality(pool) >= quality) return 0;
  const m = feeMult(pool.fee);
  const b = pool.in * (1 + m);
  const c = pool.in * pool.in - quality * pool.in * pool.out * m;
  return (-b + Math.sqrt(b * b - 4 * m * c)) / (2 * m);
}

/** One price level of a book: `price` is quote per base; `base` and `quote` are what its funded offers hold. */
export interface Level {
  price: number;
  base: number;
  quote: number;
  offers: number;
}

interface Filled {
  baseAmount: number;
  fromBookBase: number;
  fromAmmBase: number;
}

export type Fill =
  /** covered: the whole amount; short: only `baseAmount`, all the book and pool hold. */
  | (Filled & {
      status: "covered" | "short";
      quoteAmount: number;
      /** Quote per base. */
      averagePrice: number;
      /** The best price before the trade, the pool's with its fee. */
      startPrice: number;
      /** How much worse the average is than the start, 0-100. */
      priceImpactPercent: number;
    })
  /** More than the pool holds was asked for: the price rises without limit, so `baseAmount` is never quite reached and has no price. */
  | (Filled & { status: "unbounded"; startPrice: number })
  /** Nothing to trade against. */
  | (Filled & { status: "none" });

/**
 * Fills `amount` of base from the book's levels (best first: asks ascending to buy, bids descending to sell) and the
 * pool, always taking the cheaper source as the payment engine does: the pool trades until its marginal price meets the
 * next level, then the level, and so on. With no pool it is the book alone; with no levels the pool alone (swapAssetIn,
 * swapAssetOut).
 */
export function estimateFill({ side, amount, levels, pool }: { side: Side; amount: number; levels: Level[]; pool: { base: number; quote: number; fee: number } | null }): Fill {
  const buying = side === "buy";
  // The taker sends quote and gets base when buying, the reverse when selling; quality is in per out.
  let amm: PoolSide | null = pool && (buying ? { in: pool.quote, out: pool.base, fee: pool.fee } : { in: pool.base, out: pool.quote, fee: pool.fee });
  const quality = (level: Level): number => (buying ? level.price : 1 / level.price);
  const qualities = [...levels.slice(0, 1).map(quality), ...(amm ? [spotQuality(amm)] : [])];
  if (!qualities.length) return { status: "none", baseAmount: 0, fromBookBase: 0, fromAmmBase: 0 };
  const startQuality = Math.min(...qualities);

  let left = amount;
  let [base, quote, fromBookBase, fromAmmBase] = [0, 0, 0, 0];
  let drained = false;
  const takeAmm = (until: number) => {
    if (!amm || left <= 0) return;
    // Buying is limited by the base that comes out, selling by the base that goes in.
    const limit = buying ? swapOut({ pool: amm, amountOut: left }) : left;
    if (!Number.isFinite(limit) && until === Infinity) {
      drained = true;
      base += amm.out;
      fromAmmBase += amm.out;
      return;
    }
    const sent = Math.min(inUntil({ pool: amm, quality: until }), limit);
    if (!(sent > 0)) return;
    // Bounded by the amount: what is left moves exactly, so rounding leaves no crumb for the next level.
    const bounded = sent >= limit;
    const got = bounded && buying ? left : swapIn({ pool: amm, amountIn: sent });
    const baseMoved = bounded ? left : buying ? got : sent;
    base += baseMoved;
    quote += buying ? sent : got;
    fromAmmBase += baseMoved;
    left -= baseMoved;
    amm = { ...amm, in: amm.in + sent, out: amm.out - got };
  };
  for (const level of levels) {
    takeAmm(quality(level));
    if (left <= 0) break;
    const take = Math.min(left, level.base);
    base += take;
    quote += (level.quote * take) / level.base;
    fromBookBase += take;
    left -= take;
    if (left <= 0) break;
  }
  takeAmm(Infinity);
  const covered = left <= 0;
  const startPrice = buying ? startQuality : 1 / startQuality;
  if (drained) return { status: "unbounded", baseAmount: base, startPrice, fromBookBase, fromAmmBase };
  if (!(base > 0)) return { status: "none", baseAmount: 0, fromBookBase, fromAmmBase };
  const averagePrice = quote / base;
  return {
    status: covered ? "covered" : "short",
    baseAmount: covered ? amount : base,
    quoteAmount: quote,
    averagePrice,
    startPrice,
    priceImpactPercent: (buying ? averagePrice / startPrice - 1 : 1 - averagePrice / startPrice) * 100,
    fromBookBase,
    fromAmmBase,
  };
}

/** Base the pool trades before its marginal price (fee included) moves past `price`: what it adds to depth at that price. */
export function poolDepth({ pool, side, price }: { pool: { base: number; quote: number; fee: number }; side: Side; price: number }): number {
  if (side === "buy") {
    const amm = { in: pool.quote, out: pool.base, fee: pool.fee };
    return swapIn({ pool: amm, amountIn: inUntil({ pool: amm, quality: price }) });
  }
  return inUntil({ pool: { in: pool.base, out: pool.quote, fee: pool.fee }, quality: 1 / price });
}

// --- The xrpl_amm view. ---

interface Source {
  network: Network;
  rpc: string;
  ledgerIndex: number;
  asset: Asset;
  asset2: Asset;
}

export type Holder =
  | {
      exists: true;
      account: string;
      /** Exact LP tokens held. */
      lpTokens: string;
      sharePercent: number;
      /** What withdrawing everything (AMMWithdraw tfWithdrawAll) would return now, estimated. */
      redeem: number;
      redeem2: number;
      holdsSlot: boolean;
    }
  /** The account is not on this ledger, so it holds nothing. */
  | { exists: false; account: string };

export interface SwapQuote {
  side: Side;
  amount: number;
  fill: Fill;
  /** The same swap at the auction slot's discounted fee, when `account` may trade at it. */
  discounted: Fill | null;
}

export type AmmView =
  | (Source & { status: "pool"; pool: Pool; holder: Holder | null; quote: SwapQuote | null })
  /** The pool's entry outlived its last withdrawal (tecINCOMPLETE): it holds nothing and trades nothing (tecAMM_EMPTY). */
  | (Source & { status: "empty"; pool: Pool })
  | (Source & { status: "none"; createFeeDrops: string })
  | (Source & { status: "notEnabled" });

export const poolNumbers = (pool: Pool) => ({ base: Number(pool.reserve), quote: Number(pool.reserve2), fee: pool.tradingFee });

export const isEmptyPool = (pool: Pool): boolean => !(Number(pool.reserve) > 0 && Number(pool.reserve2) > 0);

/** xrpld offers nothing from a pool with a frozen asset (AMMLiquidity reads its frozen balance as 0). */
export const isFrozenPool = (pool: Pool): boolean => pool.assetFrozen || pool.asset2Frozen;

/** The pair's AMM at one validated ledger, with an account's share and a swap quote when asked. */
export async function readAmm({
  network,
  asset,
  asset2,
  account,
  side,
  amount,
  client = clientFor(network),
  signal,
}: {
  network: Network;
  asset: Asset;
  asset2: Asset;
  account?: string;
  side?: Side;
  amount?: number;
  client?: RpcClient;
  signal?: AbortSignal;
}): Promise<AmmView> {
  if (sameAsset(asset, asset2)) throw new Error(`An AMM pairs two different assets; both are ${assetId(asset)}.`);
  const rpc = rpcOf(network);
  const { ledgerIndex } = await pinLedger({ client, rpc, signal });
  const source = { network, rpc, ledgerIndex, asset, asset2 };
  if (isXahau(network)) return { ...source, status: "notEnabled" };
  const pool = await readPool({ client, rpc, network, asset, asset2, ledgerIndex, signal });
  if (!pool) return { ...source, status: "none", createFeeDrops: String((await readFeeSettings({ client, rpc, ledgerIndex, signal })).increment) };
  if (isEmptyPool(pool)) return { ...source, status: "empty", pool };

  const slot = pool.auctionSlot;
  const holdsSlot = !!account && !!slot?.active && (slot.account === account || slot.authorized.includes(account));
  let holder: Holder | null = null;
  if (account) {
    const lpTokens = await readLpBalance({ client, rpc, network, asset, asset2, ledgerIndex, signal }, account);
    const share = Number(lpTokens) / Number(pool.lpToken.supply);
    holder =
      lpTokens === undefined
        ? { exists: false, account }
        : { exists: true, account, lpTokens, sharePercent: share * 100, redeem: share * Number(pool.reserve), redeem2: share * Number(pool.reserve2), holdsSlot };
  }
  const numbers = poolNumbers(pool);
  const quote =
    side && amount !== undefined && !isFrozenPool(pool)
      ? {
          side,
          amount,
          fill: estimateFill({ side, amount, levels: [], pool: numbers }),
          discounted: holdsSlot && slot ? estimateFill({ side, amount, levels: [], pool: { ...numbers, fee: Math.round(slot.discountedFeePercent * 1000) } }) : null,
        }
      : null;
  return { ...source, status: "pool", pool, holder, quote };
}
