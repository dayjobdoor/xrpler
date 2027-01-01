import { arr, compile, int, lit, map, nullable, obj, opt, type Static, str, union, unknown } from "@earendil-works/pi-schema";
import { publicKeyToAddress } from "xrp-dev/address";
import { autofill, ClientError, NETWORK_ID_REQUIRED_ABOVE, NETWORK_PRESETS, type RpcClient, submitAndWait } from "xrp-dev/client";
import { decode, encode, hashTransaction, type TxJson, verifyTransaction } from "xrp-dev/codec";
import { signingRefusal, type Wallet } from "xrp-dev/wallet";
import { assetId } from "../defi/asset.ts";
import { readAssetScale } from "../defi/metadata.ts";
import { RESERVE_FEE, type Simulation, simulate, verdict } from "../defi/simulate.ts";
import { t } from "../i18n.ts";
import { currentLedger, definitionsOf, explorerUrl, isNodeError, isXahau, type Network } from "./ledger.ts";
import { mptIssuances, type Preview, preview } from "./preview.ts";

/**
 * What a sign request came to: the tool's structuredContent and its `details`. pi re-renders results from session
 * files, which may come from another xrpler version, so the renderer checks them against this schema instead of trusting a cast.
 * A submit that fails (expired, rejected, timeout) throws instead.
 */
export const SignOutcome = union([
  obj({ status: lit("declined") }),
  obj({
    status: lit("validated"),
    network: str(),
    hash: str(),
    transactionResult: str({ description: "tesSUCCESS, or a tec code: applied, fee spent, no effect" }),
    ledgerIndex: nullable(int({ description: "The validated ledger holding it" })),
    explorer: str(),
  }),
  obj(
    {
      status: lit("awaiting counterparty"),
      network: str(),
      counterparty: str(),
      lastLedgerSequence: int(),
      tx_json: map(unknown()),
    },
    { description: "A LoanSet signed by this wallet only. Nothing was submitted: the counterparty signs this tx_json next, before the last ledger" },
  ),
  obj(
    {
      status: lit("awaiting signers"),
      network: str(),
      account: str(),
      weight: int({ description: "Signed so far" }),
      quorum: int(),
      missing: arr(str({ description: "On the signer list and not signed yet; not all are needed" })),
      lastLedgerSequence: int(),
      tx_json: map(unknown()),
    },
    { description: "A multisigned transaction below its quorum. Nothing was submitted: another signer passes this tx_json to xrpl_multisign" },
  ),
]);
export type SignOutcome = Static<typeof SignOutcome>;

/** The most xrpler pays as a fee for this transaction's type: 0.1 XRP, autofill's own default, or 2 XRP where a reserve is burned as the fee. */
export const maxFeeDrops = (tx: TxJson): bigint => (RESERVE_FEE.has(String(tx.TransactionType)) ? 2_000_000n : 100_000n);

/** The fee the node's dry run asks for, when it is above what autofill set and `tx` named no Fee of its own; throws above the cap. */
export function dryRunFee({ tx, prepared, network, simulation }: { tx: TxJson; prepared: TxJson; network: Network; simulation: DryRun }): string | undefined {
  // autofill asks for the plain fee; the node's own dry run knows what this type costs (AMMCreate, a second signature).
  if (tx.Fee !== undefined || isXahau(network) || !("feeDrops" in simulation) || simulation.feeDrops === undefined || BigInt(simulation.feeDrops) <= BigInt(String(prepared.Fee))) return undefined;
  const cap = maxFeeDrops(tx);
  if (BigInt(simulation.feeDrops) > cap) throw new Error(`The node asks for a fee of ${simulation.feeDrops} drops, over xrpler's cap of ${cap} drops for ${String(tx.TransactionType)}. Nothing was signed.`);
  return simulation.feeDrops;
}
/** About an hour: a LoanSet travels to the other party for its signature, so autofill's 20 ledgers would expire first. */
const HANDOFF_LEDGERS = 900;

export type Signer = Pick<Wallet, "address" | "publicKey" | "sign"> & { counterSign(tx: TxJson): { SigningPubKey: string; TxnSignature: string } };

interface Request {
  signer: Signer;
  network: Network;
  client: RpcClient;
  tx: TxJson;
  /** Throws when the signer's account is known not to be funded. */
  assertFunded(): Promise<void>;
  /** Shows the preview to the user; nothing is signed unless it resolves true. */
  approve(shown: Preview): Promise<boolean>;
  signal?: AbortSignal;
}

/** Fills, dry-runs, shows, and only when approved signs and submits. */
export async function signAndSubmit(request: Request): Promise<SignOutcome> {
  const { signer, network, client, approve, signal } = request;
  const tx: TxJson = { ...request.tx };
  if (tx.Signers !== undefined) throw new Error("This transaction carries Signers: a multisigned one goes through xrpl_multisign. Nothing was signed.");
  if (tx.TransactionType === "LoanSet" && tx.TxnSignature !== undefined) return counterSignAndSubmit(request);
  tx.Account ??= signer.address;
  if (tx.Account !== signer.address) throw new Error(`The transaction is for ${String(tx.Account)}; this wallet is ${signer.address}.`);
  // Until its funding validates, a new account's Sequence is a guess from the open ledger and can be one short.
  await request.assertFunded();

  const counterparty = tx.TransactionType === "LoanSet" ? await loanCounterparty({ tx, client, signal }) : undefined;
  const handoff = counterparty !== undefined && counterparty !== signer.address;
  if (handoff && tx.LastLedgerSequence === undefined) {
    const now = await currentLedger(client);
    if (now === undefined) throw new Error("The node would not say the current ledger, so the loan terms cannot get a LastLedgerSequence. Set one yourself. Nothing was signed.");
    tx.LastLedgerSequence = now + HANDOFF_LEDGERS;
  }

  const definitions = definitionsOf(network);
  const simulation = await dryRun({ tx, network, client, signal });
  // autofill sets NetworkID only when told the network's id, and Xahau's nodes refuse transactions without it.
  const prepared = await autofill(client, tx, { signal, definitions, networkId: NETWORK_PRESETS[network].networkId, maxFeeDrops: maxFeeDrops(tx) });
  prepared.Fee = dryRunFee({ tx, prepared, network, simulation }) ?? prepared.Fee;

  const shown = await toApprove({ tx: prepared, network, client, ledgerIndex: await currentLedger(client), simulation, address: signer.address, signal });
  if (handoff) shown.warnings.push(t({ en: `Signs the loan terms for ${counterparty} to countersign; nothing is submitted yet. They can submit it until ledger ${String(prepared.LastLedgerSequence)}.`, ja: `ローンの条件に署名し、${counterparty} の連署を待ちます。まだ送信はしません。相手はレジャー ${String(prepared.LastLedgerSequence)} まで送信できます。` }));
  if (!(await approvedInTime({ approve, shown, last: prepared.LastLedgerSequence, client, signal }))) return { status: "declined" };

  const signed = signer.sign(prepared, { definitions });
  if (counterparty === undefined) return submitted({ blob: signed.tx_blob, network, client, signal });
  const first = decode(signed.tx_blob, definitions);
  if (handoff) return { status: "awaiting counterparty", network, counterparty, lastLedgerSequence: Number(first.LastLedgerSequence), tx_json: first };
  return submitted({ blob: encode({ ...first, CounterpartySignature: signer.counterSign(first) }, definitions), network, client, signal });
}

export const SignerEntry = obj({ Signer: obj({ Account: str(), SigningPubKey: str(), TxnSignature: str() }) });
export type SignerEntry = Static<typeof SignerEntry>;

const SignerAccount = compile(obj({ account_data: obj({ Flags: int(), RegularKey: opt(str()) }, { open: true }) }, { open: true }));
const LSF_DISABLE_MASTER = 0x00100000;

/**
 * Throws unless the ledger would take this key for the account the signature names, as rippled's checkMultiSign does:
 * its master key while enabled, its regular key, or the master key of an account that is not on the ledger.
 */
export async function assertKeyMaySign({ entry, client, network, signal }: { entry: SignerEntry; client: RpcClient; network: Network; signal?: AbortSignal }): Promise<void> {
  const account = entry.Signer.Account;
  const keyAddress = publicKeyToAddress(entry.Signer.SigningPubKey);
  const json = await client.request("account_info", { account, ledger_index: "validated" }, { signal }).catch((error: unknown) => {
    if (isNodeError(error, "actNotFound")) return undefined;
    throw error;
  });
  if (json === undefined) {
    if (keyAddress === account) return;
    throw new Error(`A signature is by a key that may not sign for ${account}: the account is not on ${network}, so only its master key may. Nothing was signed.`);
  }
  const answer = SignerAccount.validate(json);
  if (!answer.ok) throw new Error(`The node sent an unexpected answer for the signer ${account}.`);
  const { Flags, RegularKey } = answer.value.account_data;
  if (keyAddress === account) {
    if (Flags & LSF_DISABLE_MASTER) throw new Error(`${account} signed with its master key, but that master key is disabled on ${network}. Nothing was signed.`);
  } else if (RegularKey !== keyAddress) {
    throw new Error(`A signature is by a key that may not sign for ${account}: it is neither its master key nor its regular key on ${network}. Nothing was signed.`);
  }
}

/** The second half of a LoanSet: the other party's signed terms, checked, shown, countersigned and submitted. */
async function counterSignAndSubmit({ signer, network, client, tx, approve, signal }: Request): Promise<SignOutcome> {
  const { CounterpartySignature: _replaced, ...first } = tx;
  const definitions = definitionsOf(network);
  const blob = encode(first, definitions);
  if (!verifyTransaction(blob, definitions)) throw new Error("The other party's signature does not match these terms: they were changed after signing, or the signature is incomplete. Nothing was signed.");
  const counterparty = await loanCounterparty({ tx: first, client, signal });
  if (counterparty !== signer.address) throw new Error(`This loan needs the signature of ${counterparty}; this wallet is ${signer.address}.`);
  await assertKeyMaySign({ entry: { Signer: { Account: String(first.Account), SigningPubKey: String(first.SigningPubKey), TxnSignature: String(first.TxnSignature) } }, client, network, signal });
  const now = await currentLedger(client);
  if (now !== undefined && typeof first.LastLedgerSequence === "number" && first.LastLedgerSequence < now) {
    throw new Error(`These terms expired at ledger ${first.LastLedgerSequence} (now ${now}). ${String(first.Account)} has to sign them again.`);
  }

  const shown = await toApprove({ tx: first, network, client, ledgerIndex: now, simulation: await dryRun({ tx: first, network, client, signal }), address: signer.address, signal });
  shown.warnings.push(t({ en: `You countersign as the loan's counterparty; ${String(first.Account)} has signed these exact terms.`, ja: `ローンの相手方として連署します。${String(first.Account)} はこの条件のとおりに署名済みです。` }));
  if (!(await approvedInTime({ approve, shown, last: first.LastLedgerSequence, client, signal }))) return { status: "declined" };
  return submitted({ blob: encode({ ...first, CounterpartySignature: signer.counterSign(first) }, definitions), network, client, signal });
}

/**
 * Asks the user; false when they decline. The dialog waits for as long as they do, so a yes given after the last ledger
 * throws: signing then would hand on or submit something that can never validate.
 */
export async function approvedInTime({ approve, shown, last, client, signal }: { approve: Request["approve"]; shown: Preview; last: unknown; client: RpcClient; signal?: AbortSignal }): Promise<boolean> {
  if (!(await approve(shown))) return false;
  signal?.throwIfAborted();
  const now = typeof last === "number" ? await currentLedger(client) : undefined;
  if (now !== undefined && now > Number(last)) throw new Error(`The approval came too late: this transaction could validate only until ledger ${String(last)} (now ${now}). Nothing was submitted. Ask for it again for a fresh preview.`);
  return true;
}

export async function submitted({ blob, network, client, signal }: { blob: string; network: Network; client: RpcClient; signal?: AbortSignal }): Promise<SignOutcome> {
  // Cancelled while the dialog was open or the key was signing: nothing has left this machine yet.
  signal?.throwIfAborted();
  let asked = false;
  let firstAnswer: string | undefined;
  // submitAndWait keeps the node's first answer to itself unless the transaction validates.
  const watched: RpcClient = {
    request: async (method, params, options) => {
      if (method === "submit") asked = true;
      const answer = await client.request(method, params, options);
      const code = (answer as { engine_result?: unknown } | null)?.engine_result;
      if (method === "submit" && typeof code === "string") firstAnswer = code;
      return answer;
    },
  };
  let result: Awaited<ReturnType<typeof submitAndWait>>;
  try {
    result = await submitAndWait(watched, blob, { signal, definitions: definitionsOf(network) });
  } catch (error) {
    if (!asked) throw error;
    // rejected and expired are final; a node's error answer to the submit itself means it took nothing.
    if (error instanceof ClientError && (error.reason === "rejected" || error.reason === "expired" || (firstAnswer === undefined && error.reason === "rippled_error"))) throw error;
    const { message } = error as Error;
    const hash = hashTransaction(blob);
    const last = decode(blob, definitionsOf(network)).LastLedgerSequence;
    const sent =
      firstAnswer === undefined
        ? `May have been submitted to ${network} as ${hash}: the node gave no usable answer (${message}).`
        : `Submitted to ${network} as ${hash}; the node first answered ${firstAnswer}, but it is not validated yet (${message}).`;
    const until = typeof last === "number" ? `It can still validate until ledger ${last}.` : "It has no LastLedgerSequence, so it can still validate at any time.";
    throw new Error(`${sent} ${until} Look up ${hash} with xrpl_tx before sending it again.`, { cause: error });
  }
  return {
    status: "validated",
    network,
    hash: result.hash,
    transactionResult: result.transaction_result,
    ledgerIndex: typeof result.tx.ledger_index === "number" ? result.tx.ledger_index : null,
    explorer: explorerUrl({ network, kind: "tx", id: result.hash }),
  };
}

const LoanBroker = compile(obj({ node: obj({ LedgerEntryType: lit("LoanBroker"), Owner: str() }, { open: true }) }, { open: true }));

/** Who must sign a LoanSet beside its Account: the Counterparty field, else the loan broker's owner (XLS-66 §3.8.3). */
async function loanCounterparty({ tx, client, signal }: { tx: TxJson; client: RpcClient; signal?: AbortSignal }): Promise<string> {
  if (typeof tx.Counterparty === "string") return tx.Counterparty;
  const broker = LoanBroker.validate(await client.request("ledger_entry", { index: tx.LoanBrokerID, ledger_index: "validated" }, { signal }));
  if (!broker.ok) throw new Error(`LoanBrokerID ${String(tx.LoanBrokerID)} is not a loan broker on this network.`);
  if (broker.value.node.Owner === tx.Account) throw new Error("You own this loan broker: set Counterparty to the borrower's address.");
  return broker.value.node.Owner;
}

type DryRun = Simulation | { failed: string };

const CHANGES_CONTROL = "it changes who controls the account.";
/** signingRefusal decides but words its reason in Japanese; the model reads English. A type missing here is still refused. */
const REFUSAL_REASONS = new Map([
  ["Batch", "its inner transactions cannot be checked one by one."],
  ["Import", "the transaction inside its XPOP cannot be read, or brings over who controls the account."],
  ["SetRegularKey", CHANGES_CONTROL],
  ["SignerListSet", CHANGES_CONTROL],
  ["DelegateSet", CHANGES_CONTROL],
  ["SetHook", CHANGES_CONTROL],
]);

function assertSignable(tx: TxJson): void {
  // xrp-dev signs a Batch since 0.1.0-beta.8; xrpler's preview cannot show its inner transactions yet.
  if (tx.TransactionType !== "Batch" && !signingRefusal(tx)) return;
  const type = String(tx.TransactionType);
  const reason = type === "AccountSet" && tx.SetFlag === 4 ? "asfDisableMaster changes who controls the account." : (REFUSAL_REASONS.get(type) ?? "xrp-dev's wallet refuses to.");
  throw new Error(`xrpler does not sign this ${type}: ${reason}`);
}

/**
 * A malformed transaction (tem) can never apply, and xrp-dev's Wallet signs nothing that changes who controls an account
 * (SignerListSet, SetRegularKey, disabling the master key, …): both stop here instead of asking the user to approve them.
 */
export async function dryRun({ tx, network, client, signal }: { tx: TxJson; network: Network; client: RpcClient; signal?: AbortSignal }): Promise<DryRun> {
  assertSignable(tx);
  // autofill keeps a NetworkID that is there: another network's would make a signature valid there, past the mainnet gate and warning.
  const id = NETWORK_PRESETS[network].networkId;
  if (tx.NetworkID !== undefined && (tx.NetworkID !== id || id <= NETWORK_ID_REQUIRED_ABOVE)) throw new Error(`NetworkID ${JSON.stringify(tx.NetworkID)} does not belong in a transaction for ${network}. Leave it out: xrpler fills it in. Nothing was signed.`);
  let simulation: Simulation;
  try {
    simulation = await simulate({ tx, network, client, signal });
  } catch (error) {
    // Not every node offers simulate; the preview then says that the outcome is unknown.
    return { failed: (error as Error).message };
  }
  if (simulation.result.startsWith("tem")) throw new Error(`${network} would refuse this transaction: ${simulation.result} ${simulation.message} Nothing was signed.`);
  return simulation;
}

/**
 * What the user is asked to approve: the filled-in transaction, its MPT amounts in whole units, and what the dry run says
 * it does to `address`. Throws for one that cannot be encoded, which could never be signed: nobody is asked about it.
 */
export async function toApprove({
  tx,
  network,
  client,
  ledgerIndex,
  simulation,
  address,
  signal,
}: {
  tx: TxJson;
  network: Network;
  client: RpcClient;
  ledgerIndex: number | undefined;
  simulation: DryRun;
  address: string;
  signal?: AbortSignal;
}): Promise<Preview> {
  // Shown as it will be signed: encoding rounds a long Number field.
  const definitions = definitionsOf(network);
  const canonical = decode(encode(tx, definitions), definitions) as TxJson;
  // readAssetScale takes the node's "no such issuance" as scale 0; to a signer that would be a guess, so it gets a plain error.
  const request = (method: string, params: object) =>
    client.request(method, params, { signal }).catch((cause: unknown) => {
      throw new Error("AssetScale not read", { cause });
    });
  const ids = mptIssuances(tx);
  const read = await Promise.allSettled(ids.map((id) => readAssetScale({ id, ledgerIndex: "validated", request })));
  const scales = new Map(read.flatMap((scale, i) => (scale.status === "fulfilled" ? [[ids[i]!, scale.value] as const] : [])));
  signal?.throwIfAborted();
  return withSimulation({ shown: preview({ tx: canonical, network, ledgerIndex, scales }), simulation, address });
}

function withSimulation({ shown, simulation, address }: { shown: Preview; simulation: DryRun; address: string }): Preview {
  if ("failed" in simulation) return { ...shown, warnings: [...shown.warnings, t({ en: `Could not dry-run it (${simulation.failed}): the outcome is unknown.`, ja: `試し実行ができませんでした（${simulation.failed}）。結果は分かりません。` })] };
  const { result, message, ledgerIndex, changes } = simulation;
  const mine = changes.filter((c) => c.account === address).map((c) => `${c.change.startsWith("-") ? "" : "+"}${c.change} ${assetId(c.asset)}`);
  return {
    rows: [...shown.rows, ["Dry run", `${result} at ledger ${ledgerIndex}${mine.length ? `; you: ${mine.join(", ")}` : ""}`]],
    warnings: verdict(result) === "succeeds" ? shown.warnings : [...shown.warnings, t({ en: `The dry run did not succeed: ${result} ${message}`, ja: `試し実行は成功しませんでした: ${result} ${message}` })],
  };
}
