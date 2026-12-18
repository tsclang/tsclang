// Book coverage: packages/spec/book/01-lexing/01.1-tokens/01.1.1-what-are-tokens.md
// Theses under test (chapter line refs):
//   :11-18  the token table — `let x: i32 = 42` is 6 tokens with positions
//   :24-29  format errors surface before structure parsing (unterminated string)
//   :33-39  Token(type, value, line, col) — type/value/position triple
//   :49     lex(src, filename) → Token[]; the last token is always EOF
// Reality note (#257): keywords stay IDENT tokens; keyword-ness is a KEYWORDS
// set flag. The table's "IDENT (keyword)" row mirrors this. i32 is NOT a
// keyword.

import { describe, test, expect } from "@tsclang/test-engine"
import { lex, KEYWORDS } from "@tsclang/compiler"

describe("01-lexing/book — 01.1.1 что такое токен", () => {
  // :11-18 — the 6-token table for `let x: i32 = 42` (no semicolon)
  test("01.1.1 таблица: let x: i32 = 42 → 6 токенов, значения и порядок", () => {
    const toks = lex("let x: i32 = 42")
    expect(toks.length).toBe(7) // 6 table tokens + EOF
    expect(toks.slice(0, 6).map((t) => t.value).join(" ")).toBe("let x : i32 = 42")
    expect(toks.slice(0, 6).map((t) => t.type).join(" ")).toBe("IDENT IDENT : IDENT = NUMBER")
  })

  // :13 — `let` is IDENT (keyword), `i32` is a plain IDENT (#257)
  test("01.1.1 классификация: let — IDENT (keyword), i32 — IDENT без флага", () => {
    expect(KEYWORDS.has("let")).toBe(true)
    expect(KEYWORDS.has("i32")).toBe(false)
  })

  // :11-18 — the position column of the table: 1:1, 1:5, 1:6, 1:8, 1:12, 1:14
  test("01.1.1 позиции line:col из таблицы", () => {
    const toks = lex("let x: i32 = 42")
    const pos = toks.slice(0, 6).map((t) => `${t.line}:${t.col}`)
    expect(pos.join(" ")).toBe("1:1 1:5 1:6 1:8 1:12 1:14")
  })

  // :33-41 — Token(type, value, line, col); example Token(NUMBER, "42", 3:14).
  // Token is not re-exported from @tsclang/compiler — assert the triple on a
  // live token from lex() instead (same constructor, same shape).
  test("01.1.1 токен несёт тройку type/value/позиция и toString", () => {
    const toks = lex("\n\nlet x: i32 = 42") // 42 lands on line 3, col 14
    const t = toks.find((tk) => tk.value === "42")!
    expect(t.type).toBe("NUMBER")
    expect(t.toString()).toBe('Token(NUMBER, "42", 3:14)')
  })

  // :49 — lex(src, filename) → tokens, the last one is always EOF
  test("01.1.1 последний токен — всегда EOF с пустым значением", () => {
    const toks = lex("42")
    expect(toks[toks.length - 1].type).toBe("EOF")
    expect(toks[toks.length - 1].value).toBe("")
    // filename is optional
    expect(() => lex("let x = 1")).not.toThrow()
  })

  // :28 — unterminated string is caught before structure parsing
  test("01.1.1 незакрытая строка ловится лексером (до парсера)", () => {
    expect(() => lex('"hello')).toThrow(Error, "Unterminated string")
  })
})
