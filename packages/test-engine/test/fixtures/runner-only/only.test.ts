// Fixture for the CLI guard: test.only inside the discovered tree must fail
// the CLI run (H5, #309) — selection belongs to -t filters, not source edits.
import { test } from "../../../src/engine.ts"

test.only("only fixture — the CLI runner must reject this", () => {
  // body is irrelevant; the .only itself is the failure
})
