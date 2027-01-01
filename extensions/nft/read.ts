// NFTs and DIDs as the ledger holds them: XLS-20 NFTokens on the XRPL, URITokens on Xahau, XLS-40 DID entries. Every
// node answer is checked with pi-schema before it is used, and every result says which ledger it was read from.
import { arr, bool, compile, int, obj, opt, str } from "@earendil-works/pi-schema";
import type { ClassicAddress } from "xrp-dev/address";
import { NETWORK_PRESETS } from "xrp-dev/client";
import { clientFor, followMarkers, isNodeError, isXahau, type Network, nodeClient, rpcOf } from "../wallet/ledger.ts";
import { hexToText, utf8 } from "../text.ts";

const HEX = "^[0-9A-Fa-f]*$";
const ID = "^[0-9A-Fa-f]{64}$";

/** Where a read came from: enough to check it by hand. */
export type Source = {
  network: Network;
  rpc: string;
  /** null when nothing was found: the node names no ledger then, only "the last validated one". */
  ledgerIndex: number | null;
};

/** A hex field (URI, Data, DIDDocument) as stored and as text; `text` is undefined when the bytes are not UTF-8 (a URI's also when they hold control or bidi characters). */
export interface LedgerBlob {
  hex: string;
  text?: string;
}

export type Nft =
  | {
      standard: "XLS-20";
      id: string;
      issuer: string;
      owner: string;
      taxon: number;
      serial: number;
      flags: string[];
      /** Royalty on secondary sales: TransferFee 0–50000 is 0–50% in steps of 0.001%. */
      transferFeePercent: number;
      uri?: LedgerBlob;
      burned: boolean;
    }
  | { standard: "URIToken"; id: string; issuer: string; owner: string; flags: string[]; uri: LedgerBlob };

const NFTOKEN_FLAGS = [
  [0x0001, "burnable"],
  [0x0002, "onlyXRP"],
  [0x0004, "trustLine"],
  [0x0008, "transferable"],
  [0x0010, "mutable"],
] as const;

function flagNames(flags: number, table: readonly (readonly [number, string])[]): string[] {
  return table.filter(([bit]) => flags & bit).map(([, name]) => name);
}

const AccountNfts = compile(
  obj(
    {
      ledger_index: int(),
      marker: opt(str()),
      account_nfts: arr(
        obj(
          {
            NFTokenID: str({ pattern: ID }),
            Issuer: str(),
            Flags: int({ minimum: 0 }),
            NFTokenTaxon: int({ minimum: 0 }),
            nft_serial: int({ minimum: 0 }),
            TransferFee: opt(int({ minimum: 0, maximum: 50000 })),
            URI: opt(str({ pattern: HEX })),
          },
          { open: true },
        ),
      ),
    },
    { open: true },
  ),
);
const UriTokenEntry = obj(
  { index: str({ pattern: ID }), Issuer: str(), Owner: str(), Flags: int({ minimum: 0 }), URI: str({ pattern: HEX }) },
  { open: true },
);
const AccountUriTokens = compile(obj({ ledger_index: int(), marker: opt(str()), account_objects: arr(UriTokenEntry) }, { open: true }));
const UriTokenAnswer = compile(obj({ ledger_index: int(), node: UriTokenEntry }, { open: true }));
const NftInfo = compile(
  obj(
    {
      ledger_index: int(),
      nft_id: str({ pattern: ID }),
      owner: str(),
      is_burned: opt(bool()),
      issuer: str(),
      flags: int({ minimum: 0 }),
      transfer_fee: int({ minimum: 0, maximum: 50000 }),
      nft_taxon: int({ minimum: 0 }),
      nft_serial: int({ minimum: 0 }),
      uri: opt(str({ pattern: HEX })),
    },
    { open: true },
  ),
);
const LedgerIndex = compile(obj({ ledger_index: int({ minimum: 1 }) }, { open: true }));
const DidAnswer = compile(
  obj(
    {
      ledger_index: int(),
      node: obj({ Account: str(), URI: opt(str({ pattern: HEX })), Data: opt(str({ pattern: HEX })), DIDDocument: opt(str({ pattern: HEX })) }, { open: true }),
    },
    { open: true },
  ),
);

const uriOf = (hex: string | undefined): LedgerBlob | undefined => (hex ? { hex, text: hexToText(hex) } : undefined);
// Data and DIDDocument are free text (a JSON document may span lines): decoded as is, cleaned where shown.
const rawOf = (hex: string | undefined): LedgerBlob | undefined => (hex ? { hex, text: utf8(hex) } : undefined);

function checked<T>(validator: { validate(value: unknown): { ok: true; value: T } | { ok: false } }, answer: unknown, what: string): T {
  const result = validator.validate(answer);
  if (!result.ok) throw new Error(`unexpected ${what} answer from the node`);
  return result.value;
}

/** An account's NFTs in the last validated ledger, up to `limit`: NFTokens on the XRPL, URITokens on Xahau. */
export async function listNfts({
  network,
  account,
  limit,
  signal,
}: {
  network: Network;
  account: ClassicAddress;
  limit: number;
  signal?: AbortSignal;
}): Promise<{ nfts: Nft[]; truncated: boolean; source: Source }> {
  const client = clientFor(network);
  const nfts: Nft[] = [];
  let ledgerIndex: number | undefined;
  let truncated = false;
  const read = async (marker: { marker?: unknown }): Promise<{ nfts: Nft[]; ledger_index: number; marker?: string }> => {
    // Pages stay on the ledger the first one came from, so the list is one ledger's state.
    const params = { account, ledger_index: ledgerIndex ?? "validated", limit: Math.max(limit - nfts.length, 20), ...marker };
    if (isXahau(network)) {
      const page = checked(AccountUriTokens, await client.request("account_objects", { ...params, type: "uri_token" }, { signal }), "account_objects");
      return { ...page, nfts: page.account_objects.map(uriTokenOf) };
    }
    const page = checked(AccountNfts, await client.request("account_nfts", params, { signal }), "account_nfts");
    return {
      ...page,
      nfts: page.account_nfts.map((entry) => ({
        standard: "XLS-20",
        id: entry.NFTokenID,
        issuer: entry.Issuer,
        owner: account,
        taxon: entry.NFTokenTaxon,
        serial: entry.nft_serial,
        flags: flagNames(entry.Flags, NFTOKEN_FLAGS),
        transferFeePercent: (entry.TransferFee ?? 0) / 1000,
        uri: uriOf(entry.URI),
        burned: false,
      })),
    };
  };
  for await (const page of followMarkers(read)) {
    nfts.push(...page.nfts);
    ledgerIndex = page.ledger_index;
    truncated = Boolean(page.marker) || nfts.length > limit;
    if (nfts.length >= limit) break;
  }
  return { nfts: nfts.slice(0, limit), truncated, source: { network, rpc: rpcOf(network), ledgerIndex: ledgerIndex! } };
}

function uriTokenOf(entry: { index: string; Issuer: string; Owner: string; Flags: number; URI: string }): Nft {
  // URIToken's only ledger flag is lsfBurnable (1): the issuer may burn it.
  return { standard: "URIToken", id: entry.index, issuer: entry.Issuer, owner: entry.Owner, flags: entry.Flags & 1 ? ["burnable"] : [], uri: uriOf(entry.URI)! };
}

// xrpld has no nft_info (it is Clio's); these public Clio servers answer it for the XRPL networks that have one.
const CLIO: Partial<Record<Network, string>> = {
  "xrpl:mainnet": "https://s1.ripple.com:51234/",
  "xrpl:testnet": "https://clio.altnet.rippletest.net:51234/",
};

/** One NFT by id: nft_info from the network's public Clio server on the XRPL, ledger_entry on Xahau. */
export async function readNft({ network, id, signal }: { network: Network; id: string; signal?: AbortSignal }): Promise<{ nft: Nft; source: Source }> {
  if (!new RegExp(ID).test(id)) throw new Error(`not an NFT id (64 hex characters): ${id.slice(0, 80)}`);
  if (isXahau(network)) {
    const client = clientFor(network);
    const answer = checked(UriTokenAnswer, await client.request("ledger_entry", { uri_token: id, ledger_index: "validated" }, { signal }).catch(notFound("URIToken")), "ledger_entry");
    return { nft: uriTokenOf(answer.node), source: { network, rpc: rpcOf(network), ledgerIndex: answer.ledger_index } };
  }
  // Clio's nft_info reports the ledger the NFT last changed in, not the one read, so the read is pinned to a ledger.
  const rpc = CLIO[network] ?? rpcOf(network);
  const clio = nodeClient({ url: rpc });
  const ledgerIndex = checked(LedgerIndex, await clio.request("ledger", { ledger_index: "validated" }, { signal }), "ledger").ledger_index;
  const answer = await clio.request("nft_info", { nft_id: id, ledger_index: ledgerIndex }, { signal }).catch((error: unknown) => {
    if (isNodeError(error, "unknownCmd")) throw new Error(`nft_info needs a Clio server and ${network} has no public one; pass the owner's account to xrpl_nfts instead`);
    throw notFoundError(error, "NFT");
  });
  const info = checked(NftInfo, answer, "nft_info");
  const nft: Nft = {
    standard: "XLS-20",
    id: info.nft_id,
    issuer: info.issuer,
    owner: info.owner,
    taxon: info.nft_taxon,
    serial: info.nft_serial,
    flags: flagNames(info.flags, NFTOKEN_FLAGS),
    transferFeePercent: info.transfer_fee / 1000,
    uri: uriOf(info.uri),
    burned: info.is_burned ?? false,
  };
  return { nft, source: { network, rpc, ledgerIndex } };
}

export interface Did {
  /** did:xrpl:<network id>:<account> (XLS-40, network id per XLS-37). */
  did: string;
  uri?: LedgerBlob;
  data?: LedgerBlob;
  document?: LedgerBlob;
}

/** An account's DID entry in the last validated ledger; null when it has none. */
export async function readDid({ network, account, signal }: { network: Network; account: ClassicAddress; signal?: AbortSignal }): Promise<{ did: Did | null; source: Source }> {
  const client = clientFor(network);
  const rpc = rpcOf(network);
  try {
    const answer = checked(DidAnswer, await client.request("ledger_entry", { did: account, ledger_index: "validated" }, { signal }), "ledger_entry");
    const { node } = answer;
    const did = { did: didOf({ network, account }), uri: uriOf(node.URI), data: rawOf(node.Data), document: rawOf(node.DIDDocument) };
    return { did, source: { network, rpc, ledgerIndex: answer.ledger_index } };
  } catch (error) {
    if (!isNodeError(error, "entryNotFound")) throw error;
    return { did: null, source: { network, rpc, ledgerIndex: null } };
  }
}

const didOf = ({ network, account }: { network: Network; account: ClassicAddress }): string => `did:xrpl:${NETWORK_PRESETS[network].networkId}:${account}`;

function notFoundError(error: unknown, what: string): Error {
  return isNodeError(error, "objectNotFound", "entryNotFound", "txnNotFound", "actNotFound") ? new Error(`${what} not found on this network`) : (error as Error);
}

const notFound = (what: string) => (error: unknown) => {
  throw notFoundError(error, what);
};
