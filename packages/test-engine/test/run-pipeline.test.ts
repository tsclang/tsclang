// Self-test: run() vertical slice (TSC → C → binary → stdout) — positive and
// negative paths through all three pipeline phases
// Ref: #206 steps 1-2, 8
import { join } from "path"
import { describe, test, expect, run, build, compile, TscCompilationError, CompileError, RuntimeError } from "../src/engine.ts"

describe("run() vertical slice — positive", () => {
  test("console.log(42) → \"42\"", () => {
    expect(run("console.log(42)")).toBe("42")
  })

  test("console.log(\"hello\") → \"hello\"", () => {
    expect(run('console.log("hello")')).toBe("hello")
  })

  test("multi-statement program: 6 * 7 = 42", () => {
    expect(run(`
      let x: i32 = 6
      let y: i32 = 7
      console.log(x * y)
    `)).toBe("42")
  })
})

describe("run() vertical slice — negative", () => {
  test("invalid .tsc → TscCompilationError from phase tsc", () => {
    expect(() => run("let x: i32 = @@@")).toThrow(TscCompilationError)
  })

  // NOTE: semantic errors (type mismatch, unknown type, undeclared variable)
  // currently surface as CompileError — the compiler does not type-check;
  // tracked separately, see the compiler issue referenced in #206 step 10

  test("unknown compiler name → CompileError naming it", () => {
    expect(() => run("console.log(1)", { compiler: "definitely-not-a-compiler" })).toThrow(CompileError, "definitely-not-a-compiler")
  })

  test("hung binary killed by timeout → RuntimeError", () => {
    expect(() => run("while (true) { }", { timeoutMs: 60 })).toThrow(RuntimeError)
  })
})

describe("build() — tsc → C → C-compilation, no execution (H1)", () => {
  test("a valid program builds without throwing and returns nothing", () => {
    build("console.log(1 + 1)")
  })

  test("invalid .tsc → TscCompilationError (the tsc phase still gates)", () => {
    expect(() => build("let x: i32 = @@@")).toThrow(TscCompilationError)
  })

  test("a tsc-level type error → TscCompilationError", () => {
    expect(() => build("let x: i8 = 200")).toThrow(TscCompilationError)
  })

  test("respects the pinned compiler option like run() does", () => {
    expect(() => build("console.log(1)", { compiler: "definitely-not-a-compiler" })).toThrow(CompileError, "definitely-not-a-compiler")
  })

  test("accepts a file path as well as inline source", () => {
    const path = join(import.meta.dirname!, "fixtures", "runpath", "main.tsc")
    build(path)
  })
})

describe("error identity — no masking (#311, audit H2/M2)", () => {
  // TscCompilationError must mean REAL compiler diagnostics (isTscErrorBag).
  // Anything else — internal pipeline crashes, missing fixture files, FS
  // errors — rethrows as-is: a wrapped crash would satisfy { kind: "error" }
  // etalons and turn engine/compiler bugs into silent greens (П6).
  const describe_ = (e: unknown) => ({
    cls: (e as any)?.constructor?.name ?? typeof e,
    msg: e instanceof Error ? e.message : String(e),
    code: (e as any)?.code ?? "",
  })

  test("run(): a non-diagnostic failure is NOT wrapped into TscCompilationError", () => {
    let caught: unknown = null
    try { run(`definitely-missing-fixture-${process.pid}.tsc`) } catch (e) { caught = e }
    const d = describe_(caught)
    expect(d.cls).toBe("Error") // the raw Node FS error, not our wrapper
    expect(d.code).toBe("ENOENT")
  })

  test("compile(): a non-diagnostic failure is NOT wrapped either (symmetry)", () => {
    let caught: unknown = null
    try { compile(`definitely-missing-fixture-${process.pid}.tsc`) } catch (e) { caught = e }
    const d = describe_(caught)
    expect(d.cls).toBe("Error")
    expect(d.code).toBe("ENOENT")
  })

  test("compile() and run() throw the SAME formatted TscCompilationError on a tsc diagnostic (M2)", () => {
    const src = "let x: i8 = 200"
    let runRes: ReturnType<typeof describe_> | null = null
    let compileRes: ReturnType<typeof describe_> | null = null
    try { run(src) } catch (e) { runRes = describe_(e) }
    try { compile(src) } catch (e) { compileRes = describe_(e) }
    expect(compileRes!.cls).toBe("TscCompilationError")
    expect(compileRes!.cls).toBe(runRes!.cls)
    expect(compileRes!.msg).toBe(runRes!.msg)
  })

  test("the diagnostic message carries the [E...] code in BOTH paths", () => {
    let msg = ""
    try { compile("let x: i8 = 200") } catch (e) { msg = e instanceof Error ? e.message : String(e) }
    expect(msg).toContain("[E101]")
    let msg2 = ""
    try { run("let x: i8 = 200") } catch (e) { msg2 = e instanceof Error ? e.message : String(e) }
    expect(msg2).toContain("[E101]")
  })

  test("parse and semantics diagnostics stay TscCompilationError", () => {
    // parse errors carry no E-code — message-only form is fine, but the CLASS
    // must be TscCompilationError in both entry points (a raw bag object or a
    // bare Error here would break toThrow(TscCompilationError) consumers)
    expect(() => run("let x: i32 = @@@")).toThrow(TscCompilationError)
    expect(() => compile("let x: i32 = @@@")).toThrow(TscCompilationError)
    let msg = ""
    try { compile("let x: i32 = @@@") } catch (e) { msg = e instanceof Error ? e.message : String(e) }
    expect(msg).toContain("Unexpected token")
  })
})
