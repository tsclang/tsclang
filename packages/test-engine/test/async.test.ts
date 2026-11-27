// Self-test: async test() callbacks — collect-then-run execution model
// Ref: #206 step 7 (bug 10a)
// describe/test only REGISTER; the runner (cli.ts main / runSuite) executes
// the tree sequentially, awaiting callbacks that return Promises.
// Hook failures become failed results
// instead of crashing the runner (beforeEach/afterEach throws were uncaught before).
import { describe, test, expect, before, beforeEach, after, afterEach, getResults } from "../src/engine.ts"

// --- Registration phase must not execute anything ---------------------------------
const early: string[] = []
describe("async — deferred execution", () => {
  test("sync body runs only at printSummary time", () => { early.push("ran") })
})
if (early.length !== 0) throw new Error("collect-then-run violated: test executed during registration")

// --- Async callbacks ---------------------------------------------------------------
describe("async — callbacks", () => {
  test("awaited value can be asserted", async () => {
    const v = await Promise.resolve(42)
    expect(String(v)).toBe("42")
  })
})

// --- Sequential execution: no interleaving between tests ---------------------------
const seq: string[] = []
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
describe("async — sequential", () => {
  test("slow first", async () => {
    await delay(30)
    seq.push("slow")
  })
  test("fast second", () => {
    seq.push("fast")
  })
})
test("async tests run strictly in order — fast does not overtake slow", () => {
  expect(seq.join(",")).toBe("slow,fast")
})

// --- Async hooks --------------------------------------------------------------------
const hookOrder: string[] = []
describe("async — hooks", () => {
  before(async () => { await delay(1); hookOrder.push("beforeAll") })
  beforeEach(async () => { await delay(1); hookOrder.push("beforeEach") })
  after(() => { hookOrder.push("afterAll") })
  test("body", async () => { await delay(1); hookOrder.push("t") })
})
test("async hooks fire in lifecycle order", () => {
  expect(hookOrder.join(",")).toBe("beforeAll,beforeEach,t,afterAll")
})

// --- Rejected promise is a failed result, not an unhandled rejection ----------------
// The deliberate failure is xfail-marked: it counts as xfailed, not red.
describe("async — rejection sandbox", () => {
  test("rejects after await", async () => {
    await Promise.resolve()
    throw new Error("async boom")
  }, { xfail: "#206" })
})
test("rejected promise → failed result with the error message", () => {
  const rs = getResults()
  const idx = rs.findIndex(r => r.name === "async — rejection sandbox > rejects after await")
  expect(String(idx >= 0)).toBe("true")
  expect(String(rs[idx].passed)).toBe("false")
  expect(rs[idx].error ?? "").toContain("async boom")
  expect(rs[idx].xfail ?? "").toBe("#206")
})

// --- Hook failures don't crash the runner -------------------------------------------
const beforeEachSeen: string[] = []
describe("failing beforeEach sandbox", () => {
  beforeEach(() => { throw new Error("per-test setup exploded") })
  test("victim", () => { beforeEachSeen.push("never") }, { xfail: "#206" })
})
test("failing beforeEach → failed result, callback skipped, runner alive", () => {
  const rs = getResults()
  const idx = rs.findIndex(r => r.name === "failing beforeEach sandbox > victim")
  expect(String(idx >= 0)).toBe("true")
  expect(String(rs[idx].passed)).toBe("false")
  expect(rs[idx].error ?? "").toContain("beforeEach failed")
  expect(beforeEachSeen.join(",")).toBe("")
})

const afterEachSeen: string[] = []
describe("failing afterEach sandbox", () => {
  afterEach(() => { throw new Error("teardown exploded") })
  // xfail on the test covers its whole lifecycle: the synthetic afterEach
  // failure inherits the marker and counts as xfailed, not red
  test("body", () => { afterEachSeen.push("ran") }, { xfail: "#206" })
})
test("failing afterEach → synthetic failed result, body still counted", () => {
  const rs = getResults()
  const idx = rs.findIndex(r => r.name === "failing afterEach sandbox > body > afterEach")
  expect(String(idx >= 0)).toBe("true")
  expect(String(rs[idx].passed)).toBe("false")
  expect(rs[idx].error ?? "").toContain("afterEach failed")
  expect(rs[idx].xfail ?? "").toBe("#206")
  expect(afterEachSeen.join(",")).toBe("ran")
})
