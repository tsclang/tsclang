# TSClang Test Engine

Jest-like test engine for the TSClang compiler. Language tests compile `.tsc`
→ C → binary → run → stdout, all in one `run()` call; assertions are plain
`expect()`. The engine is the **primary testing mechanism** of the project —
language/spec suites live in `packages/tests/test/spec/`, the engine's own
self-tests live here in `test/`.

## Quick start

```bash
pnpm test:engine                                    # corpus: packages/tests/test/cases-engine
pnpm test:engine packages/tests/test/spec/03-types  # any suite: file or directory (recursive discovery)
pnpm test:engine packages/tests/test/spec/03-types -t zero-value null    # selective: one -t, space-separated substrings (OR)
pnpm test:engine packages/tests/test/spec/03-types --json=report.json  # + machine-readable report
pnpm test:engine:lib                                # engine self-tests
```

The CLI runner is the single execution door (CONTRACT §6.1): empty-green
guards (nonexistent path, empty discovery, any `-t` value matching nothing, modules
registering nothing) are errors with exit 1 — never a green "0 passed".

## Test API

```typescript
import { describe, test, expect, run, compile, file } from "@tsclang/test-engine"

describe("02-syntax/02-variables — var-kinds", () => {
  test("let x: i32 = 42 → prints 42", () => {
    expect(run("let x: i32 = 42\nconsole.log(x)")).toBe("42")
  })

  test("known compiler bug — red until fixed, then xpass", () => {
    expect(run("let x: i8 = 300\nconsole.log(x)")).toBe("-56")
  }, { xfail: "#208" })

  test("async callbacks work too", async () => {
    expect(run("console.log(7)")).toBe("7")
  })
})
```

- **Execution model**: `describe`/`test` only *register*; execution is the
  runner's job — the CLI runner (`pnpm test:engine`, the single door) or
  in-process `runSuite()` (engine self-tests, #207 workers). Nothing runs at
  import time.
- **Hooks**: `before`/`after` (per context) and `beforeEach`/`afterEach` (per
  test). `before` is lazy — fires before the context's first test; a context
  without tests never runs it. `after` fires at context exit even for empty
  contexts. A failed `before` poisons the subtree: every test in it fails with
  `beforeAll failed: <msg>`. Hooks may be async.
- **xfail** (`test(name, fn, { xfail: "#NNN" })`): known-bug marker. Totals
  split into `passed / failed / xfailed / xpassed`; a failing xfail test is not
  red, a passing one is reported as XPASS ("bug fixed? remove the marker").
  Exit code is driven by `failed` only.
- **Selective run**: `test.only(...)` runs only the `.only`-marked tests,
  `test.skip(...)` registers without running; both count as `skipped`, and no
  hooks fire for them. In the CLI runner tree `test.only` is a **run error**
  (exit 1, `forbidOnly`): selection belongs to `-t` filters, not to source
  edits — the programmatic `runSuite()` keeps `.only` for local debugging. A
  name filter is a substring of the full name
  (`outer > inner > test`), taken from the CLI `-t` flag — ONE flag,
  space-separated values, OR semantics; the path must precede `-t`, the
  `-t=v` form and a second `-t` are usage errors — or the `TSC_TEST_FILTER`
  env. Debugging one invariant ≠ running the whole suite.

## JSON report

`--json[=path]` (or `TSC_TEST_JSON`) writes a
machine-readable report: counters (`total/passed/failed/xfailed/xpassed/
skipped`), `durationMs`, the active `filter`, per-test results and an
`environment` block (`os`, `node`, `backend`, `toolchain` — the first line of
the backend's `--version`) for reproducibility and CI trends. `runSuite(
register, opts?)` runs an isolated suite in-process and returns the `Summary`
without printing or exiting — the same primitive worker parallelism builds on
(`writeReport(summary, path)` serializes it).

## expect()

Value matchers (actual is a captured string, usually stdout):

`toBe`, `toBeGreaterThan`, `toBeLessThan` (strict numeric — non-numeric input
fails loudly), `toContain`, `toMatch(regex)`, `toBeNull`, `toBeNaN` (accepts
C printf spellings: `NaN`, `nan`, `-nan`, `nan(ind)`), `toBeCloseTo(expected,
precision = 2)` (for f32/f64 where exact printing differs), `toBeTruthy` /
`toBeFalsy` (**language** truthiness: `null`, `""`, any numeric zero, `false`,
`NaN` are falsy — everything else truthy), `toMatchC(expectedC?)` (C compare:
both sides through `normalizeC()`; without an argument — file-snapshot mode,
**structural** (#342, CONTRACT §3.9): the entry stored under the test's full
name in `__c-snapshots__/<file>.jsonl` next to the calling test file is the
C's structure, not its text — sorted top-level units, in-order function-body
declarations and call names, compiler temp names canonicalized (`_d_1` /
`_d_2` → `_d_#`) so non-semantic emission churn does not flip snapshots.
`toMatchC({ aspects })` narrows the projection to the checked aspects
(`"units"`, `"decls"`, `"calls"`); a recorded aspects set that differs from
the calling one is an error, never a silent pass on unrecorded aspects.
`{ aspects: ["full"] }` keeps the legacy full-text store (temp-sensitive) for
suites whose subject IS the codegen text. A missing entry is created,
`TSC_SNAPSHOT_UPDATE=1` rewrites — except under `CI=true`, where a missing
snapshot **fails** instead of being created: a fresh checkout must not
silently pass on an empty store; review the snapshot diff in the PR).
Full `not.*` for every matcher (`not.toMatchC` — inline only;
inverted file snapshots are meaningless because a first run "creates and
passes").

Function matchers: `toThrow()` (any throw), `toThrow(ErrorClass)`,
`toThrow(ErrorClass, "substring")`, `not.toThrow()`.

## run() / build() / compile() / file()

- `run(codeOrPath, opts?)` — vertical slice: `.tsc` → `compileTsc` → C via the
  backend → binary → stdout (CRLF-normalized, trimmed). A path is detected by
  the `.tsc` suffix and resolved relative to the calling test file (same as
  `compile`). `opts`: `compiler` (deliberate pin), `target`,
  `defaultNumber`, `strict`, `timeoutMs` (binary run, default 5s),
  `rootDir` (anchor for the temp file of inline code — relative `.tsc` imports
  inside it resolve against it; also the base for path fixtures in drivers),
  capability overrides (`fpu`, `bits`, `allocator`, `async`, …), and AVR knobs
  `mcu` / `freq` (model for `-mmcu=` and simavr clock in Hz — passed to both
  compile and run, they must match). The target profile also decides the C
  compile defines — `capabilityDefines()` of the profile, exactly like the CLI
  (`tsclang build`): for `target: "avr"` that means `TSC_CONSOLE_UART` etc.,
  so the UART console initializes and simavr sees the output.
- **Backend selection is target-honest (audit B1)**: without a `compiler`
  pin, the backend comes from the target — `backendForTarget("avr")` →
  `avr-gcc`, `"wasm32"` → `wasm`, `"desktop"` → the default compiler. A
  target with no registered backend, or an unavailable toolchain, is a loud
  `CompileError` — never a silent desktop fallback. Availability is probed
  once per backend name per process (`backendAvailable`; a throwing probe
  counts as unavailable).
- `build(codeOrPath, opts?)` — same tsc → C → C-compilation pipeline, **without
  running the binary** (H1): "must build under the target's own toolchain"
  checks and the compile-kind contract etalon. Same opts, same backend
  selection, throws on any phase failure.
- `compile(codeOrPath, opts?)` — C output only. A path is detected by the `.tsc`
  suffix and resolved **relative to the calling test file** (works under
  `pnpm --filter` cwd quirks). Inline code always goes through `compileTsc`
  (temp file) — same pipeline as `run()`, including the error contract below:
  the tsc phase is one shared code path for `run()` / `build()` / `compile()`.
- `file(path)` — read a fixture relative to the calling test file.

## Settings layer (declarative suites)

Generator suites declare their cross-product as data — `sets()` (names axes,
the only input `render()` sees), `settings()` (reserved axes `strict` /
`target` / `defaultNumber`, validated against the `@tsclang/shared`
dictionaries; **`defaultNumber` has no default** — an implicit `i32` would
silently override the platform profile), and `contract()` (one test per
cartesian point, canonical point IDs). The etalon is one of
`{ kind: "run", stdout }`, `{ kind: "compile" }` (build under the target
toolchain, no execution) or `{ kind: "error", fragment }`; the availability
gate uses the same `backendForTarget` lookup execution does. All of it is
re-exported from the package root — the canonical suite import
`import { sets, settings, contract } from "@tsclang/test-engine"` works
(audit B2); `operandMatrix` comes from `@tsclang/test-engine/matrix`. Full
contract: `packages/tests/test/cases-engine/CONTRACT.md` §3.10.

### Three-phase error model

| Class | `phase` | Origin |
|---|---|---|
| `TscCompilationError` | `tsc` | `.tsc` compilation |
| `CompileError` | `c-compile` | C compiler (backend missing/failed) |
| `RuntimeError` | `run` | binary exited non-zero / killed by timeout |

Every failure carries context: backend name, exit code, full stderr (or an
explicit `(stderr empty)` marker). Timeouts: compile 30s
(`CompileOpts.timeoutMs`), binary run 5s — a kill surfaces as `ETIMEDOUT` in
stderr, never as a silent hang or an empty message.

`TscCompilationError` means **real compiler diagnostics only** (`isTscErrorBag`
error bags from parse/semantics/codegen), formatted `[E101] message; …` (parse
errors without an E-code are plain text). Anything else — an internal pipeline
crash, a missing fixture file (Node FS `ENOENT`), any non-diagnostic throw —
propagates **as-is**, never wrapped: a wrapped crash would satisfy an
`{ kind: "error" }` etalon and turn an engine/compiler bug into a silent green
(#311, audit H2). This contract is identical across `run()` / `build()` /
`compile()` — they share the tsc-phase code path (audit M2).

## Backends

`CompilerBackend` registry: `register()`, `getBackend(name)`,
`getDefaultCompiler()`, `listAvailable()`. Shipped: `gcc` and `clang`
(`gcc-like.ts`), `msvc` (real env capture via `vcvarsall.bat x64`), `avr-gcc`,
`wasm`. `isAvailable()` is honest — probing actually runs the toolchain.

**Windows note**: MSYS2/mingw gcc cannot run under a plain `spawnSync` (cc1.exe
needs the MSYS2 runtime). All gcc/clang invocations go through
`msys2Bash()` + `bash --login -c` with MSYS path conversion (`msys2.ts`).
Override the bash location with `TSC_MSYS2_BASH`.

## Layout

```
packages/test-engine/
  src/
    engine.ts          # describe/test/expect/hooks/xfail, run/build/compile/file,
                       #   error classes, backendForTarget/backendAvailable,
                       #   matrix constants + settings-layer re-export
    cli.ts             # CLI runner: parsing, discovery, guards, summary, exit
    settings.ts        # sets/settings/contract — declarative matrix layer
    operand-matrix.ts  # buildOperandMatrix(): operand values {id, source, repr}
    matrix.ts          # literal/range matrix + axis constants (./matrix export)
    compilers/
      interface.ts     # CompilerBackend, CompileOpts (timeoutMs), RunOpts
      registry.ts      # backend registry
      gcc-like.ts      # gcc + clang (bash-wrapped on Windows)
      msvc.ts          # cl.exe via captured vcvarsall env
      msys2.ts         # bash wrapper: msys2Bash, toMsysPath, shQuote, bashExec
      avr-gcc.ts       # avr-gcc + simavr (via WSL on Windows)
      wasm.ts          # emcc + node
      utils.ts         # getDefaultCompiler, findMsVC, DEFAULT_COMPILE_TIMEOUT_MS
  test/                # self-tests — pnpm test:engine:lib (no handwritten entry)
    run-pipeline.test.ts   # run() positive/negative, all three error phases
    engine-api.test.ts     # nesting, full names, execution order
    to-throw.test.ts       # toThrow class/substring matching
    diagnostics.test.ts    # formatFailure, no invisible failures
    file-param.test.ts     # caller-relative file()/compile(), cwd-independence
    hooks.test.ts          # beforeAll/afterAll lifecycle, poison semantics
    expect-matchers.test.ts# every matcher: positive + not + edges
    backends.test.ts       # availability, registry, msvc env parsing
    hygiene.test.ts        # no path/code confusion, compile timeouts
    async.test.ts          # collect-then-run, async hooks, hook failures
    xfail.test.ts          # xfail/xpass model
    selective-report.test.ts # filter/only/skip, runSuite, JSON report
    filters.test.ts        # multi-filter OR semantics, no-match guard
    cli.test.ts            # arg parsing, discovery, guards, exit codes
    settings.test.ts       # sets/settings/contract zones, canonical point IDs
    operand-matrix.test.ts # operand domains, id/source/repr invariants
    matrix.test.ts         # literal/range matrix + axis constants
    run-path.test.ts       # run(path)/rootDir parity with compile(path)
    fixtures/              # sandbox corpora for cli/run-path tests
```

Self-test sandbox tests that deliberately fail carry `{ xfail: "#206" }` — a
green run normally shows a few `xfailed`/`xpassed`.

## Related

- Spec suites: `packages/tests/test/spec/` (the language test corpus in engine form)
- Old static corpus `packages/tests/test/cases/` — frozen, kept as a source of
  expected outputs for the spec migration (#205)
