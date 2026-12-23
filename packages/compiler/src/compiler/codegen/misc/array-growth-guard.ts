// #422: growth-mutator receiver check — arrays that do not own their
// backing store must not be grown. Kept in its own module so both call
// sites (method dispatch and the a[a.length] = v append idiom) share one
// rule without an import cycle through method-dispatch.
import type { Expression } from '@tsclang/ast';
import type { SymbolInfo } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';

// The growth mutators (push, unshift, splice-insert, resize, reallocate)
// call _tsc_arr_data_realloc on the receiver's data pointer. Receivers that
// do not own their storage: @static arrays (a fixed BSS buffer), range views
// arr[b..c] (data = src.data + start, capacity = 0 — a borrow into the
// source array; the .slice() METHOD is not one: it returns an owned deep
// copy), await Promise.all(...) results (the async state machine's slot
// array, capacity 0) and T[N] fixed arrays (#438 — plain C stack/BSS
// arrays, no Array header at all). Reallocating foreign memory is UB, so
// the growth is rejected at compile time. Ident receivers carry the
// provenance on their symbol; a RangeIndex receiver IS the view itself;
// field / index receivers have no symbol row to carry provenance (a known
// gap, loud in review).
// Shared borrowed-receiver predicate: a range view (a[b..c] — either the
// receiver expression itself or the variable's initializer) or a
// Promise.all slot array borrows another structure's storage (capacity = 0,
// the growth gate above rejects growth with E426). The write path needs the
// same provenance to bound-check against length instead of capacity (#442).
export function _isBorrowedArray(sym: SymbolInfo | null): boolean {
  if (!sym) return false;
  if (sym._borrowedData) return true;
  const init = sym.initNode as Expression | undefined;
  if (init?.kind === 'RangeIndex') return true;
  const cal = init?.kind === 'Call' ? init.callee : null;
  return !!(cal?.kind === 'Member'
      && cal.prop === 'all'
      && cal.object.kind === 'Ident'
      && cal.object.name === 'Promise');
}

export function _rejectBorrowedGrowth(ctx: CodeGenContext, baseObject: Expression, sym: SymbolInfo | null, prop: string): void {
  if (baseObject.kind === 'RangeIndex') {
    const _ro = baseObject.object.kind === 'Ident' ? baseObject.object.name : 'arr';
    throw ctx.errorCode('E426', baseObject, {
      name: `${_ro}[..]`, prop,
      detail: 'a range view (a[b..c]) borrows the source array\'s storage',
    });
  }
  if (baseObject.kind !== 'Ident' || !sym) return;
  if (sym._isStaticArray) {
    throw ctx.errorCode('E426', baseObject, {
      name: baseObject.name, prop,
      detail: 'a @static array is backed by a fixed BSS buffer',
    });
  }
  // #438: a T[N] fixed array is a plain C array — no Array header, no
  // capacity field, stack/BSS storage. Growth would realloc (and free)
  // foreign memory, exactly the #422 class; the spec has always promised
  // a compile error here (08-arrays: "push/unshift недоступны").
  if (sym.isFixedArray) {
    throw ctx.errorCode('E426', baseObject, {
      name: baseObject.name, prop,
      detail: 'a T[N] fixed array has a compile-time size — its storage is a plain C array',
    });
  }
  if (_isBorrowedArray(sym)) {
    throw ctx.errorCode('E426', baseObject, {
      name: baseObject.name, prop,
      detail: sym._borrowedData
        ? 'the value is a range view / state-machine slot, not an owned array'
        : 'the initializer borrows another array\'s storage (range view / Promise.all)',
    });
  }
}
