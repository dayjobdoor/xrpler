import { decodeSeed } from "xrp-dev/address";
import { encodeForSigning, type TxJson } from "xrp-dev/codec";
import { bytesToHex, concatBytes, ed25519, secp256k1, sha512Half } from "xrp-dev/crypto";

// A LoanSet needs two signatures: its Account's, and the counterparty's in CounterpartySignature (XLS-66 §3.8.3).
// xrp-dev's Wallet signs only transactions whose Account is its own, so the second one is made here.
// ponytail: repeats XRPL's key derivation; use xrp-dev's once its Wallet can sign as the counterparty.

/**
 * "CPT\0" where a transaction's own signature has "STX\0": since fixCleanup3_4_0, active on every network that has
 * lending, so that a signature cannot be moved from one role to the other. XLS-66 does not mention it; the source is
 * xrpld 3.5.0's signingPrefix (src/libxrpl/protocol/Sign.cpp) and HashPrefix.h.
 */
const COUNTERPARTY_PREFIX = Uint8Array.of(0x43, 0x50, 0x54, 0);

/**
 * This wallet's CounterpartySignature for a LoanSet the other party has already signed. `publicKey` is the wallet's
 * own, and the key derived here must match it, so a wrong derivation can only fail, never sign as someone else.
 */
export function counterSign({ seed, publicKey, tx }: { seed: string; publicKey: string; tx: TxJson }): {
  SigningPubKey: string;
  TxnSignature: string;
} {
  if (tx.TransactionType !== "LoanSet") throw new Error(`Only a LoanSet takes a counterparty signature, not a ${String(tx.TransactionType)}.`);
  const { entropy, algorithm } = decodeSeed(seed);
  const data = concatBytes(COUNTERPARTY_PREFIX, encodeForSigning(tx).subarray(4));
  let key: Uint8Array | undefined;
  try {
    key = algorithm === "ed25519" ? sha512Half(entropy) : secp256k1Key(entropy);
    const derived = algorithm === "ed25519" ? concatBytes(Uint8Array.of(0xed), ed25519.getPublicKey(key)) : secp256k1.getPublicKey(key);
    if (bytesToHex(derived) !== publicKey) throw new Error("The derived key is not this wallet's: nothing was signed.");
    const signature = algorithm === "ed25519" ? ed25519.sign(data, key) : secp256k1.sign(sha512Half(data), key);
    return { SigningPubKey: publicKey, TxnSignature: bytesToHex(signature) };
  } finally {
    entropy.fill(0);
    key?.fill(0);
  }
}

/** XRPL's secp256k1 account key: a root scalar from the entropy plus one from the root's public key. */
function secp256k1Key(entropy: Uint8Array): Uint8Array {
  const root = scalar(entropy);
  const tweak = scalar(concatBytes(secp256k1.getPublicKey(root), new Uint8Array(4)));
  try {
    return secp256k1.addScalars(root, tweak);
  } finally {
    root.fill(0);
    tweak.fill(0);
  }
}

/** sha512Half(bytes ‖ i) for the first counter that gives a valid key; the first nearly always does. */
function scalar(bytes: Uint8Array): Uint8Array {
  for (let i = 0; ; i++) {
    const counter = new Uint8Array(4);
    new DataView(counter.buffer).setUint32(0, i);
    const candidate = sha512Half(concatBytes(bytes, counter));
    if (secp256k1.isValidPrivateKey(candidate)) return candidate;
  }
}
