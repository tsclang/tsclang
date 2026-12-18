// Ownership matrix audit (#429 stage B).
//
// Usage: pnpm exec tsx test/matrix-audit.ts [domain filters...]
//   e.g. pnpm exec tsx test/matrix-audit.ts array-store death
//
// Report mode (stage B): prints the debt list — defined cells not covered by
// any mapped case — plus rot checks. Exit code 0 either way; stage C (runner
// hard-fail per domain) will gate on this data.
//
// Rot checks (these are LOUD even in report mode):
//   - a mapped case dir is missing on disk (renamed/deleted case)
//   - a mapped cell is not a defined cell (typo / removed axis value)
//   - a case kind contradicts the cell contract ([E] cell needs an
//     expected.error case; ok-cell needs expected.c) — kind inference mirrors
//     runner.ts classifyTest.
//
// A debt row is not a failure: it is the priced backlog for stage D.

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ALL_CELLS, domainOf, expectedKindOf } from './matrices/ownership.ts';
import { COVERAGE_MAP } from './matrices/coverage-map.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, 'cases');

const filters = process.argv.slice(2).map((f) => f.toLowerCase());
const wantDomain = (cell: string) => filters.length === 0 || filters.includes(domainOf(cell));

function normalizeKey(k: string): string {
  return k.replaceAll('\\', '/');
}

function kindOf(caseDir: string): 'error' | 'ok' | 'absent' {
  const dir = path.join(CASES, normalizeKey(caseDir));
  if (!existsSync(dir)) return 'absent';
  if (existsSync(path.join(dir, 'expected.error'))) return 'error';
  if (existsSync(path.join(dir, 'expected.c'))) return 'ok';
  return 'absent'; // .sh-only and other kinds are not corpus cells (yet)
}

// --- rot: every mapped path exists, every mapped cell is defined ------------

const defined = new Set(ALL_CELLS);
const rot: string[] = [];

for (const [dir, entry] of Object.entries(COVERAGE_MAP)) {
  const kind = kindOf(dir);
  if (kind === 'absent' && !existsSync(path.join(CASES, normalizeKey(dir)))) {
    rot.push(`mapped case dir missing on disk: ${dir}`);
    continue;
  }
  for (const cell of entry.cells) {
    if (!defined.has(cell)) {
      rot.push(`mapped cell is not a defined cell: ${cell} (${dir})`);
      continue;
    }
    if (kind !== 'absent' && kind !== expectedKindOf(cell)) {
      rot.push(`kind mismatch: ${cell} wants '${expectedKindOf(cell)}' but ${dir} is '${kind}'`);
    }
  }
}

// --- debt: defined cells minus covered cells ---------------------------------

const covered = new Set<string>();
for (const entry of Object.values(COVERAGE_MAP)) {
  for (const cell of entry.cells) covered.add(cell);
}

const debt = ALL_CELLS.filter((c) => wantDomain(c) && !covered.has(c));

// --- report -------------------------------------------------------------------

const byDomain = new Map<string, string[]>();
for (const cell of debt) {
  const d = domainOf(cell);
  byDomain.set(d, [...(byDomain.get(d) ?? []), cell]);
}

const lines: string[] = [];
lines.push(`ownership matrix audit — ${ALL_CELLS.length} defined cells, ${covered.size} covered, ${debt.length} debt`);
lines.push('');

if (rot.length > 0) {
  lines.push(`ROT (${rot.length}) — map lies, fix the map or the case:`);
  for (const r of rot) lines.push(`  - ${r}`);
  lines.push('');
}

if (debt.length === 0) {
  lines.push('no debt — every defined cell is covered.');
} else {
  lines.push(`DEBT (${debt.length}) — defined but uncovered (stage D backlog):`);
  for (const [domain, cells] of byDomain) {
    lines.push(`  [${domain}] ${cells.length}`);
    for (const cell of cells) lines.push(`    - ${cell}`);
  }
}

const text = lines.join('\n');
console.log(text);

// Rot is a hard error even in report mode: the map must never lie.
// Debt is the report's whole point — exit 0 so CI/CLI keep running.
process.exit(rot.length > 0 ? 1 : 0);
