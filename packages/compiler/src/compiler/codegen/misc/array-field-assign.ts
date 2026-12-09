import type { Assign, Expression, VarDecl } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import {
  PRIMITIVE_IDENTS, _isOwnedArrayCType, _moveZeroableC,
  _guardArrayFieldMoveOut, _markArrayFieldMoved,
} from '../stmt/vardecl.js';

// #386: assignment into an owned Array_ field (`o.arr = ...`). The owner's
// X_free cascade now releases the field payload (see _ensureClassFree in
// top-level/class.ts), so whatever lands in the field must be heap-backed:
// a stack literal buffer or a `new T[n]` stack array would be free()d by the
// cascade — undefined behavior. This interceptor owns the whole statement:
//  - ArrayLit / `new T[n]` RHS → heapify in place (the #298 s3 idiom), the
//    field's old payload is freed first (the free macros are null/zero-safe);
//  - Ident RHS → a move: E002/E003(W008)/E004 borrow-checks, the source is
//    zeroed; a heap source transfers its cleanup registration (registerDst=
//    false — the cascade, not a scope frame, owns the field payload), a
//    stack-literal source is heap-copied;
//  - param RHS (`this.arr = a` in a ctor, `o.arr = a` in any function) →
//    heapify-copy with a per-element retain (#388): the callee never owns
//    params, so only a copy can legally land in the field;
//  - field RHS (`o2.arr = o1.arr`) → the #384 A3 field move-out guard plus
//    marking (the source field is zeroed, its cascade skips it);
//  - Index RHS of a nested owned array → E009 for non-primitive elements
//    (mirrors the let/return positions);
//  - anything else (clone(), call results) → free-old + plain transfer.
// Returns false when the LHS is not an owned-array member so the caller
// falls through to the generic member-assign emission.
export function _tryArrayFieldAssign(
  ctx: CodeGenContext, node: Assign, lines: string[], depth: number,
): boolean {
  const left = node.left;
  if (node.op !== '=' || left.kind !== 'Member' || left.object.kind !== 'Ident') return false;
  const objSym = ctx.lookup(left.object.name);
  if (!objSym?.ctype) return false;
  const holderT = objSym.ctype.endsWith(' *') ? objSym.ctype.slice(0, -2) : objSym.ctype;
  const cls = ctx.classes.get(holderT);
  const field = cls?.fields?.find((f) => f.name === left.prop);
  if (!field) return false;
  const fieldCType = ctx._fieldTypeCType(field);
  if (!_isOwnedArrayCType(fieldCType)) return false;

  const p = (s: string) => lines.push(' '.repeat(ctx.indent * depth) + s);
  const elemIdent = fieldCType.slice(6);
  const et = ctx._arrIdentToCType(elemIdent);
  ctx._ensureArrayStruct(fieldCType, et);
  // Primitive-element free macros are emitted lazily (only where a cleanup
  // or push is emitted) — every emission below references the macro, so it
  // must exist for every element type. Idempotent otherwise.
  ctx._ensureArrayFreeMacro(elemIdent, fieldCType, et);
  const dstC = ctx.exprToC(left, lines, depth);
  const freeOld = `tsc_array_free_${elemIdent}(&${dstC});`;
  // A fresh payload revives the field for later reads (E006 move-marks).
  const revive = () => {
    const i = objSym._movedFields?.indexOf(left.prop) ?? -1;
    if (i >= 0) objSym._movedFields!.splice(i, 1);
  };
  const right = node.right;

  if (right?.kind === 'ArrayLit') {
    const _prevET = ctx._expectedType;
    ctx._expectedType = et;
    const elemsC = ctx.arrayLitToC(right, et, lines, depth);
    ctx._expectedType = _prevET;
    p(freeOld);
    if (elemsC.length === 0) {
      p(`${dstC} = (${fieldCType}){0};`);
    } else {
      const buf = `_lit_${ctx.tempCount++}`;
      const heap = `_d_${ctx.tempCount++}`;
      p(`${et} ${buf}[] = {${elemsC.join(', ')}};`);
      p(`${et} *${heap} = (${et} *)_tsc_arr_data_alloc(${elemsC.length} * sizeof(${et}));`);
      p(`memcpy(${heap}, ${buf}, ${elemsC.length} * sizeof(${et}));`);
      p(`${dstC} = (${fieldCType}){.data = ${heap}, .length = ${elemsC.length}, .capacity = ${elemsC.length}};`);
    }
    revive();
    return true;
  }

  if (right?.kind === 'New' && right.arraySize != null) {
    // `o.arr = new T[n]`: heapify the backing store. This position used to
    // fall into the blind class-ctor path and emit invalid C (`o.arr =
    // Inner_new();`); vardecl's `new T[N]` stack buffer would be equally
    // unsafe under the field cascade.
    const nC = ctx.exprToC(right.arraySize, lines, depth);
    const heap = `_d_${ctx.tempCount++}`;
    p(`${et} *${heap} = (${et} *)_tsc_arr_data_alloc(${nC} * sizeof(${et}));`);
    p(`memset(${heap}, 0, ${nC} * sizeof(${et}));`);
    p(freeOld);
    p(`${dstC} = (${fieldCType}){.data = ${heap}, .length = ${nC}, .capacity = ${nC}};`);
    revive();
    return true;
  }

  if (right?.kind === 'Ident') {
    const src = ctx.lookup(right.name);
    // #388: an array param is never owned by the callee — the caller passes
    // a handle copy and keeps the cleanup (single free, spec 08). Storing it
    // into an owned field must heap-copy the payload with a per-element
    // retain (the push contract: String slots of class elements), leaving
    // the param fully usable afterwards. Params carry no `isArray` flag, so
    // without this branch they fell into the generic fallthrough below —
    // a raw handle copy the owner's cascade later released (stack literal
    // args crashed, heap args double-freed).
    if (src?._isFnParam && src.ctype === fieldCType && !src.rest) {
      const heap = `_d_${ctx.tempCount++}`;
      p(freeOld);
      p(`${et} *${heap} = (${et} *)_tsc_arr_data_alloc(${right.name}.length * sizeof(${et}));`);
      p(`memcpy(${heap}, ${right.name}.data, ${right.name}.length * sizeof(${et}));`);
      const retains = et === 'String'
        ? [`tsc_string_retain(${heap}[_ri_]);`]
        : (ctx.classes.has(et) ? ctx._classRetainCalls(et, `${heap}[_ri_]`) : []);
      if (retains.length > 0) {
        p(`for (size_t _ri_ = 0; _ri_ < ${right.name}.length; _ri_++) ${retains.join(' ')}`);
      }
      p(`${dstC} = (${fieldCType}){.data = ${heap}, .length = ${right.name}.length, .capacity = ${right.name}.length};`);
      revive();
      return true;
    }
    if (src?.isArray && src.ctype === fieldCType) {
      // Move semantics — mirrors tryArrayMoveDecl and the #360 Ident branch.
      if (src._moved) throw ctx.errorCode('E002', right, { name: right.name });
      if (src.varKind === 'const') {
        if (ctx._strictRules?.size && _moveZeroableC(ctx, fieldCType)) {
          ctx.warnCode('W008', node, { name: right.name });
        } else {
          throw ctx.errorCode('E003');
        }
      }
      if (src.isRefParam) throw ctx.errorCode('E004');
      src._moved = true;
      src._movedLine = node.line;
      src._movedSourceNode = right;
      // Heap source: its registration is dropped (registerDst=false) and the
      // handle moves — the owner's cascade is the single releaser. Stack-
      // literal source: no registration exists — heap-copy the payload,
      // never store a stack pointer in the field.
      const moved = ctx._arrayCleanupTransfer(right.name, dstC, elemIdent, false);
      p(freeOld);
      if (moved) {
        p(`${dstC} = ${right.name};`);
      } else {
        const heap = `_d_${ctx.tempCount++}`;
        p(`${et} *${heap} = (${et} *)_tsc_arr_data_alloc(${right.name}.length * sizeof(${et}));`);
        p(`memcpy(${heap}, ${right.name}.data, ${right.name}.length * sizeof(${et}));`);
        p(`${dstC} = (${fieldCType}){.data = ${heap}, .length = ${right.name}.length, .capacity = ${right.name}.length};`);
      }
      const mayZero = src.varKind === 'let'
        || (src.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, fieldCType));
      if (mayZero) p(`${right.name} = (${fieldCType}){0};`);
      revive();
      return true;
    }
  }

  if (right?.kind === 'Member' && right.object.kind === 'Ident') {
    const info = _guardArrayFieldMoveOut(ctx, node as unknown as VarDecl, right);
    if (info) {
      p(freeOld);
      p(`${dstC} = ${right.object.name}.${right.prop};`);
      _markArrayFieldMoved(ctx, p, node as unknown as VarDecl,
        right as Expression & { kind: 'Member'; object: { kind: 'Ident'; name: string }; prop: string }, info);
      revive();
      return true;
    }
  }

  if (right?.kind === 'Index') {
    // A nested owned-array element is released by its owner's own free
    // macro — aliasing it into the field would double-free under the
    // cascade. Same rule as the let/return positions (#384 A3): primitive /
    // string / ref elements are copy-safe (their owner's macro does not
    // release element payloads).
    const idxT = ctx.inferType(right.object);
    if (idxT?.startsWith('Array_')) {
      const _elem = idxT.slice(6);
      if (!PRIMITIVE_IDENTS.has(_elem) && _elem !== 'string' && !_elem.startsWith('ref_')) {
        throw ctx.errorCode('E009', right);
      }
    }
  }

  // Any other RHS (clone(), call results): free the old payload, move the
  // value in. Returned/derived arrays have no standing cleanup — the field
  // cascade becomes the single owner.
  const _prevET = ctx._expectedType;
  ctx._expectedType = fieldCType;
  const rC = ctx.exprToC(right, lines, depth);
  ctx._expectedType = _prevET;
  p(freeOld);
  p(`${dstC} = ${rC};`);
  revive();
  return true;
}
