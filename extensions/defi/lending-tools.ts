import { obj, opt, str } from "@earendil-works/pi-schema";
import { shorten } from "../text.ts";
import { isXahau, type Network } from "../wallet/ledger.ts";
import { type LendingView, LendingViewSchema, readLending } from "./lending.ts";
import { type PositionsView, PositionsViewSchema, readPositions } from "./positions.ts";
import { networkParam as network, type ReadTool, readTool } from "../tool.ts";

const price = (value: number | null): string => (value === null ? "none (no shares)" : String(Number(value.toPrecision(10))));

function sourceLine(view: { network: Network; rpc: string; ledgerIndex: number; closeTime: string }): string {
  return `${view.network}, validated ledger ${view.ledgerIndex} (closed ${view.closeTime}) via ${view.rpc}`;
}

export function formatLending(view: LendingView): string {
  const amendments = `Amendments: ${view.amendments.map((a) => `${a.name} ${a.enabled === null ? "unknown" : a.enabled ? "enabled" : "not enabled"}`).join(", ")}.`;
  const lines = [sourceLine(view), amendments];
  const entry = view.entry;
  if (!entry) {
    const off = (name: string) => view.amendments.find((a) => a.name === name)?.enabled === false;
    const next = "Pass `id` (64 hex) of a vault, loan broker or loan to read it; xrpl_positions lists an account's vault shares, vaults, brokers and loans.";
    lines.push(
      isXahau(view.network)
        ? "Xahau has no vaults or lending protocol: no vault, broker or loan can exist there. xrpl:devnet has them."
        : off("SingleAssetVault")
          ? `Vaults and lending are not enabled on ${view.network} yet: no vault, broker or loan can exist there. xrpl:devnet has them.`
          : off("LendingProtocol")
            ? `Vaults exist on ${view.network}, but LendingProtocol is not enabled: no broker or loan can exist there yet. xrpl:devnet has them. ${next}`
            : off("LendingProtocolV1_1")
              ? `LendingProtocolV1_1 is not enabled on ${view.network}: vaults are open-ended and count loan interest from the start. ${next}`
              : next,
    );
    return lines.join("\n");
  }
  if (entry.kind === "absent") return [...lines, entry.reason].join("\n");
  if (entry.kind === "other") return [...lines, `${entry.id} is a ${entry.type}, not a vault, loan broker or loan.`].join("\n");

  if (entry.kind === "vault") {
    const a = entry.assetName;
    const phase =
      entry.vaultKind === "open-ended"
        ? "open-ended (no phases)"
        : `closed-ended, ${entry.phase} phase (Subscription until ${entry.subscriptionDate}, Redemption from ${entry.redemptionDate})`;
    lines.push(
      `Vault ${entry.id}: ${entry.asset}, ${phase}.`,
      `Owner ${entry.owner}, pseudo-account ${entry.pseudoAccount}. ${entry.private ? `Private${entry.domainId ? `, domain ${entry.domainId}` : ""}` : "Public"}. ${entry.accounting === "cash-basis" ? "Cash-basis: loan interest counts in the total only once paid." : "Legacy accounting: scheduled loan interest counts in the total from the start."}`,
      `Assets: total ${entry.assetsTotal} ${a}, available ${entry.assetsAvailable}, lent ${entry.assetsLent}${entry.utilizationPercent === null ? "" : ` (${entry.utilizationPercent.toFixed(2)}% utilised)`}, unrealised loss ${entry.lossUnrealized}, cap ${entry.assetsMaximum ?? "none"}.`,
      `Shares (MPT ${entry.shareMptId}): ${entry.sharesOutstanding} outstanding; ${a} per share: deposit ${price(entry.depositSharePrice)}, withdrawal ${price(entry.withdrawalSharePrice)}.`,
      `Brokers: ${entry.brokers.length ? entry.brokers.map((b) => `${b.id} (debt ${b.debtTotal}, cover ${b.coverAvailable})`).join(", ") : "none"}${entry.brokersTruncated ? ", and more not read" : ""}.`,
      `Now: ${(["deposit", "withdraw", "lend"] as const).map((k) => `${k} ${entry[k].allowed ? "yes" : "no"}: ${entry[k].reason}`).join("; ")}.`,
    );
    return lines.join("\n");
  }

  if (entry.kind === "broker") {
    const a = entry.assetName;
    lines.push(
      `Loan broker ${entry.id} of vault ${entry.vaultId} (${entry.asset}). Owner ${entry.owner}, pseudo-account ${entry.pseudoAccount}.`,
      `Debt ${entry.debtTotal} ${a}, maximum ${entry.debtMaximum ?? "none"}. Cover ${entry.coverAvailable}, minimum ${entry.coverMinimum} (${entry.coverRateMinimumPercent}% of debt): ${entry.coverMet ? "met" : "NOT met, so fees go to the cover instead of the owner"}. Liquidation ${entry.coverRateLiquidationPercent}% of the minimum per default, management fee ${entry.managementFeePercent}% of interest.`,
      `Loans: ${entry.loanCount}${entry.loansTruncated ? ` (listing ${entry.loans.length})` : ""}`,
      ...entry.loans.map((l) => `- ${l.id} ${l.borrower} principal ${l.principalOutstanding} ${a}, ${l.status}${l.nextDue ? `, next due ${l.nextDue}` : ""}`),
    );
    return lines.join("\n");
  }

  const a = entry.assetName;
  const when: Record<typeof entry.status, string> = {
    current: `paid ahead; next payment due ${entry.nextDue}`,
    due: `next payment due ${entry.nextDue}`,
    late: `payment was due ${entry.nextDue}; the grace period of ${entry.gracePeriodSeconds} s still runs`,
    defaultable: `payment was due ${entry.nextDue} and the grace period is over: the broker can default it now`,
    defaulted: "defaulted; nothing more can be paid",
    paid: "fully paid; the borrower or broker can delete it with LoanDelete",
  };
  lines.push(
    `Loan ${entry.id}: borrower ${entry.borrower}, broker ${entry.brokerId}, vault ${entry.vaultId} (${entry.asset}).`,
    `Principal ${entry.principalOutstanding} ${a}, total value ${entry.totalValueOutstanding}, management fee ${entry.managementFeeOutstanding}.`,
    `Status ${entry.status}${entry.impaired ? " (impaired)" : ""}: ${when[entry.status]}. ${entry.paymentsRemaining} payments remaining, every ${entry.paymentIntervalSeconds} s, grace ${entry.gracePeriodSeconds} s.`,
  );
  if (entry.payFlag)
    lines.push(
      entry.payFlag.name === "none"
        ? `Next LoanPay: no flag, Amount ${entry.paymentAmount} ${a} covers it (periodic ${entry.periodicPayment} rounded up, plus service fee ${entry.loanServiceFee}); only what is due is taken.`
        : `Next LoanPay: Flags tfLoanLatePayment (${entry.payFlag.value}), Amount about ${entry.latePaymentEstimate} ${a} or more at the ledger's close: ${entry.paymentAmount} plus late fee ${entry.latePaymentFee} plus late interest, which grows every second.`,
      `In tx_json: "Amount": ${JSON.stringify(entry.loanPayAmount)}.`,
      `If every payment is on time: ${entry.scheduledLeft} ${a} still to pay, the last due ${entry.lastDue}.`,
      entry.fullPayment
        ? `Closing it now (tfLoanFullPayment, Flags ${entry.fullPayment.flag}) costs about ${entry.fullPayment.amount} ${a}, ${entry.fullPayment.saves.startsWith("-") ? `${entry.fullPayment.saves.slice(1)} more` : `${entry.fullPayment.saves} less`} than keeping to the schedule. LoanPay's Amount for it: ${JSON.stringify(entry.fullPayment.loanPayAmount)}, with 15 minutes of interest to spare; only what is due is taken.`
        : "Full early repayment (tfLoanFullPayment) is not allowed now.",
      `Overpayment (tfLoanOverpayment) ${entry.overpaymentAllowed ? "allowed" : "not allowed now"}.`,
    );
  lines.push(
    `Rates: interest ${entry.interestRatePercent}% a year, late ${entry.lateInterestRatePercent}% a year; charged once: close ${entry.closeInterestRatePercent}% of the principal left, overpayment ${entry.overpaymentInterestRatePercent}% of the amount overpaid.`,
  );
  return lines.join("\n");
}

export function formatPositions(view: PositionsView): string {
  const amount = (a: { value: string; assetName: string }) => `${a.value} ${a.assetName}`;
  const lines = [`Positions of ${view.account} on ${sourceLine(view)}`];
  const section = <T>(title: string, items: T[], line: (item: T) => string) => lines.push(`${title}: ${items.length ? "" : "none"}`, ...items.map((i) => `- ${line(i)}`));
  section("Offers", view.offers, (o) => `#${o.sequence ?? shorten(o.id)}: gives ${amount(o.gives)}, wants ${amount(o.wants)}${o.price === null ? "" : ` (${Number(o.price.toPrecision(8))} ${o.wants.assetName} per ${o.gives.assetName})`}${o.tfSell ? ", tfSell" : ""}, ${o.funded}${o.expires ? `, ${o.expired ? "expired" : "expires"} ${o.expires}` : ""}`);
  section("AMM LP tokens", view.lpTokens, (l) =>
    `${l.balance} of AMM ${l.ammAccount}${l.poolSharePercent === null ? "" : ` (${Number(l.poolSharePercent.toPrecision(4))}% of the pool)`}${l.redeemable ? `, redeemable about ${l.redeemable.map((r) => `${Number(r.value.toPrecision(10))} ${r.assetName}`).join(" + ")}` : ""}`,
  );
  section("Vault shares", view.vaultShares, (s) => `${s.shares} shares of vault ${s.vaultId} (${s.asset}, ${s.phase} phase)${s.valueEstimate === null ? "" : `, worth about ${Number(s.valueEstimate.toPrecision(10))} ${s.assetName}`}`);
  section("Vaults owned", view.vaultsOwned, (v) => `${v.id} ${v.asset}: total ${v.assetsTotal}, available ${v.assetsAvailable}, ${v.phase} phase`);
  section("Loan brokers owned", view.brokersOwned, (b) => `${b.id} of vault ${b.vaultId}: debt ${b.debtTotal} ${b.assetName}, cover ${b.coverAvailable} (${b.coverMet ? "met" : "below minimum"}), ${b.loanCount} loans`);
  const pay = (l: PositionsView["loans"][number]) =>
    l.payFlag?.name === "tfLoanLatePayment" ? `, pay about ${l.latePaymentEstimate} ${l.assetName} or more with tfLoanLatePayment (${l.payFlag.value})` : l.payFlag ? `, pay ${l.paymentAmount} ${l.assetName}` : "";
  section("Loans borrowed", view.loans, (l) => `${l.id}: principal ${l.principalOutstanding} ${l.assetName}, ${l.status}${l.nextDue ? `, next due ${l.nextDue}` : ""}${pay(l)}`);
  if (view.truncated.length) lines.push(`Cut: ${view.truncated.join("; ")}.`);
  return lines.join("\n");
}

export const lendingTools: ReadTool[] = [
  readTool({
    name: "xrpl_lending",
    label: "XRPL lending",
    description:
      "Single Asset Vaults (XLS-65) and the Lending Protocol (XLS-66): whether SingleAssetVault, LendingProtocol and LendingProtocolV1_1 are enabled on the network and, given an id, a vault (assets, phase, share prices, brokers, whether deposit, withdraw or lend is possible now), a loan broker (debt, first-loss cover against its minimum, loans) or a loan (status, next due date, the least LoanPay amount and the flag to use). Amounts are in whole units (XRP not drops, an MPT with its AssetScale applied); only loanPayAmount is in tx_json's. Reads only.",
    promptSnippet: "Vaults and loans: amendment state, a vault, loan broker or loan by id with what can be done now",
    promptGuidelines: [
      "Before building a VaultDeposit, VaultWithdraw, LoanSet or LoanPay, read the object with xrpl_lending: phases, cover and due dates decide whether it can succeed, and LoanPay needs its Amount and flag.",
    ],
    parameters: obj({ id: opt(str({ pattern: "^[0-9A-Fa-f]{64}$", description: "Vault, LoanBroker or Loan id (64 hex)" })), network }),
    output: LendingViewSchema,
    async run({ id, network }, context) {
      const view = await readLending({ network: network ?? context.network, id, signal: context.signal });
      return { text: formatLending(view), structured: view };
    },
  }),
  readTool({
    name: "xrpl_positions",
    label: "XRPL positions",
    description:
      "An account's DeFi positions in one validated ledger: open DEX offers (price, expiry, whether its balance funds them), AMM LP tokens with what they redeem for, vault shares with their value, vaults and loan brokers it owns, and loans it has borrowed. Amounts are in whole units (XRP not drops, an MPT with its AssetScale applied), not tx_json's. Long lists are cut and the answer says so.",
    promptSnippet: "An account's open offers, LP tokens, vault shares, vaults, brokers and loans",
    deferred: true,
    parameters: obj({ account: opt(str({ description: "r... address; in pi the default is the wallet's" })), network }),
    output: PositionsViewSchema,
    async run({ account, network }, context) {
      const view = await readPositions({ network: network ?? context.network, account: account || context.account, signal: context.signal });
      return { text: formatPositions(view), structured: view };
    },
  }),
];
