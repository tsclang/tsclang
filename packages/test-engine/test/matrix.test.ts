// matrix.test.ts — structural self-test of the value matrix + filterValidTypes
// units. Compiler-behavior verification of every matrix entry lives in the
// 02-variables suites (range-values / invalid-values / alternative-literals),
// which iterate the same data; this file guards shape and invariants only.
import { describe, test, expect } from "../src/engine.ts"
import { matrix, filterValidTypes } from "../src/matrix.ts"

const NUMERIC_WITH_RANGE = ["i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "d8", "d16", "d32", "usize", "isize"]

describe("matrix (value matrix v2)", () => {
  test("covers exactly the 20 language types", () => {
    expect(Object.keys(matrix).sort().join(",")).toBe(
      ["boolean", "char", "d8", "d16", "d32", "d64", "f32", "f64", "i8", "i16", "i32", "i64",
        "isize", "number", "string", "u8", "u16", "u32", "u64", "usize"].sort().join(","))
  })

  test("entry.type matches its key", () => {
    for (const [key, tc] of Object.entries(matrix)) {
      expect(tc.type).toBe(key)
    }
  })

  test("every type has at least one valid literal with a paired output", () => {
    for (const [key, tc] of Object.entries(matrix)) {
      if (tc.valid.length < 1) throw new Error(`${key}: no valid literals`)
      for (const [src, out] of tc.valid) {
        if (typeof src !== "string" || typeof out !== "string") throw new Error(`${key}: valid pair is not [string,string]`)
        // empty output is legal only for the empty string literal
        if (out === "" && src !== '""') throw new Error(`${key}: empty expected output for ${src}`)
      }
    }
  })

  test("no duplicate literals within a type", () => {
    for (const [key, tc] of Object.entries(matrix)) {
      const all = [...tc.valid.map(v => v[0]), ...tc.outOfRange, ...tc.altLiterals.map(v => v[0])]
      const dup = all.filter((v, i) => all.indexOf(v) !== i)
      if (dup.length > 0) throw new Error(`${key}: duplicate literals ${dup.join(", ")}`)
    }
  })

  test("integer and decimal types declare out-of-range literals", () => {
    for (const key of NUMERIC_WITH_RANGE) {
      if (matrix[key].outOfRange.length < 1) throw new Error(`${key}: expected at least one outOfRange literal`)
    }
  })

  test("bounds anchors: min/max on range types, IEEE triple on floats (H9)", () => {
    const bounded = new Set([...NUMERIC_WITH_RANGE, "d64"])
    const unbounded = ["number", "boolean", "string", "char"]
    for (const key of bounded) {
      if (!matrix[key].min || !matrix[key].max) throw new Error(`${key}: expected min/max anchors`)
    }
    // Floats are NOT unbounded: they carry the IEEE triple instead of min —
    // `min` would read as the most-negative value, but IEEE `min` is the
    // smallest POSITIVE normal (H9); `lowest` covers the negative end
    for (const key of ["f32", "f64"] as const) {
      const tc = matrix[key]
      if (tc.min !== undefined) throw new Error(`${key}: floats never set min — use lowest/minPositive (H9)`)
      if (!tc.max || !tc.lowest || !tc.minPositive) throw new Error(`${key}: expected lowest/minPositive/max anchors`)
    }
    for (const key of unbounded) {
      if (matrix[key].min !== undefined || matrix[key].max !== undefined
        || matrix[key].lowest !== undefined || matrix[key].minPositive !== undefined) {
        throw new Error(`${key}: unexpected bounds anchors`)
      }
    }
  })

  test("64-bit bounds use exact n-suffixed literals", () => {
    expect(matrix.i64.max).toBe("9223372036854775807n")
    expect(matrix.i64.min).toBe("-9223372036854775808n")
    expect(matrix.u64.max).toBe("18446744073709551615n")
  })

  test("float bounds are shortest round-trip decimals, lowest = -max (H9)", () => {
    for (const key of ["f32", "f64"] as const) {
      const tc = matrix[key]
      // lowest is the exact negation of max — same finite magnitude
      expect(tc.lowest).toBe(`-${tc.max}`)
      // Shortest round-trip: the JS canonical spelling re-parses to the same
      // value — the literal is deterministic and value-exact. JS spells the
      // exponent "e+38"; source literals drop the "+" — normalize it away
      for (const s of [tc.max as string, tc.minPositive as string]) {
        expect(Number(s).toString().replace("e+", "e")).toBe(s)
      }
      // minPositive is the smallest NORMAL (FLT_MIN/DBL_MIN), not the
      // smallest subnormal — strictly between 0 and 1e-30
      const mp = Number(tc.minPositive)
      if (!(mp > 0 && mp < 1e-30)) throw new Error(`${key}: minPositive "${tc.minPositive}" is not a tiny positive normal`)
    }
    expect(matrix.f32.max).toBe("3.4028234663852886e38")
    expect(matrix.f32.minPositive).toBe("1.1754943508222875e-38")
    expect(matrix.f64.max).toBe("1.7976931348623157e308")
    expect(matrix.f64.minPositive).toBe("2.2250738585072014e-308")
  })

  test("float outOfRange stays empty — overflow literals are valid TS doubles, not E101 (H11)", () => {
    expect(String(matrix.f32.outOfRange.length)).toBe("0")
    expect(String(matrix.f64.outOfRange.length)).toBe("0")
  })

  test("invalidValues codes are E1xx/E2xx when given", () => {
    for (const [key, tc] of Object.entries(matrix)) {
      for (const [src, code] of tc.invalidValues) {
        if (typeof src !== "string") throw new Error(`${key}: invalidValues src is not a string`)
        if (code !== undefined && !/^E\d{3}$/.test(code)) throw new Error(`${key}: bad error code "${code}"`)
      }
    }
  })
})

describe("filterValidTypes", () => {
  test("desktop (fpu, 64-bit): all 14 numeric types", () => {
    expect(filterValidTypes({ fpu: true, bits: 64 }).length).toBe(14)
  })

  test("no FPU drops f32/f64 only", () => {
    const t = filterValidTypes({ fpu: false, bits: 64 })
    expect(t.includes("f32")).toBe(false as any)
    expect(t.includes("f64")).toBe(false as any)
    expect(t.length).toBe(12)
  })

  test("bits:32 drops the 64-bit storages (i64/u64/d64)", () => {
    const t = filterValidTypes({ fpu: true, bits: 32 })
    expect(t.length).toBe(11)
    expect(t.includes("i64")).toBe(false as any)
  })

  test("bits:16 drops 32-bit storages too", () => {
    expect(filterValidTypes({ fpu: true, bits: 16 }).length).toBe(8)
  })

  test("bits:8 keeps i16/u16 — avr-gcc int is 16-bit, i16 still prints losslessly (not a bug)", () => {
    const t = filterValidTypes({ fpu: true, bits: 8 })
    expect(t.includes("i16")).toBe(true as any)
    expect(t.includes("u16")).toBe(true as any)
    expect(t.length).toBe(8)
  })

  test("no caps given: everything stays", () => {
    expect(filterValidTypes({}).length).toBe(14)
  })
})

describe("matrix constants (#309, CONTRACT §3.10)", () => {
  test("ALL_NUMBER_TYPES: 18 — 14 NUMBER_TYPES + number/char/usize/isize", async () => {
    const { ALL_NUMBER_TYPES, DEFAULT_NUMBER_TYPES } = await import("../src/matrix.ts")
    expect(String(ALL_NUMBER_TYPES.length)).toBe("18")
    expect(String(DEFAULT_NUMBER_TYPES.length)).toBe("14")
    expect(String(ALL_NUMBER_TYPES.includes("number"))).toBe("true")
    expect(String(ALL_NUMBER_TYPES.includes("char"))).toBe("true")
    expect(String(ALL_NUMBER_TYPES.includes("usize"))).toBe("true")
    expect(String(ALL_NUMBER_TYPES.includes("isize"))).toBe("true")
    for (const t of DEFAULT_NUMBER_TYPES) {
      expect(String(ALL_NUMBER_TYPES.includes(t))).toBe("true")
    }
  })

  test("DEFAULT_TARGETS: tier 1 — desktop/avr/wasm/wasm32", async () => {
    const { DEFAULT_TARGETS } = await import("../src/matrix.ts")
    expect(DEFAULT_TARGETS.join(",")).toBe("desktop,avr,wasm,wasm32")
  })

  test("STRICT_ALL mirrors @tsclang/shared STRICT_RULES", async () => {
    const { STRICT_ALL } = await import("../src/matrix.ts")
    const { STRICT_RULES } = await import("@tsclang/shared")
    expect(STRICT_ALL.join(",")).toBe([...STRICT_RULES].join(","))
  })
})
