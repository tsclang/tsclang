// operand-matrix.ts — per-type operand values: the domain source for
// generator suites (#309, add.plan §3). Sources are SOURCE STRINGS; bounds
// come from matrix.ts verbatim (single source of truth — i64/u64 keep the
// n-suffix). Reprs are exact decimal strings, never JS numbers, so 64-bit
// bounds survive byte-exact.
// Dependency direction is deliberate: this module only TYPE-imports from
// matrix.ts and receives the value table as a parameter. matrix.ts re-exports
// the built table from the public ./matrix entry (audit B2) — a value import
// here would run build() before `matrix` is initialized (module-init TDZ).
import type { TypeCases } from "./matrix.js"

/** One operand value for one type. */
export interface OperandValue {
  /** Axis id shared across types: "3", "0", "-1", "MIN", "MAX", "SMALL", "NaN", ... */
  id: string
  /** Source literal as written in .tsc code (matrix.ts spelling) */
  source: string
  /** Exact internal representation as a decimal string */
  repr: string
}

const SIGNED = ["i8", "i16", "i32", "i64", "isize"]
const UNSIGNED = ["u8", "u16", "u32", "u64", "usize"]
const DECIMAL = ["d8", "d16", "d32", "d64"]
const FLOAT = ["f32", "f64"]

/** Strip the BigInt literal suffix — the stored VALUE carries no suffix. */
const unN = (s: string): string => s.replace(/n$/, "")

const plain = (v: string): OperandValue => ({ id: v, source: v, repr: v })
const special = (id: string, repr: string): OperandValue => ({ id, source: id, repr })
const bound = (id: "MIN" | "MAX", ty: string, m: Record<string, TypeCases>): OperandValue => {
  const src = (id === "MIN" ? m[ty].min : m[ty].max) as string
  return { id, source: src, repr: unN(src) }
}

/** Compare two plain decimal literals as exact values — never through JS
 *  numbers (64-bit integers and 19-digit decimals lose precision). Handles
 *  an optional leading sign and an optional fractional part. */
function cmpDecimal(a: string, b: string): number {
  const parse = (s: string) => {
    const neg = s.startsWith("-")
    const body = neg ? s.slice(1) : s
    const dot = body.indexOf(".")
    const int = dot === -1 ? body : body.slice(0, dot)
    const frac = dot === -1 ? "" : body.slice(dot + 1)
    return { neg, int: int.replace(/^0+(?=\d)/, ""), frac }
  }
  const A = parse(a), B = parse(b)
  if (A.neg !== B.neg) return A.neg ? -1 : 1
  const flip = A.neg ? -1 : 1
  if (A.int.length !== B.int.length) return flip * (A.int.length < B.int.length ? -1 : 1)
  if (A.int !== B.int) return flip * (A.int < B.int ? -1 : 1)
  const width = Math.max(A.frac.length, B.frac.length)
  const af = A.frac.padEnd(width, "0"), bf = B.frac.padEnd(width, "0")
  if (af !== bf) return flip * (af < bf ? -1 : 1)
  return 0
}

/** Classify matrix.outOfRange literals into the below-min / above-max pair
 *  (H11) by exact decimal comparison against the declared bounds. A side
 *  with no declared literal (d32 has no below-min, d64 has none at all)
 *  simply yields no descriptor — nothing is invented here. */
function outOfRangePair(ty: string, m: Record<string, TypeCases>): { below?: string; above?: string } {
  const res: { below?: string; above?: string } = {}
  const min = m[ty].min, max = m[ty].max
  for (const lit of m[ty].outOfRange) {
    const v = unN(lit)
    if (min !== undefined && cmpDecimal(v, unN(min)) < 0) res.below = lit
    else if (max !== undefined && cmpDecimal(v, unN(max)) > 0) res.above = lit
    else throw new Error(`matrix[${ty}].outOfRange: literal "${lit}" is not outside [${min ?? "?"}, ${max ?? "?"}] — cannot classify as MIN_BELOW/MAX_ABOVE`)
  }
  return res
}

function rangeTypeOperands(ty: string, signed: boolean, m: Record<string, TypeCases>, extra: OperandValue[] = []): OperandValue[] {
  const vals = [plain("3"), plain("4"), plain("0"), plain("1")]
  if (signed) vals.push(plain("-1"))
  vals.push(bound("MIN", ty, m), bound("MAX", ty, m))
  const { below, above } = outOfRangePair(ty, m)
  if (below !== undefined) vals.push({ id: "MIN_BELOW", source: below, repr: unN(below) })
  if (above !== undefined) vals.push({ id: "MAX_ABOVE", source: above, repr: unN(above) })
  return [...vals, ...extra]
}

// Beyond-bound float candidates (H11): each stays a valid finite DOUBLE
// literal (P2 — TS accepts it), while over/underflowing the narrower float
// storage. Overflow/subnormal classification is the suite etalon's call.
// f64 declares no below/above pair: NO finite double lies beyond ±DBL_MAX —
// that slot is ±Infinity, already an IEEE special of the axis.
const FLOAT_CANDIDATES: Record<string, { below?: string; above?: string; sub: string }> = {
  f32: { below: "-3.5e38", above: "3.5e38", sub: "1e-40" },
  f64: { sub: "1e-310" },
}

export function buildOperandMatrix(m: Record<string, TypeCases>): Record<string, readonly OperandValue[]> {
  const out: Record<string, readonly OperandValue[]> = {}
  for (const ty of SIGNED) out[ty] = rangeTypeOperands(ty, true, m)
  for (const ty of UNSIGNED) out[ty] = rangeTypeOperands(ty, false, m)
  for (const ty of DECIMAL) {
    // Smallest step proven by matrix.valid — the finest exact literal
    const step = m[ty].valid[1][0]
    out[ty] = rangeTypeOperands(ty, true, m, [{ id: "SMALL", source: step, repr: step }])
  }
  for (const ty of FLOAT) {
    // IEEE bounds (H9) straight from matrix.ts — shortest round-trip
    // decimals, so the literal is its own repr. MIN is the lowest finite
    // bound (Rust-style f32::MIN = -FLT_MAX) — the same name as every
    // other type; MIN_POSITIVE is the explicit tiny-normal name, so the
    // C FLT_MIN trap (smallest positive posing as "min") cannot happen.
    const min = m[ty].min as string
    const minPositive = m[ty].minPositive as string
    const max = m[ty].max as string
    const cand = FLOAT_CANDIDATES[ty]
    const vals = [
      plain("3"), plain("4"), plain("0"), plain("1"), plain("-1"),
      special("NaN", "NaN"), special("Infinity", "Infinity"),
      special("-Infinity", "-Infinity"), special("-0", "-0"),
      { id: "MIN", source: min, repr: min },
      { id: "MIN_POSITIVE", source: minPositive, repr: minPositive },
      { id: "MAX", source: max, repr: max },
    ]
    if (cand.below !== undefined) vals.push({ id: "MIN_BELOW", source: cand.below, repr: cand.below })
    if (cand.above !== undefined) vals.push({ id: "MAX_ABOVE", source: cand.above, repr: cand.above })
    vals.push({ id: "SUBNORMAL", source: cand.sub, repr: cand.sub })
    out[ty] = vals
  }
  // `number` has no bounds by design — deterministic values only
  out.number = [plain("3"), plain("4"), plain("0"), plain("1"), plain("-1")]
  // char is u8-backed: integer literals 0..255 plus character forms. Its
  // edges (256 → E124 per matrix.char.invalidValues, -1 likewise an
  // out-of-range number) join as descriptors; classification stays with
  // the suite etalon.
  out.char = [
    plain("3"), plain("4"), plain("0"), plain("1"),
    { id: "A", source: "'A'", repr: "65" },
    { id: "Z", source: "'Z'", repr: "90" },
    { id: "MAX", source: "255", repr: "255" },
    { id: "MIN_BELOW", source: "-1", repr: "-1" },
    { id: "MAX_ABOVE", source: "256", repr: "256" },
  ]
  return out
}
