import { arr, bool, int, lit, nullable, num, obj, oneOf, opt, str, union } from "@earendil-works/pi-schema";
import { isValidClassicAddress } from "xrp-dev/address";
import { dropsToXrp } from "xrp-dev/codec";
import type { Network } from "../wallet/ledger.ts";
import { type AmmView, type Fill, readAmm, type Side } from "./amm.ts";
import { ASSET_FORMAT, type Asset, assetId, assetName, parseAsset } from "./asset.ts";
import { BOOK_LIMIT, type BookView, readBook } from "./book.ts";
import { networkParam, type ReadTool, readTool } from "../tool.ts";

export type { AmmView, BookView };

export const formatPrice = (n: number | null): string => (n === null ? "n/a" : String(Number(n.toPrecision(6))));
export const formatQuantity = (n: number): string =>
  n.toLocaleString("en-US", n >= 1 ? { maximumFractionDigits: n >= 1000 ? 2 : 4 } : { maximumSignificantDigits: 6 });
export const formatPercent = (n: number | null): string => (n === null ? "n/a" : `${Number(n.toPrecision(3))}%`);
const pair = (a: Asset, b: Asset): string => `${assetName(a)}/${assetName(b)}`;
const source = (v: { network: Network; rpc: string; ledgerIndex: number }): string => `${v.network}, validated ledger ${v.ledgerIndex} via ${v.rpc}`;

/** One side of a trade and its size, both or neither. */
function trade({ side, amount }: { side?: Side; amount?: string }): { side?: Side; amount?: number } {
  if (!side !== (amount === undefined)) throw new Error("side and amount go together: side buy or sell, amount a decimal of the first asset.");
  if (amount !== undefined && !(Number(amount) > 0 && Number.isFinite(Number(amount)))) throw new Error(`amount must be a finite number above 0, not ${amount.slice(0, 40)}.`);
  return side ? { side, amount: Number(amount) } : {};
}

const issuers = (assets: Asset[]): string => {
  const named = assets.flatMap((a) => (a.kind === "issued" ? [`${assetName(a)} is ${a.issuer}'s`] : []));
  return named.length ? ` (${named.join("; ")})` : "";
};

function fillLine({ label, fill, view, side }: { label: "book only" | "AMM only" | "book and AMM"; fill: Fill; view: BookView; side: Side }): string {
  const [b, q] = [assetName(view.base), assetName(view.quote)];
  const cut = label !== "AMM only" && view.truncated[side === "buy" ? "asks" : "bids"];
  const read = `the first ${BOOK_LIMIT} offers read`;
  if (fill.status === "none") return `- ${label}: no liquidity${cut ? ` in ${read}` : ""}`;
  if (fill.status === "unbounded") {
    const holders = label === "AMM only" ? "the pool's reserve holds" : `the pool's reserve and ${cut ? read : "the book"} together hold`;
    return `- ${label}: NOT covered at any price: ${holders} ${formatQuantity(fill.baseAmount)} ${b}, and the price rises without limit on the way there`;
  }
  const cover = fill.status === "covered" ? "covered" : `NOT covered: only ${formatQuantity(fill.baseAmount)} ${b} ${cut ? `in ${read}` : "available"}`;
  return `- ${label}: ${cover}; ${formatQuantity(fill.quoteAmount)} ${q}, average ${formatPrice(fill.averagePrice)}, impact ${formatPercent(fill.priceImpactPercent)} from ${formatPrice(fill.startPrice)}`;
}

export function formatBook({ view }: { view: BookView }): string {
  const [b, q] = [assetName(view.base), assetName(view.quote)];
  const levelLines = (levels: BookView["bids"]) =>
    levels.length ? levels.map((l) => `  ${formatPrice(l.price)}  ${formatQuantity(l.base)} ${b}  ${formatQuantity(l.quote)} ${q}  ${l.offers} offer${l.offers === 1 ? "" : "s"}`) : ["  none"];
  const { amm, mid, estimate } = view;
  const ammLine =
    amm.status === "pool"
      ? `AMM ${amm.poolAccount}: ${amm.reserve} ${b} and ${amm.reserve2} ${q}, spot ${formatPrice(amm.spotPrice)}, trading fee ${formatPercent(amm.tradingFeePercent)}${
          amm.depth ? `; within 2% of mid it buys ${formatQuantity(amm.depth.bidsBase)} ${b} and sells ${formatQuantity(amm.depth.asksBase)} ${b}` : ""
        }.`
      : amm.status === "empty"
        ? `AMM ${amm.poolAccount} is empty: it holds no reserves and trades nothing, so the estimates are the book's alone.`
        : amm.status === "frozen"
          ? `AMM ${amm.poolAccount} holds a frozen asset: it trades nothing while frozen, so depth and estimates are the book's alone.`
          : {
          none: `No AMM for ${b}/${q}.`,
          notEnabled: `AMMs are not enabled on ${view.network}.`,
          excluded: "AMM left out: offers in a permissioned domain do not trade with AMMs.",
        }[amm.status];
  const fees = (["base", "quote"] as const).flatMap((key) => {
    const fee = view.transferFeePercent[key];
    const name = assetName(view[key]);
    if (fee === null) return [`${name}'s issuer was not found, so its transfer fee is unknown.`];
    return fee > 0 ? [`${name}'s issuer charges a ${formatPercent(fee)} transfer fee: whoever sends ${name} to someone other than the issuer pays it on top.`] : [];
  });
  const truncated = (["bids", "asks"] as const).filter((key) => view.truncated[key]);
  const lines = [
    `${pair(view.base, view.quote)} order book on ${source(view)}${view.domain ? `, permissioned domain ${view.domain}` : ""}. Prices in ${q} per ${b}${issuers([view.base, view.quote])}.`,
    `Best bid ${formatPrice(view.bestBid)} · best ask ${formatPrice(view.bestAsk)} · mid ${formatPrice(mid && mid.price)} · spread ${formatPercent(mid && mid.spreadPercent)}`,
    ...(mid
      ? [
          `Book depth within 2% of mid: bids ${formatQuantity(mid.depth.bids.base)} ${b} (${formatQuantity(mid.depth.bids.quote)} ${q}) · asks ${formatQuantity(mid.depth.asks.base)} ${b} (${formatQuantity(mid.depth.asks.quote)} ${q})`,
        ]
      : []),
    ammLine,
    `Asks, best first (price, ${b}, ${q}):`,
    ...levelLines(view.asks),
    `Bids, best first:`,
    ...levelLines(view.bids),
    ...(view.dropped.expired || view.dropped.unfunded ? [`Left out: ${view.dropped.expired} expired and ${view.dropped.unfunded} unfunded offers.`] : []),
    ...(truncated.length ? [`Only the first ${BOOK_LIMIT} offers of the ${truncated.join(" and ")} were read; the book goes deeper, so a large fill can do better than estimated here.`] : []),
    ...fees,
  ];
  if (estimate) {
    const verb = estimate.side === "buy" ? "buy" : "sell";
    const { combined, sends, side } = estimate;
    lines.push(
      `Estimate to ${verb} ${formatQuantity(estimate.amount)} ${b}:`,
      fillLine({ label: "book only", fill: estimate.book, view, side }),
      ...(estimate.amm ? [fillLine({ label: "AMM only", fill: estimate.amm, view, side }), `${fillLine({ label: "book and AMM", fill: combined, view, side })}; ${formatQuantity(combined.fromBookBase)} ${b} from the book, ${formatQuantity(combined.fromAmmBase)} ${b} from the AMM`] : []),
      ...(sends === null
        ? []
        : [
            `You would send ${formatQuantity(sends.amount)} ${assetName(sends.asset)}${
              sends.transferFee === null ? ", plus an unknown transfer fee" : sends.transferFee.percent > 0 ? `, ${formatQuantity(sends.transferFee.amountWithFee)} with the ${formatPercent(sends.transferFee.percent)} transfer fee` : ""
            }.`,
          ]),
      ...(view.base.kind !== "native" && view.quote.kind !== "native"
        ? ["This pair's own book and AMM only: the payment engine may also route through XRP (XAH on Xahau), which this estimate leaves out."]
        : []),
      "An estimate at one ledger, not a quote: build the OfferCreate or Payment and check it with xrpl_simulate.",
    );
  }
  return lines.join("\n");
}

export function formatAmm({ view }: { view: AmmView }): string {
  const [a, a2] = [assetName(view.asset), assetName(view.asset2)];
  const head = `${pair(view.asset, view.asset2)} AMM on ${source(view)}${issuers([view.asset, view.asset2])}.`;
  if (view.status === "notEnabled") return `${head}\nAMMs are not enabled on ${view.network}: Xahau has offers and books, not AMMs.`;
  if (view.status === "none")
    return `${head}\nNo AMM exists for this pair. Anyone can create one with AMMCreate; its fee is one owner reserve, ${dropsToXrp(view.createFeeDrops)} XRP now, burned.`;
  if (view.status === "empty")
    return `${head}\nPool account ${view.pool.account} is empty: its reserves are ${view.pool.reserve} ${a} and ${view.pool.reserve2} ${a2}, so it has no price and trades nothing. An AMMDeposit with tfTwoAssetIfEmpty refills it, or AMMDelete removes it.`;
  const { pool, holder, quote } = view;
  const [r, r2] = [Number(pool.reserve), Number(pool.reserve2)];
  const slot = pool.auctionSlot;
  const frozen = [pool.assetFrozen && a, pool.asset2Frozen && a2].filter(Boolean);
  const lines = [
    head,
    `Pool account ${pool.account}; reserves ${pool.reserve} ${a} and ${pool.reserve2} ${a2}.`,
    `Spot ${formatPrice(r2 / r)} ${a2} per ${a} (${formatPrice(r / r2)} ${a} per ${a2}), before the ${formatPercent(pool.tradingFee / 1000)} trading fee.`,
    `LP token ${pool.lpToken.currency} issued by ${pool.lpToken.issuer}; supply ${pool.lpToken.supply}.`,
    pool.voteSlots.length
      ? `Fee votes: ${pool.voteSlots.map((v) => `${v.account} ${formatPercent(v.tradingFeePercent)} (weight ${formatPercent(v.weightPercent)})`).join("; ")}`
      : "Fee votes: none",
    slot
      ? `Auction slot: ${slot.account}, ${slot.active ? `active until ${slot.expires}` : `expired ${slot.expires}`}, paid ${slot.pricePaid} LP tokens, discounted fee ${formatPercent(slot.discountedFeePercent)}${slot.authorized.length ? `, also for ${slot.authorized.join(", ")}` : ""}.`
      : "Auction slot: empty",
    frozen.length ? `Frozen: ${frozen.join(" and ")}; the pool trades nothing while an asset is frozen, so it is not quoted.` : "Frozen: neither asset.",
  ];
  if (holder)
    lines.push(
      !holder.exists
        ? `${holder.account} does not exist on ${view.network} at this ledger, so it holds no LP tokens.`
        : `${holder.account} holds ${holder.lpTokens} LP tokens, ${formatPercent(holder.sharePercent)} of the pool, redeemable now for about ${formatQuantity(holder.redeem)} ${a} and ${formatQuantity(holder.redeem2)} ${a2}${holder.holdsSlot ? "; it may trade at the slot's discounted fee" : ""}.`,
    );
  if (quote) {
    const fill = (f: Fill) =>
      f.status === "covered"
        ? `${quote.side === "buy" ? "pay" : "receive"} ${formatQuantity(f.quoteAmount)} ${a2}, average ${formatPrice(f.averagePrice)} ${a2} per ${a}, impact ${formatPercent(f.priceImpactPercent)} from the fee-inclusive spot ${formatPrice(f.startPrice)}`
        : `the pool does not hold ${formatQuantity(quote.amount)} ${a}`;
    lines.push(
      `To ${quote.side} ${formatQuantity(quote.amount)} ${a} from the pool alone: ${fill(quote.fill)}.`,
      ...(quote.discounted ? [`At the slot's discounted fee: ${fill(quote.discounted)}.`] : []),
      "Constant product at one ledger; the order book may do better (xrpl_orderbook), and xrpl_simulate checks the real transaction.",
    );
  }
  return lines.join("\n");
}

const sideParam = opt(oneOf(["buy", "sell"], { description: "Buy or sell the first asset; give amount too" }));
const amountParam = opt(str({ pattern: "^\\d+(\\.\\d+)?$", description: "How much of the first asset, a decimal (XRP, not drops)" }));
const Source = { network: str(), rpc: str({ description: "The node read" }), ledgerIndex: int({ description: "The validated ledger every request was pinned to" }) };
const Filled = { baseAmount: num({ description: "Filled, in the first asset" }), fromBookBase: num(), fromAmmBase: num() };
const startPrice = num({ description: "Best price before the trade, an AMM's with its fee" });
const FillOut = union([
  obj(
    {
      status: oneOf(["covered", "short"]),
      ...Filled,
      quoteAmount: num(),
      averagePrice: num(),
      startPrice,
      priceImpactPercent: num({ description: "0-100: how much worse the average is than startPrice" }),
    },
    { description: "covered: the whole amount; short: only baseAmount, all the book and pool hold" },
  ),
  obj({ status: lit("unbounded"), ...Filled, startPrice }, { description: "More than the pool holds was asked for: the price rises without limit, so no price fills it" }),
  obj({ status: lit("none"), ...Filled }, { description: "Nothing to trade against" }),
]);
const LevelOut = obj({ price: num(), base: num(), quote: num(), offers: int() });
const DepthOut = obj({ base: num(), quote: num() });

const BookOutput = obj({
  ...Source,
  base: str(),
  quote: str(),
  priceUnit: str({ description: "Every price: quote per base" }),
  domain: nullable(str()),
  bids: arr(LevelOut),
  asks: arr(LevelOut),
  truncated: obj({ bids: bool(), asks: bool() }, { description: "book_offers returned its 100-offer limit: deeper offers were not read" }),
  dropped: obj({ expired: int(), unfunded: int() }),
  bestBid: nullable(num()),
  bestAsk: nullable(num()),
  mid: nullable(
    obj({ price: num(), spreadPercent: num(), depth2Percent: obj({ bids: DepthOut, asks: DepthOut }, { description: "Book offers priced within 2% of mid" }) }),
    { description: "null when either side is empty" },
  ),
  amm: union([
    obj({
      status: lit("pool"),
      poolAccount: str(),
      reserveBase: str({ description: "Exact" }),
      reserveQuote: str({ description: "Exact" }),
      spotPrice: num({ description: "Quote per base, before the fee" }),
      tradingFeePercent: num(),
      depth2Percent: nullable(
        obj({
          bidsBase: num({ description: "Base the pool buys before its price falls 2% below mid" }),
          asksBase: num({ description: "Base the pool sells before its price rises 2% above mid" }),
        }),
        { description: "null without a mid" },
      ),
    }),
    obj({ status: lit("empty"), poolAccount: str() }, { description: "A pool with no reserves: no price, left out of depth and estimates" }),
    obj({ status: lit("frozen"), poolAccount: str() }, { description: "A pool with a frozen asset: it trades nothing, left out of depth and estimates" }),
    obj({ status: oneOf(["none", "notEnabled", "excluded"]) }),
  ]),
  transferFeePercent: obj({ base: nullable(num()), quote: nullable(num()) }, { description: "Issuers' transfer fees; null when the issuer was not found" }),
  estimate: nullable(
    obj({
      side: oneOf(["buy", "sell"]),
      amount: num(),
      book: FillOut,
      amm: nullable(FillOut),
      combined: FillOut,
      sends: nullable(
        obj({
          asset: str(),
          amount: num(),
          transferFee: nullable(obj({ percent: num(), amountWithFee: num() }), { description: "null when the issuer was not found" }),
        }),
        { description: "What the taker sends; null when nothing trades or no price covers the amount" },
      ),
    }),
  ),
});

const AmmOutput = union([
  obj({
    ...Source,
    status: lit("pool"),
    asset: str(),
    asset2: str(),
    poolAccount: str(),
    reserve: str({ description: "asset's, exact" }),
    reserve2: str(),
    spotPrice: num({ description: "asset2 per asset, before the fee" }),
    spotPriceInverse: num(),
    tradingFeePercent: num(),
    lpToken: obj({ currency: str(), issuer: str(), supply: str() }),
    voteSlots: arr(obj({ account: str(), tradingFeePercent: num(), weightPercent: num() })),
    auctionSlot: nullable(obj({ account: str(), expires: str(), active: bool(), pricePaid: str(), discountedFeePercent: num(), authorized: arr(str()) })),
    assetFrozen: bool(),
    asset2Frozen: bool(),
    holder: nullable(
      union([
        obj({ exists: lit(true), account: str(), lpTokens: str(), sharePercent: num(), redeem: num(), redeem2: num(), holdsSlot: bool() }),
        obj({ exists: lit(false), account: str() }, { description: "The account is not on this ledger, so it holds nothing" }),
      ]),
    ),
    quote: nullable(obj({ side: oneOf(["buy", "sell"]), amount: num(), fill: FillOut, discounted: nullable(FillOut) })),
  }),
  obj(
    { ...Source, status: lit("empty"), asset: str(), asset2: str(), poolAccount: str(), reserve: str(), reserve2: str(), lpToken: obj({ currency: str(), issuer: str(), supply: str() }) },
    { description: "A pool with no reserves: it has no price and trades nothing until refilled" },
  ),
  obj({ ...Source, status: lit("none"), asset: str(), asset2: str(), createFeeDrops: str({ description: "AMMCreate's fee: one owner reserve" }) }),
  obj({ ...Source, status: lit("notEnabled"), asset: str(), asset2: str() }),
]);

export const dexTools: ReadTool[] = [
  readTool({
    name: "xrpl_orderbook",
    label: "XRPL order book",
    description:
      "The XRPL DEX order book for a pair at one validated ledger: funded bid and ask levels (expired and unfunded offers left out), best bid and ask, mid, spread, depth within 2% of mid, the pair's AMM, and issuers' transfer fees. With side and amount, estimates filling it from the book, the AMM, and both together as the payment engine would, except that a token-to-token estimate leaves out the path through XRP. Reads only.",
    promptSnippet: "XRPL DEX order book and AMM for a pair, with a fill estimate",
    promptGuidelines: [
      "xrpl_orderbook's fill estimate holds at one ledger only: say so, name the network, node and ledger, and check the real OfferCreate or Payment with xrpl_simulate before offering it for signing.",
    ],
    parameters: obj({
      base: str({ description: `The asset priced: ${ASSET_FORMAT}` }),
      quote: str({ description: "The asset prices are in, same forms" }),
      network: networkParam,
      levels: opt(int({ minimum: 1, maximum: 50, description: "Price levels per side; default 10" })),
      side: sideParam,
      amount: amountParam,
      domain: opt(str({ pattern: "^[0-9A-Fa-f]{64}$", description: "A permissioned DEX domain id: that domain's book instead of the open one" })),
    }),
    output: BookOutput,
    async run(params, context) {
      const network = params.network ?? context.network;
      const view = await readBook({
        network,
        base: parseAsset({ text: params.base, network }),
        quote: parseAsset({ text: params.quote, network }),
        levels: params.levels,
        ...trade(params),
        domain: params.domain?.toUpperCase(),
        signal: context.signal,
      });
      const { amm, estimate } = view;
      return {
        text: formatBook({ view }),
        structured: {
          network: view.network,
          rpc: view.rpc,
          ledgerIndex: view.ledgerIndex,
          base: assetId(view.base),
          quote: assetId(view.quote),
          priceUnit: `${assetName(view.quote)} per ${assetName(view.base)}`,
          domain: view.domain,
          bids: view.bids,
          asks: view.asks,
          truncated: view.truncated,
          dropped: view.dropped,
          bestBid: view.bestBid,
          bestAsk: view.bestAsk,
          mid: view.mid && { price: view.mid.price, spreadPercent: view.mid.spreadPercent, depth2Percent: view.mid.depth },
          amm:
            amm.status === "pool"
              ? {
                  status: "pool" as const,
                  poolAccount: amm.poolAccount,
                  reserveBase: amm.reserve,
                  reserveQuote: amm.reserve2,
                  spotPrice: amm.spotPrice,
                  tradingFeePercent: amm.tradingFeePercent,
                  depth2Percent: amm.depth,
                }
              : amm,
          transferFeePercent: view.transferFeePercent,
          estimate: estimate && { ...estimate, sends: estimate.sends && { ...estimate.sends, asset: assetId(estimate.sends.asset) } },
        },
      };
    },
  }),
  readTool({
    name: "xrpl_amm",
    label: "XRPL AMM",
    description:
      "An XRPL AMM pool at one validated ledger: account, reserves, spot price both ways, trading fee, LP token and supply, fee votes, auction slot, frozen assets. With account: its LP tokens, pool share and what they redeem for now. With side and amount: a constant-product swap quote with the fee (rippled's formula) and price impact. Reads only.",
    promptSnippet: "XRPL AMM pool: reserves, price, fee, votes, auction slot, LP share, swap quote",
    promptGuidelines: [
      "xrpl_amm's swap quote is the pool alone at one ledger; the payment engine also uses the order book (xrpl_orderbook). Check the real transaction with xrpl_simulate before offering it for signing.",
    ],
    parameters: obj({
      asset: str({ description: `One asset of the pool: ${ASSET_FORMAT}` }),
      asset2: str({ description: "The other; prices are in it" }),
      network: networkParam,
      account: opt(str({ description: "An r-address: its LP tokens, share and auction slot discount" })),
      side: sideParam,
      amount: amountParam,
    }),
    output: AmmOutput,
    async run(params, context) {
      const network = params.network ?? context.network;
      if (params.account !== undefined && !isValidClassicAddress(params.account)) throw new Error(`${params.account} is not an XRPL address (r...).`);
      const view = await readAmm({
        network,
        asset: parseAsset({ text: params.asset, network }),
        asset2: parseAsset({ text: params.asset2, network }),
        account: params.account,
        ...trade(params),
        signal: context.signal,
      });
      const base = { network: view.network, rpc: view.rpc, ledgerIndex: view.ledgerIndex, asset: assetId(view.asset), asset2: assetId(view.asset2) };
      if (view.status === "notEnabled") return { text: formatAmm({ view }), structured: { ...base, status: view.status } };
      if (view.status === "none") return { text: formatAmm({ view }), structured: { ...base, status: view.status, createFeeDrops: view.createFeeDrops } };
      const { pool } = view;
      if (view.status === "empty")
        return { text: formatAmm({ view }), structured: { ...base, status: view.status, poolAccount: pool.account, reserve: pool.reserve, reserve2: pool.reserve2, lpToken: pool.lpToken } };
      const [r, r2] = [Number(pool.reserve), Number(pool.reserve2)];
      return {
        text: formatAmm({ view }),
        structured: {
          ...base,
          status: view.status,
          poolAccount: pool.account,
          reserve: pool.reserve,
          reserve2: pool.reserve2,
          spotPrice: r2 / r,
          spotPriceInverse: r / r2,
          tradingFeePercent: pool.tradingFee / 1000,
          lpToken: pool.lpToken,
          voteSlots: pool.voteSlots,
          auctionSlot: pool.auctionSlot,
          assetFrozen: pool.assetFrozen,
          asset2Frozen: pool.asset2Frozen,
          holder: view.holder,
          quote: view.quote,
        },
      };
    },
  }),
];
