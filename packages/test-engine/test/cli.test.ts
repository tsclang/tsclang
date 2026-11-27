// Self-test: CLI runner (#309, CONTRACT §6.1) — arg parsing, discovery,
// empty-green guards and exit codes. The runner is the single door; nothing
// positional is ever silently dropped (the ci.yml book-shard lesson).
import { join } from "path"
import { parseCliArgs, discoverTests, main } from "../src/cli.ts"
import { describe, test, expect } from "../src/engine.ts"
import type { Summary } from "../src/engine.ts"

const FIX = join(import.meta.dirname!, "fixtures", "runner")
const FIX_FAIL = join(import.meta.dirname!, "fixtures", "runner-fail")

describe("parseCliArgs", () => {
  test("positional path + one -t with many space-separated values (OR semantics)", () => {
    const a = parseCliArgs(["some/path", "-t", "i32", "u8", "avr"])
    expect(a.path ?? "").toBe("some/path")
    expect(a.filters.join(",")).toBe("i32,u8,avr")
  })

  test("--test alias takes many values too", () => {
    const a = parseCliArgs(["p", "--test", "alpha", "beta"])
    expect(a.filters.join(",")).toBe("alpha,beta")
  })

  test("bare words after -t are filters, not a path (the path must precede -t)", () => {
    const a = parseCliArgs(["-t", "a", "b"])
    expect(String(a.path === undefined)).toBe("true")
    expect(a.filters.join(",")).toBe("a,b")
  })

  test("flags keep parsing after -t values; collecting does not reset", () => {
    const a = parseCliArgs(["p", "-t", "a", "b", "--json=out.json"])
    expect(a.path ?? "").toBe("p")
    expect(a.filters.join(",")).toBe("a,b")
    expect(a.jsonPath ?? "").toBe("out.json")
  })

  test("-t=value form is forbidden", () => {
    let err = ""
    try { parseCliArgs(["-t=i32"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("-t=i32")
  })

  test("--test=value form is forbidden", () => {
    let err = ""
    try { parseCliArgs(["--test=x"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("--test=x")
  })

  test("a second -t is an error — one flag, values are space-separated", () => {
    let err = ""
    try { parseCliArgs(["-t", "a", "-t", "b"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("-t")
  })

  test("--json[=path] defaults to test-report.json", () => {
    const a = parseCliArgs(["--json"])
    expect(a.jsonPath ?? "").toBe("test-report.json")
    const b = parseCliArgs(["--json=out.json"])
    expect(b.jsonPath ?? "").toBe("out.json")
  })

  test("no args: empty invocation (runner falls back to the default corpus)", () => {
    const a = parseCliArgs([])
    expect(String(a.filters.length)).toBe("0")
    expect(String(a.path === undefined)).toBe("true")
  })

  test("second bare word is an error — nothing is silently dropped", () => {
    let err = ""
    try { parseCliArgs(["00.1", "00.3"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("00.3")
  })

  test("unknown flag is an error, not a silent ignore", () => {
    let err = ""
    try { parseCliArgs(["--stage", "x"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("--stage")
  })

  test("-t without a value is an error", () => {
    let err = ""
    try { parseCliArgs(["-t"]) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("-t")
  })
})

describe("discoverTests", () => {
  test("directory discovery: recursive, sorted, *.test.ts only", () => {
    const files = discoverTests(FIX)
    const rel = files.map(f => f.slice(FIX.length + 1).replace(/\\/g, "/"))
    expect(rel.join("|")).toBe("alpha.test.ts|beta.test.ts|sub/gamma.test.ts")
  })

  test("a single file path discovers exactly that file", () => {
    const files = discoverTests(join(FIX, "alpha.test.ts"))
    expect(String(files.length)).toBe("1")
    expect(files[0].replace(/\\/g, "/").endsWith("alpha.test.ts")).toBe("true")
  })
})

describe("main() end-to-end (fixtures/runner)", () => {
  test("runs discovered tests; green run → exit code 0", async () => {
    const r = await main([FIX])
    expect(String(r.code)).toBe("0")
    expect(String(r.summary?.passed)).toBe("3")
    expect(String(r.summary?.skipped)).toBe("0")
  })

  test("-t filters within the discovered set (one flag, several values)", async () => {
    const r = await main([FIX, "-t", "alpha", "gamma"])
    expect(String(r.code)).toBe("0")
    expect(String(r.summary?.passed)).toBe("2")
    expect(String(r.summary?.skipped)).toBe("1")
  })

  test("a failing test → exit code 1", async () => {
    const r = await main([FIX_FAIL])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary?.failed)).toBe("1")
  })

  test("-t with no matches → exit 1 (guard: no empty green)", async () => {
    const r = await main([FIX, "-t", "zzz"])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary === null)).toBe("true")
  })

  test("nonexistent path → exit 1 (guard)", async () => {
    const r = await main([join(FIX, "nope")])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary === null)).toBe("true")
  })

  test("directory with no *.test.ts → exit 1 (guard: empty discovery)", async () => {
    const r = await main([join(FIX, "empty-dir")])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary === null)).toBe("true")
  })

  test("a discovered module that registers nothing → exit 1 (guard: registered-but-never-executed twin)", async () => {
    const r = await main([join(import.meta.dirname!, "fixtures", "runner-empty")])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary === null)).toBe("true")
  })

  test("test.only in the discovered tree → exit 1 (H5: selection belongs to -t, not to source edits)", async () => {
    const r = await main([join(import.meta.dirname!, "fixtures", "runner-only")])
    expect(String(r.code)).toBe("1")
    expect(String(r.summary === null)).toBe("true")
  })
})

// Type-only import usage guard (keeps Summary referenced for future asserts)
type _KeepSummary = Summary
