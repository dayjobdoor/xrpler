import { arr, compile, int, obj, opt, type Static, str, unknown } from "@earendil-works/pi-schema";
import { decodeAccountId } from "xrp-dev/address";
import { NETWORK_PRESETS, type RpcClient } from "xrp-dev/client";
import { dropsToXrp } from "xrp-dev/codec";
import { bytesToHex, hexToBytes } from "xrp-dev/crypto";
import { decimalAdd, decimalCompare, decimalMul, decimalShift, decimalSub } from "../decimal.ts";
import { AffectedNode, type Fields, nodeChange, readAssetScale } from "../defi/metadata.ts";
import { cleanText, utf8 } from "../text.ts";
import { clientFor, followMarkers, isMainnet, isNodeError, isXahau, nativeOf, type Network, rpcOf } from "../wallet/ledger.ts";
import { type Entry, type Movement, ON_XAHAU } from "./types.ts";

// Every movement is read from the metadata's ledger entries, never from a transaction's Amount: that is the only place
// partial payments, transfer fees, offers crossed by others, AMMs, hooks and every later transaction type agree.

const XAHAU_NETWORK_ID = NETWORK_PRESETS["xahau:mainnet"].networkId;

const Memo = obj({ Memo: obj({ MemoData: opt(str({ pattern: "^([0-9A-Fa-f]{2})*$" })) }, { open: true }) }, { open: true });

export const AccountTx = obj(
  {
    hash: str({ pattern: "^[0-9A-F]{64}$" }),
    ledger_index: int({ minimum: 1 }),
    close_time_iso: str(),
    tx_json: obj(
      { TransactionType: str(), Account: str(), Delegate: opt(str()), Fee: opt(str({ pattern: "^\\d+$" })), Destination: opt(str()), DestinationTag: opt(int({ minimum: 0 })), OperationLimit: opt(int()), Memos: opt(arr(Memo)), VaultID: opt(str()), LoanID: opt(str()), LoanBrokerID: opt(str()) },
      { open: true },
    ),
    meta: obj({ TransactionResult: str(), AffectedNodes: arr(AffectedNode) }, { open: true }),
  },
  { open: true },
);
export type AccountTx = Static<typeof AccountTx>;

const PageShape = obj({ ledger_index_min: int(), ledger_index_max: int(), marker: opt(unknown()), transactions: arr(AccountTx) }, { open: true });
const Page = compile(PageShape);
const Validated = compile(obj({ ledger_index: int({ minimum: 1 }), ledger: obj({ close_time_iso: str() }, { open: true }) }, { open: true }));

export interface History {
  /** Oldest first. */
  entries: Entry[];
  /** The validated ledger the history was read up to. */
  through: { ledgerIndex: number; time: string };
  /** False when the node did not have every ledger asked for: entries are then only part of the account's history. */
  complete: boolean;
}

const PAGE_SIZE = 400;
const RETRIES = 6;

/**
 * Every validated transaction that touched `account`, oldest first. `after` is the ledger the last read went through.
 * Testnets are refused: nothing there is taxable.
 */
export async function readHistory({
  network,
  account,
  after,
  client = clientFor(network),
  signal,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: {
  network: Network;
  account: string;
  after?: number;
  client?: RpcClient;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<History> {
  if (!isMainnet(network)) throw new Error(`${network} is a test network: nothing there is taxable. Use xrpl:mainnet or xahau:mainnet.`);
  const ask = async (method: string, params: object): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await client.request(method, { ...params, api_version: 2 }, { signal });
      } catch (error) {
        if (attempt >= RETRIES || signal?.aborted || !isBusy(error)) throw error;
        // xrplcluster.com meters units per 10 s and per 60 s and says when to come back: "... exhausted, retry in ~6971ms".
        const hint = /retry in ~(\d+)\s*ms/.exec((error as Error).message)?.[1];
        await sleep(hint === undefined ? 1000 * 2 ** attempt : Number(hint) + 250);
      }
    }
  };
  // Pinned, so every page reads the same ledgers however long the walk takes.
  const pin = Validated.validate(await ask("ledger", { ledger_index: "validated" }));
  if (!pin.ok) throw new Error(`${rpcOf(network)} sent an unexpected ledger answer`);
  const through = { ledgerIndex: pin.value.ledger_index, time: pin.value.ledger.close_time_iso };
  const from = after === undefined ? -1 : after + 1;
  const txs: AccountTx[] = [];
  let complete = true;
  let oldest: AccountTx | undefined;
  const read = async (marker: { marker?: unknown }): Promise<Static<typeof PageShape>> => {
    const page = Page.validate(await ask("account_tx", { account, ledger_index_min: from, ledger_index_max: through.ledgerIndex, forward: true, limit: PAGE_SIZE, ...marker }));
    if (!page.ok) throw new Error(`${rpcOf(network)} sent an unexpected account_tx answer`);
    return page.value;
  };
  try {
    for await (const { transactions } of followMarkers(read)) {
      oldest ??= transactions[0];
      txs.push(...transactions);
    }
  } catch (error) {
    // API v2 refuses a range whose first ledger the node lacks ("ledgerSeqMinOutOfRange"); v1 would cut it silently.
    if (from === -1 || from > through.ledgerIndex || !isNodeError(error, "lgrIdxMalformed")) throw error;
    return { entries: [], through, complete: false };
  }
  if (after === undefined) {
    // From the start, the oldest transaction must be the one that created the account; anything else means older history
    // is missing. With none at all, an account that exists proves it is. One that does not was never used here, or was
    // deleted in ledgers the node lacks: the node answers both alike.
    complete = oldest
      ? oldest.meta.AffectedNodes.some((node) => "CreatedNode" in node && node.CreatedNode.LedgerEntryType === "AccountRoot" && node.CreatedNode.NewFields?.Account === account)
      : !(await accountExists({ account, ledgerIndex: through.ledgerIndex, ask }));
  }
  const scales = new Map<string, number>();
  for (const tx of txs) {
    for (const id of mptsOf({ tx, account })) {
      if (!scales.has(id)) scales.set(id, await readAssetScale({ id, ledgerIndex: through.ledgerIndex, thenLedger: tx.ledger_index, request: ask }));
    }
  }
  return { entries: txs.map((tx) => toEntry({ network, account, tx, scales })), through, complete };
}

async function accountExists({ account, ledgerIndex, ask }: { account: string; ledgerIndex: number; ask: (method: string, params: object) => Promise<unknown> }): Promise<boolean> {
  try {
    await ask("account_info", { account, ledger_index: ledgerIndex });
    return true;
  } catch (error) {
    if (isNodeError(error, "actNotFound")) return false;
    throw error;
  }
}

/**
 * xrpld and xrplcluster.com ask callers to slow down with slowDown/tooBusy or HTTP 429 and 5xx; a timeout is worth
 * another try too. Read by shape, not instanceof: an injected client may carry its own copy of ClientError.
 */
function isBusy(error: unknown): boolean {
  const { code, reason, message } = (error ?? {}) as { code?: unknown; reason?: unknown; message?: unknown };
  return code === "slowDown" || code === "tooBusy" || reason === "timeout" || (reason === "http" && /HTTP (429|5\d\d)/.test(String(message)));
}

/** The MPTs a transaction moved for `account` or, when it hands something over, for anyone: `toEntry` needs the AssetScale of each. */
export function mptsOf({ tx, account }: { tx: AccountTx; account: string }): string[] {
  const all = HANDS_OVER.has(tx.tx_json.TransactionType);
  return tx.meta.AffectedNodes.map(nodeChange).flatMap(({ type, fields }) => {
    const id = type === "MPToken" ? fields.MPTokenIssuanceID : type === "Escrow" ? (fields.Amount as { mpt_issuance_id?: unknown } | undefined)?.mpt_issuance_id : undefined;
    return typeof id === "string" && (all || fields.Account === account) ? [id] : [];
  });
}

/** A gap below a millionth of the amount is the rounding of balances to 16 digits, not an issuer's fee. */
const ROUNDING = "1000000";

interface Side {
  network: Network;
  account: string;
  tx: AccountTx;
  /** Each MPT's AssetScale; an MPT missing from it is an error. */
  scales: ReadonlyMap<string, number>;
  /**
   * `owned` (the records): what waits in the account's own escrows and channels is still its own, until it is handed
   * over or comes back. `balance`: what the account's balances show.
   */
  count?: "owned" | "balance";
}

/** One transaction as it moved `account`'s assets. */
export function toEntry(side: Side): Entry {
  const { account, tx } = side;
  const entry = readSide(side);
  const { TransactionType, Account, Destination } = tx.tx_json;
  const other = entry.counterparty;
  if (!HANDS_OVER.has(TransactionType) || !other || other === account) return entry;
  // A payment also moves the assets of those whose offers it took.
  if (TransactionType === "Payment" && account !== Account && account !== Destination) return entry;
  const sender = entry.sent.length > 0;
  const theirs = readSide({ ...side, account: other });
  const [mine, otherSide] = sender ? [entry.sent, theirs.received] : [entry.received, theirs.sent];
  // An issuer holds none of its own token: what it takes back or issues shows under the holder's name.
  const issued = mine.some(({ asset }) => asset.endsWith(`.${other}`)) || otherSide.some(({ asset }) => asset.endsWith(`.${account}`));
  if (!mine.length || !otherSide.length || issued) return entry;
  const same =
    mine.length === otherSide.length &&
    mine.every(({ asset, quantity }) => {
      const there = otherSide.find((m) => m.asset === asset);
      return there !== undefined && decimalCompare(decimalMul(decimalSub(quantity, there.quantity).replace("-", ""), ROUNDING), quantity) < 0;
    });
  return same ? entry : { ...entry, otherSide };
}

/** Transactions that hand an asset from one account to one other. */
const HANDS_OVER = new Set(["Payment", "EscrowFinish", "PaymentChannelClaim", "CheckCash"]);

/** What an escrow or channel still holds for its owner; undefined when `fields` are of an entry not there. */
const lockedIn = ({ type, fields }: { type: "Escrow" | "PayChannel"; fields: Fields }): unknown => {
  if (type === "Escrow" || fields.Amount === undefined) return fields.Amount;
  return typeof fields.Amount === "string" ? String(BigInt(fields.Amount) - BigInt(String(fields.Balance ?? 0))) : fields.Amount;
};

function readSide({ network, account, tx, scales, count = "owned" }: Side): Entry {
  const native = nativeOf(network);
  const owner = bytesToHex(decodeAccountId(account)).toUpperCase();
  const deltas = new Map<string, string>();
  const add = (asset: string, change: string) => {
    if (decimalCompare(change, "0") === 0) return;
    deltas.set(asset, decimalAdd(deltas.get(asset) ?? "0", change));
  };
  let drops = 0n;
  const nftsBefore = new Set<string>();
  const nftsAfter = new Set<string>();
  // The two sides of an escrow, check or channel, whoever sent the transaction; the owners of an NFT offer or URIToken.
  const settled: unknown[] = [];
  const offered: unknown[] = [];
  let newLoan: string | undefined;
  /** An escrow or channel of the account's own carries the tag of whom it is for; the transaction that ends it does not. */
  let settledTag: number | undefined;
  const asToken = (token: { currency: string; issuer: string }): string => (count === "owned" ? tokenId({ ...token, network }) : tokenId(token));
  const addLocked = (amount: unknown, sign: "" | "-"): void => {
    if (typeof amount === "string") {
      drops += BigInt(`${sign}${amount}`);
      return;
    }
    const { value, currency, issuer, mpt_issuance_id: mpt } = (amount ?? {}) as Record<string, unknown>;
    if (typeof value !== "string") return;
    if (typeof mpt === "string") {
      const scale = scales.get(mpt);
      if (scale === undefined) throw new Error(`No AssetScale for MPT ${mpt}`);
      add(mpt, decimalShift(`${sign}${value}`, scale));
      // Xahau leaves locked tokens in the trust line's balance (LockedBalance), so they were never taken off.
    } else if (typeof currency === "string" && typeof issuer === "string" && !isXahau(network)) add(asToken({ currency, issuer }), `${sign}${value}`);
  };

  for (const wrapped of tx.meta.AffectedNodes) {
    const { change, type, id, fields: final, previous } = nodeChange(wrapped);
    const before: Fields = change === "created" ? {} : { ...final, ...previous };
    // A deleted entry holds nothing afterwards, whatever its last fields say.
    const after: Fields = change === "deleted" ? {} : final;
    switch (type) {
      case "AccountRoot":
        if (final.Account === account) drops += BigInt(String(after.Balance ?? 0)) - BigInt(String(before.Balance ?? 0));
        break;
      case "RippleState": {
        const [low, high] = [issuerOf(final.LowLimit), issuerOf(final.HighLimit)];
        if (low !== account && high !== account) break;
        const currency = (final.Balance as { currency?: unknown } | undefined)?.currency;
        if (typeof currency !== "string") break;
        // The balance is the low account's; the high account holds its negative.
        const lowChange = decimalSub(valueOf(after.Balance), valueOf(before.Balance));
        add(asToken({ currency, issuer: low === account ? high! : low! }), low === account ? lowChange : decimalSub("0", lowChange));
        break;
      }
      case "MPToken":
        if (final.Account === account && typeof final.MPTokenIssuanceID === "string") {
          // MPTAmount is omitted at zero, and a field that appears leaves only an empty PreviousFields behind (seen on mainnet).
          const appeared = change === "modified" && previous !== undefined && !Object.keys(previous).length;
          const units = BigInt(String(after.MPTAmount ?? 0)) - BigInt(String(appeared ? 0 : (before.MPTAmount ?? 0)));
          const scale = scales.get(final.MPTokenIssuanceID);
          if (scale === undefined) throw new Error(`No AssetScale for MPT ${final.MPTokenIssuanceID}`);
          add(final.MPTokenIssuanceID, decimalShift(String(units), scale));
        }
        break;
      // An NFTokenPage's index begins with its owner's account id.
      case "NFTokenPage":
        if (id.slice(0, 40).toUpperCase() === owner) {
          for (const nft of nftIds(before.NFTokens)) nftsBefore.add(nft);
          for (const nft of nftIds(after.NFTokens)) nftsAfter.add(nft);
        }
        break;
      case "URIToken":
        if (before.Owner === account) nftsBefore.add(id);
        if (after.Owner === account) nftsAfter.add(id);
        if (before.Owner === account || after.Owner === account) offered.push(before.Owner, after.Owner);
        break;
      case "Escrow":
      case "PayChannel":
        if (final.Account === account || final.Destination === account) settled.push(final.Account, final.Destination);
        if (final.Account !== account) break;
        if (typeof final.DestinationTag === "number") settledTag = final.DestinationTag;
        if (count === "owned") {
          addLocked(lockedIn({ type, fields: after }), "");
          addLocked(lockedIn({ type, fields: before }), "-");
        }
        break;
      case "Check":
        if (final.Account === account || final.Destination === account) settled.push(final.Account, final.Destination);
        break;
      case "NFTokenOffer":
        offered.push(final.Owner, final.Destination);
        break;
      case "Loan":
        if (change === "created") newLoan = id;
        break;
    }
  }

  // LoanSet names only the broker; the loan it makes has its id in the metadata.
  const position = tx.tx_json.VaultID ?? tx.tx_json.LoanID ?? newLoan ?? tx.tx_json.LoanBrokerID;
  // Burn 2 Mint: this Fee is the XRP the user burned to have XAH minted, not the cost of a transaction. What it was is asked.
  const burned = network === "xrpl:mainnet" && tx.tx_json.OperationLimit === XAHAU_NETWORK_ID;
  // A delegate pays the fee of what it sends for the account (XLS-75).
  const ownFee = !burned && (tx.tx_json.Delegate ?? tx.tx_json.Account) === account && tx.tx_json.Fee !== undefined && tx.tx_json.Fee !== "0" ? BigInt(tx.tx_json.Fee) : 0n;
  const received: Movement[] = [];
  const sent: Movement[] = [];
  const movedNative = drops + ownFee;
  if (movedNative) (movedNative > 0n ? received : sent).push({ asset: native, quantity: dropsToXrp(movedNative > 0n ? movedNative : -movedNative) });
  for (const [asset, change] of deltas) {
    if (change === "0") continue;
    if (change.startsWith("-")) sent.push({ asset, quantity: change.slice(1) });
    else received.push({ asset, quantity: change });
  }
  for (const id of nftsAfter) if (!nftsBefore.has(id)) received.push({ asset: `NFT:${id}`, quantity: "1" });
  for (const id of nftsBefore) if (!nftsAfter.has(id)) sent.push({ asset: `NFT:${id}`, quantity: "1" });

  return {
    id: `${network}:${account}:${tx.hash}`,
    time: tx.close_time_iso,
    source: network,
    account,
    hash: tx.hash,
    ledgerIndex: tx.ledger_index,
    type: tx.tx_json.TransactionType,
    received,
    sent,
    fee: ownFee ? { asset: native, quantity: dropsToXrp(ownFee) } : null,
    counterparty: counterpartyOf({ tx, account, settled, offered }),
    ...(position === undefined ? {} : { position }),
    destinationTag: tx.tx_json.DestinationTag ?? settledTag ?? null,
    memo: memoOf(tx.tx_json.Memos),
  };
}

/**
 * The other side of an escrow, check or channel, since anyone may finish or cancel one (the account itself when both
 * sides are); else the other owner of an NFT offer or URIToken, since a broker may send the transaction; else whoever
 * sent it when it was not the account; else its Destination.
 */
function counterpartyOf({ tx, account, settled, offered }: { tx: AccountTx; account: string; settled: unknown[]; offered: unknown[] }): string | null {
  const other = (parties: unknown[]) => parties.find((party): party is string => typeof party === "string" && party !== account);
  if (settled.length) return other(settled) ?? account;
  return other(offered) ?? (tx.tx_json.Account !== account ? tx.tx_json.Account : (tx.tx_json.Destination ?? null));
}

function memoOf(memos: { Memo: { MemoData?: string } }[] | undefined): string | null {
  const texts = (memos ?? []).flatMap(({ Memo: { MemoData } }) => (MemoData ? [utf8(MemoData) ?? `hex ${MemoData}`] : []));
  return cleanText(texts.join(" | "), 1000) ?? null;
}

/**
 * A token's id in the records. Not defi's assetId, which may name a code differently over time: entries are never read
 * again, so a token bought under one id and sold under another would lose its cost.
 */
export function tokenId({ currency, issuer, network }: { currency: string; issuer: string; network?: Network }): string {
  // One key controls the same address on both ledgers, and the same code from it is another token on each.
  if (network && isXahau(network)) return `${ON_XAHAU}${tokenId({ currency, issuer })}`;
  // Its own decoding, not text.ts's currencyName: that one is for display and may change, these ids may not.
  if (!/^[0-9A-F]{40}$/i.test(currency)) return `${currency}.${issuer}`;
  const text = String.fromCharCode(...hexToBytes(currency)).replace(/\0+$/, "");
  return `${/^[\x20-\x7e]+$/.test(text) ? text : currency}.${issuer}`;
}

const issuerOf = (limit: unknown): string | undefined => {
  const issuer = (limit as { issuer?: unknown } | undefined)?.issuer;
  return typeof issuer === "string" ? issuer : undefined;
};
const valueOf = (amount: unknown): string => {
  const value = (amount as { value?: unknown } | undefined)?.value;
  return typeof value === "string" ? value : "0";
};
const nftIds = (tokens: unknown): string[] =>
  Array.isArray(tokens) ? tokens.flatMap((token) => (typeof token?.NFToken?.NFTokenID === "string" ? [token.NFToken.NFTokenID as string] : [])) : [];
