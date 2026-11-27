// Self-test: run(path) parity with compile(path) + the rootDir option
// (#309, add.plan шаг 1в) — drivers run real .tsc fixtures, and inline
// code resolves relative imports against rootDir.
import { join } from "path"
import { describe, test, expect, run, compile } from "../src/engine.ts"

const FIX = join(import.meta.dirname!, "fixtures", "runpath")

describe("run(path) / rootDir", () => {
  test("run(path) executes a .tsc fixture (caller-relative, like compile(path))", () => {
    const out = run("./fixtures/runpath/main.tsc")
    expect(out).toBe("2")
  })

  test("run(path) accepts an absolute path", () => {
    const out = run(join(FIX, "main.tsc"))
    expect(out).toBe("2")
  })

  test("run(path) honors opts.rootDir over the caller directory", () => {
    const out = run("main.tsc", { rootDir: FIX })
    expect(out).toBe("2")
  })

  test("run(inline, { rootDir }) resolves relative imports against rootDir", () => {
    const out = run('import { two } from "./dep"\nconsole.log(two())', { rootDir: FIX })
    expect(out).toBe("2")
  })

  test("compile(inline, { rootDir }) resolves relative imports against rootDir", () => {
    const c = compile('import { two } from "./dep"\nconsole.log(two())', { rootDir: FIX })
    expect(c).toContain("int main")
    expect(c).toContain("two")
  })

  test("run(path) propagates compile diagnostics as TscCompilationError", () => {
    // err.tsc carries a real E101 diagnostic — must surface as the wrapper
    let err = ""
    try { run(join(FIX, "err.tsc")) } catch (e) { err = e instanceof Error ? `${e.name}: ${e.message}` : String(e) }
    expect(err).toContain("TscCompilationError")
    expect(err).toContain("[E101]")
  })

  test("run(path) on a MISSING fixture rethrows the FS error as-is (#311)", () => {
    // A missing file is not a compiler diagnostic: wrapping it into
    // TscCompilationError masked the real class (audit H2)
    let err = ""
    try { run(join(FIX, "nope.tsc")) } catch (e) { err = e instanceof Error ? `${e.name}: ${(e as any).code ?? ""}` : String(e) }
    expect(err).toContain("Error: ENOENT")
    expect(err).not.toContain("TscCompilationError")
  })
})
