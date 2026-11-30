// Fixture: a suite with a TOP-LEVEL contract() declaration — the --manifest
// e2e input. Lives under fixtures/ so plain discovery (self-test runs) never
// executes it; the manifest e2e points the CLI at this directory explicitly.
// compile-kind etalon keeps the fixture toolchain-free: dry-run executes
// nothing, and the plain-run path is never taken for this fixture.
import { sets, settings, contract } from "@tsclang/test-engine"

const suite = sets(
  { a: ["x", "y"], b: ["p", "q"] },
  settings({ strict: [[], ["safe-math"]], target: ["desktop"], defaultNumber: ["i32"] }),
)

contract(suite, {
  title: "ct",
  render: n => `// fixture source ${n.a}-${n.b}`,
  etalon: () => ({ kind: "compile" }),
})
