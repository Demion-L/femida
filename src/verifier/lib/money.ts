/** Exact decimal money on BigInt minor units (1/100). No floating point anywhere. */
export const MAX_INT_DIGITS = 15;

export type StrictAmount = { kind: "ok"; minor: bigint } | { kind: "bad" } | { kind: "out_of_range" };

const STRICT = /^(\d+)(?:\.(\d{1,2}))?$/;
const LOOSE = /^(\d+)(?:\.(\d+))?$/;

/** ADR amount grammar: ^\d+(\.\d{1,2})?$, at most 15 integer digits (leading zeros ignored). */
export function parseStrictAmount(s: string): StrictAmount {
  const m = STRICT.exec(s);
  if (!m) return { kind: "bad" };
  const intPart = m[1]!.replace(/^0+(?=\d)/, "");
  if (intPart.length > MAX_INT_DIGITS) return { kind: "out_of_range" };
  return { kind: "ok", minor: BigInt(intPart) * 100n + BigInt(((m[2] ?? "") + "00").slice(0, 2)) };
}

/** Numerically-equal decimal (for agent output): trailing fractional zeros ignored; null if not exactly representable in minor units. */
export function parseLooseAmount(s: string): bigint | null {
  const m = LOOSE.exec(s);
  if (!m) return null;
  const frac0 = m[2] ?? "";
  let fe = frac0.length;
  while (fe > 0 && frac0.charCodeAt(fe - 1) === 48) fe--; // linear trailing-zero strip (no backtracking regex)
  const frac = frac0.slice(0, fe);
  if (frac.length > 2) return null;
  return BigInt(m[1]!) * 100n + BigInt((frac + "00").slice(0, 2));
}

export function formatMinor(minor: bigint): string {
  const neg = minor < 0n;
  const a = neg ? -minor : minor;
  return `${neg ? "-" : ""}${a / 100n}.${(a % 100n).toString().padStart(2, "0")}`;
}
