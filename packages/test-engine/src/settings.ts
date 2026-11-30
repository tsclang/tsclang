// settings.ts — the settings layer (#309, CONTRACT §3.10): generator suites
// declare their cross-product as data. Four strictly separated zones:
//   names (sets())        — suite axes; the ONLY input render() ever sees
//   settings (settings()) — reserved compiler axes (strict / target /
//                           defaultNumber), validated against @tsclang/shared
//   dictionaries          — single source of truth stays in shared, never here
//   contract (contract()) — the runner: cartesian product → one test per point
// Etalon is called exactly ONCE per point, at REGISTRATION (collect-then-run
// fixes the expected outcome before any execution happens).
import { NUMBER_TYPES, STRICT_RULES, TARGET_NAMES } from "@tsclang/shared"
import { describe, test, run, build, expect, TscCompilationError, backendForTarget, backendAvailable, currentManifest } from "./engine.js"
import { sha256Of } from "./manifest.js"
import type { ManifestPointRecord } from "./manifest.js"

/** Suite-specific axes: axis name → values. Suite code owns these. */
export type NamesDecl = Record<string, readonly string[]>

/** Reserved compiler axes. Defaults: strict [[]], target [desktop].
 *  defaultNumber has NO default (H3): an implicit ["i32"] would silently
 *  override the platform profile (desktop → f64, avr → i16) — the axis must
 *  be a conscious choice. */
export interface SettingsDecl {
  strict?: readonly (readonly string[])[]
  target?: readonly string[]
  defaultNumber: readonly string[]
}

export interface ResolvedSettings {
  strict: readonly (readonly string[])[]
  target: readonly string[]
  defaultNumber: readonly string[]
}

/** A suite declaration: names × settings. */
export interface SuiteDecl {
  names: NamesDecl
  exec: ResolvedSettings
}

/** One cartesian point, fully resolved. etalon() sees everything. */
export interface ContractPoint {
  names: Record<string, string>
  settings: { strict: string[]; target: string; defaultNumber: string }
}

/** What a point must produce. "compile" (H1) stops after the C phase: the
 *  source must build under the target's own toolchain, with no run and no
 *  stdout expectation. */
export type EtalonResult =
  | { kind: "run"; stdout: string }
  | { kind: "compile" }
  | { kind: "error"; fragment?: string }

export interface ContractDecl {
  /** describe() title; the full test name is `<title> > <point id>` */
  title?: string
  /** Renders .tsc source from the NAMES axes only — settings never leak in */
  render(names: Record<string, string>): string
  /** The expected outcome per point: sees names AND resolved settings */
  etalon(p: ContractPoint): EtalonResult
}

const STRICT_SET = new Set<string>(STRICT_RULES)
const TARGET_SET = new Set<string>(TARGET_NAMES)
const NUMBER_SET = new Set<string>(NUMBER_TYPES)

/** Validate/normalize the reserved compiler axes. Every axis value is checked
 *  against the shared dictionaries — a typo fails here and now, not as a
 *  silently skipped test point. Canonicalization (M12): strict rules are
 *  sorted inside a set so declaration order cannot mint a new point ID, and
 *  duplicate values (rules, sets, targets, numbers) are errors — the same
 *  points would register twice. */
export function settings(decl: SettingsDecl): ResolvedSettings {
  const allowed = ["strict", "target", "defaultNumber"]
  for (const key of Object.keys(decl)) {
    if (!allowed.includes(key)) {
      throw new Error(`settings(): unknown key "${key}" — suite axes belong in sets(); settings() accepts only ${allowed.join(", ")}`)
    }
  }
  const strict = decl.strict ?? [[]]
  if (!Array.isArray(strict) || strict.length === 0) {
    throw new Error(`settings(): strict must be a non-empty array of rule sets (STRICT_RULES: ${STRICT_RULES.join(", ")})`)
  }
  const strictSets = strict.map(rules => {
    if (!Array.isArray(rules)) throw new Error("settings(): each strict entry must be an array of rules")
    for (const r of rules) {
      if (typeof r !== "string" || !STRICT_SET.has(r)) {
        throw new Error(`settings(): unknown strict rule "${String(r)}" (STRICT_RULES: ${STRICT_RULES.join(", ")})`)
      }
    }
    // Canonical member order: sorted, so ["b","a"] and ["a","b"] are one point
    const sorted = [...rules].sort()
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] === sorted[i - 1]) {
        throw new Error(`settings(): duplicate strict rule "${sorted[i]}" inside one set`)
      }
    }
    return sorted
  })
  const seenStrictSets = new Set<string>()
  for (const s of strictSets) {
    const key = s.join("+")
    if (seenStrictSets.has(key)) {
      throw new Error(`settings(): duplicate strict set [${key}] — the same points would register twice`)
    }
    seenStrictSets.add(key)
  }
  const target = decl.target ?? ["desktop"]
  if (!Array.isArray(target) || target.length === 0) {
    throw new Error(`settings(): target must be a non-empty array (TARGET_NAMES: ${TARGET_NAMES.join(", ")})`)
  }
  const seenTargets = new Set<string>()
  for (const t of target) {
    if (typeof t !== "string" || !TARGET_SET.has(t)) {
      throw new Error(`settings(): unknown target "${String(t)}" (TARGET_NAMES: ${TARGET_NAMES.join(", ")})`)
    }
    if (seenTargets.has(t)) {
      throw new Error(`settings(): duplicate target "${t}" — the same points would register twice`)
    }
    seenTargets.add(t)
  }
  if (decl.defaultNumber === undefined) {
    throw new Error('settings(): defaultNumber is required — the implicit ["i32"] would silently override the platform profile (desktop → f64, avr → i16); state the axis explicitly, e.g. defaultNumber: ["i32"]')
  }
  const defaultNumber = decl.defaultNumber
  if (!Array.isArray(defaultNumber) || defaultNumber.length === 0) {
    throw new Error(`settings(): defaultNumber must be a non-empty array (NUMBER_TYPES: ${NUMBER_TYPES.join(", ")})`)
  }
  const seenNumbers = new Set<string>()
  for (const n of defaultNumber) {
    if (typeof n !== "string" || !NUMBER_SET.has(n)) {
      throw new Error(`settings(): unknown defaultNumber "${String(n)}" (NUMBER_TYPES: ${NUMBER_TYPES.join(", ")})`)
    }
    if (seenNumbers.has(n)) {
      throw new Error(`settings(): duplicate defaultNumber "${n}" — the same points would register twice`)
    }
    seenNumbers.add(n)
  }
  return { strict: strictSets, target: [...target], defaultNumber: [...defaultNumber] }
}

/** Declare the suite (names) axes. */
export function sets(names: NamesDecl, exec: ResolvedSettings): SuiteDecl {
  const keys = Object.keys(names)
  if (keys.length === 0) {
    throw new Error("sets(): at least one names axis is required — an empty cross-product would register nothing")
  }
  for (const key of keys) {
    const values = names[key]
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error(`sets(): axis "${key}" must be a non-empty array of values`)
    }
    const seen = new Set<string>()
    for (const v of values) {
      if (typeof v !== "string") throw new Error(`sets(): axis "${key}" has a non-string value: ${String(v)}`)
      if (seen.has(v)) {
        throw new Error(`sets(): axis "${key}" has duplicate value "${v}" — the same points would register twice`)
      }
      seen.add(v)
    }
  }
  return { names, exec }
}

/** Can this point's cycle execute here? The gate resolves the target through
 *  backendForTarget — the SAME lookup execution uses (B1) — and consults the
 *  availability cache: a missing tier-1 toolchain is a visible skip, never a
 *  silent pass (CONTRACT §2.5). "run" needs the toolchain plus a run() method;
 *  "compile" needs the toolchain only; "error" skips the gate entirely
 *  (tsc→C diagnostics need no C toolchain). */
function gateOpen(kind: EtalonResult["kind"], target: string): boolean {
  if (kind === "error") return true
  const backend = backendForTarget(target)
  if (!backend || !backendAvailable(backend)) return false
  if (kind === "run") return typeof backend.run === "function"
  return true
}

/** Canonical point ID — this string is the C-snapshot key and (prefixed with
 *  the suite title) the manifest caseId. Names block in declaration order,
 *  settings block in fixed order (strict, target, defaultNumber). Stable IDs
 *  are a hard contract (CONTRACT §3.10). */
export function pointId(names: Record<string, string>, strict: readonly string[], target: string, defaultNumber: string): string {
  const namesPart = Object.entries(names).map(([k, v]) => `${k}=${v}`).join(", ")
  const strictPart = strict.length === 0 ? "strict=[]" : `strict=[${strict.join("+")}]`
  return `${namesPart} | ${strictPart}, target=${target}, defaultNumber=${defaultNumber}`
}

/** Cartesian product of the names axes, in declaration order. */
function namePoints(names: NamesDecl): Record<string, string>[] {
  let points: Record<string, string>[] = [{}]
  for (const key of Object.keys(names)) {
    const next: Record<string, string>[] = []
    for (const base of points) {
      for (const v of names[key]) next.push({ ...base, [key]: v })
    }
    points = next
  }
  return points
}

/** Dry-run half of contract() (#312, audit H4): stream every point to the
 *  manifest sink instead of registering tests. Same traversal order as the
 *  registration half; the etalon is still called exactly ONCE per point —
 *  the §3.10 collect-then-run invariant holds in dry-run too (laziness is
 *  in the generation, never in the etalon). No gate, no probe: the manifest
 *  stays a pure function of the declarations, machine-independent. */
function contractToManifest(suite: SuiteDecl, decl: ContractDecl, sink: { point(rec: ManifestPointRecord): void }): void {
  const title = decl.title ?? "contract"
  for (const strict of suite.exec.strict) {
    for (const target of suite.exec.target) {
      for (const defaultNumber of suite.exec.defaultNumber) {
        for (const names of namePoints(suite.names)) {
          const p: ContractPoint = {
            names,
            settings: { strict: [...strict], target, defaultNumber },
          }
          // Etalon runs ONCE per point, here at generation — never again
          const expected = decl.etalon(p)
          // render sees ONLY the names axes — the zone separation holds
          const src = decl.render(names)
          sink.point({
            suite: title,
            names,
            settings: { strict: [...strict], target, defaultNumber },
            sourceHash: sha256Of(src),
            // The SAME lookup execution uses (B1); availability is not probed
            backend: backendForTarget(target)?.name ?? null,
            etalon: expected,
          })
        }
      }
    }
  }
}

/** Register one test per cartesian point of the suite:
 *  names × strict × target × defaultNumber. In dry-run mode (an active
 *  manifest sink) the points stream to the manifest instead. */
export function contract(suite: SuiteDecl, decl: ContractDecl): void {
  const sink = currentManifest()
  if (sink) {
    contractToManifest(suite, decl, sink)
    return
  }
  describe(decl.title ?? "contract", () => {
    for (const strict of suite.exec.strict) {
      for (const target of suite.exec.target) {
        for (const defaultNumber of suite.exec.defaultNumber) {
          for (const names of namePoints(suite.names)) {
            const p: ContractPoint = {
              names,
              settings: { strict: [...strict], target, defaultNumber },
            }
            // Etalon runs ONCE per point, here at registration — never again
            const expected = decl.etalon(p)
            const gated = !gateOpen(expected.kind, target)
            const register = gated ? test.skip : test
            register(pointId(names, strict, target, defaultNumber), () => {
              const src = decl.render(names)
              if (expected.kind === "run") {
                const out = run(src, { target, strict: [...strict], defaultNumber })
                expect(out).toBe(expected.stdout)
              } else if (expected.kind === "compile") {
                build(src, { target, strict: [...strict], defaultNumber })
              } else {
                expect(() => run(src, { target, strict: [...strict], defaultNumber }))
                  .toThrow(TscCompilationError, expected.fragment)
              }
            })
          }
        }
      }
    }
  })
}
