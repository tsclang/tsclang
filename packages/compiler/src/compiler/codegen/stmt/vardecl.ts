import type { CodeGenContext } from '../../codegen.js';
import type { Expression, TypeAnn, TypeRef, VarDecl, ObjectField, Call, Block, Literal, Argument } from '@tsclang/ast';
import type { SymbolInfo } from '@tsclang/ast';
import { resolveDecimalBase } from '../types/decimal.js';
import { RUNTIME_CHANNEL_IDENTS, _arcValueSlotInner } from '../types/helpers.js';
import { ensureAtomicCType, ensureChannelCType, ensureSignalCType } from '../types/infer.js';
import { _enumToStringExpr } from '../calls/conversion.js';
import { _isInteriorMutableCollection, _promiseCtorInfo, _promiseExecutorInfo } from '../misc/emit-helpers.js';
import { heapArrayLitStore, closureArrayLitElems, borrowedElemRetains } from '../misc/arrays.js';
import { _emitArcFieldInits, _arcHandleDropC } from '../misc/arc-helpers.js';
export const PRIMITIVE_IDENTS = new Set(['i8','i16','i32','i64','u8','u16','u32','u64','f32','f64','d8','d16','d32','d64','boolean','usize']);

// True when the expression contains an n-suffixed literal anywhere
// (`42n`, `42n + 1`, `-(x + 2n)`, ternary branches).
function hasBigintLiteral(e: Expression | null | undefined): boolean {
  if (!e) return false;
  if (e.kind === 'Literal') return e.litType === 'bigint';
  if (e.kind === 'Binary') return hasBigintLiteral(e.left) || hasBigintLiteral(e.right);
  if (e.kind === 'Unary') return hasBigintLiteral(e.expr);
  if (e.kind === 'Ternary') return hasBigintLiteral(e.yes) || hasBigintLiteral(e.no);
  return false;
}
const HEAP_ARRAY_KEYWORDS = ['tsc_array_create', 'tsc_array_filter', 'tsc_array_map',
                              'tsc_array_concat', 'tsc_array_slice'];

// #394 Ф2: a call whose type is a by-value Array_T produces an owning rvalue
// — the destination slot must get a death site like any owned array. The old
// HEAP_ARRAY_KEYWORDS text scan only saw builtin allocators, so user
// functions returning arrays leaked their store silently.
// Borrowed view arrays are excluded — the same shapes the inferred-declaration
// path skips (Array_ref_* elements point into the source object, Tuple_*_ref_*
// entries borrow a field) — their store is stack/inline and never owned.
export function _callReturnsOwnedArray(ctx: CodeGenContext, init: unknown): boolean {
    if (!init || (init as { kind?: string }).kind !== 'Call') return false;
    const t = ctx.inferType(init as never);
    if (!t || !t.startsWith('Array_') || t.endsWith(' *')) return false;
    const elemIdent = t.slice(6);
    if (elemIdent.startsWith('ref_') || elemIdent.startsWith('Tuple_')) return false;
    return true;
}

// A source binding can only be zeroed after a move when its C declaration is
// not const-qualified: plain classes/structs suppress the qualifier, interior-
// mutable collections keep it off; tuples and scalar aliases stay `const` and
// must not be written through (#355 item 9 — W008 strict moves).
export function _moveZeroableC(ctx: CodeGenContext, ctype: string): boolean {
  // #361: @heap class pointers zero to NULL — safe to write through, and the
  // scope-exit cleanup guards on non-NULL (no double free after a move).
  if (ctype.endsWith(' *')) return !!ctx.classes.get(ctype.slice(0, -2))?._isHeap;
  const d = ctx.classes.get(ctype);
  if (d) return d.isStruct || (!d.isEnum && !d.isTuple && !d.isScalarAlias && !d.isKeyOf && !d.isMutable);
  return ctype.startsWith('Array_') && _isInteriorMutableCollection(ctype);
}

// #360: `let b = a;` / `let b: T[] = a;` — an Array_ decl initialized from a
// bare Ident is a MOVE (spec 08-arrays-ownership: arrays are movable owners),
// not a handle share. Borrow-checks the source (E002 moved, E003/W008 const,
// E004 ref param), emits `Array_T b = a;`, zeroes the source slot, and
// transfers the payload cleanup registration from source to destination.
// Returns false when the init is not a movable array Ident (caller falls
// through to the regular emit). The decl is emitted without a C `const`
// qualifier — arrays are interior-mutable, so `const b = a; b.push(x)` must
// stay legal (as in TS, const restricts rebinding, not mutation).
function tryArrayMoveDecl(
  ctx: CodeGenContext, node: VarDecl, lines: string[], depth: number,
  name: string, ctype: string, init: Expression, varKind: VarDecl['varKind'],
): boolean {
  if (init.kind !== 'Ident') return false;
  const src = ctx.lookup(init.name);
  if (!src || !src.isArray || src.ctype !== ctype || ctype.endsWith(' *')) return false;
  if (src._moved) {
    throw ctx.errorCode('E002', init, { name: init.name });
  }
  if (src.varKind === 'const') {
    // Arrays keep the C const qualifier off (interior-mutable), so a strict
    // move out of const is zeroable and warnable — see _moveZeroableC.
    if (ctx._strictRules?.size && _moveZeroableC(ctx, ctype)) {
      ctx.warnCode('W008', node, { name: init.name });
    } else {
      throw ctx.errorCode('E003');
    }
  }
  if (src.isRefParam) {
    throw ctx.errorCode('E004');
  }
  const p = (s: string) => lines.push(' '.repeat(ctx.indent * depth) + s);
  const elemIdent = ctype.slice(6); // Array_i32 → i32
  if (ctx._gotoCleanupPreDecls?.has(name)) {
    // Pre-declared as {0} at fn top (goto-cleanup pattern): assign, don't redeclare
    p(`${name} = ${init.name};`);
  } else {
    p(`${ctype} ${name} = ${init.name};`);
  }
  ctx._arrayCleanupTransfer(init.name, name, elemIdent);
  ctx.define(name, { ctype, elemType: elemIdent, arrElemCType: ctx._arrIdentToCType(elemIdent), isArray: true, varKind });
  src._moved = true;
  src._movedLine = node.line;
  src._movedSourceNode = init;
  // Zero the source slot unless it is C-const — a leftover live handle would
  // make both owners free the same payload. Mirrors the generic Ident-move
  // branch: `let` always, `const` only under strict rules (W008 path).
  const mayZero = src.varKind === 'let'
    || (src.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, ctype));
  if (mayZero) {
    p(`${init.name} = (${ctype}){0};`);
  }
  return true;
}

// #384 A3: an Array_ field C-type is an owned slot (Array structs live in
// _emittedArrayStructs, not ctx.classes — classes.has() misses them).
export function _isOwnedArrayCType(ct: string | null | undefined): boolean {
  return !!ct && ct.startsWith('Array_') && !ct.endsWith(' *');
}

// #384 A3: `let b = o.arr` — moving an owned array FIELD out of its owner.
// Borrow-checks mirror the class-field Member branch of the generic let
// path: const owner rejected (W008 under strict rules when the slot is C-
// zeroable), Ref<T> param rejected (E004), and owners with no zeroable slot
// (`this`, value params) rejected outright (E007 — the owner's cleanup
// would race the receiver). Returns the marking info when the move may
// proceed (owner is a plain `let` local / const under strict W008); null
// when init is not an owned-array-field move.
export function _guardArrayFieldMoveOut(
  ctx: CodeGenContext, node: VarDecl, init: Expression,
): { objSym: NonNullable<ReturnType<CodeGenContext['lookup']>>; prop: string; fieldCType: string } | null {
  if (init.kind !== 'Member' || init.object.kind !== 'Ident') return null;
  const objSym = ctx.lookup(init.object.name);
  const objDef = objSym?.ctype ? ctx.classes.get(objSym.ctype) : null;
  const fDef = objDef?.fields?.find((f) => f.name === init.prop);
  if (!fDef || !objSym) return null;
  const fieldCType = ctx.resolveType(fDef.typeAnn);
  if (!_isOwnedArrayCType(fieldCType)) return null;
  if (objSym.varKind === 'const') {
    if (ctx._strictRules?.size && _moveZeroableC(ctx, objSym.ctype ?? '')) {
      ctx.warnCode('W008', null, { name: `${init.object.name}.${init.prop}` });
    } else {
      throw ctx.errorCode('E003');
    }
  }
  if (objSym.isRefParam) {
    throw ctx.errorCode('E004');
  }
  const ownerZeroable = objSym.varKind === 'let'
    || (objSym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, objSym.ctype ?? ''));
  if (!ownerZeroable) {
    throw ctx.errorCode('E007', init, { field: `${init.object.name}.${init.prop}` });
  }
  return { objSym, prop: init.prop, fieldCType };
}

// #384 A3: post-emit half of the array-field move — zero the owner's slot
// (a zeroed Array_ {NULL,0,0} is skipped by every free guard) and record
// the moved field so later reads get E006. #386: every field payload is now
// heap-or-zeroed (literals landing in fields are heapified by the field-
// assign interceptor / classInitLiteral; moves transfer heap handles or
// heap-copies), so the receiver registers a cleanup — its free is always
// sound and the previous "receiver stays cleanup-free — a leak" caveat is
// gone. The source's memset makes the owner's cascade skip the field, so
// the payload is freed exactly once. `receiverCleanupName` (#386): the
// scope-owned destination to register (the let-declared local); field
// destinations omit it — the owner's cascade, not a scope frame, owns them.
export function _markArrayFieldMoved(
  ctx: CodeGenContext, p: (s: string) => void, node: VarDecl, init: Expression & { kind: 'Member'; object: { kind: 'Ident'; name: string }; prop: string },
  info: { objSym: NonNullable<ReturnType<CodeGenContext['lookup']>>; prop: string; fieldCType: string },
  receiverCleanupName?: string,
): void {
  const { objSym, prop, fieldCType } = info;
  const elemIdent = fieldCType.slice(6);
  const et = ctx._arrIdentToCType(elemIdent);
  ctx._ensureArrayStruct(fieldCType, et);
  // Primitive-element free macros are emitted lazily — the cleanup below
  // references the macro for every element type. Idempotent otherwise.
  ctx._ensureArrayFreeMacro(elemIdent, fieldCType, et);
  if (!objSym._movedFields) objSym._movedFields = [];
  objSym._movedFields.push(prop);
  objSym._movedFieldLine = objSym._movedFieldLine ?? {};
  objSym._movedFieldLine[prop] = node.line;
  objSym._movedFieldSourceNode = objSym._movedFieldSourceNode ?? {};
  objSym._movedFieldSourceNode[prop] = init;
  p(`memset(&${init.object.name}.${prop}, 0, sizeof(${fieldCType}));`);
  if (receiverCleanupName !== undefined) {
    ctx._registerSymCleanup(receiverCleanupName, `tsc_array_free_${elemIdent}(&${receiverCleanupName})`);
  }
}
export function _visitVarDecl(ctx: CodeGenContext, node: VarDecl, lines: string[], depth: number) {
    ctx._currentNode = node;
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);
    // #295 v2b shared cell: the declaration's storage lives in a nested-fn env
    // (symbol was pre-defined with `_cellVar` at block entry). The statement
    // becomes a plain assignment into the cell; the env destroy fn owns the
    // value's cleanup, so no local cleanup is registered here.
    const _curScope = ctx.scopes[ctx.scopes.length - 1];
    const _cellSym = node.name ? _curScope.get(node.name) : null;
    if (_cellSym?._cellVar) {
      if (!node.init) return; // env cells are zero-initialized at allocation
      const _prevET = ctx._expectedType;
      ctx._expectedType = _cellSym.ctype ?? null;
      const initC = ctx.exprToC(node.init, lines, depth);
      ctx._expectedType = _prevET;
      // #298 s4: the cell's env local may be a renamed '_blk_envN' inside
      // closure bodies / nested block envs.
      p(`${_cellSym._closureEnvLocal ?? 'env'}->${node.name} = ${initC};`);
      return;
    }
    // #471: hoisted `var` — the zero-init pre-declaration was already emitted
    // at the function/module top (misc/var-hoist.ts scan; fn route defines the
    // symbol at body entry, module route at program top). The source
    // declaration demotes to a plain assignment in source order; a bare
    // `var x;` contributes nothing (the pre-decl already zeroed the cell).
    if (node.varKind === 'var' && ctx._varHoistPreDecls?.has(node.name)) {
      if (!node.init) return;
      const _hsym = ctx.lookup(node.name);
      const _prevET = ctx._expectedType;
      ctx._expectedType = ctx._varHoistPreDecls.get(node.name) ?? null;
      const initC = ctx.exprToC(node.init, lines, depth);
      ctx._expectedType = _prevET;
      p(`${_hsym?._cAlias ?? node.name} = ${initC};`);
      return;
    }
    // Apply class field defaults right after a raw tsc_arc_alloc — moved to
    // misc/arc-helpers.ts (_emitArcFieldInits), shared with the field-assign
    // interceptor (#394).
    const emitArcFieldInits = (name: string, innerType: string) => {
      _emitArcFieldInits(ctx, p, name, innerType, lines, depth);
    };
    {
        const { varKind, name, typeAnn, init } = node;

        // Generator instantiation: const g = genFn(args) → genFn_state g = {0};
        if (init?.kind === 'Call' && init.callee?.kind === 'Ident') {
          const gi = ctx._generatorFuncs?.get(init.callee.name);
          if (gi) {
            const I = ' '.repeat(ctx.indent * depth);
            const genArgs = (init.args || []).map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth));
            lines.push(`${I}${gi.stateType} ${name} = {0};`);
            ctx.define(name, { ctype: gi.stateType, varKind, _isGenState: true,
              _genFn: init.callee.name, _genArgs: genArgs, _gi: gi });
            return;
          }
        }

        // Generator .next() result: let r = g.next() → genFn_result r = genFn_next(&g, args);
        if (init?.kind === 'Call' && init.callee?.kind === 'Member' && init.callee.prop === 'next') {
          const objName = init.callee.object?.kind === 'Ident' ? init.callee.object.name : undefined;
          const sym = objName ? ctx.lookup(objName) : null;
          if (sym?._isGenState) {
            const { gi, callExpr } = ctx._genNextCall(sym, ctx.exprToC(init.callee.object, lines, depth));
            const I = ' '.repeat(ctx.indent * depth);
            lines.push(`${I}${gi.resultType} ${name} = ${callExpr};`);
            ctx.define(name, { ctype: gi.resultType, varKind });
            return;
          }
        }

        // spawn { ... } / spawn throws T { ... } as VarDecl init
        if (init?.kind === 'Spawn') {
          const hasThrows = (init.throwsTypes?.length ?? 0) > 0;
          const threadVar = ctx._emitSpawnBlock(hasThrows ? null : name, init.body ?? { kind: 'Block', body: [] }, init.throwsTypes ?? null, lines, depth);
          if (hasThrows) {
            ctx.define(name, { ctype: 'tsc_thread_t', varKind, _cAlias: threadVar, _isThread: true });
            p(`(void)${threadVar};`);
          } else {
            ctx.define(name, { ctype: 'tsc_thread_t', varKind, _isThread: true });
          }
          return;
        }

        // Thread.spawn(lambda) as VarDecl init
        if (init?.kind === 'Call' &&
            init.callee?.kind === 'Member' &&
            init.callee.object?.kind === 'Ident' && init.callee.object.name === 'Thread' &&
            init.callee.prop === 'spawn') {
          const lambdaArg = init.args?.[0]?.expr;
          const lambdaBody = (lambdaArg?.kind === 'Arrow' || lambdaArg?.kind === 'FuncExpr') ? (lambdaArg.body ?? { kind: 'Block', body: [] }) : { kind: 'Block', body: [] };
          const idx = ctx._spawnCount ?? 0;
          const threadVar2 = ctx._emitSpawnBlock(null, lambdaBody as Block, [], lines, depth);
          ctx.define(name, { ctype: 'tsc_thread_t', varKind, _cAlias: threadVar2, _isThread: true });
          return;
        }

        // Match expression: const x = match { ... }
        if (init?.kind === 'Match') {
          ctx.emitMatchVarDecl(node, lines, depth);
          return;
        }

        // select({key: ch.receive(), ...}) → tagged-union SelectResult
        if (init?.kind === 'Call' && init.callee?.kind === 'Ident' && init.callee.name === 'select') {
          ctx.emitSelectVarDecl(node, lines, depth);
          return;
        }

        // Propagate/NonNull: const x = throwsFunc()?  or  const x = throwsFunc()!
        if (init?.kind === 'Propagate' || init?.kind === 'NonNull') {
          ctx.emitPropagateVarDecl(node, lines, depth);
          return;
        }

        // Object.fromEntries<{a: T, b: U}>(array) → compile-time struct init
        if (init?.kind === 'Call' &&
            init.callee?.kind === 'Member' &&
            init.callee?.object?.kind === 'Ident' && init.callee?.object?.name === 'Object' &&
            init.callee?.prop === 'fromEntries' &&
            init.typeArgs?.[0]?.kind === 'TypeObject') {
          const typeArg = init.typeArgs[0];
          const fields = typeArg.fields;
          const fieldNames = fields.map((f: { name: string }) => f.name);
          const structName = `_fromEntries_${ctx._fromEntriesCount++}`;
          const fieldDecls = fields.map((f: ObjectField) => `${ctx.resolveType(f.typeAnn)} ${f.name};`).join(' ');
          ctx.addTop(`typedef struct { ${fieldDecls} } ${structName};`);
          ctx.classes.set(structName, { isStruct: true, fields });
          const arg = init.args[0]?.expr;
          let entriesElems: Array<{ expr: Expression; spread?: boolean }> | null = null;
          let isVar = false;
          if (arg?.kind === 'ArrayLit') {
            entriesElems = arg.elems;
          } else if (arg?.kind === 'Ident') {
            const consumed = ctx._fromEntriesConsumed?.get(arg.name);
            if (consumed) {
              // Emit entries typedefs now (after fromEntries struct, to match expected order)
              const et = ctx.resolveType(consumed.typeAnn.element);
              ctx.resolveType(consumed.typeAnn); // emits Array_tuple
              entriesElems = consumed.init?.kind === 'ArrayLit' ? consumed.init.elems : null;
            } else {
              const sym = ctx.lookup(arg.name);
              if (sym?.initNode?.kind === 'ArrayLit') entriesElems = sym.initNode.elems;
            }
            isVar = true;
          }
          const initParts: string[] = [];
          for (const elem of (entriesElems ?? [])) {
            const pair = elem.expr;
            if (pair?.kind !== 'ArrayLit' || pair.elems?.length < 2) continue;
            const keyNode = pair.elems[0]?.expr;
            const valNode = pair.elems[1]?.expr;
            if (keyNode?.kind !== 'Literal' || keyNode.litType !== 'string') continue;
            const key = keyNode.value;
            if (!fieldNames.includes(key)) throw ctx.errorCode('E108', null, { detail: `Object.fromEntries: key "${key}" is not a field of the target type` });
            initParts.push(`.${key} = ${ctx.exprToC(valNode, lines, depth)}`);
          }
          if (isVar) {
            p(`${structName} ${name} = {0};`);
            p(`${name} = (${structName}){${initParts.join(', ')}};`);
          } else {
            p(`${structName} ${name} = {${initParts.join(', ')}};`);
          }
          ctx.define(name, { ctype: structName, varKind });
          return;
        }

        // If consumed by fromEntries (Ident arg), defer all processing — no C emit, no typedefs yet
        if (ctx._fromEntriesConsumed?.has(name) && typeAnn?.kind === 'TypeArray') {
          ctx._fromEntriesConsumed.set(name, { typeAnn, init });
          ctx.define(name, { ctype: 'void', isArray: true, varKind, initNode: init });
          return;
        }

        // String.split() → special multi-statement form: String *parts; int32_t parts_len; tsc_string_split(...)
        if (!typeAnn && init?.kind === 'Call' &&
            init.callee?.kind === 'Member' && init.callee?.prop === 'split') {
          const splitObjType = ctx.inferType(init.callee.object);
          if (splitObjType === 'String') {
            const objC = ctx.exprToC(init.callee.object, lines, depth);
            const sepC = init.args[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'STR_LIT("")';
            const lenName = `${name}_len`;
            p(`String *${name} = NULL;`);
            p(`int32_t ${lenName} = 0;`);
            p(`tsc_string_split(${objC}, ${sepC}, &${name}, &${lenName});`);
            ctx.define(name, { ctype: 'String *', varKind, isArray: false, isSplitResult: true, lenName });
            ctx._registerCleanup(`tsc_string_array_free(${name}, ${lenName})`);
            return;
          }
        }

        // new Atomic<T>(val) → Atomic_T typedef + {.value = val}
        if (init?.kind === 'New' && init.name === 'Atomic') {
          const tArg = init.typeArgs?.[0];
          const innerCtype = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const atomicType = ensureAtomicCType(ctx, innerCtype);
          const initVal = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${atomicType} ${name} = {.value = ${initVal}};`);
          ctx.define(name, { ctype: atomicType, varKind, _isAtomic: true, _atomicInner: innerCtype });
          return;
        }

        // new Readonly(val) or new Readonly<T>(val) → const T name = val
        if (init?.kind === 'New' && init.name === 'Readonly') {
          const valArg = init.args?.[0];
          const valC = valArg ? ctx.exprToC(valArg.expr ?? valArg, lines, depth) : '{0}';
          let innerType;
          if (init.typeArgs?.[0]) {
            innerType = ctx.resolveType(init.typeArgs[0]);
          } else if (valArg) {
            innerType = ctx.inferType(valArg.expr ?? valArg);
          } else {
            innerType = 'void *';
          }
          p(`const ${innerType} ${name} = ${valC};`);
          ctx.define(name, { ctype: innerType, varKind, _isReadonly: true });
          return;
        }

        // new AtomicArray<T>(N) → AtomicArray_T typedef + calloc
        if (init?.kind === 'New' && init.name === 'AtomicArray') {
          const tArg = init.typeArgs?.[0];
          const innerCtype = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const ident = ctx.cTypeToIdent(innerCtype);
          const arrType = `AtomicArray_${ident}`;
          if (!ctx._emittedAtomicTypes.has(arrType)) {
            ctx._emittedAtomicTypes.add(arrType);
            ctx.includes.add('#include <stdatomic.h>');
            ctx.addTop(`typedef struct { int32_t length; _Atomic ${innerCtype} *data; } ${arrType};`);
            ctx.addTop('');
          }
          const sizeC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${arrType} ${name} = {.length = ${sizeC}, .data = calloc(${sizeC}, sizeof(_Atomic ${innerCtype}))};`);
          ctx.define(name, { ctype: arrType, varKind, _isAtomicArray: true, _atomicArrayInner: innerCtype });
          ctx._registerCleanup(`free(${name}.data)`);
          return;
        }

        // new Arc<Atomic<T>>(val) → Atomic_T_shared typedef + arc alloc + atomic_init
        if (init?.kind === 'New' && init.name === 'Arc' && init.typeArgs?.[0]?.kind === 'TypeRef' && init.typeArgs?.[0]?.name === 'Atomic') {
          const tArg = init.typeArgs[0].typeArgs?.[0];
          const innerCtype = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const ident = ctx.cTypeToIdent(innerCtype);
          const sharedType = `Atomic_${ident}_shared`;
          if (!ctx._emittedAtomicTypes.has(sharedType)) {
            ctx._emittedAtomicTypes.add(sharedType);
            ctx.includes.add('#include <stdatomic.h>');
            ctx.addTop(`typedef struct { int32_t _refcount; int32_t _weakcount; _Atomic ${innerCtype} value; } ${sharedType};`);
            ctx.addTop('');
          }
          const initVal = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${sharedType} *${name} = tsc_arc_alloc(sizeof(${sharedType}));`);
          p(`atomic_init(&${name}->value, ${initVal});`);
          ctx.define(name, { ctype: `${sharedType} *`, varKind, _isAtomic: true, _isArcAtomic: true, _atomicInner: innerCtype });
          ctx._registerCleanup(`tsc_arc_release(${name})`);
          return;
        }

        // new Signal<T>(val) → Signal_T struct + tsc_signal_create_T
        if (init?.kind === 'New' && init.name === 'Signal' && ctx._stdReactiveImported) {
          const tArg = init.typeArgs?.[0];
          const et = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const etIdent = ctx.cTypeToIdent(et);
          const sigType = ensureSignalCType(ctx, et);
          const initVal = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${sigType} ${name} = tsc_signal_create_${etIdent}(${initVal});`);
          ctx.define(name, { ctype: sigType, varKind, _isSignal: true, _signalElemType: etIdent });
          return;
        }

        // new StaticMap({ "key": val, ... }) → compile-time hash lookup function
        if (init?.kind === 'New' && init.name === 'StaticMap' && ctx._stdEmbeddedImported) {
          ctx.includes.add('#include "std/embedded.h"');
          const objArg = init.args?.[0]?.expr;
          if (objArg?.kind !== 'ObjLit') return;
          const entries: { key: string | Expression; valC: string }[] = [];
          for (const prop of (objArg.props ?? [])) {
            if (prop.computed) {
              const keyExpr = prop.key;
              const keyName = typeof keyExpr === 'object' && keyExpr?.kind === 'Ident' ? keyExpr.name : '?';
              throw ctx.errorCode('E418', null, { detail: `TypeError: StaticMap keys must be compile-time string literals; dynamic key '[${keyName}]' is not allowed` });
            }
            const valC = ctx.exprToC(prop.value!, lines, depth);
            entries.push({ key: prop.key ?? '', valC });
          }
          const idx = ctx._staticMapInlineCount ?? 0;
          ctx._staticMapInlineCount = idx + 1;
          // No runtime object; define symbol for later get() calls
          ctx.define(name, { ctype: 'StaticMapInline', varKind, _isStaticMapInline: true,
            _entries: entries, _smIdx: idx, _getFn: null });
          return;
        }

        // new HttpServer({ port: N }) → TscHttpServer server = tsc_http_server_create(N)
        if (init?.kind === 'New' && init.name === 'HttpServer' && ctx._stdNetImported) {
          const optsArg = init.args?.[0]?.expr;
          let portC = '8080';
          if (optsArg?.kind === 'ObjLit') {
            const portProp = (optsArg.props ?? []).find((pr) => pr.key === 'port');
            if (portProp) portC = ctx.exprToC(portProp.value!, lines, depth);
          }
          p(`TscHttpServer ${name} = tsc_http_server_create(${portC});`);
          ctx.define(name, { ctype: 'TscHttpServer', varKind, _isHttpServer: true });
          return;
        }

        // new WebSocket("url") → TscWebSocket ws = tsc_ws_connect(STR_LIT("url"))
        if (init?.kind === 'New' && init.name === 'WebSocket' && ctx._stdWsImported) {
          const urlC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'STR_LIT("")';
          p(`TscWebSocket ${name} = tsc_ws_connect(${urlC});`);
          ctx.define(name, { ctype: 'TscWebSocket', varKind, _isWebSocket: true });
          return;
        }

        // new WebSocketServer() → TscWebSocketServer server = tsc_ws_server_create()
        if (init?.kind === 'New' && init.name === 'WebSocketServer' && ctx._stdWsImported) {
          p(`TscWebSocketServer ${name} = tsc_ws_server_create();`);
          ctx.define(name, { ctype: 'TscWebSocketServer', varKind, _isWsServer: true });
          return;
        }

        // new UDPSocket() → TscUdpSocket udp = tsc_udp_create()
        if (init?.kind === 'New' && init.name === 'UDPSocket' && ctx._stdNetImported) {
          p(`TscUdpSocket ${name} = tsc_udp_create();`);
          ctx.define(name, { ctype: 'TscUdpSocket', varKind, _isUdpSocket: true });
          return;
        }

        // new Tasks<N>() → Tasks_N typedef + cooperative scheduler support
        if (init?.kind === 'New' && init.name === 'Tasks') {
          if (ctx._cap('async') === 'libuv') {
            throw ctx.errorCode('E304', null, { detail: "'std/embedded' requires an embedded platform target or explicit @[embedded] annotation" });
          }
          ctx.includes.add('#include "std/embedded.h"');
          const nArg = init.typeArgs?.[0];
          const n = nArg?.kind === 'TypeLiteral' ? nArg.value : '1';
          const tasksType = `Tasks_${n}`;
          if (!ctx._emittedTasksTypedefs) {
            ctx._emittedTasksTypedefs = true;
            ctx.addTop('typedef void (*TaskPollFn)(void *state);');
            ctx.addTop('typedef struct { TaskPollFn fn; void *state; bool active; String name; } TscTask;');
          }
          if (!ctx._emittedTasksStructs.has(tasksType)) {
            ctx._emittedTasksStructs.add(tasksType);
            ctx.addTop(`typedef struct { TscTask _slots[${n}]; size_t _count; } ${tasksType};`);
            ctx.addTop('');
          }
          p(`${tasksType} ${name} = {0};`);
          ctx.define(name, { ctype: tasksType, varKind: 'let', _isTasks: true, _tasksN: n, _tasksType: tasksType });
          return;
        }

        // new Buffer(n) → stack-allocated uint8_t array + Buffer struct (stdlib, not user class)
        if (init?.kind === 'New' && init.name === 'Buffer' && !ctx.classes.has('Buffer')) {
          if (!ctx._emittedBufferTypeDef) {
            ctx._emittedBufferTypeDef = true;
            ctx.addTop('typedef struct { uint8_t *data; size_t length; } Buffer;');
            ctx.addTop('');
          }
          const n = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          const dataVar = `_${name}_data_${ctx._bufDataCount ?? 0}`;
          ctx._bufDataCount = (ctx._bufDataCount ?? 0) + 1;
          const bufQual = varKind === 'const' ? 'const ' : '';
          p(`uint8_t ${dataVar}[${n}] = {0};`);
          p(`${bufQual}Buffer ${name} = {.data = ${dataVar}, .length = ${n}};`);
          const bufCapInt = init.args?.[0]?.expr?.kind === 'Literal' ? parseInt(init.args[0].expr.value) : null;
          ctx.define(name, { ctype: 'Buffer', varKind, _isBuffer: true, _bufCap: bufCapInt });
          return;
        }

        // new DataView(buf) → DataView struct pointing to buf's data
        if (init?.kind === 'New' && init.name === 'DataView') {
          if (!ctx._emittedBufferTypeDef) {
            ctx._emittedBufferTypeDef = true;
            ctx.addTop('typedef struct { uint8_t *data; size_t length; } Buffer;');
            ctx.addTop('');
          }
          if (!ctx._emittedDataViewTypeDef) {
            ctx._emittedDataViewTypeDef = true;
            ctx.addTop('typedef struct { uint8_t *data; size_t byte_offset; size_t byte_length; } DataView;');
            ctx.addTop('');
          }
          const _dvSrcName = init.args?.[0]?.expr?.kind === 'Ident' ? init.args[0].expr.name : null;
          const _dvSrcSym = _dvSrcName ? ctx.lookup(_dvSrcName) : null;
          const srcExpr = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'buf';
          const offsetExpr = init.args?.[1] ? ctx.exprToC(init.args[1].expr, lines, depth) : '0';
          const lengthExpr = init.args?.[2] ? ctx.exprToC(init.args[2].expr, lines, depth) : `${srcExpr}.length`;
          p(`DataView ${name} = {.data = ${srcExpr}.data, .byte_offset = (size_t)(${offsetExpr}), .byte_length = (size_t)(${lengthExpr})};`);
          ctx.define(name, { ctype: 'DataView', varKind: 'let', _isDataView: true, _dvCap: _dvSrcSym?._bufCap ?? null });
          return;
        }

        // new HashMap<K,V>(cap) → HashMap_K_V typedef + {.capacity = cap}
        if (init?.kind === 'New' && init.name === 'HashMap') {
          // Capacity overflow takes priority over platform error (detected by pre-scan)
          const _capViol = ctx._hmCapViolations?.get(name);
          if (_capViol) {
            const _n = _capViol.count;
            const _sfx = (_n % 10 === 1 && _n % 100 !== 11) ? 'st'
                       : (_n % 10 === 2 && _n % 100 !== 12) ? 'nd'
                       : (_n % 10 === 3 && _n % 100 !== 13) ? 'rd' : 'th';
            throw ctx.errorCode('E418', null, { detail: `RuntimeError: HashMap capacity exceeded: max ${_capViol.cap}, attempted to insert ${_n}${_sfx} entry` });
          }
          const kArg = init.typeArgs?.[0];
          const vArg = init.typeArgs?.[1];
          const kCType = kArg ? ctx.resolveType(kArg) : 'String';
          const vCType = vArg ? ctx.resolveType(vArg) : 'int32_t';
          // #364: the djb2 + tsc_string_eq probe is string-keyed by design;
          // any other key type used to emit calls to undefined functions.
          // Like capacity overflow, this is an API type error: report it before
          // the platform gate so desktop users see the real problem, not E304.
          if (kCType !== 'String') {
            throw ctx.errorCode('E418', null, { detail: `TypeError: HashMap supports String keys only (djb2 + tsc_string_eq); got '${kCType}'` });
          }
          if (ctx._cap('async') === 'libuv') {
            throw ctx.errorCode('E304', null, { detail: "'std/embedded' requires an embedded platform target or explicit @[embedded] annotation" });
          }
          ctx.includes.add('#include "std/embedded.h"');
          const kIdent = ctx.cTypeToIdent(kCType);
          const vIdent = ctx.cTypeToIdent(vCType);
          const suffix = `${kIdent}_${vIdent}`;
          const hmType = `HashMap_${suffix}`;
          const cap = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '8';
          if (!ctx._emittedHashMaps.has(hmType)) {
            ctx._emittedHashMaps.add(hmType);
            ctx.addTop(`typedef struct {`);
            ctx.addTop(`    ${kCType} keys[${cap}]; ${vCType} values[${cap}]; bool used[${cap}];`);
            ctx.addTop(`    size_t capacity; size_t count;`);
            ctx.addTop(`} ${hmType};`);
            ctx.addTop('');
          }
          p(`${hmType} ${name} = {.capacity = ${cap}};`);
          ctx.define(name, { ctype: hmType, varKind: 'let', _isHashMap: true,
            _hmSuffix: suffix, _hmCap: parseInt(cap) || 0, _hmKeyType: kCType, _hmValType: vCType });
          return;
        }

        // new Set<T>() / new Set<T>([...]) → TscSet_SUFFIX
        if (init?.kind === 'New' && init.name === 'Set') {
          if (ctx._strictRules?.has('no-dynamic-alloc')) {
            throw ctx.errorCode('E206', init, { detail: 'Set requires heap allocation' });
          }
          const tArg = init.typeArgs?.[0];
          const elemCType = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const suffix = ctx.cTypeToIdent(elemCType);
          const setType = `TscSet_${suffix}`;
          // never const in C — Set is a mutable struct
          p(`${setType} ${name} = tsc_set_create_${suffix}();`);
          const initArr = init.args?.[0]?.expr;
          if (initArr?.kind === 'ArrayLit') {
            for (const el of initArr.elems) {
              const ev = ctx.exprToC(el.expr, lines, depth);
              p(`tsc_set_add_${suffix}(&${name}, ${ev});`);
            }
          }
          ctx.define(name, { ctype: setType, varKind, _isSet: true, _setSuffix: suffix, _setElemCType: elemCType });
          return;
        }

        // new Blob([...]) → two variants:
        //   [int literals] → simple inline struct Blob {data, size, ?type}
        //   [bufVar], {type:...} → TscBlob via tsc_blob_create
        if (init?.kind === 'New' && init.name === 'Blob') {
          const firstArg = init.args?.[0]?.expr; // the array arg
          const secondArg = init.args?.[1]?.expr; // optional type arg
          const isArrayArg = firstArg?.kind === 'ArrayLit';
          const firstElem = isArrayArg ? firstArg?.elems?.[0]?.expr : undefined;
          const firstElemSym = firstElem?.kind === 'Ident' ? ctx.lookup(firstElem.name) : null;
          const isTscBlob = isArrayArg && firstElem && (firstElemSym?._isBuffer || firstElemSym?.ctype === 'Buffer');

          if (isTscBlob) {
            // TscBlob path: new Blob([buf], { type: "..." })
            ctx.includes.add('#include "std/blob.h"');
            const bufName = firstElem?.kind === 'Ident' ? firstElem.name : '';
            const bufSym = firstElemSym;
            const dataExpr = `${bufName}.data`;
            const lenExpr  = `${bufName}.length`;
            let typeStr = 'STR_LIT("")';
            if (secondArg?.kind === 'ObjLit') {
              const tp = secondArg.props?.find((p) => p.key === 'type');
              if (tp?.value?.kind === 'Literal') typeStr = `STR_LIT(${JSON.stringify(tp.value.value)})`;
            } else if (secondArg?.kind === 'Literal') {
              typeStr = `STR_LIT(${JSON.stringify(secondArg.value)})`;
            }
            p(`TscBlob ${name} = tsc_blob_create(${dataExpr}, ${lenExpr}, ${typeStr});`);
            ctx.define(name, { ctype: 'TscBlob', varKind: 'let', _isTscBlob: true });
          } else {
            // Simple inline Blob: new Blob([int, int, ...], ?typeStr)
            const elems = firstArg?.kind === 'ArrayLit'
              ? firstArg.elems.map((e: { expr: Expression }) => ctx.exprToC(e.expr, lines, depth))
              : [];
            const hasType = secondArg != null;
            const blobN = ctx._blobDataCount = (ctx._blobDataCount ?? 0); ctx._blobDataCount++;
            const dataVar = `_blob_data_${blobN}`;
            // Emit typedef
            const typedefBody = hasType
              ? 'typedef struct { uint8_t *data; size_t size; String type; } Blob;'
              : 'typedef struct { uint8_t *data; size_t size; } Blob;';
            if (!ctx._emittedBlobTypeDef) {
              ctx._emittedBlobTypeDef = typedefBody;
              ctx.addTop(typedefBody);
              ctx.addTop('');
            }
            p(`uint8_t ${dataVar}[] = {${elems.join(', ')}};`);
            let initFields = `.data = ${dataVar}, .size = ${elems.length}`;
            if (hasType) {
              let typeStrLit = 'STR_LIT("")';
              if (secondArg?.kind === 'Literal') typeStrLit = `STR_LIT(${JSON.stringify(secondArg.value)})`;
              initFields += `, .type = ${typeStrLit}`;
            }
            const blobQual = varKind === 'const' ? 'const ' : '';
            p(`${blobQual}Blob ${name} = {${initFields}};`);
            ctx.define(name, { ctype: 'Blob', varKind, _isBlob: true, _blobCap: elems.length, _hasType: hasType });
          }
          return;
        }

        // new URL(str) or new URL(path, base) → TscURL + tsc_url_parse / tsc_url_parse_relative
        if (init?.kind === 'New' && init.name === 'URL') {
          ctx.includes.add('#include "std/url.h"');
          const firstArg = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'STR_LIT("")';
          if (init.args?.length >= 2) {
            const baseArg = init.args[1] ? ctx.exprToC(init.args[1].expr, lines, depth) : 'NULL';
            p(`TscURL ${name} = tsc_url_parse_relative(${firstArg}, &${baseArg});`);
          } else {
            p(`TscURL ${name} = tsc_url_parse(${firstArg});`);
          }
          ctx.define(name, { ctype: 'TscURL', varKind: 'let', _isURL: true });
          ctx._registerCleanup(`tsc_url_free(&${name})`);
          return;
        }

        // new URLSearchParams(str) → TscURLSearchParams + tsc_search_params_parse
        if (init?.kind === 'New' && init.name === 'URLSearchParams') {
          ctx.includes.add('#include "std/url.h"');
          const strArg = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'STR_LIT("")';
          p(`TscURLSearchParams ${name} = tsc_search_params_parse(${strArg});`);
          ctx.define(name, { ctype: 'TscURLSearchParams', varKind: 'let', _isURLSearchParams: true });
          ctx._registerCleanup(`tsc_search_params_free(&${name})`);
          return;
        }

        // new Regex(pattern) → TscRegex + tsc_regex_compile
        if (init?.kind === 'New' && init.name === 'Regex') {
          ctx.includes.add('#include "std/regex.h"');
          const patternC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'STR_LIT("")';
          p(`TscRegex ${name} = tsc_regex_compile(${patternC});`);
          ctx.define(name, { ctype: 'TscRegex', varKind: 'let', _isRegex: true });
          ctx._registerCleanup(`tsc_regex_free(&${name})`);
          return;
        }

        // new Random(seed) → tsc_random_seed (TscRandom typedef is in runtime.h)
        if (init?.kind === 'New' && init.name === 'Random') {
          const seedC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`TscRandom ${name} = tsc_random_seed(${seedC});`);
          ctx.define(name, { ctype: 'TscRandom', varKind: 'let', _isRandom: true });
          return;
        }

        // new SecureRandom() → error on embedded targets
        if (init?.kind === 'New' && init.name === 'SecureRandom') {
          if (ctx._cap('os') === false) {
            throw ctx.errorCode('E300', null, { detail: '"SecureRandom" is not available on embedded targets' });
          }
          if (!ctx._emittedTscSecureRandomDef) {
            ctx._emittedTscSecureRandomDef = true;
            ctx.addTop('typedef struct { int _fd; } TscSecureRandom;');
            ctx.addTop('');
          }
          p(`TscSecureRandom ${name} = tsc_secure_random_create();`);
          ctx.define(name, { ctype: 'TscSecureRandom', varKind: 'let', _isSecureRandom: true });
          return;
        }

        // new AsyncMutex() → TscAsyncMutex
        if (init?.kind === 'New' && init.name === 'AsyncMutex') {
          p(`TscAsyncMutex ${name} = tsc_async_mutex_create();`);
          ctx.define(name, { ctype: 'TscAsyncMutex', varKind });
          return;
        }

        // new AbortController() → TscAbortController
        if (init?.kind === 'New' && init.name === 'AbortController') {
          p(`TscAbortController ${name} = tsc_abort_controller_create();`);
          ctx.define(name, { ctype: 'TscAbortController', varKind });
          ctx._registerCleanup(`tsc_abort_controller_free(&${name})`);
          return;
        }

        // new Channel<T>(cap) → Channel_T typedef + tsc_channel_create_T
        if (init?.kind === 'New' && init.name === 'Channel') {
          const tArg = init.typeArgs?.[0];
          const innerCtype = tArg ? ctx.resolveType(tArg) : 'int32_t';
          const ident = ctx.cTypeToIdent(innerCtype);
          const chanType = ensureChannelCType(ctx, innerCtype);
          // Static/embedded profile: channel storage lives in BSS, no heap.
          // The capacity must be a compile-time integer literal.
          if (ctx._allocatorName === 'static') {
            const capArg = init.args?.[0]?.expr;
            const capNum = capArg?.kind === 'Literal' && capArg.litType === 'number' ? Number(capArg.value) : NaN;
            if (!Number.isInteger(capNum) || capNum <= 0) {
              throw ctx.errorCode('E301', null, { detail: `new Channel<${innerCtype}>(cap) requires a positive integer literal capacity when allocator is "static" (static storage, no heap)` });
            }
            const cap = capNum;
            const slot = ctx._staticChannelCount++;
            const ring = `_tsc_ch_ring_${ident}_${slot}`;
            const data = `_tsc_ch_data_${ident}_${slot}`;
            ctx.addTop(`static ${innerCtype} ${data}[${cap}];`);
            // Constant initializer: BSS zero-init covers _len/_head/_closed,
            // so no runtime init call is needed — the declaration stays valid
            // C at file scope too (a top-level channel captured by an @isr
            // function is rendered `static`, and C forbids non-constant
            // static initializer expressions) (#330).
            ctx.addTop(`static TscChannel_${ident} ${ring} = { ._data = ${data}, ._cap = ${cap} };`);
            p(`${chanType} ${name} = { ._inner = &${ring} };`);
            ctx.define(name, { ctype: chanType, varKind, _isChannel: true, _channelInner: innerCtype, _channelIdent: ident });
            return;
          }
          const capC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${chanType} ${name} = { ._inner = tsc_channel_create_${ident}(${capC}) };`);
          ctx.define(name, { ctype: chanType, varKind, _isChannel: true, _channelInner: innerCtype, _channelIdent: ident });
          ctx._registerCleanup(`tsc_channel_release_${ident}(${name}._inner)`);
          return;
        }

        // new Arc<T>() — arc alloc (+ field default initializers)
        if (!typeAnn && init?.kind === 'New' && init.name === 'Arc') {
          const tArg = init.typeArgs?.[0];
          if (tArg?.kind === 'TypeRef') {
            const innerType = tArg.name;
            if (ctx._allocatorName === 'static') {
              throw ctx.errorCode('E301', null, { detail: `'new Arc<${innerType}>()' requires heap allocation (ARC), which is unavailable when allocator is "${ctx._allocatorName}"` });
            }
            p(`${innerType} *${name} = tsc_arc_alloc(sizeof(${innerType}));`);
            emitArcFieldInits(name, innerType);
            ctx.define(name, { ctype: `${innerType} *`, varKind, isPointer: true, isArc: true, derefType: innerType });
            // #394: the primary slot's death drops the pointee's owned
            // resources through X_free whenever the class has any (strings,
            // arrays, class fields) — not just string fields.
            ctx._ensureClassFree(innerType);
            const freeFn = ctx.classes.get(innerType)?._classFreeFn;
            ctx._registerCleanup(freeFn ? `${freeFn}(${name}); tsc_arc_release(${name})` : `tsc_arc_release(${name})`);
            return;
          }
        }

        // new Weak<T>(src) → weak create
        if (!typeAnn && init?.kind === 'New' && init.name === 'Weak') {
          const tArg = init.typeArgs?.[0];
          if (tArg?.kind === 'TypeRef') {
            const innerType = tArg.name;
            const argC = init.args?.[0] ? ctx.exprToC(init.args[0].expr, lines, depth) : 'NULL';
            p(`${innerType} *${name} = tsc_weak_create(${argC});`);
            ctx.define(name, { ctype: `${innerType} *`, varKind, isPointer: true, isWeak: true, derefType: innerType });
            ctx._registerCleanup(`tsc_weak_release(${name})`);
            return;
          }
        }

        // let w: Weak<T>; without init → NULL-init weak pointer
        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Weak' && !init) {
          const tArg = typeAnn.typeArgs?.[0];
          if (tArg?.kind === 'TypeRef') {
            const innerType = tArg.name;
            p(`${innerType} *${name} = NULL;`);
            ctx.define(name, { ctype: `${innerType} *`, varKind, isPointer: true, isWeak: true, derefType: innerType });
            ctx._registerCleanup(`tsc_weak_release(${name})`);
            return;
          }
        }

        // Borrow check: Arc<T> requires a heap allocator
        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Arc' && ctx._allocatorName === 'static') {
          throw ctx.errorCode('E301', null, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
        }

        // let x: Arc<T> = new T(args) / new Arc<T>() — arc alloc; a direct
        // `new T(args)` with a user ctor runs the ctor inside the block
        // (`*x = T_new(args)`), otherwise field defaults are applied (#394)
        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Arc' && init?.kind === 'New') {
          const tArg = typeAnn.typeArgs?.[0];
          if (tArg?.kind === 'TypeRef') {
            const innerType = tArg.name;
            const directNew = init.name === innerType;
            const hasCtor = ctx.classes.get(innerType)?.methods?.some((m) => m.name === 'constructor');
            if (directNew && !hasCtor && (init.args?.length ?? 0) > 0) {
              throw ctx.errorCode('E415', init, { detail: `TypeError: class '${innerType}' has no constructor: 'new ${innerType}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${init.args!.length})` });
            }
            p(`${innerType} *${name} = tsc_arc_alloc(sizeof(${innerType}));`);
            if (directNew && hasCtor) {
              const argsC = (init.args ?? []).map((a: Argument) => ctx.exprToC(a.expr ?? a, lines, depth)).join(', ');
              p(`*${name} = ${innerType}_new(${argsC});`);
              // #405: X_new's {0}-based return wipes the block's _refcount=1 —
              // restore it, or a shared handle frees early (rc must be exact).
              p(`${name}->_refcount = 1;`);
            } else {
              emitArcFieldInits(name, innerType);
            }
            ctx.define(name, { ctype: `${innerType} *`, varKind, isPointer: true, isArc: true, derefType: innerType });
            // #394: primary-slot death — X_free when the class has one
            ctx._ensureClassFree(innerType);
            const freeFn = ctx.classes.get(innerType)?._classFreeFn;
            ctx._registerCleanup(freeFn ? `${freeFn}(${name}); tsc_arc_release(${name})` : `tsc_arc_release(${name})`);
            return;
          }
        }

        // #416 arc-class: let s: Node = new Node(...) (or inferred) where Node
        // is an arc-marked @heap class — new-expr's arc path already emitted
        // the tsc_arc_alloc block and yields the handle tmp; bind it as an
        // owning Arc slot with the primary-slot cleanup (X_free + release).
        if (init?.kind === 'New' && ctx._arcClasses?.get(init.name)?.arc
            && (ctx.classes.get(init.name)?._isHeap || ctx._userClassPre?.get(init.name)?.isHeap)) {
          const cname = init.name;
          const initC = ctx.exprToC(init, lines, depth);
          p(`${cname} *${name} = ${initC};`);
          ctx.define(name, { ctype: `${cname} *`, varKind, isPointer: true, isArc: true, derefType: cname });
          ctx._ensureClassFree(cname);
          const freeFn5 = ctx.classes.get(cname)?._classFreeFn;
          ctx._registerCleanup(freeFn5 ? `${freeFn5}(${name}); tsc_arc_release(${name})` : `tsc_arc_release(${name})`);
          return;
        }

        // w.upgrade() → weak upgrade (result needs arc_release inside null-check)
        if (!typeAnn && init?.kind === 'Call' &&
            init.callee?.kind === 'Member' && init.callee.prop === 'upgrade') {
          const weakSym2 = init.callee.object?.kind === 'Ident' ? ctx.lookup(init.callee.object.name) : null;
          if (weakSym2?.isWeak) {
            const innerType2 = weakSym2.derefType;
            ctx._inWeakUpgrade = true;
            const weakC2 = ctx.exprToC(init.callee.object, lines, depth);
            ctx._inWeakUpgrade = false;
            p(`${innerType2} *${name} = tsc_weak_upgrade(${weakC2});`);
            ctx.define(name, { ctype: `${innerType2} *`, varKind, isPointer: true, isArcUpgrade: true, derefType: innerType2 });
            return;
          }
        }

        // let b = a where a is Arc → arc retain
        // #414: an explicit `let b: Arc<T> = a` annotation takes the same
        // path — the !typeAnn gate used to drop it to a bare pointer copy
        // with no retain, no isArc flag and no scope release (the inferred
        // form above was the only one retaining). The source symbol stays
        // the type authority (derefType); non-Arc annotations still fall
        // through untouched.
        // #416 arc-class: `let b: Node = a` — the plain class name IS the
        // handle type of an arc-marked @heap class, so the copy retains.
        const _annArcClass = typeAnn?.kind === 'TypeRef'
          && !!ctx._arcClasses?.get(typeAnn.name)?.arc
          && !!(ctx.classes.get(typeAnn.name)?._isHeap || ctx._userClassPre?.get(typeAnn.name)?.isHeap);
        if ((!typeAnn || (typeAnn.kind === 'TypeRef' && (typeAnn.name === 'Arc' || _annArcClass))) && init?.kind === 'Ident') {
          const initSym3 = ctx.lookup(init.name);
          if (initSym3?.isArc) {
            const innerType3 = initSym3.derefType;
            p(`${innerType3} *${name} = tsc_arc_retain(${init.name});`);
            // #457: a retain copy is a SHARE slot — its reassign drop-old is
            // release-only (the pointee's resources belong to the primary
            // owner), tracked through _arcShareRef.
            ctx.define(name, { ctype: `${innerType3} *`, varKind, isPointer: true, isArc: true, derefType: innerType3, _arcShareRef: true });
            ctx._registerCleanup(`tsc_arc_release(${name})`);
            return;
          }
        }

        // Promise.resolve(expr) → Promise_T typedef + struct init
        if (init?.kind === 'Call' &&
            init.callee?.kind === 'Member' &&
            init.callee.object?.kind === 'Ident' && init.callee.object.name === 'Promise' &&
            init.callee.prop === 'resolve') {
          // #398 Ф3: types computed by the shared ctor helper — the scan and
          // the expression route (callToC) must agree with this initializer.
          const info = _promiseCtorInfo(ctx, init);
          ctx._emitPromiseTypedef(info.promiseType, info.innerCType);
          const argC = init.args?.[0]?.expr ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${info.promiseType} ${name} = { ._done = true, ._result = ${argC}, ._ok = true };`);
          ctx.define(name, { ctype: info.promiseType, varKind });
          return;
        }

        // Promise.reject<T>(error) → Promise_T_E typedef + rejected struct
        if (init?.kind === 'Call' &&
            init.callee?.kind === 'Member' &&
            init.callee.object?.kind === 'Ident' && init.callee.object.name === 'Promise' &&
            init.callee.prop === 'reject') {
          const info = _promiseCtorInfo(ctx, init);
          ctx._emitPromiseTypedef(info.promiseType, info.innerCType, info.errCType);
          const errC = init.args?.[0]?.expr ? ctx.exprToC(init.args[0].expr, lines, depth) : '0';
          p(`${info.promiseType} ${name} = { ._done = true, ._ok = false, ._error = ${errC} };`);
          ctx.define(name, { ctype: info.promiseType, varKind });
          return;
        }

        // new Promise<T>((resolve, reject) => { ... }) — #398 Ф3/2: the
        // executor runs synchronously at construction; its statements are
        // emitted inline and resolve/reject are intercepted (callToC, via
        // _executorTarget) as ready-struct assignments into this local. This
        // replaces the legacy statics (_lambda_N_result/_done), whose values
        // survived re-executed constructions (stale loop iterations) and whose
        // final literal hardcoded `._ok = true` (a rejected promise lied as
        // resolved).
        if (init?.kind === 'New' && init.name === 'Promise') {
          const annCt = typeAnn ? ctx.resolveType(typeAnn) : null;
          const info = _promiseExecutorInfo(ctx, init, annCt?.startsWith('Promise_') ? annCt : null);
          if (info.status === 'error') throw ctx.errorCode('E415', init, { detail: info.detail });
          ctx._emitPromiseTypedef(info.promiseType, info.innerCType, info.hasReject ? info.errCType : undefined);
          p(`${info.promiseType} ${name} = {0};`);
          const prevEt = ctx._executorTarget;
          ctx._executorTarget = { target: name, promiseType: info.promiseType, inner: info.innerCType, errCType: info.errCType, resolveParam: info.resolveParam, rejectParam: info.rejectParam };
          for (const s of info.bodyStmts) ctx.visitStmt(s, lines, depth);
          ctx._executorTarget = prevEt;
          ctx.define(name, { ctype: info.promiseType, varKind });
          return;
        }

        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'never') {
          throw ctx.errorCode('E106', null, { detail: '"never" cannot be used as a variable type' });
        }
        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'void') {
          throw ctx.errorCode('E106', null, { detail: '"void" can only be used as a return type' });
        }
        if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Arc' && ctx._allocatorName === 'static') {
          throw ctx.errorCode('E301', null, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
        }
        // Fat-pointer assignment: let x: Interface = (new Foo() as Interface) or (new Foo())
        if (typeAnn?.kind === 'TypeRef' && ctx.interfaces.has(typeAnn.name)) {
          const ifaceName = typeAnn.name;
          // Unwrap `as Interface` cast if present
          const innerInit = (init?.kind === 'Cast' &&
            init.castType?.kind === 'TypeRef' && init.castType.name === ifaceName)
            ? init.expr : init;
          // new Foo() → create temp var, then fat-ptr
          if (innerInit?.kind === 'New' && ctx.classes.has(innerInit.name) && !ctx.interfaces.has(innerInit.name)) {
            const className = innerInit.name;
            const classDef = ctx.classes.get(className);
            const tempName = `_${innerInit.name.toLowerCase()}_${ctx.tempCount++}`;
            const initC = ctx.exprToC(innerInit, lines, depth);
            p(`${className} ${tempName} = ${initC};`);
            ctx.define(tempName, { ctype: className, varKind: 'let' });
            const hasExplicit = classDef?.implements_?.some((impl: TypeRef | string) => (typeof impl === 'string' ? impl : impl.name) === ifaceName);
            const vtableName = hasExplicit
              ? `${className}_${ifaceName}_vtable`
              : `_${className}_${ifaceName}_vtable`;
            if (!hasExplicit) ctx._ensureImplicitVtable(className, ifaceName);
            p(`${ifaceName} ${name} = { .self = &${tempName}, .vtable = &${vtableName} };`);
            ctx.define(name, { ctype: ifaceName, varKind });
            return;
          }
        }
        // Fat-pointer assignment: let x: Interface = concreteVar  OR  let x: Interface = (concreteVar as Interface)
        if (typeAnn?.kind === 'TypeRef' && ctx.interfaces.has(typeAnn.name)) {
          const ifaceName = typeAnn.name;
          // Unwrap cast: (concreteVar as Interface) → concreteVar
          const innerInit2 = (init?.kind === 'Cast' && init.castType?.kind === 'TypeRef' && init.castType.name === ifaceName) ? init.expr : init;
          if (innerInit2?.kind !== 'Ident') { /* fall through */ }
          else {
          const argName = innerInit2.name;
          const argSym = ctx.lookup(argName);
          if (argSym && argSym.ctype && !ctx.interfaces.has(argSym.ctype)) {
            const argClass = ctx.classes.get(argSym.ctype);
            if (argClass) {
            const className = argSym.ctype;
            const hasExplicit = argClass.implements_?.some((impl: TypeRef | string) => (typeof impl === 'string' ? impl : impl.name) === ifaceName);
            const vtableName = hasExplicit
              ? `${className}_${ifaceName}_vtable`
              : `_${className}_${ifaceName}_vtable`;
            if (!hasExplicit) ctx._ensureImplicitVtable(className, ifaceName);
            p(`${ifaceName} ${name} = {.self = &${argName}, .vtable = &${vtableName}};`);
            ctx.define(name, { ctype: ifaceName, varKind });
            return;
            }
          }
          } // end if innerInit2?.kind === 'Ident'
        }
        let ctype = typeAnn ? ctx.resolveType(typeAnn) : (init ? ctx.inferType(init) : 'double');
        // An n-suffixed literal keeps 64-bit exactness: under a float default the
        // plain `1` in `42n + 1` would drag inferType to double; the effective
        // (integer-ranked) type must win instead.
        if (!typeAnn && init && hasBigintLiteral(init)) {
          const eff = ctx._effectiveType(init);
          if (eff === 'int64_t' || eff === 'uint64_t') ctype = eff;
        }
        // W011: warn about expensive types on 8-bit targets
        if (ctx._cap('bits') < 32) {
          const expensive: Record<string, string> = { int64_t: 'i64', uint64_t: 'u64', double: 'f64', float: 'f32' };
          const tsName = expensive[ctype];
          if (tsName) ctx.warnCode('W011', node, { type: tsName });
        }
        if (ctype === 'String *' && init?.kind === 'Ident') {
          const initSym = ctx.lookup(init.name);
          if (initSym?.isRefParam && initSym?.derefType === 'String') ctype = 'String';
        }
        // Reading a volatile variable into a local gives a plain (non-volatile) type
        if (!typeAnn && ctype.startsWith('volatile ')) ctype = ctype.slice('volatile '.length);
        if (!typeAnn && init && init.kind === 'Literal' && init.litType === 'number') {
          // #314: float text (not hex, contains '.' or e/E) keeps f64 under
          // an integer defaultNumber — TS parity: `const a = 1.5` is a float
          // value. Float/decimal defaults keep their own type as before.
          const _litV = String(init.value).replace(/_/g, '');
          const _floatText = !/^0[xX]/.test(_litV) && (_litV.includes('.') || /[eE]/.test(_litV));
          const _dnC = ctx._tsNameToCType(ctx._defaultNumber);
          ctype = _floatText && !['float', 'double', 'd8_t', 'd16_t', 'd32_t', 'd64_t'].includes(_dnC)
            ? 'double' : _dnC;
        }
        // ObjLit with named fields and no type annotation → defer as individual consts (expanded at destructuring)
        if (!typeAnn && init?.kind === 'ObjLit' && init.props?.length > 0 && init.props.every((p) => !p.spread && !p.computed)) {
          for (const p of init.props) {
            if (p.value) ctx._checkNoBareThrows(p.value);
          }
          const anonName = `_anon_${ctx._anonStructCount++}`;
          const fields = init.props.map((p) => {
            const ft = ctx.inferType(p.value);
            // `_internal`: `ft` is a C type name ('String', 'int32_t') — the
            // standalone-name guards in resolveType (E106) must not fire when
            // these synthetic field annotations are re-resolved (#355 follow-up:
            // _ensureClassFree on a generic param backed by this shape).
            return { name: typeof p.key === 'string' ? p.key : '', typeAnn: { kind: 'TypeRef' as const, name: ft, typeArgs: [], _internal: true }, _ctype: ft };
          });
          // Defer emission: don't create typedef or variable yet — expand at destructuring time
          ctx._deferredAnons.set(name, { fields, init });
          ctx.define(name, { ctype: anonName, varKind, initNode: init, deferredAnon: true });
          ctx.classes.set(anonName, { isStruct: true, fields });
          return;
        }
        // Regular (non-const) enums, opt types, and structs don't use const qualifier in C
        const enumDef2 = ctx.classes.get(ctype);
        const isGenericClassInst = !enumDef2 && ctx._genericClasses &&
          [...ctx._genericClasses.keys()].some((n: string) => ctype.startsWith(n + '_'));
        // #391: an inferred `X *` binding where X is Arc-managed owns one
        // reference — but only for fresh-owned sources: a fn declared to
        // return Arc<T> (it retains for the caller), .clone()/structuredClone
        // (a fresh tsc_arc_alloc block). Borrows must NOT release: field and
        // index reads copy a handle the owner still holds, and a Weak<T>
        // return is not an owning reference (the annotated Weak path emits no
        // cleanup either). An Ident source never reaches here: the isArc copy
        // branch above retains and returns early, non-arc idents are borrows.
        const _inferredArcInner = !typeAnn && ctype?.endsWith(' *')
          ? ctype.slice(0, -2).trim() : null;
        let _isInferredArc = false;
        if (_inferredArcInner && init?.kind === 'Call' && ctx._arcClasses.get(_inferredArcInner)?.arc) {
          if (init.callee?.kind === 'Ident') {
            const _fnSymArc = ctx.lookup(init.callee.name);
            const _rtArc = _fnSymArc?.returnType;
            _isInferredArc = (_rtArc?.kind === 'TypeRef' && _rtArc.name === 'Arc')
              || init.callee.name === 'structuredClone';
          } else if (init.callee?.kind === 'Member' && init.callee.prop === 'clone') {
            _isInferredArc = true;
          }
        }
        // opt_ types suppress const only when inferred (no type annotation); with explicit T|null annotation, keep const
        // #365: a `const` decl emitted without its initializer (promoted-static
        // split-init) is completed by a runtime assignment — the storage is
        // written after declaration, so the C const qualifier must not apply.
        // #391: an inferred Arc binding must drop the C const qualifier too —
        // tsc_arc_release decrements the pointee refcount, which a const
        // pointer makes read-only (same reason Arc paths emit no const).
        const suppressConst = !init || (enumDef2?.isEnum && !enumDef2?.isConst && !enumDef2?.isStringLiteralUnion) || enumDef2?.isKeyOf || enumDef2?.isMutable || enumDef2?.isStruct || (ctype.startsWith('opt_') && !typeAnn) || ctype.startsWith('_anon_') || ctype === 'Slice_u8' || (enumDef2 && !enumDef2.isEnum && !enumDef2.isStruct && !enumDef2.isScalarAlias && !enumDef2.isTuple) || isGenericClassInst || ctype.startsWith('volatile ') || ctype === 'Date' || ctype === 'Arena' || _isInteriorMutableCollection(ctype) || _isInferredArc;
        const qualifier = (varKind === 'const' && !suppressConst) ? 'const ' : '';

        // #394: EVERY non-empty literal declaration heap-copies its elements.
        // Invariant: capacity > 0 ⇒ heap-backed data — every death site
        // (tsc_array_free, resize/reallocate replacing the store, push
        // growth) may free/realloc the buffer unconditionally. The old
        // #298 s3 push pre-scan marked only mutation targets and missed
        // resize/reallocate/cleanup frees (stack `free` = UB); universal
        // heapification replaces it. Covers `T[]`, `Array<T>` and inferred
        // paths; closure-element literals are handled in their own branch
        // below (they carry extra ARC metadata).
        if (init?.kind === 'ArrayLit' && (init.elems?.length ?? 0) > 0
            && !init.elems.some((e: { spread?: boolean }) => e.spread)
            && ctype?.startsWith('Array_') && !ctype.endsWith(' *')
            && ctype !== 'Array_tsc_closure') {
          // Inferred literal: keep the E120 mixed-elements check the
          // expression path performs (an annotation resolves it instead).
          if (!typeAnn) ctx._checkLitMixed(node, init.elems as { expr: Expression }[]);
          // Keep the E415 bare-throws check the expression path performs on
          // literal elements ([risky()] must not silently become a Result).
          ctx._checkNoBareThrows(init);
          const elemIdent = ctype.slice(6);
          const et = ctx._arrIdentToCType(elemIdent);
          ctx._ensureArrayStruct(ctype, et);
          // The registered cleanup references the free macro — make sure it
          // exists for non-runtime element types (d32, aliases, ...).
          ctx._ensureArrayFreeMacro(elemIdent, ctype, et);
          ctx._expectedType = et.startsWith('Array_') ? et : null;
          const elems = ctx.arrayLitToC(init, et, lines, depth);
          ctx._expectedType = null;
          const initC = heapArrayLitStore(ctx, elems, et, p, init);
          if (ctx._gotoCleanupPreDecls?.has(name)) {
            // Pre-declared as {0} at fn top (goto-cleanup pattern): assign,
            // don't redeclare.
            p(`${name} = (${ctype})${initC};`);
          } else {
            p(`${qualifier}${ctype} ${name} = ${initC};`);
          }
          borrowedElemRetains(ctx, init, et, name, p);
          ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
          // initNode: stdlib static validators (decodeUtf8 E418) follow an
          // Ident argument back to its literal declaration.
          ctx.define(name, { ctype, elemType: elemIdent, arrElemCType: et, isArray: true, arraySize: elems.length, varKind, initNode: init });
          return;
        }

        // Optional type (opt_T): handle null/value init
        if (ctype.startsWith('opt_') && init) {
          const isNullInit = init.kind === 'Literal' && init.litType === 'null';
          if (isNullInit) {
            p(`${qualifier}${ctype} ${name} = {false, 0};`);
          } else {
            // Nullable literal union: a string literal maps onto the inner SLU
            // enum constant; a numeric literal is member-checked (E114) first
            const innerT = ctx._pendingOptTypedefs.get(ctype);
            const innerDef = innerT ? ctx.classes.get(innerT) : null;
            if (innerDef?.isStringLiteralUnion && init.kind === 'Literal' && init.litType === 'string') {
              const val = String(init.value);
              if (!((innerDef.members as string[] | undefined) ?? []).includes(val)) {
                throw ctx.errorCode('E114', node, { value: val, type: innerT! });
              }
              p(`${qualifier}${ctype} ${name} = {true, ${innerDef.enumConstPrefix ?? innerT}_${val}};`);
              ctx.define(name, { ctype, varKind });
              return;
            }
            if (innerDef?.isNumericLiteralUnion && init.kind === 'Literal' && init.litType === 'number') {
              const val = String(init.value);
              if (!((innerDef.members as string[] | undefined) ?? []).includes(val)) {
                throw ctx.errorCode('E114', node, { value: val, type: innerT! });
              }
            }
            const valC = ctx.exprToC(init, lines, depth);
            // If init already evaluates to opt_T (e.g., from x?.toString()), assign directly
            const initType = ctx.inferType(init);
            if (initType === ctype) {
              p(`${qualifier}${ctype} ${name} = ${valC};`);
            } else {
              p(`${qualifier}${ctype} ${name} = {true, ${valC}};`);
            }
          }
          // Non-negative at() index: mark as potentially OOB (null check when printing)
          // Must be read AFTER exprToC(init) which sets _lastAtNonNeg / _lastPopEmpty / _lastOptIsNull
          const atNonNeg = ctx._lastAtNonNeg ?? false;
          ctx._lastAtNonNeg = undefined;
          const emptyPop = ctx._lastPopEmpty ?? false;
          ctx._lastPopEmpty = undefined;
          const parsedNull = ctx._lastOptIsNull ?? false;
          ctx._lastOptIsNull = undefined;
          ctx.define(name, { ctype, varKind, optIsNull: isNullInit || atNonNeg || emptyPop || parsedNull });
          // Track pool vars for auto-drop at block exit
          // #399 stage 1: pool refs are P* — detect via the class registry
          if (ctype?.endsWith(' *') && ctx._currentBlockPoolVars) {
            const _pcls2 = ctype.slice(0, -2);
            if (ctx.classes.get(_pcls2)?._isPool) {
              ctx._currentBlockPoolVars.push({ name, className: _pcls2 });
            }
          }
          // Heap vars are auto-registered in define()
          // Move semantics for pool refs: mark source moved and zero out
          if (ctype?.endsWith(' *') && ctx.classes.get(ctype.slice(0, -2))?._isPool && init?.kind === 'Ident') {
            const initSym2 = ctx.lookup(init.name);
            if (initSym2) {
              initSym2._moved = true;
              initSym2._movedLine = node.line;
              initSym2._movedSourceNode = init;
            }
            if (initSym2?.varKind === 'let') {
              p(`${init.name} = NULL;`);
            }
          }
          if (ctx._lastHalRead) { p(`(void)${name};`); ctx._lastHalRead = null; }
          return;
        }

        // Move semantics for heap pointers: mark source moved and zero out.
        // Self-contained route: marking BEFORE the generic tail's exprToC
        // made the init read itself trip E002 (use of moved value) — emit
        // the decl directly and return (#359 p2).
        if (ctype?.endsWith(' *') && init?.kind === 'Ident' && ctx.classes.get(ctype.slice(0, -2))?._isHeap) {
          const initSym3 = ctx.lookup(init.name);
          if (initSym3?._moved) {
            throw ctx.errorCode('E002', init, { name: init.name });
          }
          if (initSym3?.varKind === 'const') {
            if (ctx._strictRules?.size) {
              ctx.warnCode('W008', node, { name: init.name });
            } else {
              throw ctx.errorCode('E003');
            }
          }
          p(`${ctx.varDecl(qualifier, ctype, name)} = ${init.name};`);
          ctx.define(name, { ctype, varKind });
          if (initSym3) {
            initSym3._moved = true;
            initSym3._movedLine = node.line;
            initSym3._movedSourceNode = init;
          }
          if (initSym3?.varKind === 'let') {
            p(`${init.name} = NULL;`);
          }
          return;
        }

        // String literal union: handle string literal init → enum value
        if (enumDef2?.isStringLiteralUnion && init?.kind === 'Literal' && init.litType === 'string') {
          const val = init.value;
          if (!(enumDef2.members as string[] | undefined)?.includes(val)) {
            throw ctx.errorCode('E114', null, { value: val, type: ctype });
          }
          p(`${qualifier}${ctype} ${name} = ${ctype}_${val};`);
          ctx.define(name, { ctype, varKind });
          return;
        }

        // Numeric literal union: member-set check on literal init (values compare
        // numerically so 1 matches a 1 member); decl itself is the plain C path below
        if (enumDef2?.isNumericLiteralUnion && init?.kind === 'Literal' && init.litType === 'number') {
          const val = init.value;
          const members = (enumDef2.members as string[] | undefined) ?? [];
          if (!members.some((m) => Number(m) === Number(val))) {
            throw ctx.errorCode('E114', null, { value: val, type: ctype });
          }
        }

        // TypeFixedArray → C stack array: int32_t arr[N] = {elems}
        if (typeAnn?.kind === 'TypeFixedArray') {
          const et = ctx.resolveType(typeAnn.element);
          const size = typeAnn.size;
          if (init?.kind === 'ArrayLit') {
            const elems = ctx.arrayLitToC(init, et, lines, depth);
            if (elems.length === 1) {
              // Single-element: C fill/zero-init shorthand (e.g. [0] → {0})
              p(`${et} ${name}[${size}] = {${elems[0]}};`);
            } else if (elems.length !== size) {
              throw ctx.errorCode('E113', null, { detail: `array literal has ${elems.length} elements but type ${ctx.ctypeToTsName(et)}[${size}] requires exactly ${size}` });
            } else {
              p(`${et} ${name}[${size}] = {${elems.join(', ')}};`);
            }
          } else if (init) {
            const initC = ctx.exprToC(init, lines, depth);
            p(`${et} ${name}[${size}] = ${initC};`);
          } else {
            p(`${et} ${name}[${size}] = {0};`);
          }
          ctx.define(name, { ctype: et, isArray: true, arraySize: size, isFixedArray: true, varKind });
          return;
        }

        // TypeArray → managed Array_T struct
        if (typeAnn?.kind === 'TypeArray' && typeAnn.element?.kind !== 'TypeFunc') {
          const et = ctx.resolveType(typeAnn.element);
          // #361: @heap class elements — bare-class array name + `X *` C pair
          const arrName = `Array_${ctx._arrayElemIdent(et)}`;
          ctx._ensureArrayStruct(arrName, et);
          const elemIdent = ctx._arrayElemIdent(et);

          // new T[N] → heap-backed store + Array_T struct (#394 invariant:
          // capacity > 0 ⇒ heap data — a stack buffer breaks push growth,
          // resize/reallocate replacement and the exit free). The size may
          // be a runtime expression: capture it once, it can carry calls.
          if (init?.kind === 'New' && init.arraySize != null) {
            const nC = ctx.exprToC(init.arraySize, lines, depth);
            const nVar = `_n_${ctx.tempCount++}`;
            const heapVar = `_d_${ctx.tempCount++}`;
            ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
            p(`size_t ${nVar} = (size_t)(${nC});`);
            p(`${et} *${heapVar} = (${et}*)_tsc_arr_data_alloc(${nVar} * sizeof(${et}));`);
            p(`memset(${heapVar}, 0, ${nVar} * sizeof(${et}));`);
            if (ctx._gotoCleanupPreDecls?.has(name)) {
              // Pre-declared as {0} at fn top (goto-cleanup pattern): assign, don't redeclare
              p(`${name} = (${arrName}){.data = ${heapVar}, .length = ${nVar}, .capacity = ${nVar}};`);
            } else {
              p(`${arrName} ${name} = {.data = ${heapVar}, .length = ${nVar}, .capacity = ${nVar}};`);
            }
            ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
            ctx.define(name, { ctype: arrName, elemType: elemIdent, arrElemCType: et, isArray: true, varKind });
            return;
          }
          if (!init || (init.kind === 'ArrayLit' && init.elems.length === 0)) {
            // Empty array literal or no init
            if (ctx._gotoCleanupPreDecls?.has(name)) {
              // Pre-declared as {0} at fn top — already zeroed (data=NULL), nothing to emit
            } else {
              p(`${qualifier}${arrName} ${name} = {.data = NULL, .length = 0, .capacity = 0};`);
            }
          } else if (init.kind === 'ArrayLit') {
            // #394: heap-copy the elements (capacity > 0 ⇒ heap data).
            // Normally intercepted by the universal literal branch above;
            // kept here so this path can never regress to a stack store.
            ctx._checkNoBareThrows(init);
            ctx._expectedType = et?.startsWith('Array_') ? et : null;
            const elems = ctx.arrayLitToC(init, et, lines, depth);
            ctx._expectedType = null;
            ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
            const initC = heapArrayLitStore(ctx, elems, et, p, init);
            if (ctx._gotoCleanupPreDecls?.has(name)) {
              // Pre-declared at fn top (goto-cleanup pattern): assign a compound literal
              p(`${name} = (${arrName})${initC};`);
            } else {
              p(`${qualifier}${arrName} ${name} = ${initC};`);
            }
            borrowedElemRetains(ctx, init, et, name, p);
            ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
          } else {
            // #384 A3: same nested-element E009 as the unannotated path —
            // `let b: Inner[] = arr2[0]` never reaches the late chain.
            if (init.kind === 'Index') {
              const _arrT = ctx.inferType(init.object);
              if (_arrT?.startsWith('Array_')) {
                const _elem = _arrT.slice(6);
                if (!PRIMITIVE_IDENTS.has(_elem) && _elem !== 'string' && !_elem.startsWith('ref_')) {
                  throw ctx.errorCode('E009', init);
                }
              }
            }
            // #384 A3: array-field move-out guard before emission.
            const _afGuard = _guardArrayFieldMoveOut(ctx, node, init);
            if (init.kind === 'Ident' && tryArrayMoveDecl(ctx, node, lines, depth, name, arrName, init, varKind)) return;
            ctx._expectedType = arrName;
            ctx._newArrayElemHint = et;
            const initC = ctx.exprToC(init, lines, depth);
            ctx._newArrayElemHint = null;
            ctx._expectedType = null;
            if (ctx._gotoCleanupPreDecls?.has(name)) {
              p(`${name} = ${initC};`);
            } else {
              p(`${qualifier}${arrName} ${name} = ${initC};`);
            }
            if (_afGuard) {
              _markArrayFieldMoved(ctx, p, node, init as Expression & { kind: 'Member'; object: { kind: 'Ident'; name: string }; prop: string }, _afGuard, name);
            }
            // Register cleanup if heap-allocated (new Array or method returning new array)
            if (HEAP_ARRAY_KEYWORDS.some((k: string) => initC.includes(k)) || _callReturnsOwnedArray(ctx, init)) {
              // #394 Ф2: arbitrary calls (user fns, matchAll, map.entries) do
              // not self-ensure their result's free helper — nested-array and
              // MapEntry element macros must exist before the death site.
              ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
              ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
            }
          }
          ctx.define(name, { ctype: arrName, elemType: elemIdent, arrElemCType: et, isArray: true,
                              arraySize: init?.kind === 'ArrayLit' ? ctx.arrayLitSize(init) : undefined, varKind,
                              // #422: keep Call/RangeIndex initializers too — the
                              // growth-mutator guard reads them to spot borrowed
                              // data (range view / Promise.all) before realloc UB.
                              initNode: init && ['ArrayLit', 'Call', 'RangeIndex'].includes(init.kind) ? init : undefined });
          return;
        }

        // Inferred Array_T type (no typeAnn, e.g. result of arr.filter/map/concat/slice)
        // Exclude pointer types (Array_T * = Ref/Mut<Array<T>>) which need different handling
        if (!typeAnn && ctype?.startsWith('Array_') && !ctype.endsWith(' *') && init) {
          if (ctype.startsWith('Array_ref_')) {
            const initC = ctx.exprToC(init, lines, depth);
            const qualifier = varKind === 'const' ? 'const ' : '';
            p(`${qualifier}${ctype} ${name} = ${initC};`);
            ctx.define(name, { ctype, varKind });
            return;
          }
          if (ctype.startsWith('Array_Tuple_')) {
            if (init.kind === 'Ident' && tryArrayMoveDecl(ctx, node, lines, depth, name, ctype, init, varKind)) return;
            const initC = ctx.exprToC(init, lines, depth);
            const qualifier = varKind === 'const' ? 'const ' : '';
            p(`${qualifier}${ctype} ${name} = ${initC};`);
            ctx.define(name, { ctype, varKind });
            return;
          }
          const elemIdent = ctype.slice(6); // Array_i32 → i32
          const etC2 = ctx._arrIdentToCType(elemIdent);
          ctx._ensureArrayStruct(ctype, etC2);
          // #384 A3: `let b = arr2[0]` (nested owned array) never reaches
          // the generic late chain — this interceptor returns first. Same
          // E009 rule as the late Index branch: only primitive/string
          // elements may be copied out by index.
          if (init.kind === 'Index') {
            const _arrT = ctx.inferType(init.object);
            if (_arrT?.startsWith('Array_')) {
              const _elem = _arrT.slice(6);
              // ref_X elements are borrows (Ref<T> values) — copying one
              // out by index is fine, unlike owned nested arrays.
              if (!PRIMITIVE_IDENTS.has(_elem) && _elem !== 'string' && !_elem.startsWith('ref_')) {
                throw ctx.errorCode('E009', init);
              }
            }
          }
          // #384 A3: `let b = o.arr` — array-field move-out guard (E003/
          // E004/E007 for non-zeroable owners) before any emission.
          const _afGuard = _guardArrayFieldMoveOut(ctx, node, init);
          if (tryArrayMoveDecl(ctx, node, lines, depth, name, ctype, init, varKind)) return;
          const _ownedCallArr = _callReturnsOwnedArray(ctx, init);
          const initC = ctx.exprToC(init, lines, depth);
          const isHeap = HEAP_ARRAY_KEYWORDS.some((k: string) => initC.includes(k)) || _ownedCallArr;
          const suppressConst2 = ctx._lastSuppressConst;
          ctx._lastSuppressConst = undefined;
          if (isHeap) {
            p(`${ctype} ${name} = ${initC};`);
            if (_ownedCallArr) {
              // #394 Ф2: arbitrary calls (user fns, matchAll, map.entries) do
              // not self-ensure their result's free helper — ensure it before
              // the death site (idempotent for keyword-covered paths).
              ctx._ensureArrayFreeMacro(elemIdent, ctype, etC2);
            }
            ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
          } else {
            const effQual2 = suppressConst2 ? '' : qualifier;
            p(`${ctx.varDecl(effQual2, ctype, name)} = ${initC};`);
          }
          if (_afGuard) {
            _markArrayFieldMoved(ctx, p, node, init as Expression & { kind: 'Member'; object: { kind: 'Ident'; name: string }; prop: string }, _afGuard, name);
          }
          ctx.define(name, { ctype, elemType: elemIdent, arrElemCType: etC2, isArray: true, varKind,
                              // #422: borrowed-data provenance for the growth guard
                              // (range view / Promise.all initializers — same as above).
                              initNode: init && ['ArrayLit', 'Call', 'RangeIndex'].includes(init.kind) ? init : undefined });
          if (ctx._lastHalRead) { p(`(void)${name};`); ctx._lastHalRead = null; }
          return;
        }

        // Tuple init: let pair: [i32, string] = [1, "hello"] → struct init
        {
          const tupleDef1 = ctx.classes.get(ctype);
          if (tupleDef1?.isTuple && init?.kind === 'ArrayLit') {
            const tfields = tupleDef1.fields!;
            const initParts: string[] = [];
            let fieldIdx = 0;
            for (const el of init.elems) {
              if (el.spread) {
                // spread: [...p] → copy all fields
                const spreadSrc = ctx.exprToC(el.expr, lines, depth);
                const srcType = ctx.inferType(el.expr);
                const srcDef = ctx.classes.get(srcType);
                const tupleHasRest = tfields.some((f) => f.rest);
                if (!srcDef?.isTuple && !tupleHasRest) {
                  throw ctx.errorCode('E113', null, { detail: 'cannot spread runtime array into fixed-size tuple' });
                }
                if (srcDef?.isTuple) {
                  for (const f of srcDef.fields!) {
                    initParts.push(`.${tfields[fieldIdx].name} = ${spreadSrc}.${f.name}`);
                    fieldIdx++;
                  }
                }
                continue;
              }
              const field = tfields[fieldIdx++];
              if (!field) continue;
              // Rest field: collect remaining elems into a temp array
              if (field.rest) {
                const tailElems = [el, ...init.elems.slice(init.elems.indexOf(el) + 1)];
                const tailVar = `_tail_${ctx.tempCount++}`;
                const tailVals = tailElems.map((e: { expr: Expression }) => ctx.exprToC(e.expr, lines, depth)).join(', ');
                lines.push(`${field.elemType} ${tailVar}[] = {${tailVals}};`);
                initParts.push(`.${field.name} = ${tailVar}`);
                // Skip tail_len field — add length directly
                fieldIdx++; // skip _tail_len field
                initParts.push(`._tail_len = ${tailElems.length}`);
                break; // rest consumes all remaining elements
              }
              const valC = ctx.exprToC(el.expr, lines, depth);
              // Optional field: wrap non-opt value in {true, val}
              if (field.ctype?.startsWith('opt_')) {
                const valType = ctx.inferType(el.expr);
                const initVal = (valType === field.ctype) ? valC : `{true, ${valC}}`;
                initParts.push(`.${field.name} = ${initVal}`);
              } else {
                initParts.push(`.${field.name} = ${valC}`);
              }
            }
            // Fill remaining optional fields with {false, 0}
            while (fieldIdx < tfields.length) {
              const field = tfields[fieldIdx++];
              if (field.ctype?.startsWith('opt_')) initParts.push(`.${field.name} = {false, 0}`);
            }
            p(`${qualifier}${ctype} ${name} = {${initParts.join(', ')}};`);
            // Track which optional fields were not provided (null)
            const nullOptFields = new Set();
            for (let i = init.elems.length; i < tfields.length; i++) {
              const f = tfields[i];
              if (f.ctype?.startsWith('opt_')) nullOptFields.add(f.name);
            }
            ctx.define(name, { ctype, varKind, nullOptFields: nullOptFields.size > 0 ? nullOptFields : null });
            return;
          }
        }

        // unknown type: pack value into tsc_unknown container
        if (ctype === 'tsc_unknown' && init) {
          ctx._ensureUnknownStruct();
          const initCtype = ctx.inferType(init);
          const initC = ctx.exprToC(init, lines, depth);
          if (initCtype === 'tsc_unknown') {
            p(`${qualifier}tsc_unknown ${name} = ${initC};`);
          } else {
            const packer = ctx._unknownPackerFor(initCtype);
            p(`${qualifier}tsc_unknown ${name} = ${packer}(${initC});`);
          }
          ctx.define(name, { ctype: 'tsc_unknown', varKind });
          ctx._registerCleanup(`tsc_unknown_drop(&${name})`);
          return;
        }
        if (ctype === 'tsc_unknown' && !init) {
          ctx._ensureUnknownStruct();
          p(`${qualifier}tsc_unknown ${name} = {0};`);
          ctx.define(name, { ctype: 'tsc_unknown', varKind });
          return;
        }

        // TypeFunc: single closure variable
        if (typeAnn?.kind === 'TypeFunc') {
          if (ctx._strictRules?.has('no-closures')) {
            throw ctx.errorCode('E200', node);
          }
          const _closureParamCtypes = (typeAnn.params ?? []).map((p: TypeAnn) => ctx.resolveType(p));
          let initC: string;
          if (init?.kind === 'Arrow' || init?.kind === 'FuncExpr') {
            // Pre-declare for recursion support (before hoistClosure compiles body)
            const _pfx1 = ctx._modulePrefix ?? '';
            const _predFnName = `${_pfx1}_closure_${ctx.closureCount}_fn`;
            ctx.define(name, { ctype: 'tsc_closure', isClosure: true, _isRecursiveSelf: true, _closureFnName: _predFnName, varKind });
            const closure = ctx.hoistClosure(init, name);
            if (closure) {
              for (const pl of closure.preLines ?? []) p(pl);
              if (closure.retainLines?.length) {
                for (const rl of closure.retainLines) p(rl);
              }
              p(`${closure.envName} *${name}_env = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
              p(`*${name}_env = (${closure.envName})${closure.envInit};`);
              p(`tsc_closure ${name} = {.env = ${name}_env, .fn = (void*)${closure.fnName}};`);
              ctx.define(name, { ctype: 'tsc_closure', isClosure: true, closureRetType: closure.ret, closureParamTypes: _closureParamCtypes, varKind, _closureEnvName: `${name}_env`, _closureFnName: closure.fnName,
                                  closureDestroyFn: closure.destroyFnName });
              ctx._registerCleanup(`tsc_env_release(${name}_env)`);
              return;
            }
            // Non-capturing: update pre-declared symbol for lambda path
            const _selfSym = ctx.lookup(name);
            if (_selfSym) {
              _selfSym.isClosure = false;
              _selfSym.funcPtr = true;
              const _predRet = init.returnType ? ctx.resolveType(init.returnType) : ctx.inferArrowReturn(init);
              _selfSym._closureFnName = `${_pfx1}_lambda_${ctx.lambdaCount}_${ctx.cTypeToIdent(_predRet)}`;
            }
            const lambdaName = ctx.hoistArrow(init, 'void', name);
            const lambdaRet = ctx.inferArrowReturn(init);
            p(`tsc_closure ${name} = {.env = NULL, .fn = (void*)${lambdaName}};`);
            ctx.define(name, { ctype: 'tsc_closure', funcPtr: true, varKind, closureRetType: lambdaRet, closureParamTypes: _closureParamCtypes });
            return;
          } else {
            const initSym = init?.kind === 'Ident' ? ctx.lookup(init.name) : null;
            if (initSym?.funcName) {
              initC = ctx.plainFnToClosure(initSym) ?? `(tsc_closure){.env = NULL, .fn = (void*)${initSym.funcName}}`;
              p(`tsc_closure ${name} = ${initC};`);
              ctx.define(name, { ctype: 'tsc_closure', funcPtr: true, varKind, closureRetType: initSym.ctype, closureParamTypes: _closureParamCtypes, funcName: initSym.funcName });
              return;
            } else {
              initC = init ? ctx.exprToC(init, lines, depth) : '(tsc_closure){0}';
            }
          }
          p(`tsc_closure ${name} = ${initC};`);
          // ARC env: the var owns its closure value — a copy from another
          // closure var retains the env, scope exit releases it (no-op when
          // env is NULL: plain fns and non-capturing lambdas).
          if (init?.kind === 'Ident') {
            const _cpSrcSym = ctx.lookup(init.name);
            if (_cpSrcSym?.ctype === 'tsc_closure') p(`tsc_env_retain(${name}.env);`);
          }
          ctx._registerCleanup(`tsc_env_release(${name}.env)`);
          const _closureRetFromAnn = typeAnn.ret ? ctx.resolveType(typeAnn.ret) : 'void';
          let _initIsClosure = false;
          if (init?.kind === 'Call' && init.callee.kind === 'Ident') {
            const _callSym = ctx.lookup(init.callee.name);
            if (_callSym?._returnsCapturingClosure) _initIsClosure = true;
          }
          ctx.define(name, { ctype: 'tsc_closure', ...(_initIsClosure ? { isClosure: true } : { funcPtr: true }), varKind, closureRetType: _closureRetFromAnn, closureParamTypes: _closureParamCtypes });
          return;
        }

        // TypeArray of TypeFunc: array of closures. Also catches the
        // `Array<() => T>` TypeRef spelling (parses as TypeRef, not TypeArray)
        // so the symbol keeps closure metadata (param/return types for call
        // sites) — without it calls default to int32_t returns.
        const _fnElem = typeAnn?.kind === 'TypeArray' && typeAnn.element?.kind === 'TypeFunc' ? typeAnn.element
          : typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Array' && typeAnn.typeArgs?.length === 1 && typeAnn.typeArgs[0].kind === 'TypeFunc' ? typeAnn.typeArgs[0]
          : null;
        if (_fnElem) {
          const arrCtype = 'Array_tsc_closure';
          const _arrElemClosureParams = (_fnElem.params ?? []).map((p: TypeAnn) => ctx.resolveType(p));
          const _arrElemClosureRet = _fnElem.ret ? ctx.resolveType(_fnElem.ret) : undefined;
          // Shared ensure (typedef + push/free macros), idempotent across
          // declarations and the expression paths.
          ctx._ensureArrayStruct(arrCtype, 'tsc_closure');
          if (init?.kind === 'ArrayLit' && init.elems.length > 0) {
            // #394: heap-back the elements unconditionally (capacity > 0 ⇒
            // heap data) — the free macro releases each env and the store,
            // so the array is a plain owner like every other declaration.
            const { elemsC, elemBorrowed } = closureArrayLitElems(ctx, init, lines, depth);
            const initC = heapArrayLitStore(ctx, elemsC, 'tsc_closure', p, init);
            p(`${qualifier}${arrCtype} ${name} = ${initC};`);
            // ARC env: the array owns its elements — retain the ones copied
            // from closure vars; the free macro releases them at scope exit
            for (let ei = 0; ei < elemBorrowed.length; ei++) {
              if (elemBorrowed[ei]) p(`tsc_env_retain(${name}.data[${ei}].env);`);
            }
            ctx._registerCleanup(`tsc_array_free_tsc_closure(&${name})`);
            ctx.define(name, { ctype: arrCtype, isArray: true, elemType: 'tsc_closure', arrElemCType: 'tsc_closure', arraySize: elemsC.length, varKind, _arrElemClosureParams, _arrElemClosureRet });
            return;
          }
          p(`${qualifier}${arrCtype} ${name} = {0};`);
          ctx.define(name, { ctype: arrCtype, isArray: true, elemType: 'tsc_closure', arrElemCType: 'tsc_closure', varKind, _arrElemClosureParams, _arrElemClosureRet });
          return;
        }

        if (init) {
          if (init.kind === 'Arrow' || init.kind === 'FuncExpr') {
            if (ctx._strictRules?.has('no-closures')) {
              throw ctx.errorCode('E200', node);
            }
            const _arrowParamCtypes = (init.params ?? []).map((p) => p.typeAnn ? ctx.resolveType(p.typeAnn) : 'void *');
            // Pre-declare for recursion support (before hoistClosure compiles body)
            const _pfx2 = ctx._modulePrefix ?? '';
            const _predFnName = `${_pfx2}_closure_${ctx.closureCount}_fn`;
            ctx.define(name, { ctype: 'tsc_closure', isClosure: true, _isRecursiveSelf: true, _closureFnName: _predFnName, varKind });
            const closure = ctx.hoistClosure(init, name);
            if (closure) {
              for (const pl of closure.preLines ?? []) p(pl);
              if (closure.retainLines?.length) {
                for (const rl of closure.retainLines) p(rl);
              }
              p(`${closure.envName} *${name}_env = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
              p(`*${name}_env = (${closure.envName})${closure.envInit};`);
              p(`tsc_closure ${name} = {.env = ${name}_env, .fn = (void*)${closure.fnName}};`);
              ctx.define(name, { ctype: 'tsc_closure', isClosure: true, closureRetType: closure.ret, closureParamTypes: _arrowParamCtypes, varKind, _closureEnvName: `${name}_env`, _closureFnName: closure.fnName,
                                  closureDestroyFn: closure.destroyFnName });
              ctx._registerCleanup(`tsc_env_release(${name}_env)`);
              return;
            }
            // Non-capturing: update pre-declared symbol for lambda path
            const _selfSym2 = ctx.lookup(name);
            if (_selfSym2) {
              _selfSym2.isClosure = false;
              _selfSym2.funcPtr = true;
              const _predRet2 = init.returnType ? ctx.resolveType(init.returnType) : ctx.inferArrowReturn(init);
              _selfSym2._closureFnName = `${_pfx2}_lambda_${ctx.lambdaCount}_${ctx.cTypeToIdent(_predRet2)}`;
            }
            const lambdaName = ctx.hoistArrow(init, 'void', name);
            const lambdaRet = ctx.inferArrowReturn(init);
            p(`tsc_closure ${name} = {.env = NULL, .fn = (void*)${lambdaName}};`);
            ctx.define(name, { ctype: 'tsc_closure', funcPtr: true, varKind, closureRetType: lambdaRet, closureParamTypes: _arrowParamCtypes });
            return;
          } else if (!typeAnn && init.kind === 'Ident') {
            const sym = ctx.lookup(init.name);
            if (sym?.funcName && sym?.params) {
              if (ctx._strictRules?.has('no-closures')) {
                throw ctx.errorCode('E200', node);
              }
              p(`tsc_closure ${name} = ${ctx.plainFnToClosure(sym) ?? `{.env = NULL, .fn = (void*)${sym.funcName}}`};`);
              ctx.define(name, { ctype: 'tsc_closure', funcPtr: true, varKind, funcName: sym.funcName, closureRetType: sym.ctype,
                                  ...(sym.closureParamTypes ? { closureParamTypes: sym.closureParamTypes } :
                                    sym.params ? { closureParamTypes: sym.params.map((pp: { typeAnn?: TypeAnn }) => pp.typeAnn ? ctx.resolveType(pp.typeAnn) : 'void *') } : {}) });
              return;
            } else if (sym?.ctype === 'tsc_closure' && sym?.closureRetType) {
              if (ctx._strictRules?.has('no-closures')) {
                throw ctx.errorCode('E200', node);
              }
              p(`${ctx.varDecl(qualifier, 'tsc_closure', name)} = ${init.name};`);
              // ARC env: a copy shares the env — retain it, release at scope exit
              p(`tsc_env_retain(${name}.env);`);
              ctx._registerCleanup(`tsc_env_release(${name}.env)`);
              ctx.define(name, { ctype: 'tsc_closure', funcPtr: true, varKind,
                                  closureRetType: sym.closureRetType,
                                  ...(sym.closureParamTypes ? { closureParamTypes: sym.closureParamTypes } : {}),
                                  ...(sym.isClosure ? { isClosure: true } : {}) });
              return;
            }
            // Move semantics borrow check (before emit, but set _moved AFTER)
            { const initSym2 = ctx.lookup(init.name);
              const structDef2 = ctx.classes.get(ctype);
              if (structDef2?.fields || ctype.startsWith('Array_')) {
                if (initSym2?.varKind === 'const') {
                  // W008 only when the move can be honored in C (zeroable
                  // slot); a const-qualified tuple cannot be zeroed — reject.
                  if (ctx._strictRules?.size && _moveZeroableC(ctx, ctype)) {
                    ctx.warnCode('W008', null, { name: init.name });
                  } else {
                    throw ctx.errorCode('E003');
                  }
                }
                if (initSym2?.isRefParam) {
                  throw ctx.errorCode('E004');
                }
              }
            }
            if (ctype === 'String') {
              const initSymS = ctx.lookup(init.name);
              const derefInit = ctx._derefStrPtr(initSymS, init.name);
              p(`tsc_string_retain(${derefInit});`);
            }
            if (ctx._gotoCleanupPreDecls?.has(name)) {
              const initSymS = ctx.lookup(init.name);
              p(`${name} = ${ctx._derefStrPtr(initSymS, ctx.exprToC(init, lines, depth))};`);
            } else {
              const initSymS = ctx.lookup(init.name);
              p(`${ctx.varDecl(qualifier, ctype, name)} = ${ctx._derefStrPtr(initSymS, ctx.exprToC(init, lines, depth))};`);
            }
            // Move semantics: mark source moved and zero out
            { const initSym2 = ctx.lookup(init.name);
              const structDef2 = ctx.classes.get(ctype);
              const PRIMITIVE_CTYPES = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','float','double','bool','char','size_t']);
              const isPrimitiveTuple = structDef2?.isTuple && (structDef2.fields ?? []).every((f: { ctype?: string }) => PRIMITIVE_CTYPES.has(f.ctype?.replace(' *', '') ?? ''));
              // #399 stage 1: pool refs are P* — detect via the class registry
              const _poolRefC = !!ctype?.endsWith?.(' *') && !!ctx.classes.get(ctype.slice(0, -2))?._isPool;
              if ((structDef2?.fields && !isPrimitiveTuple) || ctype.startsWith('Array_') || ctype.startsWith('opt_ref_') || _poolRefC) {
                if (initSym2) {
                  initSym2._moved = true;
                  initSym2._movedLine = node.line;
                  initSym2._movedSourceNode = init;
                }
              }
              // W008 (strict) allows moving out of a const source: the binding
              // is declared moved, so its C slot must be zeroed too or both
              // owners free the same payload (#355 item 9). Only zeroable C
              // declarations qualify — see _moveZeroableC.
              const _mayZeroSrc = initSym2?.varKind === 'let'
                || (initSym2?.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, ctype));
              if (_mayZeroSrc && ((structDef2?.fields && !isPrimitiveTuple) || ctype.startsWith('opt_ref_') || _poolRefC)) {
                p(`${init.name} = ${_poolRefC ? 'NULL' : `(${ctype}){0}`};`);
              }
            }
            if (ctype === 'String') {
              ctx._registerCleanup(`tsc_string_release(${name})`);
            }
            if (ctype === 'tsc_closure') {
              // ARC env: fallthrough closure init (Member/Index/conditional) —
              // own the value, release at scope exit
              if (init?.kind === 'Ident') {
                const _gSrcSym = ctx.lookup(init.name);
                if (_gSrcSym?.ctype === 'tsc_closure') p(`tsc_env_retain(${name}.env);`);
              }
              ctx._registerCleanup(`tsc_env_release(${name}.env)`);
            }
          } else if (init.kind === 'ObjLit' && enumDef2?.isPartial) {
            // Partial<T> ObjLit: expand { name: "Alice" } → { .has_name = true, .name = ..., .has_age = false }
            const provided = new Map();
            for (const prop of init.props) {
              if (!prop.spread && !prop.computed) {
                provided.set(prop.key, ctx.exprToC(prop.value!, lines, depth));
              }
            }
            const initParts: string[] = [];
            for (const f of enumDef2.fields ?? []) {
              const fname = typeof f === 'string' ? f : f.name;
              if (provided.has(fname)) {
                initParts.push(`.has_${fname} = true`);
                initParts.push(`.${fname} = ${provided.get(fname)}`);
              } else {
                initParts.push(`.has_${fname} = false`);
              }
            }
            p(`${ctx.varDecl(qualifier, ctype, name)} = {${initParts.join(', ')}};`);
          } else {
            // Check if init is a Call whose callee returns a TypeFunc
            let callSym: SymbolInfo | null = null;
            if (init.kind === 'Call' && init.callee.kind === 'Ident') {
              callSym = ctx.lookup(init.callee.name);
            }
            if (!typeAnn && callSym?.returnType?.kind === 'TypeFunc') {
              const initC = ctx.exprToC(init, lines, depth);
              p(`${ctx.typeDecl(callSym.returnType, name)} = ${initC};`);
              // ARC env: the factory result's ref moves into the var; the var
              // releases the env at scope exit
              ctx._registerCleanup(`tsc_env_release(${name}.env)`);
              const _retFuncParams = callSym.returnType.params ? callSym.returnType.params.map((pt: TypeAnn) => ctx.resolveType(pt)) : undefined;
              const _returnsClosure = !!callSym._returnsCapturingClosure;
              ctx.define(name, { ctype: 'tsc_closure', ...(_returnsClosure ? { isClosure: true } : { funcPtr: true }), varKind, ...(callSym.closureRetType ? { closureRetType: callSym.closureRetType } : {}), ...(_retFuncParams ? { closureParamTypes: _retFuncParams } : {}) });
              return;
            }
            if (init.kind === 'Index' && !ctype.endsWith(' *') && typeAnn?.kind === 'TypeRef' && typeAnn.name !== 'Ref') {
              const _arrT2 = ctx.inferType(init.object);
              if (_arrT2?.startsWith('Array_')) {
                const _elem2 = _arrT2.slice(6);
                if (!PRIMITIVE_IDENTS.has(_elem2) && _elem2 !== 'string') {
                  throw ctx.errorCode('E009', init);
                }
              }
            }
            // Ref<T> / Mut<T> borrow from object fields is not supported
            if (init.kind === 'Member' && typeAnn?.kind === 'TypeRef' && (typeAnn.name === 'Ref' || typeAnn.name === 'Mut')) {
              throw ctx.errorCode('E018', init, { type: typeAnn.name });
            }
            // Auto-propagate throws function calls in throws context
            if (ctx._throwsCtx && init?.kind === 'Call' && init.callee?.kind === 'Ident') {
              const calleeSym = ctx.lookup(init.callee.name);
              if (calleeSym?._isThrowsFunc) {
                const tc = ctx._throwsCtx;
                const resName = `_res_${ctx.tempCount++}`;
                const callC = ctx.exprToC(init, lines, depth);
                p(`${calleeSym._resultType} ${resName} = ${callC};`);
                p(`if (!${resName}.ok) {`);
                if (ctx._usesGotoCleanup) {
                  // #372: the error path leaves the function — live extraction
                  // Arcs from an enclosing happy block die here
                  ctx._emitArcLocalReleases(lines, I + '    ');
                  ctx._emitFuncCleanup(lines, I + '    ');
                  p(`    _result = (${tc!.resultType}){.ok = false, .error = ${ctx._wrapErrForCaller(tc!, `${resName}.error`, calleeSym, (s) => p(`    ${s}`))}};`);
                  p(`    goto cleanup;`);
                } else {
                  ctx._emitArcLocalReleases(lines, I + '    ');
                  ctx._emitFuncCleanup(lines, I + '    ');
                  p(`    return (${tc.resultType}){.ok = false, .error = ${ctx._wrapErrForCaller(tc, `${resName}.error`, calleeSym, (s) => p(`    ${s}`))}};`);
                }
                p(`}`);
                const valueType = calleeSym._resultValueType ?? 'int32_t';
                // Arc value slot (#370): the single reference moves into the
                // binding — mutable pointer (-> member routing) released by
                // the block cleanup
                const _arcInner = _arcValueSlotInner(ctx, valueType);
                if (_arcInner) {
                    p(`${ctx.varDecl('', valueType, name)} = ${resName}.value;`);
                    ctx.define(name, { ctype: valueType, varKind, isPointer: true, isArc: true, derefType: _arcInner });
                    // #394: cascade the pointee's owned resources through
                    // X_free before the release (same rule as every other
                    // primary arc slot).
                    ctx._ensureClassFree(_arcInner);
                    const _freeFnArc = ctx.classes.get(_arcInner)?._classFreeFn;
                    if (_freeFnArc) ctx._registerCleanup(`${_freeFnArc}(${name}); tsc_arc_release(${name})`);
                    else ctx._registerCleanup(`tsc_arc_release(${name})`);
                } else {
                    p(`${ctx.varDecl(qualifier, valueType, name)} = ${resName}.value;`);
                    ctx.define(name, { ctype: valueType, varKind });
                }
                if (valueType?.endsWith(' *') && ctx._currentBlockPoolVars) {
                  const _pcls = valueType.slice(0, -2);
                  if (ctx.classes.get(_pcls)?._isPool) {
                    ctx._currentBlockPoolVars.push({ name, className: _pcls });
                  }
                }
                return;
              }
            }
            let initC: string;
            ctx._checkLiteralFitsType(init, ctype);
            // Float literal with fractional part → integer type: error
            if (typeAnn && init.kind === 'Literal' && init.litType === 'number') {
              const fval = parseFloat(init.value.replace(/_/g, ''));
              if (!Number.isInteger(fval)) {
                const di = ctx._numericTypeInfo(ctype);
                if (di && di.kind === 'int') {
                  const dstTs = ctx.ctypeToTsName(ctype);
                  throw ctx.errorCode('E100', null, { detail: `float literal ${init.value} assigned to integer type ${dstTs} — fractional part will be lost\nhint: use '${init.value} as ${dstTs}' for explicit truncation, or Math.trunc(${init.value})` });}
              }
            }
            if (init.kind === 'Literal' && (init.litType === 'number' || init.litType === 'char' || init.litType === 'bigint')) {
              initC = ctx.literalToCTyped(init, ctype);
            } else if (init.kind === 'Unary' && init.op === '-' && init.expr?.kind === 'Literal' && ((init.expr as Literal).litType === 'number' || (init.expr as Literal).litType === 'bigint')) {
              const di = ctx._numericTypeInfo(ctype);
              if (di && di.kind === 'decimal') {
                initC = '-' + ctx.literalToCTyped(init.expr as Literal, ctype);
              } else if ((init.expr as Literal).litType === 'bigint' && ctype === 'int64_t'
                         && (init.expr as Literal).value === '9223372036854775808') {
                // i64 min: the positive constant 9223372036854775808 does not
                // fit int64_t in C — emit the canonical split form
                initC = '(-9223372036854775807LL - 1)';
              } else {
                initC = ctx.exprToC(init, lines, depth);
              }
            } else if (init.kind === 'Literal' && init.litType === 'string'
                       && (ctype === 'char' || ctype === 'uint8_t')) {
              const code = ctx._stringLiteralToByte(init);
              initC = ctype === 'uint8_t' ? code + 'U' : String(code);
            } else {
              // For binary expressions with mixed integer types in const context:
              // cast operands and result explicitly to preserve well-defined semantics
              let mixedBinary: string | null = null;
              if (typeAnn && init.kind === 'Binary') {
                mixedBinary = ctx.tryConstMixedBinary(init, ctype, lines, depth);
              }
              if (mixedBinary !== null) {
                initC = mixedBinary;
              } else if (ctype === 'int64_t' && init.kind === 'Binary') {
                // For binary expressions assigned to int64_t with u32 operands,
                // widen operands individually to avoid overflow before cast
                initC = ctx.binaryWidened(init, ctype, lines, depth);
              } else {
                // Set expected type hint for context-sensitive calls (e.g. parseFloat with f64 annotation)
                ctx._expectedType = resolveDecimalBase(ctx, ctype) ?? ctype;
                initC = ctx.exprToC(init, lines, depth);
                ctx._expectedType = null;
              }
              // Implicit type conversion checks for typed assignments (skip if already handled by mixedBinary)
              if (typeAnn && mixedBinary === null) {
                const srcType = ctx.inferType(init);
                // Cannot implicitly convert string literal union to string
                if (ctype === 'String') {
                  const srcEnumDef = ctx.classes.get(srcType);
                  if (srcEnumDef?.isStringLiteralUnion) {
                    throw ctx.errorCode('E100', null, { detail: `cannot implicitly convert ${srcType} to string: use ".toString()" or "as string"` });
                  }
                }
                // Safe widening check for non-literal expressions
                const _isNumLiteral = (e: any): boolean =>
                  (e?.kind === 'Literal' && e?.litType === 'number') ||
                  (e?.kind === 'Unary' && e?.op === '-' && _isNumLiteral(e?.expr));
                const isNumLit = _isNumLiteral(init)
                  || (init.kind === 'Ternary' && _isNumLiteral(init.yes) && _isNumLiteral(init.no));
                if (!isNumLit) {
                  const srcTypeEff = ctx._effectiveType(init);
                  const si = ctx._numericTypeInfo(srcTypeEff);
                  const di = ctx._numericTypeInfo(ctype);
                  if (si && di && !ctx._isSafeWidening(srcTypeEff, ctype)) {
                    const srcTs = ctx.ctypeToTsName(srcTypeEff);
                    const dstTs = ctx.ctypeToTsName(ctype);
                    throw ctx.errorCode('E100', null, { detail: `cannot implicitly convert ${srcTs} to ${dstTs}: use "as ${dstTs}"` });
                  }
                }
                // C-level widening cast for size_t → int64_t
                if (ctype === 'int64_t' && srcType === 'size_t') {
                  initC = `(int64_t)${initC}`;
                }
              }
            }
            // computed() → Signal_T var (Signal is the result type, not raw T)
            if (ctx._lastComputedSigType) {
              const _sigType = ctx._lastComputedSigType;
              const _sigElemIdent = ctx._lastComputedElemType;
              ctx._lastComputedSigType = undefined;
              ctx._lastComputedElemType = undefined;
              if (!ctx._emittedSignalTypedefs.has(_sigType)) {
                ctx._emittedSignalTypedefs.add(_sigType);
                const _sigElemCType = ctx._arrIdentToCType(_sigElemIdent!);
                ctx.addTop(`typedef struct { ${_sigElemCType} _value; void (**_effects)(void); size_t _effect_count; ${_sigElemCType} (*_compute)(void); } ${_sigType};`);
                ctx.addTop('');
              }
              p(`${_sigType} ${name} = ${initC};`);
              ctx.define(name, { ctype: _sigType, varKind, _isSignal: true, _signalElemType: _sigElemIdent });
              return;
            }
            // Cross-struct assignment: const b: Pt2 = a (where a is a different struct type)
            if (init.kind === 'Ident') {
              const initSym = ctx.lookup(init.name);
              const srcDef = initSym?.ctype ? ctx.classes.get(initSym.ctype) : null;
              const dstDef = ctx.classes.get(ctype);
              if (srcDef?.isStruct && dstDef?.isStruct && initSym?.ctype !== ctype) {
                const qualCast = qualifier === 'const ' ? 'const ' : '';
                initC = `*(${qualCast}${ctype} *)&${initC}`;
              }
            }
            // Heap-allocated map: register free call
            if (ctype.startsWith('Map_') && initC.includes('tsc_map_create')) {
              const mapSuffix = ctype.slice(4);
              p(`${ctx.varDecl(qualifier, ctype, name)} = ${initC};`);
              ctx._registerCleanup(`tsc_map_free_${mapSuffix}(&${name})`);
              ctx._lastArrayElemReturn = undefined;
              ctx._lastSuppressConst = undefined;
            // Heap-allocated string: emit as non-const and register cleanup
            } else if (ctype === 'String' && ctx._isHeapStringInit(init)) {
              if (ctx._gotoCleanupPreDecls?.has(name)) {
                p(`${name} = ${initC};`);
              } else {
                p(`String ${name} = ${initC};`);
              }
              ctx._registerCleanup(`tsc_string_release(${name})`);
            } else {
              // Detect Ref/Mut return before effQual — Mut return suppresses const qualifier
              let _retBorrowMode: string | null = null;
              if (init?.kind === 'Call' && init.callee?.kind === 'Ident') {
                const _fnSym = ctx.lookup(init.callee.name);
                const _retAnn = _fnSym?.returnType;
                if (_retAnn?.kind === 'TypeRef') {
                  if (_retAnn.name === 'Ref') _retBorrowMode = 'Ref';
                  else if (_retAnn.name === 'Mut') _retBorrowMode = 'Mut';
                }
              }
              // Suppress const if flagged by array element return, parse() result, or Mut return.
              // #456: a `const m: Mut<T>` binding is const only as a binding
              // (not rebindable) — the qualifier must not leak onto the
              // pointee (resolveType already encodes it: Mut → `T *`,
              // Ref → `const T *`), or writes through the Mut emit into a
              // read-only object (invalid C).
              const _declIsMut = typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Mut';
              const effQual = (ctx._lastArrayElemReturn || ctx._lastSuppressConst || _retBorrowMode === 'Mut' || _declIsMut) ? '' : qualifier;
              ctx._lastArrayElemReturn = undefined;
              ctx._lastSuppressConst = undefined;
              // D6: Conservative lifetime binding — borrow all Ref/Mut arguments
              if (_retBorrowMode) {
                ctx._trackBorrowForRefReturn(init as unknown as Call, name, _retBorrowMode);
              }
              // Borrow check before emit (with typeAnn path)
              // Skip when source and target are different struct types (cross-type cast, not a move)
              if (init.kind === 'Ident') {
                const initSym2pre = ctx.lookup(init.name);
                const structDef2pre = ctx.classes.get(ctype);
                const isCrossStruct = initSym2pre?.ctype && initSym2pre.ctype !== ctype
                  && ctx.classes.get(initSym2pre.ctype)?.isStruct && structDef2pre?.isStruct;
                if (!isCrossStruct && (structDef2pre?.fields || ctype.startsWith('Array_'))) {
                  if (initSym2pre?.varKind === 'const') {
                    if (ctx._strictRules?.size) {
                      ctx.warnCode('W008', null, { name: init.name });
                    } else {
                      throw ctx.errorCode('E003');
                    }
                  }
                  if (initSym2pre?.isRefParam) {
                    throw ctx.errorCode('E004');
                  }
                }
              } else if (init.kind === 'Member' && init.object.kind === 'Ident') {
                // Moving out of an object field follows the same borrow rules
                // as a plain Ident move (#355 item 9): const source rejected
                // (W008 under strict rules), Ref<T> param rejected outright.
                const _objSymPre = ctx.lookup(init.object.name);
                const _objDefPre = _objSymPre?.ctype ? ctx.classes.get(_objSymPre.ctype) : null;
                const _fDefPre = _objDefPre?.fields?.find((f) => f.name === init.prop);
                // #384 A3: array fields are owned slots too — Array structs
                // live in _emittedArrayStructs, not ctx.classes, so the
                // classes.has() gate below misses them without this.
                const _fIsArr = _isOwnedArrayCType(_fDefPre ? ctx.resolveType(_fDefPre.typeAnn) : null);
                if (_fDefPre && (ctx.classes.has(ctx.resolveType(_fDefPre.typeAnn)) || _fIsArr)) {
                  if (_objSymPre?.varKind === 'const') {
                    if (ctx._strictRules?.size && _moveZeroableC(ctx, _objSymPre.ctype ?? '')) {
                      ctx.warnCode('W008', null, { name: `${init.object.name}.${init.prop}` });
                    } else {
                      throw ctx.errorCode('E003');
                    }
                  }
                  if (_objSymPre?.isRefParam) {
                    throw ctx.errorCode('E004');
                  }
                  // #384: a let-init move out of a field is only sound when
                  // the owner's slot gets zeroed afterwards (the memset in
                  // the marking block below). `this` and value params have
                  // no zeroable slot — reject instead of emitting a double
                  // release. Only user-class fields WITH a free function
                  // (trivially copyable classes are harmless) and, since
                  // #384 A3, owned array fields.
                  const _fCTPre = ctx.resolveType(_fDefPre.typeAnn);
                  const _fClsPre = ctx.classes.get(_fCTPre);
                  const _ownerZeroable = _objSymPre?.varKind === 'let'
                    || (_objSymPre?.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, _objSymPre.ctype ?? ''));
                  if (((_fClsPre?._userClass && _fClsPre._classFreeFn) || _fIsArr) && !_ownerZeroable) {
                    throw ctx.errorCode('E007', init, { field: `${init.object.name}.${init.prop}` });
                  }
                }
              } else if (init.kind === 'Index') {
                if (!ctype.endsWith(' *') && !(typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref')) {
                  const _arrT = ctx.inferType(init.object);
                  if (_arrT?.startsWith('Array_')) {
                    const _elem = _arrT.slice(6);
                    if (!PRIMITIVE_IDENTS.has(_elem) && _elem !== 'string') {
                      throw ctx.errorCode('E009', init);
                    }
                  }
                } else if (typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref' && init.object.kind === 'Ident') {
                  const _arrSym = ctx.lookup(init.object.name);
                  if (_arrSym) ctx._trackRefBorrow(_arrSym);
                }
              }
              if (init.kind === 'Index' && typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref' && ctype.endsWith(' *')) {
                initC = `&${initC}`;
              }
              if (init.kind === 'Ident' && typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref' && ctype.endsWith(' *')) {
                const srcSym = ctx.lookup(init.name);
                if (srcSym && !srcSym.isPointer && !srcSym.ctype?.endsWith('*')) {
                  initC = `&${initC}`;
                }
                if (srcSym) {
                  // #456: rule 2 is symmetric — while a Mut is live on the
                  // source, a Ref must refuse exactly like the reverse order
                  // (Mut over a live Ref is the E014 branch below).
                  if (srcSym._mutBorrowedBy) {
                    throw ctx.errorCode('E014', init, { name: init.name });
                  }
                  ctx._trackRefBorrow(srcSym);
                }
              }
              if (init.kind === 'Ident' && typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Mut' && ctype.endsWith('*')) {
                const srcSym = ctx.lookup(init.name);
                if (srcSym && !srcSym.isPointer && !srcSym.ctype?.endsWith('*')) {
                  initC = `&${initC}`;
                }
                if (srcSym) {
                  if (srcSym.varKind === 'const') {
                    throw ctx.errorCode('E013', null, { name: init.name });
                  }
                  if ((srcSym._refBorrowCount || 0) > 0) {
                    throw ctx.errorCode('E014', init, { name: init.name });
                  }
                  if (srcSym._mutBorrowedBy) {
                    throw ctx.errorCode('E012', init, { name: init.name });
                  }
                  srcSym._mutBorrowedBy = `_mut_var_${name}`;
                  ctx._trackMutBorrow(srcSym);
                }
              }
              if (ctype === 'String' && init.kind === 'Ident') {
                p(`tsc_string_retain(${init.name});`);
              }
              // #314: a string-enum member initializing a String binding
              // (`const s: string = SE.A`) is a rodata view — wrap it like
              // concat does; the raw member constant would be an int in C.
              // No retain: rodata Strings release as no-ops.
              if (ctype === 'String' && init.kind === 'Member' && init.object.kind === 'Ident'
                  && ctx.classes.get(init.object.name)?.isEnum) {
                const _seExpr = _enumToStringExpr(ctx, init.object.name, initC);
                if (_seExpr) initC = `STR_LIT_RUNTIME(${_seExpr})`;
              }
              if (ctype === 'String' && init.kind === 'Member' && init.object.kind === 'Ident'
                  && !ctx.classes.get(init.object.name)?.isEnum) {
                p(`tsc_string_retain(${init.object.name}.${init.prop});`);
              }
              if (ctx._gotoCleanupPreDecls?.has(name)) {
                p(`${name} = ${initC};`);
              } else {
                p(`${ctx.varDecl(effQual, ctype, name)} = ${initC};`);
              }
              if (ctype === 'String' && init.kind === 'Index') {
                p(`tsc_string_retain(${name});`);
                ctx._registerCleanup(`tsc_string_release(${name})`);
                if (init.object.kind === 'Ident' && init.index.kind === 'Literal' && init.index.litType === 'number') {
                  const objSym = ctx.lookup(init.object.name);
                  const objType = objSym?.ctype;
                  const tupleDef = objType ? ctx.classes.get(objType) : null;
                  if (tupleDef?.isTuple && objSym?.varKind === 'let') {
                    const fieldIdx = parseInt(init.index.value, 10);
                    p(`memset(&${init.object.name}._${fieldIdx}, 0, sizeof(String));`);
                  }
                }
              }
              // Move semantics: mark source moved and zero out (after emit)
              if (init.kind === 'Ident') {
                const initSym2 = ctx.lookup(init.name);
                const structDef2 = ctx.classes.get(ctype);
                // #399 stage 1: pool refs are P* — detect via the class registry
                const _poolRefC = !!ctype?.endsWith?.(' *') && !!ctx.classes.get(ctype.slice(0, -2))?._isPool;
                if (structDef2?.fields || ctype.startsWith('Array_') || ctype.startsWith('opt_ref_') || _poolRefC) {
                  if (initSym2) {
                    initSym2._moved = true;
                    initSym2._movedLine = node.line;
                    initSym2._movedSourceNode = init; // for secondary span
                  }
                  // W008 (strict) allows moving out of a const source: the
                  // binding is declared moved, so its C slot must be zeroed
                  // too or both owners free the same payload (#355 item 9).
                  // Only zeroable C declarations qualify — see _moveZeroableC.
                  const _mayZeroSrc = initSym2?.varKind === 'let'
                    || (initSym2?.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, ctype));
                  if (_mayZeroSrc && (structDef2?.fields || ctype.startsWith('opt_ref_') || _poolRefC)) {
                    p(`${init.name} = ${_poolRefC ? 'NULL' : `(${ctype}){0}`};`);
                  }
                }
              } else if (init.kind === 'Member' && init.object.kind === 'Ident') {
                // Field move: let d = obj.field → mark field as moved
                const objSym = ctx.lookup(init.object.name);
                const objDef = objSym?.ctype ? ctx.classes.get(objSym.ctype) : null;
                const fieldType = objDef?.fields?.find((f) => f.name === init.prop);
                // #384 A3: Array_ fields must reach this block too — they
                // live in _emittedArrayStructs, not ctx.classes.
                if (fieldType && (ctx.classes.has(ctx.resolveType(fieldType.typeAnn)) || _isOwnedArrayCType(ctx.resolveType(fieldType.typeAnn))) && objSym) {
                  if (!objSym._movedFields) objSym._movedFields = [];
                  objSym._movedFields.push(init.prop);
                  objSym._movedFieldLine = objSym._movedFieldLine ?? {};
                  objSym._movedFieldLine[init.prop] = node.line;
                  objSym._movedFieldSourceNode = objSym._movedFieldSourceNode ?? {};
                  objSym._movedFieldSourceNode[init.prop] = init; // for secondary span
                  // #355 item 9: zero the moved-out slot so the enclosing
                  // object's cleanup cannot double-release the payload the
                  // new owner now holds. Guarded by the owner's C-zeroability
                  // (plain classes suppress const; tuples stay untouched).
                  const _fCType = ctx.resolveType(fieldType.typeAnn);
                  if (objSym.varKind === 'let' || (objSym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, objSym.ctype ?? ''))) {
                    p(`memset(&${init.object.name}.${init.prop}, 0, sizeof(${_fCType}));`);
                  }
                }
              }
              if (ctype === 'String') {
                ctx._registerCleanup(`tsc_string_release(${name})`);
              }
              if (ctype === 'tsc_closure') {
                // ARC env: fallthrough closure init — own the value, release
                // at scope exit (retain when copied from another closure var)
                if (init?.kind === 'Ident') {
                  const _gSrcSym2 = ctx.lookup(init.name);
                  if (_gSrcSym2?.ctype === 'tsc_closure') p(`tsc_env_retain(${name}.env);`);
                }
                ctx._registerCleanup(`tsc_env_release(${name}.env)`);
              }
              if (ctype?.startsWith('Array_') && HEAP_ARRAY_KEYWORDS.some((k: string) => initC.includes(k))) {
                const elemIdent = ctype.slice(6);
                ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${name})`);
              }
            }
          }
        } else {
          // No initializer: zero-init for safe defaults, compile error for enum
          const enumDef = ctx.classes.get(ctype);
          if (enumDef?.isEnum && !enumDef?.isStringLiteralUnion && !enumDef?.isKeyOf) {
            throw ctx.errorCode('E419', null, { detail: `variable of enum type "${ctype}" must be explicitly initialized or declared nullable` });
          }
          const PRIMITIVE_ZERO: Record<string, string> = {
            'int8_t': '0', 'int16_t': '0', 'int32_t': '0', 'int64_t': '0',
            'uint8_t': '0', 'uint16_t': '0', 'uint32_t': '0', 'uint64_t': '0',
            'float': '0.0f', 'double': '0.0',
            'bool': 'false',
            'char': '0',
            'size_t': '0', 'ptrdiff_t': '0',
          };
          if (ctype === 'String') {
            p(`${ctx.varDecl(qualifier, ctype, name)} = STR_LIT("");`);
          } else if (PRIMITIVE_ZERO[ctype] !== undefined) {
            p(`${ctx.varDecl(qualifier, ctype, name)} = ${PRIMITIVE_ZERO[ctype]};`);
          } else if (ctype.endsWith(' *')) {
            // Pointer types: NULL init
            p(`${ctx.varDecl(qualifier, ctype, name)} = NULL;`);
          } else {
            p(`${ctx.varDecl(qualifier, ctype, name)} = {0};`);
          }
        }
        // Store compile-time value for const variables with literal init (used for const-cast overflow checking)
        let constValue: bigint | undefined = undefined;
        if (varKind === 'const' && init?.kind === 'Literal' && init.litType === 'number') {
          const raw = init.value.replace(/_/g, '');
          try { constValue = BigInt(raw); } catch(_) {
            const fval = parseFloat(raw);
            if (Number.isInteger(fval)) constValue = BigInt(fval);
          }
        }
        const isStringRef = typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref' &&
                            typeAnn.typeArgs?.[0]?.kind === 'TypeRef' && typeAnn.typeArgs[0].name === 'string';
        const _isRefVar = typeAnn?.kind === 'TypeRef' && typeAnn.name === 'Ref';
        const _refInnerType = _isRefVar && ctype.endsWith(' *')
          ? ctx.resolveType(typeAnn.typeArgs?.[0] ?? {})
          : undefined;
        const _isPtrByCtype = !_refInnerType && ctype?.endsWith(' *');
        // Throws-call assigned to a variable (manual Result handling, #318):
        // keep the value/error types on the symbol so member access on the
        // Result typechecks (.ok/.value/.error) instead of falling back to int32
        const _resCallSym = init?.kind === 'Call' && init.callee?.kind === 'Ident'
          ? ctx.lookup(init.callee.name)
          : null;
        const _resSym = _resCallSym?._isThrowsFunc ? _resCallSym : null;
        // #365: promoted-static split-init nulls the init, so the New-based
        // special cases above never run and their symbol flags are lost —
        // member calls in function bodies would emit raw dotted C. Derive the
        // wrapper flags from the resolved ctype (pointer ctypes excluded:
        // Arc<Atomic<T>> shares the Atomic_ prefix but is not an atomic value).
        const _splitWrapperFlags = !init && !ctype.endsWith(' *') ? (
          ctype.startsWith('Channel_')
            ? { _isChannel: true, _channelInner: ctx._arrIdentToCType(ctype.slice(8)), _channelIdent: ctype.slice(8) }
          : ctype.startsWith('Signal_')
            ? { _isSignal: true, _signalElemType: ctype.slice(7) }
          : ctype.startsWith('Atomic_')
            ? { _isAtomic: true, _atomicInner: ctx._arrIdentToCType(ctype.slice(7)) }
          : {}
        ) : {};
        // #391 flags (_inferredArcInner / _isInferredArc) are computed near
        // suppressConst above — the declaration needs them for the const
        // qualifier decision.
        // #435: `const t = e` where `e` is a catch param — the alias is a
        // borrow of the Result slot's payload (struct copy shares the
        // refcounted buffer), NOT an owned instance: the slot's own release
        // (Result_free / arm fall-through slot free) owns it. Registering a
        // cleanup here would be a second release on refcount 1.
        const _catchAlias = init?.kind === 'Ident' && ctx.lookup(init.name)?._catchBorrow === true;
        if (_catchAlias) {
          // Register the alias name in the live slot that owns the source
          // catch param: `throw t` must skip that slot's free exactly like
          // `throw e` does — the struct copy in the propagated result shares
          // the refcounted payload, a slot release under it is a premature
          // free (#435). Innermost-first keeps nested try scoping correct,
          // and chains (`const u = t`) recurse through the same check.
          for (let i = ctx._resultSlotStack.length - 1; i >= 0; i--) {
            const sl = ctx._resultSlotStack[i];
            if (sl.catchParams.includes(init.name)) { sl.catchParams.push(name); break; }
          }
        }
        ctx.define(name, { ctype, varKind, constValue, initNode: init,
                            ...(_catchAlias ? { _catchBorrow: true } : {}),
                            ...(isStringRef ? { isStringRef: true } : {}),
                            ...(_refInnerType ? { isPointer: true, derefType: _refInnerType } : {}),
                            ...(_isPtrByCtype ? { isPointer: true } : {}),
                            ...(_isInferredArc ? { isPointer: true, isArc: true, derefType: _inferredArcInner! } : {}),
                            ...(_resSym ? { _resultType: _resSym._resultType, _resultIsVoid: _resSym._resultIsVoid, _resultValueType: _resSym._resultValueType, _resultErrKey: _resSym._resultErrKey, _resultErrTypes: _resSym._resultErrTypes } : {}),
                            ..._splitWrapperFlags });
        // #391/#394: release the inferred Arc reference at scope exit — the
        // pointee's owned resources (strings, arrays, nested classes) cascade
        // through X_free first (same shape as `new Arc<T>()`); _ensureClassFree
        // decides whether the class owns anything at all.
        if (_isInferredArc) {
          ctx._ensureClassFree(_inferredArcInner!);
          const freeFnInf = ctx.classes.get(_inferredArcInner!)?._classFreeFn;
          if (freeFnInf) ctx._registerCleanup(`${freeFnInf}(${name}); tsc_arc_release(${name})`);
          else ctx._registerCleanup(`tsc_arc_release(${name})`);
        }
        // Register cleanup for class variables with owned resources: string
        // fields, a throws _base message, or class-typed fields that cascade
        // into their own _free (#354). Skipped for catch-param aliases (#435):
        // the slot release owns the payload, an alias free would double-release.
        if (init && ctx.classes.has(ctype)) {
          ctx._ensureClassFree(ctype);
          const freeFn = ctx.classes.get(ctype)?._classFreeFn;
          if (freeFn && !_catchAlias) ctx._registerCleanup(`${freeFn}(&${name})`);
        }
        // Track pool vars for auto-drop at block exit
        if (ctype?.endsWith(' *') && ctx._currentBlockPoolVars) {
          const _pcls = ctype.slice(0, -2);
          if (ctx.classes.get(_pcls)?._isPool) {
            ctx._currentBlockPoolVars.push({ name, className: _pcls });
          }
        }
        ctx._flushPostStmtCleanups(lines);
        // HAL read: emit (void)varname; to suppress unused variable warning
        if (ctx._lastHalRead) {
          p(`(void)${name};`);
          ctx._lastHalRead = null;
        }
        // Class decorator inits: inject after new ClassName() declaration
        if (ctx._pendingDecoratorInits) {
          for (const { fieldName, cVal } of ctx._pendingDecoratorInits) {
            p(`${name}.${fieldName} = ${cVal};`);
          }
          ctx._pendingDecoratorInits = null;
        }
    }
}

