import { compile, obj, str, union } from "@earendil-works/pi-schema";
import { isValidClassicAddress } from "xrp-dev/address";
import { dropsToXrp } from "xrp-dev/codec";
import { bytesToHex, hexToBytes } from "xrp-dev/crypto";
import { decimalShift } from "../decimal.ts";
import { type Native, type Network, nativeOf } from "../wallet/ledger.ts";
import { currencyName, mptLabel } from "../text.ts";

/** What the DEX, AMMs and vaults trade and hold. `currency` is as on the ledger: 3 characters or 40 hex. */
export type Asset = { kind: "native"; native: Native } | { kind: "issued"; currency: string; issuer: string } | { kind: "mpt"; id: string };

type Mpt = Extract<Asset, { kind: "mpt" }>;

/** An asset whose ledger numbers can be shown: an MPT's come in its smallest unit, `scale` (AssetScale) decimals down. */
export type ScaledAsset = Exclude<Asset, Mpt> | (Mpt & { scale: number });

/**
 * Ripple's RLUSD issuers, so "RLUSD" needs no issuer where it exists: mainnet from
 * docs.ripple.com/products/stablecoin/overview/token-addresses, the test networks from
 * docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl. XRPLF's xrpl-payments skill still names
 * rQhWct2f…, which has issued nothing since the testnet reset of 2026-11-25.
 */
export const RLUSD_ISSUERS: Partial<Record<Network, string>> = {
  "xrpl:mainnet": "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
  "xrpl:testnet": "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG",
  "xrpl:devnet": "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG",
};

export const ASSET_FORMAT = "XRP (XAH on Xahau), RLUSD (XRPL networks only), CODE.rIssuer (USD.rhub8V..., 3 characters, a longer name or 40 hex), or a 48-hex MPT issuance id";

/** An asset as a person or model writes it; throws with the accepted forms otherwise. */
export function parseAsset({ text, network }: { text: string; network: Network }): Asset {
  const value = text.trim();
  const native = nativeOf(network);
  if (value.toUpperCase() === native) return { kind: "native", native };
  if (/^[0-9A-F]{48}$/i.test(value)) return { kind: "mpt", id: value.toUpperCase() };
  const rlusd = RLUSD_ISSUERS[network];
  if (value.toUpperCase() === "RLUSD" && rlusd) return { kind: "issued", currency: currencyCode("RLUSD"), issuer: rlusd };
  const dot = value.lastIndexOf(".");
  const [code, issuer] = [value.slice(0, dot), value.slice(dot + 1)];
  if (dot > 0 && isValidClassicAddress(issuer) && /^[\x21-\x7e]{3,20}$|^[0-9A-F]{40}$/i.test(code)) return { kind: "issued", currency: currencyCode(code), issuer };
  throw new Error(`Unknown asset ${JSON.stringify(value.slice(0, 80))} on ${network}. Use ${ASSET_FORMAT}.`);
}

/** 3 characters as they are, also when written out as hex, since nodes answer with the 3; longer names as 40 hex, zero padded. */
function currencyCode(code: string): string {
  if (code.length === 3) return code;
  if (/^[0-9A-F]{40}$/i.test(code)) {
    const standard = /^0{24}([0-9A-F]{6})0{10}$/i.exec(code)?.[1];
    const letters = standard && String.fromCharCode(...hexToBytes(standard));
    // rippled's to_string(Currency): only these characters, and never XRP, read as a 3-character code.
    return letters && letters !== "XRP" && /^[A-Za-z0-9?!@#$%^&*<>(){}[\]|]{3}$/.test(letters) ? letters : code.toUpperCase();
  }
  return bytesToHex(new TextEncoder().encode(code)).toUpperCase().padEnd(40, "0");
}

/** The asset as RPC methods and transaction fields (Asset, Asset2, taker_gets) take it. */
export function assetJson(asset: Asset): { currency: string; issuer?: string } | { mpt_issuance_id: string } {
  if (asset.kind === "native") return { currency: asset.native };
  return asset.kind === "issued" ? { currency: asset.currency, issuer: asset.issuer } : { mpt_issuance_id: asset.id };
}

/** For tables: XRP, RLUSD, USD, MPT 0000016F…A41D. Two issuers' USD read the same, so name the issuer beside it once. */
export function assetName(asset: Asset): string {
  if (asset.kind === "native") return asset.native;
  return asset.kind === "issued" ? currencyName(asset.currency) : mptLabel(asset.id);
}

/** Unambiguous, and what parseAsset reads back: the name only when it reads back as this very code, else the 40 hex. */
export function assetId(asset: Asset): string {
  if (asset.kind === "native") return asset.native;
  if (asset.kind === "mpt") return asset.id;
  const name = currencyName(asset.currency);
  const code = /^[\x21-\x7e]{3,20}$/.test(name) && currencyCode(name) === asset.currency ? name : asset.currency;
  return `${code}.${asset.issuer}`;
}

export const sameAsset = (a: Asset, b: Asset): boolean => assetId(a) === assetId(b);

const AssetJson = compile(union([obj({ mpt_issuance_id: str() }, { open: true }), obj({ currency: str(), issuer: str() }, { open: true }), obj({ currency: str() }, { open: true })]));

/** An Asset field of a ledger entry; undefined when it is none of the known forms. */
export function readAsset({ json, network }: { json: unknown; network: Network }): Asset | undefined {
  const answer = AssetJson.validate(json);
  if (!answer.ok) return undefined;
  const value = answer.value as { currency?: string; issuer?: string; mpt_issuance_id?: string };
  if (value.mpt_issuance_id) return { kind: "mpt", id: value.mpt_issuance_id };
  return value.issuer ? { kind: "issued", currency: value.currency!, issuer: value.issuer } : { kind: "native", native: nativeOf(network) };
}

export interface Amount {
  asset: Exclude<Asset, Mpt>;
  /** Exact, as a decimal string; the native asset in XRP or XAH, not drops. */
  value: string;
}

/** An Amount field of an offer or pool: drops as a string, or an issued amount object. Throws for an MPT. */
export function readAmount({ json, network }: { json: unknown; network: Network }): Amount | undefined {
  if (typeof json === "string") return /^\d+$/.test(json) ? { asset: { kind: "native", native: nativeOf(network) }, value: dropsToXrp(json) } : undefined;
  const asset = readAsset({ json, network });
  // No network trades MPTs in offers or AMMs yet (OfferCreate and AMMCreate answer temDISABLED, 2026-12-22). When one
  // does, this needs the issuance's AssetScale: until then failing beats passing its smallest unit off as whole units.
  if (asset?.kind === "mpt") throw new Error(`Offers and pools in MPT ${asset.id} cannot be read yet: their amounts are in its smallest unit.`);
  const value = (json as { value?: unknown } | null)?.value;
  return asset?.kind === "issued" && typeof value === "string" && Number.isFinite(Number(value)) ? { asset, value: decimalShift(value, 0) } : undefined;
}
