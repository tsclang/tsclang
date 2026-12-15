// One-off helper: generate expected.c for test dirs given as args.
// Reads each dir's meta.json so meta-driven options (allocator, …) match
// what the runner compiles with.
import { compileTsc } from '@tsclang/compiler';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
for (const dir of process.argv.slice(2)) {
  let meta = {};
  try { meta = JSON.parse(readFileSync(resolve(dir, 'meta.json'), 'utf8')); } catch { /* no meta.json — defaults */ }
  const r = compileTsc(resolve(dir, 'input.tsc'), { target: 'desktop', ...(meta.allocator ? { allocator: meta.allocator } : {}) });
  if (!r.c) { console.error('NO C for', dir, r.errors?.[0]?.message); continue; }
  writeFileSync(resolve(dir, 'expected.c'), r.c);
  console.log('wrote', dir);
}
