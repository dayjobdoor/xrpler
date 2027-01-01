import { obj, opt, str } from "@earendil-works/pi-schema";
import { networkParam, type ReadTool, readTool } from "../tool.ts";
import { groupDigits, shorten } from "../text.ts";
import { type AccountView, AccountViewSchema, BLACK_HOLES, readAccountView } from "./account.ts";
import type { HookView } from "./hooks.ts";

/** What the flags that change how others deal with the account mean; the rest are listed by name. */
const MEANINGS: Record<string, string> = {
  requireDestinationTag: "payments to it must carry a destination tag",
  depositAuth: "it accepts payments only from senders it preauthorized",
  globalFreeze: "every token it issues is frozen",
  noFreeze: "it gave up freezing its tokens, for good",
  allowTrustLineClawback: "it can claw back the tokens it issues",
  disableMasterKey: "its master key cannot sign",
  defaultRipple: "its tokens can move between holders (an issuer needs this)",
  requireAuthorization: "holders need its approval to hold its tokens",
  disallowIncomingXRP: "asks not to be sent XRP (not enforced)",
};

const SHOWN = 5;
const day = (iso: string): string => iso.replace("T", " ").replace(/:\d\d(\.\d+)?Z$/, "Z");
/** "+3 more" when a list was cut for the text; structured has all of it. */
const more = (total: number, shown = SHOWN): string[] => (total > shown ? [`  … ${total - shown} more`] : []);
const assetText = (asset: string): string => asset.replace(/\.(r[1-9A-HJ-NP-Za-km-z]{24,34})$/, (_, issuer: string) => `.${shorten(issuer)}`).replace(/^NFT:(\w+)$/, (_, id: string) => `NFT ${shorten(id)}`);
const amount = (text: string): string => groupDigits(assetText(text));

function hookLine(hook: HookView, native: string): string {
  const fires = hook.firesOn
    ? hook.firesOn.incoming.on.join(",") === hook.firesOn.outgoing.on.join(",")
      ? `fires on ${typeList(hook.firesOn.incoming)}`
      : `fires on incoming ${typeList(hook.firesOn.incoming)}; outgoing ${typeList(hook.firesOn.outgoing)}`
    : `HookOn ${hook.hookOnIncoming}${hook.hookOnOutgoing === hook.hookOnIncoming ? "" : ` / ${hook.hookOnOutgoing}`} (types not decoded)`;
  const emits = hook.canEmit ? `; may emit ${typeList(hook.canEmit)}` : "";
  const params = hook.parameters.length
    ? `; parameters ${hook.parameters
        .slice(0, 3)
        .map((p) => `${JSON.stringify(p.name)}=${JSON.stringify(p.value)}`)
        .join(", ")}${hook.parameters.length > 3 ? ` +${hook.parameters.length - 3}` : ""}`
    : "";
  const fee = hook.fee === null ? "" : `; fee ${hook.fee} ${native}`;
  const uses = hook.references === null ? "" : `; definition used ${hook.references}×`;
  return `- ${shorten(hook.hash)} namespace ${/^0+$/.test(hook.namespace) ? "0" : shorten(hook.namespace)}: ${fires}${emits}${params}${fee}${uses}`;
}

/** The shorter side of a type set. */
function typeList({ on, off }: { on: string[]; off: string[] }): string {
  if (!on.length) return "no type";
  if (!off.length) return "any type";
  const [list, prefix] = on.length <= off.length ? [on, ""] : [off, "any type except "];
  return `${prefix}${list.length > 10 ? `${list.slice(0, 10).join(", ")}, … ${list.length - 10} more` : list.join(", ")}`;
}

export function formatAccount(view: AccountView): string {
  const n = view.native;
  const lines = [`${view.account} on ${view.network}, validated ledger ${view.ledgerIndex} (closed ${view.closeTime}) via ${view.rpc}.`];
  if (!view.exists) {
    lines.push(
      `It does not exist: never funded, or deleted.${view.baseReserve === null ? "" : ` A payment of at least ${view.baseReserve} ${n} (the base reserve) creates it; that much stays locked.`}`,
    );
    if (view.failed.length) lines.push(`Not read: ${view.failed.join("; ")}.`);
    return lines.join("\n");
  }
  const r = view.reserve;
  lines.push(
    `Balance ${groupDigits(view.balance!)} ${n}.${r ? ` Reserve locked ${r.locked} ${n} (${view.baseReserve} base + ${r.ownerCount} objects × ${r.perObject}); ${view.pseudo ? `the rest is the ${view.pseudo.kind}'s, no one can spend it` : `spendable ${groupDigits(r.spendable)} ${n}`}.` : " Reserve unknown."}`,
  );
  const signers = view.signerList;
  const keys = [
    BLACK_HOLES.includes(view.account) ? "it is a black hole address, no one has its key" : view.masterKeyDisabled ? "master key disabled" : signers ? "the master key can also sign" : "master key enabled",
    ...(view.regularKey ? [`regular key ${view.regularKey}${BLACK_HOLES.includes(view.regularKey) ? " (a black hole, no one has its key)" : signers || !view.masterKeyDisabled ? " also signs" : ""}`] : []),
    ...(signers
      ? [
          `signer list: quorum ${signers.quorum} of ${signers.signers.reduce((sum, s) => sum + s.weight, 0)} weight over ${signers.signers.length} signers (${signers.signers
            .slice(0, SHOWN)
            .map((s) => `${shorten(s.account)}×${s.weight}`)
            .join(", ")}${signers.signers.length > SHOWN ? ", …" : ""})`,
        ]
      : []),
  ];
  lines.push(`Control: ${view.control}${view.pseudo ? ` of ${view.pseudo.kind} ${view.pseudo.id}` : ""}; ${keys.join("; ")}.`);
  if (view.control === "blackholed")
    lines.push(
      view.controlUnconfirmed
        ? `No key can sign for it, but the blackhole is unconfirmed: ${view.controlUnconfirmed}, so a delegate it granted may be missed.`
        : `No key can sign for it and no delegate or hook acts for it: nobody can change its settings or send from it.${r?.ownerCount === 0 ? "" : " Offers, checks, escrows and channels it left open can still be used by others."}`,
    );
  if (view.control === "no key, but delegates") lines.push("No key can sign for it, but accounts it delegated to can still send the transactions it permitted.");
  if (view.control === "no key, but hooks") lines.push("No key can sign for it, but its hooks can emit transactions (see Hooks).");
  if (view.flags === null) lines.push("Flags: the node did not list them.");
  else {
    lines.push(`Flags on: ${view.flags.join(", ") || "none"}.`);
    for (const flag of view.flags) if (MEANINGS[flag] && flag !== "disableMasterKey") lines.push(`- ${flag}: ${MEANINGS[flag]}.`);
  }
  if (view.transferFeePercent) lines.push(`Transfer fee ${view.transferFeePercent}%: it keeps that share when its tokens move between holders.`);
  const d = view.domain;
  if (d) {
    const said =
      d.status === "confirmed"
        ? `confirmed: ${d.tomlUrl} names this address${d.name ? ` (${JSON.stringify(d.name)})` : ""}. That says who runs the domain claims it, nothing more.`
        : d.status === "contradicted"
          ? `contradicted: ${d.tomlUrl} was read and does not name this address. Anyone can put any Domain on an account.`
          : d.status === "unreadable"
            ? `not checked: the toml could not be read (${d.reason}).`
            : `claimed only: ${d.reason}.`;
    // Quoted as JSON, so a Domain with quotes in it cannot end its own quote and pass for this tool's verdict.
    lines.push(`Domain ${JSON.stringify(d.text)}: ${said}`);
  }
  const o = view.objects;
  if (o) {
    lines.push(`Objects in its directory: ${o.counts.map((c) => `${c.type} ${c.count}`).join(", ") || "none"}${o.truncated ? ` (cut: only the first entries were read, so counts are partial)` : ""}.`);
    const list = <T>(title: string, items: T[], line: (item: T) => string) => {
      if (!items.length) return;
      lines.push(`${title}:`, ...items.slice(0, SHOWN).map((item) => `  ${line(item)}`), ...more(items.length));
    };
    list("Escrows", o.escrows, (e) => `${amount(e.amount)} ${shorten(e.from)} → ${shorten(e.to)}${e.finishAfter ? `, finish after ${day(e.finishAfter)}` : ""}${e.cancelAfter ? `, cancel after ${day(e.cancelAfter)}` : ""}${e.conditional ? ", needs a fulfillment" : ""}`);
    list("Checks", o.checks, (c) => `up to ${amount(c.sendMax)} ${shorten(c.from)} → ${shorten(c.to)}${c.expires ? `, expires ${day(c.expires)}` : ""}`);
    list("Payment channels", o.channels, (c) => `${amount(c.amount)} ${shorten(c.from)} → ${shorten(c.to)}, ${amount(c.claimed)} paid out, settle delay ${c.settleDelaySeconds}s${c.expires ? `, expires ${day(c.expires)}` : ""}`);
    if (o.tickets.length) lines.push(`Tickets: ${o.tickets.slice(0, 10).join(", ")}${o.tickets.length > 10 ? `, … (${o.tickets.length})` : ""}.`);
    if (o.depositPreauths.length) lines.push(`Preauthorized senders: ${o.depositPreauths.slice(0, SHOWN).join(", ")}${o.depositPreauths.length > SHOWN ? ", …" : ""}.`);
    list("Credentials", o.credentials, (c) => `${JSON.stringify(c.type)} issued by ${shorten(c.issuer)} to ${shorten(c.subject)}, ${c.accepted ? "accepted" : "not accepted"}${c.expires ? `, expires ${day(c.expires)}` : ""}`);
    list("Delegates", o.delegates, (x) => `${shorten(x.owner)} lets ${shorten(x.to)} send ${x.permissions} kinds of transaction for it`);
  }
  const t = view.trustLines;
  if (t) {
    const largest = t.largest.map((l) => `${groupDigits(l.balance)} ${l.currency}.${shorten(l.issuer)}`).join(", ");
    const frozen = t.frozen.map((f) => `${f.currency} with ${shorten(f.peer)} ${f.deep ? "deep-" : ""}frozen by ${f.by}`).join("; ");
    lines.push(`Trust lines: ${t.count}${t.truncated ? "+ (cut)" : ""}.${largest ? ` Largest held: ${largest}.` : ""}${frozen ? ` Frozen: ${frozen}.` : ""}`);
  }
  if (view.obligations?.length) lines.push(`Issued and outstanding (gateway_balances): ${view.obligations.map((x) => `${groupDigits(x.amount)} ${x.currency}`).join(", ")}.`);
  const a = view.activation;
  // The history of an account deleted and funded again starts with its first life.
  if (a) lines.push(`First created ${day(a.time)} (ledger ${a.ledgerIndex}) by ${a.by === view.account ? "its own" : `${a.by}'s`} ${a.type}, with ${a.amount} ${n}.`);
  else if (view.activationUnknown) lines.push(`Creation not found: ${view.activationUnknown}.`);
  if (view.recent.length) {
    lines.push(`Last ${view.recent.length} transactions, newest first:`);
    for (const tx of view.recent) {
      const moved = [...tx.received.map((m) => `+${amount(`${m.quantity} ${m.asset}`)}`), ...tx.sent.map((m) => `−${amount(`${m.quantity} ${m.asset}`)}`)];
      lines.push(`  ${day(tx.time)} ${tx.type} ${tx.result}${moved.length ? `: ${moved.join(", ")}` : ""}${tx.fee ? `, fee ${tx.fee} ${n}` : ""}${tx.counterparty ? `, with ${shorten(tx.counterparty)}` : ""}`);
    }
  }
  if (view.hooks) {
    if (view.hooks.length) {
      lines.push(`Hooks: ${view.hooks.length}.`);
      for (const hook of view.hooks) lines.push(hookLine(hook, n));
    } else lines.push("Hooks: none.");
  }
  if (view.cron) lines.push(`Cron: next ${day(view.cron.next)}, then every ${view.cron.delaySeconds}s, ${view.cron.repeatsLeft} repeats left.`);
  const w = view.rewards;
  if (w) {
    if (!w.optedIn) lines.push("Balance rewards: not opted in (a first ClaimReward with Issuer = genesis opts in and pays nothing).");
    else if (w.rate === null) lines.push("Balance rewards: opted in; the genesis reward rate could not be read.");
    else if (w.nextClaim === null) lines.push(`Balance rewards: opted in, but governance has them off (RR ${w.rate}, RD ${w.delaySeconds}).`);
    else
      lines.push(
        `Balance rewards: opted in; ${w.claimableNow ? "claimable now" : `next claim from ${day(w.nextClaim)}`}; estimate ${w.estimate ?? "unknown"} ${n} at this ledger by reward.c (RR ${w.rate}, RD ${w.delaySeconds}s; an estimate). A claim pays the same share however long ago the last one was, so waiting past the date loses money.`,
      );
  }
  if (view.failed.length) lines.push(`Not read: ${view.failed.join("; ")}.`);
  return lines.join("\n");
}

export const accountTools: ReadTool[] = [
  readTool({
    name: "xrpl_account",
    label: "XRPL account",
    description:
      "Who is this address and what does it hold and do: from one validated ledger, whether it exists, balance, reserve and what is spendable, flags in plain words, who controls it (master key, regular key, multisig, blackholed, pseudo-account), transfer fee, Domain checked against that domain's xrp-ledger.toml, escrows, checks, channels, tickets, credentials and other objects, trust lines and what it issued, who created it and when, and its last 10 transactions as balance changes. On Xahau also its hooks, Cron and balance rewards with an estimate. Any address on XRPL or Xahau; reads only.",
    promptSnippet: "Any address: balance, reserve, flags, control, domain check, objects, trust lines, creator, recent transactions; Xahau hooks and rewards",
    promptGuidelines: [
      "A confirmed Domain in xrpl_account means the domain's owner claims the address, not that the account or its token is safe or official.",
    ],
    parameters: obj({ account: opt(str({ description: "r... address; in pi the default is the wallet's" })), network: networkParam }),
    output: AccountViewSchema,
    async run({ account, network }, context) {
      const view = await readAccountView({ network: network ?? context.network, address: account || context.account, signal: context.signal, lookupHost: context.lookupHost });
      return { text: formatAccount(view), structured: view };
    },
  }),
];
