import { arr, compile, int, obj, str } from "@earendil-works/pi-schema";
import { decodeAccountId } from "xrp-dev/address";
import { autofill, NETWORK_PRESETS, type RpcClient } from "xrp-dev/client";
import { decode, encode, type TxJson, verifyTransaction } from "xrp-dev/codec";
import { bytesToHex } from "xrp-dev/crypto";
import { currentLedger, definitionsOf, type Network } from "./ledger.ts";
import { t } from "../i18n.ts";
import { OpenFee } from "../defi/simulate.ts";
import type { Preview } from "./preview.ts";
import { approvedInTime, assertKeyMaySign, dryRun, dryRunFee, maxFeeDrops, SignerEntry, type SignOutcome, type Signer, submitted, toApprove } from "./sign.ts";

/** About a day: every signer needs time, and the first one fixes the last ledger for all. */
const HANDOFF_LEDGERS = 20_000;

const Signers = compile(arr(SignerEntry));

export interface SignerList {
  quorum: number;
  weights: Map<string, number>;
}

const SignerLists = compile(
  obj(
    {
      account_data: obj(
        { signer_lists: arr(obj({ SignerQuorum: int(), SignerEntries: arr(obj({ SignerEntry: obj({ Account: str(), SignerWeight: int() }, { open: true }) }, { open: true })) }, { open: true })) },
        { open: true },
      ),
    },
    { open: true },
  ),
);

/** Who may sign for an account together, from the last validated ledger; undefined when it has no signer list. */
async function readSignerList({ client, account, signal }: { client: RpcClient; account: string; signal?: AbortSignal }): Promise<SignerList | undefined> {
  const answer = SignerLists.validate(await client.request("account_info", { account, signer_lists: true, ledger_index: "validated" }, { signal }));
  if (!answer.ok) throw new Error("The node sent an unexpected signer list.");
  const [list] = answer.value.account_data.signer_lists;
  return list && { quorum: list.SignerQuorum, weights: new Map(list.SignerEntries.map(({ SignerEntry: entry }) => [entry.Account, entry.SignerWeight])) };
}

/**
 * Adds this wallet's signature to a transaction several accounts sign, and submits it once their weights reach the
 * quorum. The first signer fixes every field; the others check and sign the same bytes.
 */
export async function multisign({
  signer,
  network,
  client,
  tx,
  approve,
  signal,
}: {
  signer: Signer;
  network: Network;
  client: RpcClient;
  tx: TxJson;
  approve(shown: Preview): Promise<boolean>;
  signal?: AbortSignal;
}): Promise<SignOutcome> {
  if (typeof tx.Account !== "string") throw new Error("Name the shared account in Account: the one the signers sign for.");
  if (tx.TxnSignature !== undefined) throw new Error("This transaction has a single signature already; a multisigned one has only Signers.");
  if (tx.TransactionType === "LoanSet") throw new Error("xrpler does not multisign a LoanSet: it also needs the counterparty's signature, which xrpl_multisign cannot add. Nothing was signed.");
  const definitions = definitionsOf(network);
  const { Signers: given = [], ...body } = tx;
  const checked = Signers.validate(given);
  if (!checked.ok) throw new Error("Signers is not a list of signatures.");
  const signatures = checked.value;
  if (signatures.some(({ Signer }) => Signer.Account === signer.address)) throw new Error(`${signer.address} has signed this already. Pass it to the next signer.`);
  // Before verifyTransaction, which fails on a duplicate too, but would blame a change after signing.
  if (new Set(signatures.map(({ Signer }) => Signer.Account)).size !== signatures.length) throw new Error("The same account has signed twice: the ledger would refuse it, and its weight counts once.");

  const list = await readSignerList({ client, account: tx.Account, signal });
  if (!list) throw new Error(`${tx.Account} has no signer list on ${network}. Its owner sets one with a SignerListSet in another wallet: xrpler signs nothing that changes who controls an account.`);
  if (!list.weights.has(signer.address)) throw new Error(`${signer.address} is not on the signer list of ${tx.Account}.`);
  const strangers = signatures.filter(({ Signer }) => !list.weights.has(Signer.Account)).map(({ Signer }) => Signer.Account);
  if (strangers.length) throw new Error(`Signed by accounts that are not on the signer list: ${strangers.join(", ")}.`);

  const now = await currentLedger(client);
  let common: TxJson;
  let simulation: Awaited<ReturnType<typeof dryRun>>;
  if (signatures.length) {
    common = { ...body, SigningPubKey: "" };
    if (!verifyTransaction(encode({ ...common, Signers: signatures }, definitions), definitions)) {
      throw new Error("A signature does not match this transaction: it was changed after signing. Nothing was signed.");
    }
    if (now !== undefined && typeof common.LastLedgerSequence === "number" && common.LastLedgerSequence < now) throw new Error(`This transaction expired at ledger ${common.LastLedgerSequence} (now ${now}). Start again.`);
    // verifyTransaction checks each signature against the key beside it, not whose key that is.
    await Promise.all(signatures.map((entry) => assertKeyMaySign({ entry, client, network, signal })));
    simulation = await dryRun({ tx: common, network, client, signal });
  } else {
    // Left out, autofill would set its own of about 80 seconds, too short for anyone else to sign.
    if (body.LastLedgerSequence === undefined) {
      if (now === undefined) throw new Error("The node would not say the current ledger, so the transaction cannot get a LastLedgerSequence. Set one yourself. Nothing was signed.");
      body.LastLedgerSequence = now + HANDOFF_LEDGERS;
    }
    const { Fee: given, ...unpriced } = body;
    simulation = await dryRun({ tx: unpriced, network, client, signal });
    const [filled, fee] = await Promise.all([
      autofill(client, unpriced, { signal, definitions, networkId: NETWORK_PRESETS[network].networkId, maxFeeDrops: maxFeeDrops(body) }),
      client.request("fee", {}, { signal }).then((answer) => OpenFee.validate(answer)),
    ]);
    if (!fee.ok) throw new Error("The node would not say the base fee, so the signers' share of the fee is unknown. Nothing was signed.");
    // autofill's Fee is what this type costs (a reserve for some); each signature costs one base fee more. Enough for everyone on the list to sign.
    const base = BigInt(fee.value.drops.open_ledger_fee);
    const minimum = BigInt(dryRunFee({ tx: unpriced, prepared: filled, network, simulation }) ?? String(filled.Fee)) + base * BigInt(list.weights.size);
    if (given !== undefined && BigInt(String(given)) < minimum) {
      throw new Error(`Fee ${String(given)} is below the ${minimum} drops this transaction needs with ${list.weights.size} signers on the list. Nothing was signed.`);
    }
    common = { ...filled, SigningPubKey: "", Fee: String(given ?? minimum) };
  }
  // The cap of one signature, not per signer: a large list must not unlock a fee a single signer would be refused.
  const cap = maxFeeDrops(body);
  if (BigInt(String(common.Fee ?? 0)) > cap) throw new Error(`Fee ${String(common.Fee)} is over xrpler's cap of ${cap} drops. Nothing was signed.`);
  // Without one, signatures handed around could be submitted at any time, however late.
  if (typeof common.LastLedgerSequence !== "number") throw new Error("This transaction has no LastLedgerSequence: set one, as the first signer. Nothing was signed.");

  const weight = (accounts: string[]) => accounts.reduce((sum, account) => sum + (list.weights.get(account) ?? 0), 0);
  const signed = [...signatures.map(({ Signer }) => Signer.Account), signer.address];
  const reached = weight(signed);
  const complete = reached >= list.quorum;

  const shown = await toApprove({ tx: common, network, client, ledgerIndex: now, simulation, address: tx.Account, signal });
  shown.rows.push(["Signatures", `${signed.length - 1} so far, yours makes weight ${reached} of ${list.quorum}`]);
  shown.warnings.push(complete ? t({ en: `You sign for ${tx.Account}, and your signature completes the quorum: it is submitted at once.`, ja: `${tx.Account} のために署名します。あなたの署名で必要な重みに達し、すぐに送信されます。` }) : t({ en: `You sign for ${tx.Account}. Nothing is submitted until the other signers reach weight ${list.quorum}.`, ja: `${tx.Account} のために署名します。署名の重みが ${list.quorum} に達するまで送信されません。` }));
  if (!(await approvedInTime({ approve, shown, last: common.LastLedgerSequence, client, signal }))) return { status: "declined" };

  const mine = (decode(signer.sign(common, { definitions, multisign: true }).tx_blob, definitions) as { Signers: SignerEntry[] }).Signers;
  // The ledger takes Signers in the order of their account ids, not of their addresses.
  const ordered = [...signatures, ...mine].sort((a, b) => (accountId(a) < accountId(b) ? -1 : 1));
  const full: TxJson = { ...common, Signers: ordered };
  if (complete) return submitted({ blob: encode(full, definitions), network, client, signal });
  return {
    status: "awaiting signers",
    network,
    account: tx.Account,
    weight: reached,
    quorum: list.quorum,
    missing: [...list.weights.keys()].filter((account) => !signed.includes(account)),
    lastLedgerSequence: Number(common.LastLedgerSequence),
    tx_json: full,
  };
}

const accountId = ({ Signer }: SignerEntry): string => bytesToHex(decodeAccountId(Signer.Account));
