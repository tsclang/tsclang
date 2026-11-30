// manifest.ts — streaming manifest generation (#312, audit H4/M8; CONTRACT
// §6.1 "the full manifest is the only run mode" + §10 B3 grouping).
// Dry-run = registration WITHOUT execution: contract() points stream to a
// JSONL file as they are generated (O(chunk) memory, never O(points)), the
// etalon is called exactly ONCE per point at generation — the §3.10
// collect-then-run invariant holds in dry-run too; the laziness is in the
// generation, never in the etalon.
//
// Identity model (§10):
//   caseId       = "<suite> > <pointId>" — canonical, UNIQUE; duplicates are
//                  a named error (the same points would register twice)
//   executionKey = (sourceHash, defaultNumber, strictSet, target, resolved
//                  backend, observation) — NOT unique on purpose (B3): points
//                  sharing a key group together in the file and would share
//                  one execution; the resolved backend is part of the key so
//                  the same C snapshot never glues targets together (M8).
//
// Reproducibility: canonical field order in every record, two canonical sort
// passes (caseId for the duplicate check, executionKey+caseId for the final
// file — grouped records end up adjacent), and a summary free of timestamps
// and environment data. A repeated dry-run is byte-for-byte identical.
import { createHash } from "crypto"
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from "fs"
import { tmpdir } from "os"
import { dirname, join } from "path"
import { createReadStream } from "fs"
import { createInterface } from "node:readline"
import { runDrySuite, backendForTarget } from "./engine.js"
import { pointId } from "./settings.js"
import type { EtalonResult } from "./settings.js"

/** One streamed contract point, before canonical serialization. */
export interface ManifestPointRecord {
  /** describe() title of the declaring contract() */
  suite: string
  names: Record<string, string>
  settings: { strict: string[]; target: string; defaultNumber: string }
  /** sha256 of render(names) — "sha256:<hex>" */
  sourceHash: string
  /** Resolved backend name for the target (backendForTarget — the SAME lookup
   *  execution uses, B1), or null when no backend is registered. Availability
   *  is deliberately NOT probed here: the manifest must stay a pure function
   *  of the suite declarations, machine-independent and reproducible. */
  backend: string | null
  etalon: EtalonResult
}

/** Machine-independent counters of one manifest file. No timestamps, no
 *  environment block — byte-for-byte reproducible by construction. */
export interface ManifestSummary {
  generator: string
  manifestVersion: number
  caseCount: number
  executionCount: number
  suiteCount: number
  plainTestCount: number
  byObservation: Record<string, number>
  byTarget: Record<string, number>
}

export interface ManifestResult {
  path: string
  summaryPath: string
  summary: ManifestSummary
}

/** sha256 of a source string, prefixed for readability. */
export function sha256Of(s: string): string {
  return `sha256:${createHash("sha256").update(s).digest("hex")}`
}

/** The canonical case ID: suite title + the canonical settings-layer point ID
 *  (M12-canonicalized axes — declaration order cannot mint a new case). */
export function caseIdOf(rec: ManifestPointRecord): string {
  return `${rec.suite} > ${pointId(rec.names, rec.settings.strict, rec.settings.target, rec.settings.defaultNumber)}`
}

/** The canonical execution key: alphabetical fields so the string form is
 *  self-describing and stable. backend null (no registered toolchain) maps
 *  to the explicit token "none" — still a distinct execution identity. */
export function executionKeyOf(rec: ManifestPointRecord): string {
  const backend = rec.backend ?? "none"
  const strict = rec.settings.strict.join("+")
  return `backend=${backend}|defaultNumber=${rec.settings.defaultNumber}|observation=${rec.etalon.kind}|sourceHash=${rec.sourceHash}|strict=${strict}|target=${rec.settings.target}`
}

/** Canonical JSONL line: fixed field order — caseId first, executionKey
 *  before the etalon payload — so raw line ordering is meaningful. */
function canonicalLine(rec: ManifestPointRecord): string {
  return JSON.stringify({
    caseId: caseIdOf(rec),
    suite: rec.suite,
    names: rec.names,
    settings: { strict: rec.settings.strict, target: rec.settings.target, defaultNumber: rec.settings.defaultNumber },
    sourceHash: rec.sourceHash,
    backend: rec.backend,
    executionKey: executionKeyOf(rec),
    etalon: rec.etalon,
  })
}

/** Lines per in-memory sort chunk. Chunk-bounded memory on any input size. */
const CHUNK_LINES = 100_000

/** The registration-time sink (engine.test/test.skip route here in dry-run
 *  mode; contract() streams points through it). Raw chunks hit the disk as
 *  they fill; finalize() does the canonical sorting. */
export class ManifestWriter {
  private buffer: string[] = []
  private chunks: string[] = []
  private chunkSeq = 0
  private suites = new Set<string>()
  caseCount = 0
  plainTestCount = 0

  constructor(private workDir: string) {}

  point(rec: ManifestPointRecord): void {
    this.buffer.push(canonicalLine(rec))
    this.caseCount++
    this.suites.add(rec.suite)
    if (this.buffer.length >= CHUNK_LINES) this.flushChunk()
  }

  /** A plain test() registered in dry-run mode: it cannot join the manifest
   *  (no names/settings/etalon axes) — counted, never silently dropped. */
  plainTest(): void {
    this.plainTestCount++
  }

  private flushChunk(): void {
    if (this.buffer.length === 0) return
    const path = join(this.workDir, `chunk-${String(this.chunkSeq++).padStart(6, "0")}.jsonl`)
    writeFileSync(path, this.buffer.join("\n") + "\n", "utf8")
    this.chunks.push(path)
    this.buffer = []
  }

  /** Canonicalize: sort chunks by caseId → k-way merge with a neighbor
   *  duplicate check → re-sort by (executionKey, caseId) → merged final file
   *  with execution grouping (B3) → summary. Never holds more than one chunk
   *  of parsed records in memory. */
  async finalize(outPath: string): Promise<ManifestResult> {
    this.flushChunk()
    mkdirSync(dirname(outPath), { recursive: true })

    // Pass 1: duplicate caseIds. Sorting by caseId makes duplicates adjacent;
    // a neighbor compare catches them without an in-memory ID set.
    const byCase = this.chunks.map(c => sortChunkFile(c, l => JSON.parse(l).caseId, ".sorted"))
    let prevCaseId: string | null = null
    for await (const { key } of mergeSorted(byCase, l => JSON.parse(l).caseId)) {
      if (key === prevCaseId) {
        throw new Error(`duplicate caseId: "${key}" — the same points would register twice; check repeated contract() declarations with identical titles and axes`)
      }
      prevCaseId = key
    }

    // Pass 2: the final file, grouped by executionKey (B3) — records sharing
    // a key end up adjacent, caseId ordering inside the group.
    const byExec = this.chunks.map(c => sortChunkFile(c, execSortKey, ".exec"))
    writeFileSync(outPath, "", "utf8")
    const byObservation = new Map<string, number>()
    const byTarget = new Map<string, number>()
    let prevExec: string | null = null
    let executionCount = 0
    const batch: string[] = []
    for await (const { line } of mergeSorted(byExec, execSortKey)) {
      const rec = JSON.parse(line)
      if (rec.executionKey !== prevExec) { executionCount++; prevExec = rec.executionKey }
      bump(byObservation, keyField(rec.executionKey, "observation"))
      bump(byTarget, keyField(rec.executionKey, "target"))
      batch.push(line)
      if (batch.length >= 10_000) { appendFileSync(outPath, batch.join("\n") + "\n", "utf8"); batch.length = 0 }
    }
    if (batch.length > 0) appendFileSync(outPath, batch.join("\n") + "\n", "utf8")

    const summary: ManifestSummary = {
      generator: "@tsclang/test-engine manifest",
      manifestVersion: 1,
      caseCount: this.caseCount,
      executionCount,
      suiteCount: this.suites.size,
      plainTestCount: this.plainTestCount,
      byObservation: canonicalCounts(byObservation),
      byTarget: canonicalCounts(byTarget),
    }
    const summaryPath = summaryPathOf(outPath)
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8")
    return { path: outPath, summaryPath, summary }
  }
}

/** Sort key for the final pass: executionKey, then caseId (unique after the
 *  duplicate check, so the composite is a total order). */
function execSortKey(line: string): string {
  const rec = JSON.parse(line)
  return `${rec.executionKey} ${rec.caseId}`
}

/** "<base>.jsonl" → "<base>.summary.json" (anything else: append). */
function summaryPathOf(outPath: string): string {
  return outPath.replace(/\.jsonl$/, "") + ".summary.json"
}

function bump(m: Map<string, number>, k: string): void {
  m.set(k, (m.get(k) ?? 0) + 1)
}

/** Extract "<field>=<value>" from a canonical executionKey string. */
function keyField(executionKey: string, field: string): string {
  const m = executionKey.match(new RegExp(`(?:^|\\|)${field}=([^|]*)`))
  return m ? m[1] : ""
}

/** Counters as a canonically sorted plain object (stable JSON output). */
function canonicalCounts(m: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of [...m.keys()].sort()) out[k] = m.get(k)!
  return out
}

/** Read one raw chunk file, sort its lines by keyOf, write the sorted file.
 *  Chunk-bounded: the raw chunks are already ≤ CHUNK_LINES records. */
function sortChunkFile(chunkPath: string, keyOf: (line: string) => string, suffix: string): string {
  const lines = readFileSync(chunkPath, "utf8").split("\n").filter(l => l.length > 0)
  const keyed = lines.map(l => ({ l, k: keyOf(l) }))
  keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.l < b.l ? -1 : 1))
  const out = chunkPath + suffix
  writeFileSync(out, keyed.map(e => e.l).join("\n") + "\n", "utf8")
  return out
}

interface MergeHead {
  line: string
  key: string
  it: AsyncGenerator<string, void, unknown>
}

/** Stream the lines of a file, skipping blanks. */
async function* linesOf(path: string): AsyncGenerator<string> {
  const rl = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity })
  try {
    for await (const line of rl) if (line.length > 0) yield line
  } finally {
    rl.close()
  }
}

/** k-way merge of sorted chunk files by keyOf (full-line compare as the tie
 *  break, keeping the merge deterministic). Yields {line, key} so consumers
 *  reuse the parsed key instead of re-parsing. */
async function* mergeSorted(paths: string[], keyOf: (line: string) => string): AsyncGenerator<{ line: string; key: string }> {
  const heads: MergeHead[] = []
  for (const p of paths) {
    const it = linesOf(p)
    const first = await it.next()
    if (!first.done) heads.push({ line: first.value, key: keyOf(first.value), it })
  }
  while (heads.length > 0) {
    let min = 0
    for (let i = 1; i < heads.length; i++) {
      const a = heads[i], b = heads[min]
      if (a.key < b.key || (a.key === b.key && a.line < b.line)) min = i
    }
    const h = heads[min]
    yield { line: h.line, key: h.key }
    const next = await h.it.next()
    if (next.done) {
      heads.splice(min, 1)
    } else {
      h.line = next.value
      h.key = keyOf(next.value)
    }
  }
}

/** Run one dry-run: register the suites with a manifest sink (engine state
 *  swap, the global tree untouched — same isolation runSuite() provides),
 *  then canonicalize and write the manifest + summary. Zero execution: no
 *  compilation, no toolchain probes, no availability checks. */
export async function generateManifest(
  register: () => void | Promise<void>,
  opts: { outPath: string },
): Promise<ManifestResult> {
  if (!opts?.outPath) {
    throw new Error("generateManifest(): outPath is required — the manifest is a file artifact")
  }
  const workDir = mkdtempSync(join(tmpdir(), "tsclang-manifest-"))
  try {
    const writer = new ManifestWriter(workDir)
    await runDrySuite(register, writer)
    if (writer.caseCount === 0) {
      throw new Error(
        `no contract points generated — dry-run streams contract() declarations only ` +
        `(${writer.plainTestCount} plain test(s) registered outside the manifest); an empty manifest would be a silent green`)
    }
    return await writer.finalize(opts.outPath)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
