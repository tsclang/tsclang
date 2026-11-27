// Runner fixture: a genuinely failing test — main() must return exit code 1.
import { test } from "../../../src/engine.ts"

test("failing fixture", () => { throw new Error("boom fixture") })
