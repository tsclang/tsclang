// Runner fixture: a discovered *.test.ts module that registers no tests.
// main() must treat "imported but registered nothing" as an error — the
// registered-but-never-executed guard's discovery-side twin (#309).
export const nothing = true
