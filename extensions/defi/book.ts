import { arr, compile, int, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import type { RpcClient } from "xrp-dev/client";
import { transferRatePercent } from "../decimal.ts";
import { clientFor, isNodeError, isXahau, type Network, rpcOf } from "../wallet/ledger.ts";
import { type Asset, assetId, assetJson, readAmount, sameAsset } from "./asset.ts";
import { estimateFill, type Fill, isEmptyPool, isFrozenPool, type Level, poolDepth, poolNumbers, readPool, type Side } from "./amm.ts";
import { pinLedger } from "../ledger/read.ts";

/** book_offers' most for a caller that is not the node's admin. */
export const BOOK_LIMIT = 100;
const DEPTH_PERCENT = 2;

const Offer = obj(
  {
    Account: str(),
    TakerGets: unknown(),
    TakerPays: unknown(),
    quality: str(),
    Expiration: opt(int()),
    taker_gets_funded: opt(unknown()),
    taker_pays_funded: opt(unknown()),
  },
  { open: true },
);
const BookAnswer = compile(obj({ offers: arr(Offer) }, { open: true }));

export interface BookSide {
  /** All levels read, best first; the view shows the first `levels`. */
  levels: Level[];
  /** book_offers returned its limit: the book goes deeper than was read. */
  truncated: boolean;
  expired: number;
  unfunded: number;
}

/**
 * One side of the book as takers can trade it: expired offers dropped, every offer cut to what its owner can pay (the
 * node's taker_gets_funded, which shares an owner's funds among all of its offers in order), then equal prices merged.
 * `bids` are offers that give the quote for the base.
 */
export function bookSide({ json, network, base, quote, bids, closeTime }: { json: unknown; network: Network; base: Asset; quote: Asset; bids: boolean; closeTime: number }): BookSide | undefined {
  const answer = BookAnswer.validate(json);
  if (!answer.ok) return undefined;
  const [gives, takes] = bids ? [quote, base] : [base, quote];
  const levels = new Map<string, Level>();
  let [expired, unfunded] = [0, 0];
  for (const offer of answer.value.offers) {
    const gets = readAmount({ json: offer.TakerGets, network });
    const pays = readAmount({ json: offer.TakerPays, network });
    if (!gets || !pays || !sameAsset(gets.asset, gives) || !sameAsset(pays.asset, takes)) return undefined;
    // The ledger's next transaction sees this ledger's close time as its parent's: an offer expired at it is gone.
    if (offer.Expiration !== undefined && offer.Expiration <= closeTime) {
      expired++;
      continue;
    }
    const fundedGets = offer.taker_gets_funded === undefined ? undefined : readAmount({ json: offer.taker_gets_funded, network });
    const fundedPays = offer.taker_pays_funded === undefined ? undefined : readAmount({ json: offer.taker_pays_funded, network });
    const [give, take] = [Number(fundedGets?.value ?? gets.value), Number(fundedPays?.value ?? pays.value)];
    // The node rounds what a tiny remainder costs down to 0: nobody can take that, and it has no price to count.
    if (!(give > 0 && take > 0)) {
      unfunded++;
      continue;
    }
    // Price from the offer as placed; a partly funded one keeps its price.
    const price = bids ? Number(gets.value) / Number(pays.value) : Number(pays.value) / Number(gets.value);
    const level = levels.get(offer.quality) ?? { price, base: 0, quote: 0, offers: 0 };
    level.base += bids ? take : give;
    level.quote += bids ? give : take;
    level.offers++;
    levels.set(offer.quality, level);
  }
  // The node sorts by quality already; equal qualities merged keep that order.
  return { levels: [...levels.values()], truncated: answer.value.offers.length >= BOOK_LIMIT, expired, unfunded };
}

const AccountInfo = compile(obj({ account_data: obj({ TransferRate: opt(int()) }, { open: true }) }, { open: true }));
const MptIssuance = compile(obj({ node: obj({ TransferFee: opt(int()) }, { open: true }) }, { open: true }));

/** The issuer's fee on transfers between others, in percent: TransferRate (1e9 = none) or an MPT's TransferFee (1/1000 %). */
async function transferFeePercent({ client, rpc, asset, ledgerIndex, signal }: { client: RpcClient; rpc: string; asset: Asset; ledgerIndex: number; signal?: AbortSignal }): Promise<number | null> {
  if (asset.kind === "native") return 0;
  try {
    if (asset.kind === "mpt") {
      const answer = MptIssuance.validate(await client.request("ledger_entry", { mpt_issuance: asset.id, ledger_index: ledgerIndex }, { signal }));
      if (!answer.ok) throw new Error(`${rpc} sent an unexpected ledger_entry answer`);
      return (answer.value.node.TransferFee ?? 0) / 1000;
    }
    const answer = AccountInfo.validate(await client.request("account_info", { account: asset.issuer, ledger_index: ledgerIndex }, { signal }));
    if (!answer.ok) throw new Error(`${rpc} sent an unexpected account_info answer`);
    const rate = answer.value.account_data.TransferRate ?? 0;
    return transferRatePercent(rate);
  } catch (error) {
    if (isNodeError(error, "actNotFound", "entryNotFound")) return null;
    throw error;
  }
}

export type BookAmm =
  /** `depth` is what the pool buys and sells within 2% of mid: null without a mid. */
  | { status: "pool"; poolAccount: string; reserve: string; reserve2: string; spotPrice: number; tradingFeePercent: number; depth: { bidsBase: number; asksBase: number } | null }
  /** A pool with no reserves (tecAMM_EMPTY): it trades nothing, so estimates and depth are the book's alone. */
  | { status: "empty"; poolAccount: string }
  /** A pool with a frozen asset trades nothing either (AMMLiquidity reads a frozen balance as 0). */
  | { status: "frozen"; poolAccount: string }
  | { status: "none" }
  | { status: "notEnabled" }
  /** Offers in a permissioned domain never trade with an AMM. */
  | { status: "excluded" };

export interface Depth {
  base: number;
  quote: number;
}

export interface BookEstimate {
  side: Side;
  amount: number;
  book: Fill;
  amm: Fill | null;
  combined: Fill;
  /** What the taker sends (quote to buy, base to sell): null when nothing trades or no price covers it. `transferFee` is the issuer's, which the fills leave out: null when unknown. */
  sends: { asset: Asset; amount: number; transferFee: { percent: number; amountWithFee: number } | null } | null;
}

export interface BookView {
  network: Network;
  rpc: string;
  ledgerIndex: number;
  base: Asset;
  quote: Asset;
  domain: string | null;
  /** Best first, at most the levels asked for. */
  bids: Level[];
  asks: Level[];
  truncated: { bids: boolean; asks: boolean };
  dropped: { expired: number; unfunded: number };
  bestBid: number | null;
  bestAsk: number | null;
  /** null when either side is empty. `depth` is the book offers priced within 2% of mid, all read, not only the levels shown. */
  mid: { price: number; spreadPercent: number; depth: { bids: Depth; asks: Depth } } | null;
  amm: BookAmm;
  transferFeePercent: { base: number | null; quote: number | null };
  estimate: BookEstimate | null;
}

/** The pair's book and AMM at one validated ledger, with an estimate of filling `amount` of base when asked. */
export async function readBook({
  network,
  base,
  quote,
  levels = 10,
  side,
  amount,
  domain,
  client = clientFor(network),
  signal,
}: {
  network: Network;
  base: Asset;
  quote: Asset;
  levels?: number;
  side?: Side;
  amount?: number;
  domain?: string;
  client?: RpcClient;
  signal?: AbortSignal;
}): Promise<BookView> {
  if (sameAsset(base, quote)) throw new Error(`A book trades two different assets; both are ${assetId(base)}.`);
  const rpc = rpcOf(network);
  const { ledgerIndex, closeTime } = await pinLedger({ client, rpc, signal });
  const ask = (gets: Asset, pays: Asset) =>
    client.request("book_offers", { taker_gets: assetJson(gets), taker_pays: assetJson(pays), ledger_index: ledgerIndex, limit: BOOK_LIMIT, ...(domain ? { domain } : {}) }, { signal });
  const ammRead = isXahau(network) || domain ? Promise.resolve(undefined) : readPool({ client, rpc, network, asset: base, asset2: quote, ledgerIndex, signal });
  const [bidsJson, asksJson, pool, baseFee, quoteFee] = await Promise.all([
    ask(quote, base),
    ask(base, quote),
    ammRead,
    transferFeePercent({ client, rpc, asset: base, ledgerIndex, signal }),
    transferFeePercent({ client, rpc, asset: quote, ledgerIndex, signal }),
  ]);
  const bids = bookSide({ json: bidsJson, network, base, quote, bids: true, closeTime });
  const asks = bookSide({ json: asksJson, network, base, quote, bids: false, closeTime });
  if (!bids || !asks) throw new Error(`${rpc} sent an unexpected book_offers answer`);

  const bestBid = bids.levels[0]?.price ?? null;
  const bestAsk = asks.levels[0]?.price ?? null;
  const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const sum = (picked: Level[]): Depth => ({ base: picked.reduce((s, l) => s + l.base, 0), quote: picked.reduce((s, l) => s + l.quote, 0) });
  const band = (DEPTH_PERCENT / 100) * (mid ?? 0);
  const numbers = pool && !isEmptyPool(pool) && !isFrozenPool(pool) ? poolNumbers(pool) : null;
  const amm: BookAmm = pool && numbers
    ? {
        status: "pool",
        poolAccount: pool.account,
        reserve: pool.reserve,
        reserve2: pool.reserve2,
        spotPrice: numbers.quote / numbers.base,
        tradingFeePercent: pool.tradingFee / 1000,
        depth: mid === null ? null : { bidsBase: poolDepth({ pool: numbers, side: "sell", price: mid - band }), asksBase: poolDepth({ pool: numbers, side: "buy", price: mid + band }) },
      }
    : pool
      ? { status: isEmptyPool(pool) ? "empty" : "frozen", poolAccount: pool.account }
      : { status: isXahau(network) ? "notEnabled" : domain ? "excluded" : "none" };

  let estimate: BookEstimate | null = null;
  if (side && amount !== undefined) {
    const levelsTaken = side === "buy" ? asks.levels : bids.levels;
    const book = estimateFill({ side, amount, levels: levelsTaken, pool: null });
    const ammFill = numbers ? estimateFill({ side, amount, levels: [], pool: numbers }) : null;
    const combined = numbers ? estimateFill({ side, amount, levels: levelsTaken, pool: numbers }) : book;
    const traded = combined.status === "covered" || combined.status === "short" ? combined : null;
    const [asset, sent, fee] = side === "buy" ? [quote, traded?.quoteAmount, quoteFee] : [base, traded?.baseAmount, baseFee];
    const sends = sent === undefined ? null : { asset, amount: sent, transferFee: fee === null ? null : { percent: fee, amountWithFee: sent * (1 + fee / 100) } };
    estimate = { side, amount, book, amm: ammFill, combined, sends };
  }

  return {
    network,
    rpc,
    ledgerIndex,
    base,
    quote,
    domain: domain ?? null,
    bids: bids.levels.slice(0, levels),
    asks: asks.levels.slice(0, levels),
    truncated: { bids: bids.truncated, asks: asks.truncated },
    dropped: { expired: bids.expired + asks.expired, unfunded: bids.unfunded + asks.unfunded },
    bestBid,
    bestAsk,
    mid:
      mid === null
        ? null
        : {
            price: mid,
            spreadPercent: ((bestAsk! - bestBid!) / mid) * 100,
            depth: { bids: sum(bids.levels.filter((l) => l.price >= mid - band)), asks: sum(asks.levels.filter((l) => l.price <= mid + band)) },
          },
    amm,
    transferFeePercent: { base: baseFee, quote: quoteFee },
    estimate,
  };
}
