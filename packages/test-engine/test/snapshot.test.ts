// Self-test: toMatchC — C-snapshot matcher (inline compare + structural file snapshots)
// Ref: #207 P1.5 — secondary mode for codegen details invisible to behavior
// Ref: #342 / CONTRACT §3.9 — file snapshots store the STRUCTURE (units/decls/
//      calls, temp names canonicalized), not the full C text; full text stays
//      available via { aspects: ["full"] } and inline for codegen-text suites.
import { describe, test, expect, beforeEach, after } from "../src/engine.ts"
import { existsSync, rmSync, readFileSync } from "fs"
import { join, dirname } from "path"
import { fileURLToPath } from "url"

const fails = (fn: () => void) => expect(fn).toThrow()

const here = dirname(fileURLToPath(import.meta.url))
// Convention: snapshots live in __c-snapshots__/<test-file>.ts → <test-file>.jsonl
const snapFile = join(here, "__c-snapshots__", "snapshot.test.jsonl")

/** A minimal realistic C file: declarations live INSIDE main, where the
 *  structure extractor looks for them. */
const cMain = (body: string) => `int main(void) {\n${body}\n    return 0;\n}\n`

describe("toMatchC — inline", () => {
  test("equal code passes", () => {
    expect("int main(void) {\n    return 0;\n}\n").toMatchC("int main(void) {\n    return 0;\n}")
  })
  test("trailing whitespace and blank-line runs are normalized on both sides", () => {
    expect("int x = 1;   \n\n\n\nint y = 2;\n").toMatchC("int x = 1;\n\nint y = 2;")
  })
  test("different code throws", () => {
    fails(() => expect("int x = 1;").toMatchC("int x = 2;"))
  })
  test("diff message points at the first differing line", () => {
    try {
      expect("int a = 1;\nint b = 2;").toMatchC("int a = 1;\nint b = 3;")
      throw new Error("should have thrown")
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      expect(msg).toContain("line 2")
    }
  })
  test("not.toMatchC", () => {
    expect("int x = 1;").not.toMatchC("int x = 2;")
    fails(() => expect("int x = 1;").not.toMatchC("int x = 1;"))
  })
})

describe("toMatchC — file snapshots (structural, §3.9)", () => {
  let prevCi: string | undefined
  beforeEach(() => {
    rmSync(snapFile, { force: true })
    // These tests exercise the LOCAL mechanism (create/compare/rewrite); the
    // no-auto-create CI gate is covered by the "CI guard" suite below, which
    // manages process.env.CI itself. Drop CI for this suite so a CI runner
    // exercises the same path as a laptop.
    prevCi = process.env.CI
    delete process.env.CI
  })
  after(() => {
    rmSync(snapFile, { force: true })
    if (prevCi !== undefined) process.env.CI = prevCi
  })

  test("creates a missing snapshot and passes — the structure, not the C text", () => {
    expect(cMain("    int32_t created = 1;")).toMatchC()
    if (!existsSync(snapFile)) throw new Error("snapshot file was not created")
    const raw = readFileSync(snapFile, "utf8")
    if (!raw.includes("creates a missing snapshot and passes — the structure, not the C text"))
      throw new Error("test key missing in snapshot file")
    if (!raw.includes("\"structure\"")) throw new Error("structure not stored in snapshot file")
    // decls store "type name" pairs — the declaration-type aspect — so the
    // variable's decl line IS expected in the record. The full text is not:
    // a function body line like `return 0;` never survives the projection.
    if (!raw.includes("int32_t created")) throw new Error("decls aspect missing from the stored structure")
    if (raw.includes("return 0;")) throw new Error("full C text must not be stored in a structural snapshot")
  })

  test("identical code passes against the stored snapshot", () => {
    expect(cMain("    int32_t stable = 7;\n\n\n")).toMatchC() // create
    expect(cMain("    int32_t stable = 7;")).toMatchC()        // compare — passes
  })

  test("a changed declaration type fails against the stored snapshot", () => {
    expect(cMain("    int32_t v = 1;")).toMatchC()
    fails(() => expect(cMain("    int16_t v = 1;")).toMatchC())
  })

  test("temp renumbering does not flip the snapshot (#342 payoff)", () => {
    expect(cMain("    int32_t _d_1 = 1;")).toMatchC()          // create
    expect(cMain("    int32_t _d_2 = 1;")).toMatchC()          // same shape class — passes
  })

  test("TSC_SNAPSHOT_UPDATE=1 rewrites the stored snapshot", () => {
    expect(cMain("    int32_t u = 1;")).toMatchC() // create
    const prev = process.env.TSC_SNAPSHOT_UPDATE
    process.env.TSC_SNAPSHOT_UPDATE = "1"
    try {
      expect(cMain("    int32_t w = 1;")).toMatchC() // rewrite + pass
      process.env.TSC_SNAPSHOT_UPDATE = "" // compare against the rewritten value
      expect(cMain("    int32_t w = 1;")).toMatchC()
    } finally {
      if (prev === undefined) delete process.env.TSC_SNAPSHOT_UPDATE
      else process.env.TSC_SNAPSHOT_UPDATE = prev
    }
  })

  test("aspects narrow the stored projection to the checked ones", () => {
    const a = cMain("    int32_t x = 1;\n    tsc_out_i32(x);")
    const sameDeclsOtherCalls = cMain("    int32_t x = 1;\n    tsc_out_str(\"x\");")
    const otherDecls = cMain("    int16_t x = 1;\n    tsc_out_i32(x);")
    expect(a).toMatchC({ aspects: ["decls"] })
    expect(sameDeclsOtherCalls).toMatchC({ aspects: ["decls"] }) // calls are not recorded
    fails(() => expect(otherDecls).toMatchC({ aspects: ["decls"] }))
  })

  test("a recorded aspects set must match the calling one", () => {
    expect(cMain("    int32_t x = 1;")).toMatchC({ aspects: ["decls"] })
    // recorded with ["decls"]; the call now asks for the full projection —
    // a mismatch, not a silent pass on unrecorded aspects.
    fails(() => expect(cMain("    int32_t x = 1;")).toMatchC())
  })

  test("aspects [\"full\"] keep the legacy full-text store (temp-sensitive)", () => {
    expect(cMain("    int32_t _d_1 = 1;")).toMatchC({ aspects: ["full"] })
    fails(() => expect(cMain("    int32_t _d_2 = 1;")).toMatchC({ aspects: ["full"] }))
  })
})

describe("toMatchC — CI guard", () => {
  beforeEach(() => { rmSync(snapFile, { force: true }) })
  after(() => { rmSync(snapFile, { force: true }) })

  test("CI=true: a missing snapshot fails instead of being created", () => {
    const prev = process.env.CI
    process.env.CI = "true"
    try {
      let threw = false
      try { expect(cMain("    int32_t ci = 1;")).toMatchC() } catch { threw = true }
      if (!threw) throw new Error("missing snapshot must fail under CI=true")
      if (existsSync(snapFile)) throw new Error("snapshot file must not be written under CI=true")
    } finally {
      if (prev === undefined) delete process.env.CI
      else process.env.CI = prev
    }
  })

  test("CI=true: an existing snapshot still compares normally", () => {
    delete process.env.CI
    expect(cMain("    int32_t ci2 = 1;")).toMatchC() // create outside CI
    const prev = process.env.CI
    process.env.CI = "true"
    try {
      expect(cMain("    int32_t ci2 = 1;")).toMatchC() // stored snapshot — normal compare
      fails(() => expect(cMain("    int16_t ci2 = 1;")).toMatchC()) // decl type change — mismatch
    } finally {
      if (prev === undefined) delete process.env.CI
      else process.env.CI = prev
    }
  })

  test("CI=true + TSC_SNAPSHOT_UPDATE=1: explicit rewrite stays allowed", () => {
    process.env.CI = "true"
    const prev = process.env.TSC_SNAPSHOT_UPDATE
    process.env.TSC_SNAPSHOT_UPDATE = "1"
    try {
      expect(cMain("    int32_t ci3 = 1;")).toMatchC() // explicit update overrides the CI gate
      if (!existsSync(snapFile)) throw new Error("explicit update must write the snapshot file")
    } finally {
      if (prev === undefined) delete process.env.TSC_SNAPSHOT_UPDATE
      else process.env.TSC_SNAPSHOT_UPDATE = prev
      delete process.env.CI
    }
  })
})
