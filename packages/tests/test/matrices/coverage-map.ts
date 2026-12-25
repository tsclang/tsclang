// Corpus coverage map for the ownership matrices (#429 stage B).
//
// Keys are case directories RELATIVE to packages/tests/test/cases/ (forward
// slashes). Values list the matrix cells each case genuinely pins. A case may
// cover several cells only when it exercises them for real — the map must
// never claim a pin it does not test (rot: nonexistent path, undefined cell,
// or a case kind contradicting the cell contract — all checked by the audit
// and the guard suite).
//
// Adding a corpus case? Map it here in the same commit. Deleting/renaming one?
// The guard suite goes red until the entry is fixed — burial is loud.

import type { ArrayCell } from './ownership.ts';

export interface CoverageEntry {
  cells: string[];
  /** Why this case covers the cell — required when non-obvious. */
  note?: string;
}

export const COVERAGE_MAP: Record<string, CoverageEntry> = {
  // -----------------------------------------------------------------------
  // death — 14-stdlib/drop-matrix (#399)
  // -----------------------------------------------------------------------
  '14-stdlib/drop-matrix/heap-explicit-drop': {
    cells: ['death:src=heap;form=explicit-drop', 'death:src=heap;form=auto-scope'],
    note: 'after=0 counters: free at drop, then scope-exit release is a no-op on the consumed slot (exactly-once)',
  },
  '14-stdlib/drop-matrix/heap-move-drop-old': { cells: ['death:src=heap;form=move'] },
  '14-stdlib/drop-matrix/heap-null-assign-drop': { cells: ['death:src=heap;form=null-assign'] },
  '14-stdlib/drop-matrix/heap-reassign-drop-old': { cells: ['death:src=heap;form=reassign'] },
  '14-stdlib/drop-matrix/err-drop-heap-read-after': { cells: ['death:src=heap;form=read-after'] },
  '14-stdlib/drop-matrix/pool-drop-consume': {
    cells: ['death:src=pool;form=explicit-drop', 'death:src=pool;form=auto-scope'],
    note: 'consume semantics + slot return; scope exit after drop is a no-op',
  },
  '14-stdlib/drop-matrix/pool-drop-destructor': {
    cells: ['death:src=pool;form=explicit-drop'],
    note: 'destructor runs before the slot is returned',
  },
  '14-stdlib/drop-matrix/pool-move-drop-old': { cells: ['death:src=pool;form=move'] },
  '14-stdlib/drop-matrix/pool-reassign-drop-old': { cells: ['death:src=pool;form=reassign'] },
  '14-stdlib/drop-matrix/pool-new-fresh-slot': {
    cells: ['death:src=pool;form=reassign'],
    note: 'new-mirror contract: re-taken slot starts clean',
  },
  '14-stdlib/drop-matrix/pool-new-zero-arg-ctor': { cells: ['death:src=pool;form=reassign'] },
  '14-stdlib/drop-matrix/pool-null-assign-drop': { cells: ['death:src=pool;form=null-assign'] },
  '14-stdlib/drop-matrix/err-drop-pool-read-after': { cells: ['death:src=pool;form=read-after'] },
  '14-stdlib/drop-matrix/arena-explicit-drop': {
    cells: ['death:src=arena;form=explicit-drop', 'death:src=arena;form=auto-scope'],
    note: 'X_free at death, block never freed per-block; scope-exit release no-op',
  },
  '14-stdlib/drop-matrix/arena-drop-destructor': {
    cells: ['death:src=arena;form=explicit-drop'],
    note: 'destructor fields released, bump pointer NOT rolled back',
  },
  '14-stdlib/drop-matrix/arena-reassign-drop-old': { cells: ['death:src=arena;form=reassign'] },
  '14-stdlib/drop-matrix/arena-null-assign-drop': { cells: ['death:src=arena;form=null-assign'] },
  '14-stdlib/drop-matrix/arena-move-drop-old': {
    cells: ['death:src=arena;form=move'],
    note: 'strings=1 — the slot transfers, a copying move would read 2 (#430)',
  },
  '14-stdlib/drop-matrix/err-drop-arena-read-after': { cells: ['death:src=arena;form=read-after'] },
  '14-stdlib/drop-matrix/err-drop-void-position': { cells: ['death:bad-form=void-position'] },
  '14-stdlib/drop-matrix/err-drop-method-form': { cells: ['death:bad-form=method-form'] },
  '14-stdlib/drop-matrix/err-drop-static-form': { cells: ['death:bad-form=static-allocator'] },
  '14-stdlib/drop-matrix/err-drop-non-owner-type': {
    cells: ['death:bad-form=non-owner-type'],
    note: 'stack value class; int/string/Arc reject with the same E416 (#430)',
  },

  // -----------------------------------------------------------------------
  // array-store — December cluster (#291/#415/#421/#422) + earlier pins.
  // -----------------------------------------------------------------------
  '08-collections/arrays/push': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-literal': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-literal-grow': {
    cells: ['array-store:recv=local;op=growth-push'],
    note: 'two pushes — realloc chain after the literal heap-copy (#291)',
  },
  '08-collections/arrays/push-literal-ref-before': {
    cells: ['array-store:recv=local;op=growth-push'],
    note: 'view borrow closed in a scope before push — legal mutation path',
  },
  '08-collections/arrays/push-class-move-zero': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-multi-args': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-single-eval': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-spread': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-spread-mixed': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-spread-string': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/push-spread-class': { cells: ['array-store:recv=local;op=growth-push'] },
  '08-collections/arrays/append-at-length-string': {
    cells: ['array-store:recv=local;op=growth-append'],
    note: 'a[a.length] = v must grow (#404)',
  },
  '08-collections/arrays/unshift': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/unshift-string': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/splice': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/splice-string': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/resize-grow': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/resize-shrink': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/reallocate': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/reallocate-string': { cells: ['array-store:recv=local;op=growth-other'] },
  '08-collections/arrays/write': {
    cells: ['array-store:recv=local;op=write-existing'],
    note: 'a[1] = 99 within length — checked write',
  },
  '08-collections/arrays/global-push': { cells: ['array-store:recv=global;op=growth-push'] },
  '08-collections/arrays/global-append-at-length': {
    cells: ['array-store:recv=global;op=growth-append'],
    note: 'append idiom on a module-scope array',
  },
  '08-collections/arrays/global-unshift': { cells: ['array-store:recv=global;op=growth-other'] },
  '08-collections/arrays/global-write': { cells: ['array-store:recv=global;op=write-existing'] },
  '08-collections/arrays/object-keys-push': {
    cells: ['array-store:recv=fresh-result;op=growth-push'],
    note: 'Object.keys result is an owning string[] — growth legal',
  },
  '08-collections/arrays/object-keys-append': { cells: ['array-store:recv=fresh-result;op=growth-append'] },
  '08-collections/arrays/object-keys-unshift': { cells: ['array-store:recv=fresh-result;op=growth-other'] },
  '08-collections/arrays/param-owned-push-named': {
    cells: ['array-store:recv=param;op=growth-push'],
    note: 'callee-owned param grows; exactly one free across exits (#394)',
  },
  '08-collections/arrays/param-owned-append-named': {
    cells: ['array-store:recv=param;op=growth-append'],
    note: 'append idiom on a by-value param — callee-owned copy (#394/#355 rule)',
  },
  '08-collections/arrays/param-owned-unshift': { cells: ['array-store:recv=param;op=growth-other'] },
  '08-collections/arrays/param-owned-write': {
    cells: ['array-store:recv=param;op=write-existing'],
    note: 'checked store into the callee-owned copy',
  },
  '08-collections/arrays/move-const-dst-push': {
    cells: ['array-store:recv=const;op=growth-push'],
    note: 'const binds the header, not the storage — push grows it (П2 parity, #430)',
  },
  '08-collections/arrays/const-append-at-length': {
    cells: ['array-store:recv=const;op=growth-append'],
    note: 'a[a.length] = v grows a const binding (#430)',
  },
  '08-collections/arrays/const-unshift': {
    cells: ['array-store:recv=const;op=growth-other'],
    note: 'unshift on a const binding (#430)',
  },
  '08-collections/arrays/const-index-assign': {
    cells: ['array-store:recv=const;op=write-existing'],
    note: 'a[0] = 9 within length on a const binding (#430)',
  },
  '04-ownership/ownership/field-array-push-after-literal': {
    cells: ['array-store:recv=field;op=growth-push'],
    note: 'push on obj.arr field after a literal assignment',
  },
  '04-ownership/ownership/field-array-append-after-literal': {
    cells: ['array-store:recv=field;op=growth-append'],
    note: 'append idiom on obj.arr after a literal assignment',
  },
  '04-ownership/ownership/field-array-unshift-after-literal': {
    cells: ['array-store:recv=field;op=growth-other'],
    note: 'unshift on obj.arr after a literal assignment',
  },
  '04-ownership/ownership/field-array-write': {
    cells: ['array-store:recv=field;op=write-existing'],
    note: 'class element write: released old, stored new',
  },
  '08-collections/arrays/err-range-push': { cells: ['array-store:recv=range-view;op=growth-push'] },
  '08-collections/arrays/err-range-chain-push': { cells: ['array-store:recv=range-view;op=growth-push'] },
  '08-collections/arrays/err-range-append-idiom': { cells: ['array-store:recv=range-view;op=growth-append'] },
  '08-collections/arrays/err-range-unshift': { cells: ['array-store:recv=range-view;op=growth-other'] },
  '08-collections/arrays/fixed-n-write': {
    cells: ['array-store:recv=fixed-n;op=write-existing'],
    note: 'plain indexed store within compile-time bounds; growth rejects with E426 (#438 fix)',
  },
  '08-collections/arrays/err-fixed-n-push': { cells: ['array-store:recv=fixed-n;op=growth-push'] },
  '08-collections/arrays/err-fixed-n-append-idiom': { cells: ['array-store:recv=fixed-n;op=growth-append'] },
  '08-collections/arrays/err-fixed-n-unshift': { cells: ['array-store:recv=fixed-n;op=growth-other'] },
  '14-stdlib/allocator-static/err-static-array-push': { cells: ['array-store:recv=static-bss;op=growth-push'] },
  '14-stdlib/allocator-static/err-static-array-append': { cells: ['array-store:recv=static-bss;op=growth-append'] },
  '14-stdlib/allocator-static/err-static-array-unshift': { cells: ['array-store:recv=static-bss;op=growth-other'] },
  '14-stdlib/allocator-static/static-array-write': {
    cells: ['array-store:recv=static-bss;op=write-existing'],
    note: '#440: typed static Array_i32 emission — checked write fills forward into the BSS buffer',
  },
  '10-async/promise-all/err-all-push': { cells: ['array-store:recv=promise-all-slot;op=growth-push'] },
  '10-async/promise-all/err-all-append': { cells: ['array-store:recv=promise-all-slot;op=growth-append'] },
  '10-async/promise-all/err-all-unshift': { cells: ['array-store:recv=promise-all-slot;op=growth-other'] },
  '08-collections/arrays/slice-push-owned': {
    cells: ['array-store:recv=slice-copy;op=growth-push'],
    note: '.slice() is an owned deep copy — push stays legal (#422 regression guard)',
  },
  '08-collections/arrays/slice-append-owned': {
    cells: ['array-store:recv=slice-copy;op=growth-append'],
    note: '.slice() owned deep copy — append idiom grows it (#422 guard family)',
  },
  '08-collections/arrays/slice-unshift-owned': { cells: ['array-store:recv=slice-copy;op=growth-other'] },
  '08-collections/arrays/slice-write-owned': {
    cells: ['array-store:recv=slice-copy;op=write-existing'],
    note: 'deep copy: the store lands in the copy, source untouched',
  },
  '08-collections/arrays/range-view-write': {
    cells: ['array-store:recv=range-view;op=write-existing'],
    note: '#442: length-bounded checked write through the borrow — store lands in the source element',
  },
  '08-collections/arrays/range-view-write-direct': {
    cells: ['array-store:recv=range-view;op=write-existing'],
    note: '#442: the view never binds to a var — compound-literal receiver',
  },
  '10-async/promise-all/all-write': {
    cells: ['array-store:recv=promise-all-slot;op=write-existing'],
    note: '#441: self->r qualified write in the poll, slot freed by _cleanup only',
  },

  // -----------------------------------------------------------------------
  // error-exit — 09-errors/matrix (mx-*, #350/#351/#354/#355)
  // -----------------------------------------------------------------------
  '09-errors/matrix/mx-sync-arm-end': { cells: ['error-exit:ctx=sync;exit=arm-end'] },
  '09-errors/matrix/mx-sync-arm-end-goto': { cells: ['error-exit:ctx=sync;exit=arm-end'] },
  '09-errors/matrix/mx-sync-catch-owned-locals': {
    cells: ['error-exit:ctx=sync;exit=arm-end'],
    note: 'owned locals release at their scope end inside the arm',
  },
  '09-errors/matrix/mx-sync-propagate-goto': { cells: ['error-exit:ctx=sync;exit=autoprop'] },
  '09-errors/matrix/mx-assign-autoprop': {
    cells: ['error-exit:ctx=sync;exit=autoprop'],
    note: 'bare throws-assign auto-propagates and moves the value',
  },
  '09-errors/matrix/mx-sync-catch-break': { cells: ['error-exit:ctx=sync;exit=break'] },
  '09-errors/matrix/mx-sync-catch-continue': { cells: ['error-exit:ctx=sync;exit=continue'] },
  '09-errors/matrix/mx-sync-catch-return': {
    cells: ['error-exit:ctx=sync;exit=return-value'],
    note: 'returns true — the VALUE exit; the old NOTES.md claim "return e" was wrong (#431)',
  },
  '09-errors/matrix/mx-sync-catch-return-goto': {
    cells: ['error-exit:ctx=sync;exit=return-value'],
    note: 'same VALUE exit in goto-fn form (#431 remap)',
  },
  '09-errors/matrix/mx-sync-catch-return-error': {
    cells: ['error-exit:ctx=sync;exit=return-error'],
    note: 'return e where the error class doubles as the return type — the value arm lands in the caller pose binding, which now owns and releases it (#432)',
  },
  '09-errors/matrix/mx-sync-throw-new-from-catch': { cells: ['error-exit:ctx=sync;exit=throw-new'] },
  '09-errors/matrix/mx-sync-rethrow-ident': { cells: ['error-exit:ctx=sync;exit=rethrow-ident'] },
  '09-errors/matrix/mx-sync-rethrow-alias': { cells: ['error-exit:ctx=sync;exit=rethrow-alias'] },
  '09-errors/matrix/mx-sync-rethrow-array-elem': { cells: ['error-exit:ctx=sync;exit=rethrow-alias'] },
  '09-errors/matrix/mx-sync-rethrow-wrap-call': { cells: ['error-exit:ctx=sync;exit=rethrow-wrap'] },
  '09-errors/matrix/mx-sync-finally-with-catch': { cells: ['error-exit:ctx=sync;exit=finally-with-catch'] },
  '09-errors/matrix/mx-sync-finally-no-catch': { cells: ['error-exit:ctx=sync;exit=finally-no-catch'] },
  '09-errors/matrix/mx-sync-nested-finally-divert': {
    cells: ['throw-site:ctx=sync;site=nested-try'],
    note: '#448: catchless inner try inside an enclosing try/catch — no false E415; the Result error diverts into the outer arm (finally first), slot copy is the single owner — after=0',
  },
  '09-errors/matrix/mx-sync-nested-finally-mixed': {
    cells: ['throw-site:ctx=sync;site=nested-try'],
    note: '#448 hybrid: the covered union class diverts into the outer arm, the leftover class re-wraps from its union slot member into the throws contract — both paths own once, after=0',
  },
  '09-errors/try-catch/sync-throw-catch-basic': {
    cells: ['throw-site:ctx=sync;site=top'],
    note: 'direct `throw new` at the top of the try body: lands in the catch, dead code after (#447 E1)',
  },
  '09-errors/try-catch/sync-throw-in-if': {
    cells: ['throw-site:ctx=sync;site=in-if'],
    note: 'direct throw inside an if in the try body; the throws-call variant is pinned by sync-throwcall-in-if (#450)',
  },
  '09-errors/matrix/mx-sync-throw-in-loop': {
    cells: ['throw-site:ctx=sync;site=in-loop'],
    note: 'throw from mid-loop inside the try body: 2 rounds then catch, payload owned once (direct throw; the call variant is pinned by sync-throwcall-in-loop, #450)',
  },
  '09-errors/try-catch/sync-throwcall-in-if': {
    cells: ['throw-site:ctx=sync;site=in-if'],
    note: 'throws call in a braced if branch diverts into the live sync-try arms — was a false E415 (#450)',
  },
  '09-errors/try-catch/sync-throwcall-in-if-braceless': {
    cells: ['throw-site:ctx=sync;site=in-if'],
    note: 'braceless `if (c) fail()`: block form forced for bare throws calls — was a silent swallow (#450)',
  },
  '09-errors/try-catch/sync-throwcall-in-loop': {
    cells: ['throw-site:ctx=sync;site=in-loop'],
    note: 'throws call mid-loop: divert fires on the failing iteration, earlier ones complete (#450)',
  },
  '09-errors/try-catch/sync-throwcall-method-in-if': {
    cells: ['throw-site:ctx=sync;site=in-if'],
    note: 'throws method shares the control-flow divert route (MethodInfo mirrors the Result fields, #450)',
  },
  '09-errors/try-catch/sync-throwcall-partial': {
    cells: ['throw-site:ctx=sync;site=in-if'],
    note: 'partial divert: union classes an arm covers divert, the single leftover re-wraps from its union slot member and propagates (#450)',
  },
  '09-errors/try-catch/err-sync-throwcall-uncovered': {
    cells: [],
    note: 'error contract, no cell: uncovered call class inside try rejects with the precise propagation text (#450)',
  },
  '09-errors/matrix/mx-sync-multi-throw-loop': {
    cells: ['error-exit:ctx=sync;exit=union-catch'],
    note: 'union-catch binds the shared base; e is a borrow, Result_free owns',
  },
  '09-errors/matrix/mx-sync-value-slot-dropped': { cells: ['error-exit:ctx=sync;exit=value-slot'] },
  '09-errors/matrix/mx-sync-value-slot-captured': { cells: ['error-exit:ctx=sync;exit=value-slot'] },
  '09-errors/matrix/mx-async-catch-arm-end': { cells: ['error-exit:ctx=async;exit=arm-end'] },
  '09-errors/matrix/mx-async-catch-break': { cells: ['error-exit:ctx=async;exit=break'] },
  '09-errors/matrix/mx-async-catch-continue': { cells: ['error-exit:ctx=async;exit=continue'] },
  '09-errors/matrix/mx-async-rethrow-ident': { cells: ['error-exit:ctx=async;exit=rethrow-ident'] },
  '09-errors/matrix/mx-async-rethrow-alias': {
    cells: ['error-exit:ctx=async;exit=rethrow-alias'],
    note: 'catch-param alias rethrow: _catchBorrow chain — no cleanup registration, alias joins the slot catchParams so the rethrow skips the slot free (#435)',
  },
  '09-errors/matrix/mx-async-rethrow-wrap': {
    cells: ['error-exit:ctx=async;exit=rethrow-wrap'],
    note: 'identity wrapper: conservative transfer across the state machine (#431)',
  },
  '09-errors/matrix/mx-async-autoprop-payload': { cells: ['error-exit:ctx=async;exit=autoprop'] },
  '09-errors/matrix/mx-async-throw-new-from-catch': { cells: ['error-exit:ctx=async;exit=throw-new'] },
  '09-errors/matrix/mx-async-return-from-catch': {
    cells: ['error-exit:ctx=async;exit=return-value'],
    note: 'return a value from the arm: flush live slots, await-lift temps',
  },
  '09-errors/matrix/mx-async-catch-return-error': {
    cells: ['error-exit:ctx=async;exit=return-error'],
    note: 'return e as VALUE through the state machine: hoisted slot classified by its free fn + release-on-overwrite at extraction (#432)',
  },
  '09-errors/matrix/mx-async-value-slot-dropped': {
    cells: ['error-exit:ctx=async;exit=value-slot'],
    note: 'bare await in try drops the value arm — happy-path release after the divert (#432)',
  },
  '09-errors/matrix/mx-async-finally-no-catch': { cells: ['error-exit:ctx=async;exit=finally-no-catch'] },
  '09-errors/matrix/mx-async-nested-finally-divert': {
    cells: ['throw-site:ctx=async;site=nested-try'],
    note: '#448: catchless inner try inside an enclosing try/catch of the same state machine — no false E415; the awaited error repacks into the outer arm slot (finally first) — after=0',
  },
  '09-errors/matrix/mx-async-finally-with-catch': {
    cells: ['error-exit:ctx=async;exit=finally-with-catch'],
    note: 'finally-local hoisted into a state field inside a loop — drop-on-overwrite covers every round but the last (#433)',
  },
  '09-errors/matrix/mx-async-multi-throw-loop': {
    cells: ['error-exit:ctx=async;exit=union-catch', 'throw-site:ctx=async;site=top'],
    note: 'union-catch arm: OR-of-tags guard + TscError base borrow, Result_free owns per round (#434); try body = single top-site awaited throw (#447 E1)',
  },
  // #445: Promise.all value arms own themselves through the group bind.
  '10-async/promise-all/group-extract-string-loop': {
    cells: ['error-exit:ctx=async;exit=value-slot'],
    note: 'destructured group value arms in promoted slots: release-on-overwrite + _cleanup, loop x3 after=0 (#445)',
  },
  '10-async/promise-all/group-extract-string-divert': {
    cells: ['error-exit:ctx=async;exit=group-divert'],
    note: 'fail-fast divert releases the settled ok siblings (guarded), the bind-slot divert wraps its goto around them (#445)',
  },
  '10-async/promise-all/tuple-string-loop': {
    cells: ['error-exit:ctx=async;exit=value-slot'],
    note: 'tuple form: t_data[N] fixedArrayFields cleanup walks 0..len-1, the rebind releases the old elements (#445)',
  },
  '10-async/async-ownership/await-string-loop-overwrite': {
    cells: ['error-exit:ctx=async;exit=value-slot'],
    note: 'single local-bind of a value arm in a loop — the promoted slot owns it (#432 path locked as the #445 hole-2 gold)',
  },

  // -----------------------------------------------------------------------
  // spawn-join — 09-errors/matrix mx-spawn-* (#355 p.13)
  // -----------------------------------------------------------------------
  '09-errors/matrix/mx-spawn-throw-join-try': { cells: ['spawn-join:route=join-in-try'] },
  '09-errors/matrix/mx-spawn-throw-join-propagate': { cells: ['spawn-join:route=join-autoprop'] },
  '09-errors/matrix/mx-spawn-throw-observed': { cells: ['spawn-join:route=join-observed-e415'] },
  '09-errors/matrix/mx-spawn-throw-join-errclass': { cells: ['spawn-join:route=join-errclass-e415'] },
  '09-errors/matrix/mx-spawn-throw-join-happy': { cells: ['spawn-join:route=join-happy'] },
  '09-errors/matrix/mx-spawn-throw-payload-freed': { cells: ['spawn-join:route=worker-payload-freed'] },
  '09-errors/matrix/mx-spawn-throw-skips-rest': { cells: ['spawn-join:route=worker-skips-rest'] },
  '09-errors/matrix/mx-spawn-ok-env-freed': { cells: ['spawn-join:route=env-freed-nonthrows'] },

  // -----------------------------------------------------------------------
  // cascade + platform arms
  // -----------------------------------------------------------------------
  '09-errors/matrix/mx-container-array-of-errors': { cells: ['cascade:what=array-element-class'] },
  '09-errors/matrix/mx-container-class-error-field': { cells: ['cascade:what=class-field'] },
  '09-errors/matrix/mx-container-closure-capture': { cells: ['cascade:what=closure-capture'] },
  '09-errors/matrix/mx-avr-throw-catch': {
    cells: ['error-path:platform=avr-no-heap'],
    note: 'no malloc/free on the error path; ring-pool strings; release is a no-op',
  },

  // -----------------------------------------------------------------------
  // move — 04-ownership/ownership (#447 E2). Transfer positions (assign/arg/
  // return) destroy the source; store positions (class-field store, array
  // push) retain a copy and stay legal from any readable source. Bug-blocked
  // cells live in MOVE_NA until their fixes land (#451/#453).
  // -----------------------------------------------------------------------
  '04-ownership/ownership/move-assign': { cells: ['move:src=local;pos=assign'] },
  '04-ownership/ownership/move-to-fn': {
    cells: ['move:src=local;pos=arg', 'borrow-arg:src=let;param=owned'],
    note: 'same pose through two axes: a let owner moves into an owned param',
  },
  '04-ownership/ownership/move-local-return': { cells: ['move:src=local;pos=return'] },
  '04-ownership/ownership/move-local-field': {
    cells: ['move:src=local;pos=field'],
    note: 'copy-store: retained copy into the field, free-old on overwrite',
  },
  '04-ownership/ownership/fwd-array-elem-order': { cells: ['move:src=local;pos=elem'] },
  '04-ownership/ownership/move-param-let': { cells: ['move:src=param;pos=assign'] },
  '04-ownership/ownership/move-param-arg': { cells: ['move:src=param;pos=arg'] },
  '04-ownership/ownership/move-param-return': { cells: ['move:src=param;pos=return'] },
  '04-ownership/ownership/ctor-array-param-field': {
    cells: ['move:src=param;pos=field'],
    note: 'ctor param into an array field: memcpy + free of the param handle — a true move',
  },
  '04-ownership/ownership/move-param-elem': { cells: ['move:src=param;pos=elem'] },
  '04-ownership/ownership/err-move-from-const': { cells: ['move:src=const;pos=assign'] },
  '04-ownership/ownership/err-field-move-let-const-array-e003': {
    cells: ['move:src=const;pos=assign'],
    note: 'const-owned field read joins the const axis: E003, not E007',
  },
  '04-ownership/ownership/err-move-const-arg-e003': {
    cells: ['move:src=const;pos=arg', 'borrow-arg:src=const;param=owned'],
  },
  '04-ownership/ownership/move-const-return': {
    cells: ['move:src=const;pos=return'],
    note: 'legal move-out at return: the frame dies with the binding (#454 pins it)',
  },
  '04-ownership/ownership/move-const-field': {
    cells: ['move:src=const;pos=field'],
    note: 'copy-store stays legal: retain-copy into the field, const keeps its value',
  },
  '04-ownership/ownership/err-move-const-elem-e003': { cells: ['move:src=const;pos=elem'] },
  '04-ownership/ownership/err-move-from-ref': { cells: ['move:src=ref;pos=assign'] },
  '04-ownership/ownership/err-ref-return-e016': {
    cells: ['move:src=ref;pos=return'],
    note: '#451: borrow returned by value — E016 instead of invalid C (pointer as value)',
  },
  '04-ownership/ownership/err-mut-return-e016': {
    cells: ['move:src=ref;pos=return'],
    note: '#451: same E016 contract for a Mut<T> source (ref axis covers the borrow family)',
  },
  '04-ownership/ownership/err-arc-return-e016': {
    cells: ['move:src=ref;pos=return'],
    note: '#451: same E016 contract for an Arc<T> source',
  },
  '04-ownership/ownership/err-ref-return-throws-e016': {
    cells: ['move:src=ref;pos=return'],
    note: '#458: the E016 gate holds inside a throws function (reads origRetType, not the Result struct)',
  },
  '04-ownership/ownership/err-ref-field-store-e016': {
    cells: ['move:src=ref;pos=field'],
    note: '#451: borrow stored into an owned-by-value field — E016',
  },
  '04-ownership/ownership/err-ref-elem-push-e016': {
    cells: ['move:src=ref;pos=elem'],
    note: '#451: borrow pushed into an owned-by-value element slot — E016',
  },
  // #452 nested T[][] pushes: the Index/Member error poses (err-nested-elem-
  // push-e009, err-nested-field-push-e007) stay OUT of the map — their cells
  // (elem/elem, field/elem) carry the FLAT contract ('ok', retain-copy), and
  // the audit forbids mixed kinds in one cell. The nested semantics live in
  // the matrix's move-axis comment (ownership.ts) and the corpus phase.
  '08-collections/arrays/nested-arr-elem-push': {
    cells: ['move:src=local;pos=elem'],
    note: '#452: nested T[][] push from a let Ident — a legal move: generated push/free emitters, source zeroed after the store',
  },
  '04-ownership/ownership/move-fieldparam-field': {
    cells: ['move:src=field-param;pos=field'],
    note: '#453: retain-copy field store from param-owned (o.inner) and this-owned (this.inner) sources — same sound store let/const owners emit; the probe-era E003 was the const-argument call contract',
  },
  '04-ownership/ownership/err-ref-to-owned-call': {
    cells: ['move:src=ref;pos=arg', 'borrow-arg:src=ref;param=owned'],
    note: 'Ref<T> into an owned param: E016, the borrow cannot transfer',
  },
  '04-ownership/ownership/move-field': {
    cells: ['move:src=field;pos=assign'],
    note: 'let-init from a let/global-owned field: retain-copy for string fields',
  },
  '04-ownership/ownership/move-field-let-array': {
    cells: ['move:src=field;pos=assign'],
    note: 'array-field read: handle move + memset zero-out of the owner slot',
  },
  '04-ownership/ownership/err-field-move-arg-local-e007': { cells: ['move:src=field;pos=arg'] },
  '04-ownership/ownership/err-field-move-return-local-e007': { cells: ['move:src=field;pos=return'] },
  '04-ownership/ownership/move-field-to-field': {
    cells: ['move:src=field;pos=field'],
    note: 'store-to-store from a let-owned field: retain-copy + free-old on the target',
  },
  '04-ownership/ownership/move-field-elem': { cells: ['move:src=field;pos=elem'] },
  '04-ownership/ownership/err-field-move-let-param-e007': { cells: ['move:src=field-param;pos=assign'] },
  '04-ownership/ownership/err-field-move-arg-this-e007': { cells: ['move:src=field-param;pos=arg'] },
  '04-ownership/ownership/err-field-move-return-param-e007': {
    cells: ['move:src=field-param;pos=return'],
    note: 'let-this/let-param-array/return-this(-array) variants pin the same cell',
  },
  '04-ownership/ownership/move-fieldparam-elem': {
    cells: ['move:src=field-param;pos=elem'],
    note: 'push retains a copy of this.inner — sound from a param/this owner (unlike the class-field store, #453)',
  },
  '04-ownership/ownership/err-move-from-array': {
    cells: ['move:src=elem;pos=assign'],
    note: 'const-init from a[i]: E009, the array keeps the value',
  },
  '04-ownership/ownership/err-field-array-assign-elem-e009': {
    cells: ['move:src=elem;pos=assign'],
    note: 'same E009 with an array-field destination',
  },
  '04-ownership/ownership/err-elem-move-arg-e009': { cells: ['move:src=elem;pos=arg'] },
  '04-ownership/ownership/err-elem-move-return-e009': { cells: ['move:src=elem;pos=return'] },
  '04-ownership/ownership/move-elem-field-class': {
    cells: ['move:src=elem;pos=field'],
    note: 'xs[0] into a class field: retain-copy, the array keeps the element',
  },
  '04-ownership/ownership/move-elem-elem-flat': {
    cells: ['move:src=elem;pos=elem'],
    note: 'flat-array push keeps the retain-copy sound; nested arrays are blocked by #452',
  },

  // pos=throw (#437) — ownership leaves via the error exit, so the exit
  // guarantees the destructiveness (like return, unlike assign/arg): local/
  // param/const move out soundly, a Ref handle refuses, field/field-param/
  // elem reads are borrows and stay with the owner.
  '09-errors/try-catch/sync-throw-ident-catch': {
    cells: ['move:src=local;pos=throw'],
    note: 'owned let thrown into the arm slot (#436 divert); the re-read death is pinned by err-throw-read-after-e002',
  },
  '04-ownership/ownership/throw-param-owned': {
    cells: ['move:src=param;pos=throw'],
    note: 'by-value param moves out of the dying callee frame',
  },
  '04-ownership/ownership/throw-const-owned': {
    cells: ['move:src=const;pos=throw'],
    note: 'legal move-out like return (NO E003 — the frame dies with the throw)',
  },
  '04-ownership/ownership/err-throw-ref-e415': {
    cells: ['move:src=ref;pos=throw'],
    note: 'a Ref<T> handle is not an Error class — the throws-contract guard refuses',
  },
  '09-errors/throws-upcast/throw-borrowed-member': {
    cells: ['move:src=field;pos=throw'],
    note: 'borrow retain-copy (#375): the message reference is retained, the owner keeps the payload',
  },
  '09-errors/try-catch/sync-throw-borrowed-catch-throws-fn': {
    cells: ['move:src=field-param;pos=throw'],
    note: 'param-owned field read — same borrow retain-copy, owner readable after the catch',
  },
  '09-errors/matrix/mx-sync-rethrow-array-elem': {
    cells: ['move:src=elem;pos=throw'],
    note: 'element re-throw — borrow retain-copy, the array keeps the element',
  },

  // -----------------------------------------------------------------------
  // borrow-arg — 04-ownership/ownership (#447 E3a). The spec's 5x4 caller/
  // callee compatibility table (04-borrow.md): owners feed their kind and
  // downgrade, borrows re-borrow only. let/const -> Arc cells live in
  // BORROW_ARG_NA until #455 lands (silent invalid C).
  // -----------------------------------------------------------------------
  '04-ownership/ownership/mut-to-ref': {
    cells: ['borrow-arg:src=let;param=mut', 'borrow-arg:src=let;param=ref'],
    note: 'one let owner feeding both borrow kinds: Mut write + Ref read',
  },
  '04-ownership/ownership/mut-from-let': {
    cells: ['borrow-arg:src=let;param=mut', 'borrow-local:kind=mut;from=let'],
    note: 'fill(nums): a let array owner lends a Mut — same pose through two axes',
  },
  '04-ownership/ownership/const-to-ref-call': { cells: ['borrow-arg:src=const;param=ref'] },
  '04-ownership/ownership/err-const-to-mut-call-e013': { cells: ['borrow-arg:src=const;param=mut'] },
  '04-ownership/ownership/ref-reborrow-call': {
    cells: ['borrow-arg:src=ref;param=ref'],
    note: 'Ref pass-through: an immutable borrow re-borrows as immutable',
  },
  '04-ownership/ownership/err-ref-to-mut-call': { cells: ['borrow-arg:src=ref;param=mut'] },
  '04-ownership/ownership/err-ref-to-shared-call-e015': { cells: ['borrow-arg:src=ref;param=arc'] },
  '04-ownership/ownership/err-let-to-shared-call-e015': {
    cells: ['borrow-arg:src=let;param=arc'],
    note: '#455: a plain owned value is not an Arc handle — E015 at the call site',
  },
  '04-ownership/ownership/err-const-to-shared-call-e015': {
    cells: ['borrow-arg:src=const;param=arc'],
    note: '#455: same rejection from a const owner',
  },
  '04-ownership/ownership/mut-to-ref-call': {
    cells: ['borrow-arg:src=mut;param=ref'],
    note: 'Mut downgrade: a mutable borrow lends a read-only view',
  },
  '04-ownership/ownership/mut-reborrow-call': {
    cells: ['borrow-arg:src=mut;param=mut'],
    note: 'Mut re-borrow; the caller binding stays readable after the scope ends',
  },
  '04-ownership/ownership/err-mut-to-owned-call-e016': { cells: ['borrow-arg:src=mut;param=owned'] },
  '04-ownership/ownership/err-mut-to-shared-call': { cells: ['borrow-arg:src=mut;param=arc'] },
  '04-ownership/arc/shared-to-ref': {
    cells: ['borrow-arg:src=arc;param=ref'],
    note: 'Arc downgrade: view(x) borrows a Ref off the shared handle',
  },
  '04-ownership/arc/err-shared-to-mut': { cells: ['borrow-arg:src=arc;param=mut'] },
  '04-ownership/ownership/err-arc-to-owned-call-e016': { cells: ['borrow-arg:src=arc;param=owned'] },
  '04-ownership/ownership/arc-to-shared-call': {
    cells: ['borrow-arg:src=arc;param=arc'],
    note: 'Arc re-share: the handle passes on without ownership transfer',
  },

  // -----------------------------------------------------------------------
  // borrow-prim — E128 (#292, #447 E3a): Ref/Mut of a standalone primitive
  // is rejected in all three positions; the deny-set spans boolean/char/d32
  // (wider than E106). Borrowing inside complex types stays legal elsewhere.
  // -----------------------------------------------------------------------
  '04-ownership/ownership/err-ref-param-primitive': { cells: ['borrow-prim:pos=param;kind=ref'] },
  '04-ownership/ownership/err-mut-param-primitive': { cells: ['borrow-prim:pos=param;kind=mut'] },
  '04-ownership/ownership/err-ref-param-boolean': {
    cells: ['borrow-prim:pos=param;kind=ref'],
    note: 'deny-set width: boolean joins i32 in the E128 rejection',
  },
  '04-ownership/ownership/err-mut-param-char': {
    cells: ['borrow-prim:pos=param;kind=mut'],
    note: 'deny-set width: char joins i32 in the E128 rejection',
  },
  '04-ownership/ownership/err-ref-local-ident-primitive': { cells: ['borrow-prim:pos=local;kind=ref'] },
  '04-ownership/ownership/err-mut-local-ident-primitive': { cells: ['borrow-prim:pos=local;kind=mut'] },
  '04-ownership/ownership/err-ref-local-d32': {
    cells: ['borrow-prim:pos=local;kind=ref'],
    note: 'deny-set width: d32 joins the E128 rejection',
  },
  '04-ownership/ownership/err-ref-capture-primitive': { cells: ['borrow-prim:pos=capture;kind=ref'] },
  '04-ownership/ownership/err-mut-capture-primitive': { cells: ['borrow-prim:pos=capture;kind=mut'] },

  // -----------------------------------------------------------------------
  // borrow-local — 04-ownership/ownership (#447 E3b). Mut tracking rules 1-3
  // (04-borrow.md): Mut needs a mutable owner with no live borrow (E012/
  // E013/E014), const still lends Ref, const-owned fields lend nothing
  // (E018). ref|mut-active lives in BORROW_LOCAL_NA until #456 lands.
  // -----------------------------------------------------------------------
  '04-ownership/ownership/ref-from-let': { cells: ['borrow-local:kind=ref;from=let'] },
  '04-ownership/ownership/ref-from-const': {
    cells: ['borrow-local:kind=ref;from=const'],
    note: 'immutability is not exclusivity: the E013 ban is Mut-only',
  },
  '04-ownership/ownership/multi-ref-ok': {
    cells: ['borrow-local:kind=ref;from=ref-active'],
    note: 'rule 3: live Refs coexist on the same value',
  },
  '04-ownership/ownership/err-ref-field-borrow': { cells: ['borrow-local:kind=ref;from=field-const'] },
  '04-ownership/ownership/err-mut-from-const': { cells: ['borrow-local:kind=mut;from=const'] },
  '04-ownership/ownership/err-mut-var-const': {
    cells: ['borrow-local:kind=mut;from=const'],
    note: 'Mut-var binding pose of the same E013 cell',
  },
  '04-ownership/ownership/err-mut-while-ref': { cells: ['borrow-local:kind=mut;from=ref-active'] },
  '04-ownership/ownership/err-ref-while-mut-e014': {
    cells: ['borrow-local:kind=ref;from=mut-active'],
    note: '#456: rule 2 is symmetric — a Ref over a live Mut refuses with the same E014',
  },
  '04-ownership/ownership/ref-after-dead-mut': {
    cells: ['borrow-local:kind=ref;from=let'],
    note: '#456 scope-release pin: the Mut dies with its block, the owner lends a Ref again right after',
  },
  '04-ownership/ownership/err-mut-while-ref-active': {
    cells: ['borrow-local:kind=mut;from=ref-active'],
    note: 'Mut argument while a Ref is live in scope — same E014 cell',
  },
  '04-ownership/ownership/err-mut-var-while-ref': {
    cells: ['borrow-local:kind=mut;from=ref-active'],
    note: 'Mut-var binding under a live Ref — same E014 cell',
  },
  '04-ownership/ownership/err-mut-and-ref': {
    cells: ['borrow-local:kind=mut;from=ref-active'],
    note: 'read(b) then mutate(b) — same E014 cell',
  },
  '04-ownership/ownership/err-double-mut': { cells: ['borrow-local:kind=mut;from=mut-active'] },
  '04-ownership/ownership/err-mut-var-double': {
    cells: ['borrow-local:kind=mut;from=mut-active'],
    note: 'Mut-var double binding — same E012 cell',
  },
  '04-ownership/ownership/err-mut-field-borrow': { cells: ['borrow-local:kind=mut;from=field-const'] },

  // -----------------------------------------------------------------------
  // borrow-return — 04-ownership/ownership (#447 E3b). Rule 2 (04-borrow.md):
  // only a caller-owned parameter may lend out of a frame; locals and
  // elements dangle (E- ref/mut return rejections).
  // -----------------------------------------------------------------------
  '04-ownership/ownership/return-ref-param': { cells: ['borrow-return:ret=ref;src=param'] },
  '04-ownership/ownership/ref-return-single': {
    cells: ['borrow-return:ret=ref;src=param', 'borrow-quarantine:ret=ref;act=via-result'],
    note: 'param lends out; the source is untouched, acts go via the result',
  },
  '04-ownership/ownership/err-return-ref-local': { cells: ['borrow-return:ret=ref;src=local'] },
  '04-ownership/ownership/err-return-ref-index': { cells: ['borrow-return:ret=ref;src=index'] },
  '04-ownership/ownership/err-return-mut-local': { cells: ['borrow-return:ret=mut;src=local'] },
  '04-ownership/ownership/mut-return-single': {
    cells: ['borrow-return:ret=mut;src=param', 'borrow-quarantine:ret=mut;act=via-result'],
    note: 'param lends out; m.x = 10 writes through the result, not the source',
  },
  '04-ownership/ownership/err-return-mut-index': { cells: ['borrow-return:ret=mut;src=index'] },

  // -----------------------------------------------------------------------
  // borrow-quarantine — 04-ownership/ownership (#447 E3b). Conservative
  // Union (04-borrow.md): Ref-return blocks only writes (E010); Mut-return
  // blocks every source access (E011) until the code goes via the result or
  // the borrow's scope releases.
  // -----------------------------------------------------------------------
  '04-ownership/ownership/ref-quarantine-read': {
    cells: ['borrow-quarantine:ret=ref;act=read'],
    note: 'plain source read stays legal under a Ref-return borrow',
  },
  '04-ownership/ownership/ref-quarantine-method': {
    cells: ['borrow-quarantine:ret=ref;act=method'],
    note: 'read-only member (arr.length) on the source stays legal',
  },
  '04-ownership/ownership/ref-return-multi-blocks': { cells: ['borrow-quarantine:ret=ref;act=write'] },
  '04-ownership/ownership/ref-return-multi-source': {
    cells: ['borrow-quarantine:ret=ref;act=via-result'],
    note: 'both borrowed values used via their results — same cell as ref-return-single',
  },
  '04-ownership/ownership/ref-return-scope-release': { cells: ['borrow-quarantine:ret=ref;act=scope-release'] },
  '04-ownership/ownership/mut-return-blocks-read': { cells: ['borrow-quarantine:ret=mut;act=read'] },
  '04-ownership/ownership/mut-return-blocks-mutation': { cells: ['borrow-quarantine:ret=mut;act=write'] },
  '04-ownership/ownership/mut-return-blocks-method': { cells: ['borrow-quarantine:ret=mut;act=method'] },
  '04-ownership/ownership/mut-return-multi-blocks': {
    cells: ['borrow-quarantine:ret=mut;act=write'],
    note: 'two Mut params, one mutated — same E011 cell',
  },
  '04-ownership/ownership/mut-return-scope-release': { cells: ['borrow-quarantine:ret=mut;act=scope-release'] },

  // -----------------------------------------------------------------------
  // borrow-await — 10-async/borrow-await (#447 E3b). Rule 4 (04-borrow.md):
  // a borrow never crosses a suspend point (E019), direct or through a
  // closure capture.
  // -----------------------------------------------------------------------
  '10-async/borrow-await/err-ref-across-await': { cells: ['borrow-await:kind=ref;form=direct'] },
  '10-async/borrow-await/err-mut-across-await': { cells: ['borrow-await:kind=mut;form=direct'] },
  '10-async/borrow-await/err-ref-closure-across-await': { cells: ['borrow-await:kind=ref;form=closure'] },
  '10-async/borrow-await/err-mut-closure-across-await': { cells: ['borrow-await:kind=mut;form=closure'] },

  // -----------------------------------------------------------------------
  // arc-assign — 04-ownership/arc (#447 E4). 04-arc-weak.md retain rules:
  // what the RHS is when it lands in an Arc slot. Init poses pin the base
  // rules; reassign poses (#457) pin drop-old release + the same RHS rule
  // with the slot cleanup resynced to the new ownership state.
  // -----------------------------------------------------------------------
  '04-ownership/arc/arc-create': {
    cells: ['arc-assign:rhs=new-arc;form=init'],
    note: 'let x: Arc<Node> = new Node() — a fresh block lands with refcount=1',
  },
  '04-ownership/arc/shared-retain': {
    cells: ['arc-assign:rhs=handle;form=init'],
    note: 'let b = a retains the copied handle',
  },
  '04-ownership/arc/inferred-copy-cleanup': {
    cells: ['arc-assign:rhs=call;form=init', 'arc-death:slot=retain-copy'],
    note: 'an inferred fn-result binding transfers in (no retain) and releases at scope exit',
  },
  '04-ownership/arc/inferred-clone-cleanup': {
    cells: ['arc-assign:rhs=clone;form=init'],
    note: 'let c = a.clone() — a fresh deep-copy block, refcount=1',
  },
  '04-ownership/arc/arc-field-read-init': {
    cells: ['arc-assign:rhs=field-read;form=init'],
    note: 'reading o.inner into a fresh slot is a borrow — no retain, no slot cleanup',
  },
  '04-ownership/arc/arc-reassign-new': {
    cells: ['arc-assign:rhs=new-arc;form=reassign'],
    note: '#457: drop-old release before the new tsc_arc_alloc lands (after=0)',
  },
  '04-ownership/arc/arc-reassign-handle': {
    cells: ['arc-assign:rhs=handle;form=reassign'],
    note: '#457: retain the borrowed handle + drop-old — both slots own their own ref',
  },
  '04-ownership/arc/arc-reassign-call': {
    cells: ['arc-assign:rhs=call;form=reassign'],
    note: '#457: transfer the rc=1 call result + drop-old release',
  },
  '04-ownership/arc/arc-reassign-clone': {
    cells: ['arc-assign:rhs=clone;form=reassign'],
    note: '#457: transfer the fresh clone block + drop-old release',
  },
  '04-ownership/arc/arc-reassign-field-read': {
    cells: ['arc-assign:rhs=field-read;form=reassign'],
    note: '#457: the slot turns into a borrow — no retain, its scope cleanup is removed',
  },
  '04-ownership/arc/arc-reassign-ownership-walk': {
    cells: ['arc-assign:rhs=handle;form=reassign', 'arc-assign:rhs=call;form=reassign', 'arc-assign:rhs=field-read;form=reassign'],
    note: '#457: one slot walks primary → share → primary → borrow; every transition drops the displaced ref and resyncs the cleanup',
  },

  // -----------------------------------------------------------------------
  // arc-field — 04-ownership/arc (#447 E4). The 04-arc-weak.md field table
  // (#394): stores into Arc fields and the owner's death.
  // -----------------------------------------------------------------------
  '04-ownership/arc/field-arc-ctor': {
    cells: ['arc-field:act=store-new'],
    note: 'this.inner = new Inner(...) — alloc + ctor on the block, target gets refcount fields',
  },
  '04-ownership/arc/field-arc-nullable-assign': {
    cells: ['arc-field:act=store-null'],
    note: 'a nullable Arc<T> | null field starts null and accepts the same store',
  },
  '04-ownership/arc/field-arc-heap-class': {
    cells: ['arc-field:act=owner-death'],
    note: 'the @heap owner block\'s free releases the field\'s Arc reference',
  },

  // -----------------------------------------------------------------------
  // arc-death — 04-ownership/arc (#447 E4). Primary-slot death (#394):
  // how each flavor of Arc slot pays its release.
  // -----------------------------------------------------------------------
  '04-ownership/arc/arc-new-ctor-args': {
    cells: ['arc-death:slot=owned-primary'],
    note: 'the owned primary pays X_free + tsc_arc_release at scope exit',
  },
  '04-ownership/arc/arc-empty-no-wrapper': {
    cells: ['arc-death:slot=owned-empty'],
    note: 'an empty class dies with a bare release — no X_free wrapper is emitted',
  },
  '04-ownership/arc/shared-string-cleanup': {
    cells: ['arc-death:slot=owned-string-cascade'],
    note: 'the string field is released with the block — live strings back to zero',
  },

  // -----------------------------------------------------------------------
  // weak-flow — 04-ownership/arc (#447 E4). The Weak<T> lifecycle
  // (04-arc-weak.md): non-owning copies, upgrade-or-null, E022 on deref.
  // -----------------------------------------------------------------------
  '04-ownership/arc/weak-field': {
    cells: ['weak-flow:act=create'],
    note: 'new Weak<Node>(n) — a weak handle to a live Arc, no retain',
  },
  '04-ownership/arc/weak-upgrade-narrow': {
    cells: ['weak-flow:act=upgrade-live'],
    note: 'upgrade while the owner lives → strong + null-narrowing',
  },
  '04-ownership/arc/weak-null-after-drop': {
    cells: ['weak-flow:act=upgrade-dead'],
    note: 'upgrade after the owner died → null',
  },
  '04-ownership/arc/weak-null-after-free': {
    cells: ['weak-flow:act=upgrade-dead'],
    note: 'same cell after an explicit free — duplicate pose',
  },
  '04-ownership/arc/weak-upgrade-after-drop': {
    cells: ['weak-flow:act=upgrade-dead'],
    note: 'same cell, upgrade invoked after the drop — duplicate pose',
  },
  '04-ownership/arc/weak-upgrade-null-after-scope': {
    cells: ['weak-flow:act=upgrade-dead'],
    note: 'same cell, the owner died by scope exit — duplicate pose',
  },
  '04-ownership/arc/weak-inline-upgrade': {
    cells: ['weak-flow:act=upgrade-cond'],
    note: 'inline w.upgrade() in an if-condition',
  },
  '04-ownership/arc/weak-double-upgrade': {
    cells: ['weak-flow:act=upgrade-double'],
    note: 'two sequential upgrades both succeed',
  },
  '04-ownership/arc/weak-field-owner-death': {
    cells: ['weak-flow:act=owner-death'],
    note: 'the owner\'s death releases its Weak slot — weakcount drops, after=0',
  },
  '04-ownership/arc/err-weak-deref': { cells: ['weak-flow:act=deref-err'] },

  // -----------------------------------------------------------------------
  // arc-reject — 04-ownership (#447 E4). Wrapper misuse that must not
  // compile (04-arc-weak.md): E106/E121/E016/E416/E301.
  // -----------------------------------------------------------------------
  '04-ownership/arc/err-arc-heap-class': { cells: ['arc-reject:what=heap-class'] },
  '04-ownership/arc/err-weak-pool-class': { cells: ['arc-reject:what=pool-weak'] },
  '04-ownership/ownership/err-shared-primitive': {
    cells: ['arc-reject:what=primitive'],
    note: 'Arc<i32> — E106',
  },
  '04-ownership/ownership/err-weak-primitive': {
    cells: ['arc-reject:what=primitive'],
    note: 'same E106 cell from the Weak side — duplicate pose',
  },
  '04-ownership/arc/err-shared-unknown-type': { cells: ['arc-reject:what=unknown-type'] },
  '04-ownership/arc/err-arc-move-method': { cells: ['arc-reject:what=move-method'] },
  '04-ownership/arc/err-print-composite': { cells: ['arc-reject:what=print'] },
  '04-ownership/arc/err-shared-no-alloc': { cells: ['arc-reject:what=alloc-none'] },

  // -----------------------------------------------------------------------
  // arc-escape — 04-ownership/ownership (#447 E4). Returning shared handles
  // (04-arc-weak.md): an Arc return retains, a Weak return copies — neither
  // quarantines the source (no E010/E011; the refcount keeps it alive).
  // -----------------------------------------------------------------------
  '04-ownership/ownership/shared-return-no-borrow': {
    cells: ['arc-escape:ret=arc'],
    note: 'the source stays accessible after the Arc return',
  },
  '04-ownership/arc/shared-retained-on-return': {
    cells: ['arc-escape:ret=arc'],
    note: 'same cell — retained-on-return pose, duplicate',
  },
  '04-ownership/ownership/weak-return-no-borrow': {
    cells: ['arc-escape:ret=weak'],
    note: 'the source stays accessible after the Weak return',
  },

  // -----------------------------------------------------------------------
  // clone-form — 04-ownership/clone (#447 E5). 04-clone.md: two syntaxes,
  // one deep-copy semantics — a value class returns a new X, @heap and Arc
  // targets allocate a fresh block with the header reset.
  // -----------------------------------------------------------------------
  '04-ownership/clone/method-clone-auto': {
    cells: ['clone-form:target=value;entry=method'],
    note: 'derived X_clone through .clone()',
  },
  '04-ownership/clone/clone-runnable': {
    cells: ['clone-form:target=value;entry=fn'],
    note: 'structuredClone(x) on a value class — both source and copy alive',
  },
  '04-ownership/clone/trivial-clone': {
    cells: ['clone-form:target=value;entry=fn'],
    note: 'same cell, all-primitive payload — duplicate pose',
  },
  '04-ownership/clone/heap-method-clone': {
    cells: ['clone-form:target=heap;entry=method'],
    note: 'fresh tsc_malloc block through .clone()',
  },
  '04-ownership/clone/heap-structured-clone': {
    cells: ['clone-form:target=heap;entry=fn'],
    note: 'the same pointer-form semantics through structuredClone()',
  },
  '04-ownership/clone/arc-method-clone': {
    cells: ['clone-form:target=arc;entry=method'],
    note: 'fresh tsc_arc_alloc block with refcount=1 through .clone()',
  },
  '04-ownership/clone/arc-structured-clone': {
    cells: ['clone-form:target=arc;entry=fn'],
    note: 'the same deep copy through structuredClone() — not a refcount bump',
  },

  // -----------------------------------------------------------------------
  // clone-payload — 04-ownership/clone (#447 E5). 04-clone.md field
  // categories: what the derived X_clone deep-copies.
  // -----------------------------------------------------------------------
  '04-ownership/clone/trivial-clone': {
    cells: ['clone-payload:what=trivial'],
    note: 'all-primitive fields — return *self',
  },
  '04-ownership/clone/clone-cascade': {
    cells: ['clone-payload:what=string-field'],
    note: 'string field retained into the copy',
  },
  '04-ownership/clone/arc-clone-fields': {
    cells: ['clone-payload:what=nested-value', 'clone-payload:what=arc-nested'],
    note: 'Y_clone recursion into the nested owned class + the Arc payload re-clones owned fields',
  },
  '04-ownership/clone/deep-struct': {
    cells: ['clone-payload:what=shape'],
    note: 'shape struct — raw C copy, harmless for trivially-copyable',
  },
  '04-ownership/clone/string-clone': {
    cells: ['clone-payload:what=string-type'],
    note: 's.clone() — tsc_string_clone, the receiver owns its share',
  },
  '04-ownership/clone/array-clone': {
    cells: ['clone-payload:what=array-prim'],
    note: 'array of primitives — runtime slice copy, growth stays separate',
  },
  '04-ownership/clone/structured-clone': {
    cells: ['clone-payload:what=array-prim'],
    note: 'same cell through structuredClone(arr) — duplicate pose',
  },
  '04-ownership/clone/arr-string-clone': {
    cells: ['clone-payload:what=array-string'],
    note: 'strings — slice with per-element retain',
  },
  '04-ownership/clone/arr-class-clone': {
    cells: ['clone-payload:what=array-class'],
    note: 'Clone classes — X_clone per element',
  },
  '04-ownership/clone/heap-array-clone': {
    cells: ['clone-payload:what=array-heap'],
    note: '@heap pointers — a fresh allocation per element (#361)',
  },
  '04-ownership/clone/heap-clone-next': {
    cells: ['clone-payload:what=heap-nullable'],
    note: 'nullable self-chain — malloc + clone per link',
  },
  '04-ownership/clone/heap-destructor-cascade': {
    cells: ['clone-payload:what=heap-nullable'],
    note: 'same cell + the destructor cascades both chains — duplicate pose',
  },
  '04-ownership/clone/arc-clone-array-field': {
    cells: ['clone-payload:what=arc-array'],
    note: 'an owned array field inside the Arc payload — element-wise clone',
  },
  '04-ownership/clone/manual-clone-wins': {
    cells: ['clone-payload:what=manual'],
    note: 'a hand-written clone() wins, X_clone is not derived',
  },

  // -----------------------------------------------------------------------
  // clone-escape — 04-ownership/clone (#447 E5). 04-clone.md: clone()
  // borrows the source, so it is the legal way out of E007/E009 positions.
  // -----------------------------------------------------------------------
  '04-ownership/clone/field-clone-let-e007-escape': {
    cells: ['clone-escape:via=field-let'],
    note: 'let b = this.inner.clone(); take(b) — the copy owns its own slot',
  },
  '04-ownership/clone/field-clone-arg-e007-escape': {
    cells: ['clone-escape:via=field-arg'],
    note: 'take(this.inner.clone()) — inline, instead of E007',
  },
  '04-ownership/clone/field-array-clone-return-e007-escape': {
    cells: ['clone-escape:via=field-array-return'],
    note: 'return this.arr.clone() — tsc_array_clone instead of E007',
  },
  '04-ownership/clone/elem-array-clone-return-e009-escape': {
    cells: ['clone-escape:via=elem-return'],
    note: 'return xs[0].clone() — instead of E009',
  },

  // -----------------------------------------------------------------------
  // clone-gate — 04-ownership/clone (#447 E5). The implements-Clone gate:
  // E025 for every target x entry combination.
  // -----------------------------------------------------------------------
  '04-ownership/clone/err-method-clone-no-implements-e025': { cells: ['clone-gate:target=value;entry=method'] },
  '04-ownership/clone/err-structuredclone-no-implements-e025': { cells: ['clone-gate:target=value;entry=fn'] },
  '04-ownership/clone/err-heap-clone-no-implements-e025': { cells: ['clone-gate:target=heap;entry=method'] },
  '04-ownership/clone/err-heap-fn-clone-no-implements-e025': { cells: ['clone-gate:target=heap;entry=fn'] },
  '04-ownership/clone/err-arc-clone-no-implements-e025': { cells: ['clone-gate:target=arc;entry=method'] },
  '04-ownership/clone/err-arc-fn-clone-no-implements-e025': { cells: ['clone-gate:target=arc;entry=fn'] },
  '04-ownership/clone/err-arr-elem-clone-no-implements-e025': { cells: ['clone-gate:target=array;entry=method'] },
  '04-ownership/clone/err-arr-fn-clone-no-implements-e025': { cells: ['clone-gate:target=array;entry=fn'] },
};

// Narrow the accidental-typo surface: array-store cells in this map must be
// valid product members (compile-time check; runtime membership is asserted
// by the guard suite for every domain).
export type ArrayStoreCell = ArrayCell;
