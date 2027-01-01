import { arr, bool, compile, int, map, nullable, num, obj, oneOf, opt, type Static, str, unknown, type Validator } from "@earendil-works/pi-schema";
import { isValidClassicAddress } from "xrp-dev/address";
import type { RpcClient } from "xrp-dev/client";
import { dropsToXrp } from "xrp-dev/codec";
import { decimalAdd, decimalCompare, decimalShift, transferRatePercent } from "../decimal.ts";
import { nodeChange, readAssetScale } from "../defi/metadata.ts";
import { AccountTx, mptsOf, toEntry, tokenId } from "../tax/history.ts";
import { cleanText, currencyName, failureText, hexToText, mptLabel } from "../text.ts";
import { clientFor, followMarkers, isMainnet, isNodeError, isXahau, type Native, nativeOf, type Network, NETWORKS, rpcOf } from "../wallet/ledger.ts";
import { CronView, HookView, readCron, readHooks, readRewardRule, rewardsOf, RewardsView } from "./hooks.ts";
import type { LookupHost } from "../nft/resolve.ts";
import { allPages, ask, type Context, MAX_OBJECTS, pinLedger, readFeeSettings, rippleTime } from "./read.ts";
import { claims, domainOf, type IssuerToml, readIssuerToml } from "./toml.ts";

// "Who is this address": one validated ledger, every request pinned to it. Parts other than the account itself fail
// alone and are named in `failed`.

/** xrpl.org's black holes (docs/concepts/accounts/addresses): no one has their keys. */
export const BLACK_HOLES = ["rrrrrrrrrrrrrrrrrrrrrhoLvTp", "rrrrrrrrrrrrrrrrrrrrBZbvji", "rrrrrrrrrrrrrrrrrNAMEtxvNvQ", "rrrrrrrrrrrrrrrrrrrn5RM1rHd"];
const LSF_DISABLE_MASTER = 0x0010_0000;
const RECENT = 10;

const CONTROLS = ["master key", "regular key", "multisig", "blackholed", "no key, but delegates", "no key, but hooks", "pseudo-account"] as const;
const DOMAIN_STATUSES = ["confirmed", "contradicted", "unreadable", "claimed"] as const;

const Movement = obj({ asset: str({ description: "XRP or XAH, CODE.rIssuer, a 48-hex MPT id, or NFT:<id>" }), quantity: str() });

export const AccountViewSchema = obj({
  network: oneOf(NETWORKS),
  rpc: str(),
  ledgerIndex: int(),
  closeTime: str(),
  account: str(),
  exists: bool(),
  native: oneOf(["XRP", "XAH"]),
  baseReserve: nullable(str({ description: "Native units a payment must bring to create an account; null when FeeSettings could not be read" })),
  balance: nullable(str()),
  reserve: nullable(obj({ perObject: str(), ownerCount: int(), locked: str({ description: "Base + OwnerCount × perObject" }), spendable: str() })),
  flags: nullable(arr(str()), { description: "account_flags that are on; null when the node did not list them" }),
  regularKey: nullable(str()),
  masterKeyDisabled: nullable(bool()),
  signerList: nullable(obj({ quorum: int(), signers: arr(obj({ account: str(), weight: int() })) })),
  control: nullable(oneOf(CONTROLS), { description: "blackholed only when no key signs and no delegate or hook can act for it" }),
  controlUnconfirmed: nullable(str({ description: "Why a blackhole could not be confirmed: the objects that would show delegates were not all read" })),
  pseudo: nullable(obj({ kind: oneOf(["AMM", "vault", "loan broker"]), id: str() })),
  transferFeePercent: nullable(num({ description: "What the issuer keeps when its tokens move between holders; 0 is none" })),
  domain: nullable(
    obj({
      text: str({ description: "The Domain field as written, cleaned" }),
      host: nullable(str()),
      status: oneOf(DOMAIN_STATUSES, { description: "confirmed: the host's xrp-ledger.toml names the address; contradicted: read, does not; unreadable; claimed: names no host to check, or is on a test network and the toml, which lists mainnet accounts, does not name it" }),
      reason: nullable(str()),
      tomlUrl: nullable(str()),
      name: nullable(str({ description: "What the toml calls the account or its token" })),
    }),
  ),
  objects: nullable(
    obj({
      counts: arr(obj({ type: str({ description: "LedgerEntryType" }), count: int() })),
      truncated: bool({ description: `Only the first ${MAX_OBJECTS} directory entries were read` }),
      escrows: arr(obj({ from: str(), to: str(), amount: str(), finishAfter: nullable(str()), cancelAfter: nullable(str()), conditional: bool() })),
      checks: arr(obj({ from: str(), to: str(), sendMax: str(), expires: nullable(str()) })),
      channels: arr(obj({ from: str(), to: str(), amount: str(), claimed: str(), settleDelaySeconds: int(), expires: nullable(str()) })),
      tickets: arr(int()),
      depositPreauths: arr(str({ description: "An authorized address, or credentials: issuer/type" })),
      credentials: arr(obj({ issuer: str(), subject: str(), type: str(), accepted: bool(), expires: nullable(str()) })),
      delegates: arr(obj({ owner: str(), to: str(), permissions: int() })),
    }),
  ),
  trustLines: nullable(
    obj({
      count: int(),
      truncated: bool(),
      largest: arr(obj({ currency: str(), issuer: str(), balance: str() })),
      frozen: arr(obj({ currency: str(), peer: str(), by: oneOf(["this account", "peer"]), deep: bool() })),
    }),
  ),
  obligations: nullable(arr(obj({ currency: str(), amount: str() })), { description: "What it has issued, from gateway_balances; [] when nothing, null when it was not read" }),
  activation: nullable(obj({ by: str(), type: str(), time: str(), ledgerIndex: int(), hash: str(), amount: str() })),
  activationUnknown: nullable(str({ description: "Why activation is null for an existing account" })),
  recent: arr(
    obj({ time: str(), type: str(), result: str(), hash: str(), received: arr(Movement), sent: arr(Movement), fee: nullable(str()), counterparty: nullable(str()) }),
    { description: "Newest first; balance changes are this account's, read from metadata" },
  ),
  hooks: nullable(arr(HookView), { description: "Xahau only" }),
  cron: nullable(CronView, { description: "Xahau only; null when none" }),
  rewards: nullable(RewardsView, { description: "Xahau only" }),
  failed: arr(str(), { description: "Parts that could not be read, by source" }),
});
export type AccountView = Static<typeof AccountViewSchema>;

const hex64 = str({ pattern: "^[0-9A-Fa-f]{64}$" });
const AccountInfo = compile(
  obj(
    {
      account_data: obj(
        {
          Balance: str({ pattern: "^\\d+$" }),
          Flags: int({ minimum: 0 }),
          OwnerCount: int({ minimum: 0 }),
          RegularKey: opt(str()),
          Domain: opt(str()),
          TransferRate: opt(int({ minimum: 0 })),
          AMMID: opt(hex64),
          VaultID: opt(hex64),
          LoanBrokerID: opt(hex64),
          Cron: opt(hex64),
          RewardAccumulator: opt(str({ pattern: "^[0-9A-Fa-f]+$" })),
          RewardLgrFirst: opt(int()),
          RewardLgrLast: opt(int()),
          RewardTime: opt(int()),
        },
        { open: true },
      ),
      account_flags: opt(map(bool())),
      signer_lists: opt(arr(obj({ SignerQuorum: int(), SignerEntries: arr(obj({ SignerEntry: obj({ Account: str(), SignerWeight: int() }, { open: true }) }, { open: true })) }, { open: true }))),
      hooks: opt(arr(unknown())),
    },
    { open: true },
  ),
);
const ObjectsPage = compile(obj({ account_objects: arr(obj({ LedgerEntryType: str() }, { open: true })), marker: opt(unknown()) }, { open: true }));
const GrantsPage = compile(obj({ account_objects: arr(obj({ Account: opt(str()) }, { open: true })), marker: opt(unknown()) }, { open: true }));
const LinesPage = compile(
  obj(
    {
      lines: arr(obj({ account: str(), currency: str(), balance: str(), freeze: opt(bool()), freeze_peer: opt(bool()), deep_freeze: opt(bool()), deep_freeze_peer: opt(bool()) }, { open: true })),
      marker: opt(unknown()),
    },
    { open: true },
  ),
);
const GatewayBalances = compile(obj({ obligations: opt(map(str())) }, { open: true }));
const TxPage = compile(obj({ ledger_index_min: int(), transactions: arr(AccountTx) }, { open: true }));

const Escrow = compile(obj({ Account: str(), Destination: str(), Amount: unknown(), FinishAfter: opt(int()), CancelAfter: opt(int()), Condition: opt(str()) }, { open: true }));
const Check = compile(obj({ Account: str(), Destination: str(), SendMax: unknown(), Expiration: opt(int()) }, { open: true }));
const Channel = compile(
  obj({ Account: str(), Destination: str(), Amount: str(), Balance: str(), SettleDelay: int(), Expiration: opt(int()), CancelAfter: opt(int()) }, { open: true }),
);
const Ticket = compile(obj({ TicketSequence: int() }, { open: true }));
const Preauth = compile(
  obj({ Authorize: opt(str()), AuthorizeCredentials: opt(arr(obj({ Credential: obj({ Issuer: str(), CredentialType: str() }, { open: true }) }, { open: true }))) }, { open: true }),
);
const Credential = compile(obj({ Issuer: str(), Subject: str(), CredentialType: str(), Flags: opt(int()), Expiration: opt(int()) }, { open: true }));
const Delegate = compile(obj({ Account: str(), Authorize: str(), Permissions: arr(unknown()) }, { open: true }));
const LSF_ACCEPTED = 0x0001_0000;

type Valid<V> = V extends Validator<infer T> ? T : never;
type Info = Valid<typeof AccountInfo>;
type Line = Valid<typeof LinesPage>["lines"][number];
type Objects = NonNullable<AccountView["objects"]>;

/** An Amount field as text: drops in the native asset, an issued value with its code and issuer, an MPT in its smallest unit. */
function amountText({ json, native }: { json: unknown; native: Native }): string {
  if (typeof json === "string" && /^\d+$/.test(json)) return `${dropsToXrp(json)} ${native}`;
  const { value, currency, issuer, mpt_issuance_id: mpt } = (json ?? {}) as Record<string, unknown>;
  if (typeof value === "string" && typeof mpt === "string") return `${value} smallest units of ${mptLabel(mpt)}`;
  if (typeof value === "string" && typeof currency === "string" && typeof issuer === "string") return `${value} ${currencyName(currency)}.${issuer}`;
  return "unreadable amount";
}

const credentialType = (hex: string): string => cleanText(hexToText(hex), 64) ?? `0x${hex}`;

/**
 * Without a key, an account still acts through a Delegate it granted (XLS-75: delegates send what they were permitted)
 * or, on Xahau, through a hook that may emit transactions. `canEmit` null: the types are unknown, so assume it can.
 */
export function stillActs({ address, objects, hooks }: { address: string; objects: AccountView["objects"]; hooks: AccountView["hooks"] }): "no key, but delegates" | "no key, but hooks" | undefined {
  if (objects?.delegates.some((d) => d.owner === address)) return "no key, but delegates";
  if (hooks?.some((h) => h.canEmit === null || h.canEmit.on.length > 0)) return "no key, but hooks";
  return undefined;
}

const GRANT_PAGES = 5;

/** Whether the account granted a Delegate, which can act for it with no key left (XRPL); null when its directory is too long to tell. */
export async function grantsDelegate({ context, address }: { context: Context; address: string }): Promise<boolean | null> {
  const read = (marker: { marker?: unknown }) => ask({ context, method: "account_objects", params: { account: address, type: "delegate", limit: 400, ledger_index: context.ledgerIndex, ...marker }, schema: GrantsPage });
  let pages = 0;
  for await (const page of followMarkers(read)) {
    // A Delegate is in both parties' directories; one granted to this account gives nobody power over it.
    if (page.account_objects.some((entry) => entry.Account === address)) return true;
    if (++pages === GRANT_PAGES && page.marker !== undefined) return null;
  }
  return false;
}

/** Who can sign for the account, as one word class; signers and keys are reported beside it. */
export function controlOf({ address, pseudo, masterDisabled, regularKey, signers }: { address: string; pseudo: boolean; masterDisabled: boolean; regularKey: string | undefined; signers: boolean }): (typeof CONTROLS)[number] {
  if (pseudo) return "pseudo-account";
  // Its master key looks enabled, but it is an address nobody has the key of.
  if (BLACK_HOLES.includes(address)) return "blackholed";
  if (signers) return "multisig";
  if (!masterDisabled) return "master key";
  return regularKey && !BLACK_HOLES.includes(regularKey) ? "regular key" : "blackholed";
}

export interface ReadAccountOptions {
  network: Network;
  address: string | undefined;
  client?: RpcClient;
  signal?: AbortSignal;
  /** The host's xrp-ledger.toml; replaced in tests. */
  readToml?: (domain: string) => Promise<IssuerToml>;
  lookupHost?: LookupHost;
}

export async function readAccountView({ network, address, client = clientFor(network), signal, lookupHost, readToml = (domain) => readIssuerToml({ domain, signal, lookupHost }) }: ReadAccountOptions): Promise<AccountView> {
  if (!address) throw new Error("xrpl_account needs an address (r...): pass `account`.");
  if (!isValidClassicAddress(address)) throw new Error(`Not a classic address: ${JSON.stringify(address.slice(0, 60))}`);
  const rpc = rpcOf(network);
  const pin = await pinLedger({ client, rpc, signal });
  const context: Context = { network, rpc, client, signal, ledgerIndex: pin.ledgerIndex, now: pin.closeTime, features: undefined, scales: new Map() };
  const native = nativeOf(network);
  const xahau = isXahau(network);
  const failed: string[] = [];
  const failing =
    <T>(what: string, fallback: T) =>
    (error: unknown): T => {
      signal?.throwIfAborted();
      failed.push(`${what}: ${failureText(error)}`);
      return fallback;
    };

  const [info, fees] = await Promise.all([
    ask({
      context,
      method: "account_info",
      params: { account: address, ledger_index: context.ledgerIndex, signer_lists: true, api_version: 2, ...(xahau ? { hooks: true } : {}) },
      schema: AccountInfo,
    }).catch((error: unknown) => {
      if (isNodeError(error, "actNotFound")) return undefined;
      throw error;
    }),
    readFeeSettings(context).catch(failing("reserve (FeeSettings)", undefined)),
  ]);

  const base: AccountView = {
    network,
    rpc,
    ledgerIndex: context.ledgerIndex,
    closeTime: rippleTime(context.now),
    account: address,
    exists: info !== undefined,
    native,
    baseReserve: fees ? dropsToXrp(fees.base) : null,
    balance: null,
    reserve: null,
    flags: null,
    regularKey: null,
    masterKeyDisabled: null,
    signerList: null,
    control: null,
    controlUnconfirmed: null,
    pseudo: null,
    transferFeePercent: null,
    domain: null,
    objects: null,
    trustLines: null,
    obligations: null,
    activation: null,
    activationUnknown: null,
    recent: [],
    hooks: null,
    cron: null,
    rewards: null,
    failed,
  };
  if (!info) return base;

  const root = info.account_data;
  const [objects, lines, activation, recent, domain, xahauParts] = await Promise.all([
    readObjects({ context, address }).catch(failing("account_objects", null)),
    readLines({ context, address }).catch(failing("account_lines", null)),
    readActivation({ context, address }).catch(failing("account_tx (activation)", null)),
    readRecent({ context, address }).catch(failing("account_tx (recent)", [] as AccountView["recent"])),
    checkDomain({ network, address, hex: root.Domain, signal, readToml }),
    xahau ? readXahau({ context, info, failed }) : undefined,
  ]);
  const obligations = lines && (lines.truncated || lines.items.some((line) => line.balance.startsWith("-"))) ? await readObligations({ context, address }).catch(failing("gateway_balances", null)) : lines && [];

  const signerList = info.signer_lists?.[0];
  const pseudo = root.AMMID ? { kind: "AMM" as const, id: root.AMMID } : root.VaultID ? { kind: "vault" as const, id: root.VaultID } : root.LoanBrokerID ? { kind: "loan broker" as const, id: root.LoanBrokerID } : null;
  const masterDisabled = (root.Flags & LSF_DISABLE_MASTER) !== 0;
  const balance = BigInt(root.Balance);
  const locked = fees ? fees.base + fees.increment * BigInt(root.OwnerCount) : undefined;
  return {
    ...base,
    balance: dropsToXrp(balance),
    reserve:
      fees && locked !== undefined
        ? { perObject: dropsToXrp(fees.increment), ownerCount: root.OwnerCount, locked: dropsToXrp(locked), spendable: dropsToXrp(balance > locked ? balance - locked : 0n) }
        : null,
    flags: info.account_flags ? Object.entries(info.account_flags).flatMap(([name, on]) => (on ? [name] : [])) : null,
    regularKey: root.RegularKey ?? null,
    masterKeyDisabled: masterDisabled,
    signerList: signerList ? { quorum: signerList.SignerQuorum, signers: signerList.SignerEntries.map(({ SignerEntry: s }) => ({ account: s.Account, weight: s.SignerWeight })) } : null,
    ...(await control({ context, address, ownerCount: root.OwnerCount, keys: controlOf({ address, pseudo: pseudo !== null, masterDisabled, regularKey: root.RegularKey, signers: signerList !== undefined }), objects, hooks: xahauParts?.hooks ?? null })),
    pseudo,
    transferFeePercent: transferRatePercent(root.TransferRate),
    domain,
    objects,
    trustLines: lines && summarizeLines(lines),
    obligations,
    activation: activation?.found ?? null,
    activationUnknown: activation && !activation.found ? activation.why : null,
    recent,
    ...(xahauParts ?? {}),
  };
}

async function control({
  context,
  address,
  keys,
  ownerCount,
  objects,
  hooks,
}: {
  context: Context;
  address: string;
  ownerCount: number;
  keys: (typeof CONTROLS)[number];
  objects: AccountView["objects"];
  hooks: AccountView["hooks"];
}): Promise<Pick<AccountView, "control" | "controlUnconfirmed">> {
  if (keys !== "blackholed") return { control: keys, controlUnconfirmed: null };
  const acts = stillActs({ address, objects, hooks });
  if (acts) return { control: acts, controlUnconfirmed: null };
  // A Delegate and a hook each count in OwnerCount, so an account that owns nothing has neither, however long its directory.
  // Xahau has no Delegate, and its hooks are all in the answer about the account.
  if (ownerCount === 0 || isXahau(context.network) || (objects && !objects.truncated)) return { control: keys, controlUnconfirmed: null };
  const granted = await grantsDelegate({ context, address }).catch(() => (context.signal?.throwIfAborted(), null));
  if (granted) return { control: "no key, but delegates", controlUnconfirmed: null };
  return { control: keys, controlUnconfirmed: granted === false ? null : objects ? "only part of its objects were read" : "its objects could not be read" };
}

async function readObjects({ context, address }: { context: Context; address: string }): Promise<Objects> {
  const { items, truncated } = await allPages(async (page) => {
    const { account_objects, marker } = await ask({ context, method: "account_objects", params: { account: address, ledger_index: context.ledgerIndex, ...page }, schema: ObjectsPage });
    return { items: account_objects, marker };
  });
  const native = nativeOf(context.network);
  const time = (seconds: number | undefined) => (seconds === undefined ? null : rippleTime(seconds));
  const counts = new Map<string, number>();
  const view: Objects = { counts: [], truncated, escrows: [], checks: [], channels: [], tickets: [], depositPreauths: [], credentials: [], delegates: [] };
  for (const item of items) {
    counts.set(item.LedgerEntryType, (counts.get(item.LedgerEntryType) ?? 0) + 1);
    switch (item.LedgerEntryType) {
      case "Escrow": {
        const e = Escrow.validate(item);
        if (e.ok) view.escrows.push({ from: e.value.Account, to: e.value.Destination, amount: amountText({ json: e.value.Amount, native }), finishAfter: time(e.value.FinishAfter), cancelAfter: time(e.value.CancelAfter), conditional: e.value.Condition !== undefined });
        break;
      }
      case "Check": {
        const c = Check.validate(item);
        if (c.ok) view.checks.push({ from: c.value.Account, to: c.value.Destination, sendMax: amountText({ json: c.value.SendMax, native }), expires: time(c.value.Expiration) });
        break;
      }
      case "PayChannel": {
        const p = Channel.validate(item);
        if (p.ok)
          view.channels.push({
            from: p.value.Account,
            to: p.value.Destination,
            amount: amountText({ json: p.value.Amount, native }),
            claimed: amountText({ json: p.value.Balance, native }),
            settleDelaySeconds: p.value.SettleDelay,
            expires: time([p.value.Expiration, p.value.CancelAfter].filter((s) => s !== undefined).sort((a, b) => a - b)[0]),
          });
        break;
      }
      case "Ticket": {
        const t = Ticket.validate(item);
        if (t.ok) view.tickets.push(t.value.TicketSequence);
        break;
      }
      case "DepositPreauth": {
        const d = Preauth.validate(item);
        if (d.ok)
          view.depositPreauths.push(
            d.value.Authorize ?? `credentials: ${(d.value.AuthorizeCredentials ?? []).map(({ Credential: c }) => `${c.Issuer}/${credentialType(c.CredentialType)}`).join(", ")}`,
          );
        break;
      }
      case "Credential": {
        const c = Credential.validate(item);
        if (c.ok)
          view.credentials.push({ issuer: c.value.Issuer, subject: c.value.Subject, type: credentialType(c.value.CredentialType), accepted: ((c.value.Flags ?? 0) & LSF_ACCEPTED) !== 0, expires: time(c.value.Expiration) });
        break;
      }
      case "Delegate": {
        const d = Delegate.validate(item);
        if (d.ok) view.delegates.push({ owner: d.value.Account, to: d.value.Authorize, permissions: d.value.Permissions.length });
        break;
      }
    }
  }
  view.counts = [...counts].sort(([, a], [, b]) => b - a).map(([type, count]) => ({ type, count }));
  view.tickets.sort((a, b) => a - b);
  return view;
}

async function readLines({ context, address }: { context: Context; address: string }): Promise<{ items: Line[]; truncated: boolean }> {
  return allPages(async (page) => {
    const { lines, marker } = await ask({ context, method: "account_lines", params: { account: address, ledger_index: context.ledgerIndex, ...page }, schema: LinesPage });
    return { items: lines, marker };
  });
}

function summarizeLines({ items, truncated }: { items: Line[]; truncated: boolean }): NonNullable<AccountView["trustLines"]> {
  const held = items.filter((line) => decimalCompare(line.balance, "0") > 0).sort((a, b) => decimalCompare(b.balance, a.balance));
  return {
    count: items.length,
    truncated,
    largest: held.slice(0, 3).map((line) => ({ currency: currencyName(line.currency), issuer: line.account, balance: decimalShift(line.balance, 0) })),
    frozen: items.flatMap((line) => {
      const out: NonNullable<AccountView["trustLines"]>["frozen"] = [];
      if (line.freeze || line.deep_freeze) out.push({ currency: currencyName(line.currency), peer: line.account, by: "this account", deep: line.deep_freeze === true });
      if (line.freeze_peer || line.deep_freeze_peer) out.push({ currency: currencyName(line.currency), peer: line.account, by: "peer", deep: line.deep_freeze_peer === true });
      return out;
    }),
  };
}

async function readObligations({ context, address }: { context: Context; address: string }): Promise<AccountView["obligations"]> {
  const { obligations } = await ask({ context, method: "gateway_balances", params: { account: address, ledger_index: context.ledgerIndex }, schema: GatewayBalances });
  return Object.entries(obligations ?? {}).map(([currency, amount]) => ({ currency: currencyName(currency), amount: decimalShift(amount, 0) }));
}

type Activation = { found: NonNullable<AccountView["activation"]> } | { found: undefined; why: string };

/** The transaction that created the account: the oldest one touching it, when the node keeps the ledger it is in. */
async function readActivation({ context, address }: { context: Context; address: string }): Promise<Activation> {
  const page = await ask({
    context,
    method: "account_tx",
    params: { account: address, ledger_index_min: -1, ledger_index_max: context.ledgerIndex, forward: true, limit: 1, api_version: 2 },
    schema: TxPage,
  });
  const tx = page.transactions[0];
  const created = tx?.meta.AffectedNodes.map(nodeChange).find((node) => node.change === "created" && node.type === "AccountRoot" && node.fields.Account === address);
  if (!tx || !created) return { found: undefined, why: `no transaction ${context.rpc} keeps (from ledger ${page.ledger_index_min}) created it: it is older than that history, or was in the network's first ledger` };
  return {
    found: { by: tx.tx_json.Account, type: tx.tx_json.TransactionType, time: tx.close_time_iso, ledgerIndex: tx.ledger_index, hash: tx.hash, amount: dropsToXrp(String(created.fields.Balance ?? 0)) },
  };
}

async function readRecent({ context, address }: { context: Context; address: string }): Promise<AccountView["recent"]> {
  const { transactions } = await ask({
    context,
    method: "account_tx",
    params: { account: address, ledger_index_min: -1, ledger_index_max: context.ledgerIndex, forward: false, limit: RECENT, api_version: 2 },
    schema: TxPage,
  });
  // Each MPT and a ledger in which it moved: its issuance may be gone by now.
  const mpts = new Map<string, number>();
  for (const tx of transactions) {
    for (const id of mptsOf({ tx, account: address })) mpts.set(id, tx.ledger_index);
  }
  const request = (method: string, params: object) => context.client.request(method, params, { signal: context.signal });
  const scales = new Map(await Promise.all([...mpts].map(async ([id, thenLedger]) => [id, await readAssetScale({ id, ledgerIndex: context.ledgerIndex, thenLedger, request })] as const)));
  return transactions.slice(0, RECENT).map((tx) => {
    const entry = toEntry({ network: context.network, account: address, tx, scales, count: "balance" });
    const { received, sent } = ownIssue({ tx, account: address, received: entry.received, sent: entry.sent });
    return {
      time: entry.time,
      type: entry.type,
      result: tx.meta.TransactionResult,
      hash: tx.hash,
      received,
      sent,
      fee: entry.fee?.quantity ?? null,
      counterparty: entry.counterparty,
    };
  });
}

type Moves = { asset: string; quantity: string }[];

/**
 * toEntry names a trust-line token by the other party, which is the holder when the account is the one owing: an
 * issuer's own token would show as CODE.rHolder. Those lines are renamed CODE.<account> and netted, so rippling
 * through the issuer shows as nothing and issuing or redeeming as its change.
 */
export function ownIssue({ tx, account, received, sent }: { tx: AccountTx; account: string; received: Moves; sent: Moves }): { received: Moves; sent: Moves } {
  const renamed = new Map<string, string>();
  for (const { type, fields, previous } of tx.meta.AffectedNodes.map(nodeChange)) {
    if (type !== "RippleState") continue;
    const low = (fields.LowLimit as { issuer?: unknown } | undefined)?.issuer;
    const high = (fields.HighLimit as { issuer?: unknown } | undefined)?.issuer;
    const currency = (fields.Balance as { currency?: unknown } | undefined)?.currency;
    if ((low !== account && high !== account) || typeof currency !== "string") continue;
    const values = [fields.Balance, previous?.Balance].map((b) => (b as { value?: unknown } | undefined)?.value).filter((v): v is string => typeof v === "string");
    // The balance is the low side's; the account owes when its side of it is below zero.
    if (!values.some((v) => decimalCompare(v, "0") !== 0 && v.startsWith("-") === (low === account))) continue;
    renamed.set(tokenId({ currency, issuer: (low === account ? high : low) as string }), tokenId({ currency, issuer: account }));
  }
  if (!renamed.size) return { received, sent };
  const net = new Map<string, string>();
  for (const [moves, sign] of [[received, ""], [sent, "-"]] as const) {
    for (const { asset, quantity } of moves) {
      const id = renamed.get(asset) ?? asset;
      net.set(id, decimalAdd(net.get(id) ?? "0", `${sign}${quantity}`));
    }
  }
  const out = { received: [] as Moves, sent: [] as Moves };
  for (const [asset, quantity] of net) {
    if (decimalCompare(quantity, "0") === 0) continue;
    if (quantity.startsWith("-")) out.sent.push({ asset, quantity: quantity.slice(1) });
    else out.received.push({ asset, quantity });
  }
  return out;
}

async function checkDomain({
  network,
  address,
  hex,
  signal,
  readToml,
}: {
  network: Network;
  address: string;
  hex: string | undefined;
  signal?: AbortSignal;
  readToml: (domain: string) => Promise<IssuerToml>;
}): Promise<AccountView["domain"]> {
  if (!hex) return null;
  const text = cleanText(hexToText(hex), 200) ?? `0x${hex}`;
  const host = domainOf(hex);
  if (!host) return { text, host: null, status: "claimed", reason: "the Domain field names no host to check", tomlUrl: null, name: null };
  try {
    const toml = await readToml(host);
    const name = toml.accounts.find((account) => account.address === address)?.name ?? toml.tokens.find((token) => token.issuer === address)?.name ?? null;
    if (claims({ toml, address })) return { text, host, status: "confirmed", reason: null, tomlUrl: toml.url, name };
    const reason = "its xrp-ledger.toml does not name this address";
    return isMainnet(network)
      ? { text, host, status: "contradicted", reason, tomlUrl: toml.url, name: null }
      : { text, host, status: "claimed", reason: `${reason}, which says little on a test network: it lists mainnet accounts`, tomlUrl: toml.url, name: null };
  } catch (error) {
    if ((error as Error).name === "AbortError" && signal?.aborted) throw error;
    return { text, host, status: "unreadable", reason: failureText(error), tomlUrl: null, name: null };
  }
}

async function readXahau({ context, info, failed }: { context: Context; info: Info; failed: string[] }): Promise<Pick<AccountView, "hooks" | "cron" | "rewards">> {
  const root = info.account_data;
  const optedIn = root.RewardTime !== undefined;
  const [hooks, cron, rule] = await Promise.all([
    readHooks({ context, hooks: info.hooks ?? [], failed }),
    root.Cron
      ? readCron({ context, id: root.Cron }).catch((error: unknown) => {
          context.signal?.throwIfAborted();
          failed.push(`Cron ${root.Cron!.slice(0, 8)}: ${failureText(error)}`);
          return null;
        })
      : null,
    optedIn
      ? readRewardRule(context).catch((error: unknown) => {
          context.signal?.throwIfAborted();
          failed.push(`genesis reward state (RR, RD): ${failureText(error)}`);
          return undefined;
        })
      : undefined,
  ]);
  return { hooks, cron, rewards: rewardsOf({ root, rule, context }) };
}
