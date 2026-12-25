import type { Assign, Argument, Expression, TypeAnn } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';

// #394: Arc<T> field/slot mechanics shared by the local-slot path (stmt/vardecl.ts),
// the field-assign interceptor (expr/assign.ts) and the owner _free cascade
// (top-level/class.ts).

// The inner class name of an Arc<T> type annotation, covering the nullable
// spelling too (`Arc<T> | null` — flatten and require Arc as the single
// non-null leaf, the same shape _nullableClassFieldInner matches). Returns
// null for everything else (Weak/Ref/plain types/multi-arm unions).
export function _arcTypeInner(ctx: CodeGenContext, ta: TypeAnn | null | undefined): string | null {
  if (!ta) return null;
  const leaves: TypeAnn[] = ta.kind === 'TypeUnion'
    ? ctx.flattenUnion(ta).filter((t: TypeAnn) =>
        !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined')) &&
        !(t.kind === 'TypeLiteral' && t.value === 'null'))
    : [ta];
  if (leaves.length !== 1) return null;
  const leaf = leaves[0];
  if (leaf.kind !== 'TypeRef' || leaf.name !== 'Arc') return null;
  const tArg = leaf.typeArgs?.[0];
  if (tArg?.kind !== 'TypeRef') return null;
  return tArg.name;
}

// Apply class field defaults right after a raw tsc_arc_alloc. tsc_arc_alloc
// calloc()s, so fields without an initializer are already zeroed — only
// fields WITH a default need an explicit assignment.
export function _emitArcFieldInits(
  ctx: CodeGenContext, p: (s: string) => void, name: string, innerType: string,
  lines: string[], depth: number,
): void {
  const fields = ctx.classes.get(innerType)?.fields;
  if (!fields) return;
  for (const f of fields as unknown as Array<{ name?: string; init?: Expression | null; typeAnn?: TypeAnn | null; _ctype?: string }>) {
    if (typeof f === 'string' || !f.init) continue;
    const prev = ctx._expectedType;
    ctx._expectedType = ctx._fieldTypeCType(f);
    const c = ctx.exprToC(f.init, lines, depth);
    ctx._expectedType = prev;
    p(`${name}->${f.name} = ${c};`);
  }
}

// #394: the death line of a live arc SLOT — a local binding that owns the
// single reference (a try-ok unwrap value, an Arc-upgrade temporary, any
// name tracked on _arcLocalStack). X_free cascades the pointee's owned
// resources before the release; _ensureClassFree decides whether the class
// owns anything at all (no resources → no function → the plain release
// stands). Call while the slot's scope is still open — the inner class
// resolves through the symbol.
export function _arcSlotReleaseC(ctx: CodeGenContext, name: string): string {
  const sym = ctx.lookup(name);
  if (!sym || !(sym.isArc || sym.isArcUpgrade)) return `tsc_arc_release(${name})`;
  const inner = sym.derefType;
  if (!inner || !ctx.classes.get(inner)?._userClass) return `tsc_arc_release(${name})`;
  ctx._ensureClassFree(inner);
  const freeFn = ctx.classes.get(inner)?._classFreeFn;
  return freeFn ? `${freeFn}(${name}); tsc_arc_release(${name})` : `tsc_arc_release(${name})`;
}

// The guarded death of an arc handle the emitter KNOWS may be NULL (a
// nullable slot or a mid-ctor zeroed field): X_free drops the pointee's
// owned resources (only when the class has any — empty bodies emit no
// function), tsc_arc_release drops the block itself. tsc_arc_release is not
// NULL-safe (the macro dereferences ptr), so the guard lives here.
export function _arcHandleDropC(ctx: CodeGenContext, innerType: string, exprC: string): string {
  ctx._ensureClassFree(innerType);
  const freeFn = ctx.classes.get(innerType)?._classFreeFn;
  return `if (${exprC} != NULL) { ${freeFn ? `${freeFn}(${exprC}); ` : ''}tsc_arc_release(${exprC}); }`;
}

// The inner Arc<T> class of a `obj.field` member read, or null when the
// member is not an Arc field (the base must be a plain Ident with a class
// ctype — the same reach _tryArcFieldAssign's handle branch allows).
export function _memberFieldArcInner(
  ctx: CodeGenContext, rhs: { object: { kind?: string; name?: string | null }; prop: string },
): string | null {
  if (rhs.object.kind !== 'Ident') return null;
  const oSym = ctx.lookup(rhs.object.name!);
  if (!oSym?.ctype) return null;
  const oT = oSym.ctype.endsWith(' *') ? oSym.ctype.slice(0, -2) : oSym.ctype;
  const oCls = ctx.classes.get(oT);
  const oFields = (oCls?.fields ?? []) as unknown as Array<{ name?: string; typeAnn?: TypeAnn | null }>;
  const oField = oFields.find((f) => f.name === rhs.prop);
  if (!oField?.typeAnn) return null;
  return _arcTypeInner(ctx, oField.typeAnn);
}

// #394: assignment into an Arc<T> class field (`o.f = ...` / `this.f = ...`
// in a ctor). The field slot owns an arc-allocated block:
//  - `new T(args)` RHS → alloc the block and run the ctor inside it
//    (`*blk = T_new(args)`); a ctor-less class takes E415 for args (mirrors
//    newToC) and field defaults for no args;
//  - `new Arc<T>()` RHS → alloc + field defaults;
//  - handle RHS (an Ident/Member that already holds an arc of the field's
//    inner type) → retained, the source keeps its own ref;
//  - `null` RHS (nullable field) → drop the old handle, store NULL;
//  - anything else (call results) → drop-old + plain transfer: the RHS is
//    assumed fresh/owned, the same contract as the array-field interceptor.
// The old handle is dropped through the primary-slot death convention
// (X_free + tsc_arc_release, NULL-guarded — a ctor-zeroed field starts NULL).
// Returns false when the LHS is not an Arc<T> member so the caller falls
// through to the generic member-assign emission.
export function _tryArcFieldAssign(
  ctx: CodeGenContext, node: Assign, lines: string[], depth: number,
): boolean {
  const left = node.left;
  if (node.op !== '=' || left.kind !== 'Member' || left.object.kind !== 'Ident') return false;
  // 'this' inside a ctor/method resolves as a symbol (func.ts defines both
  // 'this' and 'self' with the class ctype) — the plain lookup covers it.
  const objSym = ctx.lookup(left.object.name);
  if (!objSym?.ctype) return false;
  const holderT = objSym.ctype.endsWith(' *') ? objSym.ctype.slice(0, -2) : objSym.ctype;
  const cls = ctx.classes.get(holderT);
  if (!cls?._userClass) return false;
  const fields = (cls.fields ?? []) as unknown as Array<{ name?: string; typeAnn?: TypeAnn | null }>;
  const field = fields.find((f) => f.name === left.prop);
  if (!field?.typeAnn) return false;
  const innerType = _arcTypeInner(ctx, field.typeAnn);
  if (!innerType || !ctx.classes.get(innerType)?._userClass) return false;

  const p = (s: string) => lines.push(' '.repeat(ctx.indent * depth) + s);
  const l = ctx.exprToC(left, lines, depth);
  const dropOld = _arcHandleDropC(ctx, innerType, l);
  const rhs = node.right;

  // `new T(args)` / `new Arc<T>()`
  if (rhs?.kind === 'New' && (rhs.name === innerType || rhs.name === 'Arc')) {
    if (ctx._allocatorName === 'static') {
      throw ctx.errorCode('E301', rhs, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
    }
    const hasCtor = ctx.classes.get(innerType)?.methods?.some((m) => m.name === 'constructor');
    if (rhs.name === innerType && !hasCtor && (rhs.args?.length ?? 0) > 0) {
      throw ctx.errorCode('E415', rhs, { detail: `TypeError: class '${innerType}' has no constructor: 'new ${innerType}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${rhs.args!.length})` });
    }
    const blk = `_tsc_arc_${ctx.tempCount++}`;
    p(`{ ${innerType} *${blk} = tsc_arc_alloc(sizeof(${innerType}));`);
    if (rhs.name === innerType && hasCtor) {
      const argsC = (rhs.args ?? []).map((a: Argument) => ctx.exprToC(a.expr ?? a, lines, depth)).join(', ');
      p(`  *${blk} = ${innerType}_new(${argsC});`);
      // #405: X_new's {0}-based return wipes the block's _refcount=1 —
      // restore it, or a shared handle frees early (rc must be exact).
      p(`  ${blk}->_refcount = 1;`);
    } else {
      _emitArcFieldInits(ctx, (s) => p(`  ${s.replace(/^\s*/, '')}`), blk, innerType, lines, depth);
    }
    p(`  ${dropOld};`);
    p(`  ${l} = ${blk}; }`);
    return true;
  }

  // null literal (nullable field)
  if (rhs?.kind === 'Literal' && rhs.litType === 'null') {
    p(`{ ${dropOld}; ${l} = NULL; }`);
    return true;
  }

  // an existing arc handle: Ident slot or another Arc field of the same type
  const _rhsArcHandle = (): string | null => {
    if (rhs?.kind === 'Ident') {
      const sym = ctx.lookup(rhs.name);
      return sym?.isArc && sym.derefType === innerType ? ctx.exprToC(rhs, lines, depth) : null;
    }
    if (rhs?.kind === 'Member' && rhs.object.kind === 'Ident') {
      return _memberFieldArcInner(ctx, rhs) === innerType ? ctx.exprToC(rhs, lines, depth) : null;
    }
    return null;
  };
  const handleC = _rhsArcHandle();
  if (handleC !== null) {
    p(`{ if (${handleC}) tsc_arc_retain(${handleC}); ${dropOld}; ${l} = ${handleC}; }`);
    return true;
  }

  // fresh RHS (call result, w.upgrade() …): drop old, transfer ownership
  const r = ctx.exprToC(rhs!, lines, depth);
  p(`{ ${innerType} *_tsc_arc_r = ${r}; ${dropOld}; ${l} = _tsc_arc_r; }`);
  return true;
}

// #457: reassignment into an Arc<T> local slot (`x = ...` on an already
// initialized binding). The displaced reference is always dropped, and the
// new one takes ownership the way the matching init pose does:
//  - `new T(...)` / `new Arc<T>()` — alloc + ctor/field-defaults, transfer;
//  - a handle (an isArc slot of the same inner type) — retained first, the
//    source keeps its own ref (self-assign safe);
//  - a call result (incl. `.clone()`) — fresh rc=1, transferred as-is;
//  - a field read (`y = o.inner`) — a borrow: no retain, and the slot stops
//    owning (its scope cleanup is removed — the field's owner stays the
//    sole owner, mirroring the init pose);
//  - `null` — drop-old + NULL, the slot stops owning.
// The slot's scope-exit cleanup is resynced to the new ownership state on
// every path (primary: X_free + release / share: release only / borrow:
// none). Returns false when the LHS is not an Arc local so the caller falls
// through to the generic assignment emission.
export function _tryArcLocalAssign(
  ctx: CodeGenContext, node: Assign, lines: string[], depth: number,
): boolean {
  if (node.op !== '=' || node.left.kind !== 'Ident') return false;
  const sym = ctx.lookup(node.left.name);
  if (!sym?.isArc || !sym.derefType) return false;
  if (!ctx.classes.get(sym.derefType)?._userClass) return false;
  const rhs = node.right;
  if (!rhs) return false;
  const name = node.left.name;
  const inner = sym.derefType;
  const p = (s: string) => lines.push(' '.repeat(ctx.indent * depth) + s);

  // The slot's CURRENT ownership state decides the drop-old form:
  //  - borrow (a previous field-read/null reassign left it non-owning) —
  //    nothing to drop;
  //  - share (a retain copy) — release only: the pointee's owned resources
  //    belong to the primary owner;
  //  - primary (default) — the #394 death convention X_free + release.
  const _dropOldC = sym._arcBorrowSlot
    ? ''
    : sym._arcShareRef
      ? `if (${name} != NULL) { tsc_arc_release(${name}); }`
      : _arcHandleDropC(ctx, inner, name);

  // Resync the slot's scope-exit cleanup to its new ownership state.
  const _setOwnership = (state: 'primary' | 'share' | 'none') => {
    ctx._arcCleanupRemove(name);
    delete sym._arcShareRef;
    delete sym._arcBorrowSlot;
    if (state === 'primary') {
      ctx._ensureClassFree(inner);
      const freeFn = ctx.classes.get(inner)?._classFreeFn;
      ctx._registerSymCleanup(name, freeFn ? `${freeFn}(${name}); tsc_arc_release(${name})` : `tsc_arc_release(${name})`);
    } else if (state === 'share') {
      sym._arcShareRef = true;
      ctx._registerSymCleanup(name, `tsc_arc_release(${name})`);
    } else {
      sym._arcBorrowSlot = true;
    }
  };

  // `new T(args)` / `new Arc<T>()` — same alloc shapes the init pose emits
  if (rhs.kind === 'New' && (rhs.name === inner || rhs.name === 'Arc')) {
    if (ctx._allocatorName === 'static') {
      throw ctx.errorCode('E301', rhs, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
    }
    const hasCtor = ctx.classes.get(inner)?.methods?.some((m) => m.name === 'constructor');
    if (rhs.name === inner && !hasCtor && (rhs.args?.length ?? 0) > 0) {
      throw ctx.errorCode('E415', rhs, { detail: `TypeError: class '${inner}' has no constructor: 'new ${inner}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${rhs.args!.length})` });
    }
    const blk = `_tsc_arc_${ctx.tempCount++}`;
    p(`{ ${inner} *${blk} = tsc_arc_alloc(sizeof(${inner}));`);
    if (rhs.name === inner && hasCtor) {
      const argsC = (rhs.args ?? []).map((a: Argument) => ctx.exprToC(a.expr ?? a, lines, depth)).join(', ');
      p(`  *${blk} = ${inner}_new(${argsC});`);
      // #405: X_new's {0}-based return wipes the block's _refcount=1 —
      // restore it, or a shared handle frees early (rc must be exact).
      p(`  ${blk}->_refcount = 1;`);
    } else {
      _emitArcFieldInits(ctx, (s) => p(`  ${s.replace(/^\s*/, '')}`), blk, inner, lines, depth);
    }
    if (_dropOldC) p(`  ${_dropOldC};`);
    p(`  ${name} = ${blk}; }`);
    _setOwnership('primary');
    return true;
  }

  // null literal — drop-old, store NULL, stop owning
  if (rhs.kind === 'Literal' && rhs.litType === 'null') {
    p(`{ ${_dropOldC ? `${_dropOldC} ` : ''}${name} = NULL; }`);
    _setOwnership('none');
    return true;
  }

  // a handle (an isArc slot of the same inner type): retain first
  // (self-assign safe), the source keeps its own ref
  if (rhs.kind === 'Ident') {
    const rs = ctx.lookup(rhs.name);
    if (rs?.isArc && rs.derefType === inner) {
      p(`{ if (${rhs.name}) tsc_arc_retain(${rhs.name}); ${_dropOldC ? `${_dropOldC} ` : ''}${name} = ${rhs.name}; }`);
      _setOwnership('share');
      return true;
    }
    return false;
  }

  // a field read (`y = o.inner`) — a borrow: no retain, the slot stops owning
  if (rhs.kind === 'Member' && rhs.object.kind === 'Ident') {
    if (_memberFieldArcInner(ctx, rhs) === inner) {
      const rC = ctx.exprToC(rhs, lines, depth);
      p(`{ ${_dropOldC ? `${_dropOldC} ` : ''}${name} = ${rC}; }`);
      _setOwnership('none');
      return true;
    }
    return false;
  }

  // a fresh RHS (a call result, incl. `.clone()` / `w.upgrade()`): rc=1,
  // transferred as-is
  if (rhs.kind === 'Call') {
    const r = ctx.exprToC(rhs, lines, depth);
    p(`{ ${inner} *_tsc_arc_r = ${r}; ${_dropOldC ? `${_dropOldC} ` : ''}${name} = _tsc_arc_r; }`);
    _setOwnership('primary');
    return true;
  }

  return false;
}
