// A loan's level payments (XLS-66 A-2, as xrpld 3.5.0's LendingHelpers.cpp computes them), in floating point: for
// figures a person reads. What the ledger takes comes from its own rounding.

export const SECONDS_PER_YEAR = 31_536_000;

/** The interest of one period as a fraction, from a yearly rate in tenths of a basis point (100000 is 100%). */
export const periodicRate = ({ rate, interval }: { rate: number; interval: number }): number => ((rate / 100_000) * interval) / SECONDS_PER_YEAR;

/** What each of `count` level payments is as a fraction of the principal: r(1+r)^n / ((1+r)^n - 1). */
export function paymentFactor({ rate, count }: { rate: number; count: number }): number {
  if (rate === 0) return 1 / count;
  // (1+r)^n - 1 directly: subtracting 1 afterwards loses every digit at a small rate.
  const growth = Math.expm1(count * Math.log1p(rate));
  return (rate * (1 + growth)) / growth;
}
