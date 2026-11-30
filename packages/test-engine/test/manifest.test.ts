// Self-test: manifest dry-run (#312, CONTRACT §6.1 — the full-manifest mode;
// audit H4/M8/B3) — streaming JSONL generation, caseId uniqueness,
// executionKey identity (resolved backend included), etalon-once-at-
// generation invariant (§3.10 survives dry-run), byte-for-byte
// reproducibility, and the CLI --manifest door.
import { mkdtempSync, rmSync, readFileSync, existsSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { createHash } from "crypto"
import { generateManifest } from "../src/manifest.ts"
import { describe, test, expect, sets, settings, contract, getDefaultCompiler } from "@tsclang/test-engine"
import * as pub from "@tsclang/test-engine"

/** Temp dir per case; removed in finally so a failing assert leaks nothing. */
async function withTmp(fn: (out: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tsc-manifest-"))
  try {
    await fn(join(dir, "manifest.jsonl"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function readRecords(out: string): any[] {
  return readFileSync(out, "utf8").trim().split("\n").map(l => JSON.parse(l))
}

describe("generateManifest — streaming dry-run (H4)", () => {
  const DECL = () => sets(
    { a: ["x", "y"], b: ["p", "q"] },
    settings({ strict: [[], ["safe-math"]], target: ["desktop"], defaultNumber: ["i32"] }),
  )

  test("public re-export: generateManifest is part of the canonical import (audit B2 pattern)", () => {
    expect(String(typeof pub.generateManifest)).toBe("function")
  })

  test("contract points are streamed to JSONL, not registered as tests", async () => {
    await withTmp(async out => {
      const res = await generateManifest(() => {
        contract(DECL(), {
          title: "ct",
          render: n => `// src ${n.a}-${n.b}`,
          etalon: () => ({ kind: "run", stdout: "1" }),
        })
      }, { outPath: out })
      expect(String(res.summary.caseCount)).toBe("8") // 2×2 names × 2 strict
      expect(String(res.summary.executionCount)).toBe("8") // every source differs
      expect(String(res.summary.suiteCount)).toBe("1")
      expect(String(res.summary.plainTestCount)).toBe("0")
      const recs = readRecords(out)
      expect(String(recs.length)).toBe("8")
      // records are canonically sorted by executionKey — look points up by
      // caseId instead of assuming generation order
      const first = recs.find(r => r.caseId === "ct > a=x, b=p | strict=[], target=desktop, defaultNumber=i32")!
      expect(first.suite).toBe("ct")
      expect(JSON.stringify(first.names)).toBe('{"a":"x","b":"p"}')
      expect(first.backend).toBe(getDefaultCompiler())
      expect(String(existsSync(res.summaryPath))).toBe("true")
    })
  })

  test("etalon and render are called exactly ONCE per point (the §3.10 invariant holds in dry-run)", async () => {
    await withTmp(async out => {
      let etalonCalls = 0
      let renderCalls = 0
      const res = await generateManifest(() => {
        contract(DECL(), {
          title: "ct",
          render: n => { renderCalls++; return `// ${n.a}` },
          etalon: () => { etalonCalls++; return { kind: "run", stdout: "1" } },
        })
      }, { outPath: out })
      expect(String(etalonCalls)).toBe("8")
      expect(String(renderCalls)).toBe("8")
      expect(String(res.summary.caseCount)).toBe("8")
    })
  })

  test("sourceHash is sha256 of render(names) — recomputed independently", async () => {
    await withTmp(async out => {
      await generateManifest(() => {
        contract(
          sets({ a: ["x"] }, settings({ defaultNumber: ["i32"] })),
          { title: "ct", render: n => `// src ${n.a}`, etalon: () => ({ kind: "compile" }) },
        )
      }, { outPath: out })
      const rec = readRecords(out)[0]
      const hex = createHash("sha256").update("// src x").digest("hex")
      expect(rec.sourceHash).toBe(`sha256:${hex}`)
    })
  })

  test("plain test() calls do not join the manifest but are counted (plainTestCount)", async () => {
    await withTmp(async out => {
      const res = await generateManifest(() => {
        test("a plain test never enters a manifest", () => {})
        contract(
          sets({ a: ["x"] }, settings({ defaultNumber: ["i32"] })),
          { title: "ct", render: () => "// s", etalon: () => ({ kind: "run", stdout: "1" }) },
        )
      }, { outPath: out })
      expect(String(res.summary.caseCount)).toBe("1")
      expect(String(res.summary.plainTestCount)).toBe("1")
    })
  })

  test("a registration with no contract points is a named error — never an empty green manifest", async () => {
    let err = ""
    await withTmp(async out => {
      try {
        await generateManifest(() => { test("plain only", () => {}) }, { outPath: out })
      } catch (e) { err = e instanceof Error ? e.message : String(e) }
    })
    expect(err).toContain("no contract points")
  })

  test("error/compile observations are recorded with their etalon", async () => {
    await withTmp(async out => {
      const res = await generateManifest(() => {
        contract(
          sets({ n: ["r", "c", "e"] }, settings({ defaultNumber: ["i32"] })),
          {
            title: "ct",
            render: n => `// ${n.n}`,
            etalon: p => p.names.n === "r"
              ? { kind: "run", stdout: "1" }
              : p.names.n === "c" ? { kind: "compile" } : { kind: "error", fragment: "E101" },
          },
        )
      }, { outPath: out })
      const recs = readRecords(out)
      const byObs: Record<string, any> = {}
      for (const r of recs) byObs[r.executionKey.split("observation=")[1].split("|")[0]] = r
      expect(String(byObs.run !== undefined)).toBe("true")
      expect(String(byObs.compile !== undefined)).toBe("true")
      expect(byObs.error.etalon.fragment).toBe("E101")
      expect(JSON.stringify(res.summary.byObservation)).toBe('{"compile":1,"error":1,"run":1}')
    })
  })
})

describe("caseId / executionKey (B3, M8)", () => {
  test("duplicate caseIds are a named error (the same declaration registered twice)", async () => {
    let err = ""
    await withTmp(async out => {
      try {
        await generateManifest(() => {
          const decl = {
            title: "ct",
            render: () => "// s",
            etalon: () => ({ kind: "compile" }) as const,
          }
          const suite = sets({ a: ["x"] }, settings({ defaultNumber: ["i32"] }))
          contract(suite, decl)
          contract(suite, decl)
        }, { outPath: out })
      } catch (e) { err = e instanceof Error ? e.message : String(e) }
    })
    expect(err).toContain("duplicate caseId")
    expect(err).toContain("ct > a=x")
  })

  test("same source × two defaultNumber values → DISTINCT executionKeys (settings axes separate executions)", async () => {
    await withTmp(async out => {
      const res = await generateManifest(() => {
        contract(
          sets({ a: ["x"] }, settings({ defaultNumber: ["i32", "i64"] })),
          { title: "ct", render: () => "// same", etalon: () => ({ kind: "compile" }) },
        )
      }, { outPath: out })
      const recs = readRecords(out)
      expect(String(recs.length)).toBe("2")
      expect(String(res.summary.executionCount)).toBe("2")
      expect(String(recs[0].executionKey !== recs[1].executionKey)).toBe("true")
    })
  })

  test("two points sharing one executionKey both stay in the manifest, sorted adjacent (B3 grouping)", async () => {
    await withTmp(async out => {
      const res = await generateManifest(() => {
        contract(
          sets({ a: ["x", "y"] }, settings({ defaultNumber: ["i32"] })),
          { title: "ct", render: () => "// identical", etalon: () => ({ kind: "compile" }) },
        )
      }, { outPath: out })
      const recs = readRecords(out)
      expect(String(recs.length)).toBe("2")
      expect(String(res.summary.executionCount)).toBe("1")
      expect(recs[0].executionKey).toBe(recs[1].executionKey)
      expect(String(recs[0].caseId !== recs[1].caseId)).toBe("true")
    })
  })

  test("resolved backend is part of the key (M8): desktop vs nes never collide", async () => {
    await withTmp(async out => {
      await generateManifest(() => {
        contract(
          sets({ a: ["x"] }, settings({ target: ["desktop", "nes"], defaultNumber: ["i32"] })),
          { title: "ct", render: () => "// same", etalon: () => ({ kind: "compile" }) },
        )
      }, { outPath: out })
      const recs = readRecords(out)
      const desktop = recs.find(r => r.settings.target === "desktop")!
      const nes = recs.find(r => r.settings.target === "nes")!
      expect(desktop.backend).toBe(getDefaultCompiler())
      expect(String(nes.backend === null)).toBe("true")
      expect(nes.executionKey).toContain("backend=none")
      expect(String(desktop.executionKey !== nes.executionKey)).toBe("true")
    })
  })
})

describe("reproducibility (H4 DoD)", () => {
  test("a repeated dry-run is byte-for-byte identical (JSONL and summary)", async () => {
    const dirs = [mkdtempSync(join(tmpdir(), "tsc-manifest-")), mkdtempSync(join(tmpdir(), "tsc-manifest-"))]
    try {
      const register = () => {
        contract(
          sets({ a: ["x", "y"] }, settings({ strict: [[], ["safe-math"]], defaultNumber: ["i32", "f64"] })),
          { title: "ct", render: n => `// ${n.a}`, etalon: () => ({ kind: "run", stdout: "1" }) },
        )
      }
      const first = await generateManifest(register, { outPath: join(dirs[0], "manifest.jsonl") })
      const second = await generateManifest(register, { outPath: join(dirs[1], "manifest.jsonl") })
      const a = readFileSync(first.path)
      const b = readFileSync(second.path)
      expect(String(Buffer.compare(a, b))).toBe("0")
      expect(readFileSync(first.summaryPath, "utf8")).toBe(readFileSync(second.summaryPath, "utf8"))
    } finally {
      for (const d of dirs) rmSync(d, { recursive: true, force: true })
    }
  })
})
