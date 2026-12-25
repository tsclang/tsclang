import { describe, test, expect } from '../../../../test-engine/src/engine.ts';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  ALL_CELLS,
  ARRAY_CELLS,
  ARRAY_NA,
  ARRAY_OPS,
  ARRAY_RECEIVERS,
  BORROW_ARG_CELLS,
  BORROW_ARG_NA,
  BORROW_ARG_PARAMS,
  BORROW_ARG_SOURCES,
  BORROW_AWAIT_CELLS,
  BORROW_AWAIT_FORMS,
  BORROW_AWAIT_KINDS,
  BORROW_LOCAL_CELLS,
  BORROW_LOCAL_KINDS,
  BORROW_LOCAL_NA,
  BORROW_LOCAL_SOURCES,
  BORROW_PRIM_CELLS,
  BORROW_PRIM_KINDS,
  BORROW_PRIM_POSITIONS,
  BORROW_QUAR_ACTS,
  BORROW_QUAR_CELLS,
  BORROW_QUAR_RETS,
  BORROW_RETURN_CELLS,
  BORROW_RETURN_RETS,
  BORROW_RETURN_SOURCES,
  ARC_ASSIGN_CELLS,
  ARC_ASSIGN_FORMS,
  ARC_ASSIGN_NA,
  ARC_ASSIGN_RHS,
  ARC_DEATH_CELLS,
  ARC_DEATH_SLOTS,
  ARC_ESCAPE_CELLS,
  ARC_ESCAPE_RETS,
  ARC_FIELD_ACTS,
  ARC_FIELD_CELLS,
  ARC_REJECT_CELLS,
  ARC_REJECT_WHAT,
  CLONE_ESCAPE_CELLS,
  CLONE_ESCAPE_VIAS,
  CLONE_FORM_CELLS,
  CLONE_FORM_ENTRIES,
  CLONE_FORM_TARGETS,
  CLONE_GATE_CELLS,
  CLONE_GATE_ENTRIES,
  CLONE_GATE_TARGETS,
  CLONE_PAYLOAD_CELLS,
  CLONE_PAYLOAD_WHATS,
  WEAK_FLOW_ACTS,
  WEAK_FLOW_CELLS,
  DEATH_CELLS,
  ERROR_EXIT_CELLS,
  MOVE_CELLS,
  MOVE_NA,
  MOVE_POSITIONS,
  MOVE_SOURCES,
  THROW_SITE_CELLS,
  OWNERSHIP_DOMAINS,
  expectedKindOf,
} from '../../matrices/ownership.ts';
import { COVERAGE_MAP } from '../../matrices/coverage-map.ts';
// Guard suite for the ownership coverage matrices (#429 stage B).
// Guards structure and map honesty only — compiler behavior is pinned by the
// corpus cases the map points at. Precedent: test-engine matrix.test.ts.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CASES = path.join(HERE, '..', '..', 'cases');

describe('ownership matrices: structure', () => {
  test('cell lists are sorted and duplicate-free', () => {
    const sorted = [...ALL_CELLS].sort();
    expect(sorted.join('\n')).toBe(ALL_CELLS.join('\n'));
    expect(new Set(ALL_CELLS).size).toBe(ALL_CELLS.length);
  });

  test('every cell belongs to a declared domain', () => {
    for (const cell of ALL_CELLS) {
      expect(OWNERSHIP_DOMAINS).toContain(cell.split(':')[0]);
    }
  });

  test('array N/A entries are real product members with a reason', () => {
    const product: string[] = [];
    for (const recv of ARRAY_RECEIVERS) {
      for (const op of ARRAY_OPS) product.push(`array-store:recv=${recv};op=${op}`);
    }
    for (const [cell, reason] of Object.entries(ARRAY_NA)) {
      expect(product).toContain(cell);
      expect(reason ?? '').toBeTruthy();
      expect(ARRAY_CELLS).not.toContain(cell);
    }
  });

  test('death product = sources x forms + bad-forms', () => {
    expect(DEATH_CELLS.length).toBe(3 * 6 + 4);
  });

  // #445: the product is asymmetric — 14 shared exits x 2 contexts plus the
  // async-only group-divert (Promise.all fail-fast; no sync analogue).
  test('error-exit product = contexts x exits + async-only group-divert', () => {
    expect(ERROR_EXIT_CELLS.length).toBe(2 * 14 + 1);
  });

  // #447 E1: the throw-site product is asymmetric by design — blocked sites
  // (async in-if/in-loop #449/#450) define their cell only when the covering
  // case can land (stage C rule); nested-try cells landed with #448.
  test('throw-site product = sync sites + async sites', () => {
    expect(THROW_SITE_CELLS.length).toBe(4 + 2);
  });

  // #447 E2: the move product is sources x positions minus bug-blocked cells
  // (#451 ref escapes, #453 spurious E003) — the blockers landed, their cells
  // shipped with covering cases, and the NA table emptied (stage C rule).
  test('move product = sources x positions minus bug-blocked cells', () => {
    expect(MOVE_CELLS.length).toBe(MOVE_SOURCES.length * MOVE_POSITIONS.length - Object.keys(MOVE_NA).length);
    expect(Object.keys(MOVE_NA).length).toBe(0);
  });

  test('move N/A entries are real product members with a reason', () => {
    const product: string[] = [];
    for (const src of MOVE_SOURCES) {
      for (const pos of MOVE_POSITIONS) product.push(`move:src=${src};pos=${pos}`);
    }
    for (const [cell, reason] of Object.entries(MOVE_NA)) {
      expect(product).toContain(cell);
      expect(reason ?? '').toBeTruthy();
      expect(MOVE_CELLS).not.toContain(cell);
    }
  });

  // #447 E3a: the borrow-arg product is the spec's 5x4 compatibility table
  // minus #455-blocked cells — #455 landed (E015 instead of invalid C), the
  // NA table emptied.
  test('borrow-arg product = sources x params minus bug-blocked cells', () => {
    expect(BORROW_ARG_CELLS.length).toBe(BORROW_ARG_SOURCES.length * BORROW_ARG_PARAMS.length - Object.keys(BORROW_ARG_NA).length);
    expect(Object.keys(BORROW_ARG_NA).length).toBe(0);
  });

  test('borrow-arg N/A entries are real product members with a reason', () => {
    const product: string[] = [];
    for (const src of BORROW_ARG_SOURCES) {
      for (const param of BORROW_ARG_PARAMS) product.push(`borrow-arg:src=${src};param=${param}`);
    }
    for (const [cell, reason] of Object.entries(BORROW_ARG_NA)) {
      expect(product).toContain(cell);
      expect(reason ?? '').toBeTruthy();
      expect(BORROW_ARG_CELLS).not.toContain(cell);
    }
  });

  // #447 E3a: Ref/Mut of a standalone primitive is E128 in every position —
  // a full product, nothing blocked.
  test('borrow-prim product = positions x kinds', () => {
    expect(BORROW_PRIM_CELLS.length).toBe(BORROW_PRIM_POSITIONS.length * BORROW_PRIM_KINDS.length);
  });

  // #447 E3b: local-source borrows — 2x5 product minus the #456-blocked
  // cell; #456 landed (E014 instead of a silent compile), the NA table emptied.
  test('borrow-local product = kinds x sources minus bug-blocked cells', () => {
    expect(BORROW_LOCAL_CELLS.length).toBe(BORROW_LOCAL_KINDS.length * BORROW_LOCAL_SOURCES.length - Object.keys(BORROW_LOCAL_NA).length);
    expect(Object.keys(BORROW_LOCAL_NA).length).toBe(0);
  });

  test('borrow-local N/A entries are real product members with a reason', () => {
    const product: string[] = [];
    for (const kind of BORROW_LOCAL_KINDS) {
      for (const from of BORROW_LOCAL_SOURCES) product.push(`borrow-local:kind=${kind};from=${from}`);
    }
    for (const [cell, reason] of Object.entries(BORROW_LOCAL_NA)) {
      expect(product).toContain(cell);
      expect(reason ?? '').toBeTruthy();
      expect(BORROW_LOCAL_CELLS).not.toContain(cell);
    }
  });

  // #447 E3b: full products, nothing blocked — escapes, quarantine and
  // await axes have no bug-blocked cells.
  test('borrow-return product = rets x sources', () => {
    expect(BORROW_RETURN_CELLS.length).toBe(BORROW_RETURN_RETS.length * BORROW_RETURN_SOURCES.length);
  });

  test('borrow-quarantine product = rets x acts', () => {
    expect(BORROW_QUAR_CELLS.length).toBe(BORROW_QUAR_RETS.length * BORROW_QUAR_ACTS.length);
  });

  test('borrow-await product = kinds x forms', () => {
    expect(BORROW_AWAIT_CELLS.length).toBe(BORROW_AWAIT_KINDS.length * BORROW_AWAIT_FORMS.length);
  });

  // #447 E4: arc/weak axes. The arc-assign product is rhs x form minus the
  // #457-blocked reassign half; #457 landed (drop-old + retain/transfer/
  // borrow by RHS), the NA table emptied. The other five axes are flat
  // scenario lists, nothing blocked.
  test('arc-assign product = rhs x form minus bug-blocked cells', () => {
    expect(ARC_ASSIGN_CELLS.length).toBe(ARC_ASSIGN_RHS.length * ARC_ASSIGN_FORMS.length - Object.keys(ARC_ASSIGN_NA).length);
    expect(Object.keys(ARC_ASSIGN_NA).length).toBe(0);
  });

  test('arc-assign N/A entries are real product members with a reason', () => {
    const product: string[] = [];
    for (const rhs of ARC_ASSIGN_RHS) {
      for (const form of ARC_ASSIGN_FORMS) product.push(`arc-assign:rhs=${rhs};form=${form}`);
    }
    for (const [cell, reason] of Object.entries(ARC_ASSIGN_NA)) {
      expect(product).toContain(cell);
      expect(reason ?? '').toBeTruthy();
      expect(ARC_ASSIGN_CELLS).not.toContain(cell);
    }
  });

  test('arc-field / arc-death / weak-flow / arc-reject / arc-escape are flat axes', () => {
    expect(ARC_FIELD_CELLS.length).toBe(ARC_FIELD_ACTS.length);
    expect(ARC_DEATH_CELLS.length).toBe(ARC_DEATH_SLOTS.length);
    expect(WEAK_FLOW_CELLS.length).toBe(WEAK_FLOW_ACTS.length);
    expect(ARC_REJECT_CELLS.length).toBe(ARC_REJECT_WHAT.length);
    expect(ARC_ESCAPE_CELLS.length).toBe(ARC_ESCAPE_RETS.length);
  });

  // #447 E5: clone axes. form is target x entry (two syntaxes, one deep-copy
  // semantics); gate is target x entry over every refusal combination (E025);
  // payload and escape are flat scenario lists. Nothing blocked.
  test('clone-form product = targets x entries', () => {
    expect(CLONE_FORM_CELLS.length).toBe(CLONE_FORM_TARGETS.length * CLONE_FORM_ENTRIES.length);
  });

  test('clone-gate product = targets x entries (all E025)', () => {
    expect(CLONE_GATE_CELLS.length).toBe(CLONE_GATE_TARGETS.length * CLONE_GATE_ENTRIES.length);
  });

  test('clone-payload / clone-escape are flat axes', () => {
    expect(CLONE_PAYLOAD_CELLS.length).toBe(CLONE_PAYLOAD_WHATS.length);
    expect(CLONE_ESCAPE_CELLS.length).toBe(CLONE_ESCAPE_VIAS.length);
  });

  test('expectedKindOf classifies every cell', () => {
    const kinds = new Set(ALL_CELLS.map((c) => expectedKindOf(c)));
    expect([...kinds].sort().join(',')).toBe('error,ok');
  });
});

describe('ownership coverage map: honesty', () => {
  test('every mapped dir exists on disk', () => {
    const missing: string[] = [];
    for (const dir of Object.keys(COVERAGE_MAP)) {
      if (!existsSync(path.join(CASES, dir.replaceAll('\\', '/')))) missing.push(dir);
    }
    expect(missing.join(', ')).toBe('');
  });

  test('every mapped cell is a defined cell', () => {
    const defined = new Set(ALL_CELLS);
    const bogus: string[] = [];
    for (const [dir, entry] of Object.entries(COVERAGE_MAP)) {
      for (const cell of entry.cells) {
        if (!defined.has(cell)) bogus.push(`${cell} (${dir})`);
      }
    }
    expect(bogus.join(', ')).toBe('');
  });

  test('case kind matches the cell contract', () => {
    const mismatches: string[] = [];
    for (const [dir, entry] of Object.entries(COVERAGE_MAP)) {
      const isErr = existsSync(path.join(CASES, dir, 'expected.error'));
      const hasC = existsSync(path.join(CASES, dir, 'expected.c'));
      const kind = isErr ? 'error' : hasC ? 'ok' : 'absent';
      for (const cell of entry.cells) {
        if (kind !== 'absent' && kind !== expectedKindOf(cell)) {
          mismatches.push(`${dir} is '${kind}' but ${cell} wants '${expectedKindOf(cell)}'`);
        }
      }
    }
    expect(mismatches.join(', ')).toBe('');
  });

  test('no case dir is mapped twice', () => {
    const keys = Object.keys(COVERAGE_MAP);
    expect(new Set(keys).size).toBe(keys.length); // trivially true for a Record; guards future list forms
  });
});

// Stage C gate (#429): every defined cell is covered. The axis-value rule
// (04-invariants.md) requires the covering case in the same commit that adds
// a cell to ownership.ts — this makes the rule mechanical, mirroring
// matrix-audit.ts's exit-1-on-debt in the engine suite.
describe('ownership coverage: stage C gate', () => {
  test('every defined cell is covered by a mapped case', () => {
    const covered = new Set<string>();
    for (const entry of Object.values(COVERAGE_MAP)) {
      for (const cell of entry.cells) covered.add(cell);
    }
    const debt = ALL_CELLS.filter((c) => !covered.has(c));
    expect(debt.join('\n')).toBe('');
  });
});
