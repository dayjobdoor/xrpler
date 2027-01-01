// The seed is taken out of the environment as soon as the package loads, so the bash tool and every process pi starts
// never inherit it, and the model never sees it. It survives /reload and /new in a process-wide slot, never on disk.
const SEED_SLOT = Symbol.for("xrpler.wallet.seed");
type Slot = { seed?: string };
export const slot = ((globalThis as Record<symbol, Slot>)[SEED_SLOT] ??= {});

export function claimSeed() {
  if (!process.env.XRPL_SEED) return;
  slot.seed = process.env.XRPL_SEED;
  delete process.env.XRPL_SEED;
}
claimSeed();
