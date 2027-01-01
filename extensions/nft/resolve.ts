// URIs from the ledger (NFToken, URIToken and DID fields) and what they point at. Everything here is untrusted: the
// issuer chose the bytes, and whoever hosts the metadata chooses the rest.
import { arr, compile, int, obj, opt, str } from "@earendil-works/pi-schema";
import { concatBytes } from "xrp-dev/crypto";
import { deadline, fromBase64, processEnv, toBase64 } from "../runtime.ts";
import { cleanText } from "../text.ts";

/** Where a ledger URI points. `data:` is decoded here; `text` is a URI field that is not a link (Evernode leases, ...). */
export type UriRef =
  | { kind: "ipfs"; cid: string; path: string }
  | { kind: "arweave"; id: string; path: string }
  | { kind: "http"; url: string }
  | { kind: "data"; mime: string; bytes: Uint8Array }
  | { kind: "text"; text: string }
  | { kind: "invalid"; reason: string };

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58,})((?:\/[^?#]*)?(?:[?#].*)?)$/;
const ARWEAVE_ID = /^([A-Za-z0-9_-]{43})(\/.*)?$/;
// Public gateways that no longer answer (ipfs.io and dweb.link rate-limit everyone since their sunset on
// 2026-09-21; cloudflare-ipfs.com shut down in 2024): their URLs go to the configured gateway instead.
const DEAD_GATEWAYS = new Set(["ipfs.io", "gateway.ipfs.io", "dweb.link", "cloudflare-ipfs.com"]);
export const DEFAULT_IPFS_GATEWAY = "https://ipfs.filebase.io";
const MAX_DATA_URI_BYTES = 2_000_000;

/** A URI as written by an issuer: ipfs://CID, ipfs://ipfs/CID, /ipfs/CID, a bare CID, ar://ID, http(s)://, data:. */
export function classifyUri(raw: string): UriRef {
  const uri = raw.trim();
  if (!uri) return { kind: "invalid", reason: "empty" };
  const lower = uri.toLowerCase();
  if (lower.startsWith("data:")) return parseDataUri(uri);
  if (lower.startsWith("ipfs:")) return ipfsRef(uri.slice(5).replace(/^\/+/, "").replace(/^ipfs\//i, ""));
  if (lower.startsWith("/ipfs/")) return ipfsRef(uri.slice(6));
  if (lower.startsWith("ar://")) {
    const match = ARWEAVE_ID.exec(uri.slice(5));
    return match ? { kind: "arweave", id: match[1]!, path: match[2] ?? "" } : { kind: "invalid", reason: "not an Arweave id" };
  }
  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      return { kind: "invalid", reason: "malformed URL" };
    }
    const onDeadGateway = DEAD_GATEWAYS.has(url.hostname) && url.pathname.startsWith("/ipfs/");
    return onDeadGateway ? ipfsRef(url.pathname.slice(6) + url.search) : { kind: "http", url: url.href };
  }
  if (CID.test(uri)) return ipfsRef(uri);
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !/^did:/i.test(uri)) return { kind: "invalid", reason: `unsupported scheme ${uri.slice(0, uri.indexOf(":"))}` };
  return { kind: "text", text: uri };
}

function ipfsRef(rest: string): UriRef {
  const match = CID.exec(rest);
  return match ? { kind: "ipfs", cid: match[1]!, path: match[2] ?? "" } : { kind: "invalid", reason: "not an IPFS CID" };
}

/** RFC 2397: `data:[<mime>][;charset=…][;base64],<data>`, base64 or percent-encoded. */
export function parseDataUri(uri: string): UriRef {
  const comma = uri.indexOf(",");
  if (!/^data:/i.test(uri) || comma < 0) return { kind: "invalid", reason: "malformed data: URI" };
  const params = uri.slice(5, comma).split(";").map((part) => part.trim());
  const base64 = params.at(-1)?.toLowerCase() === "base64";
  const mime = (params[0] || "text/plain").toLowerCase();
  if (!/^[a-z]+\/[a-z0-9.+-]+$/.test(mime)) return { kind: "invalid", reason: `bad media type ${mime.slice(0, 40)}` };
  const body = uri.slice(comma + 1);
  if (body.length > MAX_DATA_URI_BYTES * 2) return { kind: "invalid", reason: "data: URI too large" };
  let bytes: Uint8Array;
  if (base64) {
    const clean = decodeURIComponentSafe(body)?.replace(/\s+/g, "");
    if (clean === undefined || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) return { kind: "invalid", reason: "bad base64" };
    try {
      bytes = fromBase64(clean);
    } catch {
      return { kind: "invalid", reason: "bad base64" };
    }
  } else {
    const decoded = percentDecode(body);
    if (!decoded) return { kind: "invalid", reason: "bad percent-encoding" };
    bytes = decoded;
  }
  if (bytes.length > MAX_DATA_URI_BYTES) return { kind: "invalid", reason: "data: URI too large" };
  return { kind: "data", mime, bytes };
}

function decodeURIComponentSafe(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch {
    return undefined;
  }
}

/** Percent-decoding to bytes: `%FF` is a byte, not UTF-8 text, so decodeURIComponent cannot do it. */
function percentDecode(text: string): Uint8Array | undefined {
  const out: number[] = [];
  const encoder = new TextEncoder();
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "%") {
      const code = text.codePointAt(i)!;
      for (const byte of encoder.encode(String.fromCodePoint(code))) out.push(byte);
      if (code > 0xffff) i++;
      continue;
    }
    const hex = text.slice(i + 1, i + 3);
    if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return undefined;
    out.push(Number.parseInt(hex, 16));
    i += 2;
  }
  return Uint8Array.from(out);
}

/** The configured IPFS gateway (XRPLER_IPFS_GATEWAY), read at call time; only an https origin is accepted. */
export function ipfsGateway(env: Record<string, string | undefined> = processEnv()): string {
  const chosen = env.XRPLER_IPFS_GATEWAY?.trim();
  if (!chosen) return DEFAULT_IPFS_GATEWAY;
  const url = URL.parse(chosen);
  if (url?.protocol !== "https:") throw new Error(`XRPLER_IPFS_GATEWAY=${chosen}: use an https URL such as ${DEFAULT_IPFS_GATEWAY}`);
  return url.origin;
}

/** The https URL to fetch for a reference; undefined for data:, text and invalid ones. */
export function httpUrlOf(ref: UriRef, gateway = ipfsGateway()): string | undefined {
  switch (ref.kind) {
    case "ipfs":
      return `${gateway}/ipfs/${ref.cid}${ref.path}`;
    case "arweave":
      return `https://arweave.net/${ref.id}${ref.path}`;
    case "http":
      return ref.url;
    default:
      return undefined;
  }
}


// --- Fetching -------------------------------------------------------------------------------------------------

interface Ip {
  family: 4 | 6;
  value: bigint;
}

function parseIpv4(text: string): bigint | undefined {
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return undefined;
  return parts.reduce((value, part) => (value << 8n) | BigInt(part), 0n);
}

/** An IPv4 or IPv6 literal (`::` and a dotted IPv4 tail allowed) as a number; undefined for names and zone ids. */
function parseIp(text: string): Ip | undefined {
  const v4 = parseIpv4(text);
  if (v4 !== undefined) return { family: 4, value: v4 };
  if (!text.includes(":") || /[^0-9a-fA-F:.]/.test(text)) return undefined;
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const groups = (part: string, dottedTail: boolean): number[] | undefined => {
    if (!part) return [];
    const items = part.split(":");
    const out: number[] = [];
    for (const [i, item] of items.entries()) {
      const tail = dottedTail && i === items.length - 1 ? parseIpv4(item) : undefined;
      if (tail !== undefined) out.push(Number(tail >> 16n), Number(tail & 0xffffn));
      else if (/^[0-9a-fA-F]{1,4}$/.test(item)) out.push(Number.parseInt(item, 16));
      else return undefined;
    }
    return out;
  };
  const head = groups(halves[0]!, halves.length === 1);
  const tail = halves.length === 2 ? groups(halves[1]!, true) : [];
  if (!head || !tail) return undefined;
  const zeros = 8 - head.length - tail.length;
  if (halves.length === 2 ? zeros < 1 : zeros !== 0) return undefined;
  return { family: 6, value: [...head, ...Array<number>(zeros).fill(0), ...tail].reduce((value, group) => (value << 16n) | BigInt(group), 0n) };
}

const BLOCKED = [
  ...["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24"],
  ...["192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"],
  // ::/96 (IPv4-compatible, with :: and ::1), the NAT64 prefixes and 6to4 all embed an IPv4 address that may be private.
  ...["::/96", "64:ff9b::/96", "64:ff9b:1::/48", "100::/64", "2001:db8::/32", "2002::/16", "fc00::/7", "fe80::/10", "ff00::/8"],
].map((cidr) => {
  const [net, prefix] = cidr.split("/");
  const ip = parseIp(net!)!;
  const shift = BigInt((ip.family === 4 ? 32 : 128) - Number(prefix));
  return { family: ip.family, shift, network: ip.value >> shift };
});

/**
 * Loopback, private, link-local, CGNAT, documentation, multicast and reserved addresses (IPv4-mapped IPv6 included).
 * Anything that is not an IP literal (a name, a zone id, a malformed address) counts as private: refused, not guessed.
 */
export function isPrivateAddress(address: string): boolean {
  const ip = parseIp(address);
  if (!ip) return true;
  // ::ffff:a.b.c.d reaches the IPv4 address however it is written (URL serializes it as ::ffff:7f00:1).
  const reached: Ip = ip.family === 6 && ip.value >> 32n === 0xffffn ? { family: 4, value: ip.value & 0xffffffffn } : ip;
  return BLOCKED.some((range) => range.family === reached.family && reached.value >> range.shift === range.network);
}

/** A host's addresses. Node's resolver (dns.lookup) sees /etc/hosts and split-horizon DNS, so pass it where there is one. */
export type LookupHost = (host: string) => Promise<string[]>;

const DnsJson = compile(obj({ Status: int(), Answer: opt(arr(obj({ type: int(), data: str() }, { open: true }))) }, { open: true }));

/** DNS over HTTPS (Cloudflare's JSON API), for runtimes with no resolver of their own such as workerd. */
export const dohLookup: LookupHost = async (host) => {
  const answers = await Promise.all(
    [1, 28].map(async (type) => {
      const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`;
      const response = await fetch(url, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5_000) });
      const answer = DnsJson.validate(response.ok ? await response.json() : undefined);
      if (!answer.ok) throw new Error(`DNS over HTTPS failed for ${host}`);
      return (answer.value.Answer ?? []).filter((record) => record.type === type).map((record) => record.data);
    }),
  );
  return answers.flat();
};

/** Throws unless `url` is http(s) on a public host: no file:, no localhost or .local names, no private addresses. */
export async function assertPublicUrl(url: URL, lookupHost: LookupHost = dohLookup): Promise<void> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`refused ${url.protocol} URL`);
  if (url.username || url.password) throw new Error("refused URL with credentials");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(host)) throw new Error(`refused local host ${host}`);
  // ponytail: checks DNS once before fetching, so a host that re-resolves to a private address in between (DNS
  // rebinding) slips through; pinning the address needs a custom socket, worth it only if xrpler fetches on a server.
  const addresses = parseIp(host) ? [host] : await lookupHost(host);
  if (addresses.length === 0) throw new Error(`${host} does not resolve`);
  if (addresses.some(isPrivateAddress)) throw new Error(`refused private address for ${host}`);
}

export interface Fetched {
  url: string;
  mime: string;
  bytes: Uint8Array;
}

const MAX_REDIRECTS = 3;

/**
 * GET with every hop checked by assertPublicUrl (redirects are followed by hand for that), a timeout, a size cap read
 * from the stream rather than trusted from Content-Length, and a content type `accept` must allow.
 */
export async function safeFetch({
  url,
  accept,
  maxBytes,
  timeoutMs = 10_000,
  signal,
  lookupHost,
}: {
  url: string;
  accept: (mime: string) => boolean;
  maxBytes: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<Fetched> {
  const until = deadline(timeoutMs, signal);
  // A lookup takes no signal (Node's dns.lookup waits for the OS resolver), so it is raced against the deadline instead.
  const stopped = new Promise<never>((_, reject) => {
    const stop = () => reject(until.reason);
    if (until.aborted) stop();
    else until.addEventListener("abort", stop, { once: true });
  });
  stopped.catch(() => {});
  let target = new URL(url);
  for (let hop = 0; ; hop++) {
    await Promise.race([assertPublicUrl(target, lookupHost), stopped]);
    const response = await fetch(target, { redirect: "manual", signal: until, headers: { accept: "application/json, image/*;q=0.9, */*;q=0.5" } });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop >= MAX_REDIRECTS) throw new Error(`more than ${MAX_REDIRECTS} redirects`);
      target = new URL(location, target);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status} from ${target.host}`);
    }
    const mime = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!accept(mime)) {
      await response.body?.cancel();
      throw new Error(`unexpected content type ${mime || "(none)"} from ${target.host}`);
    }
    if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
      await response.body?.cancel();
      throw new Error(`larger than ${maxBytes} bytes`);
    }
    return { url: target.href, mime, bytes: await readCapped(response, maxBytes) };
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let read = await reader?.read(); read && !read.done; read = await reader!.read()) {
    size += read.value.length;
    if (size > maxBytes) {
      await reader!.cancel();
      throw new Error(`larger than ${maxBytes} bytes`);
    }
    chunks.push(read.value);
  }
  return concatBytes(...chunks);
}

// --- Metadata -------------------------------------------------------------------------------------------------

/** The parts of NFT metadata (OpenSea style and XLS-24) worth showing, cleaned. */
export interface Metadata {
  name?: string;
  description?: string;
  /** As written in the metadata (ipfs://, https://, data:…); `imageUrl` is what to fetch. */
  image?: string;
  imageUrl?: string;
  /** A drawable image carried in the metadata itself (data: URI): no network needed. */
  inlineImage?: { bytes: Uint8Array; mime: string };
  animation?: string;
  animationUrl?: string;
  collection?: string;
  /** The first MAX_ATTRIBUTES of them; `attributesOmitted` is how many more the metadata has. */
  attributes: { trait: string; value: string }[];
  attributesOmitted: number;
}

// 512 KB of metadata can hold thousands of attributes: far more than belongs in a model's context.
const MAX_ATTRIBUTES = 30;
const MAX_METADATA_BYTES = 512_000;
const MAX_IMAGE_BYTES = 3_000_000;
// Gateways often serve .json as text/plain or octet-stream; DID documents come as application/did+json or ld+json.
const JSON_TYPES = /^(application\/([a-z.+-]*\+)?json|text\/plain|application\/octet-stream|)$/;

/** Reads a JSON document (NFT metadata, a DID document) behind a ledger URI; data: needs no network. */
export async function fetchJson({ ref, signal, lookupHost }: { ref: UriRef; signal?: AbortSignal; lookupHost?: LookupHost }): Promise<unknown> {
  if (ref.kind === "data") {
    if (!/json|text\/plain/.test(ref.mime)) throw new Error(`data: URI holds ${ref.mime}, not JSON`);
    return JSON.parse(new TextDecoder().decode(ref.bytes));
  }
  const url = httpUrlOf(ref);
  if (!url) throw new Error(ref.kind === "invalid" ? ref.reason : "not a link");
  const fetched = await safeFetch({ url, accept: (mime) => JSON_TYPES.test(mime), maxBytes: MAX_METADATA_BYTES, signal, lookupHost });
  try {
    return JSON.parse(new TextDecoder().decode(fetched.bytes));
  } catch {
    throw new Error(`not JSON at ${fetched.url}`);
  }
}

/** Picks the known fields out of untrusted metadata JSON; anything else in it is ignored. */
export function readMetadata(value: unknown, gateway = ipfsGateway()): Metadata {
  const json = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const media = (field: unknown): { written?: string; url?: string; inline?: Metadata["inlineImage"] } => {
    // On-chain art is a data: URI often far longer than any text field, so it is decoded before anything is cut.
    if (typeof field === "string" && /^\s*data:/i.test(field)) {
      const ref = parseDataUri(field.trim());
      if (ref.kind !== "data") return { written: `data: URI (${ref.kind === "invalid" ? ref.reason : "unreadable"})` };
      const inline = THUMBNAIL_TYPES.has(ref.mime) ? { bytes: ref.bytes, mime: ref.mime } : undefined;
      return { written: `data:${ref.mime} (${ref.bytes.length} bytes)`, inline };
    }
    const written = cleanText(field, Number.POSITIVE_INFINITY);
    if (!written) return {};
    // A cut URL is another address: shown, never offered or fetched.
    return written.length > 2048 ? { written: cleanText(written, 2048) } : { written, url: httpUrlOf(classifyUri(written), gateway) };
  };
  const image = media(json.image ?? json.image_url ?? json.imageUrl);
  const animation = media(json.animation_url ?? json.animation ?? json.video);
  const collection = json.collection && typeof json.collection === "object" ? (json.collection as Record<string, unknown>).name : json.collection;
  const listed = Array.isArray(json.attributes) ? json.attributes : [];
  const attributes = listed.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const { trait_type, value: v } = entry as Record<string, unknown>;
    const trait = cleanText(trait_type, 60);
    const shown = cleanText(typeof v === "boolean" ? String(v) : v, 120);
    return trait && shown ? [{ trait, value: shown }] : [];
  });
  return {
    name: cleanText(json.name, 200),
    description: cleanText(json.description, 1000, { multiline: true }),
    image: image.written,
    imageUrl: image.url,
    inlineImage: image.inline,
    animation: animation.written,
    animationUrl: animation.url,
    collection: cleanText(collection, 200),
    attributes: attributes.slice(0, MAX_ATTRIBUTES),
    attributesOmitted: listed.length - Math.min(attributes.length, MAX_ATTRIBUTES),
  };
}

/** Image types terminals can draw (kitty and iTerm2; pi converts non-PNG for kitty). SVG is not one of them. */
const THUMBNAIL_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export interface Thumbnail {
  base64: string;
  mime: string;
}

/** The metadata's image, from its data: URI or over the network; undefined when there is none to draw. */
export async function fetchThumbnail({
  metadata,
  signal,
  lookupHost,
}: {
  metadata: Metadata;
  signal?: AbortSignal;
  lookupHost?: LookupHost;
}): Promise<Thumbnail | undefined> {
  if (metadata.inlineImage) return { base64: toBase64(metadata.inlineImage.bytes), mime: metadata.inlineImage.mime };
  if (!metadata.imageUrl) return undefined;
  const fetched = await safeFetch({ url: metadata.imageUrl, accept: (mime) => THUMBNAIL_TYPES.has(mime), maxBytes: MAX_IMAGE_BYTES, signal, lookupHost });
  return { base64: toBase64(fetched.bytes), mime: fetched.mime };
}
