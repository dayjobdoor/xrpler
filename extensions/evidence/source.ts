/**
 * Both xrpld (the XRPL server, formerly rippled) and xahaud declare every transaction type in include/xrpl/protocol/detail/transactions.macro: a doc
 * comment, an optional `#include` of the transactor's header, then `TRANSACTION(ttTAG, code, Name, settings, fields)`.
 * Reading that one file at the release tag a node reports (server_info build_version) gives line permalinks for the
 * very code the network runs, with no GitHub API call.
 */
import { get, named } from "../runtime.ts";

export type Platform = "xrpl" | "xahau";
const REPOS: Record<Platform, string> = { xrpl: "XRPLF/xrpld", xahau: "Xahau/xahaud" };
const MACRO = "include/xrpl/protocol/detail/transactions.macro";

export interface MacroEntry {
  name: string;
  tag: string;
  code: number;
  line: number;
  doc: string | null;
  /** `featureAMM` and the like, when the entry names the gating amendment: in its settings (xrpld 3.x) or as its fourth argument (xahaud). */
  amendment: string | null;
  /** The `<…>` include in force for this entry. One that is not its `own` is left over from an earlier entry and may belong to another type: see `transactorHeader`. */
  include: { path: string; own: boolean } | null;
}

export function parseMacro(text: string): MacroEntry[] {
  const lines = text.split("\n");
  const out: MacroEntry[] = [];
  let include: MacroEntry["include"] = null;
  let doc: string | null = null;
  lines.forEach((line, i) => {
    if (/^\s*\/\*\*/.test(line)) {
      const last = lines.findIndex((l, at) => at >= i && l.includes("*/"));
      // Over several lines, each may start with a `*` of its own.
      doc = lines.slice(i, last + 1).map((l) => l.replace(/^\s*(\/\*\*|\*(?!\/))?|\*\/.*$/g, "").trim()).filter(Boolean).join(" ") || null;
    }
    const inc = /^#\s*include\s*<([^>]+)>/.exec(line);
    if (inc) include = { path: inc[1]!, own: true };
    const tx = /^TRANSACTION\(\s*(tt\w+)\s*,\s*(\d+)\s*,\s*(\w+)/.exec(line);
    if (!tx) return;
    // Settings sit between the name and the field list (`{sf…`) or the entry's end (`}))`).
    let end = i;
    while (end + 1 < lines.length && !/\{sf\w|^\}\)\)/.test(lines[end]!) && !/^TRANSACTION\(/.test(lines[end + 1]!)) end++;
    const settings = lines.slice(i, end + 1).join(" ");
    out.push({
      name: tx[3]!,
      tag: tx[1]!,
      code: Number(tx[2]),
      line: i + 1,
      doc,
      amendment: (/\.amendment\s*=\s*(\w+)/.exec(settings) ?? /^TRANSACTION\([^,]+,[^,]+,[^,]+,\s*((?:feature|fix)\w+)\s*,/.exec(settings))?.[1] ?? null,
      include,
    });
    if (include) include = { path: include.path, own: false };
    doc = null;
  });
  return out;
}

const encodeRef = (ref: string) => encodeURIComponent(ref);
const blobUrl = ({ platform, ref, path, line }: { platform: Platform; ref: string; path: string; line?: number }): string =>
  `https://github.com/${REPOS[platform]}/blob/${encodeRef(ref)}/${path}${line ? `#L${line}` : ""}`;
const rawUrl = ({ platform, ref, path }: { platform: Platform; ref: string; path: string }): string =>
  `https://raw.githubusercontent.com/${REPOS[platform]}/${encodeRef(ref)}/${path}`;

/** `xrpl/tx/…/Payment.h` lives under include/ with its .cpp under src/libxrpl/; `xrpld/…` keeps both under src/. */
export function implementationPaths(include: string): string[] {
  const cpp = include.replace(/\.h$/, ".cpp");
  if (include.startsWith("xrpl/")) return [`include/${include}`, `src/lib${cpp}`];
  return [`src/${include}`, `src/${cpp}`];
}

/**
 * The header of an entry's transactor; null when the macro does not tell. xrpld groups the types of one header under its
 * include, but xahaud orders types by code, so an inherited include counts only when that header declares the type:
 * `class EscrowFinish`, or `using SetFee = Change;` where one class serves several types.
 * `unread`: the inherited header's repo path when it could not be read, so nothing was confirmed either way.
 */
export async function transactorHeader({
  platform,
  ref,
  entry: { name, include },
  fetcher = fetch,
  signal,
}: { platform: Platform; ref: string; entry: MacroEntry; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<{ include: string } | { include: null; unread: string | null }> {
  if (!include) return { include: null, unread: null };
  if (include.own) return { include: include.path };
  const path = implementationPaths(include.path)[0]!;
  // A header that cannot be read confirms nothing, but the entry itself is still worth answering with.
  const header = await get({ url: rawUrl({ platform, ref, path }), fetcher, signal, timeoutMs: 15_000 })
    .then((response) => (response.ok ? response.text() : undefined))
    .catch(() => undefined);
  signal?.throwIfAborted();
  if (header === undefined) return { include: null, unread: path };
  const declares = new RegExp(`^\\s*(?:(?:class|struct)\\s+${name}\\b(?!\\s*;)|using\\s+${name}\\s*=)`, "m");
  return declares.test(header) ? { include: include.path } : { include: null, unread: null };
}

export interface SourceAnswer {
  repo: string;
  ref: string;
  macro: string;
  entries: MacroEntry[];
}

export async function readMacro({
  platform,
  ref,
  fetcher = fetch,
  signal,
}: { platform: Platform; ref: string; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<SourceAnswer> {
  const response = await get({ url: rawUrl({ platform, ref, path: MACRO }), fetcher, signal, timeoutMs: 15_000 }).catch(named(REPOS[platform]));
  if (!response.ok) throw new Error(`${REPOS[platform]} has no ${MACRO} at ref ${ref} (HTTP ${response.status}); pass a release tag or commit`);
  const entries = parseMacro(await response.text().catch(named(REPOS[platform])));
  if (!entries.length) throw new Error(`no TRANSACTION entries in ${REPOS[platform]}@${ref}/${MACRO}`);
  return { repo: REPOS[platform], ref, macro: blobUrl({ platform, ref, path: MACRO }), entries };
}

/**
 * Where to read the code a node runs: the tag named like its build_version, or, as Xahau's nodes run builds nobody
 * tagged (2026.12.29-unl), the latest release. `note` then says that the two can differ.
 */
export async function releaseFor({
  platform,
  version,
  fetcher = fetch,
  signal,
}: { platform: Platform; version: string; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<{ ref: string; note: string | null }> {
  const tagged = await get({ url: rawUrl({ platform, ref: version, path: MACRO }), method: "HEAD", fetcher, signal, timeoutMs: 15_000 }).catch(named(REPOS[platform]));
  if (tagged.status !== 404) return { ref: version, note: null };
  // The page redirects to the release; GitHub's API would do too, but allows 60 requests an hour.
  const latest = await get({ url: `https://github.com/${REPOS[platform]}/releases/latest`, method: "HEAD", redirect: "manual", fetcher, signal, timeoutMs: 15_000 }).catch(named("github.com"));
  const ref = /\/releases\/tag\/([^/?#]+)$/.exec(latest.headers.get("location") ?? "")?.[1];
  if (!ref) throw new Error(`${REPOS[platform]} has no release named ${version}, which the node runs, and github.com did not name the latest one (HTTP ${latest.status})`);
  return { ref: decodeURIComponent(ref), note: `the latest release; the node runs ${version}, which has no release, so its code can differ` };
}

const FEATURES = "include/xrpl/protocol/detail/features.macro";

/** Names retired in features.macro: xrpld writes XRPL_RETIRE_FEATURE(Escrow) and XRPL_RETIRE_FIX(1201) for fix1201, xahaud XRPL_RETIRE(fix1201). */
export function parseRetired(text: string): string[] {
  return [...text.matchAll(/^XRPL_RETIRE(_FEATURE|_FIX)?\(\s*(\w+)\s*\)/gm)].map(([, kind, name]) => (kind === "_FIX" ? `fix${name}` : name!));
}

/** Retired amendments are always on in the code, though a ledger started after their retirement never records them as enabled. */
export async function readRetired({
  platform,
  ref,
  fetcher = fetch,
  signal,
}: { platform: Platform; ref: string; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<{ names: string[]; source: string }> {
  const response = await get({ url: rawUrl({ platform, ref, path: FEATURES }), fetcher, signal, timeoutMs: 15_000 }).catch(named(REPOS[platform]));
  if (!response.ok) throw new Error(`${REPOS[platform]} has no ${FEATURES} at ref ${ref} (HTTP ${response.status})`);
  const text = await response.text().catch(named(REPOS[platform]));
  // A file without XRPL_FEATURE entries is not the macro, and would say nothing is retired.
  if (!/^XRPL_(FEATURE|FIX)\(/m.test(text)) throw new Error(`no amendment entries in ${REPOS[platform]}@${ref}/${FEATURES}`);
  return { names: parseRetired(text), source: blobUrl({ platform, ref, path: FEATURES }) };
}

/** Permalinks to the files that exist at `ref` (raw.githubusercontent answers 404 for the others), and the paths whose check got no answer. */
export async function existingFiles({
  platform,
  ref,
  paths,
  fetcher = fetch,
  signal,
}: { platform: Platform; ref: string; paths: string[]; fetcher?: typeof fetch; signal?: AbortSignal }): Promise<{ files: string[]; unchecked: string[] }> {
  const checks = await Promise.all(
    paths.map(async (path) => ({
      path,
      response: await get({ url: rawUrl({ platform, ref, path }), method: "HEAD", fetcher, signal, timeoutMs: 15_000 }).catch(() => undefined),
    })),
  );
  signal?.throwIfAborted();
  return {
    files: checks.filter((c) => c.response?.ok).map(({ path }) => blobUrl({ platform, ref, path })),
    unchecked: checks.filter((c) => !c.response?.ok && c.response?.status !== 404).map((c) => c.path),
  };
}
