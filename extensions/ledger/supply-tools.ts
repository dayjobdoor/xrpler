import { arr, bool, int, nullable, obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import { type ReadTool, readTool } from "../tool.ts";
import { decimalCompare } from "../decimal.ts";
import { abortable } from "../runtime.ts";
import { groupDigits, isoSeconds } from "../text.ts";
import { isXahau, MAIN_NETWORKS, type MainNetwork, nativeOf } from "../wallet/ledger.ts";
import { destroyedBetween, type EscrowRead, readSupply, type Supply } from "./supply.ts";

const day = (date: Date): string => date.toISOString().slice(0, 10);

type Month = EscrowRead["schedule"][number];
const monthNumber = ({ first }: Month): number => first.getUTCFullYear() * 12 + first.getUTCMonth();

/** Months in a row that release the same amount on the same day, as one line each; a month left out ends the run. */
export function scheduleRuns(schedule: Month[]): { first: Month; last: Month }[] {
  const runs: { first: Month; last: Month }[] = [];
  for (const month of schedule) {
    const run = runs.at(-1);
    const follows = run && monthNumber(month) === monthNumber(run.last) + 1 && month.amount === run.last.amount && month.first.getUTCDate() === run.last.first.getUTCDate();
    if (follows) run.last = month;
    else runs.push({ first: month, last: month });
  }
  return runs;
}

export function formatSupply(s: Supply, note: string | null): string {
  const unit = nativeOf(s.network);
  const n = (value: string) => `${groupDigits(value)} ${unit}`;
  const lines = [
    ...(note ? [note] : []),
    `${s.network}, validated ledger ${s.now.ledgerIndex} (${isoSeconds(s.now.closeTime)}) via ${s.rpc}.`,
    `Total ${unit} in existence (total_coins): ${n(s.now.totalCoins)}.${s.burned ? ` Burned since the 100,000,000,000 XRP genesis: ${n(s.burned)}.` : ""}`,
  ];
  if (s.dayAgo) {
    const gone = destroyedBetween(s.dayAgo, s.now);
    const hours = ((s.now.closeTime.getTime() - s.dayAgo.closeTime.getTime()) / 3_600_000).toFixed(1);
    lines.push(
      gone.startsWith("-")
        ? `total_coins grew by ${n(gone.slice(1))} in ${hours} h since ledger ${s.dayAgo.ledgerIndex} (${isoSeconds(s.dayAgo.closeTime)}).`
        : `${isXahau(s.network) ? "Net decrease of total_coins" : "Burned in fees"}: ${n(gone)} in ${hours} h since ledger ${s.dayAgo.ledgerIndex} (${isoSeconds(s.dayAgo.closeTime)}).`,
    );
  }
  if (s.reserves) lines.push(`Reserves (FeeSettings, ledger ${s.now.ledgerIndex}): ${n(s.reserves.base)} per account plus ${n(s.reserves.increment)} per owned object; reference fee ${s.reserves.baseFeeDrops} drops.`);
  if (s.fees) {
    const f = s.fees;
    lines.push(
      `Fees now (open ledger ${f.ledgerIndex}): ${f.openLedgerDrops} drops to get into the open ledger, median ${f.medianDrops}, minimum ${f.minimumDrops}; ${f.inOpenLedger} transactions in it against ${f.expected} expected, ${f.queued} queued.`,
    );
  }
  const e = s.escrow;
  if (e) {
    lines.push(
      "",
      `Ripple's escrow: ${e.wallets.length} accounts ripple.com's toml (${e.toml}) calls "Ripple Escrow Wallet"; that is ripple.com's claim, the accounts do not name a domain. Read at validated ledger ${e.ledger.ledgerIndex} (${isoSeconds(e.ledger.closeTime)}).`,
      !e.allWalletsRead
        ? `In escrow: at least ${n(e.total)} (PARTIAL: ${e.wallets.filter((w) => w.error).length} wallets not read, their escrow is missing from this total).`
        : `In escrow: ${n(e.total)} in ${e.wallets.reduce((sum, w) => sum + (w.escrows ?? 0), 0)} escrows held by ${e.wallets.filter((w) => w.escrows).length} of the wallets.`,
      `${unit} in those wallets outside escrow: ${e.allWalletsRead ? "" : "at least "}${n(e.liquid)}${e.wallets.filter((w) => w.liquid !== null && decimalCompare(w.liquid, "1000000") >= 0).map((w) => `; ${w.name} ${n(w.liquid!)}`).join("")}.`,
    );
    const part = e.allWalletsRead ? "" : " (PARTIAL: of the wallets read; the others may hold more or earlier)";
    if (e.next) lines.push(`Next release${part}: ${n(e.next.amount)} may be finished from ${isoSeconds(e.next.date)} (FinishAfter). An escrow that finishes returns XRP to its owner: it is not a sale.`);
    if (e.schedule.length) {
      lines.push(`Schedule by UTC month (FinishAfter)${part}:`, ...scheduleRuns(e.schedule).map(({ first, last }) => `- ${first === last ? first.month : `${first.month} to ${last.month}, each month`}: ${n(first.amount)} from ${first === last ? day(first.first) : `day ${first.first.getUTCDate()}`}`));
    }
    if (e.undated !== "0") lines.push(`${n(e.undated)} is in escrows with no FinishAfter${part}.`);
    if (e.newest) {
      const made = e.newest.created.map((c) => `${c.ledgerIndex}${c.closeTime ? ` (${isoSeconds(c.closeTime)})` : ""}`).join(", ");
      lines.push(`The furthest tranche${part}, ${n(e.newest.amount)} for ${e.newest.month}, was last changed in ledger ${made}: past releases have been partly locked again this way.`);
    }
    if (e.tokenEscrows) lines.push(`${e.tokenEscrows} token escrows in these wallets are left out of every total.`);
    for (const w of e.wallets) if (w.error) lines.push(`Not read: ${w.name} ${w.address}: ${w.error}`);
    lines.push(`Escrow read ${isoSeconds(e.readAt)}, kept for 10 minutes.`);
  }
  const x = s.xahau;
  if (x) {
    lines.push(
      "",
      `InFTF's figures (${x.url}, ledger ${x.ledgerIndex}, ${x.closeTime}), not the node's: existing ${n(x.existing)}, in circulation ${n(x.circulating)}, treasury locked ${n(x.treasuryLocked)}, in blackholed accounts ${n(x.blackholed)}, in escrow ${n(x.inEscrow)}.`,
    );
  }
  for (const f of s.failed) lines.push(`Not read: ${f}`);
  return lines.join("\n");
}

const point = obj({ ledgerIndex: int(), closeTime: str(), totalCoins: str() });
const output = obj({
  network: oneOf(MAIN_NETWORKS),
  note: nullable(str({ description: "Set when the context's network was not a mainnet" })),
  rpc: str(),
  now: point,
  burned: nullable(str({ description: "XRPL only: 100 billion XRP less total_coins" })),
  dayAgo: nullable(point),
  reserves: nullable(obj({ base: str(), increment: str(), baseFeeDrops: str() })),
  fees: nullable(obj({ ledgerIndex: int(), openLedgerDrops: str(), medianDrops: str(), minimumDrops: str(), queued: int(), inOpenLedger: int(), expected: int() })),
  escrow: nullable(
    obj({
      allWalletsRead: bool({ description: "false: some wallets not read, so the totals are lower bounds, and next, schedule, undated and newest cover only the wallets read" }),
      toml: str(),
      ledger: obj({ ledgerIndex: int(), closeTime: str() }),
      readAt: str({ description: "When xrpler read the escrow; kept for 10 minutes" }),
      wallets: arr(obj({ address: str(), name: str(), escrowed: nullable(str()), escrows: nullable(int()), liquid: nullable(str()), error: nullable(str()) })),
      total: str(),
      liquid: str(),
      schedule: arr(obj({ month: str(), first: str(), amount: str(), escrows: int() })),
      undated: str(),
      next: nullable(obj({ date: str(), amount: str() })),
      newest: nullable(obj({ month: str(), amount: str(), created: arr(obj({ ledgerIndex: int(), closeTime: nullable(str()) })) })),
      tokenEscrows: int(),
    }),
  ),
  xahau: nullable(
    obj(
      { url: str(), ledgerIndex: int(), closeTime: str(), existing: str(), circulating: str(), treasuryLocked: str(), blackholed: str(), inEscrow: str() },
      { description: "InFTF's figures, floats as text" },
    ),
  ),
  failed: arr(str()),
});

export const supplyTools: ReadTool[] = [
  readTool({
    name: "xrpl_supply",
    label: "XRP supply and escrow",
    description:
      "How many XRP (or XAH) exist, how many are burned, how much Ripple has in escrow and when the next release is, and what a transaction and a reserve cost now. From the ledger (total_coins, FeeSettings, fee) and, for Ripple's escrow, the wallets ripple.com's xrp-ledger.toml names; on Xahau also InFTF's circulating, locked and blackholed figures.",
    promptSnippet: "XRP/XAH in existence, burned, Ripple's escrow and release schedule, current fees and reserves",
    promptGuidelines: ["xrpl_supply: an escrow release is not a sale, and the escrow wallets are Ripple's by ripple.com's own claim."],
    parameters: obj({ network: opt(oneOf(MAIN_NETWORKS, { description: "Default: the context's mainnet; a testnet context reads xrpl:mainnet" })) }),
    output,
    async run({ network }, { network: contextNetwork, signal, lookupHost }) {
      const main = (MAIN_NETWORKS as readonly string[]).includes(contextNetwork) ? (contextNetwork as MainNetwork) : undefined;
      const chosen = network ?? main ?? "xrpl:mainnet";
      const note = network || main ? null : `The current network is ${contextNetwork}, whose supply means nothing: this is xrpl:mainnet.`;
      const s = await readSupply({ network: chosen, signal, fetcher: abortable(signal), lookupHost });
      const iso = <T extends { closeTime: Date }>(p: T) => ({ ...p, closeTime: isoSeconds(p.closeTime) });
      const e = s.escrow;
      return {
        text: formatSupply(s, note),
        structured: {
          ...s,
          note,
          now: iso(s.now),
          dayAgo: s.dayAgo && iso(s.dayAgo),
          escrow: e && {
            ...e,
            ledger: iso(e.ledger),
            readAt: e.readAt.toISOString(),
            schedule: e.schedule.map((m) => ({ ...m, first: isoSeconds(m.first) })),
            next: e.next && { ...e.next, date: isoSeconds(e.next.date) },
            newest: e.newest && { ...e.newest, created: e.newest.created.map((c) => ({ ledgerIndex: c.ledgerIndex, closeTime: c.closeTime && isoSeconds(c.closeTime) })) },
          },
        },
      };
    },
  }),
];
