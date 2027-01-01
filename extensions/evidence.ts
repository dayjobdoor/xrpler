import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { arr, int, map, nullable, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-schema";
import {
  DiffOut,
  diffDefinitions,
  findName,
  formatTx,
  type Kind,
  KINDS,
  lookupTx,
  type NodeDefinitions,
  NodeOut,
  namesOf,
  readDefinitions,
  runningRelease,
  sourceLine,
  TxOutput,
  UNKNOWN_OFF,
} from "./evidence/node.ts";
import { NETWORKS } from "./wallet/ledger.ts";
import { existingFiles, implementationPaths, type MacroEntry, type Platform, readMacro, transactorHeader } from "./evidence/source.ts";
import { blobUrl, excerpt, findXls, linesUrl, rawUrl, searchXls, type Xls, XLS_REPO, xlsRepo } from "./evidence/xls.ts";
import { outputSchema, structuredContent, XRPLER } from "./namespace.ts";
import { abortable } from "./runtime.ts";

const XlsParams = obj({
  xls: opt(str({ description: "Read this standard: 30, XLS-30, 30.4 (an amendment to XLS-30)" })),
  query: opt(str({ description: "Search words matched against number, title, description and body (all words must appear)" })),
  status: opt(str({ description: "Filter: Draft, Final, Living, Stagnant, Withdrawn or Deprecated" })),
  category: opt(str({ description: "Filter: Amendment, System, Ecosystem or Meta" })),
  fromLine: opt(int({ minimum: 1, description: "When reading, start at this line (see toc and nextLine); default 1" })),
  maxChars: opt(int({ minimum: 1000, maximum: 60_000, description: "When reading, at most this many characters; default 20000" })),
});
const XlsSummary = obj({ number: str(), title: str(), status: nullable(str()), category: nullable(str()), description: nullable(str()), permalink: str() });
const XlsOutput = obj({
  repo: str(),
  commit: str({ description: "The master branch's commit when this session first read it (readAt); kept for the rest of the session" }),
  readAt: str({ description: "ISO time this session read the commit" }),
  spec: nullable(
    obj({
      number: str(),
      title: str(),
      status: nullable(str()),
      category: nullable(str()),
      description: nullable(str()),
      header: map(str()),
      path: str(),
      permalink: str(),
      raw: str(),
      fromLine: int(),
      toLine: int(),
      totalLines: int(),
      nextLine: nullable(int()),
      linesPermalink: str(),
      toc: arr(obj({ heading: str(), level: int(), line: int(), permalink: str() })),
      text: str(),
    }),
  ),
  matches: arr(XlsSummary),
});

const TxParams = obj({
  hash: str({ pattern: "^[0-9A-Fa-f]{64}$", description: "Transaction hash (64 hex)" }),
  network: opt(oneOf(NETWORKS, { description: "Ask only this network; default: all five at once" })),
});

const DefsParams = obj({
  network: opt(oneOf(NETWORKS, { description: "Default xrpl:mainnet" })),
  compare: opt(oneOf(NETWORKS, { description: "Also read this network and list what only one of them has, e.g. xahau:mainnet" })),
  name: opt(str({ description: "Look up one name (case-insensitive) among transaction types, ledger entry types, fields and amendments; without an exact match, the names that contain it" })),
  kinds: opt(arr(oneOf(KINDS), { minItems: 1, description: "Which lists to show; default all but fields, which are counted; with compare, what differs in every list" })),
});
const DefsOutput = obj({
  nodes: arr(NodeOut),
  diff: nullable(arr(DiffOut), { description: "Without amendments when either node's are unknown" }),
  matches: arr(obj({ network: oneOf(NETWORKS), kind: oneOf(KINDS), name: str(), detail: str() })),
});

const SourceParams = obj({
  type: opt(str({ description: "Transaction type name, e.g. AMMCreate, Remit, SetHook; omit to list every type" })),
  platform: opt(oneOf(["xrpl", "xahau"], { description: "xrpl: XRPLF/xrpld (default); xahau: Xahau/xahaud" })),
  ref: opt(str({ description: "Release tag or commit; default the build version the platform's mainnet node reports" })),
});
const SourceOutput = obj({
  repo: str(),
  ref: str(),
  refSource: str({ description: "Where ref comes from; says so when it is not the release the node runs" }),
  macro: str(),
  entry: nullable(
    obj({
      name: str(),
      tag: str(),
      code: int(),
      line: int(),
      doc: nullable(str()),
      amendment: nullable(str()),
      include: nullable(str({ description: "The transactor's header; null when the macro does not tell which file implements the type" })),
      permalink: str(),
      files: arr(str()),
      unchecked: arr(str({ description: "Repo paths whose check got no answer (not a 404): present or absent is unknown" })),
    }),
  ),
  types: arr(obj({ name: str(), code: int(), line: int() })),
});

const text = (t: string) => [{ type: "text" as const, text: t }];

export default function evidence(pi: ExtensionAPI) {
  pi.registerTool({
    name: "xrpl_xls",
    label: "XLS standards",
    description:
      "XRPL Standards (XLS) from github.com/XRPLF/XRPL-Standards pinned to the commit its master branch had when this session first read it (readAt; not re-read later in the session): list or search specs (number, title, status, category), or read one with a permalink and a line-anchored permalink for the lines returned. Cite the permalink for any claim taken from a spec.",
    promptSnippet: "XLS standards: list, search and read specs with commit permalinks",
    promptGuidelines: [
      "Cite an XLS claim with the permalink xrpl_xls returns (blob/<commit>/…#L…); a spec's status Draft or Stagnant means it may not be on any network: check xrpl_definitions before saying it is.",
    ],
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: XlsParams,
    outputSchema: outputSchema(XlsOutput),
    async execute(_id, params: Static<typeof XlsParams>, signal) {
      const repo = await xlsRepo({ signal });
      const summary = (s: Xls): Static<typeof XlsSummary> => ({
        number: s.number,
        title: s.title,
        status: s.status,
        category: s.category,
        description: s.description,
        permalink: blobUrl({ commit: repo.commit, path: s.path }),
      });
      const tree = `https://github.com/${XLS_REPO}/tree/${repo.commit} (master as read at ${repo.readAt} in this session)`;
      const pinned = { repo: XLS_REPO, commit: repo.commit, readAt: repo.readAt };
      if (params.xls !== undefined) {
        const spec = findXls({ repo, id: params.xls });
        if (!spec) {
          const near = searchXls({ repo, query: params.xls.replace(/^xls[-\s]?/i, "") }).slice(0, 10);
          const lines = [`No XLS ${params.xls} in ${tree}.`, ...near.map((s) => `- XLS-${s.number} ${s.title}`)];
          return { content: text(lines.join("\n")), details: undefined, structuredContent: { ...pinned, spec: null, matches: near.map(summary) } satisfies Static<typeof XlsOutput> };
        }
        const part = excerpt({ content: spec.content, fromLine: params.fromLine, maxChars: params.maxChars });
        const permalink = blobUrl({ commit: repo.commit, path: spec.path });
        const linesPermalink = linesUrl({ commit: repo.commit, path: spec.path, from: part.fromLine, to: part.toLine });
        const subs = repo.specs.filter((s) => s.number.startsWith(`${spec.number}.`));
        const head = [
          `XLS-${spec.number}: ${spec.title}`,
          `status ${spec.status ?? "?"} · category ${spec.category ?? "?"}${spec.header.implementation ? ` · implementation ${spec.header.implementation}` : ""}`,
          `permalink ${permalink} (master as read at ${repo.readAt} in this session)`,
          `lines ${part.fromLine}-${part.toLine} of ${part.totalLines}: ${linesPermalink}${part.nextLine ? ` (continue with fromLine ${part.nextLine})` : ""}`,
          ...(subs.length ? [`amendments to this spec: ${subs.map((s) => `XLS-${s.number} ${s.title} (${s.status ?? "?"})`).join("; ")}`] : []),
          `sections: ${part.toc.filter((h) => h.level <= 2).map((h) => `${h.heading} (L${h.line})`).join(" · ")}`,
          "",
        ];
        return {
          content: text(`${head.join("\n")}${part.text}`),
          details: undefined,
          structuredContent: {
            ...pinned,
            spec: {
              number: spec.number,
              title: spec.title,
              status: spec.status,
              category: spec.category,
              description: spec.description,
              header: spec.header,
              path: spec.path,
              permalink,
              raw: rawUrl({ commit: repo.commit, path: spec.path }),
              fromLine: part.fromLine,
              toLine: part.toLine,
              totalLines: part.totalLines,
              nextLine: part.nextLine,
              linesPermalink,
              toc: part.toc.map((h) => ({ ...h, permalink: linesUrl({ commit: repo.commit, path: spec.path, from: h.line, to: h.line }) })),
              text: part.text,
            },
            matches: subs.map(summary),
          } satisfies Static<typeof XlsOutput>,
        };
      }
      const matches = searchXls({ repo, query: params.query, status: params.status, category: params.category });
      const filters = [params.query && `"${params.query}"`, params.status, params.category].filter(Boolean).join(", ");
      const lines = [
        `${matches.length} XLS spec${matches.length === 1 ? "" : "s"}${filters ? ` matching ${filters}` : ""} at ${tree}`,
        ...matches.map((s) => `XLS-${s.number.padEnd(5)} ${(s.status ?? "?").padEnd(10)} ${(s.category ?? "?").padEnd(10)} ${s.title}`),
      ];
      return { content: text(lines.join("\n")), details: undefined, structuredContent: { ...pinned, spec: null, matches: matches.map(summary) } satisfies Static<typeof XlsOutput> };
    },
  });

  pi.registerTool({
    name: "xrpl_tx",
    label: "Transaction lookup",
    description:
      "What happened in a transaction, looked up by its hash on the XRPL (mainnet, testnet, devnet) and Xahau (mainnet, testnet), or one given network: type, result, validated ledger index and hash, close time, fields, delivered_amount, explorer link and the node that answered. A result is final only when validated.",
    promptSnippet: "Look up a transaction hash on XRPL / Xahau networks with ledger index and explorer link",
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: TxParams,
    outputSchema: outputSchema(TxOutput),
    async execute(_id, params: Static<typeof TxParams>, signal) {
      const result = await lookupTx({ hash: params.hash, networks: params.network ? [params.network] : undefined, fetcher: abortable(signal), signal });
      const parts = result.found.map(formatTx);
      if (result.notFound.length) parts.push(`not found on: ${result.notFound.join(", ")} (nodes keep limited history; not found is not proof it never existed)`);
      for (const e of result.errors) parts.push(`${e.network}: could not ask (${e.error})`);
      return { content: text(parts.join("\n\n") || "No answer."), details: undefined, structuredContent: structuredContent(result satisfies Static<typeof TxOutput>) };
    },
  });

  pi.registerTool({
    name: "xrpl_definitions",
    label: "Network definitions",
    description:
      "A live node's server_definitions (transaction types, ledger entry types, fields) and amendments (feature) for one XRPL or Xahau network, with build version and the validated ledger it was read at. Pass `name` to check whether something exists there, or `compare` to list what only one of two networks has.",
    promptSnippet: "Live transaction types, ledger entries, fields and amendments of a network; XRPL vs Xahau diff",
    promptGuidelines: [
      "Before saying a transaction type, field, ledger entry or amendment exists (or is enabled) on a network, check it with xrpl_definitions and cite the node URL and validated ledger index it reports.",
      "Before saying that no network has a feature yet, ask xrpl:devnet too: amendments run there first, while mainnet and testnet have them off.",
      "A type in server_definitions is only known to the node's code (Xahau lists AMMCreate); it is usable only when its amendment is enabled: check the amendments list too.",
      "Retired amendments (Escrow, Checks, MultiSign, ...) are always on in the code, though a node on a reset ledger calls them not enabled: xrpl_definitions reports them enabled (retired), or says unknown when it could not read the retired list.",
    ],
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    parameters: DefsParams,
    outputSchema: outputSchema(DefsOutput),
    async execute(_id, params: Static<typeof DefsParams>, signal) {
      const networks = [params.network ?? "xrpl:mainnet", ...(params.compare && params.compare !== (params.network ?? "xrpl:mainnet") ? [params.compare] : [])];
      const nodes = await Promise.all(networks.map((network) => readDefinitions({ network, fetcher: abortable(signal) })));
      const matches = params.name ? nodes.flatMap((d) => findName({ defs: d, name: params.name! }).map((m) => ({ network: d.network, ...m }))) : [];
      const diff = nodes.length === 2 ? diffDefinitions({ a: nodes[0]!, b: nodes[1]!, kinds: params.kinds }) : null;
      return {
        content: text(formatDefinitions({ nodes, diff, name: params.name, matches, kinds: params.kinds })),
        details: undefined,
        structuredContent: { nodes, diff, matches } satisfies Static<typeof DefsOutput>,
      };
    },
  });

  pi.registerTool({
    name: "xrpl_source",
    label: "Transactor source",
    description:
      "Permalinks into the node source for a transaction type: its TRANSACTION entry in transactions.macro (code, gating amendment when declared) and its transactor files, in XRPLF/xrpld or Xahau/xahaud at the release the mainnet node runs, or the latest one, saying so, when its build has none (or a given tag/commit). Omit `type` to list every type at that release.",
    promptSnippet: "Source permalinks (xrpld / xahaud) for a transaction type at the running release",
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    exposure: "deferred",
    parameters: SourceParams,
    outputSchema: outputSchema(SourceOutput),
    async execute(_id, params: Static<typeof SourceParams>, signal) {
      const platform: Platform = params.platform ?? "xrpl";
      const { ref, refSource } = params.ref ? { ref: params.ref, refSource: "given" } : await runningRelease({ platform, fetcher: abortable(signal) });
      const macro = await readMacro({ platform, ref, signal });
      const head = `${macro.repo} @ ${ref} (${refSource})\n${macro.macro}`;
      if (!params.type) {
        const types = macro.entries.map((e) => ({ name: e.name, code: e.code, line: e.line }));
        return {
          content: text(`${head}\n${types.length} transaction types:\n${types.map((t) => `${String(t.code).padStart(3)} ${t.name} (L${t.line})`).join("\n")}`),
          details: undefined,
          structuredContent: { repo: macro.repo, ref, refSource, macro: macro.macro, entry: null, types } satisfies Static<typeof SourceOutput>,
        };
      }
      const entry = macro.entries.find((e) => e.name.toLowerCase() === params.type!.trim().toLowerCase());
      if (!entry) {
        return {
          content: text(`${head}\n${params.type} is not a TRANSACTION in this file at ${ref}. Types: ${macro.entries.map((e) => e.name).join(", ")}`),
          details: undefined,
          structuredContent: { repo: macro.repo, ref, refSource, macro: macro.macro, entry: null, types: [] } satisfies Static<typeof SourceOutput>,
        };
      }
      const permalink = `${macro.macro}#L${entry.line}`;
      const header = await transactorHeader({ platform, ref, entry, signal });
      const { files, unchecked } = header.include !== null
        ? await existingFiles({ platform, ref, paths: implementationPaths(header.include), signal })
        : { files: [], unchecked: header.unread ? [header.unread] : [] };
      const { include } = header;
      return {
        content: text([head, formatEntry({ entry, permalink, include, files, unchecked })].join("\n")),
        details: undefined,
        structuredContent: {
          repo: macro.repo,
          ref,
          refSource,
          macro: macro.macro,
          entry: { ...entry, include, permalink, files, unchecked },
          types: [],
        } satisfies Static<typeof SourceOutput>,
      };
    },
  });
}

function formatEntry({
  entry,
  permalink,
  include,
  files,
  unchecked,
}: {
  entry: MacroEntry;
  permalink: string;
  include: string | null;
  files: string[];
  unchecked: string[];
}): string {
  return [
    `${entry.name}  ${entry.tag} = ${entry.code}`,
    ...(entry.doc ? [`doc: ${entry.doc}`] : []),
    ...(entry.amendment ? [`gated by amendment: ${entry.amendment}`] : []),
    `declared: ${permalink}`,
    ...(include
      ? files.length
        ? files.map((f) => `transactor: ${f}`)
        : [`transactor: ${include}, by the macro; ${unchecked.length ? "its files could not all be checked" : "no file was found for it at this release"}.`]
      : unchecked.length
        ? [`transactor: unknown; the macro includes no header for ${entry.name}, and the one in force there could not be read. Search the repo for the class before naming a file.`]
        : [`transactor: unknown; the macro includes no header for ${entry.name}, and the one in force there was not found to declare it. Search the repo for the class before naming a file.`]),
    ...unchecked.map((path) => `could not be read (not proof it is absent): ${path}`),
  ].join("\n");
}

function formatDefinitions({
  nodes,
  diff,
  name,
  matches,
  kinds,
}: {
  nodes: NodeDefinitions[];
  diff: ReturnType<typeof diffDefinitions> | null;
  name?: string;
  matches: { network: string; kind: Kind; name: string; detail: string }[];
  kinds?: readonly Kind[];
}): string {
  const out: string[] = nodes.flatMap((d) => [
    `source: ${sourceLine(d)}`,
    ...(d.amendments && (kinds ?? KINDS).includes("amendments") ? [d.retiredSource ? `retired amendments: ${d.retiredSource}${d.retiredNote ? ` (${d.retiredNote})` : ""}` : `retired amendments: unknown, ${d.retiredError}`] : []),
  ]);
  const label: Record<Kind, string> = { transactionTypes: "transaction types", ledgerEntryTypes: "ledger entry types", fields: "fields", amendments: "enabled amendments" };
  if (name) {
    for (const d of nodes) {
      const hits = matches.filter((m) => m.network === d.network);
      const exact = hits.some((m) => m.name.toLowerCase() === name.trim().toLowerCase());
      if (!exact) out.push(`${d.network}: no transaction type, ledger entry type${d.amendments ? ", field or amendment" : " or field"} named ${name}${hits.length ? `; ${hits.length} contain it:` : ""}`);
      for (const m of hits) out.push(`${d.network}: ${m.name} is in ${label[m.kind].replace("enabled ", "")} (${m.detail})`);
      if (!d.amendments) out.push(`${d.network}: whether ${name} is an amendment is unknown, the node did not answer feature`);
    }
    return out.join("\n");
  }
  if (diff) {
    const [a, b] = nodes as [NodeDefinitions, NodeDefinitions];
    for (const d of diff) {
      out.push(
        `\n${label[d.kind]}: ${d.both} in both`,
        `only ${a.network} (${d.onlyA.length}): ${d.onlyA.join(", ") || "-"}`,
        `only ${b.network} (${d.onlyB.length}): ${d.onlyB.join(", ") || "-"}`,
      );
    }
    const silent = nodes.filter((n) => !n.amendments).map((n) => n.network);
    const unread = nodes.filter((n) => n.amendments && !n.retiredSource).map((n) => n.network);
    if ((kinds ?? KINDS).includes("amendments")) {
      if (silent.length) out.push(`\n${label.amendments}: not compared, ${silent.join(" and ")} did not answer feature`);
      else if (unread.length) out.push(`\n${label.amendments}: not compared, the retired list of ${unread.join(" and ")} could not be read, and a retired one looks not enabled`);
    }
    return out.join("\n");
  }
  const d = nodes[0]!;
  const shown = kinds ?? KINDS.filter((k) => k !== "fields");
  for (const kind of KINDS) {
    const names = namesOf({ defs: d, kind });
    if (!names) out.push(`\n${label[kind]}: unknown, the node did not answer feature`);
    else if (!shown.includes(kind)) out.push(`${label[kind]}: ${names.length}`);
    else if (kind === "transactionTypes") out.push(`\n${label[kind]} (${names.length}): ${names.map((n) => `${n} ${d.transactionTypes[n]}`).join(", ")}`);
    else if (kind === "fields") out.push(`\n${label[kind]} (${names.length}): ${d.fields.map((f) => `${f.name}:${f.type}`).join(", ")}`);
    else if (kind === "amendments" && d.amendments) {
      const off = d.amendments.filter((x) => !x.enabled).map((x) => x.name);
      const retired = d.amendments.filter((x) => x.retired).map((x) => x.name);
      out.push(
        `\n${label[kind]} (${names.length}): ${d.amendments.filter((x) => x.enabled && !x.retired).map((x) => x.name).join(", ")}`,
        ...(retired.length ? [`of these retired, always on in the code (${retired.length}): ${retired.join(", ")}`] : []),
        d.retiredSource ? `known but not enabled (${off.length}): ${off.join(", ") || "-"}` : `${UNKNOWN_OFF} (${off.length}): ${off.join(", ") || "-"}`,
      );
    } else out.push(`\n${label[kind]} (${names.length}): ${names.join(", ")}`);
  }
  return out.join("\n");
}
