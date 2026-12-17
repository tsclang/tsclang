// Package import resolution through the manifest 'main' entry (#253).
// npm model: 'main' for a library is optional but allowed; when set it is
// authoritative — the resolver enters through it, and a broken 'main' is an
// explicit error instead of a silent fallback to index.tsc candidates.

import { describe, expect, test, after } from "@tsclang/test-engine"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs"
import { join } from "path"
import { tmpdir } from "os"
import { compileTsc } from "../../../../../compiler/src/compiler/compile.js"

const tmpDirs: string[] = []
function mkTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), `tsc-main-res-${tmpDirs.length}-`))
  tmpDirs.push(dir)
  return dir
}
after(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }) })

// A project importing "mylib" whose manifest points main at src/entry.tsc.
function makeProject(main: string, withIndexFallback: boolean): { dir: string; entry: string } {
  const dir = mkTmp()
  const pkgDir = join(dir, "tsc_packages", "mylib")
  mkdirSync(join(pkgDir, "src"), { recursive: true })
  writeFileSync(join(pkgDir, PACKAGE_FILE), JSON.stringify({
    name: "mylib", version: "1.0.0", type: "library", main,
  }))
  const entry = join(pkgDir, "src", "entry.tsc")
  writeFileSync(entry, 'export function greet(): string { return "hello" }\n')
  if (withIndexFallback) {
    writeFileSync(join(pkgDir, "index.tsc"), 'export function greet(): string { return "fallback" }\n')
  }
  writeFileSync(join(dir, "main.tsc"), 'import { greet } from "mylib"\ngreet()\n')
  return { dir, entry }
}

const PACKAGE_FILE = "tsc.package.json"

describe("13-build/imports — package import через main (#253)", () => {
  test("main указывает на существующий файл — импорт входит через него, не через index.tsc", async () => {
    const { dir, entry } = makeProject("src/entry.tsc", true)
    const result = compileTsc(join(dir, "main.tsc"), { noCache: true })
    expect((result._sourceFiles ?? []).join("\n")).toContain(entry)
    expect(result.c.length > 0).toBe(true)
  })

  test("сломанный main — явная ошибка, без тихого фолбэка на index.tsc (#253)", async () => {
    const { dir } = makeProject("src/missing.tsc", true)
    let caught: unknown = null
    try {
      compileTsc(join(dir, "main.tsc"), { noCache: true })
    } catch (e) {
      caught = e
    }
    const bag = caught as { isTscErrorBag?: boolean; message?: string } | null
    expect(caught !== null).toBe(true)
    expect(bag!.isTscErrorBag).toBe(true)
    expect(bag!.message ?? "").toContain("mylib")
    expect(bag!.message ?? "").toContain("src/missing.tsc")
  })

  test("main отсутствует — прежний фолбэк на index.tsc сохраняется", async () => {
    const dir = mkTmp()
    const pkgDir = join(dir, "tsc_packages", "mylib")
    mkdirSync(pkgDir, { recursive: true })
    writeFileSync(join(pkgDir, PACKAGE_FILE), JSON.stringify({
      name: "mylib", version: "1.0.0", type: "library",
    }))
    writeFileSync(join(pkgDir, "index.tsc"), 'export function greet(): string { return "fallback" }\n')
    writeFileSync(join(dir, "main.tsc"), 'import { greet } from "mylib"\ngreet()\n')
    const result = compileTsc(join(dir, "main.tsc"), { noCache: true })
    expect((result._sourceFiles ?? []).join("\n")).toContain(join(pkgDir, "index.tsc"))
  })
})
