import type { Assign, ClassMember, Binary } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { isDecimal, resolveDecimalBase } from '../types/decimal.js';
import { _enumToStringExpr } from '../calls/conversion.js';
import { _checkClassMember } from '../misc/emit-helpers.js';
import { _moveZeroableC } from '../stmt/vardecl.js';
import { classInitLiteral } from '../misc/new-expr.js';
import { _tryArrayFieldAssign } from '../misc/array-field-assign.js';
import { _tryArrayIndexAssign } from '../misc/array-index-assign.js';
import { _tryArcFieldAssign, _tryArcLocalAssign } from '../misc/arc-helpers.js';
// assign.ts
  // Assignment
export function assignToC(ctx: CodeGenContext, node: Assign, lines: string[], depth: number): string | null {
    // Generator .next() assignment: r = g.next() → r = genFn_next(&g, args);
    if (node.right?.kind === 'Call' && node.right.callee?.kind === 'Member'
        && node.right.callee.prop === 'next') {
      const objName = (node.right.callee.object as { name?: string })?.name;
      const sym = objName ? ctx.lookup(objName) : null;
      if (sym?._isGenState) {
        const { callExpr } = ctx._genNextCall(sym, ctx.exprToC(node.right.callee.object, lines, depth));
        const leftC = ctx.exprToC(node.left, lines, depth);
        return `${leftC} ${node.op || '='} ${callExpr}`;
      }
    }
    // Prevent assignment to arr.length or arr.capacity
    if (node.left.kind === 'Member' && node.left.object.kind === 'Ident') {
      const arrSym = ctx.lookup(node.left.object.name);
      if (arrSym?.isArray) {
        if (node.left.prop === 'length') {
          throw ctx.errorCode('E413', node, { detail: `cannot assign to "length"; use "${node.left.object.name}.resize(n)" instead` });
        }
        if (node.left.prop === 'capacity') {
          throw ctx.errorCode('E413', node, { detail: `cannot assign to "capacity"; use "${node.left.object.name}.reallocate(n)" instead` });
        }
      }
      // Check readonly field write outside constructor
      const objSym = ctx.lookup(node.left.object.name);
      if (objSym?.ctype) {
        const classDef = ctx.classes.get(objSym.ctype);
        const field = classDef?.fields?.find((f) => f.name === (node.left as { prop: string }).prop);
        if (field?.modifiers?.includes('readonly')) {
          const thisSym = ctx.lookup('this') ?? ctx.lookup('self');
          const inCtor = ctx.currentFuncName === 'new' && thisSym?.ctype === objSym.ctype;
          if (!inCtor) {
            throw ctx.errorCode('E413', node, { detail: `cannot assign to readonly field "${node.left.prop}" outside the constructor` });
          }
        }
        // #359: assigning to a member the statically-known class does not
        // declare used to emit `obj->prop` silently — uncompilable C
        const _asT = objSym.ctype.endsWith(' *') ? objSym.ctype.slice(0, -2) : objSym.ctype;
        if (ctx.classes.has(_asT)) _checkClassMember(ctx, _asT, (node.left as { prop: string }).prop, node);
        // #451: storing a borrow into an owned-by-value field emits the
        // pointer itself — invalid C. Same E016 contract as the call-argument
        // position; pointer-typed fields keep the handle (helper checks).
        if (node.op === '=') {
          const _fDef451 = classDef?.fields?.find((f) => f.name === (node.left as { prop: string }).prop);
          // _fieldTypeCType, not resolveType: the latter's opt_X side effect
          // would emit an opt struct for a nullable field (invalid-C hazard
          // this check must not introduce).
          if (_fDef451) ctx._checkBorrowIntoOwnedSlot(node.right, ctx._fieldTypeCType(_fDef451));
        }
      }
      // Borrow check: cannot mutate field while an immutable borrow is active
      if ((objSym?._refBorrowCount || 0) > 0) {
        throw ctx.errorCode('E010', node, { name: node.left.object.name });
      }
      // Mut quarantine: cannot access field while a mutable borrow return is active
      if (objSym?._mutQuarantined) {
        throw ctx.errorCode('E011', node, { name: node.left.object.name });
      }
    }
    // #386: assignment into an owned Array_ field — the whole statement is
    // owned by the field-assign interceptor (heapify / move / E009 guards);
    // the pre-checks above have already run for it.
    if (node.op === '=' && node.left.kind === 'Member' && node.left.object.kind === 'Ident') {
      if (_tryArrayFieldAssign(ctx, node, lines, depth)) return null;
      // #394: assignment into an Arc<T> field — alloc+ctor / retain /
      // drop-old, mirroring the array interceptor's whole-statement ownership
      if (_tryArcFieldAssign(ctx, node, lines, depth)) return null;
    }
    // Check readonly tuple assignment: t[n] = ...
    if (node.left.kind === 'Index' && node.left.object.kind === 'Ident') {
      const sym = ctx.lookup(node.left.object.name);
      const tupleDef = sym?.ctype ? ctx.classes.get(sym.ctype) : null;
        if (tupleDef?.readonly) throw ctx.errorCode('E413', node, { detail: 'cannot assign to readonly tuple element' });
    }
    // #404: element write into an owning Array_ — checked fill-forward set
    // (tsc_array_set_<T>) / push for the a[a.length] append idiom, for every
    // element type and both local and field bases. Must run before the
    // String/class slot branches below: those emit raw `&(arr.data[i])`
    // stores without length growth or bounds.
    if (node.op === '=' && node.left.kind === 'Index') {
      if (_tryArrayIndexAssign(ctx, node, lines, depth)) return null;
    }
    if (node.left.kind === 'Ident') {
      const sym = ctx.lookup(node.left.name);
      if (sym && sym.varKind === 'const') {
        throw ctx.errorCode('E001', node, { name: node.left.name }, {
          label: 'cannot assign to const',
        });
      }
      // #359 p2: heap owner reassigned — registered field entries are stale
      // (they would drop fields of the NEW value), unregister them.
      if (node.op === '=' && sym?._isHeap) {
        ctx._unregisterOwnerFieldEntries(node.left.name);
      }
      // String literal union: convert string literal to enum value
      if (sym && node.right?.kind === 'Literal' && node.right.litType === 'string') {
        const enumDef = ctx.classes.get(sym.ctype!);
        if (enumDef?.isStringLiteralUnion) {
          const val = node.right.value;
          if (!(enumDef.members as string[] | undefined)?.includes(val)) {
            throw ctx.errorCode('E114', node, { value: val, type: sym.ctype! });
          }
          const l = ctx.exprToC(node.left, lines, depth);
          return `${l} ${node.op} ${enumDef.enumConstPrefix ?? sym.ctype}_${val}`;
        }
      }
      // Numeric literal union: member-set check on literal assignment
      if (sym && node.right?.kind === 'Literal' && node.right.litType === 'number') {
        const enumDef = ctx.classes.get(sym.ctype!);
        if (enumDef?.isNumericLiteralUnion) {
          const val = node.right.value;
          const members = (enumDef.members as string[] | undefined) ?? [];
          if (!members.some((m) => Number(m) === Number(val))) {
            throw ctx.errorCode('E114', node, { value: val, type: sym.ctype! });
          }
        }
      }
    }
    // #457: reassignment into an Arc<T> local slot — the whole statement is
    // owned by the local-assign interceptor (retain the borrowed handle /
    // transfer the fresh source / borrow a field read; drop-old release on
    // every path, the slot's scope cleanup resynced). The const/E001 gate
    // above has already run.
    if (node.op === '=' && node.left.kind === 'Ident') {
      if (_tryArcLocalAssign(ctx, node, lines, depth)) return null;
    }
    // Weak<T> assignment: w = new Weak<T>(src) → w = tsc_weak_create(src)
    if (node.left.kind === 'Ident' && node.op === '=') {
      const sym = ctx.lookup(node.left.name);
      if (sym?.isWeak && node.right?.kind === 'New' && node.right.name === 'Weak') {
        const argC = node.right.args?.[0] ? ctx.exprToC(node.right.args[0].expr ?? node.right.args[0], lines, depth) : 'NULL';
        return `${node.left.name} = tsc_weak_create(${argC})`;
      }
    }
    // unknown reassignment: drop old, pack new
    if (node.left.kind === 'Ident' && node.op === '=') {
      const sym = ctx.lookup(node.left.name);
      if (sym?.ctype === 'tsc_unknown') {
        ctx._ensureUnknownStruct();
        const rightCtype = ctx.inferType(node.right);
        const r = ctx.exprToC(node.right, lines, depth);
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}tsc_unknown_drop(&${node.left.name});`);
        if (rightCtype === 'tsc_unknown') {
          lines.push(`${I}${node.left.name} = ${r};`);
        } else {
          const packer = ctx._unknownPackerFor(rightCtype);
          lines.push(`${I}${node.left.name} = ${packer}(${r});`);
        }
        return null;
      }
    }
    // null assignment: compile error for non-nullable, compound literal for opt_T
    if (node.op === '=' && node.right?.kind === 'Literal' && node.right.litType === 'null') {
      const leftSym = node.left.kind === 'Ident' ? ctx.lookup(node.left.name) : null;
      const leftCtype = leftSym?.ctype;
      if (leftCtype && !leftCtype.startsWith('opt_') && leftCtype !== 'void *' && leftCtype !== 'tsc_unknown' && !leftCtype.endsWith(' *')) {
        throw ctx.errorCode('E116', node);
      }
      if (leftCtype?.startsWith('opt_')) {
        if (leftSym) leftSym.optIsNull = true;
        let l;
        if (node.left.kind === 'Ident' && ctx._narrowedVars?.has(node.left.name)) {
          l = node.left.name;
        } else {
          l = ctx.exprToC(node.left, lines, depth);
        }
        return `${l} = (${leftCtype}){false, 0}`;
      }
      // #399 stage 2 §5.2: `h = null` on an owning heap/pool local is a death
      // point — free the old block / release the old slot, then store NULL
      // (the scope-exit auto-drop then no-ops on the NULL slot). Fn params are
      // not owners (the caller keeps the value) — plain store for them.
      if (node.left.kind === 'Ident' && leftCtype?.endsWith(' *') && !leftSym?._isFnParam) {
        const inner = leftCtype.slice(0, -2);
        const cls = ctx.classes.get(inner);
        if (cls?._isPool) {
          ctx._ensurePoolDrop(inner);
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${cls._poolDropFn}(${node.left.name});`);
          return `${node.left.name} = NULL`;
        }
        if (cls?._isHeap && leftSym?._isHeap) {
          const I = ' '.repeat(ctx.indent * depth);
          // #399 stage 3 §5: @arena old value — destructor only; a POD arena
          // class emits nothing (the slot still nulls).
          const _drop = ctx._heapDeathDrop(inner, node.left.name);
          if (_drop) lines.push(`${I}if (${node.left.name} != NULL) { ${_drop}; }`);
          return `${node.left.name} = NULL`;
        }
      }
    }
    // Narrowing LHS fix: use variable name directly for narrowed opt_ Ident
    let l;
    if (node.left.kind === 'Ident' && ctx._narrowedVars?.has(node.left.name)) {
      l = node.left.name;
    } else {
      l = ctx.exprToC(node.left, lines, depth);
    }
    // #399 stage 2 §5.2: pool owner reassign — release the old slot BEFORE the
    // RHS alloc lines run: the pool is a finite resource, so `p = new P()` on
    // the pool's own last occupied slot must not report exhaustion. Heap keeps
    // RHS-first (alloc new, then drop old — the pre-return hook below).
    if (node.op === '=' && node.left.kind === 'Ident' && node.right?.kind === 'New' && !node.right.arraySize) {
      const owSym = ctx.lookup(node.left.name);
      const owCtype = owSym?.ctype ?? '';
      if (owCtype.endsWith(' *') && !owSym?._isFnParam) {
        const owCls = ctx.classes.get(owCtype.slice(0, -2));
        if (owCls?._isPool) {
          ctx._ensurePoolDrop(owCtype.slice(0, -2));
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${owCls._poolDropFn}(${node.left.name});`);
        }
      }
    }
    // #396: mixed-arm ternary into a String-owned slot (`s = c ? "a"+x : s2`).
    // One static retain decision cannot be sound for both arms — classifying
    // the whole ternary as fresh breaks the borrow arm (the slot would share
    // the source's ref), as borrow leaks the fresh arm (rc 1→2, one release
    // at drop). Reify each arm instead: the borrow arm retains into the temp,
    // the fresh arm moves in as-is, so the slot takes an owned value on every
    // path. Runs before the generic RHS emit so the ternary arms are never
    // generated twice.
    if (node.op === '=' && node.right?.kind === 'Ternary'
        && (node.left.kind === 'Ident' || node.left.kind === 'Member' || node.left.kind === 'Index')) {
      const _mxLeftT = node.left.kind === 'Ident' && ctx._narrowedVars?.has(node.left.name)
        ? (ctx.lookup(node.left.name)?.ctype ?? 'int32_t')
        : ctx.inferType(node.left);
      if (_mxLeftT === 'String') {
        const t3 = node.right;
        const yesBorrow = ctx._rhsIsBorrow(t3.yes);
        const noBorrow = ctx._rhsIsBorrow(t3.no);
        if (yesBorrow !== noBorrow) {
          const condC = ctx.exprToC(t3.cond, lines, depth);
          const yesC = ctx.exprToC(t3.yes, lines, depth);
          const noC = ctx.exprToC(t3.no, lines, depth);
          const I = ' '.repeat(ctx.indent * depth);
          const I2 = I + '  ';
          if (node.left.kind === 'Index') {
            const ptr = `_tsc_ptr_${ctx.tempCount++}`;
            lines.push(`${I}{ String *${ptr} = &(${l}); String _tsc_tmp;`);
            lines.push(`${I2}if (${condC}) { _tsc_tmp = ${yesC};${yesBorrow ? ' tsc_string_retain(_tsc_tmp);' : ''} }`);
            lines.push(`${I2}else { _tsc_tmp = ${noC};${noBorrow ? ' tsc_string_retain(_tsc_tmp);' : ''} }`);
            lines.push(`${I2}tsc_string_release(*${ptr}); *${ptr} = _tsc_tmp; }`);
          } else {
            lines.push(`${I}{ String _tsc_tmp;`);
            lines.push(`${I2}if (${condC}) { _tsc_tmp = ${yesC};${yesBorrow ? ' tsc_string_retain(_tsc_tmp);' : ''} }`);
            lines.push(`${I2}else { _tsc_tmp = ${noC};${noBorrow ? ' tsc_string_retain(_tsc_tmp);' : ''} }`);
            lines.push(`${I2}tsc_string_release(${l}); ${l} = _tsc_tmp; }`);
          }
          return null;
        }
      }
    }
    // Type-directed literal emit: float field = 1.0 → 1.0f
    let r;
    if (node.right?.kind === 'Literal' && node.right.litType === 'number' && node.op === '=') {
      const leftType = ctx.inferType(node.left);
      if (leftType === 'float' || leftType === 'double') {
        r = ctx.literalToCTyped(node.right, leftType);
      }
    }
    if (r === undefined) {
      const _prevET_asn = ctx._expectedType;
      const _asnLt = ctx.inferType(node.left);
      // Decimal bases scale literals; every other LHS type must still flow
      // through — nulling it here used to strip the ObjLit context, so a DU
      // literal in an assignment emitted its tag as STR_LIT instead of the
      // tag enum constant (#355 item 7, found via the holder cascade test).
      ctx._expectedType = resolveDecimalBase(ctx, _asnLt) ?? _asnLt;
      r = ctx.exprToC(node.right, lines, depth);
      ctx._expectedType = _prevET_asn;
      // A struct-typed literal assigned to a slot is only valid C as a
      // compound literal — `h.ev = { ... }` needs the `(Ev)` cast the
      // declaration initializer form gets for free (#355 item 7).
      const _asnDef = _asnLt ? ctx.classes.get(_asnLt) : null;
      if (_asnDef?.fields && !_asnDef.isEnum && r.trim().startsWith('{')) {
        r = `(${_asnLt})${r}`;
      }
    }

    // Move tracking for `b = a` where a is Ident of owned type (opt_ref_, heap/pool ptr, or struct)
    if (node.op === '=' && node.left.kind === 'Ident' && node.right?.kind === 'Ident' && node.left.name !== node.right.name) {
      const rightSym = ctx.lookup(node.right.name);
      const leftSym = ctx.lookup(node.left.name);
      const rightCtype = rightSym?.ctype;
      // #399 stage 1: pool refs are P* — merge with the @heap move branch
      const _rightIsPoolPtr = !!rightCtype?.endsWith(' *') && !!ctx.classes.get(rightCtype.slice(0, -2))?._isPool;
      if (rightCtype && rightCtype.startsWith('opt_ref_')) {
        if (rightSym._moved) {
          throw ctx.errorCode('E002', node.right, { name: node.right.name });
        }
        if (rightSym.varKind === 'const') {
          if (ctx._strictRules?.size) {
            ctx.warnCode('W008', node, { name: node.right.name });
          } else {
            throw ctx.errorCode('E003');
          }
        }
        rightSym._moved = true;
        rightSym._movedLine = node.line;
        rightSym._movedSourceNode = node.right;
        if (rightSym.varKind === 'let') {
          const I = ' '.repeat(ctx.indent * depth);
          // Post-statement: must land AFTER the assign line itself (the
          // caller pushes the returned expression after this visitor ran).
          // find()/iter opt_ref_T is a 2-field borrow wrapper
          ctx._pushPostStmtCleanup(`${I}${node.right.name} = (${rightCtype}){false, NULL};`);
        }
      } else if (rightSym && (rightSym._isHeap || _rightIsPoolPtr)) {
        if (rightSym._moved) {
          throw ctx.errorCode('E002', node.right, { name: node.right.name });
        }
        if (rightSym.varKind === 'const') {
          if (ctx._strictRules?.size) {
            ctx.warnCode('W008', node, { name: node.right.name });
          } else {
            throw ctx.errorCode('E003');
          }
        }
        // #399 stage 2 §5.2: the destination's current value is a death point
        // too — release it before the moved-in pointer lands (the assign line
        // itself is emitted by the caller from the return value).
        if (leftSym && rightCtype && leftSym.ctype === rightCtype && !leftSym._isFnParam) {
          const I = ' '.repeat(ctx.indent * depth);
          const dstCls = ctx.classes.get(rightCtype.slice(0, -2));
          if (dstCls?._isPool) {
            ctx._ensurePoolDrop(rightCtype.slice(0, -2));
            lines.push(`${I}${dstCls._poolDropFn}(${node.left.name});`);
          } else if (dstCls?._isHeap && leftSym._isHeap) {
            // #399 stage 3 §5: @arena destination — destructor only (null =
            // POD arena, nothing to emit).
            const _drop = ctx._heapDeathDrop(rightCtype.slice(0, -2), node.left.name);
            if (_drop) lines.push(`${I}if (${node.left.name} != NULL) { ${_drop}; }`);
          }
        }
        rightSym._moved = true;
        rightSym._movedLine = node.line;
        rightSym._movedSourceNode = node.right;
        if (rightSym.varKind === 'let') {
          const I = ' '.repeat(ctx.indent * depth);
          // Post-statement: must land AFTER the assign line itself — a bare
          // lines.push here emitted `a = NULL;` before `b = a;` (#359 p2).
          ctx._pushPostStmtCleanup(`${I}${node.right.name} = NULL;`);
        }
      } else if (rightCtype && rightCtype.startsWith('Array_') && !rightCtype.endsWith(' *') && rightSym?.isArray) {
        // #360: `b = a` on arrays is a move — mirror the opt_ref_/_isHeap
        // branches: E002 / E003 / W008 on the source, mark it, zero it after
        // the assign line, and transfer the payload cleanup registration
        // from the source to the destination.
        if (rightSym._moved) {
          throw ctx.errorCode('E002', node.right, { name: node.right.name });
        }
        if (rightSym.varKind === 'const') {
          if (ctx._strictRules?.size && _moveZeroableC(ctx, rightCtype)) {
            ctx.warnCode('W008', node, { name: node.right.name });
          } else {
            throw ctx.errorCode('E003');
          }
        }
        rightSym._moved = true;
        rightSym._movedLine = node.line;
        rightSym._movedSourceNode = node.right;
        ctx._arrayCleanupTransfer(node.right.name, node.left.name, rightCtype.slice(6));
        const mayZero = rightSym.varKind === 'let'
          || (rightSym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, rightCtype));
        if (mayZero) {
          const I = ' '.repeat(ctx.indent * depth);
          // Post-statement: must land AFTER `b = a;` itself (see #359 p2).
          ctx._pushPostStmtCleanup(`${I}${node.right.name} = (${rightCtype}){0};`);
        }
      }
    }

    // opt_T value/null assignment: wrap in compound literal
    if (node.op === '=' && node.left.kind === 'Ident') {
      const leftSym = ctx.lookup(node.left.name);
      const leftCtype = leftSym?.ctype;
      if (leftCtype?.startsWith('opt_') && !(node.right?.kind === 'Literal' && node.right.litType === 'null')) {
        // Nullable string literal union: the literal maps onto the inner enum constant
        const innerT = ctx._pendingOptTypedefs.get(leftCtype);
        const innerDef = innerT ? ctx.classes.get(innerT) : null;
        if (innerDef?.isStringLiteralUnion && node.right?.kind === 'Literal' && node.right.litType === 'string') {
          const val = String(node.right.value);
          if (!((innerDef.members as string[] | undefined) ?? []).includes(val)) {
            throw ctx.errorCode('E114', node, { value: val, type: innerT! });
          }
          leftSym!.optIsNull = false;
          return `${l} = (${leftCtype}){true, ${innerDef.enumConstPrefix ?? innerT}_${val}}`;
        }
        if (innerDef?.isNumericLiteralUnion && node.right?.kind === 'Literal' && node.right.litType === 'number') {
          const val = String(node.right.value);
          if (!((innerDef.members as string[] | undefined) ?? []).includes(val)) {
            throw ctx.errorCode('E114', node, { value: val, type: innerT! });
          }
        }
        const rightType = ctx.inferType(node.right);
        if (rightType !== leftCtype) {
          leftSym!.optIsNull = false;
          r = `(${leftCtype}){true, ${r}}`;
        }
      }
    }

    // Member assign of struct {0} → need (Type){0} compound literal for valid C
    if (node.left.kind === 'Member' && r === '{0}' && node.op === '=') {
      const leftType = ctx.inferType(node.left);
      if (leftType && leftType !== 'int32_t' && ctx.classes.has(leftType)) {
        r = `(${leftType}){0}`;
      }
    }

    // >>>= → x = (target_signed)((target_unsigned)x >> r) with type-aware casting
    if (node.op === '>>>=') {
      const lt = ctx.inferType(node.left);
      const typeRank: Record<string, number> = {
        'uint8_t': 0, 'int8_t': 0,
        'uint16_t': 1, 'int16_t': 1,
        'uint32_t': 2, 'int32_t': 2,
        'uint64_t': 3, 'int64_t': 3,
        'size_t': 3,
      };
      const rankL = typeRank[lt] ?? 2;
      const signedType: Record<number, string> = {
        0: 'int32_t', 1: 'int32_t', 2: 'int32_t', 3: 'int64_t',
      };
      const sType = signedType[rankL];
      const uType = sType.replace('int', 'uint');
      if (node.left.kind === 'Ident') return `${l} = (${sType})((${uType})${l} >> ${r})`;
      const ptr = `_tsc_ptr_${ctx.tempCount++}`;
      const I = ' '.repeat(ctx.indent * depth);
      lines.push(`${I}{ ${lt} *${ptr} = &(${l}); *${ptr} = (${sType})((${uType})*${ptr} >> ${r}); }`);
      return null;
    }

    // **= → x = pow(x, r)
    if (node.op === '**=') {
      ctx.includes.add('#include <math.h>');
      if (node.left.kind === 'Ident') return `${l} = pow(${l}, ${r})`;
      const lt2 = ctx.inferType(node.left) ?? 'double';
      const ptr = `_tsc_ptr_${ctx.tempCount++}`;
      const I = ' '.repeat(ctx.indent * depth);
      lines.push(`${I}{ ${lt2} *${ptr} = &(${l}); *${ptr} = pow(*${ptr}, ${r}); }`);
      return null;
    }
    // ??= → if (!x.has_value) { x = (opt_T){true, rhs}; }
    if (node.op === '??=') {
      const sym = node.left.kind === 'Ident' ? ctx.lookup(node.left.name) : null;
      const optType = sym?.ctype;
      if (optType?.startsWith('opt_')) {
        if (sym) sym.optIsNull = false;
        if (node.left.kind === 'Ident') return `if (!${l}.has_value) { ${l} = (${optType}){true, ${r}}; }`;
        const ptr = `_tsc_ptr_${ctx.tempCount++}`;
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}{ ${optType} *${ptr} = &(${l}); if (!(*${ptr}).has_value) { *${ptr} = (${optType}){true, ${r}}; } }`);
        return null;
      }
      // Non-nullable type: ??= is a no-op (value is never null)
      // Generate l = l to avoid C-trigraph '??' in generated C code
      return `${l} = ${l}`;
    }
    // &&= / ||= → JS semantics with temp
    if (node.op === '&&=' || node.op === '||=') {
      const sym = node.left.kind === 'Ident' ? ctx.lookup(node.left.name) : null;
      const lt = sym?.ctype ?? 'int32_t';
      const tmp = `_tsc_lhs`;
      if (node.left.kind === 'Ident') {
        if (node.op === '&&=') {
          return `{ ${lt} ${tmp} = ${l}; ${l} = (${tmp}) ? ${r} : ${tmp}; }`;
        } else {
          return `{ ${lt} ${tmp} = ${l}; ${l} = (${tmp}) ? ${tmp} : ${r}; }`;
        }
      }
      const ptr = `_tsc_ptr_${ctx.tempCount++}`;
      const I = ' '.repeat(ctx.indent * depth);
      if (node.op === '&&=') {
        lines.push(`${I}{ ${lt} *${ptr} = &(${l}); ${lt} ${tmp} = *${ptr}; *${ptr} = (${tmp}) ? ${r} : ${tmp}; }`);
      } else {
        lines.push(`${I}{ ${lt} *${ptr} = &(${l}); ${lt} ${tmp} = *${ptr}; *${ptr} = (${tmp}) ? ${tmp} : ${r}; }`);
      }
      return null;
    }

    let leftType;
    if (node.left.kind === 'Ident' && ctx._narrowedVars?.has(node.left.name)) {
      const leftSym = ctx.lookup(node.left.name);
      leftType = leftSym?.ctype ?? 'int32_t';
    } else {
      leftType = ctx.inferType(node.left);
    }

    // #314: a string-enum member assigned to a String target (`s = SE.B`)
    // is a rodata view — wrap it like concat does; the raw member constant
    // would be an int in C. Applies to '=', '+=', and field/array targets
    // alike since they all consume `r` below.
    if (leftType === 'String' && node.right?.kind === 'Member' && node.right.object.kind === 'Ident') {
      const _seDef = ctx.classes.get(node.right.object.name);
      if (_seDef?.isEnum) {
        const _seExpr = _enumToStringExpr(ctx, node.right.object.name, r);
        if (_seExpr) r = `STR_LIT_RUNTIME(${_seExpr})`;
      }
    }

    // += for string: s += "x" → eval concat first, release old, assign (ownership transfer)
    if (node.op === '+=' && leftType === 'String') {
      // #352 (W017): appending to long-lived storage — the concat itself
      // allocates from the pool, regardless of RHS shape (literal, borrow…)
      if (node.left.kind === 'Ident') {
        if (ctx._topLevelVarNames?.has(node.left.name)) ctx._warnTransientStringStore(node, node.left.name);
      } else if (node.left.kind === 'Member') {
        ctx._warnTransientStringStore(node, node.left.prop);
      } else if (node.left.kind === 'Index') {
        ctx._warnTransientStringStore(node, node.left.object?.kind === 'Ident' ? node.left.object.name : 'array');
      }
      const I = ' '.repeat(ctx.indent * depth);
      if (node.left.kind === 'Ident') {
        lines.push(`${I}{ String _tsc_tmp = ${r}; tsc_string_release(${l}); ${l} = _tsc_tmp; }`);
      } else {
        const ptr = `_tsc_ptr_${ctx.tempCount++}`;
        lines.push(`${I}{ String *${ptr} = &(${l}); String _tsc_tmp = ${r}; tsc_string_release(*${ptr}); *${ptr} = _tsc_tmp; }`);
      }
      return null;
    }

    // Plain `=` for String (owning reassign): evaluate the RHS into a temp,
    // release the old value, then move the temp in. A borrowed RHS (another
    // slot's value: Ident/Member/Index/Conditional) is retained first so both
    // owners hold their own ref — mirrors let-copy semantics; a fresh RHS
    // (literal/concat/call result) is already owned, no retain needed.
    if (node.op === '=' && leftType === 'String' && node.left.kind === 'Ident') {
      // #352 (W017): assigning a dynamic String to a top-level binding
      if (ctx._topLevelVarNames?.has(node.left.name) && ctx._isHeapStringInit(node.right)) {
        ctx._warnTransientStringStore(node.right, node.left.name);
      }
      const rhsIsBorrow = ctx._rhsIsBorrow(node.right);
      if (rhsIsBorrow && node.right?.kind === 'Ident' && node.right.name === node.left.name) {
        return null; // self-assign no-op
      }
      const I = ' '.repeat(ctx.indent * depth);
      lines.push(`${I}{ String _tsc_tmp = ${r}; ${rhsIsBorrow ? 'tsc_string_retain(_tsc_tmp); ' : ''}tsc_string_release(${l}); ${l} = _tsc_tmp; }`);
      return null;
    }

    // String property/array assign: safe temp pattern to avoid a.p = a.p destroying before retain
    if (node.op === '=' && leftType === 'String' &&
        (node.left.kind === 'Member' || node.left.kind === 'Index')) {
      // #352 (W017): fields and array elements are long-lived storage —
      // this also covers the `a[a.length] = v` append idiom
      if (ctx._isHeapStringInit(node.right)) {
        if (node.left.kind === 'Member') ctx._warnTransientStringStore(node.right, node.left.prop);
        else ctx._warnTransientStringStore(node.right, node.left.object?.kind === 'Ident' ? node.left.object.name : 'array');
      }
      if (l === r) return null;
      // #396: same contract as the local-variable `=` above — a borrowed RHS
      // (Ident/Member/Index) is retained so the field/element owns its own
      // ref; a fresh RHS (literal/concat/call result) is already owned by
      // the temp and an unconditional retain here leaked it (rc 1→2, one
      // release at drop left rc=1 forever).
      const rhsIsBorrow = ctx._rhsIsBorrow(node.right);
      const I = ' '.repeat(ctx.indent * depth);
      if (node.left.kind === 'Index') {
        const ptr = `_tsc_ptr_${ctx.tempCount++}`;
        lines.push(`${I}{ String *${ptr} = &(${l}); String _tsc_tmp = ${r}; ${rhsIsBorrow ? 'tsc_string_retain(_tsc_tmp); ' : ''}tsc_string_release(*${ptr}); *${ptr} = _tsc_tmp; }`);
      } else {
        lines.push(`${I}{ String _tsc_tmp = ${r}; ${rhsIsBorrow ? 'tsc_string_retain(_tsc_tmp); ' : ''}tsc_string_release(${l}); ${l} = _tsc_tmp; }`);
      }
      return null;
    }

    // Plain `=` for a class-typed field with owned resources (#354): copy the
    // RHS into a temp, retain a borrowed RHS (Ident/Member/Index/Ternary — the
    // source keeps its own ref, e.g. a catch bind outliving the Result slot),
    // then release the payload being replaced and move the temp in.
    if (node.op === '=' && node.left.kind === 'Member' && ctx.classes.has(leftType)) {
      const retains = ctx._classRetainCalls(leftType, '_tsc_tmp');
      if (retains.length > 0 && l !== r) {
        const rhsIsBorrow = ctx._rhsIsBorrow(node.right);
        const freeFn = ctx.classes.get(leftType)!._classFreeFn!;
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}{ ${leftType} _tsc_tmp = ${r}; ${rhsIsBorrow ? retains.join(' ') + ' ' : ''}${freeFn}(&${l}); ${l} = _tsc_tmp; }`);
        return null;
      }
    }

    const intTypes = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','char','bool']);
    if (node.op === '+=' || node.op === '-=' || node.op === '*=') {
      const hasSafeMath = ctx._strictRules?.has('safe-math');
      if (hasSafeMath && intTypes.has(leftType)) {
        if (ctx._inMathTry) {
          const builtin = node.op === '+=' ? '__builtin_add_overflow'
                        : node.op === '-=' ? '__builtin_sub_overflow'
                        : '__builtin_mul_overflow';
          const opName = node.op[0] === '+' ? 'add' : node.op[0] === '-' ? 'sub' : 'mul';
          const tmp = `_math_${ctx.tempCount++}`;
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${leftType} ${tmp};`);
          lines.push(`${I}if (${builtin}((${leftType})(${l}), (${leftType})(${r}), &${tmp})) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          return `${l} = ${tmp}`;
        }
        throw ctx.errorCode('E203', node, { detail: 'unguarded integer arithmetic in safe-math mode; wrap in try/catch or declare \'throws MathError\'' });
      }
    }
    if (node.op === '/=' || node.op === '%=') {
      const hasSafeMath = ctx._strictRules?.has('safe-math');
      if (hasSafeMath && intTypes.has(leftType)) {
        if (ctx._inMathTry) {
          const opName = node.op[0] === '/' ? 'div' : 'mod';
          const I = ' '.repeat(ctx.indent * depth);
          const divTmp = `_math_${ctx.tempCount++}`;
          lines.push(`${I}${leftType || 'int32_t'} ${divTmp} = ${r};`);
          lines.push(`${I}if (${divTmp} == 0) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          const minMap = { 'int8_t': 'INT8_MIN', 'int16_t': 'INT16_MIN', 'int32_t': 'INT32_MIN', 'int64_t': 'INT64_MIN' };
          const minConst = (minMap as Record<string, string>)[leftType];
          if (minConst) {
            lines.push(`${I}if (${divTmp} == -1 && ${l} == ${minConst}) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          }
          return `${l} ${node.op} ${divTmp}`;
        }
        throw ctx.errorCode('E203', node, { detail: 'unguarded integer division in safe-math mode; wrap in try/catch or declare \'throws MathError\'' });
      }
      if (intTypes.has(leftType) && lines) {
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_div_${ctx.tempCount++}`;
        const divTag = ctx.panicTag('E401');
        const panicExpr = ctx._strictRules?.has('no-abort')
          ? `_tsc_on_panic("${divTag}")`
          : 'abort()';
        lines.push(`${I}${leftType || 'int32_t'} ${tmp} = ${r};`);
        lines.push(`${I}if (${tmp} == 0) { fprintf(stderr, "panic${divTag}\\n"); ${panicExpr}; }`);
        const minMap = { 'int8_t': 'INT8_MIN', 'int16_t': 'INT16_MIN', 'int32_t': 'INT32_MIN', 'int64_t': 'INT64_MIN' };
        const minConst = (minMap as Record<string, string>)[leftType];
        if (minConst) {
          const ovfTag = ctx.panicTag('E402');
          const overflowPanic = ctx._strictRules?.has('no-abort')
            ? `_tsc_on_panic("${ovfTag}")`
            : 'abort()';
          lines.push(`${I}if (${tmp} == -1 && ${l} == ${minConst}) { fprintf(stderr, "panic${ovfTag}\\n"); ${overflowPanic}; }`);
        }
        return `${l} ${node.op} ${tmp}`;
      }
    }

    const bitwiseAssignOps = ['&=', '|=', '^=', '<<=', '>>='];
    if (bitwiseAssignOps.includes(node.op)) {
      const leftType = ctx.inferType(node.left);
      const rightType = ctx.inferType(node.right);
      const NUMERIC = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','double','float','char','size_t','bool']);
      if (!NUMERIC.has(leftType) || !NUMERIC.has(rightType)) {
        const tsName = (t: string) => t === 'String' ? 'string' : t === 'void *' ? 'null' : t;
        throw ctx.errorCode('E105', node, { detail: `bitwise op '${node.op}' not applicable to '${tsName(leftType)}' and '${tsName(rightType)}'` });
      }
      const leftIsFloat = leftType === 'double' || leftType === 'float';
      const rightIsFloat = (rightType === 'double' || rightType === 'float') && ctx._hasFloatVar(node.right);
      if ((leftIsFloat || rightIsFloat) && lines) {
        const rawOp = node.op[0];
        return `${l} = (${leftType})(((int32_t)(${l})) ${rawOp} ((int32_t)(${r})))`;
      }
    }

    // Compound assignment widening check (#42)
    const compoundBinOps = { '+=':'+', '-=':'-', '*=':'*', '/=':'/', '%=':'%',
                             '&=':'&', '|=':'|', '^=':'^', '<<=':'<<', '>>=':'>>' };
    const binOp = (compoundBinOps as Record<string, string>)[node.op];
    if (binOp) {
      // Skip widening check for numeric literals — _expectedType handles scaling
      const isCompoundNumLit = (node.right?.kind === 'Literal' && node.right?.litType === 'number')
        || (node.right?.kind === 'Unary' && node.right?.op === '-'
          && node.right?.expr?.kind === 'Literal' && node.right?.expr?.litType === 'number');
      if (!isCompoundNumLit) {
        const binNode = { kind: 'Binary', op: binOp, left: node.left, right: node.right } as Binary;
        const resultType = ctx._effectiveType(binNode);
        const si = ctx._numericTypeInfo(resultType);
        const di = ctx._numericTypeInfo(leftType);
        if (si && di && !ctx._isSafeWidening(resultType, leftType)) {
          const srcTs = ctx.ctypeToTsName(resultType);
          const dstTs = ctx.ctypeToTsName(leftType);
          throw ctx.errorCode('E100', node, { detail: `cannot implicitly convert ${srcTs} to ${dstTs} in '${node.op}': use "as ${dstTs}" or explicit assignment` });
        }
      }
    }

    // Numeric type conversion check for simple assignment
    if (node.op === '=') {
      // Float literal with fractional part → integer type
      if (node.right?.kind === 'Literal' && node.right.litType === 'number') {
        const fval = parseFloat(node.right.value.replace(/_/g, ''));
        if (!Number.isInteger(fval)) {
          const di = ctx._numericTypeInfo(leftType);
          if (di && di.kind === 'int') {
            const dstTs = ctx.ctypeToTsName(leftType);
            throw ctx.errorCode('E100', node, { detail: `float literal ${node.right.value} assigned to integer type ${dstTs} — fractional part will be lost\nhint: use '${node.right.value} as ${dstTs}' for explicit truncation, or Math.trunc(${node.right.value})` });
          }
        }
      }
      // Safe widening check for non-literal expressions
      const isNumLit = (node.right?.kind === 'Literal' && node.right?.litType === 'number')
        || (node.right?.kind === 'Unary' && node.right?.op === '-'
          && node.right?.expr?.kind === 'Literal' && node.right?.expr?.litType === 'number');
      if (!isNumLit) {
        const rightType = ctx._effectiveType(node.right);
        const si = ctx._numericTypeInfo(rightType);
        const di = ctx._numericTypeInfo(leftType);
        if (si && di && !ctx._isSafeWidening(rightType, leftType)) {
          const srcTs = ctx.ctypeToTsName(rightType);
          const dstTs = ctx.ctypeToTsName(leftType);
          throw ctx.errorCode('E100', node, { detail: `cannot implicitly convert ${srcTs} to ${dstTs}: use "as ${dstTs}"` });
        }
      }
    }

    // Decimal compound assignment: *=, /= need runtime helpers; +=, -=, %= need type check + zero guard
    const dLeftBase = resolveDecimalBase(ctx, leftType);
    if (dLeftBase && (node.op === '+=' || node.op === '-=' || node.op === '*=' || node.op === '/=' || node.op === '%=')) {
      const dRightBase = resolveDecimalBase(ctx, ctx.inferType(node.right));
      if (dRightBase && dRightBase !== dLeftBase) {
        throw ctx.errorCode('E100', node, { detail: `cannot mix ${ctx.ctypeToTsName(leftType)} and ${ctx.ctypeToTsName(ctx.inferType(node.right))} in arithmetic without explicit cast` });
      }
      if (node.op === '*=') {
        const helper = `tsc_mul_${dLeftBase.replace('_t', '')}`;
        return `${l} = ${helper}(${l}, ${r})`;
      }
      if (node.op === '/=' || node.op === '%=') {
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_div_${ctx.tempCount++}`;
        const tag = ctx.panicTag('E401');
        const panicExpr = ctx._strictRules?.has('no-abort')
          ? `_tsc_on_panic("${tag}")`
          : 'abort()';
        lines.push(`${I}${dLeftBase} ${tmp} = ${r};`);
        lines.push(`${I}if (${tmp} == 0) { fprintf(stderr, "panic${tag}\\n"); ${panicExpr}; }`);
        if (node.op === '/=') {
          const helper = `tsc_div_${dLeftBase.replace('_t', '')}`;
          return `${l} = ${helper}(${l}, ${tmp})`;
        }
        return `${l} %= ${tmp}`;
      }
      // +=, -=: defined two's-complement wrap on the underlying scaled int,
      // the same contract as binary + and - (a bare `a += b` would be
      // signed-overflow UB for d32/d64)
      if (node.op === '+=' || node.op === '-=') {
        const DEC_UNSIGNED: Record<string, string> = {
          'd8_t': 'uint8_t', 'd16_t': 'uint16_t', 'd32_t': 'uint32_t', 'd64_t': 'uint64_t',
        };
        const uType = DEC_UNSIGNED[dLeftBase];
        const baseOp = node.op[0];
        return `${l} = (${dLeftBase})((${uType})${l} ${baseOp} (${uType})${r})`;
      }
    }

    if (node.op === '+=' || node.op === '-=' || node.op === '*=') {
      const signedIntSet = new Set(['int8_t', 'int16_t', 'int32_t', 'int64_t']);
      if (signedIntSet.has(leftType)) {
        const uType = leftType.replace('int', 'uint');
        const baseOp = node.op[0];
        return `${l} = (${leftType})((${uType})${l} ${baseOp} (${uType})${r})`;
      }
    }

    // ARC env: closure reassignment — the old env is released after the RHS
    // has been consumed; a borrowed RHS (another closure var) is retained so
    // both owners hold their own ref. Factory calls and inline arrows carry
    // their own ref already (move). The mirror env local stays in sync so the
    // scope-exit cleanup releases the current env.
    if (node.op === '=' && node.left.kind === 'Ident') {
      const asnSym = ctx.lookup(node.left.name);
      if (asnSym?.ctype === 'tsc_closure') {
        if (node.right?.kind === 'Ident' && node.right.name === node.left.name) return null; // self-assign no-op
        const rightSym = node.right?.kind === 'Ident' ? ctx.lookup(node.right.name) : null;
        const rightIsBorrowed = !!rightSym && rightSym.ctype === 'tsc_closure' && !rightSym.funcName;
        const tmpOld = `_old_env_${ctx.tempCount++}`;
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}{ void *${tmpOld} = ${node.left.name}.env;`);
        lines.push(`${I}  ${node.left.name} = ${r};`);
        if (rightIsBorrowed) lines.push(`${I}  tsc_env_retain(${node.left.name}.env);`);
        if (asnSym._closureEnvName) lines.push(`${I}  ${asnSym._closureEnvName} = ${node.left.name}.env;`);
        lines.push(`${I}  tsc_env_release(${tmpOld}); }`);
        return null;
      }
    }

    // Array element assignment `a[i] = v` on owning arrays is fully owned by
    // the #404 interceptor near the top (fill-forward set / append push); it
    // has already invalidated the compile-time length knowledge. The blocks
    // below only see non-array Index LHSes (fixed arrays, tuples).

    // Plain `=` replacing a class-typed element in place (#355 item 10) —
    // must run after the append idiom above (`a[a.length] = v` grows the
    // array via the push macro). The same contract as the field assign:
    // copy the RHS into a temp, retain a borrowed RHS (the source keeps its
    // own ref), release the element being replaced, then move the temp in.
    // The bare copy used to leave the source local and the array each
    // owning one payload (double release).
    if (node.op === '=' && node.left.kind === 'Index' && ctx.classes.has(leftType)) {
      const retains = ctx._classRetainCalls(leftType, '_tsc_tmp');
      if (retains.length > 0 && l !== r) {
        const rhsIsBorrow = ctx._rhsIsBorrow(node.right);
        const freeFn = ctx.classes.get(leftType)!._classFreeFn!;
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}{ ${leftType} _tsc_tmp = ${r}; ${rhsIsBorrow ? retains.join(' ') + ' ' : ''}${freeFn}(&(${l})); ${l} = _tsc_tmp; }`);
        return null;
      }
    }

    // #359 item 1: nullable user-class field (`a.next: Node | null` compiles
    // to Node*) — the field owns its heap block. `= null` drops the old block
    // and stores NULL; `= new X(...)` allocates the pointee block (E423 on
    // allocator 'static'), drops the old one and stores the pointer; any other
    // RHS is a value with no heap home to point at — E422. @heap-typed fields
    // follow the p2 alias model above and are not handled here.
    if (node.op === '=' && node.left.kind === 'Member') {
      const _nfObjType = ctx.inferType(node.left.object);
      const _nf = ctx._nullableClassFieldInfo(_nfObjType, node.left.prop);
      if (_nf) {
        const I = ' '.repeat(ctx.indent * depth);
        const innerEntry = ctx.classes.get(_nf.base)!;
        const innerCname = innerEntry._cname ?? _nf.base;
        ctx._ensureClassFree(_nf.base);
        const innerFree = innerEntry._classFreeFn;
        const dropOld = `if (${l} != NULL) { ${innerFree ? `${innerFree}(${l}); ` : ''}tsc_free(${l}); }`;
        if (node.right?.kind === 'Literal' && node.right.litType === 'null') {
          lines.push(`${I}${dropOld}`);
          return `${l} = NULL`;
        }
        if (node.right?.kind === 'New') {
          const rhsCls = ctx.classes.get(node.right.name);
          const rhsCname = rhsCls ? (rhsCls._cname ?? node.right.name) : node.right.name;
          if (rhsCname === innerCname && rhsCls?._userClass && !rhsCls._isHeap && !rhsCls._isPool) {
            if (ctx._allocatorName === 'static') {
              throw ctx.errorCode('E423', node, { name: node.right.name, allocator: ctx._allocatorName });
            }
            // Allocate the pointee block (the same shape a @heap `new` emits),
            // drop the block being replaced, store the pointer.
            ctx.includes.add('#include <stdlib.h>');
            const tmp = `_heap_${ctx.tempCount++}`;
            lines.push(`${I}${innerCname} *${tmp} = (${innerCname} *)tsc_malloc(sizeof(${innerCname}));`);
            const hasCtor = innerEntry.methods?.some((m) => m.name === 'constructor');
            if (hasCtor) {
              const ctorArgs = (node.right.args ?? []).map((a) => ctx.exprToC(a.expr ?? a, lines, depth)).join(', ');
              lines.push(`${I}*${tmp} = ${innerCname}_new(${ctorArgs});`);
            } else {
              lines.push(`${I}*${tmp} = (${innerCname})${classInitLiteral(ctx, innerEntry, lines, depth)};`);
            }
            lines.push(`${I}${dropOld}`);
            return `${l} = ${tmp}`;
          }
        }
        throw ctx.errorCode('E422', node);
      }
    }

    // #359 p2: @heap field ownership — `owner.field… = new X()` / `= heapLocal`
    // registers the value's drop in the owner's frame (drop-old emitted here,
    // before the assign line; move nullout via post-stmt cleanup).
    if (node.op === '=' && node.left.kind === 'Member') {
      ctx._handleHeapFieldAssign(node, lines, depth);
    }

    // #399 stage 2 §5.2: heap owner reassign — RHS-first, matching the heap
    // field interceptor: the new block's alloc lines are already above, now
    // drop the block being replaced, then the pointer store lands.
    if (node.op === '=' && node.left.kind === 'Ident' && node.right?.kind === 'New' && !node.right.arraySize) {
      const owSym = ctx.lookup(node.left.name);
      const owCtype = owSym?.ctype ?? '';
      if (owSym?._isHeap && owCtype.endsWith(' *')) {
        const I = ' '.repeat(ctx.indent * depth);
        // #399 stage 3 §5: @arena owner reassign — destructor only; a POD
        // arena class emits nothing (block stays with the arena).
        const _drop = ctx._heapDeathDrop(owCtype.slice(0, -2), node.left.name);
        if (_drop) lines.push(`${I}if (${node.left.name} != NULL) { ${_drop}; }`);
      }
    }

    return `${l} ${node.op} ${r}`;
}
