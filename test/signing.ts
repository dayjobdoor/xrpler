import { encodeSeed } from "xrp-dev/address";
import { ClientError, type RpcClient } from "xrp-dev/client";
import type { TxJson } from "xrp-dev/codec";
import { Wallet } from "xrp-dev/wallet";
import { counterSign } from "../extensions/wallet/countersign.ts";
import { newer } from "./rpc.ts";

/** Someone with a fresh key. */
export function party(algorithm: "ed25519" | "secp256k1" = "ed25519") {
  const seed = encodeSeed(crypto.getRandomValues(new Uint8Array(16)), algorithm);
  const wallet = Wallet.fromSeed(seed);
  return { address: wallet.address, publicKey: wallet.publicKey, sign: wallet.sign.bind(wallet) as Wallet["sign"], counterSign: (tx: TxJson) => counterSign({ seed, publicKey: wallet.publicKey, tx }) };
}

export const notFound = (code: "actNotFound" | "entryNotFound") => new ClientError({ reason: "rippled_error", code, message: "Not found." } as never);

/** A node that answers what signing asks, with `answers` for what a test decides, and keeps what was submitted. */
export function signingNode({ answers, ledger = 100 }: { answers: (params: Record<string, unknown>) => Record<string, unknown>; ledger?: number }) {
  const blobs: string[] = [];
  const request = async (method: string, params: Record<string, unknown> = {}) => {
    const all: Record<string, unknown> = {
      fee: { drops: { base_fee: "10", open_ledger_fee: "10" }, ledger_current_index: ledger },
      ledger_current: { ledger_current_index: ledger },
      // xrp-dev's autofill takes the fee of AMMCreate from it.
      server_state: { state: { validated_ledger: { reserve_inc: 200_000 } } },
      ledger: { ledger_index: ledger, ledger: { ledger_index: String(ledger) }, validated: true },
      submit: { engine_result: "tesSUCCESS" },
      tx: { validated: true, ledger_index: ledger + 1, meta: { TransactionResult: "tesSUCCESS" } },
      ...answers(params),
    };
    if (method === "submit") blobs.push(String(params.tx_blob));
    if (!(method in all)) throw new Error(`unexpected ${method}`);
    return all[method];
  };
  return { client: newer({ request }) as unknown as RpcClient, blobs };
}
