import { describe, expect, test } from "bun:test";
import { encodeSeed } from "xrp-dev/address";
import { ClientError, createRpcClient, NETWORK_PRESETS, type RpcClient, submitAndWait } from "xrp-dev/client";
import { decode, encode, encodeForSigning, hashTransaction, type TxJson, xrpToDrops } from "xrp-dev/codec";
import { bytesToHex, concatBytes, ed25519, hexToBytes, secp256k1, sha512Half } from "xrp-dev/crypto";
import { Wallet } from "xrp-dev/wallet";
import { readLending } from "../extensions/defi/lending.ts";
import { simulate } from "../extensions/defi/simulate.ts";
import { counterSign } from "../extensions/wallet/countersign.ts";
import { ASF_FLAGS, FLAGS, preview } from "../extensions/wallet/preview.ts";
import { type SignOutcome, signAndSubmit, submitted } from "../extensions/wallet/sign.ts";
import { notFound, party, signingNode } from "./signing.ts";

const live = process.env.XRPLER_LIVE === "1";
const BROKER = "D3B7DE824A8BAC0763CF8CA4B62B15DC3FE04E458899C2F3B61EEB46697595DD";

/** `simulated` is its dry-run answer; it knows no MPT when `assetScale` is null. */
function node({ owner = "", simulated = {}, assetScale = 0 }: { owner?: string; simulated?: Record<string, unknown>; assetScale?: number | null } = {}) {
  return signingNode({
    answers: (params) => {
      if (params.mpt_issuance && assetScale === null) throw notFound("entryNotFound");
      return {
        simulate: { engine_result: "tesSUCCESS", engine_result_message: "ok", ledger_index: 100, tx_json: { Fee: "10" }, ...simulated },
        account_info: { account_data: { Sequence: 5, Flags: 0 } },
        ledger_entry: { node: params.mpt_issuance ? { LedgerEntryType: "MPTokenIssuance", AssetScale: assetScale } : { LedgerEntryType: "LoanBroker", Owner: owner } },
      };
    },
  });
}

/** A user whose wallet is funded, with the previews they were asked to approve. */
function user(answer = true) {
  const shown: ReturnType<typeof preview>[] = [];
  return { shown, asks: { approve: async (p: ReturnType<typeof preview>) => (shown.push(p), answer), assertFunded: async () => {} } };
}

const LOAN = { TransactionType: "LoanSet", LoanBrokerID: BROKER, PrincipalRequested: "5000000", InterestRate: 10_000, PaymentTotal: 3, PaymentInterval: 86_400 };
const network = "xrpl:devnet";
const signedTerms = (outcome: SignOutcome): TxJson => {
  if (outcome.status !== "awaiting counterparty") throw new Error(outcome.status);
  return outcome.tx_json as TxJson;
};

describe("a loan needs both signatures", () => {
  for (const [borrowerKey, lenderKey] of [["ed25519", "secp256k1"], ["secp256k1", "ed25519"]] as const) {
    test(`borrower signs (${borrowerKey}), lender countersigns (${lenderKey}) and submits`, async () => {
      const [borrower, lender] = [party(borrowerKey), party(lenderKey)];
      const { client, blobs } = node({ owner: lender.address });
      const first = await signAndSubmit({ signer: borrower, network, client, tx: LOAN, ...user().asks });
      expect(first).toMatchObject({ status: "awaiting counterparty", counterparty: lender.address, lastLedgerSequence: 1000 });
      expect(blobs).toEqual([]);

      const terms = signedTerms(first);
      const { shown, asks } = user();
      expect(await signAndSubmit({ signer: lender, network, client, tx: terms, ...asks })).toMatchObject({ status: "validated", transactionResult: "tesSUCCESS" });
      expect(shown[0]!.warnings.join()).toContain(`${borrower.address} has signed these exact terms`);

      // What xrpld 3.5.0 checks (Sign.cpp): the same fields as the first signature, behind "CPT\0".
      const sent = decode(blobs[0]!) as TxJson & { CounterpartySignature: { SigningPubKey: string; TxnSignature: string } };
      expect(sent.CounterpartySignature.SigningPubKey).toBe(lender.publicKey);
      const data = concatBytes(new TextEncoder().encode("CPT\0"), encodeForSigning(terms).subarray(4));
      const [key, signature] = [hexToBytes(lender.publicKey), hexToBytes(sent.CounterpartySignature.TxnSignature)];
      expect(lenderKey === "ed25519" ? ed25519.verify(signature, data, key.subarray(1)) : secp256k1.verify(signature, sha512Half(data), key)).toBe(true);
    });
  }

  test("terms changed after the first signature, a stranger and expired terms are refused before asking", async () => {
    const [borrower, lender, stranger] = [party("ed25519"), party("ed25519"), party("ed25519")];
    const { client, blobs } = node({ owner: lender.address });
    const terms = signedTerms(await signAndSubmit({ signer: borrower, network, client, tx: LOAN, ...user().asks }));
    const { shown, asks } = user();
    await expect(signAndSubmit({ signer: lender, network, client, tx: { ...terms, InterestRate: 1 }, ...asks })).rejects.toThrow("changed after signing");
    await expect(signAndSubmit({ signer: stranger, network, client, tx: terms, ...asks })).rejects.toThrow(`needs the signature of ${lender.address}`);
    const old = signedTerms(await signAndSubmit({ signer: borrower, network, client, tx: { ...LOAN, LastLedgerSequence: 100 }, ...user().asks }));
    const at = (ledger: number) => ({ request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.resolve({ ledger_current_index: ledger }) : client.request(method, params)) }) as unknown as RpcClient;
    await expect(signAndSubmit({ signer: lender, network, client: at(101), tx: old, ...asks })).rejects.toThrow("expired at ledger 100");
    expect([shown, blobs]).toEqual([[], []]);
    // The open ledger is the last one it may enter: still in time.
    expect(await signAndSubmit({ signer: lender, network, client: at(100), tx: old, ...user(false).asks })).toEqual({ status: "declined" });
  });

  test("terms signed by a key that may not sign for their account are refused before asking", async () => {
    const [borrower, lender, stranger] = [party("ed25519"), party("ed25519"), party("ed25519")];
    const { client, blobs } = node({ owner: lender.address });
    const { SigningPubKey: _key, TxnSignature: _signature, ...terms } = signedTerms(await signAndSubmit({ signer: borrower, network, client, tx: LOAN, ...user().asks }));
    // Some other key signs terms for the stranger's account, which xrp-dev's Wallet would refuse to.
    const entropy = crypto.getRandomValues(new Uint8Array(16));
    const key = Wallet.fromSeed(encodeSeed(entropy, "ed25519")).publicKey;
    const unsigned = { ...terms, Account: stranger.address, SigningPubKey: key };
    const forged = { ...unsigned, TxnSignature: bytesToHex(ed25519.sign(encodeForSigning(unsigned), sha512Half(entropy))) } as TxJson;
    const { shown, asks } = user();
    await expect(signAndSubmit({ signer: lender, network, client, tx: forged, ...asks })).rejects.toThrow(`may not sign for ${stranger.address}`);
    expect([shown, blobs]).toEqual([[], []]);
  });

  test("the terms show what the borrower gets and pays, in words that fit the lender too, xrpld's defaults filled in", () => {
    const rows = (terms: object) => Object.fromEntries(preview({ tx: { TransactionType: "LoanSet", LoanBrokerID: BROKER, ...terms } as TxJson, network }).rows);
    // The devnet loan of 2026-12-25: xrpld booked 16104699 drops, and 12 service fees of 500 come on top.
    const loan = rows({ PrincipalRequested: "10000000", InterestRate: 100_000, PaymentTotal: 12, PaymentInterval: 2_592_000, LoanServiceFee: "500", LoanOriginationFee: "20000" });
    expect(loan["Borrower gets"]).toStartWith("9980000 (");
    expect(loan["Borrower pays"]).toStartWith("about 1342558.191 × 12 = 16110698.29 if every payment is on time; with any fee taken at the start, interest and fees come to about 6130698.293 (");
    // Without PaymentInterval xrpld takes 60 s: 100% a year for a minute on 10^9.
    expect(rows({ PrincipalRequested: "1000000000", InterestRate: 100_000 })["Borrower pays"]).toStartWith("about 1000001903 × 1 = 1000001903 ");
    expect(rows({ PrincipalRequested: "1000" })["Borrower pays"]).toContain("come to about 0 ");
    expect(rows({ PrincipalRequested: "x" })["Loan cost"]).toContain("cannot be worked out");
  });

  test("an approval given after the last ledger submits nothing and says so", async () => {
    const sender = party("ed25519");
    const { client, blobs } = node();
    let ledger = 100;
    const moving = { request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.resolve({ ledger_current_index: ledger }) : client.request(method, params)) } as unknown as RpcClient;
    const tx = { TransactionType: "AccountSet", LastLedgerSequence: 120 } as TxJson;
    const late = signAndSubmit({ signer: sender, network, client: moving, tx, assertFunded: async () => {}, approve: async () => ((ledger = 121), true) });
    await expect(late).rejects.toThrow("only until ledger 120 (now 121). Nothing was submitted");
    // Loan terms are handed on, not submitted: signed late, the other party could only be refused.
    ledger = 100;
    const [lender, terms] = [party("ed25519"), { ...LOAN, LastLedgerSequence: 120 }];
    const loans = node({ owner: lender.address }).client;
    const movingLoans = { request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.resolve({ ledger_current_index: ledger }) : loans.request(method, params)) } as unknown as RpcClient;
    await expect(signAndSubmit({ signer: sender, network, client: movingLoans, tx: terms, assertFunded: async () => {}, approve: async () => ((ledger = 121), true) })).rejects.toThrow("only until ledger 120 (now 121)");
    expect(blobs).toEqual([]);
  });

  test("a broker's owner must name the borrower", async () => {
    const lender = party("ed25519");
    const { client } = node({ owner: lender.address });
    await expect(signAndSubmit({ signer: lender, network, client, tx: LOAN, ...user().asks })).rejects.toThrow("set Counterparty to the borrower");
  });

  test("loan terms are not signed without a last ledger the node can give", async () => {
    const lender = party("ed25519");
    const { client } = node({ owner: lender.address });
    const silent = { request: (method: string, params?: Record<string, unknown>) => (method === "ledger_current" ? Promise.reject(new Error("down")) : client.request(method, params)) } as unknown as RpcClient;
    const { shown, asks } = user();
    await expect(signAndSubmit({ signer: party("ed25519"), network, client: silent, tx: LOAN, ...asks })).rejects.toThrow("cannot get a LastLedgerSequence");
    expect(shown).toEqual([]);
  });

  test("a key that is not the wallet's signs nothing", () => {
    const seed = encodeSeed(new Uint8Array(16), "ed25519");
    expect(() => counterSign({ seed, publicKey: party("ed25519").publicKey, tx: { ...LOAN, Account: party("ed25519").address } as TxJson })).toThrow("nothing was signed");
    expect(() => counterSign({ seed, publicKey: "", tx: { TransactionType: "Payment" } as TxJson })).toThrow("Only a LoanSet");
  });
});

test("Signers on a single-signed transaction is refused before asking", async () => {
  const signer = party("ed25519");
  const { client, blobs } = node();
  const { shown, asks } = user();
  const Signers = [{ Signer: { Account: signer.address, SigningPubKey: signer.publicKey, TxnSignature: "00" } }];
  await expect(signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet", Signers }, ...asks })).rejects.toThrow("xrpl_multisign");
  expect([shown, blobs]).toEqual([[], []]);
});

test("cancelling while the user decides submits nothing, whatever they answer", async () => {
  const signer = party("ed25519");
  const { client, blobs } = node();
  const stop = new AbortController();
  const approve = async () => (stop.abort(), true);
  await expect(signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet" }, signal: stop.signal, approve, assertFunded: async () => {} })).rejects.toThrow("abort");
  expect(blobs).toEqual([]);
});

describe("once the signed blob may have left this machine", () => {
  const signer = party("ed25519");
  const blob = signer.sign({ TransactionType: "AccountSet", Account: signer.address, Fee: "10", Sequence: 5, LastLedgerSequence: 120 }).tx_blob;
  const hash = hashTransaction(blob);
  const fail = (reason: string, code?: string) => Promise.reject(new ClientError({ reason, message: `${reason} here`, ...(code ? { code } : {}) } as never));
  /** A node that answers submit with `first` (or fails it), then does whatever `after` does. */
  const run = (first: () => Promise<unknown>, after: () => Promise<unknown>) => {
    const client = { request: (method: string) => (method === "submit" ? first() : after()) } as unknown as RpcClient;
    return submitted({ blob, network, client }).then(
      () => "resolved",
      (e: Error) => e.message,
    );
  };

  test("an abort or a failure after the submit names the hash, the network and the last ledger, keeping the node's first answer", async () => {
    const stop = new AbortController();
    const client = { request: (method: string) => (method === "submit" ? Promise.resolve({ engine_result: "telINSUF_FEE_P", engine_result_message: "Fee insufficient." }) : (stop.abort(), fail("closed"))) } as unknown as RpcClient;
    const message = await submitted({ blob, network, client, signal: stop.signal }).catch((e: Error) => e.message);
    expect(message).toBe(
      `Submitted to xrpl:devnet as ${hash}; the node first answered telINSUF_FEE_P, but it is not validated yet (request aborted). It can still validate until ledger 120. Look up ${hash} with xrpl_tx before sending it again.`,
    );
    expect(await run(() => fail("http"), () => fail("http"))).toBe(
      `May have been submitted to xrpl:devnet as ${hash}: the node gave no usable answer (http here). It can still validate until ledger 120. Look up ${hash} with xrpl_tx before sending it again.`,
    );
    // A proxy's empty answer says nothing about whether the node took it.
    for (const empty of [{}, null]) expect(await run(() => Promise.resolve(empty), () => fail("http"))).toStartWith(`May have been submitted to xrpl:devnet as ${hash}`);
  });

  test("a definite refusal stays one, and cancelling before sending sends nothing", async () => {
    expect(await run(() => Promise.resolve({ engine_result: "temBAD_FEE", engine_result_message: "Bad fee." }), () => fail("http"))).toBe("temBAD_FEE: Bad fee.");
    expect(await run(() => fail("rippled_error", "tooBusy"), () => fail("http"))).toBe("rippled_error here");
    const stop = new AbortController();
    stop.abort();
    let asked = 0;
    const client = { request: () => (asked++, Promise.resolve({})) } as unknown as RpcClient;
    await expect(submitted({ blob, network, client, signal: stop.signal })).rejects.toThrow("abort");
    expect(asked).toBe(0);
  });
});

describe("the dry run before approval", () => {
  test("another network's NetworkID is refused: it would be signed for a ledger the preview does not name", async () => {
    const signer = party("ed25519");
    const { shown, asks } = user(true);
    const tx = { TransactionType: "AccountSet", Account: signer.address, Sequence: 1 };
    for (const [on, NetworkID] of [["xahau:testnet", 21337], ["xrpl:devnet", 2], ["xrpl:testnet", 21338]] as const)
      await expect(signAndSubmit({ signer, network: on, client: node({}).client, tx: { ...tx, NetworkID }, ...asks })).rejects.toThrow(`NetworkID ${NetworkID} does not belong in a transaction for ${on}`);
    expect(shown).toEqual([]);
  });

  test("a malformed transaction stops without asking; a tec code is shown as a warning", async () => {
    const signer = party("ed25519");
    const malformed = node({ simulated: { engine_result: "temBAD_AMOUNT", engine_result_message: "Malformed." } });
    const { shown, asks } = user(false);
    const tx = { TransactionType: "OfferCreate", TakerGets: "1000000", TakerPays: { currency: "USD", issuer: signer.address, value: "1" } };
    await expect(signAndSubmit({ signer, network, client: malformed.client, tx, ...asks })).rejects.toThrow("temBAD_AMOUNT");
    expect(shown).toEqual([]);

    const unfunded = node({ simulated: { engine_result: "tecUNFUNDED_OFFER", engine_result_message: "Insufficient balance." } });
    expect(await signAndSubmit({ signer, network, client: unfunded.client, tx, ...asks })).toEqual({ status: "declined" });
    expect(shown[0]!.warnings).toContain("The dry run did not succeed: tecUNFUNDED_OFFER Insufficient balance.");
    expect(unfunded.blobs).toEqual([]);
  });

  test("the user sees what the transaction moves for them", async () => {
    const signer = party("ed25519");
    const changed = { ModifiedNode: { LedgerEntryType: "AccountRoot", LedgerIndex: "A", FinalFields: { Account: signer.address, Balance: "8999990" }, PreviousFields: { Balance: "10000000" } } };
    const { client } = node({ simulated: { meta: { AffectedNodes: [changed] } } });
    const { shown, asks } = user(false);
    await signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet" }, ...asks });
    expect(shown[0]!.rows.at(-1)).toEqual(["Dry run", "tesSUCCESS at ledger 100; you: -1.00001 XRP"]);
  });

  test("AMMCreate pays the reserve fee the node names; any other type stays under the cap", async () => {
    const signer = party("ed25519");
    const { client } = node({ simulated: { tx_json: { Fee: "200000" } } });
    const { shown, asks } = user(false);
    const tx = { TransactionType: "AMMCreate", Amount: "1000000", Amount2: { currency: "USD", issuer: party("ed25519").address, value: "1" }, TradingFee: 500 };
    await signAndSubmit({ signer, network, client, tx, ...asks });
    expect(shown[0]!.rows).toContainEqual(["Fee", "0.2 XRP (200000 drops)"]);
    expect(shown[0]!.rows).toContainEqual(["TradingFee", "0.5% (500)"]);
    await signAndSubmit({ signer, network, client, tx: { TransactionType: "LedgerStateFix", LedgerFixType: 1, Owner: signer.address }, ...asks });
    expect(shown[1]!.rows).toContainEqual(["Fee", "0.2 XRP (200000 drops)"]);
    const error = await signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet" }, ...asks }).catch((e: Error) => e.message);
    expect(error).toBe("The node asks for a fee of 200000 drops, over xrpler's cap of 100000 drops for AccountSet. Nothing was signed.");
  });

  test("a Fee the user named is what they are asked to approve, even where the node asks for more", async () => {
    const signer = party("ed25519");
    const { client } = node({ simulated: { tx_json: { Fee: "5000" } } });
    const { shown, asks } = user(false);
    await signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet", Fee: "12" }, ...asks });
    await signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet" }, ...asks });
    expect(shown.map(({ rows }) => rows.find(([label]) => label === "Fee")![1])).toEqual(["0.000012 XRP (12 drops)", "0.005 XRP (5000 drops)"]);
    await expect(signAndSubmit({ signer, network, client, tx: { TransactionType: "AccountSet", Fee: "100001" }, ...asks })).rejects.toThrow("100000");
    expect(shown).toHaveLength(2);
  });

  test("an MPT amount is shown in whole units, or marked when its scale cannot be read", async () => {
    const signer = party("ed25519");
    const id = "0000012FFD9EE5DA93AC614B4DB94D7E0FCE415CA51BED47";
    const tx = { TransactionType: "Payment", Destination: party("ed25519").address, Amount: { mpt_issuance_id: id, value: "12345" } };
    const { shown, asks } = user(false);
    await signAndSubmit({ signer, network, client: node({ assetScale: 2 }).client, tx, ...asks });
    await signAndSubmit({ signer, network, client: node({ assetScale: null }).client, tx, ...asks });
    expect(shown.map(({ rows }) => rows.find(([label]) => label === "Amount")![1])).toEqual([`123.45 MPT ${id}`, `12345 MPT ${id} (smallest units)`]);
  });

  test("a transaction that cannot be encoded is refused without asking", async () => {
    const { shown, asks } = user();
    const { client, blobs } = node();
    const tx = { TransactionType: "Payment", Destination: "rX\u001b[2K", Amount: "1" };
    await expect(signAndSubmit({ signer: party("ed25519"), network, client, tx, ...asks })).rejects.toThrow("Destination");
    expect([shown, blobs]).toEqual([[], []]);
  });

  test.each([
    [{ TransactionType: "Batch" }, "Batch: its inner transactions"],
    [{ TransactionType: "Import", Blob: "00" }, "Import: the transaction inside its XPOP"],
    [{ TransactionType: "SetRegularKey" }, "SetRegularKey: it changes who controls the account"],
    [{ TransactionType: "SignerListSet" }, "SignerListSet: it changes who controls the account"],
    [{ TransactionType: "DelegateSet" }, "DelegateSet: it changes who controls the account"],
    [{ TransactionType: "SetHook" }, "SetHook: it changes who controls the account"],
    [{ TransactionType: "AccountSet", SetFlag: 4 }, "AccountSet: asfDisableMaster changes who controls the account"],
    // No reason of xrpler's own: refused all the same.
    [{ TransactionType: 5 }, "5: xrp-dev's wallet refuses to"],
  ])("%j is refused in English without asking", async (tx, reason) => {
    const { shown, asks } = user();
    const { client, blobs } = node();
    const error = await signAndSubmit({ signer: party("ed25519"), network, client, tx: tx as unknown as TxJson, ...asks }).catch((e: Error) => e);
    expect((error as Error).message).toStartWith(`xrpler does not sign this ${reason}`);
    expect((error as Error).message).toMatch(/^[ -~]+$/);
    expect([shown, blobs]).toEqual([[], []]);
  });

  test("a node without simulate still lets the user decide, told that the outcome is unknown", async () => {
    const signer = party("ed25519");
    const { client } = node();
    const without = { request: (method: string, params: Record<string, unknown>) => (method === "simulate" ? Promise.reject(new ClientError({ reason: "rippled_error", code: "unknownCmd", message: "Unknown method." } as never)) : client.request(method, params)) } as unknown as RpcClient;
    const { shown, asks } = user(false);
    await signAndSubmit({ signer, network, client: without, tx: { TransactionType: "AccountSet" }, ...asks });
    expect(shown[0]!.warnings.join()).toContain("the outcome is unknown");
  });
});

test("on a busy ledger the dry run names the going fee, which the node will not fill in by itself", async () => {
  const asked: unknown[] = [];
  const busy = (method: string, params: { tx_json?: { Fee?: string } }) => {
    if (method === "fee") return Promise.resolve({ drops: { base_fee: "10", open_ledger_fee: "5061" } });
    asked.push(params.tx_json?.Fee);
    return params.tx_json?.Fee === undefined
      ? Promise.reject(new ClientError({ reason: "rippled_error", code: "highFee", message: "Fee of 5061 exceeds the requested tx limit of 100" } as never))
      : Promise.resolve({ engine_result: "tesSUCCESS", ledger_index: 100, tx_json: { Fee: params.tx_json.Fee } });
  };
  const client = { request: busy } as unknown as RpcClient;
  const run = (tx: TxJson) => simulate({ tx: { Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", ...tx }, network, client });
  expect((await run({ TransactionType: "AccountSet" })).feeDrops).toBe("5061");
  // Its second signature costs a second fee.
  expect((await run(LOAN)).feeDrops).toBe("10122");
  expect(asked).toEqual([undefined, "5061", undefined, "10122"]);
  // The going rate is a plain transaction's: one that burns a reserve would fail on it.
  await expect(run({ TransactionType: "AMMCreate" })).rejects.toThrow("exceeds the requested tx limit");
});

test("a fee that fell behind while the dry run ran is filled in again, once; a fee the caller set is not", async () => {
  const dryRun = async ({ results, tx = {} }: { results: string[]; tx?: object }) => {
    let runs = 0;
    const client = { request: async () => ({ engine_result: results[runs++], ledger_index: 100, tx_json: { Fee: "10" } }) } as unknown as RpcClient;
    const { result } = await simulate({ tx: { TransactionType: "AccountSet", Account: "rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", ...tx }, network, client });
    return { result, runs };
  };
  const [busy, fine] = ["telCAN_NOT_QUEUE", "tesSUCCESS"];
  expect(await dryRun({ results: [busy, fine] })).toEqual({ result: fine, runs: 2 });
  expect(await dryRun({ results: [busy, busy, fine] })).toEqual({ result: busy, runs: 2 });
  expect(await dryRun({ results: [busy, fine], tx: { Fee: "10" } })).toEqual({ result: busy, runs: 1 });
});

describe("simulated balance changes", () => {
  test("trust lines count for whoever holds the tokens, MPTs in whole units by their AssetScale, and new accounts from zero", async () => {
    const [holder, issuer] = ["rHW8GSv6qxsdu1cBqnzErLefVfbvSSSB5J", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"];
    const usd = (value: string, account = "rrrrrrrrrrrrrrrrrrrrBZbvji") => ({ currency: "USD", issuer: account, value });
    const AffectedNodes = [
      { ModifiedNode: { LedgerEntryType: "RippleState", LedgerIndex: "1", FinalFields: { Balance: usd("-7.5"), LowLimit: usd("0", issuer), HighLimit: usd("100", holder) }, PreviousFields: { Balance: usd("-10") } } },
      { ModifiedNode: { LedgerEntryType: "RippleState", LedgerIndex: "2", FinalFields: { Balance: usd("0"), LowLimit: usd("100", holder), HighLimit: usd("0", issuer) }, PreviousFields: { Balance: usd("3") } } },
      { CreatedNode: { LedgerEntryType: "MPToken", LedgerIndex: "3", NewFields: { Account: holder, MPTokenIssuanceID: "00".repeat(24), MPTAmount: "250" } } },
      { ModifiedNode: { LedgerEntryType: "MPToken", LedgerIndex: "6", FinalFields: { Account: issuer, MPTokenIssuanceID: "00".repeat(24), MPTAmount: "7" }, PreviousFields: {} } },
      { ModifiedNode: { LedgerEntryType: "MPToken", LedgerIndex: "7", FinalFields: { Account: issuer, MPTokenIssuanceID: "00".repeat(24), MPTAmount: "7" }, PreviousFields: { Flags: 1 } } },
      { CreatedNode: { LedgerEntryType: "AccountRoot", LedgerIndex: "4", NewFields: { Account: issuer, Balance: "1000000" } } },
      { ModifiedNode: { LedgerEntryType: "DirectoryNode", LedgerIndex: "5", FinalFields: {} } },
    ];
    const { client } = node({ simulated: { meta: { AffectedNodes } }, assetScale: 2 });
    const { changes, objects } = await simulate({ tx: { TransactionType: "Payment", Account: holder } as TxJson, network, client });
    expect(changes.map((c) => [c.account, c.change])).toEqual([[holder, "-2.5"], [holder, "-3"], [holder, "2.5"], [issuer, "0.07"], [issuer, "1"]]);
    expect(objects.map((o) => o.type)).toEqual(["MPToken", "AccountRoot"]);
  });
});

describe.skipIf(!live)("live", () => {
  const client = createRpcClient({ url: NETWORK_PRESETS[network].rpc });

  test("flag names match the XRPL's and Xahau's own definitions, for every type this wallet can sign", async () => {
    type Named = Record<string, number>;
    const ask = async (on: "xrpl:devnet" | "xahau:testnet") =>
      (await createRpcClient({ url: NETWORK_PRESETS[on].rpc }).request("server_definitions", {})) as { TRANSACTION_FLAGS: Record<string, Named>; ACCOUNT_SET_FLAGS: Named };
    const [xrpl, xahau] = [await ask("xrpl:devnet"), await ask("xahau:testnet")];
    const theirs: Record<string, Named> = {};
    for (const [type, flags] of [...Object.entries(xrpl.TRANSACTION_FLAGS), ...Object.entries(xahau.TRANSACTION_FLAGS)]) {
      // Refused, sent by validators only, and not a type.
      if (["Batch", "EnableAmendment", "universal"].includes(type) || type === "Universal" || !Object.keys(flags).length) continue;
      theirs[type] = { ...theirs[type], ...flags };
    }
    const named = (table: Record<number, string>): Named => Object.fromEntries(Object.entries(table).map(([bit, name]) => [name, Number(bit)]));
    expect(Object.fromEntries(Object.entries(FLAGS).map(([type, table]) => [type, named(table)]))).toEqual(theirs);
    // Xahau's node does not list its account flags.
    expect(named(ASF_FLAGS.XRP)).toEqual(xrpl.ACCOUNT_SET_FLAGS);
  });

  test(
    "devnet: vault, broker, cover, a loan signed by both parties, and a payment",
    async () => {
      const [lender, borrower] = [party("secp256k1"), party("ed25519")];
      for (const { address } of [lender, borrower]) {
        const funded = await fetch(NETWORK_PRESETS[network].faucet!, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destination: address }) });
        expect(funded.ok).toBe(true);
      }
      const exists = (account: string) => client.request("account_info", { account, ledger_index: "validated" }).then(() => true, () => false);
      while (!((await exists(lender.address)) && (await exists(borrower.address)))) await Bun.sleep(1500);

      const closeTime = async () => ((await client.request("ledger", { ledger_index: "validated" })) as { ledger: { close_time: number } }).ledger.close_time;
      const send = async (signer: typeof lender, tx: TxJson) => {
        const outcome = await signAndSubmit({ signer, network, client, tx, ...user().asks });
        if (outcome.status !== "validated") throw new Error(outcome.status);
        expect([tx.TransactionType, outcome.transactionResult]).toEqual([tx.TransactionType, "tesSUCCESS"]);
        const { meta } = (await client.request("tx", { transaction: outcome.hash })) as { meta: { AffectedNodes: { CreatedNode?: { LedgerEntryType: string; LedgerIndex: string } }[] } };
        return (type: string) => meta.AffectedNodes.find((n) => n.CreatedNode?.LedgerEntryType === type)!.CreatedNode!.LedgerIndex;
      };
      const opens = (await closeTime()) + 40;
      const VaultID = (await send(lender, { TransactionType: "VaultCreate", Asset: { currency: "XRP" }, VaultKind: 1, SubscriptionDate: opens, RedemptionDate: opens + 30 * 86_400 }))("Vault");
      await send(lender, { TransactionType: "VaultDeposit", VaultID, Amount: "20000000" });
      const LoanBrokerID = (await send(lender, { TransactionType: "LoanBrokerSet", VaultID }))("LoanBroker");
      await send(lender, { TransactionType: "LoanBrokerCoverDeposit", LoanBrokerID, Amount: "2000000" });
      while ((await closeTime()) <= opens) await Bun.sleep(2000);

      const terms = signedTerms(await signAndSubmit({ signer: borrower, network, client, tx: { ...LOAN, LoanBrokerID }, ...user().asks }));
      const LoanID = (await send(lender, terms))("Loan");
      const entry = (await readLending({ network, id: LoanID, client })).entry;
      if (entry?.kind !== "loan") throw new Error(`not a loan: ${entry?.kind}`);
      const due = BigInt(xrpToDrops(entry.paymentAmount));
      const pay = async (drops: bigint) => (await simulate({ network, client, tx: { TransactionType: "LoanPay", Account: borrower.address, LoanID, Amount: String(drops) } })).result;
      // The ledger's own rounding may ask one drop less than the amount shown; ten less is short either way.
      expect([await pay(due), await pay(due - 10n)]).toEqual(["tesSUCCESS", "tecINSUFFICIENT_PAYMENT"]);
      await send(borrower, { TransactionType: "LoanPay", LoanID, Amount: String(due) });
      const { node: loan } = (await client.request("ledger_entry", { index: LoanID, ledger_index: "validated" })) as { node: { PaymentRemaining: number } };
      expect(loan.PaymentRemaining).toBe(2);

      // The network checks the second signature too: these terms are the borrower's, with nothing valid from the lender.
      const wrong = { ...terms, CounterpartySignature: { SigningPubKey: lender.publicKey, TxnSignature: "00" } };
      await expect(submitAndWait(client, encode(wrong))).rejects.toThrow();
    },
    180_000,
  );
});
