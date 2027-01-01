import { arr, bool, compile, int, nullable, num, obj, oneOf, opt, type Static, str, unknown, type Validator } from "@earendil-works/pi-schema";
import { encodeAccountId, isValidClassicAddress } from "xrp-dev/address";
import type { RpcClient } from "xrp-dev/client";
import { hexToBytes } from "xrp-dev/crypto";
import { decimalCompare, decimalShift, decimalSub } from "../decimal.ts";
import { isNodeError, type Network, NETWORKS } from "../wallet/ledger.ts";
import { accountObjects, allPages, ask, type Context, isEnabled, MAX_OBJECTS, openContext, readFeeSettings, rippleTime } from "../ledger/read.ts";
import { type Amount, assetId, assetName, readAmount, readAsset, type ScaledAsset } from "./asset.ts";
import {
  amountIn,
  BrokerNode,
  describeBroker,
  describeLoan,
  LOAN_STATUSES,
  LoanNode,
  PayFlag,
  PHASES,
  readRequired,
  sharePrice,
  sourceOf,
  type Vault,
  vaultAsset,
  VaultInfo,
  VaultNode,
  vaultPhase,
} from "./lending.ts";

/** Lookups made per kind of position (an AMM, a vault, a broker); the rest are counted in `truncated`. */
const MAX_DETAILS = 10;

const AmountOut = obj({ asset: str(), assetName: str(), value: str() });

export const PositionsViewSchema = obj({
  network: oneOf(NETWORKS),
  rpc: str(),
  ledgerIndex: int(),
  closeTime: str(),
  account: str(),
  offers: arr(
    obj({
      id: str(),
      sequence: nullable(int()),
      tfSell: bool({ description: "The offer's tfSell flag: it gives all of `gives` even when that brings more than `wants`" }),
      gives: AmountOut,
      wants: AmountOut,
      price: nullable(num({ description: "wants per gives" })),
      expires: nullable(str()),
      expired: bool(),
      funded: oneOf(["funded", "partly", "unfunded", "unknown"], {
        description: "The account's spendable balance of `gives` against this offer alone; a trust line its issuer froze counts as 0, an issuer's global freeze and transfer fee (which the owner pays on top of what it gives) are not checked",
      }),
    }),
  ),
  lpTokens: arr(
    obj({
      ammAccount: str(),
      currency: str(),
      balance: str(),
      poolSharePercent: nullable(num()),
      tradingFeePercent: nullable(num()),
      redeemable: nullable(arr(obj({ asset: str(), assetName: str(), value: num() }), { description: "What withdrawing all of it would return now, estimated" })),
    }),
  ),
  vaultShares: arr(
    obj({
      vaultId: str(),
      shareMptId: str(),
      shares: str(),
      asset: str(),
      assetName: str(),
      valueEstimate: nullable(num({ description: "shares × withdrawal share price" })),
      phase: oneOf(PHASES),
    }),
  ),
  vaultsOwned: arr(obj({ id: str(), asset: str(), assetName: str(), assetsTotal: str(), assetsAvailable: str(), phase: oneOf(PHASES) })),
  brokersOwned: arr(obj({ id: str(), vaultId: str(), asset: str(), assetName: str(), debtTotal: str(), coverAvailable: str(), coverMet: bool(), loanCount: int() })),
  loans: arr(obj({ id: str(), brokerId: str(), asset: str(), assetName: str(), principalOutstanding: str(), paymentAmount: str({ description: "The regular payment; a late loan takes latePaymentEstimate instead" }), latePaymentEstimate: nullable(num({ description: "A late LoanPay's least amount at the ledger's close, with payFlag; grows every second. null when not late" })), payFlag: PayFlag, nextDue: nullable(str()), status: oneOf(LOAN_STATUSES) })),
  truncated: arr(str(), { description: "What was cut to keep the answer small; empty when nothing was" }),
});
export type PositionsView = Static<typeof PositionsViewSchema>;

const AccountInfo = compile(obj({ account_data: obj({ Balance: str({ pattern: "^\\d+$" }), OwnerCount: opt(int()), VaultID: opt(str()) }, { open: true }) }, { open: true }));
const LinesPage = compile(obj({ lines: arr(obj({ account: str(), currency: str(), balance: str(), freeze_peer: opt(bool()) }, { open: true })), marker: opt(unknown()) }, { open: true }));
const OfferNode = compile(obj({ index: str(), Sequence: opt(int()), Flags: opt(int()), TakerGets: unknown(), TakerPays: unknown(), Expiration: opt(int()) }, { open: true }));
const MPTokenNode = compile(obj({ MPTokenIssuanceID: str({ pattern: "^[0-9A-Fa-f]{48}$" }), MPTAmount: opt(str()) }, { open: true }));
const AmmInfo = compile(obj({ amm: obj({ amount: unknown(), amount2: unknown(), lp_token: obj({ value: str() }, { open: true }), trading_fee: opt(int()) }, { open: true }) }, { open: true }));
const LSF_SELL = 0x0002_0000;

type Line = { account: string; currency: string; balance: string; freeze_peer?: boolean };

/** The issuer inside an MPT issuance id: 4 bytes of sequence, then the 20-byte account. */
const mptIssuer = (id: string): string => encodeAccountId(hexToBytes(id.slice(8)));

/** What the account holds in the DEX, AMMs, vaults and the lending protocol, read from one validated ledger. */
export async function readPositions({ network, account, client, signal }: { network: Network; account: string | undefined; client?: RpcClient; signal?: AbortSignal }): Promise<PositionsView> {
  if (!account) throw new Error("xrpl_positions needs an account (r...): pass `account`.");
  if (!isValidClassicAddress(account)) throw new Error(`Not a classic address: ${JSON.stringify(account.slice(0, 60))}`);
  const context = await openContext({ network, client, signal });
  const vaults = isEnabled(context, "SingleAssetVault") !== false;
  const lending = isEnabled(context, "LendingProtocol") !== false;
  const objects = <T>(type: string, schema: Validator<T>, when = true) =>
    when ? accountObjects({ context, account, type, schema }) : Promise.resolve({ items: [] as T[], truncated: false });

  const [info, reserve, lines, offers, mptokens, owned, brokers, loans] = await Promise.all([
    ask({ context, method: "account_info", params: { account, ledger_index: context.ledgerIndex }, schema: AccountInfo }).catch((error: unknown) => {
      throw isNodeError(error, "actNotFound") ? new Error(`${account} does not exist on ${network} (never funded, or deleted).`) : error;
    }),
    // Without it, native offers show as unknown.
    readFeeSettings(context).catch(() => undefined),
    trustLines({ context, account }),
    objects("offer", OfferNode),
    objects("mptoken", MPTokenNode, vaults),
    objects("vault", VaultNode, vaults),
    objects("loan_broker", BrokerNode, lending),
    objects("loan", LoanNode, lending),
  ]);
  const truncated: string[] = [];
  const cut = (what: string, list: { truncated: boolean }) => list.truncated && truncated.push(`${what}: only the first ${MAX_OBJECTS} were read`);
  cut("offers", offers);
  cut("trust lines", lines);
  cut("MPT holdings", mptokens);
  cut("vaults owned", owned);
  cut("loan brokers owned", brokers);
  cut("loans", loans);

  const spendable = reserve === undefined ? undefined : BigInt(info.account_data.Balance) - reserve.base - reserve.increment * BigInt(info.account_data.OwnerCount ?? 0);
  const holding = (asset: Amount["asset"]): string | undefined => {
    if (asset.kind === "native") return spendable === undefined ? undefined : decimalShift(String(spendable), 6);
    const line = lines.items.find((l) => l.currency === asset.currency && l.account === asset.issuer);
    // The issuer froze this line, so it funds nothing. A global freeze (lsfGlobalFreeze) would need account_info per issuer: not read.
    return line ? (line.freeze_peer ? "0" : line.balance) : lines.truncated ? undefined : "0";
  };

  // Most LP tokens first: not the largest value, since a pool counting XRP in drops issues about 1000 times more per unit of value.
  const lp = lines.items.filter((l) => /^03[0-9A-F]{38}$/i.test(l.currency) && decimalCompare(l.balance, "0") > 0).sort((a, b) => Number(b.balance) - Number(a.balance));
  const shares = mptokens.items.filter((m) => decimalCompare(m.MPTAmount ?? "0", "0") > 0);
  const amm = isEnabled(context, "AMM") !== false;
  if (lp.length > MAX_DETAILS && amm) truncated.push(`LP tokens: pools read for ${MAX_DETAILS} of ${lp.length}`);
  if (shares.length > MAX_DETAILS) truncated.push(`MPT holdings: ${MAX_DETAILS} of ${shares.length} checked for vault shares`);

  const vaultCache = new Map<string, Promise<Vault>>(owned.items.map((v) => [v.index, Promise.resolve(v)]));
  const vaultById = (id: string) => vaultCache.get(id) ?? vaultCache.set(id, readRequired({ context, id, schema: VaultNode, type: "Vault" })).get(id)!;
  const assetOf = async (vaultId: string): Promise<ScaledAsset> => vaultAsset({ vault: await vaultById(vaultId), context });
  // Each MPT is one more request, for its scale; the other assets need none.
  const mptOf = (vault: Vault): string | undefined => {
    const asset = readAsset({ json: vault.Asset, network });
    return asset?.kind === "mpt" ? asset.id : undefined;
  };
  const mpts = [...new Set(owned.items.flatMap((v) => mptOf(v) ?? []))];
  const unread = new Set(mpts.slice(MAX_DETAILS));
  const listedVaults = owned.items.filter((v) => !unread.has(mptOf(v) ?? ""));
  if (unread.size) truncated.push(`vaults owned: ${listedVaults.length} of ${owned.items.length} listed, those of ${MAX_DETAILS} of ${mpts.length} MPTs`);
  const brokerIds = [...new Set(loans.items.map((l) => l.LoanBrokerID))];
  if (brokerIds.length > MAX_DETAILS) {
    const read = new Set(brokerIds.slice(0, MAX_DETAILS));
    const listed = loans.items.filter((l) => read.has(l.LoanBrokerID)).length;
    truncated.push(`loans: ${listed} of ${loans.items.length} listed, those of ${MAX_DETAILS} of ${brokerIds.length} brokers`);
  }

  const [pools, held, loanBrokers, brokerAssets, vaultAssets] = await Promise.all([
    Promise.all(lp.slice(0, amm ? MAX_DETAILS : 0).map((line) => pool({ context, line }))),
    Promise.all(shares.slice(0, MAX_DETAILS).map((token) => vaultShare({ context, mptId: token.MPTokenIssuanceID, amount: token.MPTAmount ?? "0" }))),
    Promise.all(brokerIds.slice(0, MAX_DETAILS).map((id) => readRequired({ context, id, schema: BrokerNode, type: "LoanBroker" }))),
    Promise.all(brokers.items.slice(0, MAX_DETAILS).map(async (b) => {
      const vault = await vaultById(b.VaultID);
      return { vault, asset: await vaultAsset({ vault, context }) };
    })),
    Promise.all(listedVaults.map((vault) => vaultAsset({ vault, context }))),
  ]);
  if (brokers.items.length > MAX_DETAILS) truncated.push(`loan brokers owned: ${MAX_DETAILS} of ${brokers.items.length} listed`);
  const loanVaults = new Map(await Promise.all(loanBrokers.map(async (b) => [b.index, { vaultId: b.VaultID, asset: await assetOf(b.VaultID) }] as const)));

  const amountOut = (amount: Amount) => ({ asset: assetId(amount.asset), assetName: assetName(amount.asset), value: amount.value });
  return {
    ...sourceOf(context),
    account,
    offers: offers.items.flatMap((offer) => {
      const gives = readAmount({ json: offer.TakerGets, network });
      const wants = readAmount({ json: offer.TakerPays, network });
      if (!gives || !wants) return [];
      const has = holding(gives.asset);
      const issuer = gives.asset.kind === "issued" ? gives.asset.issuer : undefined;
      const funded =
        issuer === account ? "funded" : has === undefined ? "unknown" : decimalCompare(has, gives.value) >= 0 ? "funded" : decimalCompare(has, "0") > 0 ? "partly" : "unfunded";
      return [
        {
          id: offer.index,
          sequence: offer.Sequence ?? null,
          tfSell: ((offer.Flags ?? 0) & LSF_SELL) !== 0,
          gives: amountOut(gives),
          wants: amountOut(wants),
          // ponytail: a double, a price for reading.
          price: Number(gives.value) > 0 ? Number(wants.value) / Number(gives.value) : null,
          expires: offer.Expiration === undefined ? null : rippleTime(offer.Expiration),
          // An offer whose Expiration is not after the parent close time is expired and is removed when crossed.
          expired: offer.Expiration !== undefined && offer.Expiration <= context.now,
          funded,
        },
      ];
    }),
    lpTokens: lp.map((line, i) => ({ ammAccount: line.account, currency: line.currency, balance: decimalShift(line.balance, 0), ...(pools[i] ?? { poolSharePercent: null, tradingFeePercent: null, redeemable: null }) })),
    vaultShares: held.flatMap((share) => share ?? []),
    vaultsOwned: listedVaults.map((vault, i) => {
      const asset = vaultAssets[i]!;
      return {
        id: vault.index,
        asset: assetId(asset),
        assetName: assetName(asset),
        assetsTotal: amountIn({ value: vault.AssetsTotal, asset }),
        assetsAvailable: amountIn({ value: vault.AssetsAvailable, asset }),
        phase: vaultPhase({ vault, now: context.now }),
      };
    }),
    brokersOwned: brokers.items.slice(0, MAX_DETAILS).map((broker, i) => {
      const view = describeBroker({ broker, ...brokerAssets[i]!, loans: [], loansTruncated: false, context });
      return { id: view.id, vaultId: view.vaultId, asset: view.asset, assetName: view.assetName, debtTotal: view.debtTotal, coverAvailable: view.coverAvailable, coverMet: view.coverMet, loanCount: view.loanCount };
    }),
    loans: loans.items.flatMap((loan) => {
      const vault = loanVaults.get(loan.LoanBrokerID);
      if (!vault) return [];
      const view = describeLoan({ loan, ...vault, context });
      return [{ id: view.id, brokerId: view.brokerId, asset: view.asset, assetName: view.assetName, principalOutstanding: view.principalOutstanding, paymentAmount: view.paymentAmount, latePaymentEstimate: view.latePaymentEstimate, payFlag: view.payFlag, nextDue: view.nextDue, status: view.status }];
    }),
    truncated,
  };
}

const trustLines = ({ context, account }: { context: Context; account: string }): Promise<{ items: Line[]; truncated: boolean }> =>
  allPages(async (page) => {
    const { lines, marker } = await ask({ context, method: "account_lines", params: { account, ledger_index: context.ledgerIndex, ...page }, schema: LinesPage });
    return { items: lines, marker };
  });

async function pool({ context, line }: { context: Context; line: Line }) {
  const answer = await ask({ context, method: "amm_info", params: { amm_account: line.account, ledger_index: context.ledgerIndex }, schema: AmmInfo }).catch((error: unknown) => {
    // A 03… currency from an account that is no AMM (or whose pool was deleted) is not an LP token.
    if (isNodeError(error, "actNotFound", "actMalformed")) return undefined;
    throw error;
  });
  if (!answer) return undefined;
  const assets = [readAmount({ json: answer.amm.amount, network: context.network }), readAmount({ json: answer.amm.amount2, network: context.network })];
  // ponytail: doubles; an estimate of a withdrawal, which the AMM rounds in its own favour anyway.
  const share = Number(line.balance) / Number(answer.amm.lp_token.value);
  const known = Number.isFinite(share) && assets.every((a) => a !== undefined);
  return {
    poolSharePercent: Number.isFinite(share) ? share * 100 : null,
    tradingFeePercent: (answer.amm.trading_fee ?? 0) / 1000,
    redeemable: known ? assets.map((a) => ({ asset: assetId(a!.asset), assetName: assetName(a!.asset), value: Number(a!.value) * share })) : null,
  };
}

/** The holding as a vault share, or undefined when the MPT's issuer is no vault's pseudo-account. */
async function vaultShare({ context, mptId, amount }: { context: Context; mptId: string; amount: string }) {
  const issuer = await ask({ context, method: "account_info", params: { account: mptIssuer(mptId), ledger_index: context.ledgerIndex }, schema: AccountInfo });
  const vaultId = issuer.account_data.VaultID;
  if (!vaultId) return undefined;
  const info = await ask({ context, method: "vault_info", params: { vault_id: vaultId, ledger_index: context.ledgerIndex }, schema: VaultInfo });
  const read = VaultNode.validate(info.vault);
  if (!read.ok) throw new Error(`${context.rpc} sent an unexpected vault_info answer`);
  const vault = read.value;
  const asset = await vaultAsset({ vault, context });
  const scale = info.vault.shares?.AssetScale ?? 0;
  const price = sharePrice({ assets: decimalSub(vault.AssetsTotal ?? "0", vault.LossUnrealized ?? "0"), shares: info.vault.shares?.OutstandingAmount ?? "0", asset, shareScale: scale });
  const shares = decimalShift(amount, scale);
  return {
    vaultId,
    shareMptId: mptId,
    shares,
    asset: assetId(asset),
    assetName: assetName(asset),
    valueEstimate: price === null ? null : Number(shares) * price,
    phase: vaultPhase({ vault, now: context.now }),
  };
}
