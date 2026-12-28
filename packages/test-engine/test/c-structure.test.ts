// Self-test: extractCStructure — the structural C projection (#342, CONTRACT §3.9)
// The projection is what file snapshots store: top-level units (sorted, immune
// to emission reordering), ordered variable declarations (the "exact type"
// aspect), ordered call names (the "operation form / checked wrapper" aspect).
// Compiler temp names (_d_1, _anon_0) canonicalize to their shape class so an
// emission refactor does not flip snapshots without semantic changes.
import { describe, test, expect } from "../src/engine.ts"
import { extractCStructure } from "../src/compilers/utils.ts"

const HELLO = `#include "runtime.h"

typedef struct { int32_t x; } Point;

int main(void) {
    TSC_INIT();
    Point p = {0};
    tsc_out_i32(p.x);
    tsc_out_ch('\\n');
    return 0;
}
`

describe("extractCStructure — units", () => {
  test("include, typedef and function become sorted units", () => {
    const s = extractCStructure(HELLO)
    expect(JSON.stringify(s.units)).toBe(JSON.stringify([
      "func:main", "include:runtime.h", "typedef:Point",
    ]))
  })
  test("multi-line typedef and static tables are units; prototypes are not calls", () => {
    const s = extractCStructure(`typedef enum {
    Direction_North = 0,
    Direction_South = 1
} Direction;
static const char* Direction_names[] = { "North", "South" };
void tsc_out_str(const char *s);
int main(void) { tsc_out_str("x"); return 0; }
`)
    expect(JSON.stringify(s.units)).toBe(JSON.stringify([
      "func:main", "proto:tsc_out_str", "static:Direction_names", "typedef:Direction",
    ]))
    expect(JSON.stringify(s.calls)).toBe(JSON.stringify(["tsc_out_str"]))
  })
  test("empty C yields an empty structure", () => {
    const s = extractCStructure("")
    expect(JSON.stringify(s)).toBe(JSON.stringify({ units: [], decls: [], calls: [] }))
  })
})

describe("extractCStructure — decls (the declaration-type aspect)", () => {
  test("captures type and name of every variable declaration in order", () => {
    const s = extractCStructure(HELLO)
    expect(JSON.stringify(s.decls)).toBe(JSON.stringify(["Point p"]))
  })
  test("canonicalizes compiler temp names, never user names", () => {
    const s = extractCStructure(`typedef struct { double a; } _anon_0;
int main(void) {
    _anon_0 o = {0};
    int32_t _d_1 = 1;
    int32_t _lit_0[] = {1, 2, 3};
    for (size_t _p_i2 = 0; _p_i2 < 3; _p_i2++) { }
    Data *d = tsc_arc_alloc(sizeof(Data));
    return 0;
}
`)
    expect(JSON.stringify(s.decls)).toBe(JSON.stringify([
      "_anon_# o", "int32_t _d_#", "int32_t _lit_#[]", "size_t _p_i#", "Data *d",
    ]))
    expect(JSON.stringify(s.units)).toBe(JSON.stringify(["func:main", "typedef:_anon_#"]))
  })
  test("assignments to existing variables are not declarations", () => {
    const s = extractCStructure(`int main(void) {
    int32_t x = 1;
    x = 2;
    p.x = 3;
    return 0;
}
`)
    expect(JSON.stringify(s.decls)).toBe(JSON.stringify(["int32_t x"]))
  })
})

describe("extractCStructure — calls (the operation-form aspect)", () => {
  test("captures call names in order with repeats", () => {
    const s = extractCStructure(`int main(void) {
    tsc_out_str("[ ");
    tsc_out_i32(1);
    tsc_out_i32(2);
    tsc_out_str(" ]");
    return 0;
}
`)
    expect(JSON.stringify(s.calls)).toBe(JSON.stringify([
      "tsc_out_str", "tsc_out_i32", "tsc_out_i32", "tsc_out_str",
    ]))
  })
  test("string literals are never scanned for calls", () => {
    const s = extractCStructure(`int main(void) {
    tsc_out_str("tsc_out_bool(never)");
    tsc_out_ch('x');
    return 0;
}
`)
    expect(JSON.stringify(s.calls)).toBe(JSON.stringify(["tsc_out_str", "tsc_out_ch"]))
  })
  test("C keywords with parentheses are not calls", () => {
    const s = extractCStructure(`int main(void) {
    for (size_t i = 0; i < 3; i++) { }
    if (1) { }
    while (0) { }
    return 0;
}
`)
    expect(JSON.stringify(s.calls)).toBe(JSON.stringify([]))
  })
  test("checked/safe-math wrappers show up as call names", () => {
    const s = extractCStructure(`int main(void) {
    int32_t r = _tsc_add_i32(1, 2);
    int32_t r2 = tsc_checked_mul_i32(3, 4);
    return 0;
}
`)
    expect(JSON.stringify(s.calls)).toBe(JSON.stringify(["_tsc_add_i32", "tsc_checked_mul_i32"]))
  })
})
