/**
 * The XRPL Standards (XLS) at one commit of github.com/XRPLF/XRPL-Standards. GitHub's REST API allows 60 keyless
 * requests an hour per IP and shared IPs exhaust it, and its robots.txt disallows the branch's Atom feed, so the commit
 * comes from the ref list every `git fetch` starts with and the files from codeload's tarball at that commit: two
 * requests per process, neither rate-limited like the API.
 */
import { get, named } from "../runtime.ts";

export const XLS_REPO = "XRPLF/XRPL-Standards";
const BRANCH = "master";

export interface Xls {
  /** As in the spec header: "30", "30.4". */
  number: string;
  title: string;
  status: string | null;
  category: string | null;
  description: string | null;
  /** Every `key: value` line of the spec's `<pre>` header. */
  header: Record<string, string>;
  /** Path in the repo, e.g. XLS-0030-automated-market-maker/README.md. */
  path: string;
  content: string;
}

export interface XlsRepo {
  commit: string;
  specs: Xls[];
}

export const blobUrl = ({ commit, path }: { commit: string; path: string }): string =>
  `https://github.com/${XLS_REPO}/blob/${commit}/${path}`;
export const rawUrl = ({ commit, path }: { commit: string; path: string }): string =>
  `https://raw.githubusercontent.com/${XLS_REPO}/${commit}/${path}`;
/** A permalink to lines of the Markdown source (GitHub renders `?plain=1` so `#L` anchors work). */
export const linesUrl = ({ commit, path, from, to }: { commit: string; path: string; from: number; to: number }): string =>
  `${blobUrl({ commit, path })}?plain=1#L${from}${to > from ? `-L${to}` : ""}`;


async function latestCommit(fetcher: typeof fetch): Promise<string> {
  const response = await get({ url: `https://github.com/${XLS_REPO}/info/refs?service=git-upload-pack`, fetcher, timeoutMs: 15_000 }).catch(named("github.com"));
  if (!response.ok) throw new Error(`github.com answered ${response.status} for the refs of ${XLS_REPO}`);
  // One ref per line behind a four-digit length: "003d<commit> refs/heads/master".
  const sha = new RegExp(`([0-9a-f]{40}) refs/heads/${BRANCH}$`, "m").exec(await response.text().catch(named("github.com")))?.[1];
  if (!sha) throw new Error(`no ${BRANCH} branch in the refs of ${XLS_REPO}`);
  return sha;
}

/** Spec READMEs: XLS-0030-…/README.md and amendments to a spec, XLS-0030-…/30.4-…/README.md. */
const SPEC_PATH = /^[^/]+\/(XLS-(\d+)[^/]*(?:\/(\d+(?:\.\d+)*)[^/]*)?\/README\.md)$/;

export async function loadXls({ commit, fetcher }: { commit: string; fetcher: typeof fetch }): Promise<XlsRepo> {
  const response = await get({ url: `https://codeload.github.com/${XLS_REPO}/tar.gz/${commit}`, fetcher, timeoutMs: 60_000 }).catch(named("codeload.github.com"));
  if (!response.ok) throw new Error(`codeload.github.com answered ${response.status} for ${XLS_REPO}@${commit}`);
  if (!response.body) throw new Error(`codeload.github.com sent no body for ${XLS_REPO}@${commit}`);
  const text = new TextDecoder();
  const specs: Xls[] = [];
  for (const [name, bytes] of await untarGz(response.body).catch(named("codeload.github.com"))) {
    const match = SPEC_PATH.exec(name);
    if (match) specs.push(parseSpec({ path: match[1]!, fallbackNumber: match[3] ?? String(Number(match[2])), content: text.decode(bytes) }));
  }
  if (!specs.length) throw new Error(`no XLS specs in ${XLS_REPO}@${commit}`);
  return { commit, specs: specs.sort(byNumber) };
}

/** The regular files in a .tar.gz by path: ustar names, or the pax `path` record GitHub writes for long ones. */
async function untarGz(body: ReadableStream<BufferSource>): Promise<Map<string, Uint8Array>> {
  const tar = new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const text = new TextDecoder();
  const field = (header: Uint8Array, start: number, length: number) => text.decode(header.subarray(start, start + length)).replace(/\0[\s\S]*$/, "");
  const files = new Map<string, Uint8Array>();
  let paxPath: string | undefined;
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    // ustar header offsets: name 0 (100 bytes), size 124 (12, octal), typeflag 156, prefix 345 (155).
    const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156]!);
    const data = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      paxPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(text.decode(data))?.[1];
      continue;
    }
    if (type === "0" || type === "\0") {
      const prefix = field(header, 345, 155);
      const name = field(header, 0, 100);
      files.set(paxPath ?? (prefix ? `${prefix}/${name}` : name), data);
    }
    paxPath = undefined;
  }
  return files;
}

// Kept per fetcher, so a test's fake fetcher neither sees nor leaves a load another caller made.
const cached = new WeakMap<typeof fetch, Promise<XlsRepo & { readAt: string }>>();

/**
 * The repo at the commit the branch had when this process first read it (`readAt`, ISO time); a failed load is not
 * kept, so the next call retries. The load is shared, so it runs under no caller's signal: each caller stops waiting
 * on its own abort without failing the others.
 */
export function xlsRepo({ fetcher = fetch, signal }: { fetcher?: typeof fetch; signal?: AbortSignal } = {}): Promise<XlsRepo & { readAt: string }> {
  let load = cached.get(fetcher);
  if (!load) {
    load = latestCommit(fetcher)
      .then(async (commit) => {
        const readAt = new Date().toISOString();
        return { ...(await loadXls({ commit, fetcher })), readAt };
      })
      .catch((error) => {
        cached.delete(fetcher);
        throw error;
      });
    cached.set(fetcher, load);
  }
  if (!signal) return load;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    load.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export function parseSpec({ path, fallbackNumber, content }: { path: string; fallbackNumber: string; content: string }): Xls {
  const header: Record<string, string> = {};
  const pre = /^\s*<pre>([\s\S]*?)<\/pre>/.exec(content)?.[1] ?? "";
  for (const line of pre.split("\n")) {
    const kv = /^\s*([a-z][a-z-]*):\s*(.*?)\s*$/.exec(line);
    if (kv && kv[2]) header[kv[1]!] = kv[2];
  }
  const heading = /^#\s+(.+)$/m.exec(content)?.[1]?.trim();
  return {
    number: header.xls ?? fallbackNumber,
    title: header.title ?? heading ?? path,
    status: header.status ?? null,
    category: header.category ?? null,
    description: header.description ?? null,
    header,
    path,
    content,
  };
}

const parts = (n: string) => n.split(".").map(Number);
function byNumber(a: Xls, b: Xls): number {
  const [x, y] = [parts(a.number), parts(b.number)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) - (y[i] ?? -1);
  return 0;
}

/** "XLS-30", "xls-0030", "30", "30.4", "XLS-30d" → "30" / "30.4". */
export function normalizeXls(id: string): string | undefined {
  const m = /^\s*(?:xls[-\s]?)?0*(\d+)(?:d)?((?:\.\d+)*)\s*$/i.exec(id);
  return m ? `${m[1]}${m[2]}` : undefined;
}

export function findXls({ repo, id }: { repo: XlsRepo; id: string }): Xls | undefined {
  const number = normalizeXls(id);
  return number === undefined ? undefined : repo.specs.find((s) => s.number === number);
}

/** Specs matching every filter; with `query`, ranked: title and description hits first, then body hits. */
export function searchXls({ repo, query, status, category }: { repo: XlsRepo; query?: string; status?: string; category?: string }): Xls[] {
  const filtered = repo.specs.filter(
    (s) => (!status || s.status?.toLowerCase() === status.toLowerCase()) && (!category || s.category?.toLowerCase() === category.toLowerCase()),
  );
  const words = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  if (!words.length) return filtered;
  const scored = filtered
    .map((s) => {
      const head = `${s.number} ${s.title} ${s.description ?? ""} ${s.path}`.toLowerCase();
      const body = s.content.toLowerCase();
      if (!words.every((w) => head.includes(w) || body.includes(w))) return { s, score: 0 };
      const score = words.reduce((sum, w) => sum + (head.includes(w) ? 100 : 0) + Math.min(body.split(w).length - 1, 50), 0);
      return { s, score };
    })
    .filter((x) => x.score > 0);
  return scored.sort((a, b) => b.score - a.score || byNumber(a.s, b.s)).map((x) => x.s);
}

export interface Excerpt {
  text: string;
  fromLine: number;
  toLine: number;
  totalLines: number;
  /** Where to continue, or null at the end. */
  nextLine: number | null;
  toc: { heading: string; level: number; line: number }[];
}

/** Lines from `fromLine` (1-based) until `maxChars` would be passed; always at least one line. */
export function excerpt({ content, fromLine = 1, maxChars = 20_000 }: { content: string; fromLine?: number; maxChars?: number }): Excerpt {
  const lines = content.split("\n");
  const start = Math.min(Math.max(1, fromLine), lines.length);
  let end = start;
  let size = lines[start - 1]!.length;
  while (end < lines.length && size + 1 + lines[end]!.length <= maxChars) size += 1 + lines[end++]!.length;
  const toc: Excerpt["toc"] = [];
  let fenced = false;
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const h = !fenced && /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (h) toc.push({ heading: h[2]!, level: h[1]!.length, line: i + 1 });
  });
  return {
    text: lines.slice(start - 1, end).join("\n"),
    fromLine: start,
    toLine: end,
    totalLines: lines.length,
    nextLine: end < lines.length ? end + 1 : null,
    toc,
  };
}
