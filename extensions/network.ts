import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { arr, bool, int, lit, nullable, num, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-schema";
import { outputSchema, XRPLER } from "./namespace.ts";
import { MAJORITY_DAYS, type NetworkReport, quorum, readNetworkReport } from "./network/amendments.ts";
import { NETWORK_LABEL } from "./network/render.ts";
import { currentNetwork } from "./wallet/current.ts";
import { isXahau, MAIN_NETWORKS, type MainNetwork } from "./wallet/ledger.ts";

const Params = obj({
  network: opt(oneOf(MAIN_NETWORKS, { description: "Default: the mainnet of the user's current network (XRPL or Xahau)" })),
});

const Ledger = obj({ ledgerIndex: int(), hash: str(), rpc: str() });
const Sources = obj({
  ledger: str({ description: "Where enabled amendments, majorities and the negative UNL were read: on-ledger objects" }),
  unl: arr(obj({ site: str(), sequence: nullable(int()), expires: nullable(str()), error: nullable(str()) })),
  votes: union(
    [
      obj({ status: lit("read"), source: str(), votingLedger: int({ description: "The newest ledger whose validations carried the votes: the one before a flag ledger" }) }),
      obj({ status: lit("failed"), source: str(), error: str() }),
    ],
    { description: "Per-validator votes: data.xrpl.org's Validator History Service, a third party; not on ledger" },
  ),
  activationsError: nullable(str({ description: "Xahau: why older activation dates could not be read from the ledger; null when nothing failed" })),
});
const AmendmentsOutput = obj({
  network: str(),
  ledger: Ledger,
  threshold: nullable(obj({ needed: int({ description: "Yes votes from UNL validators needed for a majority" }), of: int({ description: "UNL validators not on the negative UNL" }) }), { description: "null when no validator list could be read" }),
  majorityDays: int({ description: "How long a majority must hold before the amendment activates" }),
  votesSeen: nullable(int({ description: "UNL validators not on the negative UNL that the vote source has seen voting yes for anything" })),
  enabled: arr(
    obj({
      id: str(),
      name: str(),
      enabledAt: nullable(obj({ date: str(), ledgerIndex: int(), tx: str({ description: "The EnableAmendment transaction" }) }), {
        description: "On the XRPL as data.xrpl.org records it, on Xahau read back from the ledger for the latest ones only; null: unknown",
      }),
    }),
  ),
  pending: arr(
    obj({
      id: str(),
      name: str(),
      minVersion: nullable(str({ description: "Oldest xrpld release that supports it, per data.xrpl.org; servers older than it are amendment-blocked once it activates" }), {
        description: "XRPL mainnet only; null: unknown",
      }),
      votes: nullable(obj({ yes: int(), voters: arr(str({ description: "Master keys of UNL validators voting yes" })) }), { description: "null when the votes could not be read" }),
      majority: nullable(obj({ since: str(), activates: str({ description: "If the majority holds" }) }), { description: "null: no majority" }),
    }),
  ),
  negativeUnl: obj({ disabled: arr(str()), toDisable: nullable(str()), toReEnable: nullable(str()) }),
  sources: Sources,
});
const ValidatorsOutput = obj({
  network: str(),
  ledger: Ledger,
  count: int(),
  quorum: int({ description: "Validations that make a ledger final: 80% of the validators not on the negative UNL, rounded up, at least 60% of all" }),
  threshold: obj({ needed: int(), of: int() }, { description: "Yes votes an amendment needs; not the quorum" }),
  validators: arr(
    obj({
      master: str(),
      signing: str(),
      domain: nullable(str({ description: "As declared in the validator's manifest, not verified here" })),
      lists: arr(str()),
      negativeUnl: bool(),
      agreement24hPercent: nullable(num({ description: "0-100" })),
      serverVersion: nullable(str()),
      votesFor: nullable(arr(str({ description: "Amendments not enabled yet that this validator votes yes for; not counted while negativeUnl is true" }))),
    }),
  ),
  sources: Sources,
});

/** On Xahau the user means Xahau's mainnet; anywhere else, the XRPL's. */
function defaultNetwork(): MainNetwork {
  return isXahau(currentNetwork()) ? "xahau:mainnet" : "xrpl:mainnet";
}

export default function network(pi: ExtensionAPI) {
  pi.registerTool({
    name: "xrpl_amendments",
    label: "XRPL amendments",
    description:
      "Which amendments are enabled (and when: on the XRPL all of them, on Xahau the latest), close to passing or still being voted on, and which xrpld version must run by when, on the XRPL or Xahau mainnet. Enabled ones and majorities (with activation time) come from the Amendments ledger object, with the negative UNL; yes votes are counted per amendment among the default UNL validators (vl.ripple.com + unl.xrplf.org, or vl.xahau.org; list signatures verified) against the 80% threshold. Votes, and on the XRPL activation dates and minimum versions, come from data.xrpl.org's Validator History Service.",
    promptSnippet: "XRPL / Xahau mainnet amendment status, majorities and UNL votes",
    promptGuidelines: ["Cite xrpl_amendments numbers with their source and ledger index; vote counts come from a third party (data.xrpl.org), the rest from the ledger."],
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    exposure: "deferred",
    parameters: Params,
    outputSchema: outputSchema(AmendmentsOutput),
    async execute(_id, params: Static<typeof Params>, signal) {
      const report = await readNetworkReport({ network: params.network ?? defaultNetwork(), signal });
      return { content: [{ type: "text" as const, text: formatAmendments(report) }], details: undefined, structuredContent: amendmentsOutput(report) };
    },
  });

  pi.registerTool({
    name: "xrpl_validators",
    label: "XRPL validators",
    description:
      "The default UNL of the XRPL or Xahau mainnet, decoded from the signed published lists: each validator's master and signing keys, manifest domain, which lists carry it, negative-UNL status, 24h agreement and version, and the pending amendments it votes for.",
    promptSnippet: "XRPL / Xahau mainnet default UNL validators and what each votes for",
    namespace: XRPLER,
    annotations: { readOnlyHint: true, openWorldHint: true },
    exposure: "deferred",
    parameters: Params,
    outputSchema: outputSchema(ValidatorsOutput),
    async execute(_id, params: Static<typeof Params>, signal) {
      const report = await readNetworkReport({ network: params.network ?? defaultNetwork(), unlRequired: true, dates: false, signal });
      return { content: [{ type: "text" as const, text: formatValidators(report) }], details: undefined, structuredContent: validatorsOutput(report) };
    },
  });
}

function sources(report: NetworkReport): Static<typeof Sources> {
  const { votes, ledger } = report;
  return {
    ledger: `ledger_entry Amendments and NegativeUNL at validated ledger ${ledger.ledgerIndex} (${ledger.hash}) via ${ledger.rpc}`,
    unl: report.unl.lists.map((list) =>
      list.ok
        ? { site: list.site, sequence: list.sequence, expires: list.expires.toISOString(), error: null }
        : { site: list.site, sequence: null, expires: null, error: list.error },
    ),
    votes:
      votes.status === "read"
        ? { status: "read", source: votes.source, votingLedger: votes.votingLedger }
        : { status: "failed", source: votes.source, error: votes.error },
    activationsError: ledger.activations?.error ?? null,
  };
}

function sourceLines(report: NetworkReport): string[] {
  const { votes, ledger } = report;
  return [
    "Sources:",
    `- On ledger: Amendments and NegativeUNL objects at validated ledger ${ledger.ledgerIndex} (hash ${ledger.hash}) via ${ledger.rpc}`,
    ...report.unl.lists.map((list) =>
      list.ok
        ? `- UNL: ${list.site} sequence ${list.sequence}, expires ${list.expires.toISOString()}, ${list.validators.length} validators; publisher ${list.publisher} and every manifest signature verified`
        : `- UNL: ${list.site} could not be read: ${list.error}`,
    ),
    votes.status === "failed"
      ? `- Votes: ${votes.source} failed (${votes.error}); yes counts unknown`
      : `- Votes (third party, not on ledger): ${votes.source}, from validations of ledger ${votes.votingLedger} (before flag ledger ${votes.votingLedger + 1}); ${report.votesSeen} of ${report.threshold?.of} UNL validators off the negative UNL seen voting`,
  ];
}

const YEAR_MS = 365 * 86_400_000;

export function formatAmendments(report: NetworkReport, now = new Date()): string {
  const { negativeUnl } = report.ledger;
  const size = report.threshold ? `${report.threshold.needed} of ${report.threshold.of}` : "how many is unknown, as no validator list could be read";
  const lines = [
    `${NETWORK_LABEL[report.network]} amendments at validated ledger ${report.ledger.ledgerIndex}.`,
    `A majority is more than 80% of UNL validators not on the negative UNL: ${size}; it must hold ${MAJORITY_DAYS[report.network]} days to activate.`,
    "",
    "Pending (not enabled):",
    ...(report.pending.length
      ? report.pending.map((p) => {
          const yes = p.voters === undefined || !report.threshold ? "yes votes unknown" : `${p.voters.length}/${report.threshold.of} UNL yes (needs ${report.threshold.needed})`;
          const majority = p.majority ? `; majority since ${p.majority.since.toISOString()}, activates ${p.majority.activates.toISOString()} if it holds` : "; no majority";
          const version = p.minVersion ? `; needs xrpld ${p.minVersion} or newer${p.majority ? ` by ${p.majority.activates.toISOString()}` : ""} (data.xrpl.org)` : "";
          return `- ${p.name}: ${yes}${majority}${version} (${p.id})`;
        })
      : ["- none"]),
    ...recentLines(report, now),
    "",
    `Negative UNL: ${negativeUnl.disabled.length ? negativeUnl.disabled.join(", ") : "empty"}${negativeUnl.toDisable ? `; to disable ${negativeUnl.toDisable}` : ""}${negativeUnl.toReEnable ? `; to re-enable ${negativeUnl.toReEnable}` : ""}`,
    `Enabled (${report.enabled.length}): ${report.enabled.map((a) => a.name).join(", ")}`,
    "",
    ...sourceLines(report),
  ];
  return lines.join("\n");
}

function ledgerQuorum(report: NetworkReport): number {
  const disabled = new Set(report.ledger.negativeUnl.disabled);
  return quorum({ unlSize: report.unl.validators.length, disabled: report.unl.validators.filter((v) => disabled.has(v.master)).length });
}

function formatValidators(report: NetworkReport): string {
  const disabled = new Set(report.ledger.negativeUnl.disabled);
  const info = report.votes.status === "read" ? report.votes.validators : undefined;
  const rows = report.unl.validators.map((v) => {
    const details = info?.get(v.master);
    const facts = [
      `lists ${v.sites.map((s) => new URL(s).host).join("+")}`,
      details?.agreement24hPercent === undefined ? undefined : `24h agreement ${details.agreement24hPercent.toFixed(2)}%`,
      details?.serverVersion ? `version ${details.serverVersion}` : undefined,
      disabled.has(v.master) ? "ON THE NEGATIVE UNL" : undefined,
      report.votesFor ? `votes yes${disabled.has(v.master) ? " (not counted)" : ""}: ${report.votesFor.get(v.master)?.join(", ") || "none seen"}` : undefined,
    ].filter(Boolean);
    return `- ${v.domain ?? "(no domain)"} ${v.master} (signing ${v.signing}): ${facts.join("; ")}`;
  });
  return [
    `${NETWORK_LABEL[report.network]} default UNL: ${report.unl.validators.length} validators. A ledger is final when ${ledgerQuorum(report)} of them validate it (the quorum); an amendment needs ${report.threshold!.needed} yes votes. Domains are as declared in each manifest.`,
    ...rows,
    "",
    ...sourceLines(report),
  ].join("\n");
}

function recentLines(report: NetworkReport, now: Date): string[] {
  const { activations } = report.ledger;
  if (activations?.error && !activations.found.size) return ["", `When each amendment was enabled is unknown: ${activations.error}.`];
  if (!activations && report.network !== "xrpl:mainnet") return [];
  if (!activations && report.votes.status === "failed") return ["", "When each amendment was enabled is unknown: the vote source could not be read."];
  const recent = report.enabled
    .flatMap((a) => (a.enabledAt && now.getTime() - a.enabledAt.date.getTime() <= YEAR_MS ? [{ name: a.name, at: a.enabledAt }] : []))
    .sort((a, b) => b.at.date.getTime() - a.at.date.getTime());
  return [
    "",
    activations
      ? `Latest activations (${recent.length}; read back from the ledger's own Amendments object, older ones left out):`
      : `Enabled in the last 365 days (${recent.length}; date, ledger and EnableAmendment tx per ${report.votes.source}):`,
    ...(recent.length ? recent.map(({ name, at }) => `- ${at.date.toISOString().slice(0, 10)} ${name}: ledger ${at.ledgerIndex}, tx ${at.tx}`) : ["- none"]),
    ...(activations?.error ? [`Older ones could not be read: ${activations.error}.`] : []),
  ];
}

function amendmentsOutput(report: NetworkReport): Static<typeof AmendmentsOutput> {
  const { negativeUnl } = report.ledger;
  return {
    network: report.network,
    ledger: { ledgerIndex: report.ledger.ledgerIndex, hash: report.ledger.hash, rpc: report.ledger.rpc },
    threshold: report.threshold ?? null,
    majorityDays: MAJORITY_DAYS[report.network],
    votesSeen: report.votesSeen ?? null,
    enabled: report.enabled.map(({ id, name, enabledAt: at }) => ({ id, name, enabledAt: at ? { date: at.date.toISOString(), ledgerIndex: at.ledgerIndex, tx: at.tx } : null })),
    pending: report.pending.map((p) => ({
      id: p.id,
      name: p.name,
      minVersion: p.minVersion ?? null,
      votes: p.voters ? { yes: p.voters.length, voters: p.voters } : null,
      majority: p.majority ? { since: p.majority.since.toISOString(), activates: p.majority.activates.toISOString() } : null,
    })),
    negativeUnl: { disabled: negativeUnl.disabled, toDisable: negativeUnl.toDisable ?? null, toReEnable: negativeUnl.toReEnable ?? null },
    sources: sources(report),
  };
}

function validatorsOutput(report: NetworkReport): Static<typeof ValidatorsOutput> {
  const disabled = new Set(report.ledger.negativeUnl.disabled);
  const info = report.votes.status === "read" ? report.votes.validators : undefined;
  return {
    network: report.network,
    ledger: { ledgerIndex: report.ledger.ledgerIndex, hash: report.ledger.hash, rpc: report.ledger.rpc },
    count: report.unl.validators.length,
    quorum: ledgerQuorum(report),
    threshold: report.threshold!,
    validators: report.unl.validators.map((v) => ({
      master: v.master,
      signing: v.signing,
      domain: v.domain ?? null,
      lists: v.sites,
      negativeUnl: disabled.has(v.master),
      agreement24hPercent: info?.get(v.master)?.agreement24hPercent ?? null,
      serverVersion: info?.get(v.master)?.serverVersion ?? null,
      votesFor: report.votesFor?.get(v.master) ?? null,
    })),
    sources: sources(report),
  };
}
