// Spec coverage: packages/spec/spec/04-ownership/04-primitives.md —
// Ref/Mut applied to standalone primitives is rejected with E128 (#292):
// primitives are copied, a borrow would target a soon-dead copy. The
// annotation itself resolves fine where a real slot is borrowed (array
// element, field of a complex value) — only binding-level borrows deny.
// Moved here from the book suite (#310): 00.1.4 has no Ref/Mut code, so the
// book suite must not carry this check.

import { describe, expect, test, run, TscCompilationError } from "@tsclang/test-engine"

describe('04-ownership/04-primitives — Ref/Mut на самостоятельных примитивах (E128, #292)', () => {
  test('Mut<T> над классом — мутация поля видна вызывающему', () => {
    const out = run(`
class Box { v: i32 = 1 }
function bump(b: Mut<Box>): void { b.v = b.v + 1 }
let b = new Box()
bump(b)
console.log(b.v)`)
    expect(out).toBe('2')
  })

  test('параметр Mut<i32> — error[E128]', () => {
    expect(() => run(`
function inc(x: Mut<i32>): void { x = x + 1 }`))
      .toThrow(TscCompilationError, 'E128')
  })

  test('параметр Ref<number> — error[E128]', () => {
    expect(() => run(`
function show(x: Ref<number>): void { console.log(x) }`))
      .toThrow(TscCompilationError, 'E128')
  })

  test('локальная Ref<i32> из идентификатора — error[E128]', () => {
    expect(() => run(`
let v: i32 = 1
const r: Ref<i32> = v`))
      .toThrow(TscCompilationError, 'E128')
  })

  test('явный захват замыкания Mut<number> — error[E128]', () => {
    // D5 syntax: a parameter list is required after the capture list
    // (06-closures.md:112) — `[a: Mut<number>](): number => a`
    expect(() => run(`
let a: number = 1
const f = [a: Mut<number>](): number => a
console.log(f())`))
      .toThrow(TscCompilationError, 'E128')
  })

  test('Ref<i32> из слота массива — легален (аннотация резолвится свободно)', () => {
    const out = run(`
const arr: i32[] = [7, 8, 9]
const r: Ref<i32> = arr[0]
console.log(r)`)
    expect(out).toBe('7')
  })
})
