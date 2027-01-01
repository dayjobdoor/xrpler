import { describe, expect, test } from "bun:test";
import { compile } from "@earendil-works/pi-schema";
import { fetchAmmQuote } from "../extensions/market/price.ts";
import { newer } from "./rpc.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import { ClientError, type RpcClient } from "xrp-dev/client";
import { estimateFill, type Fill, type Level, readAmm, swapIn, swapOut } from "../extensions/defi/amm.ts";
import { type Asset, assetId, parseAsset, sameAsset } from "../extensions/defi/asset.ts";
import { bookSide, readBook } from "../extensions/defi/book.ts";
import { renderAmm, renderBook } from "../extensions/defi/dex-render.ts";
import { dexTools, formatAmm, formatBook, formatQuantity } from "../extensions/defi/dex-tools.ts";
import { simulate } from "../extensions/defi/simulate.ts";
import { fetchExchangeQuotes } from "../extensions/market/venues.ts";
import { ansi, plain } from "./theme.ts";

const live = process.env.XRPLER_LIVE === "1";

const priced = (fill: Fill | null | undefined) => {
  if (fill?.status !== "covered" && fill?.status !== "short") throw new Error(`no price: ${fill?.status}`);
  return fill;
};

const RLUSD_ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const RLUSD_HEX = "524C555344000000000000000000000000000000";
const rlusd = (value: string) => ({ currency: RLUSD_HEX, issuer: RLUSD_ISSUER, value });
const XRP: Asset = { kind: "native", native: "XRP" };
const RLUSD = parseAsset({ text: "RLUSD", network: "xrpl:mainnet" });

// XRPL mainnet XRP/RLUSD, captured 2026-12-22 at validated ledger 109151101: the four best offers each side and the
// AMM, with offer fields the reader does not use left out.
const CLOSE_TIME = 851216330;
const LIVE_BIDS = [
  { Account: "rU8QEjAbNbXDnBR7kx9TLPXsAEng3axsz4", TakerGets: rlusd("239.3223015"), TakerPays: "318163545", owner_funds: "14996.77008675672", quality: "1329435.426436415" },
  { Account: "rnDWB8xJcxy6EXq3T4v9gj2BencoQ2Lr3A", TakerGets: rlusd("578.655889060127"), TakerPays: "769285640", owner_funds: "4937.470220488533", quality: "1329435.42879949" },
  { Account: "rnDWB8xJcxy6EXq3T4v9gj2BencoQ2Lr3A", TakerGets: rlusd("573.184448535246"), TakerPays: "762101010", quality: "1329591.219628383" },
  { Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", Expiration: 851216343, TakerGets: rlusd("16.14590237848"), TakerPays: "21468331", owner_funds: "49.59287568196414", quality: "1329645.782363578" },
];
const LIVE_ASKS = [
  { Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", Expiration: 851216343, TakerGets: "31988736", TakerPays: rlusd("24.079073181696"), owner_funds: "108256040", quality: "0.000000752736" },
  { Account: "rJmtLQHxxM9BGrwvyPepXRvB1rcqYx2PzW", Expiration: 851216343, TakerGets: "40728949", TakerPays: rlusd("30.659082920291"), owner_funds: "132524371", quality: "0.000000752759" },
  { Account: "rKDQYWBejHpAkyN8vnHU1atPPuRjTVK6Ze", Expiration: 851216343, TakerGets: "47149509", TakerPays: rlusd("35.498016634938"), owner_funds: "158608525", quality: "0.000000752882" },
  { Account: "rLVkkxk7THbb3dCZ6aETvLnzc8HabyubEs", TakerGets: "383330000", TakerPays: rlusd("288.609157"), owner_funds: "382990056299", quality: "0.0000007529" },
];
const LP = "03B245BE580EC4F4386A751C084489EC4B514A2F";
const POOL = "rhWTXC2m2gGGA9WozUaoMm6kLAVPb1tcS3";
const SLOT_HOLDER = "r4uKh2rHuarMZdAgSBYqqicX7MxPBegttw";
const LIVE_AMM = {
  account: POOL,
  amount: "2119056329437",
  amount2: rlusd("1596127.452527901"),
  asset2_frozen: false,
  auction_slot: {
    account: SLOT_HOLDER,
    auth_accounts: [{ account: "rNy92d5CrBQ1eC5HUokq1LDfcuLPvTfh4X" }],
    discounted_fee: 31,
    expiration: "2026-03-02T17:05:00+0000",
    price: { currency: LP, issuer: POOL, value: "131482.3939333034" },
    time_interval: 20,
  },
  lp_token: { currency: LP, issuer: POOL, value: "1539258268.416744" },
  trading_fee: 315,
  vote_slots: [
    { account: "rJ4XeEzorvsQp6un4h9CjtANEsB3Qcc8iA", trading_fee: 1000, vote_weight: 3419 },
    { account: "rHq1hgWYgaiG9ycudXHoMbqGdJi75UTfzt", trading_fee: 200, vote_weight: 4098 },
  ],
};

type Handler = (params: Record<string, unknown>) => unknown;
const notFound = (method: string) => new ClientError({ reason: "rippled_error", message: `${method}: Account not found.`, code: "actNotFound" });
const malformed = () => new ClientError({ reason: "rippled_error", message: "amm_info: Account malformed.", code: "actMalformed" });

/** A node that answers from tables; a method with no handler fails the test that reached it. */
function node(handlers: Record<string, Handler>): RpcClient & { calls: string[] } {
  const calls: string[] = [];
  return newer({
    calls,
    async request(method: string, params: object = {}) {
      calls.push(method);
      const handler = handlers[method];
      if (!handler) throw new Error(`unexpected ${method}`);
      return handler(params as Record<string, unknown>);
    },
  });
}

const takerGetsXrp = (params: Record<string, unknown>) => (params.taker_gets as { currency: string }).currency === "XRP";
function mainnetNode({ bids = LIVE_BIDS, asks = LIVE_ASKS, amm = LIVE_AMM as object | null, transferRate }: { bids?: object[]; asks?: object[]; amm?: object | null; transferRate?: number } = {}) {
  return node({
    ledger: () => ({ ledger_index: 109151101, ledger: { close_time: CLOSE_TIME } }),
    book_offers: (params) => ({ ledger_index: params.ledger_index, offers: takerGetsXrp(params) ? asks : bids }),
    amm_info: (params) => {
      if (!amm) throw notFound("amm_info");
      if (params.account) return { ledger_index: params.ledger_index, amm: { ...amm, lp_token: { currency: LP, issuer: POOL, value: params.account === SLOT_HOLDER ? "15392582.68416744" : "0" } } };
      return { ledger_index: params.ledger_index, amm };
    },
    account_info: () => ({ account_data: { Account: RLUSD_ISSUER, ...(transferRate ? { TransferRate: transferRate } : {}) } }),
    ledger_entry: () => ({ node: { LedgerEntryType: "FeeSettings", BaseFeeDrops: "10", ReserveBaseDrops: "1000000", ReserveIncrementDrops: "200000" } }),
  });
}

const offer = (account: string, xrp: number, usd: string, extra: object = {}) => ({
  Account: account,
  TakerGets: String(xrp * 1e6),
  TakerPays: rlusd(usd),
  quality: String((Number(usd) / (xrp * 1e6)).toPrecision(15)),
  ...extra,
});
const asksOf = (offers: object[]) => bookSide({ json: { offers }, network: "xrpl:mainnet", base: XRP, quote: RLUSD, bids: false, closeTime: CLOSE_TIME })!;

describe("order book", () => {
  test("prices are quote per base on both sides, whichever way the pair is asked", async () => {
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, client: mainnetNode() });
    // A bid gives RLUSD for XRP: 239.32 RLUSD for 318.16 XRP is 0.7522 RLUSD per XRP.
    expect(view.bestBid).toBeCloseTo(239.3223015 / 318.163545, 12);
    expect(view.bestAsk).toBeCloseTo(24.079073181696 / 31.988736, 12);
    expect(view.bestBid!).toBeLessThan(view.bestAsk!);
    expect(view.mid!.price).toBeCloseTo((view.bestBid! + view.bestAsk!) / 2, 12);
    expect(view.bids.map((l) => l.price)).toEqual([...view.bids.map((l) => l.price)].sort((a, b) => b - a));
    expect(view.asks.map((l) => l.price)).toEqual([...view.asks.map((l) => l.price)].sort((a, b) => a - b));
    expect(view.ledgerIndex).toBe(109151101);

    const inverse = await readBook({ network: "xrpl:mainnet", base: RLUSD, quote: XRP, client: mainnetNode() });
    expect(inverse.bestBid).toBeCloseTo(1 / view.bestAsk!, 12);
    expect(inverse.bestAsk).toBeCloseTo(1 / view.bestBid!, 12);
    expect(inverse.bids[0]!.base).toBeCloseTo(24.079073181696, 9);
    expect(formatBook({ view })).toContain("Prices in RLUSD per XRP");
  });

  test("offers count for what the node says is funded, at their own price; those with nothing are left out", () => {
    const side = asksOf([
      offer("rA", 80, "40", { owner_funds: "100000000" }),
      offer("rA", 80, "40.8", { taker_gets_funded: "20000000", taker_pays_funded: rlusd("10.2") }),
      offer("rA", 50, "26.5", { taker_gets_funded: "0", taker_pays_funded: rlusd("0") }),
    ]);
    expect(side.levels).toEqual([
      { price: 0.5, base: 80, quote: 40, offers: 1 },
      { price: 0.51, base: 20, quote: 10.2, offers: 1 },
    ]);
    expect(side.unfunded).toBe(1);
  });

  test("a remainder so small that the node prices it at 0 is no level", () => {
    const side = asksOf([offer("rA", 80, "40"), offer("rB", 50, "25", { taker_gets_funded: "1", taker_pays_funded: rlusd("0") })]);
    expect(side.levels).toEqual([{ price: 0.5, base: 80, quote: 40, offers: 1 }]);
    expect(side.unfunded).toBe(1);
  });

  test("an MPT offer, whose scale is not read here, fails instead of showing raw numbers", () => {
    const id = "0000000169D5BE43C3031DFB13528F78273FE1F11A0B7907";
    const offers = [{ ...offer("rA", 1, "0.5"), TakerPays: { mpt_issuance_id: id, value: "12345" } }];
    expect(() => bookSide({ json: { offers }, network: "xrpl:mainnet", base: XRP, quote: { kind: "mpt", id }, bids: false, closeTime: CLOSE_TIME })).toThrow("smallest unit");
  });

  test("with one side empty there is no mid, so no AMM depth around it", async () => {
    const client = mainnetNode({ bids: [] });
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, client });
    expect(view).toMatchObject({ mid: null, amm: { status: "pool", depth: null } });
    const text = formatBook({ view });
    expect(text).toContain("trading fee 0.315%.");
    expect(text).not.toContain("within 2% of mid");
    const theme = plain;
    expect(renderBook({ theme, width: 120, view }).join("\n")).not.toContain("±2%");
  });

  test("offers expired at the ledger's close time are left out", () => {
    const side = asksOf([offer("rA", 1, "0.5", { Expiration: CLOSE_TIME }), offer("rB", 2, "1.2", { Expiration: CLOSE_TIME + 1 })]);
    expect(side.expired).toBe(1);
    expect(side.levels.map((l) => l.base)).toEqual([2]);
  });

  test("offers at one price merge into one level", () => {
    const side = asksOf([offer("rA", 10, "5"), offer("rB", 30, "15"), offer("rC", 10, "6")]);
    expect(side.levels).toEqual([
      { price: 0.5, base: 40, quote: 20, offers: 2 },
      { price: 0.6, base: 10, quote: 6, offers: 1 },
    ]);
  });

  test("book and AMM together fill at least as well as either alone, and cover what the book cannot", async () => {
    for (const side of ["buy", "sell"] as const) {
      const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side, amount: 2000, client: mainnetNode() });
      const { book, amm, combined } = view.estimate!;
      expect(book.status).toBe("short");
      expect(amm!.status).toBe("covered");
      expect(combined.status).toBe("covered");
      const better = (a: number, b: number) => (side === "buy" ? a <= b + 1e-12 : a >= b - 1e-12);
      // The book alone fills less, so only the AMM's average compares like for like.
      expect(better(priced(combined).averagePrice, priced(amm).averagePrice)).toBe(true);
      expect(combined.fromBookBase + combined.fromAmmBase).toBeCloseTo(2000, 6);
      expect(combined.fromBookBase).toBeGreaterThan(0);
    }
    const pool = { base: 1000, quote: 500, fee: 0 };
    const levels: Level[] = [
      { price: 0.502, base: 5, quote: 2.51, offers: 1 },
      { price: 0.51, base: 100, quote: 51, offers: 1 },
    ];
    const both = priced(estimateFill({ side: "buy", amount: 20, levels, pool }));
    expect(both.averagePrice).toBeLessThanOrEqual(priced(estimateFill({ side: "buy", amount: 20, levels, pool: null })).averagePrice);
    expect(both.averagePrice).toBeLessThanOrEqual(priced(estimateFill({ side: "buy", amount: 20, levels: [], pool })).averagePrice);
    // The pool trades first, while it is cheaper than the 0.502 level, then between levels until its marginal price
    // (fee 0: quote/base) meets 0.51, where 1000·500 = base·quote leaves base = √(500000/0.51); the 0.51 level does the rest.
    expect(both.startPrice).toBe(0.5);
    expect(both.fromAmmBase).toBeCloseTo(1000 - Math.sqrt(500_000 / 0.51), 9);
    expect(both.fromBookBase).toBeCloseTo(20 - both.fromAmmBase, 9);
  });

  test("an amount beyond the book's liquidity is reported short, with what is there", () => {
    const fill = estimateFill({ side: "sell", amount: 50, levels: [{ price: 0.5, base: 30, quote: 15, offers: 2 }], pool: null });
    expect(fill).toMatchObject({ status: "short", baseAmount: 30, quoteAmount: 15, averagePrice: 0.5 });
    expect(estimateFill({ side: "buy", amount: 1, levels: [], pool: null }).status).toBe("none");
  });

  test("with no liquidity the estimate sends nothing", async () => {
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "buy", amount: 1, client: mainnetNode({ asks: [], amm: null }) });
    expect(view.estimate).toMatchObject({ combined: { status: "none" }, sends: null });
    expect(formatBook({ view })).not.toContain("You would send");
  });

  test("an amount too large to be a finite number is refused", async () => {
    const tool = dexTools.find((t) => t.name === "xrpl_orderbook")!;
    await expect(tool.run({ base: "XRP", quote: "RLUSD", side: "buy", amount: `1${"0".repeat(400)}` } as never, { network: "xrpl:mainnet" })).rejects.toThrow("finite");
  });

  test("asking for more never shows less: beyond the pool's reserve there is no price, only the most there is", async () => {
    const pool = { base: 100, quote: 100, fee: 0 };
    const levels: Level[] = [{ price: 1.5, base: 10, quote: 15, offers: 1 }];
    const fills = [50, 105, 110, 200].map((amount) => estimateFill({ side: "buy", amount, levels, pool }));
    expect(fills.map((f) => f.status)).toEqual(["covered", "covered", "unbounded", "unbounded"]);
    expect(fills.map((f) => f.baseAmount)).toEqual([50, 105, 110, 110]);
    expect(fills[3]).toEqual({ status: "unbounded", baseAmount: 110, startPrice: 1, fromAmmBase: 100, fromBookBase: 10 });
    expect(estimateFill({ side: "buy", amount: 150, levels: [], pool })).toMatchObject({ status: "unbounded", baseAmount: 100 });
    // Selling into a pool always has a price.
    expect(estimateFill({ side: "sell", amount: 1e6, levels: [], pool }).status).toBe("covered");
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "buy", amount: 1e12, client: mainnetNode() });
    const text = formatBook({ view });
    expect(text).toContain("AMM only: NOT covered at any price: the pool's reserve holds 2,119,056.33 XRP");
    expect(text).toContain("book and AMM: NOT covered at any price: the pool's reserve and the book together hold");
    expect(text).not.toContain("You would send");
  });

  test("a book cut at the node's limit is short of what was read, not of all there is", async () => {
    const estimate = async (asks: object[], side: "buy" | "sell" = "buy") =>
      formatBook({ view: await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side, amount: 1e12, client: mainnetNode({ asks }) }) });
    const full = Array.from({ length: 100 }, () => offer("rA", 1, "0.76"));
    const cut = await estimate(full);
    expect(cut).toContain("book only: NOT covered: only 100 XRP in the first 100 offers read;");
    expect(cut).toContain("AMM only: NOT covered at any price: the pool's reserve holds");
    expect(cut).toContain("the pool's reserve and the first 100 offers read together hold");
    expect(await estimate(full.slice(1))).toContain("book only: NOT covered: only 99 XRP available;");
    expect(await estimate(full.map((o) => ({ ...o, Expiration: CLOSE_TIME })))).toContain("book only: no liquidity in the first 100 offers read");
    // Selling takes the bids, which were read to the end.
    expect(await estimate(full, "sell")).toMatch(/book only: NOT covered: only [\d.,]+ XRP available;/);
  });

  test("the issuer's transfer fee is stated and added to what the taker sends", async () => {
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "buy", amount: 100, client: mainnetNode({ transferRate: 1_002_000_000 }) });
    expect(view.transferFeePercent).toEqual({ base: 0, quote: 0.2 });
    expect(view.estimate!.sends!.transferFee!.amountWithFee).toBeCloseTo(priced(view.estimate!.combined).quoteAmount * 1.002, 9);
    expect(formatBook({ view })).toContain("0.2% transfer fee");
  });

  test("on Xahau the book is read and the AMM is not", async () => {
    const xah = node({
      ledger: () => ({ ledger_index: 5, ledger: { close_time: CLOSE_TIME } }),
      book_offers: (params) => ({ offers: [], ledger_index: params.ledger_index }),
      account_info: () => ({ account_data: {} }),
    });
    const usd = parseAsset({ text: `USD.${RLUSD_ISSUER}`, network: "xahau:mainnet" });
    const view = await readBook({ network: "xahau:mainnet", base: { kind: "native", native: "XAH" }, quote: usd, side: "buy", amount: 1, client: xah });
    expect(view.amm.status).toBe("notEnabled");
    expect(view.estimate!.combined.status).toBe("none");
    expect(xah.calls).not.toContain("amm_info");
  });

  test("the ladder fits 80 and 120 columns in at most 24 lines and keeps its source", async () => {
    const view = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, client: mainnetNode() });
    const theme = ansi;
    for (const width of [80, 120]) {
      const lines = renderBook({ theme, width, view });
      expect(lines.length).toBeLessThanOrEqual(24);
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(Bun.stripANSI(lines[0]!)).toEndWith(" ledger 109,151,101 ─╮");
      expect(Bun.stripANSI(lines.at(-1)!)).toStartWith("╰─ xrplcluster.com ─");
    }
  });
});

describe("AMM", () => {
  test("swaps follow rippled's swapAssetIn and swapAssetOut, worked by hand", () => {
    // 1000 XRP and 500 USD at a 1% fee. Taking 10 XRP: (500·1000/990 − 500)/0.99 = 5.101520253 USD in.
    const buyPool = { in: 500, out: 1000, fee: 1000 };
    expect(swapOut({ pool: buyPool, amountOut: 10 })).toBeCloseTo(5.101520253, 9);
    // Putting 10 XRP in: 500 − 500·1000/(1000 + 10·0.99) = 4.901475394 USD out.
    expect(swapIn({ pool: { in: 1000, out: 500, fee: 1000 }, amountIn: 10 })).toBeCloseTo(4.901475394, 9);
    expect(swapOut({ pool: buyPool, amountOut: 1000 })).toBe(Infinity);
    // Dust from a deep pool keeps its digits: 1e-6 out of 2.1e6 costs in·out/(out − 1e-6), not a difference of two large numbers.
    const deep = { in: 1_596_127.452527901, out: 2_119_056.329437, fee: 0 };
    expect(swapOut({ pool: deep, amountOut: 1e-6 }) / (deep.in / deep.out) / 1e-6).toBeCloseTo(1, 9);
    expect(swapIn({ pool: deep, amountIn: 1e-6 }) / (deep.out / deep.in) / 1e-6).toBeCloseTo(1, 9);
    const fill = priced(estimateFill({ side: "buy", amount: 10, levels: [], pool: { base: 1000, quote: 500, fee: 1000 } }));
    expect(fill.quoteAmount).toBeCloseTo(5.101520253, 9);
    // Against the fee-inclusive spot 0.5/0.99: 0.5101520253/0.5050505051 − 1 = 1.0101%.
    expect(fill.priceImpactPercent).toBeCloseTo(1.0101010, 6);
  });

  test("reads the pool pinned to one ledger, with votes, slot, holder share and the slot discount", async () => {
    const answers = mainnetNode();
    const ledgers: unknown[] = [];
    const client: RpcClient = {
      request: (method, params, options) => {
        if (method === "amm_info") ledgers.push((params as { ledger_index?: unknown }).ledger_index);
        return answers.request(method, params, options);
      },
    };
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: SLOT_HOLDER, side: "buy", amount: 1000, client });
    if (view.status !== "pool") throw new Error(view.status);
    expect(view.pool).toMatchObject({ account: POOL, reserve: "2119056.329437", reserve2: "1596127.452527901", tradingFee: 315, assetFrozen: false });
    expect(view.pool.voteSlots[0]).toEqual({ account: "rJ4XeEzorvsQp6un4h9CjtANEsB3Qcc8iA", tradingFeePercent: 1, weightPercent: 3.419 });
    expect(view.pool.auctionSlot).toMatchObject({ active: false, expires: "2026-03-02T17:05:00.000Z", discountedFeePercent: 0.031 });
    if (!view.holder?.exists) throw new Error("no holder");
    expect(view.holder).toMatchObject({ lpTokens: "15392582.68416744", holdsSlot: false });
    expect(view.holder.sharePercent).toBeCloseTo(1, 9);
    expect(view.holder.redeem).toBeCloseTo(21190.56329437, 6);
    // An expired slot gives no discount.
    expect(view.quote!.discounted).toBeNull();
    expect([...new Set(ledgers)]).toEqual([109151101]);

    const active = mainnetNode({ amm: { ...LIVE_AMM, auction_slot: { ...LIVE_AMM.auction_slot, time_interval: 3 } } });
    const discounted = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: SLOT_HOLDER, side: "buy", amount: 1000, client: active });
    if (discounted.status !== "pool") throw new Error(discounted.status);
    expect(priced(discounted.quote!.discounted).quoteAmount).toBeLessThan(priced(discounted.quote!.fill).quoteAmount);
    expect(formatAmm({ view: discounted })).toContain("At the slot's discounted fee");
    // An account the holder named in auth_accounts trades at the discount too.
    const authorized = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: "rNy92d5CrBQ1eC5HUokq1LDfcuLPvTfh4X", side: "buy", amount: 1000, client: active });
    expect(authorized.status === "pool" && authorized.quote!.discounted).not.toBeNull();
  });

  test("a pool with a frozen asset gives no quote and is left out of the book's depth and estimate", async () => {
    const amm = { ...LIVE_AMM, asset2_frozen: true };
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, side: "buy", amount: 1000, client: mainnetNode({ amm }) });
    expect(view.status === "pool" && view.quote).toBeNull();
    expect(formatAmm({ view })).toContain("Frozen: RLUSD; the pool trades nothing while an asset is frozen, so it is not quoted.");
    const book = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "sell", amount: 100, client: mainnetNode({ amm }) });
    const alone = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "sell", amount: 100, client: mainnetNode({ amm: null }) });
    expect(book.amm).toEqual({ status: "frozen", poolAccount: POOL });
    expect(book.estimate).toEqual(alone.estimate);
    expect(formatBook({ view: book })).toContain(`AMM ${POOL} holds a frozen asset`);
    await expect(fetchAmmQuote({ client: mainnetNode({ amm }) })).rejects.toThrow("nobody can trade with it");
    expect((await fetchAmmQuote({ client: mainnetNode() })).price).toBeCloseTo(0.7532, 3);
  });

  test("amounts the node writes in exponent form come out as plain decimals", async () => {
    const amm = { ...LIVE_AMM, amount2: rlusd("1596127452527901e-2"), lp_token: { currency: LP, issuer: POOL, value: "1539258268416744e-1" } };
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, client: mainnetNode({ amm }) });
    expect(view.status === "pool" && [view.pool.reserve2, view.pool.lpToken.supply]).toEqual(["15961274525279.01", "153925826841674.4"]);
  });

  test.each([
    ["rippled", malformed],
    ["Clio", () => notFound("amm_info")],
  ])("an account that is not on the ledger still gets the pool (%s's answer)", async (_node, error) => {
    const answers = mainnetNode();
    const client: RpcClient = { request: (method, params, options) => ((params as { account?: string }).account ? Promise.reject(error()) : answers.request(method, params, options)) };
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: "rKJ4smwdQYKGw8P3QtYcs99MNCJq3CMed", client });
    expect(view).toMatchObject({ status: "pool", pool: { account: POOL }, holder: { exists: false, account: "rKJ4smwdQYKGw8P3QtYcs99MNCJq3CMed" } });
    expect(formatAmm({ view })).toContain("rKJ4smwdQYKGw8P3QtYcs99MNCJq3CMed does not exist on xrpl:mainnet at this ledger, so it holds no LP tokens.");
  });

  test("a really malformed address stays an error", async () => {
    const answers = mainnetNode();
    const client: RpcClient = { request: (method, params, options) => ((params as { account?: string }).account ? Promise.reject(malformed()) : answers.request(method, params, options)) };
    await expect(readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: "rNotAnAddress", client })).rejects.toThrow("Account malformed");
  });

  test("reversed asking order gives reserves in the order asked", async () => {
    const view = await readAmm({ network: "xrpl:mainnet", asset: RLUSD, asset2: XRP, client: mainnetNode() });
    if (view.status !== "pool") throw new Error(view.status);
    expect([view.pool.reserve, view.pool.reserve2]).toEqual(["1596127.452527901", "2119056.329437"]);
  });

  test("no pool is a normal answer, with AMMCreate's fee read from the node", async () => {
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, client: mainnetNode({ amm: null }) });
    expect(view).toMatchObject({ status: "none", createFeeDrops: "200000", ledgerIndex: 109151101 });
    expect(formatAmm({ view })).toContain("AMMCreate; its fee is one owner reserve, 0.2 XRP");
  });

  test("a pool with no reserves is empty, with no price, and the book alone answers the estimate", async () => {
    const amm = { ...LIVE_AMM, amount: "0", amount2: rlusd("0"), lp_token: { currency: LP, issuer: POOL, value: "0" } };
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, account: SLOT_HOLDER, side: "buy", amount: 5, client: mainnetNode({ amm }) });
    expect(view.status).toBe("empty");
    expect(formatAmm({ view })).toContain(`Pool account ${POOL} is empty: its reserves are 0 XRP and 0 RLUSD`);
    const theme = plain;
    expect(renderAmm({ theme, width: 120, view }).join("\n")).toContain("The AMM is empty");

    const book = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "sell", amount: 100, client: mainnetNode({ amm }) });
    const alone = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "sell", amount: 100, client: mainnetNode({ amm: null }) });
    expect(book.amm).toEqual({ status: "empty", poolAccount: POOL });
    expect(book.estimate).toEqual(alone.estimate);
    expect(formatBook({ view: book })).toContain(`AMM ${POOL} is empty`);
    expect(formatBook({ view: book })).not.toContain("NaN");
    expect(renderBook({ theme, width: 120, view: book }).join("\n")).toContain("the AMM is empty");
  });

  test("on Xahau it says AMMs are not enabled without asking amm_info", async () => {
    const client = node({ ledger: () => ({ ledger_index: 5, ledger: { close_time: 1 } }) });
    const view = await readAmm({ network: "xahau:mainnet", asset: { kind: "native", native: "XAH" }, asset2: parseAsset({ text: `USD.${RLUSD_ISSUER}`, network: "xahau:mainnet" }), client });
    expect(view.status).toBe("notEnabled");
    expect(client.calls).toEqual(["ledger"]);
    expect(formatAmm({ view })).toContain("AMMs are not enabled on xahau:mainnet");
  });

  test("the panel fits 80 and 120 columns in at most 24 lines and keeps its source", async () => {
    const view = await readAmm({ network: "xrpl:mainnet", asset: XRP, asset2: RLUSD, client: mainnetNode() });
    const theme = ansi;
    for (const width of [80, 120]) {
      const lines = renderAmm({ theme, width, view });
      expect(lines.length).toBeLessThanOrEqual(24);
      expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(Bun.stripANSI(lines[0]!)).toEndWith(" ledger 109,151,101 ─╮");
      expect(Bun.stripANSI(lines.at(-1)!)).toStartWith("╰─ xrplcluster.com ─");
    }
  });
});

describe("asset ids", () => {
  const issuer = RLUSD_ISSUER;
  const hex = (text: string) => Buffer.from(text).toString("hex").toUpperCase().padEnd(40, "0");
  test.each([
    ["USD", `USD.${issuer}`],
    [hex("USD"), `${hex("USD")}.${issuer}`],
    [hex("XRP"), `${hex("XRP")}.${issuer}`],
    [hex("A B"), `${hex("A B")}.${issuer}`],
    [RLUSD_HEX, `RLUSD.${issuer}`],
    ["0158415500000000C1F76FF6ECB0BAC600000000", `0158415500000000C1F76FF6ECB0BAC600000000.${issuer}`],
  ])("%s reads back as itself from %s", (currency, id) => {
    const asset: Asset = { kind: "issued", currency, issuer };
    expect(assetId(asset)).toBe(id);
    expect(parseAsset({ text: assetId(asset), network: "xrpl:mainnet" })).toEqual(asset);
  });

  test("a 3-character code written out as the ledger stores it is that code; XRP's never is", () => {
    const stored = (text: string) => `${"0".repeat(24)}${Buffer.from(text).toString("hex")}${"0".repeat(10)}`;
    const id = (text: string) => assetId(parseAsset({ text: `${stored(text)}.${issuer}`, network: "xrpl:mainnet" }));
    expect([id("USD"), id("XRP")]).toEqual([`USD.${issuer}`, `${stored("XRP")}.${issuer}`]);
  });

  test("a 40-hex code that spells USD is another currency than USD", () => {
    expect(sameAsset({ kind: "issued", currency: hex("USD"), issuer }, { kind: "issued", currency: "USD", issuer })).toBe(false);
  });
});

describe("text", () => {
  test("amounts below 1 keep six significant digits, larger ones fewer decimals and thousands separators", () => {
    expect([formatQuantity(0.00000082), formatQuantity(1e-7), formatQuantity(0.123456789), formatQuantity(0), formatQuantity(1.23456), formatQuantity(1234.567)]).toEqual([
      "0.00000082",
      "0.0000001",
      "0.123457",
      "0",
      "1.2346",
      "1,234.57",
    ]);
  });
});

describe("depth within 2% of mid", () => {
  test("book and AMM, against values worked by hand", async () => {
    // Bids at 0.98 and 0.97 RLUSD per XRP, asks at 1.02 and 1.03: mid 1, band 0.98 to 1.02, both edges in.
    const bid = (xrp: number, usd: string) => ({ Account: "rB", TakerGets: rlusd(usd), TakerPays: String(xrp * 1e6), quality: String(xrp * 1e6 / Number(usd)) });
    const amm = { ...LIVE_AMM, amount: "1000000000", amount2: rlusd("1000"), trading_fee: 0 };
    const view = await readBook({
      network: "xrpl:mainnet",
      base: XRP,
      quote: RLUSD,
      client: mainnetNode({ bids: [bid(10, "9.8"), bid(10, "9.7")], asks: [offer("rA", 10, "10.2"), offer("rC", 10, "10.3")], amm }),
    });
    expect(view.mid!.depth).toEqual({ bids: { base: 10, quote: 9.8 }, asks: { base: 10, quote: 10.2 } });
    if (view.amm.status !== "pool") throw new Error(view.amm.status);
    // 1000 XRP and 1000 RLUSD, no fee: selling until the price is 0.98 takes 1000(√(1/0.98) − 1) XRP in; buying until
    // 1.02 takes 1000(1 − 1/√1.02) XRP out.
    expect(view.amm.depth!.bidsBase).toBeCloseTo(10.1525445522, 8);
    expect(view.amm.depth!.asksBase).toBeCloseTo(9.8524570233, 8);
  });
});

describe("dry run", () => {
  test("Signers stay, with blank signatures, so the node prices a multisigned transaction; a new MPT's scale is read at the current ledger", async () => {
    const sent: Record<string, unknown>[] = [];
    const client = node({
      simulate: (params) => (sent.push(params.tx_json as Record<string, unknown>), { engine_result: "tesSUCCESS", ledger_index: 1, meta: { AffectedNodes: [{ CreatedNode: { LedgerEntryType: "MPToken", LedgerIndex: "2", NewFields: { Account: SLOT_HOLDER, MPTokenIssuanceID: "00".repeat(24), MPTAmount: "150" } } }] } }),
      ledger_entry: (params) => {
        expect(params.ledger_index).toBe("current");
        return { node: { AssetScale: 2 } };
      },
    });
    const Signers = [{ Signer: { Account: RLUSD_ISSUER, SigningPubKey: "02AB", TxnSignature: "3045" } }];
    const { changes } = await simulate({ network: "xrpl:mainnet", tx: { TransactionType: "Payment", Account: SLOT_HOLDER, SigningPubKey: "", Signers }, client });
    expect(sent[0]!.Signers).toEqual([{ Signer: { Account: RLUSD_ISSUER, SigningPubKey: "02AB", TxnSignature: "" } }]);
    expect(changes[0]).toMatchObject({ change: "1.5" });
  });
  test.each([
    ["1235.66789", "1234.56789", "-1.1"],
    ["1234567890.12345", "1234567890.13345", "0.01"],
    ["1e-15", "3e-15", "0.000000000000002"],
    ["-1235.66789", "-1234.56789", "-1.1"],
  ])("a trust line going from %s to %s changes by exactly %s", async (before, after, change) => {
    const [holder, issuer] = [SLOT_HOLDER, RLUSD_ISSUER];
    const limit = (account: string) => ({ currency: "USD", issuer: account, value: "0" });
    const balance = (value: string) => ({ currency: "USD", issuer: "rrrrrrrrrrrrrrrrrrrrBZbvji", value });
    const [low, high] = after.startsWith("-") ? [issuer, holder] : [holder, issuer];
    const client = node({
      simulate: () => ({
        engine_result: "tesSUCCESS",
        ledger_index: 1,
        meta: {
          AffectedNodes: [
            { ModifiedNode: { LedgerEntryType: "RippleState", LedgerIndex: "1", FinalFields: { Balance: balance(after), LowLimit: limit(low), HighLimit: limit(high) }, PreviousFields: { Balance: balance(before) } } },
          ],
        },
      }),
    });
    const { changes } = await simulate({ network: "xrpl:mainnet", tx: { TransactionType: "Payment", Account: holder }, client });
    expect(changes).toEqual([{ account: holder, asset: { kind: "issued", currency: "USD", issuer }, change }]);
  });
});

describe("token pairs", () => {
  test("a token-to-token estimate says it leaves out the path through XRP", async () => {
    const USD = parseAsset({ text: `USD.${SLOT_HOLDER}`, network: "xrpl:mainnet" });
    const client = node({
      ledger: () => ({ ledger_index: 1, ledger: { close_time: CLOSE_TIME } }),
      book_offers: () => ({ offers: [] }),
      amm_info: () => Promise.reject(notFound("amm_info")),
      account_info: () => ({ account_data: {} }),
    });
    const view = await readBook({ network: "xrpl:mainnet", base: RLUSD, quote: USD, side: "buy", amount: 1, client });
    expect(formatBook({ view })).toContain("the payment engine may also route through XRP");
    const xrp = await readBook({ network: "xrpl:mainnet", base: XRP, quote: RLUSD, side: "buy", amount: 1, client: mainnetNode() });
    expect(formatBook({ view: xrp })).not.toContain("route through XRP");
  });
});

describe("tools", () => {
  const tool = (name: string) => dexTools.find((t) => t.name === name)!;

  test("xrpl_orderbook: an unknown transfer fee is null, not 0, and an amount no price covers sends nothing", async () => {
    const orderbook = tool("xrpl_orderbook");
    const answers = mainnetNode();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: [object] };
      if (method === "account_info") return Response.json({ result: { status: "error", error: "actNotFound", error_message: "Account not found." } });
      return Response.json({ result: { status: "success", ...((await answers.request(method, params[0])) as object) } });
    }) as typeof fetch;
    try {
      const buy = (amount: string) => orderbook.run({ base: "XRP", quote: "RLUSD", side: "buy", amount }, { network: "xrpl:mainnet" });
      const covered = await buy("100");
      expect(covered.structured).toMatchObject({ transferFeePercent: { base: 0, quote: null }, estimate: { sends: { transferFee: null } } });
      expect(covered.text).toContain("plus an unknown transfer fee");
      const uncovered = await buy("1000000000000");
      expect(uncovered.structured).toMatchObject({ estimate: { sends: null } });
      const { check } = compile(orderbook.output);
      expect([check(covered.structured), check(uncovered.structured)]).toEqual([true, true]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("side and amount go together", async () => {
    await expect(tool("xrpl_orderbook").run({ base: "XRP", quote: "RLUSD", side: "buy" }, { network: "xrpl:mainnet" })).rejects.toThrow("side and amount go together");
  });

  test.skipIf(!live)("live: mainnet XRP/RLUSD mid is within 5% of Bitstamp's XRP/USD, and the AMM sits near it", async () => {
    const [{ text, structured }, quotes] = await Promise.all([
      tool("xrpl_orderbook").run({ base: "XRP", quote: "RLUSD", side: "buy", amount: "5000" }, { network: "xrpl:mainnet" }),
      fetchExchangeQuotes({ exchange: "bitstamp", fiats: ["usd"] }),
    ]);
    console.log(text);
    const view = structured as { mid: { price: number }; bestBid: number; bestAsk: number; amm: { status: string; spotPrice: number }; estimate: { book: { status: string; averagePrice: number }; amm: { averagePrice: number }; combined: { status: string; averagePrice: number } } };
    const usd = quotes.quotes[0]!.price;
    expect(Math.abs(view.mid.price / usd - 1)).toBeLessThan(0.05);
    expect(view.bestBid).toBeLessThan(view.bestAsk);
    expect(view.amm.status).toBe("pool");
    expect(Math.abs(view.amm.spotPrice / view.mid.price - 1)).toBeLessThan(0.02);
    expect(view.estimate.combined.status).toBe("covered");
    expect(view.estimate.combined.averagePrice).toBeLessThanOrEqual(view.estimate.amm.averagePrice + 1e-12);
    expect(view.estimate.book.status).toBe("covered");
    expect(view.estimate.combined.averagePrice).toBeLessThanOrEqual(view.estimate.book.averagePrice + 1e-12);
  });

  test.skipIf(!live)("live: the combined estimate matches what the payment engine would fill, book and AMM together", async () => {
    const network = "xrpl:mainnet" as const;
    const [base, quote] = [parseAsset({ text: "XRP", network }), parseAsset({ text: "RLUSD", network })];
    // A large account, so its balance does not cut the fill short; simulate needs no key.
    const Account = "rPz2qA93PeRCyHyFCqyNggnyycJR1N4iNf";
    const statuses = new Set<string>();
    const offBy = async (amount: number): Promise<number> => {
      const [view, dryRun] = await Promise.all([
        readBook({ network, base, quote, side: "sell", amount }),
        simulate({ network, tx: { TransactionType: "OfferCreate", Account, TakerGets: `${amount}000000`, TakerPays: { currency: "524C555344000000000000000000000000000000", issuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", value: String(amount / 2) }, Flags: 0x000a0000 } }),
      ]);
      const received = Number(dryRun.changes.find((c) => c.account === Account && c.asset.kind === "issued")?.change);
      const estimate = view.estimate!;
      statuses.add(estimate.combined.status);
      // A busy ledger (telCAN_NOT_QUEUE and the like) fills nothing, and an uncovered estimate may only be the book
      // moving between the two reads: both are samples to ask again, and the status is checked after the loop.
      if (dryRun.result !== "tesSUCCESS" || estimate.combined.status !== "covered") return Infinity;
      const off = priced(estimate.combined).quoteAmount / received - 1;
      // Past the 100 offers read, the engine fills from deeper offers too, so it can only receive more.
      return estimate.book.status !== "covered" && view.truncated.bids ? Math.max(off, 0) : Math.abs(off);
    };
    // The dry run is a ledger later, and a market maker's large offer can come or go between the two (seen on
    // 2026-12-23: up to 1.3% apart, then 0.00%). A wrong estimate is off every time.
    for (const amount of [1_000, 90_000]) {
      statuses.clear();
      let closest = await offBy(amount);
      for (let i = 0; i < 5 && closest >= 0.002; i++) {
        await Bun.sleep(4_000);
        closest = Math.min(closest, await offBy(amount));
      }
      expect(statuses).toContain("covered");
      expect(closest).toBeLessThan(0.002);
    }
  }, 90_000);

  test.skipIf(!live)("live: mainnet XRP/RLUSD AMM with a swap quote, and a pair with no pool", async () => {
    const { text, structured } = await tool("xrpl_amm").run({ asset: "XRP", asset2: "RLUSD", side: "sell", amount: "100" }, { network: "xrpl:mainnet" });
    console.log(text);
    expect(structured).toMatchObject({ status: "pool", quote: { fill: { status: "covered" } } });
    const none = await tool("xrpl_amm").run({ asset: "RLUSD", asset2: `USD.${RLUSD_ISSUER}` }, { network: "xrpl:mainnet" });
    expect(none.structured).toMatchObject({ status: "none" });
    console.log(none.text);
  });
});
