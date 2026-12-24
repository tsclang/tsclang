// Ownership coverage matrices (#429 stage B).
//
// Machine-readable axes for the ownership domain. Cell IDs are derived from
// these constants; coverage-map.ts maps corpus case dirs to cell IDs; the
// audit (ownership-audit.ts) reports defined-minus-covered as the debt list.
//
// Precedent: test-engine/src/matrix.ts (#223 value matrix) — `as const`
// arrays for literal-union typing, structure guarded by the spec suite
// packages/tests/test/spec/04-ownership/ownership-matrices.test.ts.
//
// Cell ID format: `<domain>:<axis>=<value>[;<axis>=<value>...]`
// A cell is COVERED when at least one mapped corpus case exists on disk with
// the kind the cell contract demands (see expectedKindOf). Anything else is
// DEBT — reported, not failed (report mode; stage C may hard-fail per domain).

// ---------------------------------------------------------------------------
// Domain: death — how an owning class value dies (source x form).
// Spec: 07-classes/07-classes-ownership.md "Allocation Strategy" (death
// matrix, #399 stage 4). Corpus suite: 14-stdlib/drop-matrix.
// `static` storage never dies ('static lifetime) — deliberately not an axis
// value; value classes die through the move rules, not through block death.

export const DEATH_SOURCES = ['heap', 'pool', 'arena'] as const;
export const DEATH_FORMS = [
  'explicit-drop', // drop(x) builtin — destructor always, memory per strategy
  'auto-scope',    // scope exit releases the owning slot exactly once
  'reassign',      // x = new X(...) kills the old value (drop-on-overwrite)
  'null-assign',   // x = null
  'move',          // b = a transfers the block; a becomes NULL / {0}
  'read-after',    // any read after a death point -> E002
] as const;

// Flat axis: drop forms that must not compile (E416), source-independent.
export const DEATH_BAD_FORMS = [
  'void-position',     // let b = drop(a) — drop is a statement
  'method-form',       // a.drop() / X.drop(a)
  'static-allocator',  // drop under allocator:"static"
  'non-owner-type',    // drop of a stack value / Arc / Ref
] as const;

// ---------------------------------------------------------------------------
// Domain: array-store — storage provenance vs mutation class.
// The #422 bug class: growth mutators realloc the data pointer, so the
// receiver must own its storage ("capacity > 0 => heap data").
// Spec: 08-collections/08-arrays-ownership.md (E426 block).

export const ARRAY_RECEIVERS = [
  'local',            // let/const local array — owning, capacity > 0
  'const',            // const binding: growth legality (TS parity) — unpinned
  'param',            // by-value array param = callee-owned local
  'field',            // obj.arr — payload freed by the owner's X_free cascade
  'global',           // module-scope slot, freed in the main/exit zone
  'static-bss',       // @static array: fixed BSS buffer, never grows (E426)
  'range-view',       // a[b..c]: data = src.data + start, capacity = 0 (E426)
  'promise-all-slot', // await Promise.all slot: state-machine field (E426)
  'fresh-result',     // named binding of an owner-producing call result
  'slice-copy',       // .slice() method: owned deep copy — growable
  'fixed-n',          // T[N]: compile-time size, growth forbidden
] as const;

export const ARRAY_OPS = [
  'growth-push',    // push(...) family incl. spread (#415)
  'growth-append',  // a[a.length] = v append idiom
  'growth-other',   // unshift / splice-with-insert / resize / reallocate
  'write-existing', // a[i] = v within length (checked write, #404)
] as const;

export type ArrayCell =
  `array-store:recv=${(typeof ARRAY_RECEIVERS)[number]};op=${(typeof ARRAY_OPS)[number]}`;

// Cells that do not exist by construction. Every entry must carry a reason;
// the guard test rejects N/A entries that are not part of the product.
export const ARRAY_NA: Partial<Record<ArrayCell, string>> = {
  'array-store:recv=fresh-result;op=write-existing':
    'a call result has no mutable lvalue slot to write through',
};

// ---------------------------------------------------------------------------
// Domain: error-exit — error-path slot ownership across early exits
// (context x exit). Spec: 09-errors/09-cleanup.md (sync), 10-async/
// 10-async-ownership.md (async). Corpus suite: 09-errors/matrix (mx-*).
// Core invariant: the caught payload is owned exactly once at every exit;
// early exits flush live slots, value/error returns carry ownership out.

export const ERROR_CONTEXTS = ['sync', 'async'] as const;
export const ERROR_EXITS = [
  'arm-end',            // fall off the catch arm: slot freed, flow resumes
  'break',              // loop break out of the arm: flush live slots first
  'continue',           // loop continue out of the arm: flush per iteration
  'return-value',       // return a non-error value: flush, value owns itself
  'return-error',       // return e (catch param): single reference travels up
  'throw-new',          // throw new E(...) from the arm: flush, then materialize
  'rethrow-ident',      // throw e — move, no free
  'rethrow-alias',      // throw a.err / a.data[0] — retain-copy into temp
  'rethrow-wrap',       // throw wrap(e) — conservative transfer
  'finally-with-catch', // finally after a catch chain, both paths
  'finally-no-catch',   // error propagates through finally (no swallowing)
  'union-catch',        // union-catch binds the shared base — borrow, one free
  'autoprop',           // ? propagation / auto-propagation into Result
  'value-slot',         // happy-path value slot: discarded vs captured
] as const;

// ---------------------------------------------------------------------------
// Domain: throw-site — WHERE in the try body the throw happens (#447 E1).
// Spec: 09-errors/09-cleanup.md (sync), 10-async/10-async-ownership.md
// (async). Corpus suite: 09-errors/matrix mx-* + 09-errors/try-catch.
// Core invariant: a throw from any site lands in the nearest matching catch
// with the payload owned exactly once; live slots at the throw point are
// flushed exactly once (before/after live-strings = 0).
// The product is deliberately asymmetric — blocked sites define their cell
// only when the covering case can land (stage C rule, 04-invariants.md):
//   nested-try (sync+async): catchless inner try false-E415s inside an
//     enclosing try/catch (#448);
//   async in-if / in-loop: state-machine slicing not implemented — await
//     degrades inside control flow in the try region (#449, #450);
//   sync in-loop throws-CALL variant: false E415 braced / silent swallow
//     braceless (#450) — the cell ships on the direct-throw pose only.

export const THROW_SITES_SYNC = [
  'top',    // throw (or awaited throwing call) directly in the try body
  'in-if',  // throw nested in an if inside the try body
  'in-loop', // throw inside a loop inside the try body
] as const;

export const THROW_SITES_ASYNC = [
  'top', // awaited throwing call directly in the try body
] as const;

// ---------------------------------------------------------------------------
// Domain: spawn-join — worker error routes (flat scenarios, not a product).
// Spec: 10-async/10-async-ownership.md (#355 p.13). The join must surface
// the worker's error; env freed on every route; payload moves exactly once.

export const SPAWN_ROUTES = [
  'join-in-try',        // join in try: marker divert into the catch arm
  'join-autoprop',      // join outside try in a throws fn: into self->_result
  'join-observed-e415', // join outside try in a non-throws fn -> E415
  'join-errclass-e415', // throws-class mismatch between worker and caller
  'join-happy',         // happy path: env freed, flow continues
  'worker-payload-freed', // worker throw moves payload out of env->result
  'worker-skips-rest',  // statements after a top-level worker throw never run
  'env-freed-nonthrows', // non-throws worker frees env itself
] as const;

// ---------------------------------------------------------------------------
// Domain: cascade — ownership cascade through containers (flat scenarios).
// Spec: 09-errors/09-cleanup.md; corpus: 09-errors/matrix mx-container-*.

export const CASCADE_WHAT = [
  'array-element-class', // tsc_array_free destructs class elements
  'class-field',         // X_free cascades into class-typed fields
  'closure-capture',     // concat temp released; captured slots normalized
] as const;

// ---------------------------------------------------------------------------
// Domain: error-path platform arms (flat scenarios).
export const ERROR_PLATFORMS = ['avr-no-heap'] as const;

// ---------------------------------------------------------------------------
// Derived cell lists.

function cross(a: readonly string[], b: readonly string[], fmt: (x: string, y: string) => string): string[] {
  const out: string[] = [];
  for (const x of a) for (const y of b) out.push(fmt(x, y));
  return out;
}

export const DEATH_CELLS: string[] = [
  ...cross(DEATH_SOURCES, DEATH_FORMS, (s, f) => `death:src=${s};form=${f}`),
  ...DEATH_BAD_FORMS.map((f) => `death:bad-form=${f}`),
];

export const ARRAY_CELLS: string[] = cross(ARRAY_RECEIVERS, ARRAY_OPS, (r, o) => `array-store:recv=${r};op=${o}`)
  .filter((c) => !(c in ARRAY_NA));

export const ERROR_EXIT_CELLS: string[] = cross(ERROR_CONTEXTS, ERROR_EXITS, (c, e) => `error-exit:ctx=${c};exit=${e}`);

export const SPAWN_CELLS: string[] = SPAWN_ROUTES.map((r) => `spawn-join:route=${r}`);
export const CASCADE_CELLS: string[] = CASCADE_WHAT.map((w) => `cascade:what=${w}`);
export const ERROR_PLATFORM_CELLS: string[] = ERROR_PLATFORMS.map((p) => `error-path:platform=${p}`);

export const THROW_SITE_CELLS: string[] = [
  ...THROW_SITES_SYNC.map((s) => `throw-site:ctx=sync;site=${s}`),
  ...THROW_SITES_ASYNC.map((s) => `throw-site:ctx=async;site=${s}`),
];

export const OWNERSHIP_DOMAINS = ['death', 'array-store', 'error-exit', 'spawn-join', 'cascade', 'error-path', 'throw-site'] as const;

// Sorted lexicographically (guarded by the spec suite): stable order for
// debt reports and cheap human diffing.
export const ALL_CELLS: string[] = [
  ...DEATH_CELLS,
  ...ARRAY_CELLS,
  ...ERROR_EXIT_CELLS,
  ...SPAWN_CELLS,
  ...CASCADE_CELLS,
  ...ERROR_PLATFORM_CELLS,
  ...THROW_SITE_CELLS,
].sort();

export function domainOf(cell: string): string {
  return cell.split(':')[0];
}

/** The kind of corpus case a cell contract demands.
 *  'error' — a compile-time rejection case ([E]);
 *  'ok'    — a legal-behavior pin ([R] runnable or [F] C-fragment). */
export function expectedKindOf(cell: string): 'ok' | 'error' {
  if (cell.startsWith('death:')) {
    return cell.includes('read-after') || cell.includes('bad-form=') ? 'error' : 'ok';
  }
  if (cell.startsWith('array-store:')) {
    const recv = /recv=([^;]+)/.exec(cell)?.[1] ?? '';
    const op = /op=([^;]+)$/.exec(cell)?.[1] ?? '';
    const growth = op.startsWith('growth-');
    if (recv === 'fixed-n') return growth ? 'error' : 'ok';
    if ((recv === 'static-bss' || recv === 'range-view' || recv === 'promise-all-slot') && growth) {
      return 'error';
    }
    return 'ok';
  }
  // spawn-join / error-exit / cascade / error-path / throw-site
  return cell.includes('e415') ? 'error' : 'ok';
}
