// completeness.ts — independent manifest completeness checker (#312, audit
// H10). Deliberately imports NOTHING from the generator (manifest.ts /
// settings.ts): the identity formats — caseId, executionKey, the canonical
// (executionKey, caseId) file order — are re-implemented here straight from
// the CONTRACT, so a generator bug cannot hide behind shared code. The
// consistency self-test (a fresh generateManifest output must pass) keeps
// the two implementations byte-compatible.
//
// Two verification modes:
//   with expectations   — the caller re-states each suite's axes as DATA;
//                         the expected universe is the full cartesian
//                         product, and the diff is two-sided: anything
//                         missing AND anything undeclared is a problem. This
//                         is the mode CI should use: only the declarations
//                         know the intended axis width.
//   without expectations — the universe is derived from the axes OBSERVED in
//                         the file itself; it catches single-point holes but
//                         cannot notice a whole axis value silently gone
//                         (the observed axes shrink consistently). That limit
//                         is documented in the corresponding self-test.
// Counters in the sidecar summary are always cross-checked against the file.
import { existsSync, readFileSync } from "fs"
import { createReadStream } from "fs"
import { createInterface } from "node:readline"

/** One suite's axes, restated as plain data by the caller (the declarative
 *  twin of sets()/settings() — no engine import). */
export interface SuiteExpectation {
  suite: string
  names: Record<string, readonly string[]>
  strict: readonly (readonly string[])[]
  target: readonly string[]
  defaultNumber: readonly string[]
}

export interface CompletenessReport {
  ok: boolean
  /** Named problems, in file order; empty ⇔ the manifest is complete */
  problems: string[]
  caseCount: number
  executionCount: number
  suiteCount: number
}

// --- independent identity formats (CONTRACT §10; mirrors, never imports) --------

function pointIdOf(names: Record<string, string>, strict: readonly string[], target: string, defaultNumber: string): string {
  const namesPart = Object.entries(names).map(([k, v]) => `${k}=${v}`).join(", ")
  const strictPart = strict.length === 0 ? "strict=[]" : `strict=[${strict.join("+")}]`
  return `${namesPart} | ${strictPart}, target=${target}, defaultNumber=${defaultNumber}`
}

function caseIdOfFields(suite: string, names: Record<string, string>, strict: readonly string[], target: string, defaultNumber: string): string {
  return `${suite} > ${pointIdOf(names, strict, target, defaultNumber)}`
}

function executionKeyOfFields(backend: string | null, defaultNumber: string, observation: string, sourceHash: string, strict: readonly string[], target: string): string {
  return `backend=${backend ?? "none"}|defaultNumber=${defaultNumber}|observation=${observation}|sourceHash=${sourceHash}|strict=${strict.join("+")}|target=${target}`
}

/** "<base>.jsonl" → "<base>.summary.json" (append for other extensions). */
function summaryPathOf(outPath: string): string {
  return outPath.replace(/\.jsonl$/, "") + ".summary.json"
}

interface SuiteAxes {
  names: Map<string, Set<string>>
  strict: Set<string>
  target: Set<string>
  defaultNumber: Set<string>
}

const REQUIRED_FIELDS = ["caseId", "suite", "names", "settings", "sourceHash", "backend", "executionKey", "etalon"]
const OBSERVATIONS = new Set(["run", "compile", "error"])

/** Cap on per-category example listings — the full set would drown the log;
 *  the count suffix keeps the magnitude visible. */
const MAX_EXAMPLES = 5

function examplesOf(items: string[]): string {
  const head = items.slice(0, MAX_EXAMPLES).map(s => `  - ${s}`).join("\n")
  const rest = items.length - Math.min(items.length, MAX_EXAMPLES)
  return rest > 0 ? `${head}\n  (+${rest} more)` : head
}

/** Read a manifest and verify its completeness. Async: streams the JSONL line
 *  by line (a 10⁶-point manifest never loads parsed records as one array). */
export async function checkManifest(
  manifestPath: string,
  expected?: readonly SuiteExpectation[],
): Promise<CompletenessReport> {
  const problems: string[] = []
  if (!existsSync(manifestPath)) {
    return { ok: false, problems: [`manifest file missing: ${manifestPath}`], caseCount: 0, executionCount: 0, suiteCount: 0 }
  }

  const seenCaseIds = new Set<string>()
  const execKeys = new Set<string>()
  const suites = new Map<string, SuiteAxes>()
  const byObservation = new Map<string, number>()
  const byTarget = new Map<string, number>()
  let caseCount = 0
  let prevSortKey = ""

  const rl = createInterface({ input: createReadStream(manifestPath, "utf8"), crlfDelay: Infinity })
  let lineNo = 0
  try {
    for await (const line of rl) {
      if (line.length === 0) continue
      lineNo++

      let rec: any
      try {
        rec = JSON.parse(line)
      } catch (e) {
        problems.push(`line ${lineNo}: not valid JSON — ${e instanceof Error ? e.message : String(e)}`)
        continue
      }
      const missing = REQUIRED_FIELDS.filter(f => rec[f] === undefined)
      if (missing.length > 0) {
        problems.push(`line ${lineNo}: record is missing required field(s): ${missing.join(", ")}`)
        continue
      }
      const settingsOk = rec.settings !== null && typeof rec.settings === "object"
        && rec.settings.strict !== undefined && rec.settings.target !== undefined && rec.settings.defaultNumber !== undefined
      if (!settingsOk) {
        problems.push(`line ${lineNo}: settings must carry strict/target/defaultNumber`)
        continue
      }

      // Identity self-consistency: rebuild BOTH keys from the record's own
      // fields — a tampered record cannot pretend to be canonical
      const rebuiltCaseId = caseIdOfFields(rec.suite, rec.names, rec.settings.strict, rec.settings.target, rec.settings.defaultNumber)
      if (rec.caseId !== rebuiltCaseId) {
        problems.push(`line ${lineNo}: caseId "${rec.caseId}" does not match its own fields — expected "${rebuiltCaseId}" (malformed identity)`)
      }
      if (!OBSERVATIONS.has(rec.etalon.kind)) {
        problems.push(`line ${lineNo}: etalon.kind "${rec.etalon.kind}" is not one of run/compile/error`)
      }
      if (!/^sha256:[0-9a-f]{64}$/.test(rec.sourceHash)) {
        problems.push(`line ${lineNo}: sourceHash "${rec.sourceHash}" is not sha256:<64 hex>`)
      }
      if (rec.backend !== null && typeof rec.backend !== "string") {
        problems.push(`line ${lineNo}: backend must be a backend name or null`)
      }
      const rebuiltExecKey = executionKeyOfFields(rec.backend, rec.settings.defaultNumber, rec.etalon.kind, rec.sourceHash, rec.settings.strict, rec.settings.target)
      if (rec.executionKey !== rebuiltExecKey) {
        problems.push(`line ${lineNo}: executionKey does not match the record fields — expected "${rebuiltExecKey}" (identity drift)`)
      }

      if (seenCaseIds.has(rec.caseId)) {
        problems.push(`duplicate caseId: "${rec.caseId}"`)
      }
      seenCaseIds.add(rec.caseId)
      caseCount++
      execKeys.add(rec.executionKey)
      byObservation.set(rec.etalon.kind, (byObservation.get(rec.etalon.kind) ?? 0) + 1)
      byTarget.set(rec.settings.target, (byTarget.get(rec.settings.target) ?? 0) + 1)

      // Canonical file order: (executionKey, caseId) ascending
      const sortKey = `${rec.executionKey} ${rec.caseId}`
      if (sortKey < prevSortKey) {
        problems.push(`line ${lineNo}: file is not canonically sorted by (executionKey, caseId) — "${rec.caseId}" is out of order`)
      }
      prevSortKey = sortKey > prevSortKey ? sortKey : prevSortKey

      // Observed axes per suite (the expectations-free universe source)
      let axes = suites.get(rec.suite)
      if (axes === undefined) {
        axes = { names: new Map(), strict: new Set(), target: new Set(), defaultNumber: new Set() }
        suites.set(rec.suite, axes)
      }
      for (const [k, v] of Object.entries(rec.names)) {
        if (!axes.names.has(k)) axes.names.set(k, new Set())
        axes.names.get(k)!.add(String(v))
      }
      axes.strict.add(rec.settings.strict.join("+"))
      axes.target.add(rec.settings.target)
      axes.defaultNumber.add(rec.settings.defaultNumber)
    }
  } finally {
    rl.close()
  }

  // --- expected universe → two-sided diff -------------------------------------
  const missing: string[] = []
  const unexpected: string[] = []
  const cartesianHolePrefix = "cartesian hole: "

  const expectedIds = new Set<string>()

  if (expected !== undefined) {
    for (const exp of expected) {
      // canonical member order inside each strict set (M12) — expectations
      // are data, sort defensively instead of trusting the caller
      const strictSets = exp.strict.map(s => [...s].sort())
      universeInto(exp.suite,
        Object.fromEntries(Object.entries(exp.names).map(([k, v]) => [k, [...v]])),
        strictSets, [...exp.target], [...exp.defaultNumber], expectedIds)
    }
    for (const id of expectedIds) {
      if (!seenCaseIds.has(id)) missing.push(id)
    }
    for (const id of seenCaseIds) {
      if (!expectedIds.has(id)) unexpected.push(id)
    }
    if (missing.length > 0) {
      problems.push(`missing ${missing.length} declared point(s) — present in expectations, absent from the manifest:\n${examplesOf(missing)}`)
    }
    if (unexpected.length > 0) {
      problems.push(`unexpected ${unexpected.length} point(s) — present in the manifest, not declared in expectations:\n${examplesOf(unexpected)}`)
    }
  } else {
    // Expectations-free mode: the universe is what the file's own axes imply.
    // A whole silently-removed axis value shrinks the observed axes too —
    // that case needs declared expectations (documented H10 limit).
    for (const [suite, axes] of suites) {
      const names: Record<string, string[]> = {}
      for (const [k, vs] of axes.names) names[k] = [...vs].sort()
      const strictSets = [...axes.strict].sort().map(s => (s === "" ? [] : s.split("+")))
      const targets = [...axes.target].sort()
      const numbers = [...axes.defaultNumber].sort()
      const ids = new Set<string>()
      universeInto(suite, names, strictSets, targets, numbers, ids)
      for (const id of ids) {
        if (!seenCaseIds.has(id)) missing.push(cartesianHolePrefix + id)
      }
    }
    if (missing.length > 0) {
      problems.push(`cartesian holes — the observed axes imply points absent from the manifest:\n${examplesOf(missing)}`)
    }
  }

  // --- summary cross-check ------------------------------------------------------
  const summaryPath = summaryPathOf(manifestPath)
  if (!existsSync(summaryPath)) {
    problems.push(`summary file missing: ${summaryPath}`)
  } else {
    try {
      const s = JSON.parse(readFileSync(summaryPath, "utf8"))
      if (s.caseCount !== caseCount) {
        problems.push(`summary caseCount=${s.caseCount} does not match the file (${caseCount} record(s))`)
      }
      if (s.executionCount !== execKeys.size) {
        problems.push(`summary executionCount=${s.executionCount} does not match the file (${execKeys.size} distinct executionKey(s))`)
      }
      if (s.suiteCount !== suites.size) {
        problems.push(`summary suiteCount=${s.suiteCount} does not match the file (${suites.size} suite(s))`)
      }
      const cmpCounts = (label: string, fromSummary: Record<string, number> | undefined, fact: Map<string, number>) => {
        const sum = fromSummary ?? {}
        for (const k of new Set([...Object.keys(sum), ...fact.keys()])) {
          if ((sum[k] ?? 0) !== (fact.get(k) ?? 0)) {
            problems.push(`summary ${label}[${k}]=${sum[k] ?? 0} does not match the file (${fact.get(k) ?? 0})`)
          }
        }
      }
      cmpCounts("byObservation", s.byObservation, byObservation)
      cmpCounts("byTarget", s.byTarget, byTarget)
      // plainTestCount is deliberately NOT cross-checked: plain tests live
      // outside the manifest by definition, the checker has no data for them
    } catch (e) {
      problems.push(`summary is not valid JSON — ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return {
    ok: problems.length === 0,
    problems,
    caseCount,
    executionCount: execKeys.size,
    suiteCount: suites.size,
  }
}

/** Independent cartesian product: every combination of the given axes becomes
 *  a canonical caseId, accumulated into a caller-owned set (both modes use
 *  it — the second implementation H10 asks for, never the generator's). */
function universeInto(
  suite: string,
  names: Record<string, string[]>,
  strictSets: string[][],
  targets: string[],
  numbers: string[],
  into: Set<string>,
): void {
  let points: Record<string, string>[] = [{}]
  for (const key of Object.keys(names)) {
    const next: Record<string, string>[] = []
    for (const base of points) for (const v of names[key]) next.push({ ...base, [key]: v })
    points = next
  }
  for (const s of strictSets) {
    for (const t of targets) {
      for (const n of numbers) {
        for (const p of points) {
          into.add(caseIdOfFields(suite, p, s, t, n))
        }
      }
    }
  }
}
