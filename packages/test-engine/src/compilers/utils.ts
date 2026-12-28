import { spawnSync, type SpawnSyncReturns } from "child_process"
import { existsSync } from "fs"
import { join } from "path"

/** Default wall-clock budget for one C compilation. A hung compiler must
 *  surface as a failed compile, not a stuck test run. */
export const DEFAULT_COMPILE_TIMEOUT_MS = 30_000

/** libuv bundle dirs from the TSC_LIBUV env root for a target triple (#287).
 *  The root carries include/ + lib/<triple>/libuv.a (the cross-compiled
 *  static bundle layout). null when the env is unset or the layout misses the
 *  triple — callers treat null as "libuv unavailable" (skip, or a clear
 *  config error when the scheduler define demands it). */
export function libuvDirsForTriple(triple: string): { includeDir: string; libDir: string } | null {
  const root = process.env["TSC_LIBUV"]
  if (!root) return null
  const includeDir = join(root, "include")
  const libDir = join(root, "lib", triple)
  if (!existsSync(includeDir) || !existsSync(join(libDir, "libuv.a"))) return null
  return { includeDir, libDir }
}

export function isInPath(name: string): boolean {
  const cmd = process.platform === "win32" ? "where" : "which"
  const result = spawnSync(cmd, [name], { stdio: "pipe", shell: true })
  return result.status === 0
}

export function isInWsl(name: string): boolean {
  const result = spawnSync("wsl", ["which", name], { stdio: "pipe" })
  return result.status === 0
}

export function wslExec(cmd: string, args: string[], timeoutMs?: number): SpawnSyncReturns<Buffer> {
  return spawnSync("wsl", [cmd, ...args], { stdio: "pipe", timeout: timeoutMs })
}

export function findMsVC(): { vcvarsall: string; cl: string } | null {
  const vswherePaths = [
    join(process.env["ProgramFiles(x86)"] || "", "Microsoft Visual Studio", "Installer", "vswhere.exe"),
    join(process.env["ProgramFiles"] || "", "Microsoft Visual Studio", "Installer", "vswhere.exe"),
  ]

  for (const vswhere of vswherePaths) {
    if (existsSync(vswhere)) {
      const result = spawnSync(vswhere, ["-latest", "-property", "installationPath"], { stdio: "pipe", shell: true })
      if (result.status === 0) {
        const installPath = result.stdout.toString().trim()
        if (installPath) {
          const vcvarsall = join(installPath, "VC", "Auxiliary", "Build", "vcvarsall.bat")
          const cl = join(installPath, "VC", "Tools", "MSVC", "bin", "Hostx64", "x64", "cl.exe")
          if (existsSync(cl)) {
            return { vcvarsall, cl }
          }
        }
      }
    }
  }

  if (process.env["VCINSTALLDIR"]) {
    const cl = join(process.env["VCINSTALLDIR"], "bin", "Hostx64", "x64", "cl.exe")
    if (existsSync(cl)) {
      return { vcvarsall: "", cl }
    }
  }

  return null
}

export function getDefaultCompiler(): string {
  switch (process.platform) {
    case "win32":
      if (findMsVC()) return "msvc"
      if (isInPath("gcc")) return "gcc"
      if (isInPath("clang")) return "clang"
      throw new Error("No C compiler found on Windows. Install MSVC, MinGW, or Clang.")
    case "darwin":
      if (isInPath("clang")) return "clang"
      if (isInPath("gcc")) return "gcc"
      throw new Error("No C compiler found on macOS. Install Xcode Command Line Tools.")
    default:
      if (isInPath("gcc")) return "gcc"
      if (isInPath("clang")) return "clang"
      throw new Error("No C compiler found. Install gcc or clang.")
  }
}

export function normalizeC(s: string): string {
  return s
    .split("\n")
    .map(line => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

// === Structural C projection (#342, CONTRACT §3.9) ===
// File-mode snapshots store this projection instead of the full C text: the
// checked aspect, immune to non-semantic emission churn. A tolerant scanner
// over our own regular codegen output — NOT a C parser; anything it misses
// surfaces as a visible snapshot diff under TSC_SNAPSHOT_UPDATE review.

/** Shape of a file-mode snapshot entry: the checked aspects, not the text. */
export interface CStructure {
  /** Top-level units, sorted lexicographically (immune to emission
   *  reordering): include:<file>, typedef:<Name>, static:<name>,
   *  proto:<name>, func:<name>, global:<name>, hash:<directive>. */
  units: string[]
  /** Variable declarations inside function bodies, in order of appearance
   *  ("type name" / "type *name" / "type name[SIZE]") — the
   *  declaration-type aspect; order is semantic (shadowing). */
  decls: string[]
  /** Call names inside function bodies, in order of appearance, with
   *  repeats — the operation-form / checked-wrapper aspect. */
  calls: string[]
}

/** Canonicalize a compiler-generated temp name (_d_1, _anon_0, _p_i2) to its
 *  shape class by replacing digit runs with '#', so an emission refactor
 *  renumbering temps does not flip a snapshot. User names never match this
 *  shape in our codegen (a user identifier starting with '_' and containing
 *  digits is the documented false-positive corner). */
function canonTempName(name: string): string {
  return /^_/.test(name) && /\d/.test(name) ? name.replace(/\d+/g, "#") : name
}

/** Strip string and char literals (content incl. quotes) so brace counting
 *  and declaration/call scanning never look inside literals. */
function stripLiterals(line: string): string {
  return line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "")
}

/** One top-level segment of a C file: a declaration ending in ';' or '}' at
 *  brace depth 0, a whole function, or a preprocessor line. */
interface TopSegment { lines: string[] }

/** Split normalized C into top-level segments by tracking brace depth
 *  outside literals. A segment closes when depth returns to 0 and the line
 *  ends with ';', '}' or starts with '#'. */
function splitTopLevel(text: string): TopSegment[] {
  const segs: TopSegment[] = []
  let cur: string[] = []
  let depth = 0
  for (const line of text.split("\n")) {
    cur.push(line)
    const bare = stripLiterals(line)
    depth += (bare.match(/\{/g) ?? []).length - (bare.match(/\}/g) ?? []).length
    if (depth < 0) depth = 0
    const t = bare.trimEnd()
    if (depth === 0 && (t.endsWith(";") || t.endsWith("}") || t.startsWith("#"))) {
      segs.push({ lines: cur })
      cur = []
    }
  }
  if (cur.some(l => l.trim() !== "")) segs.push({ lines: cur })
  return segs
}

/** C keywords that must never read as a declaration type or a call name. */
const C_KEYWORDS = new Set([
  "if", "else", "for", "while", "switch", "case", "do", "return", "sizeof",
  "goto", "break", "continue", "typedef", "static", "const", "unsigned",
  "struct", "enum", "union",
])

/** A declaration inside a function body line: "TYPE [*]name[SIZE] =" or ";". */
const DECL_RE =
  /(?<![.\w>])(?:const\s+)?([A-Za-z_]\w*(?:\s+[A-Za-z_]\w*)*?)\s+(\*+)?\s*([A-Za-z_]\w*)(\s*\[\s*\w*\s*\])?\s*(?==|;)/g

/** Scan one body line for a variable declaration; append "type name". Both
 *  the type and the name canonicalize — an anonymous typedef (_anon_0) is a
 *  compiler temp just like a temp variable. */
function scanDecl(line: string, decls: string[]): void {
  DECL_RE.lastIndex = 0
  for (const m of line.matchAll(DECL_RE)) {
    const type = m[1]!.split(/\s+/)[0]!
    if (C_KEYWORDS.has(type)) continue
    const stars = m[2] ?? ""
    const name = m[3]!
    if (C_KEYWORDS.has(name)) continue
    decls.push(`${canonTempName(type)} ${stars}${canonTempName(name)}${m[4] ?? ""}`)
  }
}

/** Scan one body line for call names in order (not keywords, not literals). */
function scanCalls(line: string, calls: string[]): void {
  for (const m of line.matchAll(/([A-Za-z_]\w*)\s*\(/g)) {
    if (!C_KEYWORDS.has(m[1]!)) calls.push(m[1]!)
  }
}

/** Scan the body (after the first '{') of a function segment for decls/calls. */
function scanFunctionBody(lines: string[], decls: string[], calls: string[]): void {
  const bare = lines.map(stripLiterals).join("\n")
  const start = bare.indexOf("{")
  if (start < 0) return
  for (const line of bare.slice(start + 1).split("\n")) {
    scanDecl(line, decls)
    scanCalls(line, calls)
  }
}

/** Extract the structural projection of a C file: sorted top-level units,
 *  ordered function-body declarations and calls (CONTRACT §3.9). */
export function extractCStructure(c: string): CStructure {
  const units: string[] = []
  const decls: string[] = []
  const calls: string[] = []
  for (const seg of splitTopLevel(normalizeC(c))) {
    const bare = seg.lines.map(stripLiterals).join("\n").trim()
    if (bare === "") continue
    // Preprocessor lines classify from the RAW text — the include filename
    // lives inside a literal, which `bare` has stripped.
    const raw = seg.lines.join("\n").trim()
    if (raw.startsWith("#include")) {
      const m = raw.match(/#include\s*[<"]([^>"]+)[>"]/)
      units.push(m ? `include:${m[1]}` : "include:?")
      continue
    }
    if (raw.startsWith("#")) {
      units.push(`hash:${raw.replace(/\s+/g, " ")}`)
      continue
    }
    if (/^typedef\b/.test(bare)) {
      const m = bare.match(/([A-Za-z_]\w*)\s*;$/)
      units.push(m ? `typedef:${canonTempName(m[1]!)}` : "typedef:?")
      continue
    }
    const firstBrace = bare.indexOf("{")
    const beforeBrace = firstBrace >= 0 ? bare.slice(0, firstBrace) : bare
    if (firstBrace >= 0 && !beforeBrace.includes("=")) {
      // Function definition — the header up to '{' holds the name.
      const headers = beforeBrace.match(/[A-Za-z_]\w*\s*\(/g)
      const name = headers ? headers[headers.length - 1]!.replace(/\s*\($/, "") : "?"
      units.push(`func:${name}`)
      scanFunctionBody(seg.lines, decls, calls)
      continue
    }
    // No function body: a top-level declaration (possibly with an initializer).
    if (beforeBrace.includes("(") && firstBrace < 0) {
      const m = bare.match(/([A-Za-z_]\w*)\s*\(/)
      units.push(m ? `proto:${m[1]!}` : "proto:?")
      continue
    }
    const name = bare.match(/([A-Za-z_]\w*)\s*(?==|;|\[)/)?.[1] ?? "?"
    units.push(`${/^static\b/.test(bare) ? "static" : "global"}:${name}`)
  }
  units.sort()
  return { units, decls, calls }
}

export function toWslPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^([A-Z]):/i, (_, d) => `/mnt/${d.toLowerCase()}`)
}
