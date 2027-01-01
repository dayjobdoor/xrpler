// Exact decimals: token amounts and yen are decimal strings and must not pass through a double.

type Decimal = { n: bigint; scale: number };

/** Past any amount on a ledger (e-96 to e80) and any JSON number (e308): a longer one is hostile and would take minutes. */
const MAX_EXPONENT = 1000;

function parseDecimal(text: string): Decimal {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text.trim());
  if (!m || !(m[2] || m[3])) throw new Error(`Not a decimal number: ${JSON.stringify(text)}`);
  if (Math.abs(Number(m[4] ?? 0)) > MAX_EXPONENT) throw new Error(`Exponent out of range: ${JSON.stringify(text.slice(0, 60))}`);
  const fraction = m[3] ?? "";
  const scale = fraction.length - Number(m[4] ?? 0);
  const n = BigInt(`${m[1]}${m[2] || "0"}${fraction}`);
  return scale < 0 ? { n: n * 10n ** BigInt(-scale), scale: 0 } : { n, scale };
}

function formatDecimal({ n, scale }: Decimal): string {
  const digits = (n < 0n ? -n : n).toString().padStart(scale + 1, "0");
  // By hand: /0+$/ tries again from every zero of a long fraction.
  let end = digits.length;
  while (end > digits.length - scale && digits[end - 1] === "0") end--;
  const whole = digits.slice(0, digits.length - scale);
  const text = end > whole.length ? `${whole}.${digits.slice(whole.length, end)}` : whole;
  return n < 0n && text !== "0" ? `-${text}` : text;
}

function aligned(a: string, b: string): [bigint, bigint, number] {
  const [x, y] = [parseDecimal(a), parseDecimal(b)];
  const scale = Math.max(x.scale, y.scale);
  return [x.n * 10n ** BigInt(scale - x.scale), y.n * 10n ** BigInt(scale - y.scale), scale];
}

export function decimalAdd(a: string, b: string): string {
  const [x, y, scale] = aligned(a, b);
  return formatDecimal({ n: x + y, scale });
}

export function decimalSub(a: string, b: string): string {
  const [x, y, scale] = aligned(a, b);
  return formatDecimal({ n: x - y, scale });
}

export function decimalCompare(a: string, b: string): -1 | 0 | 1 {
  const [x, y] = aligned(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function decimalMul(a: string, b: string): string {
  const [x, y] = [parseDecimal(a), parseDecimal(b)];
  return formatDecimal({ n: x.n * y.n, scale: x.scale + y.scale });
}

/** `a` / `b` cut (not rounded) after `places` decimals. */
export function decimalDiv(a: string, b: string, places: number): string {
  const [x, y] = aligned(a, b);
  if (y === 0n) throw new Error("Division by zero");
  return formatDecimal({ n: (x * 10n ** BigInt(places)) / y, scale: places });
}

/** `value` / 10^places. */
export function decimalShift(value: string, places: number): string {
  const { n, scale } = parseDecimal(value);
  return formatDecimal({ n, scale: scale + places });
}

/** An AccountRoot's TransferRate in percent: 1,000,000,000 is no fee, and 0 or none the same. A double holds its seven decimals. */
export const transferRatePercent = (rate: number | undefined): number => (rate ? (rate - 1e9) / 1e7 : 0);

/** `value` × `rate` / 100000: the share a rate in 1/10 basis points (100000 = 100%) takes. */
export const decimalTenthBips = (value: string, rate: number): string => decimalShift(decimalMul(value, String(rate)), 5);

/** Rounded up to a multiple of 10^exponent (exponent -2: cents, 0: whole units), as xrpld's roundToAsset(Upward). */
export function decimalCeil(value: string, exponent: number): string {
  const { n, scale } = parseDecimal(value);
  const drop = scale + exponent;
  if (drop <= 0) return formatDecimal({ n, scale });
  const unit = 10n ** BigInt(drop);
  // BigInt division truncates toward zero, which is already the ceiling for negatives.
  const q = n / unit + (n > 0n && n % unit !== 0n ? 1n : 0n);
  return exponent >= 0 ? formatDecimal({ n: q * 10n ** BigInt(exponent), scale: 0 }) : formatDecimal({ n: q, scale: -exponent });
}
