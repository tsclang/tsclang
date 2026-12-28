import { writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync } from "fs"
import { tmpdir, release } from "os"
import { join, resolve, dirname, basename } from "path"
import { fileURLToPath } from "url"
import { compileTsc, parsePlatformDecl, capabilityDefines } from "@tsclang/compiler"
import { RUNTIME_DIR, PROFILES_DIR } from "@tsclang/shared"
import { registerAll, getBackend, getDefaultCompiler, normalizeC, toWslPath, listAvailable, msys2Bash, toMsysPath, shQuote, bashLoginArgs, bashExec, androidTargetFlagFor, buildAdbShellArgs, parseAdbRunOut, adbHasDevice, ndkClangTool, libuvDirsForTriple, extractCStructure, type CompilerBackend, type CStructure } from "./compilers/index.js"
import { matrix, filterValidTypes, ALL_NUMBER_TYPES, DEFAULT_NUMBER_TYPES, DEFAULT_TARGETS, STRICT_ALL } from "./matrix.js"
import type { ManifestWriter } from "./manifest.js"

registerAll()

export { normalizeC, toWslPath, getBackend, getDefaultCompiler, listAvailable, msys2Bash, toMsysPath, shQuote, bashLoginArgs, bashExec, androidTargetFlagFor, buildAdbShellArgs, parseAdbRunOut, adbHasDevice, ndkClangTool, libuvDirsForTriple, extractCStructure }
export type { CStructure }
export { matrix, filterValidTypes, ALL_NUMBER_TYPES, DEFAULT_NUMBER_TYPES, DEFAULT_TARGETS, STRICT_ALL }

/** Target profile → backend able to compile AND run code for that platform.
 *  backend: null means no backend/simulator is registered for the real
 *  hardware — the profile's capability caps are still testable on a desktop
 *  compiler (C-fragment compare), but that is NOT the target platform. */
export interface TargetBackendEntry {
  target: string
  backend: string | null
  note?: string
}

const TARGET_BACKENDS: TargetBackendEntry[] = [
  { target: "desktop", backend: "gcc" },
  { target: "avr", backend: "avr-gcc" },
  { target: "avr-coop", backend: "avr-gcc" },
  { target: "avr-heap", backend: "avr-gcc" },
  { target: "wasm", backend: "wasm" },
  { target: "wasm32", backend: "wasm" },
  { target: "arm", backend: null, note: "no arm-none-eabi backend registered" },
  // #283 phase 2: android run tier — ndk-clang cross-compiles, adb runs on a
  // connected device/emulator (triple auto-detected from ro.product.cpu.abi)
  { target: "android", backend: "ndk-clang" },
  // #283 phase 3: ios compiles through xcrun on macOS; simulator-triple
  // binaries are host-runnable macho, so ios-sim runs them without an emulator
  { target: "ios", backend: "ios-sim" },
  { target: "dos", backend: null, note: "no DOS compiler/simulator backend" },
  { target: "genesis", backend: null, note: "no Genesis simulator" },
  { target: "nes", backend: null, note: "no NES simulator (caps profile testable on desktop gcc only)" },
  { target: "ps2", backend: null, note: "no PS2 simulator" },
  { target: "spectrum", backend: null, note: "no ZX Spectrum simulator (caps profile testable on desktop gcc only)" },
]

export const platformMatrix = {
  defaultNumber: ["i8", "i16", "i32", "i64", "u8", "u16", "u32", "u64", "f32", "f64", "d8", "d16", "d32", "d64"],
  /** Full honest model: every compiler profile (packages/compiler/src/profiles/*) appears here */
  targetBackends: TARGET_BACKENDS,
  /** Runnable subset (has a real backend) — kept as a flat list for iteration convenience */
  targets: TARGET_BACKENDS.filter(t => t.backend !== null).map(t => t.target),
  strict: [[], ["safe-math"], ["no-lossy-cast"], ["safe-math", "no-lossy-cast"]],
  // Capability parameters (direct, not via profiles)
  fpu: [true, false],
  bits: [8, 16, 32, 64],
  allocator: ["heap", "static", "none"],
  async: ["libuv", "state_machine", "none"],
  usize: ["u16", "u32", "u64"],
  // C compilers (all registered backends)
  compilers: ["gcc", "clang", "msvc", "avr-gcc", "wasm", "ndk-clang", "ios-sim"],
}

/** The ONE honest target→backend lookup (B1): the availability gate and the
 *  execution path must resolve the same backend, so a non-desktop target can
 *  never be silently executed by the desktop default compiler. desktop maps to
 *  the default compiler; targets without a registered backend are null — a
 *  deterministic "no toolchain", never a fallback.
 *
 * Memoized per target: resolving "desktop" spawns vswhere/which (~65ms on
 * Windows), and the dry-run manifest calls this lookup once per POINT —
 * unmemoized, a 10⁵-point carrier costs ~2h instead of seconds (#312). A
 * machine with no C toolchain resolves to null instead of throwing, so the
 * manifest stays machine-independent ("backend=none" is an honest identity);
 * the registry is filled at import time and never mutated, so the answer
 * cannot change within a process. */
const targetBackendCache = new Map<string, CompilerBackend | null>()

export function backendForTarget(target: string): CompilerBackend | null {
  const cached = targetBackendCache.get(target)
  if (cached !== undefined) return cached
  let backend: CompilerBackend | null = null
  try {
    if (target === "desktop") {
      backend = getBackend(getDefaultCompiler()) ?? null
    } else {
      const backendName = TARGET_BACKENDS.find(e => e.target === target)?.backend
      backend = !backendName ? null : getBackend(backendName) ?? null
    }
  } catch {
    backend = null // "No C compiler found" here means: no backend to offer
  }
  targetBackendCache.set(target, backend)
  return backend
}

/** Toolchain probes are expensive (a spawning avr-gcc check costs ~400ms over
 *  WSL) and their answer cannot change within a process — so probe once per
 *  backend NAME and cache. A throwing probe counts as unavailable: a broken
 *  availability check must never break a test run. */
const availabilityCache = new Map<string, boolean>()

export function backendAvailable(backend: CompilerBackend): boolean {
  const cached = availabilityCache.get(backend.name)
  if (cached !== undefined) return cached
  let ok = false
  try { ok = backend.isAvailable() === true } catch { ok = false }
  availabilityCache.set(backend.name, ok)
  return ok
}

// Per-type literal value matrix lives in matrix.ts (single source of truth
// for the 02-variables suites); re-exported here for import stability.

export interface CodegenOptions {
  defaultNumber?: string
  async?: string
  allocator?: string
  target?: string
  strict?: string[]
}

export interface TestResult {
  name: string
  passed: boolean
  actual?: string
  expected?: string
  error?: string
  /** Pipeline phase the failure came from: tsc | c-compile | run */
  phase?: string
  /** Known-bug marker ('#NNN'): a failing xfail test counts as xfailed,
   *  a passing one as xpass — neither paints the run red */
  xfail?: string
  /** Set when the test was not executed (skip mode, filter, non-only) */
  skipped?: boolean
}

/** Per-test options. */
export interface TestOpts {
  /** Issue reference for a known bug; the test keeps failing without going red */
  xfail?: string
}

interface DescribeContext {
  kind: "describe"
  /** Full name including ancestors ("outer > inner"); "" for the root */
  name: string
  parent: DescribeContext | null
  /** Tests and nested contexts in registration order (interleaving preserved) */
  entries: Array<TestEntry | DescribeContext>
  beforeAll?: () => unknown
  afterAll?: () => unknown
  beforeEach?: () => unknown
  afterEach?: () => unknown
  /** Lazily set when beforeAll has run (it fires before the first test only) */
  beforeAllRan?: boolean
  /** Set when beforeAll threw — every test in the subtree fails with this */
  beforeAllError?: string
  /** Set when at least one test of this context (or subtree) actually ran —
   *  gates afterAll, so a fully filtered-out context fires no teardown */
  ranAnyTest?: boolean
}

interface TestEntry {
  kind: "test"
  name: string
  callback: () => unknown
  opts?: TestOpts
  /** Selective-run mode: "only" suppresses every other test, "skip" skips this one */
  mode?: "only" | "skip"
}

/** All mutable execution state. Swapping the active state is what makes an
 *  isolated runSuite() possible — the prerequisite for worker parallelism. */
interface EngineState {
  root: DescribeContext
  currentContext: DescribeContext
  results: TestResult[]
  /** Full name of the test being executed — set by runTest, read by the
   *  file-snapshot mode of toMatchC() to key snapshots. */
  currentTest: string | null
  /** Active manifest sink (#312 dry-run): registration streams points into it
   *  instead of the test tree, and nothing ever executes. */
  manifest?: ManifestWriter
}

function freshState(): EngineState {
  const root: DescribeContext = { kind: "describe", name: "", parent: null, entries: [] }
  return { root, currentContext: root, results: [], currentTest: null }
}

const globalState = freshState()
let state = globalState

// === Jest-like API ===

/** Pipeline phase an engine error originates from. */
export type ErrorPhase = "tsc" | "c-compile" | "run"

export class TscCompilationError extends Error {
  readonly phase: ErrorPhase = "tsc"
  constructor(message: string) { super(message); this.name = "TscCompilationError"; }
}

export class CompileError extends Error {
  readonly phase: ErrorPhase = "c-compile"
  constructor(message: string) { super(message); this.name = "CompileError"; }
}

export class RuntimeError extends Error {
  readonly phase: ErrorPhase = "run"
  constructor(message: string) { super(message); this.name = "RuntimeError"; }
}

export interface RunOptions {
  compiler?: string
  target?: string
  defaultNumber?: string
  strict?: string[]
  timeoutMs?: number
  /** Anchor directory for relative .tsc paths AND for relative imports inside
   *  inline code (the temp source file is written inside rootDir). Defaults
   *  to the calling test file's directory. */
  rootDir?: string
  // Capability parameters (direct override, merged on top of profile or desktop defaults)
  fpu?: boolean
  bits?: number
  allocator?: string
  async?: string
  usize?: string
  os?: boolean
  posix?: boolean
  strtoll?: boolean
  /** AVR backend: MCU model for -mmcu= and simavr (e.g. "atmega2560") */
  mcu?: string
  /** AVR backend: simavr clock frequency in Hz (compiled and run must match) */
  freq?: string | number
}

function buildDirectCapabilities(opts?: RunOptions): Record<string, unknown> | undefined {
  if (!opts) return undefined
  const caps: Record<string, unknown> = {}
  let has = false
  if (opts.fpu !== undefined) { caps.fpu = opts.fpu; has = true }
  if (opts.bits !== undefined) { caps.bits = opts.bits; has = true }
  if (opts.allocator !== undefined) { caps.allocator = opts.allocator; has = true }
  if (opts.async !== undefined) { caps.async = opts.async; has = true }
  if (opts.usize !== undefined) { caps.usize = opts.usize; has = true }
  if (opts.os !== undefined) { caps.os = opts.os; has = true }
  if (opts.posix !== undefined) { caps.posix = opts.posix; has = true }
  if (opts.strtoll !== undefined) { caps.strtoll = opts.strtoll; has = true }
  if (opts.defaultNumber !== undefined) { caps.defaultNumber = opts.defaultNumber; has = true }
  return has ? caps : undefined
}

/** Shared codegen-opts resolution for run()/compile()/build(): opts spread
 *  into codegen opts, then the platform profile caps merged with direct
 *  capability overrides (desktop: direct overrides only). */
function resolveCodegenOpts(opts?: RunOptions): any {
  const codegenOpts: any = { ...opts }
  const directCaps = buildDirectCapabilities(opts)
  // Load platform profile for non-desktop targets, then merge direct overrides
  if (codegenOpts.target && codegenOpts.target !== "desktop") {
    const profilesDir = resolve(import.meta.dirname, "..", "..", "compiler", PROFILES_DIR)
    const profilePath = join(profilesDir, codegenOpts.target, "index.d.tsc")
    if (existsSync(profilePath)) {
      const profileCaps = parsePlatformDecl(readFileSync(profilePath, "utf8"), profilePath)
      codegenOpts.capabilities = { ...profileCaps, ...directCaps }
    } else if (directCaps) {
      codegenOpts.capabilities = directCaps
    }
  } else if (directCaps) {
    codegenOpts.capabilities = directCaps
  }
  return codegenOpts
}

/** tsc phase shared by run(), build() AND compile(): resolve the source (a
 *  fixture path, or inline code anchored inside rootDir when given) and
 *  compile it to C. Unified semantics: always through compileTsc — the full
 *  compiler pipeline resolves imports/aliases the raw path would skip; one
 *  code path = one error contract for all three entry points (#311 M2).
 *  Throws TscCompilationError only for real diagnostics (isTscErrorBag,
 *  formatted `[E...] message; ...`); anything else rethrows as-is (#311).
 *  Returns the temp inline file (if any) for the caller's finally-cleanup. */
function compileToC(codeOrPath: string, opts: RunOptions | undefined, codegenOpts: any, tmpDir: string): { c: string; inlineFile: string | null } {
  // Path form (trailing ".tsc"): compile the fixture in place so imports
  // resolve against the fixture's own directory — parity with compile(path).
  // Only the suffix identifies a path: '/'/'\' checks false-positive on
  // division and escapes inside code strings.
  const isPath = codeOrPath.endsWith(".tsc")
  let inlineFile: string | null = null
  try {
    let srcFile: string
    if (isPath) {
      srcFile = resolve(opts?.rootDir ?? callerDir(), codeOrPath)
    } else {
      // Inline code with rootDir: the temp source sits INSIDE rootDir so
      // relative imports of the inline code resolve against it (driver
      // fixtures anchor)
      inlineFile = opts?.rootDir
        ? join(opts.rootDir, `.tsclang-tmp-${process.pid}-${Date.now()}.tsc`)
        : join(tmpDir, "test.tsc")
      writeFileSync(inlineFile, codeOrPath, "utf8")
      srcFile = inlineFile
    }
    return { c: compileTsc(srcFile, codegenOpts).c, inlineFile }
  } catch (e: any) {
    // TscCompilationError means REAL compiler diagnostics (isTscErrorBag) —
    // parse/semantics/codegen error bags with E-codes. Anything else (internal
    // pipeline crash, missing fixture file, FS error) rethrows AS-IS: a
    // wrapped crash would satisfy { kind: "error" } etalons and turn
    // engine/compiler bugs into silent greens (#311, audit H2).
    if (e?.isTscErrorBag) {
      const msgs = e.errors.map((er: any) => er.code ? `[${er.code}] ${er.message || ''}` : (er.message || String(er)))
      throw new TscCompilationError(msgs.join('; '))
    }
    throw e
  }
}

/** C phase shared by run() and build(). Backend selection is the B1 fix: an
 *  explicit opts.compiler stays a deliberate pin; without a pin the target's
 *  OWN toolchain compiles — never a silent desktop fallback. Unavailable
 *  means a loud CompileError naming the compiler or the target+backend. */
function compileToBinary(c: string, opts: RunOptions | undefined, codegenOpts: any, tmpDir: string): { backend: CompilerBackend; compileResult: { success: boolean; binaryPath?: string; stderr: string } } {
  const target = typeof codegenOpts.target === "string" ? codegenOpts.target : "desktop"
  let backend: CompilerBackend | undefined
  if (opts?.compiler) {
    backend = getBackend(opts.compiler)
    if (!backend || !backendAvailable(backend)) throw new CompileError(`compiler "${opts.compiler}" not available`)
  } else {
    backend = backendForTarget(target) ?? undefined
    if (!backend) throw new CompileError(`target "${target}" has no registered backend — no silent desktop fallback`)
    if (!backendAvailable(backend)) throw new CompileError(`target "${target}" (backend "${backend.name}") not available`)
  }

  const runtimeDir = resolve(import.meta.dirname, "..", "..", "compiler", RUNTIME_DIR)
  // CLI parity: the profile's capabilities decide the C defines exactly like
  // `tsclang build` does (capabilityDefines) — e.g. avr gets TSC_CONSOLE_UART
  // from its profile, so simavr's -uart0:stdio actually sees printf output
  const profileDefines = capabilityDefines(codegenOpts.capabilities)
  const compileResult = backend.compile(c, tmpDir, { includes: [runtimeDir], mcu: opts?.mcu, freq: opts?.freq, defines: profileDefines })
  if (!compileResult.success) {
    const stderr = compileResult.stderr.trim()
    throw new CompileError(`${backend.name} exited ${compileResult.exitCode}${stderr ? "\n" + stderr : " (stderr empty)"}`)
  }
  return { backend, compileResult }
}

export function run(codeOrPath: string, opts?: RunOptions): string {
  const tmpDir = mkdtempSync(join(tmpdir(), "tsclang-run-"))
  let inlineFile: string | null = null
  try {
    const codegenOpts = resolveCodegenOpts(opts)
    const compiled = compileToC(codeOrPath, opts, codegenOpts, tmpDir)
    inlineFile = compiled.inlineFile
    const { backend, compileResult } = compileToBinary(compiled.c, opts, codegenOpts, tmpDir)

    if (backend.run) {
      const runResult = backend.run(compileResult.binaryPath!, { timeoutMs: opts?.timeoutMs ?? 5000, mcu: opts?.mcu, freq: opts?.freq })
      // The backend is the authority on "ran OK": a simulator may be ended by
      // a timeout kill even after a correct firmware run (simavr), which it
      // reports as success with the captured stdout
      if (!runResult.success) {
        const stderr = runResult.stderr.trim()
        throw new RuntimeError(`exit code ${runResult.exitCode}${stderr ? "\n" + stderr : " (stderr empty)"}`)
      }
      // Normalize CRLF (Windows text-mode stdout) so expectations are platform-independent
      return runResult.stdout.replace(/\r\n/g, "\n").trim()
    }
    return ""
  } finally {
    if (inlineFile) { try { rmSync(inlineFile, { force: true }) } catch {} }
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

/** tsc → C → C-compilation WITHOUT executing the binary (H1): the
 *  compile-kind contract etalon and "must build under the target toolchain"
 *  checks. Same B1 backend selection as run() — a target without a toolchain
 *  fails loudly instead of falling back to desktop. Throws on any phase
 *  failure, returns nothing on success. */
export function build(codeOrPath: string, opts?: RunOptions): void {
  const tmpDir = mkdtempSync(join(tmpdir(), "tsclang-build-"))
  let inlineFile: string | null = null
  try {
    const codegenOpts = resolveCodegenOpts(opts)
    const compiled = compileToC(codeOrPath, opts, codegenOpts, tmpDir)
    inlineFile = compiled.inlineFile
    compileToBinary(compiled.c, opts, codegenOpts, tmpDir)
  } finally {
    if (inlineFile) { try { rmSync(inlineFile, { force: true }) } catch {} }
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

export function compile(codeOrPath: string, opts?: RunOptions): string {
  // Same target/capability resolution and the SAME tsc-phase code path as
  // run()/build() (compileToC): identical error contract — TscCompilationError
  // for diagnostics, raw rethrow for everything else (#311 M2 symmetry).
  const codegenOpts: any = resolveCodegenOpts(opts)
  const tmpDir = mkdtempSync(join(tmpdir(), "tsclang-compile-"))
  let inlineFile: string | null = null
  try {
    const compiled = compileToC(codeOrPath, opts, codegenOpts, tmpDir)
    inlineFile = compiled.inlineFile
    return compiled.c
  } finally {
    if (inlineFile) { try { rmSync(inlineFile, { force: true }) } catch {} }
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch {}
  }
}

const ENGINE_PATH = fileURLToPath(import.meta.url)

/** Extract an absolute .ts path from a stack frame location, or null.
 *  Handles both ESM frames (file:///C:/...) and CJS/tsx frames (C:\...). */
function framePath(loc: string): string | null {
  let s = loc
  if (s.startsWith("file://")) {
    try {
      s = fileURLToPath(s)
    } catch {
      return null
    }
  }
  s = s.replace(/:\d+(:\d+)?$/, "")
  if (!/\.ts$/.test(s)) return null
  // must be absolute: Windows drive, UNC, or POSIX root
  if (!/^([A-Za-z]:[\\/]|\/|\\\\)/.test(s)) return null
  return s
}

/** Directory of the first stack frame outside this module — i.e. the file
 *  that called file()/compile(). Paths resolve against it, so process.cwd()
 *  (and pnpm --filter package-dir cwd) never matters. Falls back to cwd when
 *  no source frame is found (exotic transpiled callers). */
function callerDir(): string {
  const stack = new Error().stack ?? ""
  for (const rawLine of stack.split("\n")) {
    const line = rawLine.trim()
    if (!line.startsWith("at ")) continue
    // frames: "at fn (loc)" | "at fn loc" | "at loc" — loc may or may not be parenthesized
    const paren = line.match(/\(([^)]+)\)/)
    const inner = paren ? paren[1] : line.slice(3).trim()
    const p = framePath(inner)
    if (!p || p === ENGINE_PATH) continue
    return dirname(p)
  }
  return process.cwd()
}

export function file(path: string): string {
  return readFileSync(resolve(callerDir(), path), "utf8")
}

/** Matchers available when actual is a function (assert on throwing). */
export interface FunctionMatchers {
  toThrow(ErrorClass?: any, codeOrSubstring?: string): void
  not: { toThrow(): void }
}

/** Matchers available for value assertions, inverted polarity. */
export interface ValueNotMatchers {
  toBe(expected: any): void
  toBeGreaterThan(n: number): void
  toBeLessThan(n: number): void
  toContain(sub: string): void
  toMatch(regex: string): void
  /** Inline C compare only — inverted file snapshots are meaningless
   *  (a first run "creates and passes", which would read as a failure). */
  toMatchC(expected: string): void
  toBeTruthy(): void
  toBeFalsy(): void
  toBeNull(): void
  toBeCloseTo(expected: number, precision?: number): void
  toBeNaN(): void
}

/** Matchers available for value assertions. */
export interface ValueMatchers {
  toBe(expected: any): void
  toBeGreaterThan(n: number): void
  toBeLessThan(n: number): void
  toContain(sub: string): void
  toMatch(regex: string): void
  /** Compare generated C against expected C (normalizeC() on both sides).
   *  Without an argument: file-snapshot mode — the STRUCTURE of the C
   *  (CONTRACT §3.9, #342: units/decls/calls, temp names canonicalized) is
   *  stored under the test's full name in `__c-snapshots__/<file>.jsonl`
   *  next to the calling test file; a missing entry is created, an existing
   *  one is compared (rewrite with TSC_SNAPSHOT_UPDATE=1). With
   *  { aspects: [...] } the stored projection narrows to the checked
   *  aspects; { aspects: ["full"] } keeps the legacy full-text store
   *  (temp-sensitive) for suites whose subject IS the codegen text. */
  toMatchC(expected?: string | { aspects?: CAspect[] }): void
  toBeTruthy(): void
  toBeFalsy(): void
  toBeNull(): void
  toBeCloseTo(expected: number, precision?: number): void
  toBeNaN(): void
  not: ValueNotMatchers
}

/** NaN as printed by C printf: "nan", "NaN", "-nan", "nan(ind)" (MSVC). */
const NAN_OUTPUT = /^-?nan(\([a-z0-9]+\))?$/i
/** A full numeric literal (no trailing junk) — stricter than parseFloat. */
const NUMERIC_OUTPUT = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

/** Parse stdout as a number or fail with a readable message. */
function numberOutput(s: string): number {
  const v = s.trim()
  if (!NUMERIC_OUTPUT.test(v)) throw new Error(`expected a number but got "${s}"`)
  return Number(v)
}

/** Language truthiness applied to captured stdout (spec 03-types/03-truthy-falsy.md):
 *  falsy = null, "", any numeric zero, false, NaN. Everything else is truthy. */
function isFalsyOutput(s: string): boolean {
  const v = s.trim()
  if (v === "" || v === "null" || v === "false") return true
  if (NAN_OUTPUT.test(v)) return true
  if (NUMERIC_OUTPUT.test(v)) return Number(v) === 0
  return false
}

// === toMatchC: C-snapshot matcher (#207 P1.5) ===

/** First differing line of two normalized C strings, with line number. */
function cDiff(expected: string, actual: string): string {
  const exp = expected.split("\n")
  const act = actual.split("\n")
  for (let i = 0; i < Math.max(exp.length, act.length); i++) {
    if (exp[i] !== act[i]) {
      const e = exp[i] === undefined ? "<end of C>" : `"${exp[i]}"`
      const a = act[i] === undefined ? "<end of C>" : `"${act[i]}"`
      return `C mismatch at line ${i + 1}: expected ${e} but got ${a}`
    }
  }
  return "C mismatch" // unreachable: equal strings are rejected by the caller
}

/** Inline compare: normalizeC() both sides, throw on any difference. */
function matchCInline(actual: string, expected: string): void {
  if (typeof actual !== "string" || typeof expected !== "string")
    throw new Error("toMatchC expects C code strings (compile() output vs expected C)")
  const a = normalizeC(actual)
  const e = normalizeC(expected)
  if (a !== e) throw new Error(cDiff(e, a))
}

/** Absolute path of the first stack frame outside this module — the calling
 *  test file. File-snapshot mode keys entries by test name inside a JSONL
 *  next to that file, so each test file owns its own snapshot store. */
function callerFile(): string {
  const stack = new Error().stack ?? ""
  for (const rawLine of stack.split("\n")) {
    const line = rawLine.trim()
    if (!line.startsWith("at ")) continue
    const paren = line.match(/\(([^)]+)\)/)
    const inner = paren ? paren[1] : line.slice(3).trim()
    const p = framePath(inner)
    if (!p || p === ENGINE_PATH) continue
    return p
  }
  throw new Error("toMatchC() could not locate the calling test file")
}

/** Aspect of a structural file snapshot (#342, CONTRACT §3.9): which
 *  projection the stored entry covers. "full" opts back into the legacy
 *  full-text store — it cannot combine with structural aspects. */
export type CAspect = "units" | "decls" | "calls" | "full"

const STRUCTURAL_ASPECTS = ["units", "decls", "calls"] as const
const ALL_ASPECTS = new Set<string>([...STRUCTURAL_ASPECTS, "full"])
/** Default file-mode projection: everything structural. */
const DEFAULT_ASPECTS: CAspect[] = ["units", "decls", "calls"]

/** Validate an aspects argument and return the canonical calling set. */
function resolveAspects(aspects: CAspect[] | undefined): CAspect[] | undefined {
  if (aspects === undefined) return undefined
  if (aspects.length === 0) throw new Error("toMatchC({ aspects }) requires at least one aspect")
  for (const a of aspects) {
    if (!ALL_ASPECTS.has(a)) throw new Error(`unknown toMatchC aspect "${String(a)}" — expected units, decls, calls or full`)
  }
  if (aspects.includes("full") && aspects.length > 1)
    throw new Error('aspect "full" cannot be combined with structural aspects')
  return [...aspects]
}

/** The stored projection for the given structural aspects, in canonical key
 *  order — stable JSON.stringify on both the write and the compare side. */
function structureProjection(s: CStructure, aspects: CAspect[]): Partial<CStructure> {
  const out: Partial<CStructure> = {}
  for (const a of STRUCTURAL_ASPECTS) if (aspects.includes(a)) out[a] = s[a]
  return out
}

/** First differing structural aspect of two stored projections, readable. */
function structureDiff(stored: Partial<CStructure>, actual: Partial<CStructure>): string {
  for (const a of STRUCTURAL_ASPECTS) {
    const e = JSON.stringify(stored[a] ?? null)
    const g = JSON.stringify(actual[a] ?? null)
    if (e !== g) return `C structure mismatch (${a}): expected ${e} but got ${g}`
  }
  return "C structure mismatch"
}

interface SnapshotEntry {
  key: string
  /** Legacy full-text store (aspects: ["full"], or pre-#342 entries). */
  c?: string
  /** Aspects the entry was recorded with — mismatch with the calling set is
   *  an error, never a silent pass on unrecorded aspects. */
  aspects?: CAspect[]
  /** Structural projection (units/decls/calls subsets). */
  structure?: Partial<CStructure>
}

function readSnapshotStore(path: string): SnapshotEntry[] {
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(l => l.trim() !== "")
    .map(l => JSON.parse(l) as SnapshotEntry)
}

function writeSnapshotStore(path: string, entries: SnapshotEntry[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, entries.map(e => JSON.stringify(e)).join("\n") + "\n", "utf8")
}

/** File-snapshot compare (CONTRACT §3.9, #342): key = full test name, store =
 *  JSONL next to the calling test file. By default the STRUCTURE of the C
 *  (sorted units, ordered decls/calls, temps canonicalized) is recorded —
 *  immune to non-semantic emission churn; `{ aspects: ["full"] }` keeps the
 *  legacy full-text store for suites whose subject is the codegen text
 *  itself. Missing entry → create + pass — except under CI, where a missing
 *  snapshot fails (a fresh checkout must not silently pass on an empty
 *  store; create them locally first). TSC_SNAPSHOT_UPDATE=1 → always
 *  rewrite, even under CI. A recorded aspects set that differs from the
 *  calling one is an error, not a silent pass on unrecorded aspects. */
function matchCSnapshot(actual: string, aspects?: CAspect[]): void {
  if (typeof actual !== "string")
    throw new Error("toMatchC expects C code strings (compile() output)")
  const key = state.currentTest
  if (!key) throw new Error("toMatchC() file mode requires a running test (called outside test()?)")
  const testFile = callerFile()
  const storePath = join(dirname(testFile), "__c-snapshots__", basename(testFile).replace(/\.ts$/, "") + ".jsonl")
  const asp = aspects ?? DEFAULT_ASPECTS
  const entries = readSnapshotStore(storePath)
  const stored = entries.find(e => e.key === key)
  if (!stored && !process.env.TSC_SNAPSHOT_UPDATE && process.env.CI) {
    throw new Error(
      `no snapshot stored for "${key}" and CI is set — run the suite locally once (or with TSC_SNAPSHOT_UPDATE=1) to record it`)
  }
  const rewriting = !stored || !!process.env.TSC_SNAPSHOT_UPDATE
  if (asp.includes("full")) {
    // Legacy full-text store — temp-sensitive by design.
    const normalized = normalizeC(actual)
    if (rewriting) {
      writeSnapshotStore(storePath, [...entries.filter(e => e.key !== key), { key, aspects: ["full"], c: normalized }])
      return
    }
    const storedAspects = stored.aspects ?? (stored.c !== undefined ? ["full" as CAspect] : undefined)
    if (!storedAspects || !storedAspects.includes("full"))
      throw new Error(
        `snapshot "${key}" was recorded with aspects [${(storedAspects ?? []).join(", ")}] but the test now passes [${asp.join(", ")}] — update it consciously with TSC_SNAPSHOT_UPDATE=1`)
    if (normalizeC(stored.c ?? "") !== normalized)
      throw new Error(cDiff(normalizeC(stored.c ?? ""), normalized))
    return
  }
  // Structural store — the default (#342 payoff: emission churn that does
  // not change the checked aspects does not flip the snapshot).
  const structure = structureProjection(extractCStructure(actual), asp)
  if (rewriting) {
    writeSnapshotStore(storePath, [...entries.filter(e => e.key !== key), { key, aspects: asp, structure }])
    return
  }
  const storedAspects = stored.aspects ?? (stored.c !== undefined ? ["full" as CAspect] : undefined)
  if (!storedAspects || JSON.stringify(storedAspects) !== JSON.stringify(asp))
    throw new Error(
      `snapshot "${key}" was recorded with aspects [${(storedAspects ?? []).join(", ")}] but the test now passes [${asp.join(", ")}] — update it consciously with TSC_SNAPSHOT_UPDATE=1`)
  const message = structureDiff(stored.structure ?? {}, structure)
  if (message !== "C structure mismatch") throw new Error(message)
}

export function expect(actual: (...args: any[]) => unknown): FunctionMatchers
export function expect(actual: any): ValueMatchers
export function expect(actual: any): FunctionMatchers | ValueMatchers {
  if (typeof actual === "function") {
    return {
      toThrow(ErrorClass?: any, codeOrSubstring?: string) {
        try { actual(); } catch (e) {
          const got = e instanceof Error ? e.constructor.name : typeof e
          if (ErrorClass && !(e instanceof ErrorClass)) throw new Error(`expected ${ErrorClass.name} but got ${got}`)
          if (codeOrSubstring) {
            const msg = e instanceof Error ? e.message : String(e)
            if (!msg.includes(codeOrSubstring)) throw new Error(`expected error message to contain "${codeOrSubstring}" but got "${msg}"`)
          }
          return
        }
        throw new Error("expected function to throw")
      },
      get not() {
        return {
          toThrow() {
            try { actual(); } catch { throw new Error("expected function not to throw") }
          }
        }
      }
    }
  }
  const s = String(actual)
  return {
    toBe(expected: any) { if (s !== String(expected)) throw new Error(`expected "${String(expected)}" but got "${s}"`) },
    toBeGreaterThan(n: number) { if (numberOutput(s) <= n) throw new Error(`expected ${s} > ${n}`) },
    toBeLessThan(n: number) { if (numberOutput(s) >= n) throw new Error(`expected ${s} < ${n}`) },
    toContain(sub: string) { if (!s.includes(sub)) throw new Error(`expected "${s}" to contain "${sub}"`) },
    toMatch(regex: string) { if (!new RegExp(regex).test(s)) throw new Error(`expected "${s}" to match ${regex}`) },
    toBeTruthy() { if (isFalsyOutput(s)) throw new Error(`expected truthy but got "${s}"`) },
    toBeFalsy() { if (!isFalsyOutput(s)) throw new Error(`expected falsy but got "${s}"`) },
    toBeNull() { if (s !== "null") throw new Error(`expected null but got "${s}"`) },
    toBeNaN() { if (!NAN_OUTPUT.test(s.trim())) throw new Error(`expected NaN but got "${s}"`) },
    toMatchC(expected?: string | { aspects?: CAspect[] }) {
      if (typeof expected === "string") matchCInline(actual, expected)
      else matchCSnapshot(actual, resolveAspects(expected?.aspects))
    },
    toBeCloseTo(expected: number, precision = 2) {
      const actualNum = numberOutput(s)
      if (Math.abs(actualNum - expected) >= Math.pow(10, -precision) / 2)
        throw new Error(`expected "${s}" to be close to ${expected} (precision ${precision})`)
    },
    get not() {
      return {
        toBe(expected: any) { if (s === String(expected)) throw new Error(`expected "${s}" not to be "${String(expected)}"`) },
        toBeGreaterThan(n: number) { if (numberOutput(s) > n) throw new Error(`expected ${s} not to be greater than ${n}`) },
        toBeLessThan(n: number) { if (numberOutput(s) < n) throw new Error(`expected ${s} not to be less than ${n}`) },
        toContain(sub: string) { if (s.includes(sub)) throw new Error(`expected "${s}" not to contain "${sub}"`) },
        toMatch(regex: string) { if (new RegExp(regex).test(s)) throw new Error(`expected "${s}" not to match ${regex}`) },
        toBeTruthy() { if (!isFalsyOutput(s)) throw new Error(`expected falsy but got "${s}"`) },
        toBeFalsy() { if (isFalsyOutput(s)) throw new Error(`expected truthy but got "${s}"`) },
        toBeNull() { if (s === "null") throw new Error(`expected "${s}" not to be "null"`) },
        toBeNaN() { if (NAN_OUTPUT.test(s.trim())) throw new Error(`expected "${s}" not to be NaN`) },
        toMatchC(expected?: string) {
          if (expected === undefined)
            throw new Error("not.toMatchC requires an inline C argument (inverted file snapshots are meaningless)")
          const a = normalizeC(String(actual))
          const e = normalizeC(expected)
          if (a === e) throw new Error("expected C to differ from the given snapshot but both are identical")
        },
        toBeCloseTo(expected: number, precision = 2) {
          const actualNum = numberOutput(s)
          if (Math.abs(actualNum - expected) < Math.pow(10, -precision) / 2)
            throw new Error(`expected "${s}" not to be close to ${expected} (precision ${precision})`)
        }
      }
    }
  }
}

/** Registered-but-never-executed guard (CONTRACT §6.1): nothing in this
 *  process executes the GLOBAL tree — the CLI runner executes an isolated
 *  tree (runSuite swap) instead. Direct `tsx file.test.ts` only registers,
 *  so the exit hook turns that silent green no-op into exit code 1. */
let exitHookArmed = false
function armExitHook(): void {
  if (exitHookArmed) return
  exitHookArmed = true
  process.on("exit", () => {
    if (!subtreeHasTests(globalState.root)) return
    process.stderr.write(
      "test-engine: tests were registered but never executed — running a .test.ts file directly executes nothing.\n" +
      "Use the CLI runner: pnpm test:engine <path> [-t name-substring] (CONTRACT §6.1)\n")
    process.exitCode = 1
  })
}

/** Registration only — nothing executes until a runner (runSuite / the CLI)
 *  executes the tree. */
export function describe(name: string, fn: () => void): void {
  armExitHook()
  const ctx: DescribeContext = {
    kind: "describe",
    name: state.currentContext.name ? `${state.currentContext.name} > ${name}` : name,
    parent: state.currentContext,
    entries: [],
  }
  state.currentContext.entries.push(ctx)
  const prev = state.currentContext
  state.currentContext = ctx
  try {
    fn()
  } finally {
    state.currentContext = prev
  }
}

export function before(fn: () => unknown): void {
  if (state.currentContext !== state.root) state.currentContext.beforeAll = fn
}

export function after(fn: () => unknown): void {
  if (state.currentContext !== state.root) state.currentContext.afterAll = fn
}

export function beforeEach(fn: () => unknown): void {
  if (state.currentContext !== state.root) state.currentContext.beforeEach = fn
}

export function afterEach(fn: () => unknown): void {
  if (state.currentContext !== state.root) state.currentContext.afterEach = fn
}

/** test() with the selective-run modifiers attached (test.only / test.skip). */
export interface TestFn {
  (name: string, callback: () => unknown, opts?: TestOpts): void
  /** Run only the tests marked .only — everything else counts as skipped */
  only(name: string, callback: () => unknown, opts?: TestOpts): void
  /** Register without running: the test counts as skipped */
  skip(name: string, callback: () => unknown, opts?: TestOpts): void
}

export const test: TestFn = ((name: string, callback: () => unknown, opts?: TestOpts) => {
  armExitHook()
  // Dry-run (#312): plain tests have no names/settings axes and cannot join
  // the manifest — counted loudly (plainTestCount), never silently dropped.
  if (state.manifest) { state.manifest.plainTest(); return }
  state.currentContext.entries.push({ kind: "test", name, callback, opts })
}) as TestFn

test.only = (name: string, callback: () => unknown, opts?: TestOpts) => {
  armExitHook()
  if (state.manifest) { state.manifest.plainTest(); return }
  state.currentContext.entries.push({ kind: "test", name, callback, opts, mode: "only" })
}

test.skip = (name: string, callback: () => unknown, opts?: TestOpts) => {
  armExitHook()
  if (state.manifest) { state.manifest.plainTest(); return }
  state.currentContext.entries.push({ kind: "test", name, callback, opts, mode: "skip" })
}

/** The active manifest sink, when registration runs in dry-run mode (#312).
 *  contract() consults this to stream points instead of registering tests. */
export function currentManifest(): ManifestWriter | undefined {
  return state.manifest
}

/** Does the tree contain at least one test.only? (Enables only-mode globally.) */
function hasOnly(ctx: DescribeContext): boolean {
  for (const e of ctx.entries) {
    if (e.kind === "test" && e.mode === "only") return true
    if (e.kind === "describe" && hasOnly(e)) return true
  }
  return false
}

/** Context chain root→ctx; the root is excluded (it carries no hooks). */
function chainOf(st: EngineState, ctx: DescribeContext): DescribeContext[] {
  const chain: DescribeContext[] = []
  for (let c = ctx; c !== st.root; c = c.parent!) chain.unshift(c)
  return chain
}

/** Synthetic hook-failure results inherit the test's xfail marker — the
 *  marker covers the test's whole lifecycle, cleanup included. */
async function runAfterEach(st: EngineState, chain: DescribeContext[], fullName: string, xfail?: string): Promise<void> {
  for (const c of chain) {
    try {
      await c.afterEach?.()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      st.results.push({ name: `${fullName} > afterEach`, passed: false, error: `afterEach failed: ${msg}`, xfail })
    }
  }
}

async function runTest(st: EngineState, entry: TestEntry, ctx: DescribeContext): Promise<void> {
  const fullName = ctx === st.root ? entry.name : `${ctx.name} > ${entry.name}`
  const xfail = entry.opts?.xfail
  const chain = chainOf(st, ctx)

  // Lazy beforeAll: fire once per context, right before its first test
  for (const c of chain) {
    if (c.beforeAll && !c.beforeAllRan) {
      c.beforeAllRan = true
      try {
        await c.beforeAll()
      } catch (e) {
        c.beforeAllError = e instanceof Error ? e.message : String(e)
      }
    }
  }
  // A failed beforeAll poisons the subtree: tests fail with the setup error,
  // callbacks and per-test hooks are skipped
  const brokenSetup = chain.find(c => c.beforeAllError !== undefined)
  if (brokenSetup) {
    st.results.push({ name: fullName, passed: false, error: `beforeAll failed: ${brokenSetup.beforeAllError}`, xfail })
    return
  }

  for (const c of chain) {
    try {
      await c.beforeEach?.()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      st.results.push({ name: fullName, passed: false, error: `beforeEach failed: ${msg}`, xfail })
      await runAfterEach(st, chain, fullName, xfail)
      return
    }
  }

  try {
    state.currentTest = fullName
    await entry.callback()
    st.results.push({ name: fullName, passed: true, xfail })
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    const phase = err instanceof TscCompilationError || err instanceof CompileError || err instanceof RuntimeError
      ? err.phase
      : undefined
    st.results.push({ name: fullName, passed: false, error: err.message, phase, xfail })
  } finally {
    state.currentTest = null
    await runAfterEach(st, chain, fullName, xfail)
  }
}

/** Does the subtree contain at least one registered test entry? */
function subtreeHasTests(ctx: DescribeContext): boolean {
  for (const e of ctx.entries) {
    if (e.kind === "test" || (e.kind === "describe" && subtreeHasTests(e))) return true
  }
  return false
}

/** Execute one context: entries in registration order, afterAll at exit.
 *  Tests eliminated by skip/only/filter stay in the results as skipped —
 *  no hooks fire for them. afterAll fires unless the subtree HAD tests but
 *  none of them ran (jest parity: an empty describe still fires afterAll). */
async function runContext(st: EngineState, ctx: DescribeContext, filters: string[] | undefined, onlyMode: boolean): Promise<void> {
  for (const entry of ctx.entries) {
    if (entry.kind === "describe") {
      await runContext(st, entry, filters, onlyMode)
      if (entry.ranAnyTest) ctx.ranAnyTest = true
      continue
    }
    const fullName = ctx === st.root ? entry.name : `${ctx.name} > ${entry.name}`
    // OR semantics: a test runs when its full name matches ANY filter
    const matches = !filters || filters.length === 0 || filters.some(f => fullName.includes(f))
    const runnable = entry.mode !== "skip" && matches && (!onlyMode || entry.mode === "only")
    if (!runnable) {
      st.results.push({ name: fullName, passed: false, skipped: true })
      continue
    }
    ctx.ranAnyTest = true
    await runTest(st, entry, ctx)
  }
  // afterAll fires at context exit — for an empty describe too (jest parity),
  // but not when the subtree had tests and every one of them was skipped
  if (ctx !== st.root && ctx.afterAll && (ctx.ranAnyTest || !subtreeHasTests(ctx))) {
    try {
      await ctx.afterAll()
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      st.results.push({ name: `${ctx.name} > afterAll`, passed: false, error: err.message })
    }
  }
}

export function getResults(): TestResult[] {
  // Active state, not the global one: under the CLI runner the executed tree
  // is the isolated runSuite state, and nested suites must see their own
  // results. Direct execution never gets here (nothing runs).
  return state.results
}

export function reset(): void {
  const fresh = freshState()
  globalState.root = fresh.root
  globalState.currentContext = fresh.root
  globalState.results = fresh.results
  if (state === globalState) state.currentContext = fresh.root
}

/** Toolchain/environment block of a report — reproducibility and CI trends. */
export interface SummaryEnvironment {
  os: string
  node: string
  /** Name of the default compiler backend ("gcc", ...) */
  backend: string
  /** First line of the toolchain's --version, "" when not reportable */
  toolchain: string
}

/** Machine-readable run outcome. */
export interface Summary {
  total: number
  passed: number
  failed: number
  xfailed: number
  xpassed: number
  skipped: number
  durationMs: number
  /** Active name filters (OR semantics), when any were applied */
  filters?: string[]
  environment: SummaryEnvironment
  results: TestResult[]
}

function environmentInfo(): SummaryEnvironment {
  let toolchain = ""
  try {
    const backend = getBackend(getDefaultCompiler())
    toolchain = backend?.version?.() ?? ""
  } catch {
    // A version probe must never break a test run
  }
  return {
    os: `${process.platform} ${release()}`,
    node: process.version,
    backend: getDefaultCompiler(),
    toolchain,
  }
}

export interface ExecuteOpts {
  /** Substrings of the test's full name, OR semantics (one -t flag with
   *  space-separated values); non-matching tests count as skipped. A filter
   *  list that matches nothing is an error — never a green empty run
   *  (CONTRACT §6.1). */
  filters?: string[]
  /** Fail the run when the tree contains test.only (H5): in the CLI runner
   *  selection belongs to -t filters, not to source edits. The programmatic
   *  runSuite() keeps .only working for local debugging. */
  forbidOnly?: boolean
}

/** Which filter values match no test of the tree? Skip-marked matches still
 *  count — they prove the value is not bogus. EACH value must select at least
 *  one test: a silently dead value (a typo'd chapter name) is exactly the
 *  ci.yml false-green shape the guards exist to prevent. */
function deadFilters(st: EngineState, root: DescribeContext, filters: string[]): Set<string> {
  const dead = new Set(filters)
  const visit = (ctx: DescribeContext): void => {
    for (const entry of ctx.entries) {
      if (entry.kind === "describe") { visit(entry); continue }
      const fullName = ctx === st.root ? entry.name : `${ctx.name} > ${entry.name}`
      for (const f of dead) if (fullName.includes(f)) dead.delete(f)
    }
  }
  visit(root)
  return dead
}

/** Execute a state's tree and build the Summary (no printing, no exit). */
async function execute(st: EngineState, opts?: ExecuteOpts): Promise<Summary> {
  const started = Date.now()
  const onlyMode = hasOnly(st.root)
  if (onlyMode && opts?.forbidOnly) {
    throw new Error("test.only is not allowed in this runner's tree — selection belongs to -t filters (CONTRACT §6.1); remove the .only or use a filter")
  }
  const filters = opts?.filters?.filter(f => f.length > 0)
  if (filters && filters.length > 0) {
    const dead = deadFilters(st, st.root, filters)
    if (dead.size > 0) {
      throw new Error(`no test matches filter value(s): ${[...dead].map(f => JSON.stringify(f)).join(", ")} — each -t value must select at least one test`)
    }
  }
  await runContext(st, st.root, filters, onlyMode)
  const plain = st.results.filter(r => !r.xfail && !r.skipped)
  return {
    total: st.results.length,
    passed: plain.filter(r => r.passed).length,
    failed: plain.filter(r => !r.passed).length,
    xfailed: st.results.filter(r => r.xfail && !r.passed && !r.skipped).length,
    xpassed: st.results.filter(r => r.xfail && r.passed).length,
    skipped: st.results.filter(r => r.skipped).length,
    durationMs: Date.now() - started,
    filters: filters && filters.length > 0 ? filters : undefined,
    environment: environmentInfo(),
    results: st.results,
  }
}

export interface RunSuiteOpts extends ExecuteOpts {}

/** Register and execute an isolated suite: the global tree/results stay
 *  untouched (this is also what makes worker-based parallelism possible).
 *  The register callback may be async — imports of test files settle before
 *  execution starts (the CLI runner relies on this).
 *  Returns the Summary instead of printing or exiting. */
export async function runSuite(register: () => void | Promise<void>, opts?: RunSuiteOpts): Promise<Summary> {
  const prev = state
  state = freshState()
  try {
    await register()
    return await execute(state, opts)
  } finally {
    state = prev
  }
}

/** Register a suite's declarations into a manifest sink instead of the test
 *  tree (#312 dry-run): points stream out at registration, NOTHING executes
 *  — no compilation, no toolchain probes. The state swap mirrors runSuite(),
 *  so the global tree stays untouched and repeated dry-runs stay isolated. */
export async function runDrySuite(register: () => void | Promise<void>, writer: ManifestWriter): Promise<void> {
  const prev = state
  state = freshState()
  state.manifest = writer
  try {
    await register()
  } finally {
    state = prev
  }
}

/** Write the machine-readable JSON report. */
export function writeReport(summary: Summary, path: string): void {
  writeFileSync(path, JSON.stringify(summary, null, 2) + "\n", "utf8")
}

/** Format one failure block for the summary. Every failure must show a reason:
 *  empty messages surface as "(no message)", engine phases as "[phase]" prefix,
 *  multi-line stderr stays indented instead of gluing into the first line. */
export function formatFailure(r: TestResult): string {
  const phase = r.phase ? `[${r.phase}] ` : ""
  const msg = r.error && r.error.trim().length > 0 ? r.error : "(no message)"
  const indented = msg.split("\n").map((l, i) => i === 0 ? l : "    " + l).join("\n")
  return `  ✗ ${r.name}\n    error:    ${phase}${indented}`
}

// The settings layer is part of the public engine surface (CONTRACT §3.10):
// sets()/settings()/contract() plus their types. The engine↔settings ESM
// cycle is safe — settings.ts touches engine bindings only inside function
// bodies, never at module-init — and this re-export sits at the end of the
// module so `export *` sees a fully initialized engine either way around
// (audit B2: the canonical suite import must actually work).
export * from "./settings.js"
// The manifest layer (#312) re-exports the same way: generateManifest and
// the record/summary types are part of the public engine surface, and the
// cycle stays safe — manifest.ts touches engine bindings only inside
// function bodies (same pattern as the settings cycle above).
export * from "./manifest.js"
// The completeness checker (#312, H10) re-exports the same way. No ESM cycle
// at all: completeness.ts imports nothing from the engine — it is an
// independent re-implementation of the identity formats by design.
export * from "./completeness.js"

