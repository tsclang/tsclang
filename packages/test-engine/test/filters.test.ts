// Self-test: multi-filter execution (#309) — the -t flag takes several
// space-separated substrings with OR semantics: a test runs when its full
// name matches ANY active filter.
// Guards the ci.yml false-green: filters are never silently dropped.
import { describe, test, expect, runSuite } from "../src/engine.ts"
import { describe as d, test as t } from "../src/engine.ts"

describe("multi-filter (filters: string[], OR semantics)", () => {
  test("several filters: union of matches runs, the rest count as skipped", async () => {
    const ran: string[] = []
    const s = await runSuite(() => {
      t("alpha one", () => { ran.push("alpha one") })
      t("beta two", () => { ran.push("beta two") })
      t("gamma three", () => { ran.push("gamma three") })
    }, { filters: ["alpha", "gamma"] })
    expect(String(s.total)).toBe("3")
    expect(String(s.passed)).toBe("2")
    expect(String(s.skipped)).toBe("1")
    expect(ran.join(",")).toBe("alpha one,gamma three")
  })

  test("filters match the describe context part of the full name", async () => {
    const ran: string[] = []
    const s = await runSuite(() => {
      d("outer ctx", () => {
        t("inside", () => { ran.push("inside") })
      })
      t("plain", () => { ran.push("plain") })
    }, { filters: ["outer"] })
    expect(String(s.passed)).toBe("1")
    expect(ran.join(",")).toBe("inside")
  })

  test("empty filters array means no filtering (everything runs)", async () => {
    const s = await runSuite(() => {
      t("a", () => {})
      t("b", () => {})
    }, { filters: [] })
    expect(String(s.passed)).toBe("2")
    expect(String(s.skipped)).toBe("0")
  })

  test("a filter that matches nothing is an error, not a green empty run", async () => {
    let err = ""
    try {
      await runSuite(() => { t("alpha", () => {}) }, { filters: ["zzz"] })
    } catch (e) {
      err = e instanceof Error ? e.message : String(e)
    }
    expect(err).toContain("zzz")
    expect(err).toContain("no test")
  })

  test("EACH filter value must match something — a typo'd value is loud, not silently dropped", async () => {
    let err = ""
    try {
      await runSuite(() => { t("alpha", () => {}) }, { filters: ["alpha", "zzz"] })
    } catch (e) {
      err = e instanceof Error ? e.message : String(e)
    }
    expect(err).toContain("zzz")
    expect(err).toContain("no test")
  })

  test("a skip-marked test matching the filter still counts as a match (no error)", async () => {
    const s = await runSuite(() => {
      t.skip("alpha skip", () => {})
    }, { filters: ["alpha"] })
    expect(String(s.skipped)).toBe("1")
  })
})
