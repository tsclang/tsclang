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

  test("float types carry IEEE specials plus honest bounds; nobody fakes MIN (H9)", () => {
    for (const ty of FLOAT) {
      const ids = operandMatrix[ty].map(v => v.id)
      for (const id of ["NaN", "Infinity", "-Infinity", "-0", "LOWEST", "MIN_POSITIVE", "MAX"]) {
        if (!ids.includes(id)) throw new Error(`${ty}: missing special/bound "${id}"`)
      }
    }
    // `number` is unbounded by design; "MIN" stays forbidden everywhere —
    // floats spell their positive normal MIN_POSITIVE, never MIN
    for (const ty of [...FLOAT, "number"]) {
      expect(String(operandMatrix[ty].some(v => v.id === "MIN"))).toBe("false")
    }
    for (const v of operandMatrix.number) {
      if (["MIN", "MAX", "LOWEST", "MIN_POSITIVE"].includes(v.id)) throw new Error(`number: unexpected bound "${v.id}"`)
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
        // exact decimal, optionally in e-notation (float bounds are shortest
        // round-trip decimals — H9)
        if (!/^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/.test(v.repr)) throw new Error(`${ty}[${v.id}]: repr "${v.repr}" is not exact decimal`)
      }
    }
  })
})

describe("operand descriptors — bounds and out-of-range (H9, H11)", () => {
  test("float axes carry LOWEST/MIN_POSITIVE/MAX verbatim from matrix bounds", () => {
    for (const ty of FLOAT) {
      const byId = new Map(operandMatrix[ty].map(v => [v.id, v]))
      const tc = matrix[ty]
      expect(byId.get("LOWEST")?.source ?? "").toBe(tc.lowest)
      expect(byId.get("MIN_POSITIVE")?.source ?? "").toBe(tc.minPositive)
      expect(byId.get("MAX")?.source ?? "").toBe(tc.max)
      // a round-trip literal is its own repr — the value IS the spelling
      expect(byId.get("LOWEST")?.repr ?? "").toBe(tc.lowest)
      expect(byId.get("MAX")?.repr ?? "").toBe(tc.max)
    }
  })

  test("float beyond-bound candidates stay legal double literals (H11)", () => {
    // f32: a finite DOUBLE can overflow the single storage — honest candidates
    const byId = new Map(operandMatrix.f32.map(v => [v.id, v]))
    const n32 = (id: string) => {
      const v = byId.get(id)
      if (v === undefined) throw new Error(`f32: missing descriptor "${id}"`)
      return { lit: v.source, val: Number(v.source) }
    }
    const below = n32("BELOW_LOWEST"), above = n32("ABOVE_MAX"), sub = n32("SUBNORMAL")
    const lowest = Number(matrix.f32.lowest), max = Number(matrix.f32.max), minPos = Number(matrix.f32.minPositive)
    if (!(below.val < lowest)) throw new Error(`f32: BELOW_LOWEST "${below.lit}" is not below lowest`)
    if (!(above.val > max)) throw new Error(`f32: ABOVE_MAX "${above.lit}" is not above max`)
    if (!(sub.val > 0 && sub.val < minPos)) throw new Error(`f32: SUBNORMAL "${sub.lit}" is not in (0, minPositive)`)
    for (const c of [below, above, sub]) {
      if (!Number.isFinite(c.val)) throw new Error(`f32: candidate "${c.lit}" is not a finite double literal`)
    }
    // f64: NO finite double lies beyond DBL_MAX — that slot is ±Infinity
    // (already an IEEE special of the axis); only the subnormal exists
    const byId64 = new Map(operandMatrix.f64.map(v => [v.id, v]))
    if (byId64.get("BELOW_LOWEST") !== undefined || byId64.get("ABOVE_MAX") !== undefined) {
      throw new Error("f64: no finite double is beyond DBL_MAX — BELOW_LOWEST/ABOVE_MAX must stay absent (±Infinity covers overflow)")
    }
    const sub64 = byId64.get("SUBNORMAL")
    if (sub64 === undefined) throw new Error("f64: missing SUBNORMAL")
    const mp64 = Number(matrix.f64.minPositive)
    const v64 = Number(sub64.source)
    if (!(v64 > 0 && v64 < mp64) || !Number.isFinite(v64)) throw new Error(`f64: SUBNORMAL "${sub64.source}" is not a finite value in (0, minPositive)`)
  })

  test("integer axes mirror matrix.outOfRange as BELOW_MIN/ABOVE_MAX (H11)", () => {
    for (const ty of [...SIGNED, ...UNSIGNED]) {
      const byId = new Map(operandMatrix[ty].map(v => [v.id, v]))
      const covered = new Set([byId.get("BELOW_MIN")?.source, byId.get("ABOVE_MAX")?.source].filter(s => s !== undefined))
      const expected = new Set(matrix[ty].outOfRange)
      if (covered.size !== expected.size || [...expected].some(l => !covered.has(l))) {
        throw new Error(`${ty}: below/above sources ${[...covered]} do not mirror outOfRange ${[...expected]}`)
      }
      // repr is the stored value — no BigInt n-suffix
      for (const id of ["BELOW_MIN", "ABOVE_MAX"]) {
        const v = byId.get(id)
        if (v !== undefined && /n$/.test(v.repr)) throw new Error(`${ty}: repr leaked an n-suffix`)
      }
    }
    // isize declares only the above side — below stays absent, never invented
    if (new Map(operandMatrix.isize.map(v => [v.id, v])).get("BELOW_MIN") !== undefined) {
      throw new Error("isize: BELOW_MIN invented — matrix.isize declares no below-min literal")
    }
  })

  test("decimal below/above mirror matrix.outOfRange; absent bounds yield no descriptor", () => {
    const byId = (ty: string) => new Map(operandMatrix[ty].map(v => [v.id, v]))
    // d8/d16 declare both sides
    for (const ty of ["d8", "d16"]) {
      const sources = new Set([byId(ty).get("BELOW_MIN")?.source, byId(ty).get("ABOVE_MAX")?.source])
      for (const lit of matrix[ty].outOfRange) {
        if (!sources.has(lit)) throw new Error(`${ty}: outOfRange literal "${lit}" missing from the axis`)
      }
    }
    // d32 declares only the above side
    if (byId("d32").get("BELOW_MIN") !== undefined) throw new Error("d32: BELOW_MIN invented — matrix declares no below-min literal")
    expect(byId("d32").get("ABOVE_MAX")?.source ?? "").toBe("214748.3648")
    // d64 declares none — its bounds are not double-expressible
    if (byId("d64").get("BELOW_MIN") !== undefined || byId("d64").get("ABOVE_MAX") !== undefined) {
      throw new Error("d64: below/above invented — matrix declares no outOfRange literals")
    }
  })

  test("char axis carries the u8 domain edges: MAX 255, BELOW_MIN -1, ABOVE_MAX 256 (H11)", () => {
    const byId = new Map(operandMatrix.char.map(v => [v.id, v]))
    expect(byId.get("MAX")?.source ?? "").toBe("255")
    expect(byId.get("MAX")?.repr ?? "").toBe("255")
    expect(byId.get("BELOW_MIN")?.source ?? "").toBe("-1")
    expect(byId.get("ABOVE_MAX")?.source ?? "").toBe("256")
  })

  test("axis order is a frozen contract (stable ids for generator suites)", () => {
    expect(operandMatrix.i8.map(v => v.id).join(",")).toBe("3,4,0,1,-1,MIN,MAX,BELOW_MIN,ABOVE_MAX")
    expect(operandMatrix.u8.map(v => v.id).join(",")).toBe("3,4,0,1,MIN,MAX,BELOW_MIN,ABOVE_MAX")
    expect(operandMatrix.f32.map(v => v.id).join(",")).toBe(
      "3,4,0,1,-1,NaN,Infinity,-Infinity,-0,LOWEST,MIN_POSITIVE,MAX,BELOW_LOWEST,ABOVE_MAX,SUBNORMAL")
    // f64 has no finite double beyond ±DBL_MAX (±Infinity covers overflow),
    // so its axis ends with the subnormal candidate
    expect(operandMatrix.f64.map(v => v.id).join(",")).toBe(
      "3,4,0,1,-1,NaN,Infinity,-Infinity,-0,LOWEST,MIN_POSITIVE,MAX,SUBNORMAL")
    expect(operandMatrix.char.map(v => v.id).join(",")).toBe("3,4,0,1,A,Z,MAX,BELOW_MIN,ABOVE_MAX")
  })
})
