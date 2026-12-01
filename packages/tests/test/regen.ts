// regen.ts — regenerate expected.c for success cases after a codegen change.
// Usage: pnpm exec tsx test/regen.ts <filter...>
//   filters are case-insensitive path substrings, same semantics as runner.ts
//   (e.g. "14-stdlib/console" regenerates every case under that directory).
// Rewrites expected.c only when the generated C differs; prints a summary.
// Skips: error cases (expected.error), shell/json cases, cases without expected.c.
// compileTsc resolves to dist/ — run `pnpm build` first after compiler changes.
import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileTsc } from '@tsclang/compiler';
import { metaToOpts } from './lib/meta-opts.js';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '../../..');
const CASES = join(ROOT, 'packages/tests/test/cases');

async function walkDirs(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walkDirs(p, out);
    else if (e.name === 'input.tsc' && existsSync(join(dir, 'expected.c')) && !existsSync(join(dir, 'expected.error'))) out.push(dir);
  }
  return out;
}

const filters = process.argv.slice(2);
let dirs = await walkDirs(CASES);
dirs.sort();
if (filters.length > 0) {
  const needles = filters.map(f => f.toLowerCase());
  dirs = dirs.filter(d => {
    const norm = d.toLowerCase().replace(/\\/g, '/');
    return needles.some(n => norm.includes(n));
  });
}

let changed = 0, same = 0, failed = 0;
const failures = [];
for (const dir of dirs) {
  const input = join(dir, 'input.tsc');
  if (existsSync(join(dir, 'input.sh')) || existsSync(join(dir, 'input.json'))) continue;
  let result;
  try {
    result = compileTsc(input, metaToOpts(dir));
  } catch (e) {
    failed++;
    failures.push(`${relative(CASES, dir)}: ${e?.message?.split('\n')[0] ?? e}`);
    continue;
  }
  const prev = await readFile(join(dir, 'expected.c'), 'utf8');
  if (prev === result.c) { same++; continue; }
  await writeFile(join(dir, 'expected.c'), result.c);
  changed++;
}

console.log(`regen: ${changed} updated, ${same} unchanged, ${failed} failed (of ${dirs.length} candidates)`);
for (const f of failures) console.log(`  ✗ ${f}`);
if (failed > 0) process.exit(1);
