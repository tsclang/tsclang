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

function rangeTypeOperands(ty: string, signed: boolean, m: Record<string, TypeCases>, extra: OperandValue[] = []): OperandValue[] {
  const vals = [plain("3"), plain("4"), plain("0"), plain("1")]
  if (signed) vals.push(plain("-1"))
  vals.push(bound("MIN", ty, m), bound("MAX", ty, m))
  return [...vals, ...extra]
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
    out[ty] = [
      plain("3"), plain("4"), plain("0"), plain("1"), plain("-1"),
      special("NaN", "NaN"), special("Infinity", "Infinity"),
      special("-Infinity", "-Infinity"), special("-0", "-0"),
    ]
  }
  // `number` has no bounds by design — deterministic values only
  out.number = [plain("3"), plain("4"), plain("0"), plain("1"), plain("-1")]
  // char is u8-backed: integer literals 0..255 plus character forms
  out.char = [
    plain("3"), plain("4"), plain("0"), plain("1"),
    { id: "A", source: "'A'", repr: "65" },
    { id: "Z", source: "'Z'", repr: "90" },
  ]
  return out
}
