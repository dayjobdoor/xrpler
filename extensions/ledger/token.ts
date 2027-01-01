import { arr, compile, int, map, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import { isValidClassicAddress } from "xrp-dev/address";
import type { RpcClient } from "xrp-dev/client";
import { decimalShift, transferRatePercent } from "../decimal.ts";
import { assetId, parseAsset, RLUSD_ISSUERS } from "../defi/asset.ts";
import { pinLedger, rippleTime } from "./read.ts";
import { get, named } from "../runtime.ts";
import { cleanText, currencyName, failureText, utf8 } from "../text.ts";
import { clientFor, isMainnet, isNodeError, isXahau, type Network, rpcOf } from "../wallet/ledger.ts";
import { controlOf, grantsDelegate, stillActs } from "./account.ts";
import { readHooks } from "./hooks.ts";
import type { LookupHost } from "../nft/resolve.ts";
import { claims, domainOf, type IssuerToml, readIssuerToml } from "./toml.ts";

// What a token is and what its issuer can do, from the ledger itself; the issuer's Domain only counts when the way back
// (its xrp-ledger.toml, or the issuer's own page in KNOWN_ISSUERS) names the address. Fakes copy names and domains.

/** Issuers whose own page names the address: the only constants here. Codes as people write them. */
const KNOWN_ISSUERS: readonly { code: string; network: Network; issuer: string; name: string; source: string }[] = [
  { code: "RLUSD", network: "xrpl:mainnet", issuer: RLUSD_ISSUERS["xrpl:mainnet"]!, name: "Ripple", source: "https://docs.ripple.com/products/stablecoin/overview/token-addresses" },
  { code: "RLUSD", network: "xrpl:testnet", issuer: RLUSD_ISSUERS["xrpl:testnet"]!, name: "Ripple", source: "https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl" },
  { code: "RLUSD", network: "xrpl:devnet", issuer: RLUSD_ISSUERS["xrpl:devnet"]!, name: "Ripple", source: "https://docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl" },
  { code: "USDC", network: "xrpl:mainnet", issuer: "rGm7WCVp9gb4jZHWTEtGUr4dd74z2XuWhE", name: "Circle", source: "https://developers.circle.com/stablecoins/usdc-contract-addresses" },
  { code: "USDC", network: "xrpl:testnet", issuer: "rHuGNhqTG32mfmAvWA8hUyWRLV3tCSwKQt", name: "Circle", source: "https://developers.circle.com/stablecoins/usdc-contract-addresses" },
  // sgforge.com serves no toml (403), and rUNaS5FYJMMFEyyfVhzrphWMVUD9ELrg45 sets Domain sgforge.com: only this page tells them apart.
  { code: "EURCV", network: "xrpl:mainnet", issuer: "rUNaS5sqRuxZz6V7rBGhoSaZiVYA3ut4UL", name: "SG-Forge", source: "https://www.sgforge.com/product/coinvertible/" },
  { code: "XSGD", network: "xrpl:mainnet", issuer: "rK67JczCpaYXVtfw3qJVmqwpSfa1bYTptw", name: "StraitsX", source: "https://support.straitsx.com/support/solutions/articles/157000365830-enabling-the-xsgd-token-on-xrp-ledger" },
  { code: "AUDD", network: "xrpl:mainnet", issuer: "rUN5Zxt3K1AnMRJgEWywDJT8QDMMeLH5ok", name: "AUDD", source: "https://audd.digital/supported-blockchains/" },
  { code: "EUROP", network: "xrpl:mainnet", issuer: "rMkEuRii9w9uBMQDnWV5AA43gvYZR9JxVK", name: "Schuman", source: "https://schuman.io/smart-contracts/" },
  { code: "OUSG", network: "xrpl:mainnet", issuer: "rHuiXXjHLpMP8ZE9sSQU5aADQVWDwv6h5p", name: "Ondo", source: "https://ondo.finance/.well-known/xrp-ledger.toml" },
];

// AccountRoot flags (lsf*), read from Flags, which every node of both networks sends.
const REQUIRE_AUTH = 0x40000;
const DISABLE_MASTER = 0x100000;
const NO_FREEZE = 0x200000;
const GLOBAL_FREEZE = 0x400000;
const CLAWBACK = 0x80000000;

// MPTokenIssuance flags (lsfMPT*).
const MPT_FLAGS = { locked: 0x01, canLock: 0x02, requireAuth: 0x04, canEscrow: 0x08, canTrade: 0x10, canTransfer: 0x20, canClawback: 0x40 } as const;
const MPT_NO_MAXIMUM = "9223372036854775807";

const RIPPLE_TOTAL = "https://api.ripple.com/v1/stablecoin/market-cap/RLUSD/total";
const XRPLMETA = "https://s1.xrplmeta.org/tokens";
/** Issuers of a bare code whose domain is checked: each costs a node call and a fetch from a stranger's host. */
export const CHECKED_CANDIDATES = 5;
/** USD alone has over 800 issuers in the tracker: as many names as one answer gives are counted, and the first are returned. */
const SEARCHED = 1000;
const LISTED_CANDIDATES = 25;

const SignerList = obj({ SignerQuorum: int(), SignerEntries: arr(unknown()) }, { open: true });
const AccountInfo = compile(
  obj(
    {
      account_data: obj({ Flags: int(), OwnerCount: opt(int()), AMMID: opt(str()), VaultID: opt(str()), LoanBrokerID: opt(str()), Domain: opt(str()), RegularKey: opt(str()), TransferRate: opt(int()), signer_lists: opt(arr(SignerList)) }, { open: true }),
      signer_lists: opt(arr(SignerList)),
    },
    { open: true },
  ),
);
const GatewayBalances = compile(obj({ obligations: opt(map(str())) }, { open: true }));
const HookSlots = compile(obj({ account_data: obj({ hooks: opt(arr(unknown())) }, { open: true }), hooks: opt(arr(unknown())) }, { open: true }));
const Issuance = compile(
  obj(
    {
      node: obj(
        {
          Issuer: str(),
          Flags: int(),
          OutstandingAmount: str({ pattern: "^[0-9]+$" }),
          MaximumAmount: opt(str({ pattern: "^[0-9]+$" })),
          AssetScale: opt(int({ minimum: 0 })),
          TransferFee: opt(int({ minimum: 0 })),
          MPTokenMetadata: opt(str()),
        },
        { open: true },
      ),
    },
    { open: true },
  ),
);
const quantity = str({ pattern: "^\\d+(\\.\\d+)?$", maxLength: 60 });
const RippleTotal = compile(
  obj({ balance: obj({ amount: quantity }, { open: true }), chainBalances: map(obj({ amount: quantity, ledgerIndex: opt(int()) }, { open: true })) }, { open: true }),
);
const MetaTokens = compile(
  obj(
    {
      count: opt(int()),
      tokens: arr(obj({ currency: str(), issuer: str(), metrics: opt(obj({ trustlines: opt(int()), holders: opt(int()) }, { open: true })) }, { open: true })),
    },
    { open: true },
  ),
);

export type Identity = "confirmed" | "unconfirmed" | "contradicted";

export interface Issuer {
  address: string;
  domain: string | null;
  identity: Identity;
  reason: string;
  /** What the domain's toml says of this token, when it names the issuer. Untrusted text, cleaned. */
  tomlName: string | null;
  tomlDescription: string | null;
  /** `pool`: whose own account it is, which nobody signs for. `actors`: delegates (XRPL) or hooks (Xahau) that can still act with no key left; null when not read. */
  control: { blackholed: boolean; pool: "AMM" | "vault" | "loan broker" | null; actors: boolean | null; masterKey: boolean; regularKey: string | null; signers: { quorum: number; count: number } | null };
}

interface Source {
  network: Network;
  rpc: string;
  ledgerIndex: number;
  closeTime: string;
  /** Sources that did not answer, by name; what they would have said is null. */
  failed: string[];
}

export interface IssuedToken extends Source {
  kind: "issued";
  asset: string;
  code: string;
  issuer: Issuer;
  /** gateway_balances obligations for this code: what is out, less the issuer's own balance. */
  supply: string | null;
  holders: { frozenNow: boolean; canFreeze: boolean; canClawBack: boolean; requireAuth: boolean; transferFeePercent: number };
  known: { name: string; issuer: string; source: string; matches: boolean } | null;
  ripple: { total: string; chains: { chain: string; amount: string; ledgerIndex: number | null }[]; url: string; readAt: string } | null;
}

export interface MptToken extends Source {
  kind: "mpt";
  id: string;
  issuer: Issuer;
  /** In whole units: the ledger's count shifted down by `scale`. */
  outstanding: string;
  maximum: string | null;
  scale: number;
  transferFeePercent: number;
  flags: Record<keyof typeof MPT_FLAGS, boolean>;
  /** XLS-89 fields, cleaned; strangers wrote them. null when the issuance has no JSON metadata. */
  metadata: { ticker: string | null; name: string | null; description: string | null; icon: string | null; assetClass: string | null; issuerName: string | null } | null;
  /** The metadata as cleaned text when it is not JSON. */
  metadataText: string | null;
}

export interface Candidates extends Source {
  kind: "candidates";
  code: string;
  source: string;
  /** Issuers of exactly this code among the `searched` most trusted of the `listed` tokens with a name like it. */
  issuers: number;
  searched: number;
  listed: number | null;
  /** The first of them. */
  candidates: { issuer: string; trustlines: number | null; holders: number | null; checked: Issuer | null }[];
  known: { name: string; issuer: string; source: string }[];
}

export type TokenReport = IssuedToken | MptToken | Candidates;

export type ReadToml = (domain: string, signal?: AbortSignal) => Promise<IssuerToml>;

interface Reader {
  network: Network;
  client: RpcClient;
  rpc: string;
  ledgerIndex: number;
  signal?: AbortSignal;
  readToml: ReadToml;
  failed: string[];
}

async function ask<T>(reader: Reader, method: string, params: object, schema: { validate(value: unknown): { ok: true; value: T } | { ok: false } }): Promise<T> {
  const answer = schema.validate(await reader.client.request(method, { ...params, ledger_index: reader.ledgerIndex }, { signal: reader.signal }));
  if (!answer.ok) throw new Error(`${reader.rpc} sent an unexpected ${method} answer`);
  return answer.value;
}


/** An MPT's ticker is free text, so full-width ＲＬＵＳＤ is taken for RLUSD. ponytail: look-alike letters of other scripts are not; a confusables table if they turn up. */
const knownFor = (network: Network, code: string) => KNOWN_ISSUERS.filter((known) => known.network === network && known.code === code.normalize("NFKC").toUpperCase());

/** Whether delegates (XRPL) or hooks (Xahau) can act for an account with no key; null when that could not be read. */
async function hasActors({ reader, address, ownerCount }: { reader: Reader; address: string; ownerCount: number | undefined }): Promise<boolean | null> {
  // Both count in OwnerCount. Without this, a big issuer's directory of holders' trust lines would never be read to its end.
  if (ownerCount === 0) return false;
  const context = { ...reader, now: 0, features: undefined, scales: new Map() };
  if (isXahau(reader.network)) {
    const { account_data: root, hooks = root.hooks ?? [] } = await ask(reader, "account_info", { account: address, hooks: true }, HookSlots);
    return stillActs({ address, objects: null, hooks: await readHooks({ context, hooks, failed: reader.failed }) }) !== undefined;
  }
  return grantsDelegate({ context, address });
}

/** The issuer's account and, both ways, its Domain. `code` picks the toml's token entry and the known-issuer row. */
async function readIssuer(reader: Reader, address: string, code: string | undefined): Promise<{ issuer: Issuer; flags: number; transferRate: number }> {
  const info = await ask(reader, "account_info", { account: address, signer_lists: true }, AccountInfo).catch((error: unknown) => {
    if (isNodeError(error, "actNotFound")) throw new Error(`${address} is not an account on ${reader.network} at ledger ${reader.ledgerIndex}`);
    throw error;
  });
  const { Flags, Domain, RegularKey, TransferRate, AMMID, VaultID, LoanBrokerID } = info.account_data;
  const pool = AMMID ? ("AMM" as const) : VaultID ? ("vault" as const) : LoanBrokerID ? ("loan broker" as const) : null;
  const list = (info.signer_lists ?? info.account_data.signer_lists)?.[0];
  const masterKey = (Flags & DISABLE_MASTER) === 0;
  const regularKey = RegularKey ?? null;
  const signers = list ? { quorum: list.SignerQuorum, count: list.SignerEntries.length } : null;
  const keyless = controlOf({ address, pseudo: pool !== null, masterDisabled: !masterKey, regularKey: RegularKey, signers: signers !== null }) === "blackholed";
  const actors = keyless
    ? await hasActors({ reader, address, ownerCount: info.account_data.OwnerCount }).catch((error: unknown) => (reader.signal?.throwIfAborted(), reader.failed.push(`${address} account_objects: ${failureText(error)}`), null))
    : false;
  const control = { blackholed: keyless && actors === false, pool, actors, masterKey, regularKey, signers };

  const domain = Domain ? (domainOf(Domain) ?? null) : null;
  const known = code ? knownFor(reader.network, code) : [];
  let identity: Identity = "unconfirmed";
  let reason = Domain ? `its Domain, ${JSON.stringify(cleanText(utf8(Domain), 100) ?? Domain)}, names no host` : "it sets no Domain";
  let tomlName: string | null = null;
  let tomlDescription: string | null = null;
  if (domain) {
    try {
      const toml = await reader.readToml(domain, reader.signal);
      if (claims({ toml, address })) {
        identity = "confirmed";
        reason = `${toml.url} names this address`;
        const token = toml.tokens.find((t) => t.issuer === address && (code === undefined || t.currency === code || currencyName(t.currency) === code));
        tomlName = token?.name ?? toml.accounts.find((a) => a.address === address)?.name ?? null;
        tomlDescription = token?.description ?? null;
      } else {
        // A domain's toml lists the mainnet: its silence about a test network's issuer contradicts nothing.
        identity = isMainnet(reader.network) ? "contradicted" : "unconfirmed";
        const other = code ? toml.tokens.find((t) => t.currency === code || currencyName(t.currency) === code) : undefined;
        reason = `its Domain says ${domain}, but ${toml.url} does not name this address${other ? `; it names ${other.issuer} for ${code}` : ""}`;
      }
    } catch (error) {
      reader.signal?.throwIfAborted();
      reason = `its Domain says ${domain}, which serves no readable xrp-ledger.toml (${failureText(error)})`;
    }
  }
  // Anyone can run a domain that names their own fake, so the page of the code's known issuer overrules a toml that
  // names another address. For the known issuer itself, a toml that answered stands.
  if (known.length) {
    const match = known.find((k) => k.issuer === address);
    if (match && identity === "unconfirmed") [identity, reason] = ["confirmed", `${match.name}'s page ${match.source} names this address for ${code}; ${reason}`];
    else if (!match && identity !== "contradicted") [identity, reason] = ["contradicted", `${known.map((k) => `${k.name}'s page ${k.source} names ${k.issuer} for ${code}`).join("; ")}, not this address; ${reason}`];
  }
  return { issuer: { address, domain, identity, reason, tomlName, tomlDescription, control }, flags: Flags, transferRate: TransferRate ?? 0 };
}

async function readRippleTotal(fetcher: typeof fetch, signal?: AbortSignal): Promise<NonNullable<IssuedToken["ripple"]>> {
  const response = await get({ url: RIPPLE_TOTAL, timeoutMs: 10_000, fetcher, signal }).catch(named("api.ripple.com"));
  if (!response.ok) throw new Error(`api.ripple.com answered ${response.status}`);
  const answer = RippleTotal.validate(await response.json().catch(named("api.ripple.com")));
  if (!answer.ok) throw new Error("api.ripple.com sent an unexpected answer");
  const { balance, chainBalances } = answer.value;
  return {
    total: balance.amount,
    chains: Object.entries(chainBalances).map(([chain, { amount, ledgerIndex }]) => ({ chain: cleanText(chain, 40) ?? "unnamed", amount, ledgerIndex: ledgerIndex ?? null })),
    url: RIPPLE_TOTAL,
    readAt: new Date().toISOString(),
  };
}

/** XLS-89 keys, long or short; anything else in the metadata is left out. */
function readMptMetadata(hex: string | undefined): Pick<MptToken, "metadata" | "metadataText"> {
  const text = hex ? utf8(hex) : undefined;
  if (text === undefined) return { metadata: null, metadataText: null };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { metadata: null, metadataText: cleanText(text, 300) ?? null };
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) return { metadata: null, metadataText: cleanText(text, 300) ?? null };
  const m = json as Record<string, unknown>;
  const field = (long: string, short: string, max: number) => cleanText(m[long] ?? m[short], max) ?? null;
  return {
    metadata: {
      ticker: field("ticker", "t", 20),
      name: field("name", "n", 100),
      description: field("desc", "d", 300),
      icon: field("icon", "i", 300),
      assetClass: field("asset_class", "ac", 40),
      issuerName: field("issuer_name", "in", 100),
    },
    metadataText: null,
  };
}

async function readCandidates(reader: Reader, code: string, fetcher: typeof fetch): Promise<Omit<Candidates, keyof Source | "kind">> {
  const url = new URL(XRPLMETA);
  url.search = new URLSearchParams({ name_like: code, sort_by: "trustlines", limit: String(SEARCHED) }).toString();
  const response = await get({ url, timeoutMs: 10_000, fetcher, signal: reader.signal }).catch(named("s1.xrplmeta.org"));
  if (!response.ok) throw new Error(`s1.xrplmeta.org answered ${response.status}`);
  const answer = MetaTokens.validate(await response.json().catch(named("s1.xrplmeta.org")));
  if (!answer.ok) throw new Error("s1.xrplmeta.org sent an unexpected answer");
  const { tokens, count } = answer.value;
  const exact = tokens.filter((token) => isValidClassicAddress(token.issuer) && currencyName(token.currency).toUpperCase() === code.toUpperCase());
  const candidates = await Promise.all(
    exact.slice(0, LISTED_CANDIDATES).map(async (token, rank) => ({
      issuer: token.issuer,
      trustlines: token.metrics?.trustlines ?? null,
      holders: token.metrics?.holders ?? null,
      checked:
        rank < CHECKED_CANDIDATES
          ? await readIssuer(reader, token.issuer, code).then(
              (read) => read.issuer,
              (error: unknown) => (reader.signal?.throwIfAborted(), reader.failed.push(`${token.issuer}: ${failureText(error)}`), null),
            )
          : null,
    })),
  );
  return { code, source: url.href, issuers: exact.length, searched: tokens.length, listed: count ?? null, candidates, known: knownFor(reader.network, code).map(({ name, issuer, source }) => ({ name, issuer, source })) };
}

const BARE_CODE = /^[\x21-\x7e]{3,20}$/;

export async function readToken({
  text,
  network,
  client = clientFor(network),
  signal,
  fetcher = fetch,
  lookupHost,
  readToml = (domain, signal) => readIssuerToml({ domain, signal, lookupHost }),
}: {
  text: string;
  network: Network;
  client?: RpcClient;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  lookupHost?: LookupHost;
  readToml?: ReadToml;
}): Promise<TokenReport> {
  const value = text.trim();
  let asset: ReturnType<typeof parseAsset> | undefined;
  try {
    asset = parseAsset({ text: value, network });
  } catch (error) {
    if (!BARE_CODE.test(value) || value.includes(".")) throw error;
    if (network !== "xrpl:mainnet") throw new Error(`Give ${value}.rIssuer: the list of issuers by code is XRPL mainnet only.`);
  }
  if (asset?.kind === "native") throw new Error(`${asset.native} is ${network}'s own asset: no issuer, no trust line.`);

  const rpc = rpcOf(network);
  const pin = await pinLedger({ client, rpc, signal });
  const failed: string[] = [];
  const reader: Reader = { network, client, rpc, ledgerIndex: pin.ledgerIndex, signal, readToml, failed };
  const source = { network, rpc, ledgerIndex: pin.ledgerIndex, closeTime: rippleTime(pin.closeTime), failed };

  if (!asset) return { kind: "candidates", ...source, ...(await readCandidates(reader, value, fetcher)) };

  if (asset.kind === "mpt") {
    const { id } = asset;
    const { node } = await ask(reader, "ledger_entry", { mpt_issuance: id }, Issuance).catch((error: unknown) => {
      if (isNodeError(error, "entryNotFound")) throw new Error(`No MPT issuance ${id} on ${network} at ledger ${pin.ledgerIndex}`);
      throw error;
    });
    const scale = node.AssetScale ?? 0;
    const metadata = readMptMetadata(node.MPTokenMetadata);
    // An MPT whose ticker is a known token's name ("RLUSD") is held against that token's issuer.
    const { issuer } = await readIssuer(reader, node.Issuer, metadata.metadata?.ticker ?? undefined);
    return {
      kind: "mpt",
      ...source,
      id,
      issuer,
      outstanding: decimalShift(node.OutstandingAmount, scale),
      maximum: node.MaximumAmount === undefined || node.MaximumAmount === MPT_NO_MAXIMUM ? null : decimalShift(node.MaximumAmount, scale),
      scale,
      transferFeePercent: (node.TransferFee ?? 0) / 1000,
      flags: Object.fromEntries(Object.entries(MPT_FLAGS).map(([name, bit]) => [name, (node.Flags & bit) !== 0])) as MptToken["flags"],
      ...metadata,
    };
  }

  const { currency, issuer: address } = asset;
  const code = currencyName(currency);
  const isRlusd = network === "xrpl:mainnet" && code === "RLUSD" && address === RLUSD_ISSUERS["xrpl:mainnet"];
  const [{ issuer, flags, transferRate }, supply, ripple] = await Promise.all([
    readIssuer(reader, address, code),
    ask(reader, "gateway_balances", { account: address, strict: true }, GatewayBalances).then(
      (answer) => decimalShift(answer.obligations?.[currency] ?? "0", 0),
      (error: unknown) => (signal?.throwIfAborted(), source.failed.push(`gateway_balances: ${failureText(error)}`), null),
    ),
    isRlusd ? readRippleTotal(fetcher, signal).catch((error: unknown) => (signal?.throwIfAborted(), source.failed.push(`api.ripple.com: ${failureText(error)}`), null)) : null,
  ]);
  const known = knownFor(network, code)[0];
  return {
    kind: "issued",
    ...source,
    asset: assetId(asset),
    code,
    issuer,
    supply,
    holders: {
      frozenNow: (flags & GLOBAL_FREEZE) !== 0,
      canFreeze: (flags & NO_FREEZE) === 0,
      canClawBack: (flags & CLAWBACK) !== 0,
      requireAuth: (flags & REQUIRE_AUTH) !== 0,
      transferFeePercent: transferRatePercent(transferRate),
    },
    known: known ? { name: known.name, issuer: known.issuer, source: known.source, matches: known.issuer === address } : null,
    ripple,
  };
}
