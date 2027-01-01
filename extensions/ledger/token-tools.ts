import { arr, bool, int, lit, nullable, num, obj, oneOf, str, union } from "@earendil-works/pi-schema";
import { networkParam, type ReadTool, readTool } from "../tool.ts";
import { abortable } from "../runtime.ts";
import { groupDigits } from "../text.ts";
import { BLACK_HOLES } from "./account.ts";
import { type Candidates, CHECKED_CANDIDATES, type Issuer, type IssuedToken, type MptToken, readToken, type TokenReport } from "./token.ts";

const source = (r: TokenReport) => `${r.network}, validated ledger ${r.ledgerIndex} (${r.closeTime}) via ${r.rpc}`;
const failed = (r: TokenReport) => (r.failed.length ? [`Not read: ${r.failed.join("; ")}`] : []);

function control({ control: c }: Issuer): string {
  if (c.pool) return `nobody signs for it: it is ${c.pool === "AMM" ? "an AMM" : `a ${c.pool}`}'s own account, which issues and redeems by the ledger's rules.`;
  if (c.blackholed && c.masterKey) return "blackholed: it is an address nobody has the key of; no one can change its settings or send from it.";
  if (c.blackholed) return `blackholed: master key disabled, no signer list${c.regularKey ? `, regular key ${c.regularKey} (a blackhole address)` : ""}; no one can change its settings or send from it.`;
  if (!c.masterKey && !c.signers && c.actors) return "no key is left, but delegates (XRPL) or hooks (Xahau) can still act for it.";
  if (!c.masterKey && !c.signers && c.actors === null) return "no key is left, but whether delegates or hooks can still act for it could not be read.";
  const keys = [c.masterKey ? "its master key" : "", c.regularKey && !BLACK_HOLES.includes(c.regularKey) ? `regular key ${c.regularKey}` : "", c.signers ? `a list of ${c.signers.count} signers (quorum ${c.signers.quorum})` : ""].filter(Boolean);
  return `not blackholed: controlled by ${keys.join(", ")}.`;
}

function identity(issuer: Issuer): string {
  const toml = issuer.tomlName ? ` Its toml calls it ${JSON.stringify(issuer.tomlName)}${issuer.tomlDescription ? `: ${JSON.stringify(issuer.tomlDescription)}` : ""} (the issuer's words).` : "";
  const scope = issuer.identity === "confirmed" && issuer.domain ? ` Whoever runs ${issuer.domain} claims the issuer; who that is, this check does not say.` : "";
  return `Identity: ${issuer.identity}: ${issuer.reason}.${scope}${toml}`;
}

function formatIssued(r: IssuedToken): string {
  const h = r.holders;
  const { control: c } = r.issuer;
  const unsigned = c.blackholed || c.pool !== null;
  const powers = [
    unsigned ? "nothing any more by its flags, as no one can sign for it" : "",
    !unsigned && c.actors === true ? "only what its delegates or hooks may do, of the following" : "",
    !unsigned && c.actors === null ? "no key is left; whether delegates or hooks can do any of the following could not be read" : "",
    h.frozenNow ? "every holder's balance is frozen now (global freeze)" : "",
    unsigned ? "" : h.canFreeze ? "can freeze a holder's trust line or all of them" : "has given up freezing for good (No Freeze)",
    unsigned ? "" : h.canClawBack ? "can claw back tokens from holders" : "cannot claw back",
    h.requireAuth ? `holders need its approval for a trust line${unsigned ? ", which nobody can give now" : ""}` : "anyone can hold it",
    `transfer fee ${h.transferFeePercent}% on transfers between holders`,
  ].filter(Boolean);
  return [
    `${r.code} issued by ${r.issuer.address} on ${source(r)}.`,
    identity(r.issuer),
    ...(r.known && !r.issuer.reason.includes(r.known.source) ? [r.known.matches ? `${r.known.name} names this issuer for ${r.code}: ${r.known.source}` : `Not the ${r.code} that ${r.known.name} names (${r.known.issuer}, ${r.known.source}).`] : []),
    r.supply === null ? "Supply: unknown (gateway_balances not read)." : `Supply: ${groupDigits(r.supply)} ${r.code} out, from gateway_balances obligations at ledger ${r.ledgerIndex}.`,
    ...(r.ripple
      ? [
          `Ripple's own figure (${r.ripple.url}, read ${r.ripple.readAt}): ${groupDigits(r.ripple.total)} RLUSD across chains; ${r.ripple.chains.map((c) => `${c.chain} ${groupDigits(c.amount)}${c.ledgerIndex === null ? "" : ` at ${c.ledgerIndex}`}`).join(", ")}.`,
        ]
      : []),
    `What the issuer can do to holders: ${powers.join("; ")}.`,
    `Who controls the issuer: ${control(r.issuer)}`,
    ...failed(r),
  ].join("\n");
}

function formatMpt(r: MptToken): string {
  const f = r.flags;
  const m = r.metadata;
  const unsigned = r.issuer.control.blackholed || r.issuer.control.pool !== null;
  const name = m ? [m.ticker, m.name && m.name !== m.ticker ? m.name : null].filter(Boolean).join(", ") : null;
  return [
    `MPT ${r.id}${name ? ` (${JSON.stringify(name)}, per its own metadata)` : ""} issued by ${r.issuer.address} on ${source(r)}.`,
    identity(r.issuer),
    `Outstanding: ${groupDigits(r.outstanding)}; maximum: ${r.maximum === null ? "none set" : groupDigits(r.maximum)}; ${r.scale} decimals (ledger_entry mpt_issuance).`,
    `What the issuer can do to holders: ${[
      f.locked ? "every holding is locked now" : "",
      unsigned ? "nothing any more by its flags, as no one can sign for it" : f.canLock ? "can lock holdings" : "cannot lock",
      unsigned ? "" : f.canClawback ? "can claw back" : "cannot claw back",
      f.requireAuth ? "holders need its approval" : "anyone can hold it",
      f.canTransfer ? `holders can send it to each other, transfer fee ${r.transferFeePercent}%` : "holders can only send it back to the issuer",
      f.canTrade ? "tradable on the DEX" : "not tradable on the DEX",
      f.canEscrow ? "can be escrowed" : "",
    ]
      .filter(Boolean)
      .join("; ")}.`,
    `Who controls the issuer: ${control(r.issuer)}`,
    ...(m
      ? [
          `Metadata (XLS-89, written by the issuer, unverified): ${[
            m.description && `description ${JSON.stringify(m.description)}`,
            m.issuerName && `issuer name ${JSON.stringify(m.issuerName)}`,
            m.assetClass && `class ${JSON.stringify(m.assetClass)}`,
            m.icon && `icon ${JSON.stringify(m.icon)}`,
          ]
            .filter(Boolean)
            .join(", ") || "nothing beyond the name"}.`,
        ]
      : r.metadataText
        ? [`Metadata (not JSON, unverified): ${JSON.stringify(r.metadataText)}`]
        : ["No metadata."]),
    ...failed(r),
  ].join("\n");
}

const LISTED = 10;

function formatCandidates(r: Candidates): string {
  const lines = r.candidates.slice(0, LISTED).map((c, i) => {
    const counts = `${c.trustlines ?? "?"} trust lines, ${c.holders ?? "?"} holders`;
    return `${i + 1}. ${c.issuer}: ${counts}${c.checked ? `; Domain ${c.checked.domain ?? "none"}; identity ${c.checked.identity}: ${c.checked.reason}` : "; not checked"}.`;
  });
  return [
    r.candidates.length
      ? `${r.listed !== null && r.searched >= r.listed ? "" : "At least "}${r.issuers} issuers use the code ${r.code} (among the first ${r.searched} of ${r.listed ?? "an unknown number of"} tokens with a name like it), ranked by trust lines as s1.xrplmeta.org ranks them, which says nothing of which is real. The first ${Math.min(r.candidates.length, CHECKED_CANDIDATES)} checked on ${source(r)}:`
      : r.listed !== null && r.searched >= r.listed
        ? `s1.xrplmeta.org lists no token with the code ${r.code}.`
        : `No token with the code ${r.code} among the first ${r.searched} of ${r.listed ?? "an unknown number of"} tokens s1.xrplmeta.org lists with a name like it; the rest were not searched.`,
    ...lines,
    ...(r.candidates.length > LISTED ? [`… and ${r.issuers - LISTED} more with fewer trust lines (the first ${r.candidates.length} are in the structured result).`] : []),
    ...r.known.map((k) => `${k.name}'s page names ${k.issuer} for ${r.code}: ${k.source}`),
    `None is picked here: ask again with ${r.code}.rIssuer for its supply and what its issuer can do.`,
    ...failed(r),
  ].join("\n");
}

export const formatToken = (r: TokenReport): string => (r.kind === "issued" ? formatIssued(r) : r.kind === "mpt" ? formatMpt(r) : formatCandidates(r));

const IssuerSchema = obj({
  address: str(),
  domain: nullable(str()),
  identity: oneOf(["confirmed", "unconfirmed", "contradicted"], { description: "confirmed: the domain's xrp-ledger.toml or the issuer's own page names this address" }),
  reason: str(),
  tomlName: nullable(str()),
  tomlDescription: nullable(str()),
  control: obj({ blackholed: bool(), pool: nullable(oneOf(["AMM", "vault", "loan broker"])), actors: nullable(bool(), { description: "Delegates or hooks that can act for an issuer with no key left; null when not read" }), masterKey: bool(), regularKey: nullable(str()), signers: nullable(obj({ quorum: int(), count: int() })) }),
});
const sourceFields = { network: str(), rpc: str(), ledgerIndex: int(), closeTime: str(), failed: arr(str()) };

export const tokenTools: ReadTool[] = [
  readTool({
    name: "xrpl_token",
    label: "Token",
    description:
      "What is this token, who issues it, is it the real one, how much is out, and what can its issuer do to holders. For CODE.rIssuer or RLUSD: supply from the ledger's gateway_balances, freeze, clawback, authorisation and transfer fee, who controls the issuer, and whether the issuer's domain names it back (plus Ripple's own per-chain total for RLUSD). For an MPT id: outstanding, maximum, flags and metadata. For a bare code (EURCV): every issuer using it, so the real one can be told from look-alikes.",
    promptSnippet: "What a token is, its supply, its issuer's powers over holders, and whether the issuer is the real one",
    promptGuidelines: [
      "A token's name or Domain proves nothing: say which issuer xrpl_token confirmed, and never call one safe or official beyond what its identity reason says.",
      "When xrpl_token lists several issuers for a code, do not pick one for the user without a confirmed identity.",
    ],
    parameters: obj({
      asset: str({ description: "CODE.rIssuer, RLUSD, a 48-hex MPT issuance id, or a bare code such as EURCV to list its issuers (XRPL mainnet)" }),
      network: networkParam,
    }),
    output: union([
      obj({
        kind: lit("issued"),
        ...sourceFields,
        asset: str(),
        code: str(),
        issuer: IssuerSchema,
        supply: nullable(str({ description: "gateway_balances obligations; null when not read" })),
        holders: obj({ frozenNow: bool(), canFreeze: bool(), canClawBack: bool(), requireAuth: bool(), transferFeePercent: num() }, { description: "What its flags allow; nobody can use them when issuer.control says blackholed or pool" }),
        known: nullable(obj({ name: str(), issuer: str(), source: str(), matches: bool() })),
        ripple: nullable(obj({ total: str(), chains: arr(obj({ chain: str(), amount: str(), ledgerIndex: nullable(int()) })), url: str(), readAt: str() }, { description: "Ripple's figure, RLUSD only" })),
      }),
      obj({
        kind: lit("mpt"),
        ...sourceFields,
        id: str(),
        issuer: IssuerSchema,
        outstanding: str(),
        maximum: nullable(str()),
        scale: int(),
        transferFeePercent: num(),
        flags: obj({ locked: bool(), canLock: bool(), requireAuth: bool(), canEscrow: bool(), canTrade: bool(), canTransfer: bool(), canClawback: bool() }),
        metadata: nullable(
          obj({ ticker: nullable(str()), name: nullable(str()), description: nullable(str()), icon: nullable(str()), assetClass: nullable(str()), issuerName: nullable(str()) }),
        ),
        metadataText: nullable(str()),
      }),
      obj({
        kind: lit("candidates"),
        ...sourceFields,
        code: str(),
        source: str(),
        issuers: int({ description: "Issuers of exactly this code among `searched`" }),
        searched: int(),
        listed: nullable(int({ description: "Tokens with a name like the code" })),
        candidates: arr(obj({ issuer: str(), trustlines: nullable(int()), holders: nullable(int()), checked: nullable(IssuerSchema) })),
        known: arr(obj({ name: str(), issuer: str(), source: str() })),
      }),
    ]),
    async run({ asset, network }, { network: fallback, signal, lookupHost }) {
      const report = await readToken({ text: asset, network: network ?? fallback, signal, fetcher: abortable(signal), lookupHost });
      return { text: formatToken(report), structured: report };
    },
  }),
];
