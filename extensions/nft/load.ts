import type { ClassicAddress } from "xrp-dev/address";
import { NETWORK_PRESETS } from "xrp-dev/client";
import { cleanText } from "../text.ts";
import { explorerUrl, isXahau, type Network } from "../wallet/ledger.ts";
import { type Did, listNfts, type Nft, readDid, readNft, type Source } from "./read.ts";
import { classifyUri, fetchJson, fetchThumbnail, httpUrlOf, type LookupHost, type Metadata, readMetadata, type Thumbnail, type UriRef } from "./resolve.ts";

/** Reading what a URI points at: not tried (no link, or not asked for), failed, or read. */
export type Attempt<T> = { status: "skipped" } | { status: "failed"; error: string } | ({ status: "read" } & T);

/** One NFT as the gallery shows it: what the ledger says, and what its metadata says or why it could not be read. */
export interface GalleryItem {
  nft: Nft;
  /** The URL the URI resolves to (gateway URL for ipfs://), for the link. */
  resolvedUrl?: string;
  metadata: Attempt<{ metadata: Metadata; thumbnail?: Thumbnail }>;
  /** Explorer page of the NFT (XRPL) or its owner (Xahau). */
  explorer: string;
}

export interface Gallery {
  network: Network;
  account: ClassicAddress;
  items: GalleryItem[];
  truncated: boolean;
  source: Source;
}

/** What a DID entry holds, with its URI's and DIDDocument's JSON (if any) reduced to what a reader needs. */
export type DidView = { network: Network; account: ClassicAddress; source: Source } & (
  | { did: null }
  | {
      did: Did;
      /** The URL the URI resolves to, and the document read there. */
      resolvedUrl?: string;
      uriDocument: Attempt<{ lines: string[] }>;
      /** The DIDDocument field, summarized when it is JSON. */
      document?: string[];
      data?: string;
      dataUrl?: string;
    }
);

const CONCURRENCY = 6;

/** An account's NFTs with metadata (and, for the gallery, thumbnails) read alongside; one NFT failing marks only it. */
export async function loadGallery({
  network,
  account,
  limit,
  metadata = true,
  thumbnails = false,
  signal,
  lookupHost,
}: {
  network: Network;
  account: ClassicAddress;
  limit: number;
  metadata?: boolean;
  thumbnails?: boolean;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<Gallery> {
  const { nfts, truncated, source } = await listNfts({ network, account, limit, signal });
  const items = await mapLimit(nfts, CONCURRENCY, (nft) => resolveItem({ nft, network, metadata, thumbnails, signal, lookupHost }));
  signal?.throwIfAborted();
  return { network, account, items, truncated, source };
}

export async function loadNft({
  network,
  id,
  signal,
  lookupHost,
}: {
  network: Network;
  id: string;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<{ item: GalleryItem; source: Source }> {
  const { nft, source } = await readNft({ network, id, signal });
  const item = await resolveItem({ nft, network, metadata: true, thumbnails: false, signal, lookupHost });
  signal?.throwIfAborted();
  return { item, source };
}

const IMAGE_PATH = /\.(png|jpe?g|gif|webp|svg)$/i;

async function resolveItem({
  nft,
  network,
  metadata,
  thumbnails,
  signal,
  lookupHost,
}: {
  nft: Nft;
  network: Network;
  metadata: boolean;
  thumbnails: boolean;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<GalleryItem> {
  const explorer =
    isXahau(network) ? explorerUrl({ network, kind: "account", id: nft.owner }) : `${NETWORK_PRESETS[network].explorer}/nft/${nft.id}`;
  const text = nft.uri?.text;
  if (!text) return { nft, explorer, metadata: nft.uri ? { status: "failed", error: "URI is not plain UTF-8 text" } : { status: "skipped" } };
  const ref = classifyUri(text);
  const resolvedUrl = httpUrlOf(ref);
  if (!metadata) return { nft, explorer, resolvedUrl, metadata: { status: "skipped" } };
  if (ref.kind === "invalid") return { nft, explorer, metadata: { status: "failed", error: `URI: ${ref.reason}` } };
  if (ref.kind === "text") return { nft, explorer, metadata: { status: "failed", error: "URI is not a link" } };
  try {
    // Some issuers point the URI straight at the image rather than at metadata.
    const read: Metadata =
      (resolvedUrl && IMAGE_PATH.test(URL.parse(resolvedUrl)?.pathname ?? "")) || (ref.kind === "data" && ref.mime.startsWith("image/"))
        ? readMetadata({ image: text })
        : readMetadata(await fetchJson({ ref, signal, lookupHost }));
    const thumbnail = thumbnails ? await fetchThumbnail({ metadata: read, signal, lookupHost }).catch(() => undefined) : undefined;
    return { nft, explorer, resolvedUrl, metadata: { status: "read", metadata: read, thumbnail } };
  } catch (error) {
    return { nft, explorer, resolvedUrl, metadata: { status: "failed", error: errorText(error) } };
  }
}

export async function loadDid({
  network,
  account,
  signal,
  lookupHost,
}: {
  network: Network;
  account: ClassicAddress;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<DidView> {
  const { did, source } = await readDid({ network, account, signal });
  if (!did) return { network, account, source, did: null };
  const data = did.data && (did.data.text !== undefined ? cleanText(did.data.text, 1000) : `hex ${did.data.hex}`);
  const documentText = did.document?.text;
  const uri = did.uri?.text ? classifyUri(did.uri.text) : undefined;
  return {
    network,
    account,
    source,
    did,
    data,
    // Data often holds an attestation's address (ipfs://…): resolved, not fetched, since its format is the issuer's.
    dataUrl: data ? httpUrlOf(classifyUri(data)) : undefined,
    document: did.document && (documentText === undefined ? [`hex ${did.document.hex}`] : documentLines(parseJson(documentText) ?? documentText)),
    resolvedUrl: uri && httpUrlOf(uri),
    uriDocument: await readDocument({ ref: uri, signal, lookupHost }),
  };
}

async function readDocument({ ref, signal, lookupHost }: { ref: UriRef | undefined; signal?: AbortSignal; lookupHost?: LookupHost }): Promise<Attempt<{ lines: string[] }>> {
  if (!ref || ref.kind === "text") return { status: "skipped" };
  if (ref.kind === "invalid") return { status: "failed", error: ref.reason };
  try {
    return { status: "read", lines: documentLines(await fetchJson({ ref, signal, lookupHost })) };
  } catch (error) {
    return { status: "failed", error: errorText(error) };
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const MAX_SERVICES = 5;
/** Of controllers, key types and other names each: anyone can write thousands into a document. */
const MAX_NAMES = 10;

/** A DID document (W3C DID Core) as a few lines: id, controller, keys, services; other JSON as its first keys. */
export function documentLines(value: unknown): string[] {
  if (typeof value === "string") return [cleanText(value, 300) ?? ""];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [cleanText(JSON.stringify(value), 300) ?? ""];
  const doc = value as Record<string, unknown>;
  const list = (field: unknown): unknown[] => (Array.isArray(field) ? field : field === undefined ? [] : [field]);
  const names = (values: string[]): string => [...values.slice(0, MAX_NAMES), ...(values.length > MAX_NAMES ? [`… ${values.length - MAX_NAMES} more not shown`] : [])].join(", ");
  const lines: string[] = [];
  const id = cleanText(doc.id, 200);
  if (id) lines.push(`id ${id}`);
  const controller = list(doc.controller).flatMap((c) => cleanText(c, 200) ?? []);
  if (controller.length) lines.push(`controller ${names(controller)}`);
  const keys = list(doc.verificationMethod);
  if (keys.length) {
    const types = [...new Set(keys.flatMap((k) => cleanText((k as Record<string, unknown>)?.type, 60) ?? []))];
    lines.push(`keys ${keys.length}${types.length ? ` (${names(types)})` : ""}`);
  }
  const services = list(doc.service);
  for (const service of services.slice(0, MAX_SERVICES)) {
    const { type, serviceEndpoint } = (service ?? {}) as Record<string, unknown>;
    const endpoint = cleanText(typeof serviceEndpoint === "string" ? serviceEndpoint : JSON.stringify(serviceEndpoint), 200);
    lines.push(`service ${cleanText(type, 60) ?? "?"} ${endpoint ?? ""}`.trim());
  }
  if (services.length > MAX_SERVICES) lines.push(`services not shown: ${services.length - MAX_SERVICES}`);
  const aka = list(doc.alsoKnownAs).flatMap((a) => cleanText(a, 200) ?? []);
  if (aka.length) lines.push(`alsoKnownAs ${names(aka)}`);
  if (lines.length) return lines;
  const keysOnly = Object.keys(doc).slice(0, 8).map((key) => cleanText(key, 40)).filter(Boolean);
  return [`JSON with ${keysOnly.join(", ")}`];
}

async function mapLimit<T, R>(values: readonly T[], limit: number, run: (value: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(values.length);
  let next = 0;
  const worker = async () => {
    while (next < values.length) {
      const i = next++;
      out[i] = await run(values[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return out;
}

const errorText = (error: unknown): string => cleanText((error as Error)?.message ?? String(error), 200) ?? "failed";
