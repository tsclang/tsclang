// Self-test: settings layer (CONTRACT §3.10, #309) — sets()/settings()/
// contract(), validation against @tsclang/shared dictionaries, canonical
// point IDs, zone separation (render sees ONLY names, etalon sees everything).
// Audit fixes covered here: B1 (target→backend honesty), availability cache,
// M12 (canonical axis values), H3 (defaultNumber required), H1 (compile kind).
// Imported from the PUBLIC package entries — the re-export is part of the
// contract (audit B2): the canonical suite import must actually work. The
// settings trio comes from the './settings' subpath (#341), mirroring how
// operand-matrix.test.ts pins './matrix'.
import { describe, test, expect, runSuite, run, getDefaultCompiler, backendForTarget, backendAvailable } from "@tsclang/test-engine"
import { sets, settings, contract } from "@tsclang/test-engine/settings"
import type { ContractPoint, EtalonResult } from "@tsclang/test-engine"

describe("settings() — reserved axes validated against shared dictionaries", () => {
  test("defaults: strict [[]], target [desktop]; defaultNumber has NO default (H3)", () => {
    const r = settings({ defaultNumber: ["i32"] })
    expect(JSON.stringify(r.strict)).toBe("[[]]")
    expect(r.target.join(",")).toBe("desktop")
  })

  test("missing defaultNumber is an error — the implicit [i32] silently overrides the platform profile (H3)", () => {
    let err = ""
    try { settings({} as any) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("defaultNumber")
    expect(err).toContain("i32")
  })

  test("unknown key is rejected (names live in sets(), not settings())", () => {
    let err = ""
    try { settings({ a: ["x"] } as any) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("a")
    expect(err).toContain("settings")
  })

  test("unknown strict rule is rejected", () => {
    let err = ""
    try { settings({ strict: [["safe-math"], ["no-such-rule"]], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("no-such-rule")
  })

  test("unknown target is rejected", () => {
    let err = ""
    try { settings({ target: ["desktop", "mainframe"], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("mainframe")
  })

  test("unknown defaultNumber is rejected", () => {
    let err = ""
    try { settings({ defaultNumber: ["i128"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("i128")
  })

  test("empty axis array is rejected", () => {
    let err = ""
    try { settings({ target: [], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("target")
  })
})

describe("settings() — canonical axis values (M12)", () => {
  test("strict rules are sorted inside a set — declaration order does not mint a new point ID", () => {
    const r = settings({ strict: [["no-lossy-cast", "safe-math"]], defaultNumber: ["i32"] })
    expect(r.strict[0].join("+")).toBe("no-lossy-cast+safe-math")
  })

  test("duplicate rule inside one strict set is rejected", () => {
    let err = ""
    try { settings({ strict: [["safe-math", "safe-math"]], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("safe-math")
    expect(err).toContain("duplicate")
  })

  test("duplicate canonical strict set is rejected — the same points would register twice", () => {
    let err = ""
    try { settings({ strict: [["safe-math"], ["no-lossy-cast"], ["safe-math"]], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("duplicate")
  })

  test("duplicate target value is rejected", () => {
    let err = ""
    try { settings({ target: ["desktop", "desktop"], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("desktop")
    expect(err).toContain("duplicate")
  })

  test("duplicate defaultNumber value is rejected", () => {
    let err = ""
    try { settings({ defaultNumber: ["i32", "i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("i32")
    expect(err).toContain("duplicate")
  })

  test("order-insensitive strict sets ARE still distinct points (sort ≠ merge)", () => {
    let err = ""
    try { settings({ strict: [["safe-math", "no-lossy-cast"], ["no-lossy-cast", "safe-math"]], defaultNumber: ["i32"] }) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("duplicate")
  })
})

describe("sets() — names axes", () => {
  test("empty names object is rejected", () => {
    let err = ""
    try { sets({}, settings({ defaultNumber: ["i32"] })) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("sets")
  })

  test("axis with an empty value list is rejected", () => {
    let err = ""
    try { sets({ a: ["x"], b: [] }, settings({ defaultNumber: ["i32"] })) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("b")
  })

  test("non-string axis value is rejected", () => {
    let err = ""
    try { sets({ a: ["x", 7 as any] }, settings({ defaultNumber: ["i32"] })) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("a")
  })

  test("duplicate axis value is rejected (M12) — the same point would register twice", () => {
    let err = ""
    try { sets({ a: ["x", "x"] }, settings({ defaultNumber: ["i32"] })) } catch (e) { err = e instanceof Error ? e.message : String(e) }
    expect(err).toContain("x")
    expect(err).toContain("duplicate")
  })
})

describe("backendForTarget — one lookup for the gate AND execution (B1)", () => {
  test("desktop resolves to the default compiler backend", () => {
    expect(backendForTarget("desktop")?.name ?? "").toBe(getDefaultCompiler())
  })

  test("avr resolves to the avr-gcc backend, not the desktop default", () => {
    expect(backendForTarget("avr")?.name ?? "").toBe("avr-gcc")
  })

  test("wasm32 resolves to the shared wasm backend", () => {
    expect(backendForTarget("wasm32")?.name ?? "").toBe("wasm")
  })

  test("targets with no registered backend are null — a deterministic gate, never a desktop fallback", () => {
    expect(String(backendForTarget("nes") === null)).toBe("true")
    expect(String(backendForTarget("arm") === null)).toBe("true")
    expect(String(backendForTarget("genesis") === null)).toBe("true")
  })

  test("an unknown target is null too — no silent desktop execution", () => {
    expect(String(backendForTarget("mainframe") === null)).toBe("true")
  })

  // The behavioral half of B1: an avr point must run through avr-gcc, not be
  // silently executed by desktop gcc. Skipped when no avr toolchain is present
  // (CI without avr-gcc); the lookup invariants above stay unconditional.
  const avrBackend = backendForTarget("avr")
  const avrReady = avrBackend !== null && backendAvailable(avrBackend)
  ;(avrReady ? test : test.skip)("run() executes an avr target through the avr toolchain — not desktop gcc (B1)", () => {
    expect(run("console.log(2 + 3)", { target: "avr" })).toBe("5")
  })
})

describe("availability cache — one toolchain probe per backend per process", () => {
  test("isAvailable() is called once, then cached by backend name", () => {
    let probes = 0
    const fake = { name: "fake-avail-cache", isAvailable: () => { probes++; return true } }
    expect(String(backendAvailable(fake as any))).toBe("true")
    expect(String(backendAvailable(fake as any))).toBe("true")
    expect(String(probes)).toBe("1")
  })

  test("a throwing probe counts as unavailable and is cached — availability never breaks a run", () => {
    let probes = 0
    const fake = { name: "fake-avail-throw", isAvailable: () => { probes++; throw new Error("boom") } }
    expect(String(backendAvailable(fake as any))).toBe("false")
    expect(String(backendAvailable(fake as any))).toBe("false")
    expect(String(probes)).toBe("1")
  })
})

describe("contract() — cartesian product, zones, canonical IDs", () => {
  const decl = () => sets(
    { a: ["x", "y"], b: ["p", "q"] },
    settings({ strict: [[], ["safe-math"]], target: ["desktop"], defaultNumber: ["i32"] }),
  )

  test("one test per point: names × strict × target × defaultNumber", async () => {
    const s = await runSuite(() => {
      contract(decl(), {
        title: "ct",
        render: () => "console.log(1)",
        etalon: () => ({ kind: "run", stdout: "1" }),
      })
    })
    expect(String(s.total)).toBe("8") // 2×2 names × 2 strict × 1 target × 1 defaultNumber
    expect(String(s.failed)).toBe("0")
  })

  test("render receives ONLY the names axes (no settings leak)", async () => {
    const keySets: string[] = []
    const combos: string[] = []
    await runSuite(() => {
      contract(decl(), {
        render: (n) => {
          keySets.push(Object.keys(n).join("|"))
          combos.push(`${n.a}/${n.b}`)
          return "console.log(1)"
        },
        etalon: () => ({ kind: "run", stdout: "1" }),
      })
    })
    expect(String(keySets.length)).toBe("8")
    // the key SET is identical for every point — render sees names only
    expect(keySets.every(k => k === "a|b")).toBe("true")
    // ...while the 2×2 name combinations all occur
    expect(String(new Set(combos).size)).toBe("4")
  })

  test("etalon receives names AND the full resolved settings", async () => {
    const seen: string[] = []
    await runSuite(() => {
      contract(decl(), {
        render: () => "console.log(1)",
        etalon: (p: ContractPoint) => {
          seen.push(`${p.names.a}/${p.names.b}/${p.settings.strict.join("+")}/${p.settings.target}/${p.settings.defaultNumber}`)
          return { kind: "run", stdout: "1" }
        },
      })
    })
    expect(String(seen.length)).toBe("8")
    expect(String(seen.includes("x/p//desktop/i32"))).toBe("true")
    expect(String(seen.includes("y/q/safe-math/desktop/i32"))).toBe("true")
  })

  test("canonical point ID: names block + settings block, stable order", async () => {
    const s = await runSuite(() => {
      contract(decl(), {
        title: "ct",
        render: () => "console.log(1)",
        etalon: () => ({ kind: "run", stdout: "1" }),
      })
    })
    const names = s.results.map(r => r.name)
    expect(String(names.includes("ct > a=x, b=p | strict=[], target=desktop, defaultNumber=i32"))).toBe("true")
    expect(String(names.includes("ct > a=y, b=q | strict=[safe-math], target=desktop, defaultNumber=i32"))).toBe("true")
  })

  test("run-kind point executes the real pipeline and compares stdout", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32"] }, settings({ defaultNumber: ["i32"] })),
        { render: () => "console.log(1 + 1)", etalon: (): EtalonResult => ({ kind: "run", stdout: "2" }) },
      )
    })
    expect(String(s.passed)).toBe("1")
  })

  test("a wrong etalon fails the point (etalon is really compared)", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32"] }, settings({ defaultNumber: ["i32"] })),
        { render: () => "console.log(1 + 1)", etalon: (): EtalonResult => ({ kind: "run", stdout: "3" }) },
      )
    })
    expect(String(s.failed)).toBe("1")
  })

  test("error-kind point expects a TscCompilationError with a fragment", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i8"] }, settings({ defaultNumber: ["i32"] })),
        {
          render: (n) => `let x: ${n.n} = 200`,
          etalon: (): EtalonResult => ({ kind: "error", fragment: "E101" }),
        },
      )
    })
    expect(String(s.passed)).toBe("1")
  })

  test("unrunnable target registers visible skips, not silent passes (CONTRACT §2.5)", async () => {
    // nes has no backend registered at all — deterministic on every machine
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32", "i64"] }, settings({ target: ["nes"], defaultNumber: ["i32"] })),
        { render: () => "console.log(1)", etalon: (): EtalonResult => ({ kind: "run", stdout: "1" }) },
      )
    })
    expect(String(s.total)).toBe("2")
    expect(String(s.skipped)).toBe("2")
    expect(String(s.failed)).toBe("0")
  })
})

describe("contract() — compile-kind etalon (H1)", () => {
  test("compile-kind point passes when the C builds under the target toolchain", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32"] }, settings({ defaultNumber: ["i32"] })),
        { render: () => "console.log(1 + 1)", etalon: (): EtalonResult => ({ kind: "compile" }) },
      )
    })
    expect(String(s.passed)).toBe("1")
    expect(String(s.skipped)).toBe("0")
  })

  test("compile-kind point fails when the tsc phase rejects the source", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i8"] }, settings({ defaultNumber: ["i32"] })),
        { render: (n) => `let x: ${n.n} = 200`, etalon: (): EtalonResult => ({ kind: "compile" }) },
      )
    })
    expect(String(s.failed)).toBe("1")
  })

  test("compile-kind on a target with no C toolchain registers a visible skip", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32"] }, settings({ target: ["nes"], defaultNumber: ["i32"] })),
        { render: () => "console.log(1)", etalon: (): EtalonResult => ({ kind: "compile" }) },
      )
    })
    expect(String(s.total)).toBe("1")
    expect(String(s.skipped)).toBe("1")
    expect(String(s.failed)).toBe("0")
  })

  test("branching the etalon by target inside ONE declaration is legal (approved style, 2026-11-27)", async () => {
    const s = await runSuite(() => {
      contract(
        sets({ n: ["i32"] }, settings({ target: ["desktop", "nes"], defaultNumber: ["i32"] })),
        {
          render: () => "console.log(7)",
          etalon: (p) => p.settings.target === "desktop"
            ? { kind: "run", stdout: "7" }
            : { kind: "compile" },
        },
      )
    })
    expect(String(s.passed)).toBe("1") // desktop run
    expect(String(s.skipped)).toBe("1") // nes: no toolchain at all
    expect(String(s.failed)).toBe("0")
  })
})
