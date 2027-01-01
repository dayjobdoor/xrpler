import { describe, expect, test } from "bun:test";
import { encodeSeed } from "xrp-dev/address";
import { autofill, createRpcClient, NETWORK_PRESETS, type RpcClient, submitAndWait } from "xrp-dev/client";
import { decode, encode, encodeForMultisigning, encodeForSigning, type TxJson, verifyTransaction } from "xrp-dev/codec";
import { bytesToHex, ed25519, sha512Half } from "xrp-dev/crypto";
import { Wallet } from "xrp-dev/wallet";
import { multisign } from "../extensions/wallet/multisign.ts";
import type { Preview } from "../extensions/wallet/preview.ts";
import type { SignOutcome } from "../extensions/wallet/sign.ts";
import { notFound, party, signingNode } from "./signing.ts";

const live = process.env.XRPLER_LIVE === "1";
const network = "xrpl:testnet";

type Party = ReturnType<typeof party>;

const entries = (weights: [Party, number][]) => weights.map(([p, SignerWeight]) => ({ SignerEntry: { Account: p.address, SignerWeight } }));

/** A node whose shared account has this signer list; keeps what was submitted. Signers are not on the ledger unless `accounts` has them. */
function node({
  quorum,
  weights,
  ledger = 100,
  accounts = {},
  fee = "10",
}: { quorum: number; weights: [Party, number][]; ledger?: number; accounts?: Record<string, { Flags: number; RegularKey?: string } | Error>; fee?: string }) {
  return signingNode({
    ledger,
    answers: (params) => {
      const signer = weights.some(([p]) => p.address === params.account) ? (accounts[String(params.account)] ?? notFound("actNotFound")) : undefined;
      if (signer instanceof Error) throw signer;
      return {
        account_info: { account_data: signer ?? { Sequence: 5, signer_lists: weights.length ? [{ SignerQuorum: quorum, SignerEntries: entries(weights) }] : [] } },
        simulate: { engine_result: "tesSUCCESS", ledger_index: ledger, tx_json: { Fee: fee } },
        ledger_entry: { node: { LedgerEntryType: "MPTokenIssuance", AssetScale: 2 } },
      };
    },
  });
}

const yes = async () => true;
const pay = (Account: string) => ({ TransactionType: "Payment", Account, Destination: "rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", Amount: "1000000" });
const next = (outcome: SignOutcome): TxJson => {
  if (outcome.status !== "awaiting signers") throw new Error(outcome.status);
  return outcome.tx_json as TxJson;
};

describe("multisign", () => {
  test("signers add up in any order; the one who completes the quorum submits a transaction every signature fits", async () => {
    const shared = party().address;
    const people = [party("ed25519"), party("secp256k1"), party("ed25519")] as [Party, Party, Party];
    for (const order of [[0, 1], [1, 0], [2, 1]] as const) {
      const { client, blobs } = node({ quorum: 2, weights: people.map((p) => [p, 1]) });
      const first = await multisign({ signer: people[order[0]], network, client, tx: pay(shared), approve: yes });
      expect(first).toMatchObject({ status: "awaiting signers", weight: 1, quorum: 2, lastLedgerSequence: 20_100 });
      expect(first.status === "awaiting signers" && first.missing).toHaveLength(2);
      expect(blobs).toEqual([]);
      const shown: Preview[] = [];
      const done = await multisign({ signer: people[order[1]], network, client, tx: next(first), approve: async (p) => (shown.push(p), true) });
      expect(done).toMatchObject({ status: "validated", transactionResult: "tesSUCCESS" });
      expect(shown[0]!.warnings.join()).toContain("completes the quorum");
      expect(verifyTransaction(blobs[0]!)).toBe(true);
      // Four base fees: one, and one for each signer who could sign.
      expect(decode(blobs[0]!)).toMatchObject({ Account: shared, Fee: "40", SigningPubKey: "", Sequence: 5 });
    }
  });

  test("a Fee below one base fee per possible signature is refused before asking; a reserve fee is paid on top", async () => {
    const people = [party(), party(), party()] as const;
    const weights = people.map((p): [Party, number] => [p, 1]);
    const asked: Preview[] = [];
    const approve = async (p: Preview) => (asked.push(p), false);
    const { client } = node({ quorum: 2, weights });
    await expect(multisign({ signer: people[0], network, client, tx: { ...pay(party().address), Fee: "12" }, approve })).rejects.toThrow(
      "Fee 12 is below the 40 drops this transaction needs with 3 signers on the list. Nothing was signed.",
    );
    expect(asked).toEqual([]);
    const reserve = node({ quorum: 2, weights, fee: "200000" }).client;
    for (const tx of [
      { TransactionType: "AccountDelete", Account: party().address, Destination: party().address },
      { TransactionType: "AMMCreate", Account: party().address, Amount: "1000000", Amount2: { currency: "USD", issuer: party().address, value: "1" }, TradingFee: 500 },
    ]) {
      await multisign({ signer: people[0], network, client: reserve, tx, approve });
      expect(asked.at(-1)!.rows).toContainEqual(["Fee", "0.20003 XRP (200030 drops)"]);
    }
  });

  test("a Fee over one signature's cap is refused before asking, given, computed, or signed by an earlier signer", async () => {
    const [a, b, c] = [party(), party(), party()];
    const weights: [Party, number][] = [[a, 1], [b, 1], [c, 1]];
    const asked: Preview[] = [];
    const approve = async (p: Preview) => (asked.push(p), true);
    const { client, blobs } = node({ quorum: 2, weights });
    await expect(multisign({ signer: a, network, client, tx: { ...pay(party().address), Fee: "100001" }, approve })).rejects.toThrow(
      "Fee 100001 is over xrpler's cap of 100000 drops. Nothing was signed.",
    );
    // 99990 the node asks for, plus 10 for each of the three who could sign.
    await expect(multisign({ signer: a, network, client: node({ quorum: 2, weights, fee: "99990" }).client, tx: pay(party().address), approve })).rejects.toThrow(
      "Fee 100020 is over xrpler's cap of 100000 drops. Nothing was signed.",
    );
    const { Signers: _, ...first } = next(await multisign({ signer: a, network, client, tx: pay(party().address), approve: yes }));
    const costly = { ...first, Fee: "100001" };
    const { Signers } = decode(a.sign(costly, { multisign: true }).tx_blob) as { Signers: unknown[] };
    await expect(multisign({ signer: b, network, client, tx: { ...costly, Signers } as TxJson, approve })).rejects.toThrow(
      "Fee 100001 is over xrpler's cap of 100000 drops. Nothing was signed.",
    );
    expect([asked, blobs]).toEqual([[], []]);
  });

  test("a signature approved after the last ledger is not handed on", async () => {
    const [a, b] = [party(), party()];
    const { client } = node({ quorum: 2, weights: [[a, 1], [b, 1]] });
    let ledger = 100;
    const moving = { request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.resolve({ ledger_current_index: ledger }) : client.request(method, params)) } as unknown as RpcClient;
    const late = multisign({ signer: a, network, client: moving, tx: { ...pay(party().address), LastLedgerSequence: 120 }, approve: async () => ((ledger = 121), true) });
    await expect(late).rejects.toThrow("only until ledger 120 (now 121)");
  });

  test("a node that will not say the current ledger: nothing is signed with a deadline of 80 seconds", async () => {
    const [a, b] = [party(), party()];
    const { client } = node({ quorum: 2, weights: [[a, 1], [b, 1]] });
    const silent = { request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.reject(new Error("tooBusy")) : client.request(method, params)) } as unknown as RpcClient;
    const asked: Preview[] = [];
    const approve = async (p: Preview) => (asked.push(p), true);
    await expect(multisign({ signer: a, network, client: silent, tx: pay(party().address), approve })).rejects.toThrow("cannot get a LastLedgerSequence. Set one yourself");
    expect(asked).toEqual([]);
    expect(await multisign({ signer: a, network, client: silent, tx: { ...pay(party().address), LastLedgerSequence: 5000 }, approve })).toMatchObject({ lastLedgerSequence: 5000 });
  });

  test("a LoanSet is refused: its counterparty's signature cannot be added here", async () => {
    const a = party();
    const loan = { TransactionType: "LoanSet", Account: party().address, LoanBrokerID: "D".repeat(64), PrincipalRequested: "1", Counterparty: party().address };
    await expect(multisign({ signer: a, network, client: node({ quorum: 1, weights: [[a, 1]] }).client, tx: loan, approve: yes })).rejects.toThrow("does not multisign a LoanSet");
  });

  test("weights count, not heads", async () => {
    const [boss, clerk] = [party(), party()];
    const { client, blobs } = node({ quorum: 3, weights: [[boss, 3], [clerk, 1]] });
    expect(await multisign({ signer: clerk, network, client, tx: pay(party().address), approve: yes })).toMatchObject({ status: "awaiting signers", weight: 1, missing: [boss.address] });
    expect((await multisign({ signer: boss, network, client, tx: pay(party().address), approve: yes })).status).toBe("validated");
    expect(blobs).toHaveLength(1);
  });

  test("a changed transaction, a stranger, a second signature by one signer and an expired one are refused before asking", async () => {
    const [a, b, stranger] = [party(), party(), party()];
    const weights: [Party, number][] = [[a, 1], [b, 1]];
    const { client, blobs } = node({ quorum: 2, weights });
    const asked: Preview[] = [];
    const approve = async (p: Preview) => (asked.push(p), true);
    const tx = next(await multisign({ signer: a, network, client, tx: pay(party().address), approve: yes }));
    await expect(multisign({ signer: b, network, client, tx: { ...tx, Amount: "9000000" }, approve })).rejects.toThrow("changed after signing");
    await expect(multisign({ signer: stranger, network, client, tx, approve })).rejects.toThrow("not on the signer list");
    await expect(multisign({ signer: a, network, client, tx, approve })).rejects.toThrow("has signed this already");
    const [signature] = tx.Signers as unknown[];
    await expect(multisign({ signer: b, network, client, tx: { ...tx, Signers: [signature, signature] } as TxJson, approve })).rejects.toThrow("same account has signed twice");
    await expect(multisign({ signer: b, network, client: node({ quorum: 2, weights, ledger: 30_000 }).client, tx, approve })).rejects.toThrow("expired at ledger 20100");
    // The list changed after `a` signed.
    await expect(multisign({ signer: b, network, client: node({ quorum: 1, weights: [[b, 1]] }).client, tx, approve })).rejects.toThrow(`not on the signer list: ${a.address}`);
    await expect(multisign({ signer: b, network, client: node({ quorum: 1, weights: [] }).client, tx: pay(party().address), approve })).rejects.toThrow("has no signer list");
    expect([asked, blobs]).toEqual([[], []]);
  });

  test("a signature counts only with a key that may sign for the account it names", async () => {
    const [a, b] = [party(), party()];
    const weights: [Party, number][] = [[a, 1], [b, 1]];
    const entropy = crypto.getRandomValues(new Uint8Array(16));
    const other = Wallet.fromSeed(encodeSeed(entropy, "ed25519"));
    // `other` signs in a's name: with a's regular key when the ledger says so, as a stranger otherwise.
    const sign = (tx: TxJson) => {
      const TxnSignature = bytesToHex(ed25519.sign(encodeForMultisigning(tx, a.address), sha512Half(entropy)));
      return { tx_blob: encode({ ...tx, Signers: [{ Signer: { Account: a.address, SigningPubKey: other.publicKey, TxnSignature } }] }), hash: "" };
    };
    const asA: Party = { ...a, publicKey: other.publicKey, sign };
    const byOther = next(await multisign({ signer: asA, network, client: node({ quorum: 2, weights }).client, tx: pay(party().address), approve: yes }));
    const byOwn = next(await multisign({ signer: a, network, client: node({ quorum: 2, weights }).client, tx: pay(party().address), approve: yes }));
    const asked: Preview[] = [];
    const second = async (tx: TxJson, accounts: Record<string, { Flags: number; RegularKey?: string } | Error>) => {
      const { client, blobs } = node({ quorum: 2, weights, accounts });
      const outcome = await multisign({ signer: b, network, client, tx, approve: async (p) => (asked.push(p), true) });
      return [outcome.status, blobs.length];
    };
    const refused = `may not sign for ${a.address}`;
    await expect(second(byOther, {})).rejects.toThrow(refused);
    await expect(second(byOther, { [a.address]: { Flags: 0 } })).rejects.toThrow(refused);
    await expect(second(byOther, { [a.address]: { Flags: 0, RegularKey: b.address } })).rejects.toThrow(refused);
    await expect(second(byOwn, { [a.address]: { Flags: 0x00100000, RegularKey: other.address } })).rejects.toThrow("master key is disabled");
    await expect(second(byOwn, { [a.address]: new Error("socket closed") })).rejects.toThrow("socket closed");
    expect(asked).toEqual([]);
    expect(await second(byOther, { [a.address]: { Flags: 0x00100000, RegularKey: other.address } })).toEqual(["validated", 1]);
    expect(await second(byOwn, { [a.address]: { Flags: 0 } })).toEqual(["validated", 1]);
    expect(await second(byOwn, {})).toEqual(["validated", 1]);
  });

  test("every signer sees an MPT amount in whole units, and one that cannot be encoded is refused before asking", async () => {
    const a = party();
    const { client } = node({ quorum: 1, weights: [[a, 1]] });
    const asked: Preview[] = [];
    const approve = async (p: Preview) => (asked.push(p), false);
    const id = "0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47";
    await multisign({ signer: a, network, client, tx: { ...pay(party().address), Amount: { mpt_issuance_id: id, value: "12345" } }, approve });
    expect(asked[0]!.rows).toContainEqual(["Amount", `123.45 MPT ${id}`]);
    await expect(multisign({ signer: a, network, client, tx: { ...pay(party().address), Destination: "rBad" }, approve })).rejects.toThrow("Destination");
    expect(asked).toHaveLength(1);
  });

  test("signatures over a transaction without LastLedgerSequence are refused before asking", async () => {
    const [a, b, c] = [party(), party(), party()];
    const { client } = node({ quorum: 3, weights: [[a, 1], [b, 1], [c, 1]] });
    const signed = decode(a.sign({ ...pay(party().address), Sequence: 5, Fee: "40", SigningPubKey: "" }, { multisign: true }).tx_blob) as TxJson;
    const asked: Preview[] = [];
    await expect(multisign({ signer: b, network, client, tx: signed, approve: async (p) => (asked.push(p), true) })).rejects.toThrow("has no LastLedgerSequence");
    expect(asked).toEqual([]);
  });

  test("declining signs nothing", async () => {
    const a = party();
    const { client, blobs } = node({ quorum: 1, weights: [[a, 1]] });
    expect(await multisign({ signer: a, network, client, tx: pay(party().address), approve: async () => false })).toEqual({ status: "declined" });
    expect(blobs).toEqual([]);
  });

  test("what changes who controls the account is refused before anyone is asked", async () => {
    const a = party();
    const { client } = node({ quorum: 1, weights: [[a, 1]] });
    const asked: Preview[] = [];
    for (const tx of [{ TransactionType: "SignerListSet", SignerQuorum: 0 }, { TransactionType: "AccountSet", SetFlag: 4 }]) {
      await expect(multisign({ signer: a, network, client, tx: { Account: party().address, ...tx }, approve: async (p) => (asked.push(p), true) })).rejects.toThrow("xrpler does not sign this");
    }
    expect(asked).toEqual([]);
  });

  test.skipIf(!live)(
    "live testnet: a signer list is set, two of three sign, and the payment is validated",
    async () => {
      const client = createRpcClient({ url: NETWORK_PRESETS[network].rpc });
      const entropy = crypto.getRandomValues(new Uint8Array(16));
      const [shared, a, b, c] = [Wallet.fromSeed(encodeSeed(entropy, "ed25519")), party("ed25519"), party("secp256k1"), party("ed25519")];
      const funded = await fetch(NETWORK_PRESETS[network].faucet!, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destination: shared.address }) });
      expect(funded.ok).toBe(true);
      const exists = () => client.request("account_info", { account: shared.address, ledger_index: "validated" }).then(() => true, () => false);
      for (let i = 0; !(await exists()); i++) {
        if (i >= 20) throw new Error("the faucet's account was not validated within 30 s");
        await Bun.sleep(1500);
      }
      const list = await autofill(client, { TransactionType: "SignerListSet", Account: shared.address, SignerQuorum: 2, SignerEntries: entries([[a, 1], [b, 1], [c, 1]]) });
      // xrp-dev's Wallet refuses to sign what changes who controls an account, so xrpler cannot set a list; neither should it.
      expect(() => shared.sign(list)).toThrow("SignerListSet");
      expect((await submitAndWait(client, signByHand({ tx: list, entropy, publicKey: shared.publicKey }))).transaction_result).toBe("tesSUCCESS");
      const first = await multisign({ signer: c, network, client, tx: pay(shared.address), approve: yes });
      expect(first).toMatchObject({ status: "awaiting signers", weight: 1, quorum: 2 });
      expect(await multisign({ signer: b, network, client, tx: next(first), approve: yes })).toMatchObject({ status: "validated", transactionResult: "tesSUCCESS" });
    },
    120_000,
  );
});

/** An ed25519 signature without the Wallet and its refusals, for a throwaway testnet account. */
function signByHand({ tx, entropy, publicKey }: { tx: TxJson; entropy: Uint8Array; publicKey: string }): string {
  const full = { ...tx, SigningPubKey: publicKey };
  return encode({ ...full, TxnSignature: bytesToHex(ed25519.sign(encodeForSigning(full), sha512Half(entropy))) });
}
