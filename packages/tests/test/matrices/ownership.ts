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
//   async in-if / in-loop: state-machine slicing not implemented — await
//     inside control flow in the try region rejects with a loud E415
//     carrying the slicing text (#449). Direct throws work in those poses;
//     the sync throws-CALL variant diverts too (#450: _screenSyncDivertArms
//     + _emitSyncDivertArms in control-flow.ts, shared with #448).

export const THROW_SITES_SYNC = [
  'top',    // throw (or awaited throwing call) directly in the try body
  'nested-try', // catchless inner try diverts its error into the enclosing catch (#448)
  'in-if',  // throw nested in an if inside the try body
  'in-loop', // throw inside a loop inside the try body
] as const;

export const THROW_SITES_ASYNC = [
  'top', // awaited throwing call directly in the try body
  'nested-try', // catchless inner try repacks into the enclosing catch slot (#448)
] as const;

// ---------------------------------------------------------------------------
// Domain: move — which sources may give up ownership, and where (#447 E2).
// Spec: 04-const-vs-let.md (E003, strict W008), 04-borrow.md (E004/E016),
// 07-classes/07-classes-ownership.md (#384 E007), 08-collections/
// 08-arrays-ownership.md (#394 E009). Corpus suite: 04-ownership/ownership.
// Core invariant (#385): a destructive transfer (assign/arg/return) moves the
// block and needs the source slot zeroed or dying — that is for owners only.
// A copy-store is legal from any readable source: class-field store emits
// retain + free-old, array push emits a retain-copy of the element.
//   local/param — owners: transfer and copy-stores all legal;
//   const      — destructive transfer refused (E003; strict: W008 + zero-out,
//                pinned by warn-move-const-* outside the matrix), but return
//                moves out soundly (#454) and copy-stores are fine;
//   ref        — never an owner: E004 (assign), E016 (arg); return/field/elem
//                silently emit invalid C (#451, cells blocked);
//   field      — E007 in transfer positions (#384; the let-absorption
//                exception needs a zero-out slot in the owner), copy-stores
//                are fine;
//   field-param — same E007s (owner has no zero-out slot at all); its
//                copy-store is blocked by a spurious E003 (#453);
//   elem       — E009 in transfer positions (#394), copy-stores are fine
//                (flat elements; nested T[][] push is invalid C, #452).
// Array-field stores move the handle (E003/E009 sources still refuse) —
// pinned under array-store:recv=field;op=write-existing. Read-after-move is
// pinned by death:form=read-after (E002/E006).
//   pos=throw (#437) — ownership leaves the frame, so the destructiveness
//   is guaranteed by the exit (like return, unlike assign/arg): local/param
//   move (re-read → E002), const moves out soundly (NO E003 here — pinned
//   by throw-const-owned), a Ref handle refuses (E415 — not an Error
//   class), field/field-param/elem reads are borrows (retain-copy #375/
//   #436) and stay with the owner — the throw-site is their borrow-exit,
//   not a transfer.

export const MOVE_SOURCES = [
  'local',       // let binding — owned, transfers through every position
  'param',       // by-value parameter — callee-owned local, same as local
  'const',       // const binding (or const-owned field read) — E003 family
  'ref',         // Ref<T> borrow — not an owner (E004/E016)
  'field',       // o.f read, owner has a zero-out slot (let local / global)
  'field-param', // o.f read, owner is this / a value param (no zero-out slot)
  'elem',        // a[i] read — the array keeps the value
] as const;

export const MOVE_POSITIONS = [
  'assign', // let b = src — destructive absorption, source zeroed
  'arg',    // f(src) — callee owns the value, caller zeroes
  'return', // return src — ownership leaves the dying frame
  'throw',  // throw src — ownership leaves via the error exit (#437)
  'field',  // dst.f = src — class field: retain + free-old copy-store
  'elem',   // dst[i] = src / dst.push(src) — element retain-copy
] as const;

export type MoveCell =
  `move:src=${(typeof MOVE_SOURCES)[number]};pos=${(typeof MOVE_POSITIONS)[number]}`;

// Cells blocked by open bugs: they ship with their covering case once the
// fix lands (stage C rule, 04-invariants.md).
export const MOVE_NA: Partial<Record<MoveCell, string>> = {
  'move:src=ref;pos=return': 'Ref return silently emits invalid C (pointer as value) — #451',
  'move:src=ref;pos=field': 'Ref field-store silently emits invalid C — #451',
  'move:src=ref;pos=elem': 'Ref element-store silently emits invalid C — #451',
  'move:src=field-param;pos=field':
    'param/this-owned field store gives a spurious E003 (let/const owners emit a sound retain-copy) — #453',
};

// ---------------------------------------------------------------------------
// Domain: borrow-arg — caller/callee borrow compatibility (#447 E3a).
// Spec: 04-ownership/04-borrow.md, the 5x4 compatibility table. The parameter
// kind dictates callsite semantics; ok pairs mirror the spec table:
//   let    — owner: feeds Ref/Mut/owned params;
//   const  — owner, but never a Mut source (E013); transfer refused (E003);
//   ref    — re-borrows as Ref only (E015 to Mut/Arc, E016 to owned);
//   mut    — downgrades to Ref, re-borrows as Mut (E015 to Arc, E016 to owned);
//   arc    — downgrades to Ref, re-shares as Arc (E015 to Mut, E016 to owned).

export const BORROW_ARG_SOURCES = [
  'let',   // let binding — owner, feeds every non-Arc param kind
  'const', // const binding — owner, immutable-only (E013 to Mut, E003 to owned)
  'ref',   // Ref<T> borrow — re-borrow as Ref only
  'mut',   // Mut<T> borrow — downgrade to Ref / re-borrow as Mut
  'arc',   // Arc<T> handle — downgrade to Ref / re-share as Arc
] as const;

export const BORROW_ARG_PARAMS = [
  'ref',   // Ref<T> parameter — const view, widest acceptance
  'mut',   // Mut<T> parameter — requires a mutable owner/borrow
  'owned', // T parameter — by value, requires an owner
  'arc',   // Arc<T> parameter — requires an Arc handle
] as const;

export type BorrowArgCell =
  `borrow-arg:src=${(typeof BORROW_ARG_SOURCES)[number]};param=${(typeof BORROW_ARG_PARAMS)[number]}`;

// Cells blocked by open bugs (stage C rule): #455 — a non-Arc source into an
// Arc parameter compiles clean but emits a value into a pointer param.
export const BORROW_ARG_NA: Partial<Record<BorrowArgCell, string>> = {
  'borrow-arg:src=let;param=arc': 'non-Arc source into an Arc parameter silently emits invalid C — #455',
  'borrow-arg:src=const;param=arc': 'same invalid-C emission from a const source — #455',
};

// ---------------------------------------------------------------------------
// Domain: borrow-prim — Ref/Mut of a standalone primitive (#447 E3a).
// Spec: 04-ownership/04-borrow.md E128 (#292): every cell is a compile error.
// Borrowing INSIDE a complex type (array slot, class field) stays legal and
// lives in other domains.

export const BORROW_PRIM_POSITIONS = [
  'param',   // function parameter typed Ref<number> / Mut<number>
  'local',   // let r: Ref<number> = x — borrow off a bare identifier
  'capture', // closure capturing a primitive as Ref/Mut
] as const;

export const BORROW_PRIM_KINDS = ['ref', 'mut'] as const;

export type BorrowPrimCell =
  `borrow-prim:pos=${(typeof BORROW_PRIM_POSITIONS)[number]};kind=${(typeof BORROW_PRIM_KINDS)[number]}`;

// ---------------------------------------------------------------------------
// Domain: borrow-local — binding a Ref/Mut off a local source (#447 E3b).
// Spec: 04-ownership/04-borrow.md (Mut tracking rules 1-3, E012/E013/E014,
// E018 field borrows). Core invariants:
//   let         — owner: both Ref and Mut bind (rules 1/2);
//   const       — owner, but immutable: Ref binds (immutability is not
//                 exclusivity), Mut refuses (E013);
//   ref-active  — a live Ref re-borrows as Ref (rule 3), Mut refuses (E014);
//   mut-active  — a live Mut: re-Mut refuses (E012, rule 1); Ref-while-Mut
//                 needs rule 2 checked backwards — compiles clean, #456;
//   field-const — borrowing a field off a const owner: E018 (the owner
//                 cannot lend interior mutability it does not have).

export const BORROW_LOCAL_KINDS = ['ref', 'mut'] as const;

export const BORROW_LOCAL_SOURCES = [
  'let',         // let binding — owner
  'const',       // const binding — immutable owner
  'ref-active',  // a Ref to the same value is live
  'mut-active',  // a Mut to the same value is live
  'field-const', // field read off a const owner
] as const;

export type BorrowLocalCell =
  `borrow-local:kind=${(typeof BORROW_LOCAL_KINDS)[number]};from=${(typeof BORROW_LOCAL_SOURCES)[number]}`;

// Blocked by open bug #456 (stage C rule): a Ref created while a Mut is live
// compiles clean — checker rule 2 (unique Mut) is one-way.
export const BORROW_LOCAL_NA: Partial<Record<BorrowLocalCell, string>> = {
  'borrow-local:kind=ref;from=mut-active':
    'Ref created while a Mut is active compiles clean — rule 2 is one-way — #456',
};

// ---------------------------------------------------------------------------
// Domain: borrow-return — returning a Ref/Mut from a function (#447 E3b).
// Spec: 04-ownership/04-borrow.md rule 2: a borrow may escape only when the
// source outlives the frame — a parameter does (caller-owned), a local slot
// or an array element does not (dangling otherwise).

export const BORROW_RETURN_RETS = ['ref', 'mut'] as const;

export const BORROW_RETURN_SOURCES = [
  'param', // Ref/Mut parameter passed through — caller keeps the value alive
  'local', // local slot — dies with the frame, refused (rule 2)
  'index', // a[i] element — the array is a local, refused (rule 2)
] as const;

export type BorrowReturnCell =
  `borrow-return:ret=${(typeof BORROW_RETURN_RETS)[number]};src=${(typeof BORROW_RETURN_SOURCES)[number]}`;

// ---------------------------------------------------------------------------
// Domain: borrow-quarantine — what the source may do while a borrow-return
// result is live (#447 E3b). Spec: 04-ownership/04-borrow.md "Conservative
// Union": a Ref-return quarantines only mutations (E010) — reads and
// read-only members of the source stay legal; a Mut-return quarantines
// everything (E011: read/write/method) until the code acts via the borrow
// result itself or the scope releases it.

export const BORROW_QUAR_RETS = ['ref', 'mut'] as const;

export const BORROW_QUAR_ACTS = [
  'read',          // plain read of the source (source.value)
  'write',         // mutation of the source (source.x = v)
  'method',        // read-only member call on the source (arr.length)
  'via-result',    // act through the borrow result itself (r.value / m.x = v)
  'scope-release', // act on the source after the borrow result's scope ended
] as const;

export type BorrowQuarCell =
  `borrow-quarantine:ret=${(typeof BORROW_QUAR_RETS)[number]};act=${(typeof BORROW_QUAR_ACTS)[number]}`;

// ---------------------------------------------------------------------------
// Domain: borrow-await — Ref/Mut borrows across an await (#447 E3b).
// Spec: 04-ownership/04-borrow.md rule 4: a borrow cannot outlive a suspend
// point (E019), in either form — a direct local binding or a closure
// capture. Owned values cross awaits fine (outside this domain).

export const BORROW_AWAIT_KINDS = ['ref', 'mut'] as const;

export const BORROW_AWAIT_FORMS = [
  'direct',  // let r: Ref<T> = ...; ... await p ...
  'closure', // closure capturing the borrow, then awaited
] as const;

export type BorrowAwaitCell =
  `borrow-await:kind=${(typeof BORROW_AWAIT_KINDS)[number]};form=${(typeof BORROW_AWAIT_FORMS)[number]}`;

// ---------------------------------------------------------------------------
// Domain: arc-assign — what the RHS is when it lands in an Arc slot (#447 E4).
// Spec: 04-ownership/04-arc-weak.md (retain rules, clone, inferred transfer,
// field reads as borrows). Core invariants:
//   new-arc    — a fresh block lands with refcount=1, the slot owns it;
//   handle     — let b = a retains the copied handle;
//   call       — a fn result transfers (already refcount=1, no retain);
//   clone      — a deep copy is a fresh block with refcount=1;
//   field-read — o.inner into a fresh slot is a borrow: no retain, no slot
//                cleanup — the owner stays the sole owner.
// form=reassign (drop-old release + the RHS rule) is blocked by #457:
// reassign emits a bare store — the displaced block is never released.

export const ARC_ASSIGN_RHS = [
  'new-arc',   // new T() under an Arc expectation — fresh block
  'handle',    // another Arc binding — retain-copy
  'call',      // fn returning Arc<T> — transfer
  'clone',     // a.clone() — fresh deep copy
  'field-read' // o.f into a fresh slot — borrow
] as const;

export const ARC_ASSIGN_FORMS = ['init', 'reassign'] as const;

export type ArcAssignCell =
  `arc-assign:rhs=${(typeof ARC_ASSIGN_RHS)[number]};form=${(typeof ARC_ASSIGN_FORMS)[number]}`;

// Blocked by open bug #457 (stage C rule): reassign on an Arc binding never
// releases the displaced block (handle/field reassign also skip the retain)
// — every reassign pose leaks exactly one block (after=1).
export const ARC_ASSIGN_NA: Partial<Record<ArcAssignCell, string>> = {
  'arc-assign:rhs=new-arc;form=reassign': 'reassign emits a bare store — the displaced block is never released — #457',
  'arc-assign:rhs=handle;form=reassign': 'reassign emits a bare store — no release of the old, no retain of the new — #457',
  'arc-assign:rhs=call;form=reassign': 'reassign emits a bare store — the displaced block is never released — #457',
  'arc-assign:rhs=clone;form=reassign': 'reassign emits a bare store — the displaced block is never released — #457',
  'arc-assign:rhs=field-read;form=reassign': 'reassign emits a bare store — the displaced block is never released — #457',
};

// ---------------------------------------------------------------------------
// Domain: arc-field — Arc-valued class fields through the owner lifecycle
// (#447 E4). Spec: 04-ownership/04-arc-weak.md (field table, #394): a store
// from `new T(...)` allocates the block and runs the ctor on it; a nullable
// field starts null and accepts the same store; the owner's death releases
// the field's reference (cascade through X_free).

export const ARC_FIELD_ACTS = [
  'store-new',   // this.f = new T(...) — alloc + ctor on the block
  'store-null',  // nullable Arc<T> | null field: null, then the store
  'owner-death', // the owner's free releases the field's Arc reference
] as const;

// ---------------------------------------------------------------------------
// Domain: arc-death — how an Arc slot's reference dies (#447 E4). Spec:
// 04-ownership/04-arc-weak.md (primary-slot death, #394): the owned primary
// pays X_free + tsc_arc_release; an empty class dies with a bare release (no
// wrapper is emitted); string fields cascade through X_free; a retained copy
// (handle copy / fn result) pays only its own release.

export const ARC_DEATH_SLOTS = [
  'owned-primary',        // X_free + tsc_arc_release at scope exit
  'owned-empty',          // empty class — bare release, no X_free wrapper
  'owned-string-cascade', // string field released with the block
  'retain-copy',          // retained handle copy / fn result — release only
] as const;

// ---------------------------------------------------------------------------
// Domain: weak-flow — the Weak<T> lifecycle (#447 E4). Spec: 04-ownership/
// 04-arc-weak.md: a Weak is a non-owning copy (no retain); a deref without
// upgrade is E022; upgrade = null-check + refcount>0, narrowing to a live
// Arc; the owner's death releases its Weak slot (weakcount drops).

export const WEAK_FLOW_ACTS = [
  'create',         // new Weak<T>(arc) — weak handle to a live Arc
  'upgrade-live',   // w.upgrade() while the owner lives → strong + narrowing
  'upgrade-dead',   // upgrade after the owner died → null
  'upgrade-cond',   // inline w.upgrade() in an if-condition
  'upgrade-double', // two sequential upgrades both succeed
  'owner-death',    // the owner's death releases its Weak slot
  'deref-err',      // w.x without upgrade → E022
] as const;

// ---------------------------------------------------------------------------
// Domain: arc-reject — Arc/Weak misuse that must not compile (#447 E4).
// Spec: 04-ownership/04-arc-weak.md (E106 wrapper limits, E121 Shared,
// E016 move methods, E416 print, E301 allocator).

export const ARC_REJECT_WHAT = [
  'heap-class',   // Arc<@heap T> → E106
  'pool-weak',    // Weak<@pool T> → E106
  'primitive',    // Arc<i32> / Weak<boolean> → E106
  'unknown-type', // Shared<T> is not a type → E121
  'move-method',  // Arc handle into an owned (move) param → E016
  'print',        // console.log(arc) → E416
  'alloc-none',   // Arc under allocator:"static" → E301
] as const;

// ---------------------------------------------------------------------------
// Domain: arc-escape — returning shared handles (#447 E4). Spec: 04-ownership/
// 04-arc-weak.md: an Arc return retains the source (it stays accessible); a
// Weak return is a plain copy — neither quarantines the source (unlike
// borrow-returns: no E010/E011; the refcount keeps the value alive).

export const ARC_ESCAPE_RETS = ['arc', 'weak'] as const;

// ---------------------------------------------------------------------------
// Domain: clone-form — the target's value form vs the call entry (#447 E5).
// Spec: 04-ownership/04-clone.md: two syntaxes, one semantics — `.clone()`
// and `structuredClone(x)` both produce an independent deep copy: a value
// class returns a new X, a @heap class and an Arc<T> allocate a fresh block
// (tsc_malloc / tsc_arc_alloc) with the header reset.

export const CLONE_FORM_TARGETS = ['value', 'heap', 'arc'] as const;
export const CLONE_FORM_ENTRIES = ['method', 'fn'] as const;

// ---------------------------------------------------------------------------
// Domain: clone-payload — what the derived X_clone deep-copies (#447 E5).
// Spec: 04-ownership/04-clone.md field categories: primitives copy by value,
// strings retain, nested value classes recurse (virality), shapes are raw
// copies; arrays clone element-wise (runtime slice for strings/primitives,
// X_clone per element for classes and @heap pointers); @heap nullable chains
// allocate per link; an Arc payload re-clones owned fields (Arc/Weak fields
// stay shared pointers by design). A hand-written clone() wins over the
// derived one.

export const CLONE_PAYLOAD_WHATS = [
  'trivial',       // all-primitive fields — return *self
  'string-field',  // string field — tsc_string_retain
  'nested-value',  // nested owned value class — Y_clone recursion (viral gate)
  'shape',         // shape struct — raw C copy
  'string-type',   // a string itself — tsc_string_clone
  'array-prim',    // array of primitives — runtime slice copy
  'array-string',  // array of strings — slice with per-element retain
  'array-class',   // array of Clone classes — X_clone per element
  'array-heap',    // array of @heap pointers — fresh allocation per element
  'heap-nullable', // @heap nullable self-chain — malloc + clone per link
  'arc-nested',    // Arc payload — owned fields re-cloned, header reset
  'arc-array',     // Arc payload with an array field — element-wise clone
  'manual',        // a hand-written clone() wins, X_clone is not derived
] as const;

// ---------------------------------------------------------------------------
// Domain: clone-escape — clone() as the E007/E009 workaround (#447 E5).
// Spec: 04-ownership/04-clone.md: clone() borrows the source — nothing
// moves — so cloning out of a field or an array element is legal where a
// move would be refused (#384 A1/A3), and the source stays alive.

export const CLONE_ESCAPE_VIAS = [
  'field-let',         // let b = this.inner.clone(); take(b) — instead of E007
  'field-arg',         // take(this.inner.clone()) — instead of E007
  'field-array-return', // return this.arr.clone() — instead of E007
  'elem-return',       // return xs[0].clone() — instead of E009
] as const;

// ---------------------------------------------------------------------------
// Domain: clone-gate — the implements-Clone gate across targets and entries
// (#447 E5). Spec: 04-ownership/04-clone.md: without `implements Clone` or a
// hand-written clone() every entry refuses (E025) — method, structuredClone
// and array elements alike, for value/@heap/Arc targets.

export const CLONE_GATE_TARGETS = ['value', 'heap', 'arc', 'array'] as const;
export const CLONE_GATE_ENTRIES = ['method', 'fn'] as const;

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

export const MOVE_CELLS: string[] = cross(MOVE_SOURCES, MOVE_POSITIONS, (s, p) => `move:src=${s};pos=${p}`)
  .filter((c) => !(c in MOVE_NA));

export const BORROW_ARG_CELLS: string[] = cross(BORROW_ARG_SOURCES, BORROW_ARG_PARAMS, (s, p) => `borrow-arg:src=${s};param=${p}`)
  .filter((c) => !(c in BORROW_ARG_NA));

export const BORROW_PRIM_CELLS: string[] = cross(BORROW_PRIM_POSITIONS, BORROW_PRIM_KINDS, (p, k) => `borrow-prim:pos=${p};kind=${k}`);

export const BORROW_LOCAL_CELLS: string[] = cross(BORROW_LOCAL_KINDS, BORROW_LOCAL_SOURCES, (k, f) => `borrow-local:kind=${k};from=${f}`)
  .filter((c) => !(c in BORROW_LOCAL_NA));

export const BORROW_RETURN_CELLS: string[] = cross(BORROW_RETURN_RETS, BORROW_RETURN_SOURCES, (r, s) => `borrow-return:ret=${r};src=${s}`);

export const BORROW_QUAR_CELLS: string[] = cross(BORROW_QUAR_RETS, BORROW_QUAR_ACTS, (r, a) => `borrow-quarantine:ret=${r};act=${a}`);

export const BORROW_AWAIT_CELLS: string[] = cross(BORROW_AWAIT_KINDS, BORROW_AWAIT_FORMS, (k, f) => `borrow-await:kind=${k};form=${f}`);

export const ARC_ASSIGN_CELLS: string[] = cross(ARC_ASSIGN_RHS, ARC_ASSIGN_FORMS, (r, f) => `arc-assign:rhs=${r};form=${f}`)
  .filter((c) => !(c in ARC_ASSIGN_NA));

export const ARC_FIELD_CELLS: string[] = ARC_FIELD_ACTS.map((a) => `arc-field:act=${a}`);

export const ARC_DEATH_CELLS: string[] = ARC_DEATH_SLOTS.map((s) => `arc-death:slot=${s}`);

export const WEAK_FLOW_CELLS: string[] = WEAK_FLOW_ACTS.map((a) => `weak-flow:act=${a}`);

export const ARC_REJECT_CELLS: string[] = ARC_REJECT_WHAT.map((w) => `arc-reject:what=${w}`);

export const ARC_ESCAPE_CELLS: string[] = ARC_ESCAPE_RETS.map((r) => `arc-escape:ret=${r}`);

export const CLONE_FORM_CELLS: string[] = cross(CLONE_FORM_TARGETS, CLONE_FORM_ENTRIES, (t, e) => `clone-form:target=${t};entry=${e}`);

export const CLONE_PAYLOAD_CELLS: string[] = CLONE_PAYLOAD_WHATS.map((w) => `clone-payload:what=${w}`);

export const CLONE_ESCAPE_CELLS: string[] = CLONE_ESCAPE_VIAS.map((v) => `clone-escape:via=${v}`);

export const CLONE_GATE_CELLS: string[] = cross(CLONE_GATE_TARGETS, CLONE_GATE_ENTRIES, (t, e) => `clone-gate:target=${t};entry=${e}`);

export const OWNERSHIP_DOMAINS = ['death', 'array-store', 'error-exit', 'spawn-join', 'cascade', 'error-path', 'throw-site', 'move', 'borrow-arg', 'borrow-prim', 'borrow-local', 'borrow-return', 'borrow-quarantine', 'borrow-await', 'arc-assign', 'arc-field', 'arc-death', 'weak-flow', 'arc-reject', 'arc-escape', 'clone-form', 'clone-payload', 'clone-escape', 'clone-gate'] as const;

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
  ...MOVE_CELLS,
  ...BORROW_ARG_CELLS,
  ...BORROW_PRIM_CELLS,
  ...BORROW_LOCAL_CELLS,
  ...BORROW_RETURN_CELLS,
  ...BORROW_QUAR_CELLS,
  ...BORROW_AWAIT_CELLS,
  ...ARC_ASSIGN_CELLS,
  ...ARC_FIELD_CELLS,
  ...ARC_DEATH_CELLS,
  ...WEAK_FLOW_CELLS,
  ...ARC_REJECT_CELLS,
  ...ARC_ESCAPE_CELLS,
  ...CLONE_FORM_CELLS,
  ...CLONE_PAYLOAD_CELLS,
  ...CLONE_ESCAPE_CELLS,
  ...CLONE_GATE_CELLS,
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
  // move: destructive transfer (assign/arg/return/throw) is for owners
  // only — const moves out soundly at the frame exits return/throw (#454
  // pins return); borrows/fields/elements refuse (E004/E016, E003, E007,
  // E009; a Ref handle at throw is E415 — not an Error class). Copy-stores
  // (field/elem) and the throw-site borrow reads (field/field-param/elem)
  // are legal from every readable source except const pushes (E003).
  if (cell.startsWith('move:')) {
    const src = /src=([^;]+)/.exec(cell)?.[1] ?? '';
    const pos = /pos=([^;]+)$/.exec(cell)?.[1] ?? '';
    if (src === 'local' || src === 'param') return 'ok';
    if (src === 'const') return pos === 'return' || pos === 'throw' || pos === 'field' ? 'ok' : 'error';
    if (src === 'ref') return 'error';
    if (src === 'field') return pos === 'arg' || pos === 'return' ? 'error' : 'ok';
    if (src === 'field-param') return pos === 'elem' || pos === 'throw' ? 'ok' : 'error';
    return pos === 'field' || pos === 'elem' || pos === 'throw' ? 'ok' : 'error'; // elem source
  }
  // borrow-arg: ok pairs mirror the spec's 5x4 compatibility table — an owner
  // feeds its kind (and downgrades), borrows re-borrow only (E015/E016/E013).
  if (cell.startsWith('borrow-arg:')) {
    const src = /src=([^;]+)/.exec(cell)?.[1] ?? '';
    const param = /param=([^;]+)$/.exec(cell)?.[1] ?? '';
    const okPairs = new Set([
      'let|ref', 'let|mut', 'let|owned',
      'const|ref',
      'ref|ref',
      'mut|ref', 'mut|mut',
      'arc|ref', 'arc|arc',
    ]);
    return okPairs.has(`${src}|${param}`) ? 'ok' : 'error';
  }
  // borrow-prim: Ref/Mut of a standalone primitive is always E128.
  if (cell.startsWith('borrow-prim:')) {
    return 'error';
  }
  // borrow-local: Mut needs a mutable owner with no live borrow of the value
  // (E012/E013/E014/E018); Ref needs any readable source except a const
  // owner's field (E018) — const still lends Ref (not exclusive).
  if (cell.startsWith('borrow-local:')) {
    const kind = /kind=([^;]+)/.exec(cell)?.[1] ?? '';
    const from = /from=([^;]+)$/.exec(cell)?.[1] ?? '';
    const okPairs = new Set(['ref|let', 'ref|const', 'ref|ref-active', 'mut|let']);
    return okPairs.has(`${kind}|${from}`) ? 'ok' : 'error';
  }
  // borrow-return: only a parameter (caller-owned) may lend out of a frame.
  if (cell.startsWith('borrow-return:')) {
    const src = /src=([^;]+)$/.exec(cell)?.[1] ?? '';
    return src === 'param' ? 'ok' : 'error';
  }
  // borrow-quarantine: Ref-return blocks only writes (E010); Mut-return
  // blocks every source access (E011) until via-result/scope-release.
  if (cell.startsWith('borrow-quarantine:')) {
    const ret = /ret=([^;]+)/.exec(cell)?.[1] ?? '';
    const act = /act=([^;]+)$/.exec(cell)?.[1] ?? '';
    if (ret === 'ref') return act === 'write' ? 'error' : 'ok';
    return act === 'via-result' || act === 'scope-release' ? 'ok' : 'error';
  }
  // borrow-await: a borrow never crosses a suspend point (E019).
  if (cell.startsWith('borrow-await:')) {
    return 'error';
  }
  // arc/weak (#447 E4): rejects are compile errors; a Weak deref without
  // upgrade is E022; everything else is a legal-behavior pin (arc-assign
  // reassign cells are NA'd out upstream — #457).
  if (cell.startsWith('arc-reject:')) {
    return 'error';
  }
  if (cell.startsWith('weak-flow:')) {
    return cell.includes('deref-err') ? 'error' : 'ok';
  }
  if (cell.startsWith('arc-')) {
    return 'ok';
  }
  // clone (#447 E5): the implements-Clone gate refuses every target x entry
  // combination (E025); form/payload/escape axes are legal-behavior pins.
  if (cell.startsWith('clone-gate:')) {
    return 'error';
  }
  // spawn-join / error-exit / cascade / error-path / throw-site
  return cell.includes('e415') ? 'error' : 'ok';
}
