// Incremental compilation cache key units (#249).
// The key must pin the compiler version: entries written by an older tsclang
// must not be reused after an upgrade. Version propagates transitively via
// depKeys (a parent key embeds its dependencies' keys).

import { describe, expect, test } from "@tsclang/test-engine"
import { COMPILER_VERSION, _cacheKey } from "../../../../../compiler/src/compiler/compile.js"

describe("13-build/cache — compilation cache key (#249)", () => {
  test("COMPILER_VERSION резолвится из package.json как semver", async () => {
    expect(COMPILER_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })

  test("детерминизм: одинаковые входы — одинаковый ключ", async () => {
    const a = _cacheKey("let x = 1", "m_", [["dep", "abc"]], "1.0.0")
    const b = _cacheKey("let x = 1", "m_", [["dep", "abc"]], "1.0.0")
    expect(a).toBe(b)
  })

  test("смена версии компилятора меняет ключ (#249)", async () => {
    const v1 = _cacheKey("let x = 1", "m_", [], "1.0.0")
    const v2 = _cacheKey("let x = 1", "m_", [], "2.0.0")
    expect(v1).not.toBe(v2)
  })

  test("версия участвует по умолчанию: без явного аргумента ключ зависит от COMPILER_VERSION", async () => {
    const def = _cacheKey("let x = 1", "m_", [])
    const pinned = _cacheKey("let x = 1", "m_", [], COMPILER_VERSION)
    const other = _cacheKey("let x = 1", "m_", [], "0.0.0-not-a-real-version")
    expect(def).toBe(pinned)
    expect(def).not.toBe(other)
  })

  test("транзитивность: смена версии зависимости меняет ключ родителя", async () => {
    const childV1 = _cacheKey("export function f() {}", "dep_", [], "1.0.0")
    const childV2 = _cacheKey("export function f() {}", "dep_", [], "2.0.0")
    const parent1 = _cacheKey('import { f } from "dep"', "main_", [["dep", childV1]])
    const parent2 = _cacheKey('import { f } from "dep"', "main_", [["dep", childV2]])
    expect(parent1).not.toBe(parent2)
  })

  test("исходник и префикс по-прежнему участвуют в ключе", async () => {
    const base = _cacheKey("let x = 1", "m_", [], "1.0.0")
    expect(_cacheKey("let x = 2", "m_", [], "1.0.0")).not.toBe(base)
    expect(_cacheKey("let x = 1", "other_", [], "1.0.0")).not.toBe(base)
  })
})
