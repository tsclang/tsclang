import type { Assign, Expression } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { resolveDecimalBase } from '../types/decimal.js';
import { _isArcPtrType } from '../types/helpers.js';
import { _isBorrowedArray, _rejectBorrowedGrowth } from './array-growth-guard.js';

// #404: element write `arr[i] = v` into an owning Array_ — this interceptor
// owns the whole statement for every element type. Before it, the write fell
// through to the raw-slot shapes (`&(arr.data[i])` for String / value-class
// elements, a bare `arr.data[i] = v` for PODs), which:
//  - never grew length, so the free loop missed the element (silent leak)
//    and `arr.length` lied;
//  - released the UNINITIALIZED slot on the first legal write (the create
//    macros malloc without zeroing) — UB on the happy path;
//  - wrote silently past capacity on a runtime index — buffer overflow.
// The interceptor emits, through tsc_array_set_checked_<T> (_ensureArraySetCheckedMacro):
//  - `i < length` → replace: the old element is released inside the macro;
//  - `i == length && i < capacity` → write + length++ (capacity-then-fill);
//  - anything else → E405 panic for write (mirrors get_checked).
// The `a[a.length] = v` TS append idiom routes to the push macro for ALL
// element types — the String slot-branch in assign.ts used to win over the
// push path for String elements and the appended element was lost.
// Returns false when the LHS is not an owning-array index so the caller
// falls through to the generic emission.
export function _tryArrayIndexAssign(
  ctx: CodeGenContext, node: Assign, lines: string[], depth: number,
): boolean {
  if (node.op !== '=' || node.left?.kind !== 'Index') return false;
  const base = node.left.object as Expression;
  let arrSym: ReturnType<CodeGenContext['lookup']> = null;
  let arrL: string;
  if (base.kind === 'Ident') {
    const sym = ctx.lookup(base.name);
    // #438: `a[a.length] = v` on a T[N] fixed array is the growth idiom in
    // disguise — run the same non-owning-data gate as the method forms
    // before the fall-through (the raw C store would write past the
    // compile-time size silently).
    if (sym?.isFixedArray && node.left.index?.kind === 'Member' && node.left.index.prop === 'length'
        && _sameExpr(node.left.index.object as Expression, base)) {
      _rejectBorrowedGrowth(ctx, base, sym, 'push');
    }
    // A by-Ref array param (`Array_T *`) is not an owned slot here — leave
    // it to the generic path (E-guards own Ref mutation elsewhere).
    if (!sym?.ctype?.startsWith('Array_') || sym.ctype.endsWith(' *') || sym.isFixedArray) return false;
    arrSym = sym;
    arrL = base.name;
    // #441: a var promoted into the async/gen state frame lives as a struct
    // field — references inside the poll body must qualify self-> (reads and
    // the _cleanup free already do; the write built the bare name and emitted
    // `&r` into a scope where no r exists — invalid C).
    if (ctx._selfCtx?.promoted.has(base.name)) arrL = `self->${base.name}`;
  } else {
    const bt = ctx.inferType(base);
    if (!bt?.startsWith('Array_') || bt.endsWith(' *')) return false;
    arrL = ctx.exprToC(base, lines, depth);
    // #442: a direct range-view receiver (`a[1..][0] = v`) — exprToC returns
    // a braced initializer, valid only in declarations; in the macro's
    // `&arr` argument position it must be the typed compound literal
    // (a C99 lvalue) for the emitted C to compile.
    if (base.kind === 'RangeIndex' && arrL.startsWith('{')) arrL = `(${bt})${arrL}`;
  }
  // #442: a borrowed receiver (range view / Promise.all slot — capacity = 0,
  // growth already E426-gated by the append-idiom check above) never takes
  // the append branch, so its true write bound is length, not capacity. The
  // capacity-bounded macro panics on EVERY index (`idx >= capacity` holds at
  // 0); the len-checked variant keeps the borrow's write path sound — the
  // store lands in the source array's element.
  const _borrowedRecv = base.kind === 'RangeIndex'
    || (base.kind === 'Ident' && _isBorrowedArray(arrSym));
  const elemIdent = arrSym ? (arrSym.elemType ?? arrSym.ctype!.slice(6)) : ctx.inferType(base)!.slice(6);
  const et = ctx._arrIdentToCType(elemIdent);
  const arrName = `Array_${elemIdent}`;
  const I = ' '.repeat(ctx.indent * depth);

  // `a[a.length] = v` — the TS append idiom: push for every element type.
  const idx = node.left.index;
  const isAppendAtLength = idx.kind === 'Member' && idx.prop === 'length'
    && _sameExpr(idx.object as Expression, base);
  ctx._ensureArrayStruct(arrName, et);
  // User-class elements have no runtime.h free/push macros — both are
  // generated (the method path ensures free only for decimal/closure).
  // #405: Arc elements — the pointer-form ident (`Node__`) is absent from
  // ctx.classes, the arc pointer form gates instead.
  if (ctx.classes.get(elemIdent) || elemIdent.startsWith('Array_') || _isArcPtrType(ctx, et)) {
    ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
  }
  _registerElemWriteCleanup(ctx, arrSym, base, elemIdent);
  if (arrSym) arrSym.arraySize = undefined;
  if (isAppendAtLength) {
    // #422: the append idiom IS the push growth path — same non-owning data
    // prohibition (static BSS buffer / borrowed view / Promise.all slot),
    // no silent sibling of the method form.
    _rejectBorrowedGrowth(ctx, base, arrSym ?? null, 'push');
    ctx._ensureArrayPushMacro(elemIdent, arrName, et);
    // #352 (W017): the append idiom stores into long-lived element storage
    // too — the old String Member/Index assign branch warned here (its
    // comment covered `a[a.length] = v`) before the push emission; keep it.
    if (et === 'String' && ctx._isHeapStringInit(node.right)) {
      ctx._warnTransientStringStore(node.right, base.kind === 'Ident' ? base.name : 'array');
    }
    const pushSym = node.right?.kind === 'Ident' ? ctx.lookup(node.right.name) : null;
    // #405: arc elements — the New RHS needs the handle expectation for the
    // arc-alloc block; an Ident borrow shares (the array retains its own
    // ref, NULL-safe short-circuit), a fresh RHS moves its single ref in.
    const _arcAppend405 = _isArcPtrType(ctx, et);
    const _prevET_append = ctx._expectedType;
    if (_arcAppend405) ctx._expectedType = et;
    const pushArgC = ctx.exprToC(node.right!, lines, depth);
    if (_arcAppend405) ctx._expectedType = _prevET_append;
    const pushWrapped = _arcAppend405 && pushSym?.isArc
      ? `(${pushArgC} && tsc_arc_retain(${pushArgC}), ${pushArgC})` : pushArgC;
    lines.push(`${I}tsc_array_push_${elemIdent}(&${arrL}, ${ctx._derefStrPtr(pushSym, pushWrapped)});`);
    return true;
  }

  // #396: a mixed-arm ternary String RHS keeps its dedicated arm-reifying
  // branch in assign.ts (one static retain decision cannot be sound for a
  // borrow arm and a fresh arm at once) — let it run.
  if (node.right?.kind === 'Ternary' && et === 'String') {
    const yesBorrow = ctx._rhsIsBorrow(node.right.yes);
    const noBorrow = ctx._rhsIsBorrow(node.right.no);
    if (yesBorrow !== noBorrow) return false;
  }

  if (_borrowedRecv) ctx._ensureArraySetLengthCheckedMacro(elemIdent, arrName, et);
  else ctx._ensureArraySetCheckedMacro(elemIdent, arrName, et);

  // #352 (W017): array elements are long-lived storage — a dynamic String
  // RHS into an element keeps the warning the old String Index branch had.
  if (et === 'String' && ctx._isHeapStringInit(node.right)) {
    ctx._warnTransientStringStore(node.right, base.kind === 'Ident' ? base.name : 'array');
  }

  const idxC = ctx.exprToC(idx, lines, depth);
  // Literal scaling/typing for the element type must flow through (a float
  // literal into a float element, decimal bases — same contract as the
  // generic assignment path).
  const prevET = ctx._expectedType;
  ctx._expectedType = resolveDecimalBase(ctx, et) ?? et;
  const r = ctx.exprToC(node.right!, lines, depth);
  ctx._expectedType = prevET;

  // A borrowed RHS (Ident/Member/Index) is retained so both owners hold
  // their own ref — same contract as the local String / field assigns; a
  // fresh RHS (literal/concat/call result) is already owned by the temp.
  let retainC = '';
  if (et === 'String') {
    if (ctx._rhsIsBorrow(node.right!)) retainC = 'tsc_string_retain(_tsc_tmp); ';
  } else if (ctx.classes.has(et)) {
    const retains = ctx._classRetainCalls(et, '_tsc_tmp');
    if (retains.length > 0 && ctx._rhsIsBorrow(node.right!)) retainC = retains.join(' ') + ' ';
  } else if (_isArcPtrType(ctx, et)) {
    // #405: a borrowed Arc handle RHS shares the ref — the array retains its
    // own (NULL-safe: tsc_arc_retain dereferences the header). A fresh RHS
    // (the New temp from the arc-alloc block, a call result) already owns
    // its single ref — retaining it would leak.
    if (ctx._rhsIsBorrow(node.right!)) retainC = 'if (_tsc_tmp) tsc_arc_retain(_tsc_tmp); ';
  }
  const _setMacro = _borrowedRecv
    ? `tsc_array_set_len_checked_${elemIdent}`
    : `tsc_array_set_checked_${elemIdent}`;
  // #442: the compound-literal receiver's braces hold commas — the
  // preprocessor would split them into extra macro arguments; the shielding
  // parens keep it one argument (the macro's `Array_T *_a_ = (arr);` body
  // strips them again). Plain `&arr` receivers stay unparenthesized.
  const _recvArg = arrL.startsWith('(') ? `(&${arrL})` : `&${arrL}`;
  lines.push(`${I}{ ${et} _tsc_tmp = ${r}; ${retainC}${_setMacro}(${_recvArg}, ${idxC}, _tsc_tmp); }`);
  return true;
}

// Structural equality for the append-idiom check (`a[a.length]` — the index
// must be `.length` of the very array being written). Textual C comparison
// would re-run exprToC and its borrow bookkeeping; shape equality is pure.
function _sameExpr(a: Expression | undefined, b: Expression | undefined): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'Ident' && b.kind === 'Ident') return a.name === b.name;
  if (a.kind === 'Member' && b.kind === 'Member') {
    return (a as { prop?: string }).prop === (b as { prop?: string }).prop
      && _sameExpr((a as { object?: Expression }).object, (b as { object?: Expression }).object);
  }
  if (a.kind === 'Index' && b.kind === 'Index') {
    return _sameExpr((a as { object?: Expression }).object, (b as { object?: Expression }).object)
      && _sameExpr((a as { index?: Expression }).index, (b as { index?: Expression }).index);
  }
  if (a.kind === 'Literal' && b.kind === 'Literal') {
    return (a as { value?: unknown }).value === (b as { value?: unknown }).value
      && (a as { litType?: string }).litType === (b as { litType?: string }).litType;
  }
  return false;
}

// The element write makes the array own payload — mirror the .push() method
// path's ownership anchor: the free registers at the array's declaration
// scope (deduped). #394 Ф2: fn params skip — the body-frame param cleanup
// already owns the release. Member bases skip: the owner's X_free cascade
// owns the field payload, no frame registration exists for fields.
function _registerElemWriteCleanup(
  ctx: CodeGenContext, arrSym: ReturnType<CodeGenContext['lookup']>, base: Expression, elemIdent: string,
): void {
  if (base.kind !== 'Ident' || !arrSym) return;
  // #441: a promoted async frame field is freed by the poll's _cleanup from
  // arrayFields; a scope-frame registration here would emit a bare `&r` into
  // the driver scope (invalid C) and free the payload a second time.
  // #442: a borrowed receiver (range view / Promise.all slot) — the SOURCE
  // owns the payload and its own cleanup releases it; registering here would
  // zero the borrow header at scope exit (harmless for PODs) but release the
  // source's owned elements once more for String/class element types.
  if (ctx._selfCtx?.promoted.has(base.name) || _isBorrowedArray(arrSym)) return;
  if (!arrSym._promotedGlobal && !arrSym._isStaticArray && !arrSym._isFnParam) {
    ctx._registerSymCleanup(base.name, `tsc_array_free_${elemIdent}(&${base.name})`);
  }
}
