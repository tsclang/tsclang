// Self-test: operand-matrix (#309, add.plan §3) — per-type operand values
// (source literal + exact repr) for generator suites. Structural invariants
// only; compiler acceptance of every source is the generator suites' job.
// Imported through the PUBLIC package entries (audit B2): the re-exported
// operandMatrix must be reachable exactly as a generator suite would use it.
import { describe, test, expect } from "@tsclang/test-engine"
import { operandMatrix, matrix, ALL_NUMBER_TYPES } from "@tsclang/test-engine/matrix"

const SIGNED = ["i8", "i16", "i32", "i64", "isize"]
const UNSIGNED = ["u8", "u16", "u32", "u64", "usize"]
const DECIMAL = ["d8", "d16", "d32", "d64"]
const FLOAT = ["f32", "f64"]
const RANGE_TYPES = [...SIGNED, ...UNSIGNED, ...DECIMAL]

describe("operand-matrix (domain source for generator suites)", () => {
  test("covers exactly ALL_NUMBER_TYPES (18 types)", () => {
    expect(Object.keys(operandMatrix).sort().join(",")).toBe([...ALL_NUMBER_TYPES].sort().join(","))
  })

  test("every type carries the common operands: 3, 4, 0, 1", () => {
    for (const ty of ALL_NUMBER_TYPES) {
      const ids = operandMatrix[ty].map(v => v.id)
      for (const id of ["3", "4", "0", "1"]) {
        if (!ids.includes(id)) throw new Error(`${ty}: missing operand "${id}"`)
      }
    }
  })

  test("signed/float/decimal types also carry -1; unsigned never do", () => {
    for (const ty of [...SIGNED, ...FLOAT, ...DECIMAL, "number"]) {
      expect(String(operandMatrix[ty].some(v => v.id === "-1"))).toBe("true")
    }
    for (const ty of UNSIGNED) {
      expect(String(operandMatrix[ty].some(v => v.id === "-1"))).toBe("false")
    }
  })

  test("range types carry MIN/MAX taken verbatim from matrix.ts", () => {
    for (const ty of RANGE_TYPES) {
      const byId = new Map(operandMatrix[ty].map(v => [v.id, v]))
      expect(byId.get("MIN")?.source ?? "").toBe(matrix[ty].min)
      expect(byId.get("MAX")?.source ?? "").toBe(matrix[ty].max)
    }
  })

  test("exact reprs survive as strings, not JS numbers (64-bit bounds)", () => {
    const byId = (ty: string) => new Map(operandMatrix[ty].map(v => [v.id, v]))
    expect(byId("u64").get("MAX")?.repr ?? "").toBe("18446744073709551615")
    expect(byId("i64").get("MIN")?.repr ?? "").toBe("-9223372036854775808")
    expect(byId("usize").get("MAX")?.repr ?? "").toBe("18446744073709551615")
    expect(byId("isize").get("MIN")?.repr ?? "").toBe("-9223372036854775808")
  })

  test("decimal types carry the smallest proven step from matrix.valid", () => {
    for (const ty of DECIMAL) {
      const small = operandMatrix[ty].find(v => v.id === "SMALL")
      expect(small?.source ?? "").toBe(matrix[ty].valid[1][0])
    }
  })

  test("float types carry IEEE specials; no fake MIN/MAX for f/number", () => {
    for (const ty of FLOAT) {
      const ids = operandMatrix[ty].map(v => v.id)
      for (const id of ["NaN", "Infinity", "-Infinity", "-0"]) {
        if (!ids.includes(id)) throw new Error(`${ty}: missing special "${id}"`)
      }
    }
    for (const ty of [...FLOAT, "number"]) {
      expect(String(operandMatrix[ty].some(v => v.id === "MIN" || v.id === "MAX"))).toBe("false")
    }
  })

  test("ids are unique per type; one source never maps to two reprs; reprs are exact decimals or named specials", () => {
    const SPECIAL_REPRS = new Set(["NaN", "Infinity", "-Infinity", "-0"])
    for (const ty of ALL_NUMBER_TYPES) {
      const ids = operandMatrix[ty].map(v => v.id)
      expect(String(new Set(ids).size)).toBe(String(ids.length))
      // Source duplicates are legal only when the value coincides (unsigned
      // MIN is 0 — the same operand as "0"); a source with two reprs is a bug
      const reprBySource = new Map<string, string>()
      for (const v of operandMatrix[ty]) {
        const prev = reprBySource.get(v.source)
        if (prev !== undefined && prev !== v.repr) {
          throw new Error(`${ty}: source "${v.source}" maps to two reprs ("${prev}" / "${v.repr}")`)
        }
        reprBySource.set(v.source, v.repr)
      }
      for (const v of operandMatrix[ty]) {
        if (SPECIAL_REPRS.has(v.repr)) continue
        if (!/^[+-]?\d+(\.\d+)?$/.test(v.repr)) throw new Error(`${ty}[${v.id}]: repr "${v.repr}" is not exact decimal`)
      }
    }
  })
})
