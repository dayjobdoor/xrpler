import { visibleWidth } from "@earendil-works/pi-tui";
import { t } from "../i18n.ts";
import { groupDigits, shorten, utcMinute } from "../text.ts";
import { bar, hostOf, ledgerText, pad, type Paint, panel, wrapped } from "../ui/panel.ts";
import type { LENDING_AMENDMENTS, LendingView, LoanStatus, Phase } from "./lending.ts";
import type { PositionsView } from "./positions.ts";

type Color = "success" | "error" | "warning" | "accent" | "muted" | "dim" | "text";

const when = (iso: string | null): string => (iso ? utcMinute(iso) : "—");
const shortNumber = (value: number | null): string => (value === null ? "—" : String(Number(value.toPrecision(6))));

const label = (theme: Paint, text: string): string => `${theme.fg("muted", pad(text, 10))} `;
const mark = (theme: Paint, ok: boolean): string => (ok ? theme.fg("success", "✓") : theme.fg("error", "✗"));

const PHASE: Record<Phase, string> = {
  none: t({ en: "open-ended", ja: "オープンエンド" }),
  subscription: t({ en: "subscription", ja: "募集期間" }),
  investment: t({ en: "investment", ja: "運用期間" }),
  redemption: t({ en: "redemption", ja: "償還期間" }),
};

const STATUS: Record<LoanStatus, { text: string; color: Color }> = {
  current: { text: t({ en: "paid ahead", ja: "前払い済み" }), color: "success" },
  due: { text: t({ en: "due", ja: "支払期日待ち" }), color: "accent" },
  late: { text: t({ en: "late", ja: "延滞" }), color: "warning" },
  defaultable: { text: t({ en: "defaultable", ja: "デフォルト可能" }), color: "error" },
  defaulted: { text: t({ en: "defaulted", ja: "デフォルト済み" }), color: "error" },
  paid: { text: t({ en: "paid off", ja: "完済" }), color: "muted" },
};
const status = (theme: Paint, value: LoanStatus): string => theme.fg(STATUS[value].color, STATUS[value].text);

const ACCOUNTING = { legacy: t({ en: "legacy", ja: "従来会計" }), "cash-basis": t({ en: "cash-basis", ja: "現金主義" }) };
const FUNDED = {
  funded: t({ en: "funded", ja: "残高あり" }),
  partly: t({ en: "partly funded", ja: "残高一部" }),
  unfunded: t({ en: "unfunded", ja: "残高なし" }),
  unknown: t({ en: "funding unknown", ja: "残高不明" }),
};

type Body = { title: string; lines: (string | null)[] };
type Entry<K> = Extract<LendingView["entry"], { kind: K }>;

function vaultBody({ theme, width, entry }: { theme: Paint; width: number; entry: Entry<"vault"> }): Body {
  const a = entry.assetName;
  const utilized = entry.utilizationPercent ?? 0;
  const dates =
    entry.vaultKind === "closed-ended"
      ? `${label(theme, t({ en: "dates", ja: "日程" }))}${theme.fg("text", `${t({ en: "subscribe until", ja: "募集終了" })} ${when(entry.subscriptionDate)} · ${t({ en: "redeem from", ja: "償還開始" })} ${when(entry.redemptionDate)}`)}`
      : undefined;
  const deposit = entry.deposit.allowed
    ? entry.phase === "subscription"
      ? t({ en: `until ${when(entry.subscriptionDate)}`, ja: `${when(entry.subscriptionDate)} まで` })
      : t({ en: "open", ja: "受付中" })
    : entry.phase === "investment" || entry.phase === "redemption"
      ? t({ en: "closed after subscription", ja: "募集期間後は不可" })
      : t({ en: "at its cap", ja: "上限に到達" });
  const withdraw = entry.withdraw.allowed
    ? t({ en: `up to ${entry.assetsAvailable} ${a}`, ja: `最大 ${entry.assetsAvailable} ${a}` })
    : entry.phase === "investment"
      ? t({ en: `reopens ${when(entry.redemptionDate)}`, ja: `${when(entry.redemptionDate)} から再開` })
      : t({ en: "nothing available", ja: "引き出せる資産なし" });
  const lend = entry.lend.allowed
    ? entry.lendMaturityBy
      ? t({ en: `repaid by ${when(entry.lendMaturityBy)}`, ja: `${when(entry.lendMaturityBy)} までに完済` })
      : t({ en: "open", ja: "可能" })
    : entry.phase === "subscription"
      ? t({ en: `from ${when(entry.subscriptionDate)}`, ja: `${when(entry.subscriptionDate)} 以降` })
      : entry.phase === "redemption"
        ? t({ en: "closed in redemption", ja: "償還期間は不可" })
        : t({ en: "no funds or broker", ja: "資金またはブローカーなし" });
  const closedEnded = entry.vaultKind === "closed-ended" ? theme.fg("dim", ` · ${t({ en: "closed-ended", ja: "クローズドエンド" })}`) : "";
  const access = theme.fg("muted", entry.private ? t({ en: "private", ja: "プライベート" }) : t({ en: "public", ja: "公開" }));
  const share = bar({ theme, ratio: utilized / 100, width: Math.max(6, Math.min(24, width - 40)), color: "accent" });
  const loss = theme.fg(entry.lossUnrealized === "0" ? "dim" : "warning", `· ${t({ en: "loss", ja: "含み損" })} ${entry.lossUnrealized}`);
  const cap = theme.fg("dim", `· ${t({ en: "cap", ja: "上限" })} ${entry.assetsMaximum ?? "—"}`);
  return {
    title: `${t({ en: "vault", ja: "Vault" })} ${shorten(entry.id)} · ${a}`,
    lines: [
      `${label(theme, t({ en: "kind", ja: "種類" }))}${theme.fg("accent", PHASE[entry.phase])}${closedEnded} · ${access} · ${theme.fg("muted", ACCOUNTING[entry.accounting])}`,
      ...(dates ? [dates] : []),
      `${label(theme, t({ en: "assets", ja: "資産" }))}${theme.fg("text", `${entry.assetsTotal} ${a}`)} ${theme.fg("dim", `· ${t({ en: "available", ja: "利用可能" })} ${entry.assetsAvailable} · ${t({ en: "lent", ja: "貸出" })} ${entry.assetsLent}`)}`,
      `${label(theme, t({ en: "utilized", ja: "稼働率" }))}${share} ${theme.fg("text", `${utilized.toFixed(1)}%`)} ${loss} ${cap}`,
      `${label(theme, t({ en: "shares", ja: "シェア" }))}${theme.fg("text", groupDigits(entry.sharesOutstanding))} ${theme.fg("dim", `· ${a}/${t({ en: "share", ja: "シェア" })} ${t({ en: "in", ja: "入金" })} ${shortNumber(entry.depositSharePrice)} · ${t({ en: "out", ja: "出金" })} ${shortNumber(entry.withdrawalSharePrice)}`)}`,
      `${label(theme, t({ en: "owner", ja: "所有者" }))}${theme.fg("text", entry.owner)}`,
      null,
      `${mark(theme, entry.deposit.allowed)} ${pad(t({ en: "deposit", ja: "入金" }), 9)}${theme.fg("muted", deposit)}`,
      `${mark(theme, entry.withdraw.allowed)} ${pad(t({ en: "withdraw", ja: "出金" }), 9)}${theme.fg("muted", withdraw)}`,
      `${mark(theme, entry.lend.allowed)} ${pad(t({ en: "lend", ja: "貸出" }), 9)}${theme.fg("muted", lend)}`,
      ...(entry.brokers.length
        ? [
            null,
            ...entry.brokers.slice(0, 4).map((b) => `${theme.fg("muted", shorten(b.id))}  ${t({ en: "debt", ja: "債務" })} ${b.debtTotal} · ${t({ en: "cover", ja: "カバー" })} ${b.coverAvailable}`),
            ...(entry.brokers.length > 4 || entry.brokersTruncated ? [`${theme.fg("dim", `+${entry.brokers.length > 4 ? entry.brokers.length - 4 : ""}…`)}`] : []),
          ]
        : []),
    ],
  };
}

function brokerBody({ theme, width, entry }: { theme: Paint; width: number; entry: Entry<"broker"> }): Body {
  const a = entry.assetName;
  const minimum = Number(entry.coverMinimum);
  const ratio = minimum > 0 ? Math.min(1, Number(entry.coverAvailable) / minimum / 2) : 1;
  const rows = 8;
  return {
    title: `${t({ en: "broker", ja: "ブローカー" })} ${shorten(entry.id)} · ${a}`,
    lines: [
      `${label(theme, t({ en: "vault", ja: "Vault" }))}${theme.fg("text", entry.vaultId)}`,
      `${label(theme, t({ en: "debt", ja: "債務" }))}${theme.fg("text", `${entry.debtTotal} ${a}`)} ${theme.fg("dim", `· ${t({ en: "max", ja: "上限" })} ${entry.debtMaximum ?? "—"}`)}`,
      // The bar's middle is the required minimum: full means twice the minimum or more.
      `${label(theme, t({ en: "cover", ja: "カバー" }))}${bar({ theme, ratio, width: Math.max(6, Math.min(20, width - 50)), color: entry.coverMet ? "success" : "error" })} ${theme.fg("text", `${entry.coverAvailable}`)} ${theme.fg(entry.coverMet ? "success" : "error", `${entry.coverMet ? "≥" : "<"} ${entry.coverMinimum} (${entry.coverRateMinimumPercent}%)`)}`,
      `${label(theme, t({ en: "fees", ja: "手数料" }))}${theme.fg("muted", `${t({ en: "management", ja: "管理" })} ${entry.managementFeePercent}% · ${t({ en: "liquidation", ja: "清算" })} ${entry.coverRateLiquidationPercent}%`)}`,
      null,
      `${theme.fg("muted", `${t({ en: "loans", ja: "ローン" })} ${entry.loanCount}`)}`,
      ...entry.loans.slice(0, rows).map((l) => `${theme.fg("muted", shorten(l.id))}  ${theme.fg("text", shorten(l.borrower))}  ${pad(`${l.principalOutstanding} ${a}`, 16)} ${status(theme, l.status)} ${theme.fg("dim", when(l.nextDue))}`),
      ...(entry.loanCount > Math.min(rows, entry.loans.length) ? [`${theme.fg("dim", `+${entry.loanCount - Math.min(rows, entry.loans.length)}`)}`] : []),
    ],
  };
}

function loanBody({ theme, entry }: { theme: Paint; entry: Entry<"loan"> }): Body {
  const a = entry.assetName;
  const pay =
    entry.payFlag === null
      ? theme.fg("dim", t({ en: "nothing to pay", ja: "支払いなし" }))
      : entry.payFlag.name === "none"
        ? `${theme.fg("text", `${entry.paymentAmount} ${a}`)} ${theme.fg("dim", t({ en: "· no flag", ja: "· フラグなし" }))}`
        : `${theme.fg("warning", `≈ ${shortNumber(entry.latePaymentEstimate)} ${a}+`)} ${theme.fg("dim", `· tfLoanLatePayment (${entry.payFlag.value})`)}`;
  return {
    title: `${t({ en: "loan", ja: "ローン" })} ${shorten(entry.id)} · ${a}`,
    lines: [
      `${label(theme, t({ en: "status", ja: "状態" }))}${status(theme, entry.status)}${entry.impaired ? theme.fg("warning", ` · ${t({ en: "impaired", ja: "減損" })}`) : ""}`,
      `${label(theme, t({ en: "next due", ja: "次回期日" }))}${theme.fg("text", when(entry.nextDue))} ${theme.fg("dim", `· ${t({ en: `${entry.paymentsRemaining} left`, ja: `残り ${entry.paymentsRemaining} 回` })} · ${t({ en: "grace", ja: "猶予" })} ${entry.gracePeriodSeconds}s`)}`,
      `${label(theme, t({ en: "pay", ja: "支払額" }))}${pay}`,
      `${label(theme, t({ en: "principal", ja: "元本" }))}${theme.fg("text", `${entry.principalOutstanding} ${a}`)} ${theme.fg("dim", `· ${t({ en: "total", ja: "総額" })} ${entry.totalValueOutstanding}`)}`,
      ...(entry.fullPayment
        ? [`${label(theme, t({ en: "close now", ja: "今返すと" }))}${theme.fg("text", `≈ ${entry.fullPayment.amount} ${a}`)} ${theme.fg("dim", `· ${entry.fullPayment.saves.startsWith("-") ? t({ en: `costs ${entry.fullPayment.saves.slice(1)} more`, ja: `予定より ${entry.fullPayment.saves.slice(1)} 多い` }) : t({ en: `saves ${entry.fullPayment.saves}`, ja: `予定より ${entry.fullPayment.saves} 少ない` })}`)}`]
        : []),
      `${label(theme, t({ en: "rates", ja: "金利" }))}${theme.fg("muted", `${entry.interestRatePercent}% · ${t({ en: "late", ja: "延滞" })} ${entry.lateInterestRatePercent}% · ${t({ en: "close", ja: "早期完済" })} ${entry.closeInterestRatePercent}%`)}`,
      `${label(theme, t({ en: "options", ja: "オプション" }))}${mark(theme, entry.fullPaymentAllowed)} ${theme.fg("muted", t({ en: "full repayment", ja: "一括返済" }))}  ${mark(theme, entry.overpaymentAllowed)} ${theme.fg("muted", t({ en: "overpayment", ja: "超過返済" }))}`,
      `${label(theme, t({ en: "borrower", ja: "借り手" }))}${theme.fg("text", entry.borrower)}`,
      `${label(theme, t({ en: "broker", ja: "ブローカー" }))}${theme.fg("muted", entry.brokerId)}`,
    ],
  };
}

/** `/xrp lending [id]`: the amendments, then the vault, broker or loan. At most about 20 lines. */
export function renderLending({ theme, width, view }: { theme: Paint; width: number; view: LendingView }): string[] {
  const amendments = `${view.amendments
    .map((a) => `${a.enabled === null ? theme.fg("dim", "?") : mark(theme, a.enabled)} ${theme.fg("text", a.name)}`)
    .join(theme.fg("dim", " · "))}`;
  const entry = view.entry;
  /** As formatLending decides it: LendingProtocolV1_1 adds to the other two, and says nothing about whether vaults exist. */
  const enabled = (name: (typeof LENDING_AMENDMENTS)[number]) => view.amendments.find((a) => a.name === name)?.enabled;
  const body = ((): Body => {
    if (!entry) {
      const on = enabled("SingleAssetVault") !== false;
      const message = on
        ? t({ en: "Give a vault, broker or loan id: /xrp lending <id>", ja: "Vault・ブローカー・ローンの ID を指定: /xrp lending <id>" })
        : t({ en: "Not enabled here: no vault or loan can exist yet. xrpl:devnet has them.", ja: "このネットワークでは未有効のため、Vault もローンもまだ存在しません。xrpl:devnet にはあります。" });
      return { title: t({ en: "vaults and lending", ja: "Vault とレンディング" }), lines: wrapped(theme.fg(on ? "text" : "warning", message), width) };
    }
    if (entry.kind === "absent" || entry.kind === "other") {
      let message = t({ en: "Not in this ledger: never created, deleted, or on another network.", ja: "このレジャーにはありません（未作成・削除済み・別ネットワーク）。" });
      if (entry.kind === "other") message = t({ en: `This is a ${entry.type}, not a vault, broker or loan.`, ja: `これは ${entry.type} で、Vault・ブローカー・ローンではありません。` });
      else if (enabled("SingleAssetVault") === false) message = t({ en: "Not enabled here: no such object can exist yet. xrpl:devnet has them.", ja: "このネットワークでは未有効のため、この種のオブジェクトはまだ存在しません。xrpl:devnet にはあります。" });
      return { title: shorten(entry.id), lines: wrapped(theme.fg("warning", message), width) };
    }
    if (entry.kind === "vault") return vaultBody({ theme, width, entry });
    if (entry.kind === "broker") return brokerBody({ theme, width, entry });
    return loanBody({ theme, entry });
  })();
  return panel({
    theme,
    network: view.network,
    title: body.title,
    right: ledgerText(view.ledgerIndex),
    note: `${hostOf(view.rpc)} · ${when(view.closeTime)}`,
    lines: [amendments, null, ...body.lines],
    width,
  });
}

const MAX_ROWS = 13;

/** `/xrp positions [r...]`: one line per position, sections with nothing collapsed into one summary line. At most 24 lines. */
export function renderPositions({ theme, width, view }: { theme: Paint; width: number; view: PositionsView }): string[] {
  const sections: { title: string; rows: string[] }[] = [
    {
      title: t({ en: "offers", ja: "注文" }),
      rows: view.offers.map(
        (o) =>
          `${theme.fg("text", `${o.gives.value} ${o.gives.assetName}`)} ${theme.fg("dim", "→")} ${theme.fg("text", `${o.wants.value} ${o.wants.assetName}`)}${o.tfSell ? theme.fg("dim", " tfSell") : ""} ${theme.fg(o.funded === "funded" ? "dim" : "warning", FUNDED[o.funded])}${o.expired ? theme.fg("error", ` ${t({ en: "expired", ja: "期限切れ" })}`) : ""}`,
      ),
    },
    {
      title: "LP",
      rows: view.lpTokens.map(
        (l) =>
          `${theme.fg("text", shorten(l.ammAccount))} ${theme.fg("muted", `${l.poolSharePercent === null ? "—" : `${Number(l.poolSharePercent.toPrecision(3))}%`}`)} ${theme.fg("dim", l.redeemable ? l.redeemable.map((r) => `${shortNumber(r.value)} ${r.assetName}`).join(" + ") : "")}`,
      ),
    },
    {
      title: t({ en: "vault shares", ja: "Vault シェア" }),
      rows: view.vaultShares.map((s) => `${theme.fg("text", shorten(s.vaultId))} ${theme.fg("muted", `≈ ${shortNumber(s.valueEstimate)} ${s.assetName}`)} ${theme.fg("dim", PHASE[s.phase])}`),
    },
    {
      title: t({ en: "vaults owned", ja: "所有 Vault" }),
      rows: view.vaultsOwned.map((v) => `${theme.fg("text", shorten(v.id))} ${theme.fg("muted", `${v.assetsTotal} ${v.assetName}`)} ${theme.fg("dim", PHASE[v.phase])}`),
    },
    {
      title: t({ en: "brokers", ja: "ブローカー" }),
      rows: view.brokersOwned.map((b) => `${theme.fg("text", shorten(b.id))} ${theme.fg("muted", `${t({ en: "debt", ja: "債務" })} ${b.debtTotal} ${b.assetName}`)} ${b.coverMet ? theme.fg("dim", t({ en: "cover ok", ja: "カバー充足" })) : theme.fg("error", t({ en: "cover low", ja: "カバー不足" }))}`),
    },
    {
      title: t({ en: "loans", ja: "借入" }),
      rows: view.loans.map((l) => `${theme.fg("text", shorten(l.id))} ${theme.fg("muted", `${l.principalOutstanding} ${l.assetName}`)} ${status(theme, l.status)} ${theme.fg("dim", when(l.nextDue))}${l.latePaymentEstimate === null ? "" : theme.fg("warning", ` ≈ ${shortNumber(l.latePaymentEstimate)} ${l.assetName}+ · tfLoanLatePayment`)}`),
    },
  ];
  const titleW = Math.max(...sections.map((s) => visibleWidth(s.title))) + 2;
  const empty = sections.filter((s) => !s.rows.length).map((s) => s.title);
  const lines: string[] = [];
  let budget = MAX_ROWS;
  // Every section with something keeps at least one line, so the panel can exceed MAX_ROWS by up to five lines.
  for (const section of sections.filter((s) => s.rows.length)) {
    const room = Math.max(1, budget);
    const kept = section.rows.length <= room ? section.rows.length : room - 1;
    const shown = kept === section.rows.length ? section.rows : [...section.rows.slice(0, kept), theme.fg("dim", `+${section.rows.length - kept}`)];
    budget -= shown.length;
    lines.push(...shown.map((row, i) => `${theme.fg("muted", pad(i ? "" : section.title, titleW))}${row}`));
  }
  return panel({
    theme,
    network: view.network,
    title: `${t({ en: "positions", ja: "ポジション" })} ${shorten(view.account)}`,
    right: ledgerText(view.ledgerIndex),
    note: `${hostOf(view.rpc)} · ${when(view.closeTime)}`,
    lines: [
      ...(lines.length ? lines : [theme.fg("dim", t({ en: "no DEX, AMM, vault or lending positions", ja: "DEX・AMM・Vault・レンディングのポジションはありません" }))]),
      ...(empty.length && lines.length ? [theme.fg("dim", `${t({ en: "none", ja: "なし" })}: ${empty.join(", ")}`)] : []),
      ...(view.truncated.length ? [theme.fg("warning", t({ en: `lists cut: ${view.truncated.length} (xrpl_positions says which)`, ja: `省略したリスト: ${view.truncated.length} 件（詳細は xrpl_positions）` }))] : []),
    ],
    width,
  });
}
