import { arr, compile, int, lit, obj, opt, str } from "@earendil-works/pi-schema";
import { decode, encode } from "xrp-dev/codec";
import { base58CheckDecode, base58CheckEncode, bytesToHex, concatBytes, ed25519, hexToBytes, secp256k1, sha512Half } from "xrp-dev/crypto";
import { fromBase64, fromRippleTime, get, named } from "../runtime.ts";
import { cleanText, failureText } from "../text.ts";
import type { MainNetwork } from "../wallet/ledger.ts";

/** A validator's key as xrpld prints it: `nH…` for a master key, `n9…` for a signing key. */
export type NodeKey = string & { readonly __brand: "NodeKey" };

/**
 * What a node with the default config trusts: the list sites and publisher keys of xrpld's and xahaud's
 * cfg/validators-example.txt (XRPLF/xrpld develop, Xahau/xahaud dev).
 */
const PUBLISHERS: Record<MainNetwork, readonly { site: string; key: string }[]> = {
  "xrpl:mainnet": [
    { site: "https://vl.ripple.com/", key: "ED2677ABFFD1B33AC6FBC3062B71F1E8397C1505E1C42C64D11AD1B28FF73F4734" },
    { site: "https://unl.xrplf.org/", key: "ED42AEC58B701EEBB77356FFFEC26F83C1F0407263530F068C7C73D392C7E06FD1" },
  ],
  "xahau:mainnet": [{ site: "https://vl.xahau.org/", key: "EDA46E9C39B1389894E690E58914DC1029602870370A0993E5B87C4A24EAF4A8E8" }],
};


const HEX = "^[0-9A-Fa-f]+$";
const ListAnswer = compile(obj({ version: lit(1), public_key: str({ pattern: HEX }), manifest: str(), blob: str(), signature: str({ pattern: HEX }) }, { open: true }));
const Blob = compile(
  obj(
    { sequence: int(), expiration: int(), validators: arr(obj({ validation_public_key: str({ pattern: HEX }), manifest: str() }, { open: true })) },
    { open: true },
  ),
);
const ManifestFields = compile(
  obj(
    {
      Sequence: int(),
      PublicKey: str({ pattern: HEX }),
      SigningPubKey: opt(str({ pattern: HEX })),
      Signature: opt(str({ pattern: HEX })),
      MasterSignature: str({ pattern: HEX }),
      Domain: opt(str({ pattern: HEX })),
    },
    { open: true },
  ),
);

export function nodeKey(hex: string): NodeKey {
  return base58CheckEncode(concatBytes(new Uint8Array([0x1c]), hexToBytes(hex))) as NodeKey;
}

/** A key from an unsigned source (the validator history service): a NodeKey only when it decodes as one, else undefined. */
export function parseNodeKey(text: string): NodeKey | undefined {
  try {
    const bytes = base58CheckDecode(text);
    return bytes.length === 34 && bytes[0] === 0x1c ? (text as NodeKey) : undefined;
  } catch {
    return undefined;
  }
}

/** An ed25519 key (ED…) signs the message itself; a secp256k1 key signs its SHA-512Half. */
function verifies({ key, signature, message }: { key: string; signature: string; message: Uint8Array }): boolean {
  const k = hexToBytes(key);
  const s = hexToBytes(signature);
  return k[0] === 0xed ? ed25519.verify(s, message, k.slice(1)) : secp256k1.verify(s, sha512Half(message), k);
}

interface Manifest {
  master: string;
  /** Undefined when the manifest revokes the master key. */
  signing: string | undefined;
  sequence: number;
  domain: string | undefined;
}

/** A manifest binds a signing key to a master key; both sign "MAN\0" + the manifest without its signatures. */
function readManifest(bytes: Uint8Array): Manifest {
  const answer = ManifestFields.validate(decode(bytesToHex(bytes)));
  if (!answer.ok) throw new Error("a manifest did not decode");
  const { Signature, MasterSignature, ...signed } = answer.value;
  // xrpld's deserializeManifest: the last sequence revokes the master key, and only then is there no signing key.
  if ((signed.Sequence === 0xffffffff) !== (signed.SigningPubKey === undefined)) throw new Error(`the manifest of ${nodeKey(signed.PublicKey)} is neither a revocation nor a key`);
  const message = concatBytes(new TextEncoder().encode("MAN\0"), hexToBytes(encode(signed)));
  if (!verifies({ key: signed.PublicKey, signature: MasterSignature, message })) throw new Error(`the manifest of ${nodeKey(signed.PublicKey)} is not signed by its master key`);
  if (signed.SigningPubKey && !(Signature && verifies({ key: signed.SigningPubKey, signature: Signature, message }))) {
    throw new Error(`the manifest of ${nodeKey(signed.PublicKey)} is not signed by its signing key`);
  }
  return {
    master: signed.PublicKey,
    signing: signed.SigningPubKey,
    sequence: signed.Sequence,
    // The operator wrote it, and it is shown on the terminal.
    domain: signed.Domain ? cleanText(new TextDecoder().decode(hexToBytes(signed.Domain)), 253) : undefined,
  };
}

export interface UnlValidator {
  master: NodeKey;
  signing: NodeKey;
  /** As the validator declared it in its manifest; only its xrp-ledger.toml proves it. */
  domain: string | undefined;
}

/** A validator as one list carries it: its manifest's sequence, and no signing key when the manifest revokes the master key. */
export interface ListedValidator {
  master: NodeKey;
  signing: NodeKey | undefined;
  sequence: number;
  domain: string | undefined;
}

export interface PublishedList {
  site: string;
  publisher: string;
  sequence: number;
  expires: Date;
  validators: ListedValidator[];
}

/**
 * A published validator list, believed only when its publisher's manifest carries the pinned key, the blob is signed by
 * that manifest's signing key, it has not expired, and every validator's manifest verifies.
 */
export async function fetchList({
  site,
  key,
  fetcher = fetch,
  now = new Date(),
}: {
  site: string;
  key: string;
  fetcher?: typeof fetch;
  now?: Date;
}): Promise<PublishedList> {
  const response = await get({ url: site, fetcher, timeoutMs: 15_000 }).catch(named(site));
  if (!response.ok) throw new Error(`${site} answered ${response.status}`);
  const answer = ListAnswer.validate(await response.json().catch(named(site)));
  if (!answer.ok) throw new Error(`${site} sent an unexpected validator list`);
  const base64 = (text: string, what: string) => {
    try {
      return fromBase64(text);
    } catch {
      throw new Error(`${site} sent a ${what} that is not base64`);
    }
  };
  const publisher = readManifest(base64(answer.value.manifest, "manifest"));
  if (publisher.master.toUpperCase() !== key.toUpperCase() || answer.value.public_key.toUpperCase() !== key.toUpperCase()) {
    throw new Error(`${site} is not signed by its known publisher key ${key}`);
  }
  const blobBytes = base64(answer.value.blob, "blob");
  if (!publisher.signing || !verifies({ key: publisher.signing, signature: answer.value.signature, message: blobBytes })) {
    throw new Error(`${site}: the list's signature does not verify`);
  }
  const blob = Blob.validate(JSON.parse(new TextDecoder().decode(blobBytes)));
  if (!blob.ok) throw new Error(`${site} sent an unexpected list blob`);
  const expires = fromRippleTime(blob.value.expiration);
  if (expires <= now) throw new Error(`${site}: the list expired ${expires.toISOString()}`);
  const validators = blob.value.validators.map((entry) => {
    const manifest = readManifest(base64(entry.manifest, "manifest"));
    if (manifest.master.toUpperCase() !== entry.validation_public_key.toUpperCase()) throw new Error(`${site}: a manifest does not match its validator`);
    return { master: nodeKey(manifest.master), signing: manifest.signing ? nodeKey(manifest.signing) : undefined, sequence: manifest.sequence, domain: manifest.domain };
  });
  return { site, publisher: key, sequence: blob.value.sequence, expires, validators };
}

export interface Unl {
  /** One entry per publisher; a list that failed is reported, and the others still count. */
  lists: ({ ok: true } & PublishedList | { ok: false; site: string; error: string })[];
  /** Listed by at least one list: xrpld's default validator_list_threshold is 1 for one or two publishers. Empty when no list could be read. */
  validators: (UnlValidator & { sites: string[] })[];
}

export async function readUnl({ network, fetcher = fetch, now = new Date() }: { network: MainNetwork; fetcher?: typeof fetch; now?: Date }): Promise<Unl> {
  const settled = await Promise.allSettled(PUBLISHERS[network].map(({ site, key }) => fetchList({ site, key, fetcher, now })));
  const lists = settled.map((result, i) =>
    result.status === "fulfilled"
      ? { ok: true as const, ...result.value }
      : { ok: false as const, site: PUBLISHERS[network][i]!.site, error: failureText(result.reason) },
  );
  return { lists, validators: mergeLists(lists.filter((list) => list.ok)) };
}

/**
 * The validators of several lists as xrpld keeps them: each master key's highest-sequence manifest wins, whichever list
 * carried it, and a master key revoked there is distrusted whatever the lists say.
 */
export function mergeLists(lists: readonly Pick<PublishedList, "site" | "validators">[]): Unl["validators"] {
  const byMaster = new Map<NodeKey, { newest: ListedValidator; sites: string[] }>();
  for (const list of lists) {
    for (const validator of list.validators) {
      const known = byMaster.get(validator.master);
      if (!known) byMaster.set(validator.master, { newest: validator, sites: [list.site] });
      else {
        known.sites.push(list.site);
        if (validator.sequence > known.newest.sequence) known.newest = validator;
      }
    }
  }
  return [...byMaster.values()].flatMap(({ newest: { master, signing, domain }, sites }) => (signing ? [{ master, signing, domain, sites }] : []));
}
