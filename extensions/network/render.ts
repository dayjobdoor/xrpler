import { truncateToWidth } from "@earendil-works/pi-tui";
import { t } from "../i18n.ts";
import { innerWidth, ledgerText, pad, padStart, type Paint, panel } from "../ui/panel.ts";
import { type NetworkReport, type PendingAmendment } from "./amendments.ts";
import type { MainNetwork } from "../wallet/ledger.ts";
import type { Unl } from "./unl.ts";
import { utcMinute } from "../text.ts";

export const NETWORK_LABEL: Record<MainNetwork, string> = { "xrpl:mainnet": "XRPL mainnet", "xahau:mainnet": "Xahau mainnet" };

const fit = (text: string, width: number): string => pad(truncateToWidth(text, width, "…"), width);

/** "vl.ripple.com", "unl.xrplf.org": the host is the list's name everywhere it is shown. */
const listName = (site: string): string => new URL(site).host;

function listsLine(theme: Paint, unl: Unl): string {
  return unl.lists
    .map((list) =>
      list.ok
        ? `${theme.fg("muted", listName(list.site))} ${theme.fg("dim", `#${list.sequence}`)} ${theme.fg("success", "✓")}`
        : `${theme.fg("muted", listName(list.site))} ${theme.fg("error", `✗ ${list.error}`)}`,
    )
    .join(theme.fg("dim", " · "));
}

function bar({ theme, yes, needed, of, width }: { theme: Paint; yes: number; needed: number; of: number; width: number }): string {
  const filled = Math.round((yes / of) * width);
  const mark = Math.min(width - 1, Math.ceil((needed / of) * width) - 1);
  const color = yes >= needed ? "success" : "accent";
  return Array.from({ length: width }, (_, i) =>
    i < filled ? theme.fg(color, "█") : i === mark ? theme.fg("warning", "│") : theme.fg("dim", "░"),
  ).join("");
}

const utc = (date: Date, withTime: boolean): string => (withTime ? utcMinute(date) : date.toISOString().slice(0, 10));

const MAX_ROWS = 8;

/**
 * The amendment vote as a widget: one row per pending amendment with a bar of UNL yes votes against the 80% mark (│),
 * majorities first with their activation time, then counts, the negative UNL and the sources.
 */
export function renderAmendments({ theme, width, report }: { theme: Paint; width: number; report: NetworkReport }): string[] {
  // Without a validator list no row has votes, so these two are only drawn when there is one.
  const { needed, of } = report.threshold ?? { needed: 0, of: 0 };
  const majorities = report.pending.filter((p) => p.majority).length;
  const summary = [
    t({ en: `${report.enabled.length} enabled`, ja: `有効 ${report.enabled.length}` }),
    t({ en: `${majorities} majority`, ja: `有効化待ち ${majorities}` }),
    t({ en: `${report.pending.length - majorities} voting`, ja: `投票中 ${report.pending.length - majorities}` }),
    report.threshold ? t({ en: `passes at ${needed} of ${of} UNL`, ja: `可決は UNL ${of} 台中 ${needed} 票` }) : theme.fg("warning", t({ en: "UNL not read", ja: "UNL を読めません" })),
  ].join(theme.fg("dim", " · "));

  const rows = report.pending.slice(0, MAX_ROWS);
  const nameWidth = Math.min(24, Math.max(8, ...rows.map((p) => p.name.length)));
  const countWidth = `${of}/${of}`.length;
  const withTime = width >= 100;
  const whenWidth = rows.some((p) => p.majority) ? (withTime ? 20 : 10) : 0;
  const barWidth = Math.max(6, Math.min(30, innerWidth(width) - (2 + nameWidth + 1 + 2 + countWidth + (whenWidth ? 2 + whenWidth : 0))));
  const row = (p: PendingAmendment): string => {
    const icon = p.majority ? theme.fg("success", "▲") : theme.fg("muted", "○");
    const votes =
      p.voters === undefined
        ? pad(theme.fg("dim", t({ en: "votes unavailable", ja: "投票データなし" })), barWidth + 2 + countWidth)
        : `${bar({ theme, yes: p.voters.length, needed, of, width: barWidth })}  ${theme.fg(p.voters.length >= needed ? "success" : "text", padStart(`${p.voters.length}/${of}`, countWidth))}`;
    const when = p.majority ? `  ${theme.fg("warning", utc(p.majority.activates, withTime))}` : "";
    return `${icon} ${theme.fg("text", fit(p.name, nameWidth))} ${votes}${when}`;
  };

  const { disabled } = report.ledger.negativeUnl;
  const votes = report.votes;
  const footer = [
    `${theme.fg("muted", "nUNL")} ${disabled.length ? theme.fg("error", String(disabled.length)) : theme.fg("dim", t({ en: "none", ja: "なし" }))}`,
    votes.status === "failed"
      ? theme.fg("error", `${t({ en: "votes", ja: "投票" })}: ${votes.error}`)
      : theme.fg(
          "dim",
          `${t({ en: "votes", ja: "投票" })} data.xrpl.org · ${ledgerText(votes.votingLedger)} · ${t({ en: `${report.votesSeen}/${of} seen`, ja: `${report.votesSeen}/${of} 台を確認` })}`,
        ),
  ].join(theme.fg("dim", " · "));

  const lines = [
    summary,
    null,
    ...(rows.length ? rows.map(row) : [theme.fg("dim", t({ en: "no amendment is being voted on", ja: "投票中のアメンドメントはありません" }))]),
    ...(report.pending.length > rows.length ? [theme.fg("dim", `+${report.pending.length - rows.length}`)] : []),
    null,
    footer,
    `${theme.fg("dim", "UNL")} ${listsLine(theme, report.unl)}`,
  ];
  return panel({ theme, network: report.network, title: t({ en: "amendments", ja: "アメンドメント" }), right: ledgerText(report.ledger.ledgerIndex), lines, width });
}

/** The default UNL as a table: domain, master key, which lists carry it, 24h agreement, version, yes votes, nUNL. */
export function renderValidators({ theme, width, report }: { theme: Paint; width: number; report: NetworkReport }): string[] {
  const sites = report.unl.lists.map((list) => list.site);
  const letter = (site: string) => listName(site).replace(/^(vl|unl)\./, "")[0]!.toUpperCase();
  const disabled = new Set(report.ledger.negativeUnl.disabled);
  const info = report.votes.status === "read" ? report.votes.validators : undefined;

  const domainWidth = Math.max(12, Math.min(32, innerWidth(width) - 56));
  const keyWidth = width >= 120 ? 20 : 12;
  const listsWidth = Math.max(5, sites.length * 2);
  const head = `${pad(t({ en: "domain", ja: "ドメイン" }), domainWidth)} ${pad(t({ en: "master key", ja: "マスター鍵" }), keyWidth)} ${pad(t({ en: "lists", ja: "リスト" }), listsWidth)} ${padStart("24h", 7)} ${pad(t({ en: "version", ja: "版" }), 10)} ${padStart(t({ en: "yes", ja: "賛成" }), 4)}`;
  const shortKey = (key: string) => (key.length > keyWidth ? `${key.slice(0, keyWidth - 5)}…${key.slice(-4)}` : key);

  const rows = [...report.unl.validators]
    .sort((a, b) => (a.domain === undefined ? 1 : 0) - (b.domain === undefined ? 1 : 0) || (a.domain ?? "").localeCompare(b.domain ?? ""))
    .map((v) => {
      const agreement = info?.get(v.master)?.agreement24hPercent;
      const agreementText = agreement === undefined ? "—" : `${agreement.toFixed(1)}%`;
      const agreementColor = agreement === undefined ? "dim" : agreement < 90 ? "error" : agreement < 99 ? "warning" : "success";
      const lists = sites.map((site) => (v.sites.includes(site) ? letter(site) : "·")).join(" ");
      const nunl = disabled.has(v.master) ? theme.fg("error", " nUNL") : "";
      return `${theme.fg("text", fit(v.domain ?? "—", domainWidth))} ${theme.fg("muted", pad(shortKey(v.master), keyWidth))} ${theme.fg("accent", pad(lists, listsWidth))} ${theme.fg(agreementColor, padStart(agreementText, 7))} ${theme.fg("muted", fit(info?.get(v.master)?.serverVersion ?? "—", 10))} ${theme.fg("text", padStart(report.votesFor ? String(report.votesFor.get(v.master)?.length ?? 0) : "—", 4))}${nunl}`;
    });

  const summary = [
    t({ en: `${report.unl.validators.length} validators`, ja: `バリデータ ${report.unl.validators.length} 台` }),
    `nUNL ${report.ledger.negativeUnl.disabled.length}`,
    t({ en: `${report.threshold!.needed} to pass an amendment`, ja: `アメンドメントの可決は ${report.threshold!.needed} 票` }),
  ].join(theme.fg("dim", " · "));
  const legend = sites.map((site) => `${letter(site)} ${listName(site)}`).join(" · ");
  return panel({
    theme,
    network: report.network,
    title: t({ en: "default UNL", ja: "デフォルト UNL" }),
    right: ledgerText(report.ledger.ledgerIndex),
    note: info && `24h · ${t({ en: "version", ja: "版" })}: data.xrpl.org (VHS)`,
    lines: [summary, null, theme.fg("dim", head), ...rows, null, theme.fg("dim", legend), `${theme.fg("dim", "UNL")} ${listsLine(theme, report.unl)}`],
    width,
  });
}
