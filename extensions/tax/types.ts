import { arr, bool, int, lit, map, nullable, num, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-schema";

import type { Lang } from "../i18n.ts";

// Records for a Japanese tax return. xrpler adds up what the ledger and the user say; it does not decide how a transaction
// is taxed. Where the law leaves a choice, the choice is a setting with its source (docs/tax/rules.md), never a default
// passed off as fact: 税理士法 2条・52条 keep advice on a person's own case to tax accountants.

/** An amount of one asset: `asset` is XRP, XAH, a token's tokenId (history.ts: RLUSD.r…), an MPT id or JPY; `quantity` an exact positive decimal in whole units, an MPT's AssetScale applied. */
export const Movement = obj({ asset: str(), quantity: str({ pattern: "^\\d+(\\.\\d+)?$" }) });
export type Movement = Static<typeof Movement>;

/** `NFT:` and the NFTokenID or URIToken id, 64 hex: a token's id always has a dot, so one named `NFT:…` stays a token. */
export const isNft = (asset: string): boolean => /^NFT:[0-9A-F]{64}$/i.test(asset);
/**
 * The engine's rows for principal in vaults and loans, `vault:` or `loan:`, then the position's 64-hex id (or, without
 * one, the counterparty's address, else `unknown`) and the asset. Carried from year to year at 0 yen: bookkeeping, not
 * assets anyone holds or files.
 */
export const isPosition = (asset: string): boolean => /^(vault|loan):([0-9A-F]{64}|r[1-9A-HJ-NP-Za-km-z]{24,34}|unknown):/.test(asset);

/**
 * Tokens their issuer redeems 1:1 for US dollars, by assetId: Ripple's RLUSD
 * (docs.ripple.com/products/stablecoin/overview/token-addresses) and Circle's USDC
 * (developers.circle.com/stablecoins/usdc-contract-addresses), on mainnet, the only networks recorded.
 */
export const USD_TOKENS: ReadonlyMap<string, string> = new Map([
  ["RLUSD.rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", "RLUSD"],
  ["USDC.rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE", "USDC"],
]);

/** Before the tokenId of a token on Xahau, whose issuers can have the same address and code on the XRPL. */
export const ON_XAHAU = "xahau/";

/** An AMM's LP token: a currency code whose first byte is 0x03, issued by the AMM's account (XLS-30); it has no market of its own. */
export const isLpToken = (asset: string): boolean => /^03[0-9A-F]{38}\./i.test(asset);

/** One thing that moved the user's assets, as read, before anyone says what it was. Never rewritten once stored. */
export const Entry = obj({
  /**
   * `<source>:<account>:<tx hash>` or `<source>:<file sha256>:<line>`; stable, so reading twice adds nothing. The
   * account is in it because one transaction between two of the user's accounts is an entry for each.
   */
  id: str(),
  /** UTC, ISO 8601: the ledger's close time or the exchange's own time. Years are counted in JST. */
  time: str(),
  /** xrpl:mainnet, xahau:mainnet, or the exchange's name as the user gave it. */
  source: str(),
  account: nullable(str({ description: "The user's address; null for an imported exchange record" })),
  hash: nullable(str()),
  ledgerIndex: nullable(int()),
  type: str({ description: "TransactionType, or the import's own action" }),
  received: arr(Movement),
  sent: arr(Movement),
  /** Network fee the account itself paid (burned), or an exchange's trading fee; not included in `sent`. */
  fee: nullable(Movement),
  counterparty: nullable(str()),
  /** VaultID or LoanID (LoanBrokerID for its cover): whose principal moved. Absent for everything else. */
  position: opt(str()),
  destinationTag: nullable(int()),
  memo: nullable(str()),
  /**
   * For a payment, what the other side gained (or, for one received, gave) when that is not what this side moved: another
   * asset, or another amount of it because the issuer charges for transfers. Absent when both match.
   */
  otherSide: opt(arr(Movement)),
});
export type Entry = Static<typeof Entry>;

/** A payment that reached the other side as an asset this side did not move: an exchange on the way, not an issuer's fee. */
export function changedOnTheWay({ sent, received, otherSide = [] }: Entry): boolean {
  const mine = sent.length ? sent : received;
  return otherSide.some(({ asset }) => !mine.some((m) => m.asset === asset));
}

/** Whether `self` would lose value: it books neither side, so it holds only for one asset that stayed the user's. */
export function selfDropsValue(entry: Entry): boolean {
  const crypto = (movements: Movement[]) => movements.some(({ asset }) => asset !== "JPY");
  return changedOnTheWay(entry) || (crypto(entry.sent) && crypto(entry.received));
}

/**
 * A vault withdrawal paid straight to another account (XLS-65 `Destination`): each side's record shows one half, shares
 * given back or coins received. `counterparty` is the other account; whether it is the user's own is for the caller.
 */
export const paidOutOfVault = (entry: Entry): boolean => entry.type === "VaultWithdraw" && entry.counterparty !== null && entry.counterparty !== entry.account && !(entry.sent.length && entry.received.length);

/**
 * What an entry was. `trade`, `liquidity`, `vault`, `loan` and `none` follow from the ledger; the rest only the user
 * knows, since a payment in can be a purchase, wages or their own coins coming home.
 */
export const Category = union([
  /** `yen` is what the swap was worth, given by the user when no price was found for either side. */
  obj({ kind: lit("trade"), yen: opt(int({ minimum: 0 })) }),
  obj({ kind: lit("liquidity") }),
  /** `yen` is what came back beyond the principal (or, without that, the interest a borrower paid), given by the user when no price was found. */
  obj({ kind: lit("vault"), yen: opt(int({ minimum: 0 })) }),
  obj({ kind: lit("loan"), yen: opt(int({ minimum: 0 })) }),
  /** Nothing but a fee: settings, trust lines, offers that did not fill. */
  obj({ kind: lit("none") }),
  obj({ kind: lit("self") }),
  obj({ kind: lit("buy"), yen: int({ minimum: 0 }) }),
  obj({ kind: lit("sell"), yen: int({ minimum: 0 }) }),
  /** Paid for goods or services with it. `yen` is their price; without it the market value stands in. */
  obj({ kind: lit("spend"), yen: opt(int({ minimum: 0 })) }),
  /** Reward, interest, wages or a sale paid in crypto: income at its value on arrival. */
  obj({ kind: lit("income"), yen: opt(int({ minimum: 0 })) }),
  obj({ kind: lit("airdrop") }),
  obj({ kind: lit("split") }),
  obj({ kind: lit("giftReceived"), yen: opt(int({ minimum: 0 })) }),
  /** `yen` is the deceased's own cost, carried over; market value only for bequests to a non-heir (FAQ 1-5 ④). */
  obj({ kind: lit("inherited"), yen: int({ minimum: 0 }) }),
  /** `yen` is its value when given, from the user or the imported row, used where no price was found. */
  obj({ kind: lit("giftGiven"), yen: opt(int({ minimum: 0 })) }),
  obj({ kind: lit("lost") }),
  obj({ kind: lit("ignore") }),
]);
export type Category = Static<typeof Category>;

/** The user's answer for one entry, given at `at`. A later answer replaces an earlier one; both stay in the file. */
export const Answer = obj({ entry: str(), category: Category, note: nullable(str()), at: str() });
export type Answer = Static<typeof Answer>;

/** A value in yen and where it came from, kept with the entry it was used for. */
export const Quote = obj({
  asset: str(),
  /** The entry's time. */
  time: str(),
  /** Yen for one unit, as the source gave it (a decimal string). */
  yen: str(),
  source: str({ description: "e.g. bitbank XRP/JPY 1hour candle close, 三菱UFJ銀行 TTM" }),
  url: str(),
  retrieved: str(),
});
export type Quote = Static<typeof Quote>;

/** Choices the law leaves to the taxpayer, each explained with its source in docs/tax/rules.md. */
export const Settings = obj({
  /** Whether new transactions are read; `/xrp tax off` leaves the addresses and records. */
  recording: bool(),
  addresses: arr(str({ description: "Accounts whose transactions are recorded" })),
  ownAddresses: arr(str({ pattern: "^r[1-9A-HJ-NP-Za-km-z]{24,34}(:\\d{1,10})?$", description: "Other accounts of the user: moves between them are not sales. An exchange deposit address is r…:<destination tag>" })),
  /**
   * Assets valued by 移動平均法, with the day its notification was filed; every other asset uses 総平均法, the statutory
   * default. The choice is made per asset and needs the notification (所得税法施行令 119条の3, 119条の5).
   */
  movingAverage: map(str({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
  priceSource: oneOf(["bitbank", "gmo"]),
  /** AMM deposits: an exchange for LP tokens, or still the same assets. No official view (rules.md B). */
  liquidity: oneOf(["exchange", "hold"]),
  /** Burned network fees: an expense at cost, or only a smaller holding. No official view (rules.md C). */
  networkFee: oneOf(["expense", "quantity"]),
  /** Sold more than the records explain: cost 0, or 5% of the proceeds (所得税基本通達 48の2-4). */
  missingCost: oneOf(["zero", "fivePercent"]),
  /** Airdrops: at market value, or 0 yen where there was no market (rules.md D). */
  airdrop: oneOf(["market", "zero"]),
});
export type Settings = Static<typeof Settings>;

/**
 * What a fee does to the figures. Cryptact's own fee rows say it by their Action, which an imported entry keeps as its
 * `type`; any other fee in yen is an expense, and one in crypto follows the setting.
 */
export function feeTreatment({ entry: { account, type, fee }, settings }: { entry: Entry; settings: Settings }): Settings["networkFee"] {
  if (account === null && type === "SENDFEE") return "quantity";
  if ((account === null && type === "DEFIFEE") || fee?.asset === "JPY") return "expense";
  return settings.networkFee;
}

export const DEFAULT_SETTINGS: Settings = {
  recording: false,
  addresses: [],
  ownAddresses: [],
  movingAverage: {},
  priceSource: "bitbank",
  liquidity: "exchange",
  networkFee: "expense",
  missingCost: "zero",
  airdrop: "market",
};

/** Holdings of one asset: quantity exact, cost in whole yen. */
export const Holding = obj({ quantity: str(), yen: int() });
export type Holding = Static<typeof Holding>;
/** Carried over from the year before, by asset: 国税庁's 計算書 (H)(I) becomes the next year's (A)(B). */
export const Opening = map(Holding);
export type Opening = Static<typeof Opening>;

/** One line of the year's calculation, in yen. */
export interface Line {
  entry: Entry;
  category: Category;
  asset: string;
  quantity: string;
  effect: "acquired" | "disposed" | "moved" | "fee";
  /** Paid for it (acquired), or received for it (disposed). */
  yen: number;
  /** The part of an acquired `yen` that is a fee paid in yen beside a swap: it was not part of what was given for it. */
  yenFee?: number;
  /** Cost of what was disposed of; with 総平均法 known only once the year is complete. */
  cost: number;
  /** The part of `cost` that no record explains (`missingCost: fivePercent`): it never was in the holding's own cost. */
  unrecorded?: number;
  /** The part of `quantity` that went out beyond the holding: it never was in the balance. */
  unexplained?: string;
  quote: Quote | null;
}

/** For the model in English, for the user in their language. */
export type Message = Record<Lang, string>;

export const AssetYear = obj({
  asset: str(),
  /** How its cost was computed this year: 総平均法 or 移動平均法. A notification filed too late leaves it at `total`. */
  method: oneOf(["total", "moving"]),
  opening: Holding,
  acquired: Holding,
  /** yen is the proceeds. */
  disposed: Holding,
  cost: int(),
  closing: Holding,
  /** Yen per unit at the end of the year, unrounded. */
  average: nullable(num()),
  /** Quantity sold beyond what the records explain; its cost follows `missingCost`. */
  unexplained: str(),
});
export type AssetYear = Static<typeof AssetYear>;

export interface YearReport {
  year: number;
  settings: Settings;
  /** From 1 January to `through`; a year still running is a preview. */
  through: string;
  complete: boolean;
  assets: AssetYear[];
  lines: Line[];
  /** 収入金額: proceeds plus income, the figure the 300万円 and 1,000万円 lines are measured on. */
  revenue: number;
  income: number;
  cost: number;
  expenses: number;
  /** 所得金額 = revenue - cost - expenses. */
  profit: number;
  /** Entries the user has not explained, or that no price was found for: not in any figure above. */
  open: { entry: Entry; reason: "category" | "price"; assets: string[] }[];
  warnings: Message[];
}
