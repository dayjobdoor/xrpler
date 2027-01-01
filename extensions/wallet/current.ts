import type { ClassicAddress } from "xrp-dev/address";
import { type Network, parseNetwork } from "./ledger.ts";

// The network `/xrp network` last chose, for every xrpler extension. pi loads each extension on its own, so a module
// variable is not reliably shared; a process-wide slot is (the same reason the seed lives in one).
const SLOT = Symbol.for("xrpler.network");
type Slot = { network?: Network; address?: ClassicAddress };
const slot = ((globalThis as Record<symbol, Slot>)[SLOT] ??= {});

export function currentNetwork(): Network {
  return (slot.network ??= parseNetwork(process.env.XRPL_NETWORK));
}

export function setCurrentNetwork(network: Network): void {
  slot.network = network;
}

/** The session wallet's address, public like any address; undefined without a wallet. */
export const currentAddress = (): ClassicAddress | undefined => slot.address;

export function setCurrentAddress(address: ClassicAddress | undefined): void {
  slot.address = address;
}
