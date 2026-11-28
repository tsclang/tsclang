import { describe, test, run, expect } from "../../../../../test-engine/src/engine.ts"

describe('02-syntax/02-variables — var-kinds', () => {
  describe('1.1. let — мутабельная переменная', () => {
    test('let — переприсвоение разрешено', () => {
      const result = run(`
        let x: i32 = 5
        x = 10
        console.log(x)
      `)
      expect(result).toBe('10')
    })

    test('let — можно вызывать mut методы', () => {
      const result = run(`
        class Foo {
          mut bar(): i32 { return 42 }
        }
        let f = new Foo()
        console.log(f.bar())
      `)
      expect(result).toBe('42')
    })

    test('let — можно передавать как Mut<T>', () => {
      // Mut over a borrowable value (class); standalone primitives are E128 (#292)
      const result = run(`
        class Box { v: i32 = 1 }
        function bump(b: Mut<Box>): void { b.v = b.v + 1 }
        let b = new Box()
        bump(b)
        console.log(b.v)
      `)
      expect(result).toBe('2')
    })
  })

  describe('1.2. const — иммутабельная переменная', () => {
    test('const — переприсвоение запрещено (compile error)', () => {
      expect(() => run(`
        const x: i32 = 5
        x = 10
      `)).toThrow()
    })

    test('const — нельзя вызывать mut методы (compile error)', () => {
      expect(() => run(`
        class Foo {
          mut bar(): i32 { return 42 }
        }
        const f = new Foo()
        f.bar()
      `)).toThrow()
    })

    test('const — нельзя передать как Mut<T> (compile error)', () => {
      // Mut<Box> keeps E128 out of the picture: the throw is the const-borrow
      // rule itself ([E013] cannot borrow a const binding as mutable, #292/#310)
      expect(() => run(`
        class Box { v: i32 = 1 }
        function takeMut(_b: Mut<Box>): void {}
        const b = new Box()
        takeMut(b)
      `)).toThrow()
    })
  })

  describe('1.3. var — синоним let', () => {
    test('var — работает как let (переприсвоение разрешено)', () => {
      const result = run(`
        var x: i32 = 5
        x = 10
        console.log(x)
      `)
      expect(result).toBe('10')
    })

    test('var — можно вызывать mut методы', () => {
      const result = run(`
        class Foo {
          mut bar(): i32 { return 42 }
        }
        var f = new Foo()
        console.log(f.bar())
      `)
      expect(result).toBe('42')
    })
  })
})
