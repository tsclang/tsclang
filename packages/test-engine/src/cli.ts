// CLI runner — the single entry door for executing suites (CONTRACT §6.1).
// Jest model: a positional path (file or directory, recursive *.test.ts
// discovery) plus ONE -t flag followed by space-separated name-substring
// filters with OR semantics. The `-t=v` form and a second `-t` are usage
// errors — one flag, many values. The path must precede -t: every bare
// word after it is a filter.
// Empty-green guards are ERRORS, never "0 passed" with exit 0:
//   - nonexistent path / empty discovery
//   - -t filters that match nothing (thrown by execute())
//   - modules imported that register nothing
// The registered-but-never-executed twin (direct `tsx file.test.ts`) is
// guarded by the engine's process-exit hook.
import { existsSync, readdirSync, statSync } from "fs"
import { dirname, join, resolve } from "path"
import { fileURLToPath, pathToFileURL } from "url"
import { runSuite, writeReport, formatFailure } from "./engine.js"
import { generateManifest } from "./manifest.js"
import type { Summary } from "./engine.js"

/** Default corpus when no path is given: the cases-engine tree. */
const DEFAULT_CORPUS = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "tests", "test", "cases-engine")

/** Directories never descended into during discovery. `fixtures` holds
 *  modules executed explicitly by self-tests — they must not join a run. */
const SKIP_DIRS = new Set(["node_modules", "__c-snapshots__", "fixtures", ".git"])

const USAGE = `Usage: pnpm test:engine [path] -t substring... [--json[=path]] [--manifest[=path]]
  path              test file or directory with *.test.ts (default: packages/tests/test/cases-engine);
                    must come BEFORE -t — every bare word after -t is a filter
  -t, --test SUB... full-name substrings; ONE flag, space-separated values, OR semantics
  --json[=path]     write a JSON report (default: test-report.json)
  --manifest[=path] dry-run: stream the FULL manifest to JSONL + summary (default: manifest.jsonl);
                    no execution; cannot be combined with -t (CONTRACT §6.1)
Env fallback (used only when the CLI counterpart is absent): TSC_TEST_FILTER, TSC_TEST_JSON, TSC_TEST_MANIFEST`

export interface CliInvocation {
  /** Positional path (file or directory), cwd-relative */
  path?: string
  /** -t/--test substrings, OR semantics */
  filters: string[]
  jsonPath?: string
  manifestPath?: string
}

export class CliUsageError extends Error {
  constructor(message: string) { super(message); this.name = "CliUsageError" }
}

/** Parse runner CLI args. Nothing positional is ever silently dropped and no
 *  unknown flag is ignored — both were the ci.yml false-green root cause.
 *  Filter grammar: ONE -t flag, values space-separated after it; `-t=v` and a
 *  second -t are usage errors. From the first -t to the end of argv every
 *  bare word is a filter, so the path (if any) must come before it. */
export function parseCliArgs(argv: string[]): CliInvocation {
  const out: CliInvocation = { filters: [] }
  let collecting = false
  let sawTest = false
  for (const arg of argv) {
    if (arg === "-t" || arg === "--test") {
      if (sawTest) throw new CliUsageError(`second ${arg}: -t is given once, its values are space-separated (-t a b c)`)
      sawTest = true
      collecting = true
    } else if (arg.startsWith("-t=") || arg.startsWith("--test=")) {
      throw new CliUsageError(`the ${arg} form is forbidden; use spaces: -t ${arg.slice(arg.indexOf("=") + 1)}`)
    } else if (arg === "--json") {
      out.jsonPath = "test-report.json"
    } else if (arg.startsWith("--json=")) {
      out.jsonPath = arg.slice("--json=".length)
    } else if (arg === "--manifest") {
      if (out.manifestPath !== undefined) throw new CliUsageError("second --manifest: the flag is given once")
      out.manifestPath = "manifest.jsonl"
    } else if (arg.startsWith("--manifest=")) {
      if (out.manifestPath !== undefined) throw new CliUsageError("second --manifest: the flag is given once")
      out.manifestPath = arg.slice("--manifest=".length)
      if (out.manifestPath === "") throw new CliUsageError("--manifest= requires a path (or use the bare --manifest for the default)")
    } else if (arg.startsWith("-")) {
      throw new CliUsageError(`unknown flag: ${arg}`)
    } else if (collecting) {
      out.filters.push(arg)
    } else if (out.path !== undefined) {
      throw new CliUsageError(`unexpected second positional argument: ${arg} (one path only; name filters go through -t)`)
    } else {
      out.path = arg
    }
  }
  if (sawTest && out.filters.length === 0) {
    throw new CliUsageError("-t requires at least one value (a full-name substring)")
  }
  if (out.manifestPath !== undefined && out.filters.length > 0) {
    throw new CliUsageError("--manifest generates the FULL manifest (CONTRACT §6.1) while -t selects a subset of executed tests — they cannot be combined")
  }
  return out
}

/** TSC_TEST_MANIFEST env fallback: unset/empty → none; "1"/"true" → the
 *  default path; anything else is the output path itself. */
export function manifestPathFromEnv(value: string | undefined): string | undefined {
  if (!value) return undefined
  return value === "1" || value === "true" ? "manifest.jsonl" : value
}

/** *.test.ts files under a path: a file argument is taken verbatim, a
 *  directory is walked recursively (SKIP_DIRS pruned). Deterministic order:
 *  plain code-unit sort, no locale-dependent collation. */
export function discoverTests(absPath: string): string[] {
  if (statSync(absPath).isFile()) return [absPath]
  const out: string[] = []
  const walk = (dir: string) => {
    const entries = readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name))
      } else if (entry.name.endsWith(".test.ts")) {
        out.push(join(dir, entry.name))
      }
    }
  }
  walk(absPath)
  return out.sort()
}

export interface MainResult {
  /** Process exit code: 1 on any failure or guard trip */
  code: number
  /** The run Summary, or null when a guard fired before execution */
  summary: Summary | null
}

function fail(message: string): MainResult {
  console.error(`test-engine: ${message}`)
  console.error(USAGE)
  return { code: 1, summary: null }
}

/** Cache-buster counter — repeated main() calls (self-tests) re-evaluate
 *  fixture modules instead of hitting the ESM module cache. */
let importCounter = 0

/** Run a discovered suite: import every file inside an isolated runSuite
 *  state, execute it, print the summary. Returns the exit code. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<MainResult> {
  let inv: CliInvocation
  try {
    inv = parseCliArgs(argv)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  // Env fills the gaps; explicit CLI always wins
  const filters = inv.filters.length > 0
    ? inv.filters
    : (process.env.TSC_TEST_FILTER ? [process.env.TSC_TEST_FILTER] : [])
  const jsonPath = inv.jsonPath ?? (process.env.TSC_TEST_JSON || undefined)
  const manifestPath = inv.manifestPath ?? manifestPathFromEnv(process.env.TSC_TEST_MANIFEST)
  if (manifestPath && filters.length > 0) {
    return fail("--manifest generates the FULL manifest (CONTRACT §6.1) while -t selects executed tests — they cannot be combined")
  }

  const target = inv.path !== undefined ? resolve(process.cwd(), inv.path) : DEFAULT_CORPUS
  if (!existsSync(target)) return fail(`path does not exist: ${target}`)
  const files = discoverTests(target)
  if (files.length === 0) return fail(`no *.test.ts files found under: ${target}`)

  const importAll = async () => {
    for (const f of files) await import(`${pathToFileURL(f).href}?run=${++importCounter}`)
  }

  // Dry-run (#312): registration streams contract() points to the manifest;
  // nothing executes. Not a staged selector (§6.1) — the manifest is always
  // the FULL declared matrix of the discovered files.
  if (manifestPath) {
    let res
    try {
      res = await generateManifest(importAll, { outPath: manifestPath })
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    const plain = res.summary.plainTestCount > 0 ? `, ${res.summary.plainTestCount} plain test(s) outside the manifest` : ""
    console.log(`manifest: ${res.path} — ${res.summary.caseCount} case(s), ${res.summary.executionCount} execution(s), ${res.summary.suiteCount} suite(s)${plain}`)
    console.log(`summary:  ${res.summaryPath}`)
    return { code: 0, summary: null }
  }

  let s: Summary
  try {
    s = await runSuite(importAll, { filters: filters.length > 0 ? filters : undefined, forbidOnly: true })
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  if (s.total === 0) {
    return fail(`${files.length} module(s) imported but no tests registered under: ${target}`)
  }

  if (jsonPath) {
    writeReport(s, jsonPath)
    console.log(`JSON report: ${jsonPath}`)
  }

  const parts = [`${s.passed} passed`, `${s.failed} failed`]
  if (s.xfailed > 0) parts.push(`${s.xfailed} xfailed`)
  if (s.xpassed > 0) parts.push(`${s.xpassed} xpassed`)
  if (s.skipped > 0) parts.push(`${s.skipped} skipped`)
  const filterNote = s.filters ? ` (filters: ${s.filters.join(", ")})` : ""
  console.log(`\n${parts.join(", ")}, ${s.total} total, ${files.length} file(s)${filterNote}`)

  const plain = s.results.filter(r => !r.xfail && !r.skipped)
  if (s.failed > 0) {
    console.log("\nFailures:")
    for (const r of plain.filter(x => !x.passed)) console.log(formatFailure(r))
  }
  if (s.xpassed > 0) {
    console.log("\nXPASS (xfail no longer reproducible — bug fixed? remove the marker):")
    for (const r of s.results.filter(x => x.xfail && x.passed)) {
      console.log(`  ✓ ${r.name} (xfail: ${r.xfail})`)
    }
  }
  return { code: s.failed > 0 ? 1 : 0, summary: s }
}

// Entry guard: fire only when this module IS the process entry. The .then
// chain (no top-level await) keeps module evaluation synchronous, so test
// files may statically import cli.ts even while it drives their discovery.
const invokedAs = process.argv[1] ? resolve(process.argv[1]) : ""
const selfPath = fileURLToPath(import.meta.url)
const isEntry = invokedAs !== "" && (invokedAs === selfPath
  || (process.platform === "win32" && invokedAs.toLowerCase() === selfPath.toLowerCase()))
if (isEntry) {
  main().then(
    r => process.exit(r.code),
    e => { console.error(e instanceof Error ? (e.stack ?? e.message) : e); process.exit(1) },
  )
}
