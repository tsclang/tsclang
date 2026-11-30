// manifest-carrier.test.ts — the synthetic scale carrier of CONTRACT §6.2
// (#312): proves the DoD "a 10⁵-point suite dry-runs in seconds" against the
// real machinery. No compilation happens; every point renders a UNIQUE
// source, so every record carries its own sourceHash and its own
// executionKey — the worst case for both the streaming generator and the
// completeness checker. The 10⁶ variant (a fifth name axis) is opt-in via
// TSC_CARRIER_MILLION=1: CI proves 10⁵ on every run, the million run is a
// manual/nightly proof, not a per-commit cost.
import { mkdtempSync, rmSync, readFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { describe, test, expect, sets, settings, contract } from "@tsclang/test-engine"
import { generateManifest } from "../src/manifest.ts"
import { checkManifest } from "../src/completeness.ts"
import type { SuiteExpectation } from "../src/completeness.ts"

const MILLION = process.env.TSC_CARRIER_MILLION === "1"

/** 10 values per name axis: "a0".."a9". */
const vals = (p: string): string[] => Array.from({ length: 10 }, (_, i) => `${p}${i}`)

/** Five canonical strict sets: the empty set, three single rules, and one
 *  two-rule set (exercises the sorted "+" join of M12). */
const STRICT_SETS: readonly (readonly string[])[] = [
  [], ["safe-math"], ["no-lossy-cast"], ["no-unsafe"], ["no-any", "safe-math"],
]

/** 4 name axes × 10 values × 5 strict × 2 defaultNumber = 10⁵ points
 *  (10⁶ with the fifth axis in million mode). */
const carrierNames = (): Record<string, string[]> => {
  const axes: Record<string, string[]> = { a: vals("a"), b: vals("b"), c: vals("c"), d: vals("d") }
  if (MILLION) axes.e = vals("e")
  return axes
}

const POINTS = (MILLION ? 100000 : 10000) * STRICT_SETS.length * 2

const registerCarrier = () => {
  contract(
    sets(carrierNames(), settings({ strict: STRICT_SETS, defaultNumber: ["i32", "f64"] })),
    { title: "carrier", render: n => `// carrier ${Object.values(n).join(" ")}`, etalon: () => ({ kind: "compile" }) },
  )
}

const expectedCarrier = (): SuiteExpectation[] => [{
  suite: "carrier",
  names: carrierNames(),
  strict: STRICT_SETS,
  target: ["desktop"],
  defaultNumber: ["i32", "f64"],
}]

/** Dry-run the carrier into a fresh dir; returns the timing for the budget. */
async function dryRun(dir: string) {
  const out = join(dir, "manifest.jsonl")
  const started = Date.now()
  const res = await generateManifest(registerCarrier, { outPath: out })
  return { out, res, ms: Date.now() - started }
}

describe("manifest-carrier — synthetic DoD scale proof (CONTRACT §6.2)", () => {
  test(`carrier ${POINTS} points: dry-run in seconds, counters exact, independent completeness green`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "tsc-carrier-"))
    try {
      const { out, res, ms } = await dryRun(dir)
      // Absolute DoD budget with a wide margin (observed: seconds): its job
      // is to catch a QUADRATIC regression (minutes at 10⁵), not to benchmark
      // the machine
      const budget = MILLION ? 120_000 : 30_000
      if (ms >= budget) throw new Error(`dry-run took ${ms}ms (budget ${budget}ms) — scaling regression`)
      const summary = JSON.parse(readFileSync(res.summaryPath, "utf8"))
      if (summary.caseCount !== POINTS) throw new Error(`caseCount ${summary.caseCount} ≠ ${POINTS}`)
      // unique source per point → unique sourceHash → unique executionKey
      if (summary.executionCount !== POINTS) throw new Error(`executionCount ${summary.executionCount} ≠ ${POINTS}`)
      if (summary.suiteCount !== 1) throw new Error(`suiteCount ${summary.suiteCount} ≠ 1`)
      const report = await checkManifest(out, expectedCarrier())
      expect(String(report.ok)).toBe("true")
      expect(String(report.caseCount)).toBe(String(POINTS))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("carrier is byte-for-byte reproducible at scale (JSONL and summary)", async () => {
    const dirs = [mkdtempSync(join(tmpdir(), "tsc-carrier-")), mkdtempSync(join(tmpdir(), "tsc-carrier-"))]
    try {
      const first = await dryRun(dirs[0])
      const second = await dryRun(dirs[1])
      expect(String(Buffer.compare(readFileSync(first.out), readFileSync(second.out)))).toBe("0")
      expect(readFileSync(first.res.summaryPath, "utf8")).toBe(readFileSync(second.res.summaryPath, "utf8"))
    } finally {
      for (const d of dirs) rmSync(d, { recursive: true, force: true })
    }
  })

  // Opt-in 10⁶ proof: same carrier, fifth name axis. Skipped unless
  // TSC_CARRIER_MILLION=1 — the million run costs ~10× of the 10⁵ one.
  const millionTest = MILLION ? test : test.skip
  millionTest("TSC_CARRIER_MILLION: the fifth axis scales to 10⁶ under the widened budget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tsc-carrier-1m-"))
    try {
      const { out, res, ms } = await dryRun(dir)
      if (ms >= 240_000) throw new Error(`10⁶ dry-run took ${ms}ms — scaling regression`)
      const summary = JSON.parse(readFileSync(res.summaryPath, "utf8"))
      if (summary.caseCount !== 1000000) throw new Error(`caseCount ${summary.caseCount} ≠ 1000000`)
      const report = await checkManifest(out)
      expect(String(report.ok)).toBe("true")
      expect(String(report.caseCount)).toBe("1000000")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
