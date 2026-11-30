// Self-test: independent completeness checker (#312, audit H10). The checker
// re-implements the identity formats (caseId / executionKey / canonical
// order) from the CONTRACT without importing the generator, so these tests
// double as the consistency lock: a fresh generateManifest output MUST pass,
// and every hand-applied mutation MUST fail for a named reason.
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { describe, test, expect, sets, settings, contract } from "@tsclang/test-engine"
import { generateManifest } from "../src/manifest.ts"
import { checkManifest } from "../src/completeness.ts"
import type { SuiteExpectation } from "../src/completeness.ts"
import * as pub from "@tsclang/test-engine"

/** Reference corpus: suite "ct" (2×2 names × 2 strict = 8 points, distinct
 *  sources) + suite "grp" (2 points sharing ONE executionKey — the B3
 *  grouping pair). 10 records, 9 executions, 2 suites. */
const register = () => {
  contract(
    sets({ a: ["x", "y"], b: ["p", "q"] }, settings({ strict: [[], ["safe-math"]], defaultNumber: ["i32"] })),
    { title: "ct", render: n => `// ${n.a}-${n.b}`, etalon: () => ({ kind: "run", stdout: "1" }) },
  )
  contract(
    sets({ a: ["x", "y"] }, settings({ defaultNumber: ["i32"] })),
    { title: "grp", render: () => "// same", etalon: () => ({ kind: "compile" }) },
  )
}

const EXPECTED: SuiteExpectation[] = [
  { suite: "ct", names: { a: ["x", "y"], b: ["p", "q"] }, strict: [[], ["safe-math"]], target: ["desktop"], defaultNumber: ["i32"] },
  { suite: "grp", names: { a: ["x", "y"] }, strict: [[]], target: ["desktop"], defaultNumber: ["i32"] },
]

/** Generate the reference manifest into a fresh tmp dir, mutate it, check. */
async function withManifest(
  fn: (ctx: { out: string; summaryPath: string; lines: () => string[]; write: (lines: string[]) => void; patchSummary: (fn: (s: any) => void) => void }) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tsc-completeness-"))
  try {
    const out = join(dir, "manifest.jsonl")
    const res = await generateManifest(register, { outPath: out })
    const lines = () => readFileSync(out, "utf8").split("\n").filter(l => l.length > 0)
    const write = (ls: string[]) => writeFileSync(out, ls.join("\n") + "\n", "utf8")
    const patchSummary = (mutate: (s: any) => void) => {
      const s = JSON.parse(readFileSync(res.summaryPath, "utf8"))
      mutate(s)
      writeFileSync(res.summaryPath, JSON.stringify(s, null, 2) + "\n", "utf8")
    }
    await fn({ out, summaryPath: res.summaryPath, lines, write, patchSummary })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Run the checker, collect the joined problem text for substring asserts. */
async function problemsOf(out: string, expected?: SuiteExpectation[]): Promise<string> {
  const report = await checkManifest(out, expected)
  return report.problems.join("\n")
}

describe("checkManifest — green path (consistency lock H10)", () => {
  test("public re-export: checkManifest is part of the canonical import (B2)", () => {
    expect(String(typeof pub.checkManifest)).toBe("function")
  })

  test("a fresh generateManifest output passes with declared expectations", async () => {
    await withManifest(async ({ out }) => {
      const report = await checkManifest(out, EXPECTED)
      expect(String(report.ok)).toBe("true")
      expect(String(report.problems.length)).toBe("0")
      expect(String(report.caseCount)).toBe("10")
      expect(String(report.executionCount)).toBe("9")
      expect(String(report.suiteCount)).toBe("2")
    })
  })

  test("a fresh output passes withOUT expectations too (observed-axes mode)", async () => {
    await withManifest(async ({ out }) => {
      const report = await checkManifest(out)
      expect(String(report.ok)).toBe("true")
      expect(String(report.problems.length)).toBe("0")
    })
  })
})

describe("checkManifest — mutations must fail by name (H10)", () => {
  test("removing one record → missing point, named by caseId (with expectations)", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      const victim = ls.findIndex(l => l.includes("a=y, b=q") && l.includes("safe-math"))
      if (victim === -1) throw new Error("test setup: victim record not found")
      write(ls.filter((_, i) => i !== victim))
      const text = await problemsOf(out, EXPECTED)
      expect(text).toContain("missing")
      expect(text).toContain("ct > a=y, b=q | strict=[safe-math]")
    })
  })

  test("removing one record is caught even WITHOUT expectations (observed cartesian hole)", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      const victim = ls.findIndex(l => l.includes('"suite":"ct"') && l.includes("a=x, b=p") && l.includes("strict=[]"))
      if (victim === -1) throw new Error("test setup: victim record not found")
      write(ls.filter((_, i) => i !== victim))
      const text = await problemsOf(out)
      expect(text).toContain("cartesian hole")
      expect(text).toContain("ct > a=x, b=p | strict=[]")
    })
  })

  test("duplicating a caseId → duplicate caseId", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      write([...ls, ls[0]])
      const text = await problemsOf(out, EXPECTED)
      expect(text).toContain("duplicate caseId")
    })
  })

  test("tampering with a record's names while keeping caseId → malformed identity", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      const idx = ls.findIndex(l => l.includes('"suite":"ct"'))
      const rec = JSON.parse(ls[idx])
      rec.names.a = "zzz"
      ls[idx] = JSON.stringify(rec)
      write(ls)
      const text = await problemsOf(out)
      expect(text).toContain("does not match its own fields")
    })
  })

  test("changing etalon.kind without the executionKey → identity drift", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      const idx = ls.findIndex(l => l.includes('"suite":"ct"'))
      const rec = JSON.parse(ls[idx])
      rec.etalon = { kind: "compile" }
      ls[idx] = JSON.stringify(rec)
      write(ls)
      const text = await problemsOf(out)
      expect(text).toContain("executionKey does not match")
    })
  })

  test("changing observation CONSISTENTLY (key patched too) → summary counters drift", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      const idx = ls.findIndex(l => l.includes('"suite":"ct"'))
      const rec = JSON.parse(ls[idx])
      rec.etalon = { kind: "compile" }
      rec.executionKey = rec.executionKey.replace("observation=run", "observation=compile")
      ls[idx] = JSON.stringify(rec)
      write(ls)
      const text = await problemsOf(out)
      expect(text).toContain("summary")
    })
  })

  test("losing one of two records sharing an executionKey → the assertion point is named missing", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines().filter(l => !l.includes('"suite":"grp"') || !l.includes("a=y"))
      write(ls)
      const text = await problemsOf(out, EXPECTED)
      expect(text).toContain("missing")
      expect(text).toContain("grp > a=y")
    })
  })

  test("removing a whole axis value is invisible without expectations (documented H10 limit), caught with them", async () => {
    await withManifest(async ({ out, lines, write, patchSummary }) => {
      const ls = lines().filter(l => !(l.includes('"suite":"ct"') && l.includes("b=q")))
      write(ls)
      // actualize the counters so ONLY the axis question is observed here
      // (a stale summary is a separate, always-caught problem)
      patchSummary(s => {
        s.caseCount = 6
        s.executionCount = 5
        s.byObservation = { compile: 2, run: 4 }
        s.byTarget = { desktop: 6 }
      })
      // observed axes shrink consistently — nothing to notice (hence the
      // expectations parameter: declarations are the only source of truth
      // for axis width)
      const blind = await checkManifest(out)
      expect(String(blind.ok)).toBe("true")
      const text = await problemsOf(out, EXPECTED)
      expect(text).toContain("missing")
      expect(text).toContain("b=q")
    })
  })

  test("tampering with the summary caseCount → summary mismatch", async () => {
    await withManifest(async ({ out, patchSummary }) => {
      patchSummary(s => { s.caseCount = 11 })
      const text = await problemsOf(out, EXPECTED)
      expect(text).toContain("summary caseCount")
    })
  })

  test("deleting the summary file → summary file missing", async () => {
    await withManifest(async ({ out, summaryPath }) => {
      rmSync(summaryPath)
      const text = await problemsOf(out)
      expect(text).toContain("summary file missing")
    })
  })

  test("a broken JSON line → not valid JSON", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      ls[2] = "{oops"
      write(ls)
      const text = await problemsOf(out)
      expect(text).toContain("not valid JSON")
    })
  })

  test("swapping two adjacent records → not canonically sorted", async () => {
    await withManifest(async ({ out, lines, write }) => {
      const ls = lines()
      // mid-file ct records carry distinct executionKeys — swapping any two
      // neighbors breaks the canonical order (grp records sort first:
      // observation=compile < run)
      const idx = 5
      if (ls.length <= idx + 1) throw new Error("test setup: expected at least 7 records")
      ;[ls[idx], ls[idx + 1]] = [ls[idx + 1], ls[idx]]
      write(ls)
      const text = await problemsOf(out)
      expect(text).toContain("not canonically sorted")
    })
  })

  test("a missing manifest file → named error, not a crash", async () => {
    const report = await checkManifest(join(tmpdir(), "tsc-no-such-manifest-xyz.jsonl"))
    expect(String(report.ok)).toBe("false")
    expect(report.problems.join("\n")).toContain("manifest file missing")
  })
})
