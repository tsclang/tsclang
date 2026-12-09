import type { ArrayLit, Expression, Ident } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { isDecimal, resolveDecimalBase } from '../types/decimal.js';
// arrays.ts
export function arrayLitToC(ctx: CodeGenContext, node: ArrayLit, _elemType: string, lines: string[], depth: number) {
    const result: string[] = [];
    const _prevET = ctx._expectedType;
    const _decElem = resolveDecimalBase(ctx, _elemType);
    if (_decElem) ctx._expectedType = _decElem;
    // #394: array-of-arrays elements render under the owning-slot flag —
    // nested literals heap-copy their buffers (capacity > 0 ⇒ heap data).
    const _prevLitElemPos = ctx._arrLitElemPos;
    if (_elemType.startsWith('Array_')) ctx._arrLitElemPos = true;
    for (const e of node.elems) {
      if (e.spread) {
        const sym = e.expr?.kind === 'Ident' ? ctx.lookup(e.expr.name) : null;
        if (sym?.isArray && sym.arraySize >= 0) {
          const useData = sym.ctype?.startsWith('Array_');
          for (let i = 0; i < sym.arraySize; i++) {
            result.push(useData ? `${(e.expr as Ident).name}.data[${i}]` : `${(e.expr as Ident).name}[${i}]`);
          }
        } else {
          result.push(`/* ...${ctx.exprToC(e.expr, lines, depth)} */`);
        }
      } else {
        let c = ctx.exprToC(e.expr, lines, depth);
        if (_elemType === 'tsc_unknown') {
          const _argType = ctx.inferType(e.expr);
          if (_argType !== 'tsc_unknown') {
            ctx._ensureUnknownStruct();
            const _packer = ctx._unknownPackerFor(_argType);
            c = `${_packer}(${c})`;
          }
        }
        if (ctx._isOptType(_elemType)) {
          c = ctx._wrapOptValue(c, e.expr, _elemType);
        }
        result.push(c);
      }
    }
    ctx._arrLitElemPos = _prevLitElemPos;
    ctx._expectedType = _prevET;
    return result;
}

  // Count the static size of an ArrayLit (expanding spread if possible)
export function arrayLitSize(ctx: CodeGenContext, node: ArrayLit) {
    let count = 0;
    for (const e of node.elems) {
      if (e.spread) {
        const sym = e.expr?.kind === 'Ident' ? ctx.lookup(e.expr.name) : null;
        if (sym?.isArray && sym.arraySize >= 0) count += sym.arraySize;
        else return -1; // unknown
      } else {
        count++;
      }
    }
    return count;
}

  // #394: heap-copy literal elements into a freshly allocated backing store.
  // The shared idiom behind the invariant "capacity > 0 ⇒ heap data": every
  // death site (tsc_array_free, resize/reallocate store replacement, push
  // growth) may then free/realloc unconditionally. `emit` receives the
  // buffer/alloc/memcpy statements (caller controls indentation); the return
  // value is the Array_T handle initializer.
export function heapArrayLitStore(ctx: CodeGenContext, elemsC: string[], et: string, emit: (s: string) => void): string {
    const bufVar = `_lit_${ctx.tempCount++}`;
    const heapVar = `_d_${ctx.tempCount++}`;
    emit(`${et} ${bufVar}[] = {${elemsC.join(', ')}};`);
    emit(`${et} *${heapVar} = (${et}*)_tsc_arr_data_alloc(${elemsC.length} * sizeof(${et}));`);
    emit(`memcpy(${heapVar}, ${bufVar}, ${elemsC.length} * sizeof(${et}));`);
    return `{.data = ${heapVar}, .length = ${elemsC.length}, .capacity = ${elemsC.length}}`;
}

  // #394: build the C elements of an Array_tsc_closure literal. Shared by the
  // vardecl declaration path and the top-level split-init path (promoted
  // statics). `elemBorrowed[i]` marks an element copied from a closure
  // variable — its ARC env must be retained once the store exists (the
  // caller emits `tsc_env_retain(name.data[i].env)` for those).
export function closureArrayLitElems(ctx: CodeGenContext, node: ArrayLit, lines: string[], depth: number): { elemsC: string[]; elemBorrowed: boolean[] } {
    const elemsC: string[] = [];
    const elemBorrowed: boolean[] = [];
    for (const e of node.elems) {
      if (e.expr?.kind === 'Ident') {
        const s = ctx.lookup(e.expr.name);
        // Plain function name → env-convention adapter; closure variable is already tsc_closure
        if (s?.funcName) { elemBorrowed.push(false); elemsC.push(ctx.plainFnToClosure(s) ?? `(tsc_closure){.env = NULL, .fn = (void*)${s.funcName}}`); continue; }
        // Closure variable: the array element is a copy — the env is
        // borrowed from the source var and retained by the caller (ARC env)
        elemBorrowed.push(s?.ctype === 'tsc_closure');
        elemsC.push(ctx.exprToC(e.expr, lines, depth));
        continue;
      }
      const c = ctx.exprToC(e.expr, lines, depth);
      elemBorrowed.push(false);
      // Calls returning tsc_closure and inline arrows already produce a
      // tsc_closure value — wrapping them again is invalid C
      if (ctx.inferType(e.expr) === 'tsc_closure' || c.startsWith('(tsc_closure)')) {
        elemsC.push(c);
      } else {
        elemsC.push(`(tsc_closure){.env = NULL, .fn = (void*)${c}}`);
      }
    }
    return { elemsC, elemBorrowed };
}

  // #394: owning literal slots — every slot the free macro releases must hold
  // its own reference. Elements copied from a borrow (Ident/Member/Index, see
  // _rhsIsBorrow) only keep the source's reference alive, so each borrowed
  // String element is retained once at copy time; fresh rvalues (concat/new
  // results) are already owned by the slot and need no extra retain.
  // Mirrors the #388 per-element retain contract of array-field assigns.
export function borrowedElemRetains(ctx: CodeGenContext, node: ArrayLit, et: string, name: string, emit: (s: string) => void): void {
    for (let i = 0; i < node.elems.length; i++) {
      const e = node.elems[i];
      if (!e || e.spread || !_rhsIsBorrow(ctx, e.expr)) continue;
      if (et === 'String') {
        emit(`tsc_string_retain(${name}.data[${i}]);`);
      } else if (ctx.classes.has(et)) {
        // Value class: retain each owned field of the copied slot (the
        // #388 push contract) — the free macro runs X_free on every slot.
        for (const r of ctx._classRetainCalls(et, `${name}.data[${i}]`)) emit(r);
      }
    }
}

  // Returns true if the expression will produce a heap-allocated String
export function _isHeapStringInit(ctx: CodeGenContext, node: Expression | null) {
    if (!node) return false;
    if (node.kind === 'Binary' && node.op === '+') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      return lt === 'String' || rt === 'String';
    }
    if (node.kind === 'TemplateLit') {
      return node.parts.some((p: unknown) => (p as { kind?: string }).kind === 'expr');
    }
    if (node.kind === 'Call') {
      if (node.callee.kind === 'Ident' && node.callee.name === 'String') return true;
      // #352: String.fromCharCode and JSON.stringify also allocate from the
      // ring pool on allocator 'static' profiles. No inferType here: JSON
      // inference has side effects (_lastSuppressConst) that would leak into
      // the following emission — and JSON.stringify always returns String.
      if (node.callee.kind === 'Member' && node.callee.object?.kind === 'Ident') {
        const objName = node.callee.object.name;
        if (objName === 'String' && node.callee.prop === 'fromCharCode') return true;
        if (objName === 'JSON' && node.callee.prop === 'stringify') return true;
      }
      // User-defined function call that heap-allocates its String return value
      if (node.callee.kind === 'Ident') {
        const sym = ctx.lookup(node.callee.name);
        // Closure call returning String: the call moves the payload out, so
        // the statement owns it and must release after use (#354)
        if (sym?.ctype === 'tsc_closure' && ctx.inferType(node) === 'String') return true;
        if (sym?.ctype === 'String') {
          // Check the mangled name (accounting for overloads)
          const funcName = sym.funcName ?? node.callee.name;
          if (ctx._heapStringFuncs?.has(funcName)) return true;
          // Check overloads
          if (sym.overloads?.some((o: { funcName: string }) => ctx._heapStringFuncs?.has(o.funcName))) return true;
        }
      }
      if (node.callee.kind === 'Member') {
        const prop = node.callee.prop;
        // Methods that return heap-allocated String
        const heapStringProps = new Set([
          'toString', 'toLowerCase', 'toUpperCase', 'trim', 'trimStart', 'trimEnd',
          'repeat', 'replace', 'replaceAll', 'padStart', 'padEnd', 'charAt',
          'slice', 'substring', 'concat',
        ]);
        if (heapStringProps.has(prop)) {
          const objType = ctx.inferType(node.callee.object);
          // String.toString() is a no-op — not heap allocated
          if (prop === 'toString' && objType === 'String') return false;
          // Only heap if called on a String object
          if (objType === 'String') return true;
          // toString() on any non-string type is also heap
          if (prop === 'toString') return true;
        }
      }
    }
    return false;
}

  // #396: shared RHS borrow classification for owned slots (String and
  // class payloads). Ident/Member/Index read another slot's value → borrow
  // (the assign must retain so both owners hold their own ref); anything
  // else (literal, concat, call result) is a fresh rvalue the temp already
  // owns. Ternary recurses per arm: any borrowed arm keeps the whole
  // expression conservative-borrow — String slots with mixed arms are
  // reified per-arm in assign.ts before this predicate is consulted.
export function _rhsIsBorrow(_ctx: CodeGenContext, node: Expression | null | undefined): boolean {
    if (!node) return false;
    if (node.kind === 'Ident' || node.kind === 'Member' || node.kind === 'Index') return true;
    if (node.kind === 'Ternary') return _rhsIsBorrow(_ctx, node.yes) || _rhsIsBorrow(_ctx, node.no);
    return false;
}

  // Expand a TemplateLit node into a C expression (concat or format)
