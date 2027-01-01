import { expect, test } from "bun:test";
import { decimalCeil, decimalCompare, decimalDiv, decimalMul, decimalShift, decimalTenthBips } from "../extensions/decimal.ts";

test("decimals keep every digit, drop only trailing zeros, and refuse an exponent that would take minutes", () => {
  expect(["1.500", "0.000", "-2.50", "100", "1e-3", "10.0100", "-0.0", ".5", "1e3"].map((v) => decimalShift(v, 0))).toEqual(["1.5", "0", "-2.5", "100", "0.001", "10.01", "0", "0.5", "1000"]);
  expect(decimalMul("9999999999999999e80", "1e-96")).toBe("0.9999999999999999");
  expect(() => decimalCompare("1e30000000", "1")).toThrow("Exponent out of range");
  const started = performance.now();
  expect(decimalShift(`0.${"0".repeat(200_000)}1`, 0)).toHaveLength(200_003);
  expect(performance.now() - started).toBeLessThan(2_000);
});

test("decimals in exponent form and rounding at positive and negative exponents", () => {
  expect(decimalCeil("1.5e-3", -2)).toBe("0.01");
  expect(decimalCeil("1234", 2)).toBe("1300");
  expect(decimalCeil("-1.25", -1)).toBe("-1.2");
  expect(decimalCeil("7", 0)).toBe("7");
  expect(decimalTenthBips("8333790", 10000)).toBe("833379");
});

test("products and quotients are exact to the places asked for", () => {
  expect(decimalMul("1.25", "180.4")).toBe("225.5");
  expect(decimalMul("0.000012", "150")).toBe("0.0018");
  expect(decimalDiv("313.12", "2", 4)).toBe("156.56");
  expect(decimalDiv("1", "3", 4)).toBe("0.3333");
});
