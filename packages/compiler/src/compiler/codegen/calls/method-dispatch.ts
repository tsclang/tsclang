import type { CodeGenContext } from '../../codegen.js';
import { DEFAULT_TARGET } from '@tsclang/shared';
import type { Expression, Argument, TypeAnn, Member } from '@tsclang/ast';
import type { SymbolInfo } from '@tsclang/ast';
import { resolveDecimalBase, decimalScale } from '../types/decimal.js';
import { escapeCString } from '../expr/literals.js';
import { _moveZeroableC } from '../stmt/vardecl.js';
import { _ensureStaticMapFn } from './embedded-collections.js';
import { _isArcPtrType } from '../types/helpers.js';
import { _rejectBorrowedGrowth } from '../misc/array-growth-guard.js';
import { _enumToStringExpr } from './conversion.js';
import { _subtreeHasClosure, _promiseCtorInfo } from '../misc/emit-helpers.js';

// #385: the receiver of a move method is an owned value passed by value —
// mark it moved (E002 on reuse) and zero the C slot so the caller's own
// cleanup no-ops: the callee owns the payload now. Same criteria as call
// args (let / fn param / const under strict; plain const is rejected with
// E003 by the call-site branches before this helper runs).
function _markMoveMethodReceiver(ctx: CodeGenContext, baseObject: Expression, lines: string[], depth: number, className: string) {
  if (baseObject.kind !== 'Ident') return;
  const sym = ctx.lookup(baseObject.name);
  if (!sym) return;
  if (sym.isRefParam) throw ctx.errorCode('E016', baseObject, { borrow_type: 'Ref<T>', name: baseObject.name });
  if (sym.isMutParam) throw ctx.errorCode('E016', baseObject, { borrow_type: 'Mut<T>', name: baseObject.name });
  if (sym.isArc) throw ctx.errorCode('E016', baseObject, { borrow_type: 'Arc<T>', name: baseObject.name });
  if (sym._moved) throw ctx.errorCode('E002', baseObject, { name: baseObject.name });
  sym._moved = true;
  sym._movedLine = baseObject.line;
  sym._movedSourceNode = baseObject;
  if (sym.varKind === 'let' || sym._isFnParam
    || (sym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, className))) {
    const I = ' '.repeat(ctx.indent * depth);
    if (!ctx._postStmtCleanups) ctx._postStmtCleanups = [];
    ctx._postStmtCleanups.push(`${I}${baseObject.name} = (${className}){0};`);
  }
}

export function methodCall(ctx: CodeGenContext, callee: Member, args: Argument[], lines: string[], depth: number) {
    let baseObject = callee.object;
    if (baseObject.kind === 'Call' && baseObject.callee?.kind === 'Member') {
      const I = ' '.repeat(ctx.indent * depth);
      const chainLinks: Expression[] = [];
      while (baseObject.kind === 'Call' && baseObject.callee?.kind === 'Member') {
        chainLinks.push(baseObject);
        baseObject = baseObject.callee.object;
      }
      for (let i = chainLinks.length - 1; i >= 0; i--) {
        const link = chainLinks[i];
        if (link.kind !== 'Call' || link.callee?.kind !== 'Member') continue;
        // #463: `Promise.resolve(v)` / `Promise.reject<T>(e)` at the head of
        // a method chain are static ctors, not methods — dispatching the link
        // through methodCall hit the blind dot fallback (raw
        // `Promise.resolve(5)` text) and, hasNextMethod being false for
        // promise results, the link was emitted as a discarded statement
        // while the outer call dispatched on the ROOT Ident 'Promise'
        // (`Promise.then(cb)` — invalid C). Evaluate through callToC (the
        // #398 Ф3 ctor branch returns the struct literal and emits the
        // typedef) and chain on a typed temp; the target rule mirrors
        // call-dispatch so the temp's typedef matches the emitted literal.
        const _linkCallee = link.callee as Member;
        if (_linkCallee.object?.kind === 'Ident' && (_linkCallee.object as { name?: string }).name === 'Promise'
            && (_linkCallee.prop === 'resolve' || _linkCallee.prop === 'reject')) {
          const _ctorInfo = _promiseCtorInfo(ctx, link);
          const _ctorTarget = ctx._expectedType?.startsWith('Promise_') && ctx._expectedType !== _ctorInfo.promiseType
            ? ctx._expectedType : _ctorInfo.promiseType;
          const ctorC = ctx.callToC(link, lines, depth);
          const ctorTmp = `_chain_${ctx.tempCount++}`;
          lines.push(`${I}${_ctorTarget} ${ctorTmp} = ${ctorC};`);
          ctx.define(ctorTmp, { ctype: _ctorTarget, varKind: 'const' });
          baseObject = { kind: 'Ident', name: ctorTmp };
          continue;
        }
        const flatCallee = { ...link.callee, object: baseObject };
        const innerC = ctx.methodCall(flatCallee, link.args, lines, depth);
        const resultType = ctx.inferType(link);
        const prevLink = i > 0 ? chainLinks[i - 1] : null;
        const nextProp = (prevLink?.kind === 'Call' && prevLink.callee?.kind === 'Member') ? prevLink.callee.prop : callee.prop;
        const nextTargetClass = ctx.classes.get(resultType);
        const nextTargetIface = ctx.interfaces.get(resultType);
        // #459: scalar results carry universal builtins too — toString (any
        // non-void, non-container scalar: the `prop === 'toString'` branch
        // below handles every scalar ctype) and toFixed/toPrecision on float
        // results. Missing these made the chain emit the inner call as a
        // discarded statement and apply the outer prop to the ROOT object:
        // a.get().toString() → `Node_get(&a);` + `tsc_Node_to_string(a)`.
        // Class/interface names stay out — their dispatch routes elsewhere.
        const _scalarHasBuiltin = resultType !== 'void'
          && !resultType.startsWith('Array_') && !resultType.startsWith('opt_') && !resultType.startsWith('Promise_')
          && !ctx._mapSuffix(resultType)
          && !ctx.classes.has(resultType) && !ctx.interfaces.has(resultType)
          && resultType !== 'String'
          && (nextProp === 'toString'
            || ((resultType === 'double' || resultType === 'float') && (nextProp === 'toFixed' || nextProp === 'toPrecision')));
        // #460: an enum result carries the universal toString (name/string
        // tables via the toString branch below); classes.has() above keeps
        // enums out of _scalarHasBuiltin, so allow them separately.
        const _enumResultHasBuiltin = nextProp === 'toString'
          && !!(resultType && ctx.classes.get(resultType)?.isEnum);
        const hasNextMethod = (nextTargetClass?.methods?.some((m) => m.name === nextProp))
          || (nextTargetIface?.some((m: { kind: string; name?: string }) => m.kind === 'MethodSig' && m.name === nextProp))
          || (resultType.startsWith('Array_') && ['map','filter','slice','join','every','some','find','findIndex','forEach','sort','reduce','reduceRight','findLast','findLastIndex','flatMap','keys','values','entries','flat','concat','includes','indexOf','lastIndexOf','at','with','toReversed','toSorted','toSpliced','clone','pop','shift','unshift','splice','reverse','push','resize','reallocate','fill','set','view','viewMut','length','capacity'].includes(nextProp))
          || (resultType === 'String' && ['slice','indexOf','lastIndexOf','at','includes','startsWith','endsWith','split','trim','toUpperCase','toLowerCase','replace','padStart','padEnd','repeat','charAt','charCodeAt','concat','codePoints','graphemes','replaceAll','substring','trimStart','trimEnd','search','match','matchAll','length','toString'].includes(nextProp))
          || _scalarHasBuiltin
          || _enumResultHasBuiltin
          // #463: a promise-typed link feeding another combinable chains on
          // a typed temp — without this a mid-chain .then was dropped as a
          // discarded statement and the outer .then read the ROOT promise,
          // silently skipping the link's result.
          || (resultType.startsWith('Promise_') && ['then','catch','finally'].includes(nextProp));
        if (hasNextMethod) {
          const tmpName = `_chain_${ctx.tempCount++}`;
          lines.push(`${I}${resultType} ${tmpName} = ${innerC};`);
          const chainDef: SymbolInfo = { ctype: resultType, varKind: 'const' };
          if (resultType.startsWith('Array_')) {
            const chainElemIdent = resultType.slice(6);
            chainDef.elemType = chainElemIdent;
            chainDef.arrElemCType = ctx._arrIdentToCType(chainElemIdent);
            chainDef.isArray = true;
            // #422: a chain link that yields borrowed array data (a
            // Promise.all slot) flags its temp so a following growth mutator
            // rejects (E426) — the temp does not own its storage. Note the
            // .slice() METHOD is an owned deep copy and stays growable;
            // range views a[b..c] are rejected at their own receiver site.
            if (link.callee.prop === 'all'
                && link.callee.object.kind === 'Ident'
                && link.callee.object.name === 'Promise') {
              chainDef._borrowedData = true;
            }
          }
          ctx.define(tmpName, chainDef);
          baseObject = { kind: 'Ident', name: tmpName };
        } else {
          lines.push(`${I}${innerC};`);
        }
      }
    } else if (baseObject.kind === 'Call' && baseObject.callee?.kind === 'Ident') {
      const I = ' '.repeat(ctx.indent * depth);
      const resultType = ctx.inferType(baseObject);
      const tmpName = `_chain_${ctx.tempCount++}`;
      const innerC = ctx.callToC(baseObject, lines, depth);
      lines.push(`${I}${resultType} ${tmpName} = ${innerC};`);
      ctx.define(tmpName, { ctype: resultType, varKind: 'const' });
      baseObject = { kind: 'Ident', name: tmpName };
    } else if (baseObject.kind === 'New') {
      const I = ' '.repeat(ctx.indent * depth);
      const resultType = ctx.inferType(baseObject);
      const tmpName = `_chain_${ctx.tempCount++}`;
      const innerC = ctx.exprToC(baseObject, lines, depth);
      lines.push(`${I}${resultType} ${tmpName} = ${innerC};`);
      ctx.define(tmpName, { ctype: resultType, varKind: 'let' });
      baseObject = { kind: 'Ident', name: tmpName };
    }
    const prop  = callee.prop;
    const sym: SymbolInfo | null = baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name) : null;
    // #399 stage 2 §5.1: drop is a free-function builtin — both method forms
    // (a.drop(), Class.drop(a)) would bypass the consume rule, so reject them.
    if (prop === 'drop') {
      const _dropArg = args[0]?.expr?.kind === 'Ident'
        ? args[0].expr.name
        : (baseObject.kind === 'Ident' ? baseObject.name : 'x');
      throw ctx.errorCode('E416', baseObject, {
        detail: `use the builtin form: drop(${_dropArg});`,
      });
    }
    if (prop === 'upgrade' && sym?.isWeak) ctx._inWeakUpgrade = true;
    const objC = ctx.exprToC(baseObject, lines, depth);
    if (prop === 'upgrade' && sym?.isWeak) ctx._inWeakUpgrade = false;
    if (sym?._mutQuarantined) {
      throw ctx.errorCode('E011', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
    }
    let et    = sym?.elemType ?? 'i32';
    let etC   = sym?.arrElemCType ?? 'int32_t';
    let arrObjC = objC;

    // #298 s3: annotations like `Array<() => number>` resolve the symbol's
    // ctype to `Array_tsc_closure` but may leave elemType unset (the generic
    // TypeRef path defines the symbol without it) — derive the element ident
    // from the array ctype so element-typed macros match the real type.
    if (!sym?.elemType && sym?.ctype?.startsWith('Array_') && !sym.ctype.endsWith(' *')) {
      et = sym.ctype.slice(6);
      etC = ctx._arrIdentToCType(et);
    }

    // #386: a Member receiver (`o.arr.push(...)`) has no symbol row to read
    // elemType from — derive the element ident from the inferred receiver
    // type, or every field-array push degrades to the default i32 macros
    // (invalid C for class elements).
    if (!sym) {
      const _memberArrT = ctx.inferType(baseObject);
      if (_memberArrT?.startsWith('Array_')) {
        et = _memberArrT.slice(6);
        etC = ctx._arrIdentToCType(et);
      }
    }

    // Ref<T[]> / Mut<T[]>: dereference pointer for array operations
    if (sym?.isRefParam && sym?.derefType?.startsWith('Array_')) {
      et = sym.derefType.slice(6);
      etC = ctx._arrIdentToCType(et);
      arrObjC = `(*${objC})`;
    }

    // #465: a pointer-captured array — the closure env field holds
    // `Array_X *` (complex non-cellable types capture by pointer; the
    // closure-body ident is defined with ctype `Array_X *`, derefType
    // `Array_X`) and the ident reads as the raw pointer `env->arr`. Slice
    // the element ident off the POINTEE — the ` *` suffix used to leak
    // into `et` and glue the macro name (`tsc_array_push_tsc_closure *`,
    // invalid C). Value sites (`.length`, header-copy callback macros)
    // deref; address-taking macros (push/pop/free: `Array_X *_a_ = (arr)`)
    // take the raw pointer — it already is the address, `&` produced
    // `Array_X **`.
    const _ptrCapArr = !!sym?.ctype?.startsWith('Array_') && sym.ctype.endsWith(' *') && !sym.isRefParam;
    if (_ptrCapArr) {
      const _baseArr = sym!.derefType?.startsWith('Array_') ? sym!.derefType! : String(sym!.ctype).slice(0, -2);
      et = _baseArr.slice(6);
      etC = ctx._arrIdentToCType(et);
      arrObjC = `(*${objC})`;
    }
    const arrAddrC = _ptrCapArr ? objC : `&${objC}`;

    const lambdaOutET = (argsC: string): string => {
      const m = argsC.match(/_lambda_\d+_(\w+)/);
      return m ? m[1] : et;
    };

    const isArrayObj = sym?.isArray || ctx.inferType(baseObject)?.startsWith('Array_')
                     || (sym?.isRefParam && sym?.derefType?.startsWith('Array_'));
    // #443: a T[N] fixed array is a plain C array with no Array_ header —
    // every array method emits header macros against it (invalid C; the
    // growth forms already reject with E426 via _rejectBorrowedGrowth in
    // their own cases, and keep the more specific error). Indexed access
    // and .length never reach this dispatch (they are Index / member
    // reads), so the rest of the method surface rejects here until
    // per-method C-array implementations are designed.
    const _fixedNGrowthProps = new Set(['push', 'unshift', 'splice', 'resize', 'reallocate']);
    if (sym?.isFixedArray && sym?.isArray && !_fixedNGrowthProps.has(prop)) {
      throw ctx.errorCode('E427', baseObject, {
        name: baseObject.kind === 'Ident' ? baseObject.name : 'arr',
        prop,
      });
    }
    const arrayCallbackProps = new Set(['filter','map','every','some','find','findIndex','forEach','sort','reduce','reduceRight','findLast','findLastIndex','flatMap']);
    let cbFnName: string | null = null;
    let cbExtraArgs = '';
    let argsForC = args;
    if (isArrayObj && arrayCallbackProps.has(prop) && args.length > 0) {
      const _refHint = etC === 'String' ? 'String *' : etC;
      if (prop === 'reduce' || prop === 'reduceRight') {
        const initExpr = args[1]?.expr;
        const accType = initExpr ? ctx.inferType(initExpr) : etC;
        ctx._lambdaParamHint = [accType, _refHint];
      } else if (prop === 'sort') {
        ctx._lambdaParamHint = [_refHint, _refHint];
      } else {
        ctx._lambdaParamHint = [_refHint];
      }
      cbFnName = ctx._extractCallbackFn(args[0], lines, depth);
      ctx._lambdaParamHint = null;
      if (cbFnName) {
        argsForC = args.slice(1);
        if (argsForC.length > 0) {
          cbExtraArgs = argsForC.map((a: { spread?: boolean; expr: Expression }) => a.spread ? `/* ...${ctx.exprToC(a.expr, lines, depth)} */` : ctx.exprToC(a.expr, lines, depth)).join(', ');
        }
      }
    }
    const _objType = ctx.inferType(baseObject);
    if (_objType?.startsWith('Promise_') && ['then','catch','finally'].includes(prop) && args.length > 0) {
      const innerType = _objType.slice(8);
      const innerCType = ctx._arrIdentToCType(innerType);
      if (prop !== 'finally') ctx._lambdaParamHint = [innerCType];
      cbFnName = ctx._extractCallbackFn(args[0], lines, depth);
      ctx._lambdaParamHint = null;
      if (cbFnName) {
        argsForC = [];
      }
    }
    // #389: arg literals type against the callee's declared params — without
    // this a `[1,2,3]` argument to `fill(a: i32[])` degrades to Array_f64.
    // Aligned with argsForC (the callback paths slice off consumed leading
    // args; those receivers are arrays/promises, so _mpt is null there).
    const _mpt = _methodParamTypes(ctx, baseObject, sym, prop);
    const _mptForC = _mpt && argsForC !== args ? _mpt.slice(args.length - argsForC.length) : _mpt;
    // #455: Arc<T> method params take the same argument gate as plain calls
    // (call-dispatch.ts) — a Ref/Mut borrow or a plain owned value emits a
    // value into the `T *` handle parameter (invalid C). Aligned with
    // argsForC the same way _mptForC is (callback paths slice off consumed
    // leading args, but their receivers never resolve method params).
    const _mapt = _methodAstParams(ctx, baseObject, sym, prop);
    const _maptForC = _mapt && argsForC !== args ? _mapt.slice(args.length - argsForC.length) : _mapt;
    if (_maptForC) for (let _i = 0; _i < _maptForC.length && _i < argsForC.length; _i++) _checkArcParamArg(ctx, _maptForC[_i], argsForC[_i]);
    // #405: an Arc<T>[] push takes a `T *` handle — a New argument must run
    // through the arc-alloc block (newToC reads _expectedType), and argsToC
    // is the single-evaluation site for arguments (its temps land in lines
    // exactly once), so the element expectation must be visible BEFORE it —
    // the push case below sets it too late for the argument itself.
    // #408: the same contract covers every single-argument push — the case
    // below reuses the evaluated form (argsC) instead of re-emitting the
    // expression, so the argument must be evaluated here with the element
    // expectation visible (the hint the re-emit path used to apply) and in
    // move mode: the stored element is released by the array's free macro,
    // so a fresh heap-string temp must not also get a post-stmt release.
    const _pushSingleArg = isArrayObj && prop === 'push' && argsForC.length === 1 && !argsForC[0].spread;
    // #412: a multi-argument push (no spread) evaluates its arguments in the
    // push case itself — one argsToC call per item, in move mode. The shared
    // call below would evaluate them once and throw the result away (dead
    // temps, side effects the emitted chain never uses), so it runs with an
    // empty list for that shape.
    const _pushMultiArg = isArrayObj && prop === 'push' && argsForC.length > 1 && argsForC.every(a => !a.spread);
    // #415: the spread form evaluates its arguments itself too — the shared
    // call would evaluate the spread source as a plain single argument (the
    // pre-#412 first-arg-only shape) and emit dead temps for the rest.
    const _pushSpreadForm = isArrayObj && prop === 'push' && argsForC.some(a => a.spread);
    const _prevET_pushpre = ctx._expectedType;
    if (_pushSingleArg) ctx._expectedType = resolveDecimalBase(ctx, etC) ?? etC;
    const argsC = ctx.argsToC((_pushMultiArg || _pushSpreadForm) ? [] : argsForC, lines, depth, _mptForC, { moveResult: _pushSingleArg });
    if (_pushSingleArg) ctx._expectedType = _prevET_pushpre;
    if (isArrayObj) {
      switch (prop) {
        case 'push': {
          if ((sym?._refBorrowCount || 0) > 0)
            throw ctx.errorCode('E010', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          // #422: growth on non-owning data (static BSS / slice view /
          // Promise.all slot) would realloc foreign memory — reject.
          _rejectBorrowedGrowth(ctx, baseObject, sym, 'push');
          const _prevET_push = ctx._expectedType;
          const _pushDecBase = resolveDecimalBase(ctx, etC);
          ctx._expectedType = _pushDecBase ?? etC;
          // #361/#408: an argument evaluated by argsToC has already emitted
          // its temp declaration into `lines` — re-evaluating the expression
          // would emit a second declaration and reference an undeclared temp
          // (`_heap_0` declared, `_heap_1` used), and pre-#408 the re-emit
          // also ran side effects twice (mk() called twice). So the
          // evaluated form is REUSED: a single-argument push takes the
          // shared argsToC result; a multi-argument push (#412) evaluates
          // each item itself, one argsToC call per argument in move mode
          // (the stored element is released by the array's free macro, so a
          // fresh heap-string temp must not also get a post-stmt release).
          // #412: JS push(...items) stores every argument; the macro is a
          // statement (do/while, no value), so N>1 items become a statement
          // chain — pushes 1..N-1 go into `lines` and the last is the
          // returned expression. Each argument is evaluated exactly once,
          // right before its own push (so a later argument observes the
          // pushes before it — JS evaluates all items first, but freezing
          // every argument into a temp would tax the common case).
          // #415: spread args unroll at runtime (element-wise copy, source
          // stays alive); the positional items keep the #412 per-item
          // contract. _pushItems now holds only the positional indices.
          const _pushClean = argsForC.length > 0 && argsForC.every(a => !a.spread);
          const _pushItems: number[] = argsForC.map((_a, i) => i).filter(i => !argsForC[i].spread);
          const _pushElems: string[] = [];
          for (const _pi of _pushItems) {
            if (_pushClean && argsForC.length === 1) {
              _pushElems.push(argsC);
            } else {
              _pushElems.push(ctx.argsToC([argsForC[_pi]], lines, depth,
                _mptForC ? _mptForC.slice(_pi, _pi + 1) : null, { moveResult: true }));
            }
          }
          ctx._expectedType = _prevET_push;
          // #352 (W017): array elements are long-lived storage
          for (const _pi of _pushItems) {
            if ((et === 'string' || etC === 'String') && ctx._isHeapStringInit(argsForC[_pi].expr)) {
              ctx._warnTransientStringStore(argsForC[_pi].expr, baseObject.kind === 'Ident' ? baseObject.name : 'array');
            }
          }
          const _pushArrName = `Array_${et}`;
          // #452: a nested-array element slot (T[][]) stores the inner array
          // BY VALUE — the push macro moves the whole struct. An Index
          // source (`dst.push(src[0])`) would leave one payload owned by
          // both src and dst (double free); the Index arm of
          // _checkMoveOutOfOwner rejects it with E009, a Member source
          // (`dst.push(box.arr)`) — same hazard through the field's class
          // cleanup — with E007 (#384 field contract). Only Array_ element
          // slots take this gate: a class-element Index push is a sound
          // retain-copy and must keep compiling.
          if (et.startsWith('Array_')) {
            for (const _pi of _pushItems) {
              const _pe452 = argsForC[_pi].expr;
              if (_pe452.kind === 'Index' || _pe452.kind === 'Member') ctx._checkMoveOutOfOwner(_pe452);
            }
          }
          // #388 bug 1: class-element macros used to be ensured only by
          // _ensureArrayStruct's class branch — which fires just when the
          // element class is already registered at the struct's first ensure.
          // A field push on `Box { kids: Node[] }` declared before Node
          // reached no macro site: the call referenced an undefined macro.
          // Ensure both macros at the push site for class elements too.
          // #405: Arc elements — et is the pointer-form ident (`Node__`),
          // absent from ctx.classes, so the arc pointer form gates instead.
          // #452: nested-array elements — same undefined-macro hazard: the
          // call site referenced tsc_array_push_Array_Inner / _free_ that
          // nothing ensured. The free generator's #394 branch emits the
          // recursive static inline helper; the push macro is a plain move.
          if (_pushDecBase || ctx.classes.has(et) || _isArcPtrType(ctx, etC) || et.startsWith('Array_')) {
            ctx._ensureArrayFreeMacro(et, _pushArrName, etC);
            ctx._ensureArrayPushMacro(et, _pushArrName, etC);
          }
          if (et === 'tsc_closure') {
            // Closure-element arrays get generated push/free macros (the
            // runtime hardcodes only primitive element types).
            ctx._ensureArrayFreeMacro(et, _pushArrName, etC);
            ctx._ensureArrayPushMacro(et, _pushArrName, etC);
          }
          if (baseObject.kind === 'Ident') {
            // #298 s3: anchor the free to the array's declaration scope — an
            // inner frame (loop body) would reset the array every iteration.
            // Program-lifetime arrays (promoted globals, @static) are never
            // freed here: the program owns them for its entire run.
            // #394 Ф2: fn params skip — the body-frame param cleanup already
            // owns the release (a push on a param has no declaration frame to
            // anchor to, so the fallback would land in the innermost block).
            const _pushSym = sym;
            if (!_pushSym?._promotedGlobal && !_pushSym?._isStaticArray && !_pushSym?._isFnParam && !_pushSym?._closureEnvVar) {
              ctx._registerSymCleanup(baseObject.name, `tsc_array_free_${et}(${arrAddrC})`);
            }
            if (sym) sym.arraySize = undefined;
          }
          for (let _k = 0; _k < _pushItems.length; _k++) {
            const _pa = argsForC[_pushItems[_k]];
            let elemC = _pushElems[_k];
            // #451: a borrow pushed into an owned-by-value element slot
            // emits the pointer itself — invalid C. Same E016 contract as
            // the call-argument position; Arc/pointer element slots keep
            // the handle (the helper checks the slot C-type).
            ctx._checkBorrowIntoOwnedSlot(_pa.expr, etC);
            if (et === 'tsc_unknown') {
              const _argType = ctx.inferType(_pa.expr);
              if (_argType !== 'tsc_unknown') {
                ctx._ensureUnknownStruct();
                const _packer = ctx._unknownPackerFor(_argType);
                elemC = `${_packer}(${elemC})`;
              }
            }
            if (ctx._isOptType(etC)) {
              elemC = ctx._wrapOptValue(elemC, _pa.expr, etC);
            }
            if (_pa.expr.kind === 'Ident') {
              const _pushCls = ctx.classes.get(et);
              const _pushIsArr = et.startsWith('Array_');
              if ((_pushCls?.fields || _pushIsArr)) {
                const _pushSrcSym = ctx.lookup(_pa.expr.name);
                if (_pushSrcSym) {
                  if (_pushSrcSym.varKind === 'const' && (_pushCls || _pushIsArr)) {
                    // #355 item 10: push moves the value — a const source is a
                    // borrow, mirroring plain call-argument moves (E003, or
                    // W008 under strict when the source is zeroable).
                    // #452: array sources take the same contract as the
                    // #360 let-decl move (arrays are interior-mutable, so
                    // _moveZeroableC is true and strict mode warns W008).
                    if (ctx._strictRules?.size && _moveZeroableC(ctx, _pushSrcSym.ctype ?? ''))
                      ctx.warnCode('W008', _pa.expr, { name: _pa.expr.name });
                    else
                      throw ctx.errorCode('E003', _pa.expr);
                  }
                  if (_pushSrcSym._moved)
                    throw ctx.errorCode('E002', _pa.expr, { name: _pa.expr.name });
                  _pushSrcSym._moved = true;
                  _pushSrcSym._movedLine = _pa.expr.line;
                  _pushSrcSym._movedSourceNode = _pa.expr;
                  // #355 item 10: honor the move in C — zero the class-typed
                  // source after the push statement, or the source's cleanup
                  // and the array's element free release the same payload.
                  // #452: an array-typed source is the same hazard — the
                  // push macro copies the whole inner Array struct, so the
                  // source slot must drop its payload or both cleanups free
                  // the same backing store. Arrays keep the C const qualifier
                  // off (interior-mutable), so the zeroing store is legal.
                  if ((_pushCls || _pushIsArr)
                    && (_pushSrcSym.varKind === 'let'
                      || (_pushSrcSym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, _pushSrcSym.ctype ?? '')))) {
                    // #361: @heap pointer elements zero to NULL (struct init
                    // `{0}` does not apply to a pointer source).
                    const _zeroC = etC.endsWith(' *') ? 'NULL' : `(${etC}){0}`;
                    ctx._pushPostStmtCleanup(`${' '.repeat(ctx.indent * depth)}${_pa.expr.name} = ${_zeroC};`);
                  }
                }
              }
              const _pushArgSym = ctx.lookup(_pa.expr.name);
              elemC = ctx._derefStrPtr(_pushArgSym, elemC);
              // #298 s4: pushing an lvalue closure copies the struct into the
              // array — the array co-owns the env now (its free macro releases
              // each element), so retain here: the local's scope-exit release
              // would otherwise leave the stored copy dangling.
              if (et === 'tsc_closure' && _pushArgSym?.ctype === 'tsc_closure') {
                elemC = `(tsc_env_retain(${elemC}.env), ${elemC})`;
              }
              // #405: pushing an Arc handle SHARES it — the array retains its
              // own ref (short-circuit guard: tsc_arc_retain dereferences, a
              // nullable handle must skip), the source keeps living, unlike
              // the value-class move above. A fresh RHS (New temp / call
              // result) already owns its single ref — no wrap, or it leaks.
              if (_isArcPtrType(ctx, etC) && _pushArgSym?.isArc) {
                elemC = `(${elemC} && tsc_arc_retain(${elemC}), ${elemC})`;
              }
            }
            // #411: a borrowed String lvalue (Ident / Member / Index read)
            // structural-copies its _refcount cell into the element — the
            // array's free macro and the source's own release would
            // double-decrement the same cell (rc 1→0 → free → UAF decrement).
            // Clone (value-form retain, same contract as the #298 closure env
            // and #405 Arc retains above) divides ownership: the source keeps
            // its stake, the element owns its own. A fresh RHS (heap-string
            // init temp under moveResult, #408) hands its single ref to the
            // array — no wrap, or it leaks; literals are rodata (NULL
            // refcount — clone would be a no-op noise). Per-item since #412.
            if (etC === 'String' && !_pa.spread
              && ['Ident', 'Member', 'Index'].includes(_pa.expr.kind)) {
              elemC = `tsc_string_clone(${elemC})`;
            }
            _pushElems[_k] = elemC;
          }
          // #412: zero-argument push() stores nothing (JS returns the
          // length; the macro has no value, so emit the length expression).
          if (argsForC.length === 0) {
            return `(${arrObjC}).length`;
          }
          const _pushI = ' '.repeat(ctx.indent * depth);
          // #415: emit positional pushes and spread loops in argument order.
          // The last POSITIONAL push stays the returned expression (the
          // statement emitter appends ';'); a trailing (or absent) spread
          // ends with the receiver length — the JS push return value, same
          // contract as zero-arg push.
          const _emitSpreadPush = (_si: number): void => {
            const spArg = argsForC[_si];
            // Element-wise copy needs the exact element type match — the
            // emitted loop stores source slots into receiver slots directly.
            const _spT = ctx.inferType(spArg.expr);
            if (_spT !== `Array_${et}`) {
              const _spName = spArg.expr.kind === 'Ident' ? spArg.expr.name : 'expression';
              throw ctx.errorCode('E425', spArg.expr, { src: _spName, srcType: _spT, dstType: `Array_${et}` });
            }
            // JS evaluates the spread source once: a dynamic source (call
            // result, field, index) freezes into a handle temp before the
            // loop; a plain Ident handle copies cheaply with no side effects.
            const _spSym = spArg.expr.kind === 'Ident' ? ctx.lookup(spArg.expr.name) : null;
            let _srcC: string;
            if (spArg.expr.kind === 'Ident' && _spSym?.isArray && _spSym.ctype?.startsWith('Array_')) {
              _srcC = ctx.exprToC(spArg.expr, lines, depth);
            } else {
              const _tmp = `_spread_${ctx.tempCount++}`;
              lines.push(`${_pushI}Array_${et} ${_tmp} = ${ctx.exprToC(spArg.expr, lines, depth)};`);
              _srcC = _tmp;
            }
            const _iv = `_spi_${ctx.tempCount++}`;
            const _elem = `${_srcC}.data[${_iv}]`;
            lines.push(`${_pushI}for (size_t ${_iv} = 0; ${_iv} < ${_srcC}.length; ${_iv}++) {`);
            // Per-element ownership — spread COPIES (spec: source stays
            // alive), so each pushed element must own its own reference:
            // string → clone (value-retain, rodata-safe), value class →
            // per-field retains, Arc handle / closure env → retain.
            if (etC === 'String' || et === 'string') {
              lines.push(`${_pushI}    tsc_array_push_${et}(${arrAddrC}, tsc_string_clone(${_elem}));`);
            } else if (ctx.classes.has(et)) {
              // _classRetainCalls entries carry their own trailing ';'.
              for (const r of ctx._classRetainCalls(et, _elem)) lines.push(`${_pushI}    ${r}`);
              lines.push(`${_pushI}    tsc_array_push_${et}(${arrAddrC}, ${_elem});`);
            } else if (_isArcPtrType(ctx, etC)) {
              lines.push(`${_pushI}    tsc_array_push_${et}(${arrAddrC}, (${_elem} && tsc_arc_retain(${_elem}), ${_elem}));`);
            } else if (et === 'tsc_closure') {
              lines.push(`${_pushI}    tsc_array_push_${et}(${arrAddrC}, (tsc_env_retain(${_elem}.env), ${_elem}));`);
            } else {
              lines.push(`${_pushI}    tsc_array_push_${et}(${arrAddrC}, ${_elem});`);
            }
            lines.push(`${_pushI}}`);
          };
          let _ret: string | null = null;
          let _ei = 0;
          const _pushLast = argsForC.length - 1;
          for (let _ai = 0; _ai < argsForC.length; _ai++) {
            if (argsForC[_ai].spread) {
              _emitSpreadPush(_ai);
            } else if (_ai === _pushLast) {
              _ret = `tsc_array_push_${et}(${arrAddrC}, ${_pushElems[_ei]})`;
            } else {
              lines.push(`${_pushI}tsc_array_push_${et}(${arrAddrC}, ${_pushElems[_ei]});`);
              _ei++;
            }
          }
          return _ret ?? `(${arrObjC}).length`;
        }
        case 'pop': {
          if ((sym?._refBorrowCount || 0) > 0)
            throw ctx.errorCode('E010', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          if (!ctx._isOptType(etC)) {
            ctx._ensureOptStruct(`opt_${et}`, etC);
          }
          if (sym?.arraySize === 0) ctx._lastPopEmpty = true;
          return `tsc_array_pop_${et}(${arrAddrC})`;
        }
        case 'remove': {
          if ((sym?._refBorrowCount || 0) > 0)
            throw ctx.errorCode('E010', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          const idxC = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          ctx._lastArrayElemReturn = true;
          ctx._ensureArrayRemoveMacro(et, etC);
          return `tsc_array_remove_${et}(${arrAddrC}, ${idxC})`;
        }
        case 'view': {
          const slName = `Slice_${et}`;
          ctx._ensureSliceStruct(slName, etC, false);
          if (baseObject.kind === 'Ident' && sym) ctx._trackRefBorrow(sym);
          let _vs = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const _ve = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : `(size_t)${arrObjC}.length`;
          if (args[0] && !['Ident','Literal'].includes(args[0].expr.kind)) {
            const vsTmp = `_tsc_vs_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}int32_t ${vsTmp} = ${_vs};`);
            _vs = vsTmp;
          }
          return `(${slName}){ .ptr = ${arrObjC}.data + (${_vs}), .length = (size_t)(${_ve}) - (${_vs}) }`;
        }
        case 'viewMut': {
          const msName = `MutSlice_${et}`;
          ctx._ensureSliceStruct(msName, etC, true);
          if (baseObject.kind === 'Ident' && sym) ctx._trackRefBorrow(sym);
          let _ms = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const _me = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : `(size_t)${arrObjC}.length`;
          if (args[0] && !['Ident','Literal'].includes(args[0].expr.kind)) {
            const msTmp = `_tsc_vs_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}int32_t ${msTmp} = ${_ms};`);
            _ms = msTmp;
          }
          return `(${msName}){ .ptr = ${arrObjC}.data + (${_ms}), .length = (size_t)(${_me}) - (${_ms}) }`;
        }
        case 'length':   return `${arrObjC}.length`;
        case 'capacity': return `${arrObjC}.capacity`;
        case 'sort': {
          if (args.length && ctx._strictRules?.has('no-sort')) {
            throw ctx.errorCode('E202', baseObject);
          }
          const fnC = args.length ? (cbFnName ?? argsC) : 'NULL';
          return `tsc_array_sort_${et}(${arrAddrC}, ${fnC})`;
        }
        case 'reverse': {
          ctx._ensureArrayReverseMacro(et, etC);
          return `tsc_array_reverse_${et}(${arrAddrC})`;
        }
        case 'fill': {
          ctx._ensureArrayFillMacro(et, etC);
          const v     = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const start = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          const end   = args[2] ? ctx.exprToC(args[2].expr, lines, depth) : `(int32_t)${arrObjC}.length`;
          return `tsc_array_fill_${et}(${arrAddrC}, ${v}, ${start}, ${end})`;
        }
        case 'resize': {
          ctx._ensureArrayResizeMacro(et, etC);
          // #422: resize reallocs the backing store — non-owning receivers reject.
          _rejectBorrowedGrowth(ctx, baseObject, sym, 'resize');
          const nNode = args[0]?.expr;
          const nC    = nNode ? ctx.exprToC(nNode, lines, depth) : '0';
          const fillC = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          if (baseObject.kind === 'Ident') {
            const nLit = nNode?.kind === 'Literal' ? parseFloat(nNode.value) : NaN;
            const curSize = sym?.arraySize ?? NaN;
            if ((isNaN(nLit) || isNaN(curSize) || nLit > curSize) && !sym?._closureEnvVar) {
              ctx._registerCleanup(`tsc_array_free_${et}(${arrAddrC})`);
            }
            if (sym) sym.arraySize = isNaN(nLit) ? undefined : nLit;
          }
          return `tsc_array_resize_${et}(${arrAddrC}, ${nC}, ${fillC})`;
        }
        case 'reallocate': {
          ctx._ensureArrayReallocateMacro(et, etC);
          // #422: reallocate replaces the backing store — non-owning receivers reject.
          _rejectBorrowedGrowth(ctx, baseObject, sym, 'reallocate');
          const capNode = args[0]?.expr;
          const capC = capNode ? ctx.exprToC(capNode, lines, depth) : '0';
          if (baseObject.kind === 'Ident') {
            const capLit = capNode?.kind === 'Literal' ? parseFloat(capNode.value) : NaN;
            const curSize = sym?.arraySize ?? NaN;
            if ((isNaN(capLit) || isNaN(curSize) || capLit > curSize) && !sym?._closureEnvVar) {
              ctx._registerCleanup(`tsc_array_free_${et}(${arrAddrC})`);
            }
            if (sym) sym.arraySize = undefined;
          }
          return `tsc_array_reallocate_${et}(${arrAddrC}, ${capC})`;
        }
        case 'filter': {
          ctx._ensureArrayFilterMacro(et, etC);
          return `tsc_array_filter_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'forEach': {
          ctx._ensureArrayForeachMacro(et, etC);
          return `tsc_array_foreach_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'map': {
          const outET = cbFnName ? (ctx._lastCbRetType ? ctx.cTypeToIdent(ctx._lastCbRetType) : et) : lambdaOutET(argsC);
          const outElemCType = ctx._arrIdentToCType(outET);
          ctx._ensureArrayMapMacro(et, outET, etC, outElemCType);
          return `tsc_array_map_${et}_${outET}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'reduce': {
          const initExpr = args[1]?.expr;
          const outET = initExpr ? ctx.cTypeToIdent(ctx.inferType(initExpr)) : et;
          const outCType = initExpr ? ctx.inferType(initExpr) : etC;
          ctx._ensureArrayReduceMacro(et, outET, etC, outCType, false);
          const reduceArgs = cbFnName ? `${cbFnName}${cbExtraArgs ? ', ' + cbExtraArgs : ''}` : argsC;
          return `tsc_array_reduce_${et}_${outET}(${arrObjC}, ${reduceArgs})`;
        }
        case 'reduceRight': {
          const initExpr2 = args[1]?.expr;
          const outET2 = initExpr2 ? ctx.cTypeToIdent(ctx.inferType(initExpr2)) : et;
          const outCType2 = initExpr2 ? ctx.inferType(initExpr2) : etC;
          ctx._ensureArrayReduceMacro(et, outET2, etC, outCType2, true);
          const reduceArgs2 = cbFnName ? `${cbFnName}${cbExtraArgs ? ', ' + cbExtraArgs : ''}` : argsC;
          return `tsc_array_reduce_right_${et}_${outET2}(${arrObjC}, ${reduceArgs2})`;
        }
        case 'every': {
          ctx._ensureArrayEveryMacro(et, etC);
          return `tsc_array_every_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'some': {
          ctx._ensureArraySomeMacro(et, etC);
          return `tsc_array_some_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'find': {
          ctx._ensureArrayFindMacro(et, etC, false);
          return `tsc_array_find_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'findIndex': {
          ctx._ensureArrayFindIndexMacro(et, etC, false);
          return `(int)tsc_array_find_index_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'indexOf': {
          ctx._ensureArrayIndexOfMacro(et, etC, false);
          return `(int)tsc_array_index_of_${et}(${arrObjC}, ${argsC})`;
        }
        case 'includes': {
          ctx._ensureArrayIncludesMacro(et, etC);
          return `tsc_array_includes_${et}(${arrObjC}, ${argsC})`;
        }
        case 'concat': {
          ctx._ensureArrayConcatMacro(et, etC);
          return `tsc_array_concat_${et}(${arrObjC}, ${argsC})`;
        }
        case 'set': {
          ctx._ensureArraySetMacro(et, etC);
          const srcExpr = args[0]?.expr;
          const srcC = srcExpr ? ctx.exprToC(srcExpr, lines, depth) : '';
          const offsetC = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          return `tsc_array_set_${et}(${arrAddrC}, ${srcC}, ${offsetC})`;
        }
        case 'slice': {
          ctx._ensureArraySliceMacro(et, etC);
          const s = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const e = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : `(int32_t)${arrObjC}.length`;
          return `tsc_array_slice_${et}(${arrObjC}, ${s}, ${e})`;
        }
        case 'join': {
          const sep = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT(",")';
          return `tsc_array_join_${et}(${arrObjC}, ${sep})`;
        }
        case 'keys': {
          ctx._ensureArrayKeysMacro(et, etC);
          return `tsc_array_keys_${et}(${arrObjC})`;
        }
        case 'values': {
          ctx._ensureArrayValuesMacro(et, etC);
          return `tsc_array_values_${et}(${arrObjC})`;
        }
        case 'entries': return `tsc_array_entries_${et}(${arrObjC})`;
        case 'flat': {
          ctx._ensureArrayFlatMacro(et, etC);
          return `tsc_array_flat_${et}(${arrObjC})`;
        }
        case 'shift': {
          ctx._ensureArrayShiftMacro(et, etC);
          ctx._lastSuppressConst = true;
          return `tsc_array_shift_${et}(${arrAddrC})`;
        }
        case 'unshift': {
          ctx._ensureArrayUnshiftMacro(et, etC);
          if ((sym?._refBorrowCount || 0) > 0)
            throw ctx.errorCode('E010', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          // #422: unshift grows at the front — non-owning receivers reject.
          _rejectBorrowedGrowth(ctx, baseObject, sym, 'unshift');
          const uv = args[0] ? ctx.exprToC(args[0].expr, [], depth) : '0';
          return `tsc_array_unshift_${et}(${arrAddrC}, ${uv})`;
        }
        case 'splice': {
          ctx._ensureArraySpliceMacro(et, etC);
          if ((sym?._refBorrowCount || 0) > 0)
            throw ctx.errorCode('E010', baseObject, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          // #422: splice-insert grows (delete-only splice does not, but the
          // macro shares the realloc path — one rule for the whole mutator).
          _rejectBorrowedGrowth(ctx, baseObject, sym, 'splice');
          const spStart = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const spDel = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          const spItems = argsForC.slice(2).map((a: { spread?: boolean; expr: Expression }) => a.spread ? `/* ...${ctx.exprToC(a.expr, lines, depth)} */` : ctx.exprToC(a.expr, lines, depth));
          const spArgs = spItems.length > 0 ? `${spStart}, ${spDel}, ${spItems.join(', ')}` : `${spStart}, ${spDel}`;
          return `tsc_array_splice_${et}(${arrAddrC}, ${spArgs})`;
        }
        case 'at': {
          ctx._ensureArrayAtMacro(et, etC);
          const atIdx = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          return `tsc_array_at_${et}(${arrObjC}, ${atIdx})`;
        }
        case 'with': {
          ctx._ensureArrayWithMacro(et, etC);
          const wIdx = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const wVal = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          return `tsc_array_with_${et}(${arrObjC}, ${wIdx}, ${wVal})`;
        }
        case 'lastIndexOf': {
          ctx._ensureArrayIndexOfMacro(et, etC, true);
          return `(int)tsc_array_last_index_of_${et}(${arrObjC}, ${argsC})`;
        }
        case 'findLast': {
          ctx._ensureArrayFindMacro(et, etC, true);
          return `tsc_array_find_last_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'findLastIndex': {
          ctx._ensureArrayFindIndexMacro(et, etC, true);
          return `(int)tsc_array_find_last_index_${et}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'flatMap': {
          let fmOutET = et;
          if (cbFnName && ctx._lastCbRetType) {
            const fmRet = ctx._lastCbRetType;
            fmOutET = fmRet.startsWith('Array_') ? fmRet.slice(6) : ctx.cTypeToIdent(fmRet);
          }
          const fmOutCType = ctx._arrIdentToCType(fmOutET);
          ctx._ensureArrayFlatMapMacro(et, fmOutET, etC, fmOutCType);
          return `tsc_array_flat_map_${et}_${fmOutET}(${arrObjC}, ${cbFnName ?? argsC})`;
        }
        case 'toReversed': {
          ctx._ensureArrayToReversedMacro(et, etC);
          return `tsc_array_to_reversed_${et}(${arrObjC})`;
        }
        case 'toSorted': {
          const tsCmp = args.length ? (cbFnName ?? argsC) : 'NULL';
          return tsCmp === 'NULL' ? `tsc_array_to_sorted_${et}(${arrObjC})` : `tsc_array_to_sorted_${et}(${arrObjC})`;
        }
        case 'toSpliced': {
          ctx._ensureArrayToSplicedMacro(et, etC);
          const tsStart = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const tsDel = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : '0';
          const tsItems = argsForC.slice(2).map((a: { spread?: boolean; expr: Expression }) => a.spread ? `/* ...${ctx.exprToC(a.expr, lines, depth)} */` : ctx.exprToC(a.expr, lines, depth));
          const tsArgs = tsItems.length > 0 ? `${tsStart}, ${tsDel}, ${tsItems.join(', ')}` : `${tsStart}, ${tsDel}`;
          return `tsc_array_to_spliced_${et}(${arrObjC}, ${tsArgs})`;
        }
        case 'clone': {
          // #384 A2: element-wise deep clone — strings retain, user classes
          // re-clone through X_clone (E025 gate), primitives stay a memcpy.
          if (baseObject.kind === 'Ident') {
            return ctx._arrayCloneCall(`Array_${etC}`, arrObjC, callee);
          }
          const arrType = ctx.inferType(baseObject) ?? `Array_${etC}`;
          const tmp = `_tsc_arr_${ctx.tempCount++}`;
          lines.push(`${' '.repeat(ctx.indent * depth)}${arrType} ${tmp} = ${arrObjC};`);
          return ctx._arrayCloneCall(arrType, tmp, callee);
        }
      }
    }

    const baseObjType = ctx.inferType(baseObject);
    const isSliceObj = baseObjType?.startsWith('Slice_') || baseObjType?.startsWith('MutSlice_');
    if (isSliceObj) {
      const isMut = baseObjType.startsWith('MutSlice_');
      const sliceEtC = baseObjType.slice(isMut ? 9 : 6);
      const sliceEt  = ctx.cTypeToIdent(sliceEtC);
      switch (prop) {
        case 'view': {
          const slName = `Slice_${sliceEt}`;
          ctx._ensureSliceStruct(slName, sliceEtC, false);
          let _vs = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const _ve = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : `${objC}.length`;
          if (args[0] && !['Ident','Literal'].includes(args[0].expr.kind)) {
            const vsTmp = `_tsc_vs_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}int32_t ${vsTmp} = ${_vs};`);
            _vs = vsTmp;
          }
          return `(${slName}){ .ptr = ${objC}.ptr + (${_vs}), .length = (size_t)(${_ve}) - (${_vs}) }`;
        }
        case 'viewMut': {
          const msName = `MutSlice_${sliceEt}`;
          ctx._ensureSliceStruct(msName, sliceEtC, true);
          let _ms = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
          const _me = args[1] ? ctx.exprToC(args[1].expr, lines, depth) : `${objC}.length`;
          if (args[0] && !['Ident','Literal'].includes(args[0].expr.kind)) {
            const msTmp = `_tsc_vs_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}int32_t ${msTmp} = ${_ms};`);
            _ms = msTmp;
          }
          return `(${msName}){ .ptr = ${objC}.ptr + (${_ms}), .length = (size_t)(${_me}) - (${_ms}) }`;
        }
      }
    }

    const _isStrPtr = sym?.ctype === 'String *';
    const strObjC = _isStrPtr ? `(*${objC})` : objC;
    const strMethods: Record<string, () => string> = {
      length:     () => `${_isStrPtr ? objC + '->' : objC + '.'}length`,
      slice:      () => { const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)); return `tsc_string_slice(${strObjC}, ${a[0]??0}, ${a[1]??'(int32_t)'+strObjC+'.length'})`; },
      indexOf:      () => `(int)tsc_string_index_of(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      lastIndexOf:  () => `(int)tsc_string_last_index_of(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      at:           () => {
        const idxNode = args[0]?.expr;
        const idxC = ctx.exprToC(idxNode, lines, depth);
        if (!ctx._emittedOptStructs.has('opt_u8')) {
          ctx._emittedOptStructs.add('opt_u8');
        }
        const idxVal = (idxNode?.kind === 'Literal' && idxNode?.litType === 'number') ? parseFloat(idxNode.value) : NaN;
        ctx._lastAtNonNeg = !isNaN(idxVal) && idxVal >= 0;
        return `tsc_string_at(${strObjC}, ${idxC})`;
      },
      includes:   () => `tsc_string_includes(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      startsWith: () => `tsc_string_starts_with(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      endsWith:   () => `tsc_string_ends_with(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      split:      () => { ctx._ensureArrayStruct('Array_string', 'String'); return `tsc_string_split_expr(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`; },
      trim:       () => `tsc_string_trim(${strObjC})`,
      toUpperCase:() => `tsc_string_to_upper(${strObjC})`,
      toLowerCase:() => `tsc_string_to_lower(${strObjC})`,
      replace:    () => { const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)); return `tsc_string_replace(${strObjC}, ${a[0]}, ${a[1]})`; },
      padStart:   () => { const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)); return `tsc_string_pad_start(${strObjC}, ${a[0]}, ${a[1]??'STR_LIT(" ")'})`; },
      padEnd:     () => { const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)); return `tsc_string_pad_end(${strObjC}, ${a[0]}, ${a[1]??'STR_LIT(" ")'})`; },
      repeat:     () => `tsc_string_repeat(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      charAt:     () => `tsc_string_char_at(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      charCodeAt: () => { const idxC = ctx.exprToC(args[0].expr, lines, depth); return `(unsigned)(uint8_t)TSC_STRING_GET_CHAR(${strObjC}, ${idxC})`; },
      concat:     () => `tsc_string_concat(${strObjC}, ${ctx.exprToC(args[0].expr, lines, depth)})`,
      codePoints:  () => `tsc_codepoints(${strObjC})`,
      graphemes:   () => `tsc_graphemes(${strObjC})`,
      replaceAll:  () => { const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)); return `tsc_string_replace_all(${strObjC}, ${a[0]}, ${a[1]})`; },
      substring:   () => {
                     const a = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth));
                     if (a[1] === undefined && baseObject.kind !== 'Ident') {
                       const tmp = `_tsc_str_${ctx.tempCount++}`;
                       lines.push(`${' '.repeat(ctx.indent * depth)}String ${tmp} = ${strObjC};`);
                       return `tsc_string_substring(${tmp}, ${a[0]}, (int32_t)${tmp}.length)`;
                     }
                     return `tsc_string_substring(${strObjC}, ${a[0]}, ${a[1] ?? `(int32_t)${strObjC}.length`})`;
                   },
      trimStart:   () => `tsc_string_trim_start(${strObjC})`,
      trimEnd:     () => `tsc_string_trim_end(${strObjC})`,
      search:      () => {
                     const rArg = args[0]?.expr;
                     const rC = ctx.exprToC(rArg, lines, depth);
                     const rSym = rArg?.kind === 'Ident' ? ctx.lookup(rArg.name) : null;
                      if (rSym?._isRegex && rArg?.kind === 'Ident') return `tsc_regex_search(&${rArg.name}, ${strObjC})`;
                     return `tsc_regex_search(&(TscRegex){0}, ${strObjC})`;
                   },
      match:       () => {
                     const rArg = args[0]?.expr;
                     const rC = ctx.exprToC(rArg, lines, depth);
                     const rSym = rArg?.kind === 'Ident' ? ctx.lookup(rArg.name) : null;
                     ctx._ensureArrayStruct('Array_string', 'String');
                     ctx._ensureOptStruct('opt_Array_string', 'Array_string');
                      if (rSym?._isRegex && rArg?.kind === 'Ident') return `tsc_regex_match(&${rArg.name}, ${strObjC})`;
                     return `tsc_regex_match(&(TscRegex){0}, ${strObjC})`;
                   },
      matchAll:    () => {
                     const rArg = args[0]?.expr;
                     const rSym = rArg?.kind === 'Ident' ? ctx.lookup(rArg.name) : null;
                     ctx._ensureArrayStruct('Array_string', 'String');
                     ctx._ensureArrayStruct('Array_Array_string', 'Array_string');
                      if (rSym?._isRegex && rArg?.kind === 'Ident') return `tsc_regex_match_all(&${rArg.name}, ${strObjC})`;
                     return `tsc_regex_match_all(&(TscRegex){0}, ${strObjC})`;
                   },
    };

    const _smInlineSym = baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name) : null;
    if (_smInlineSym?._isStaticMapInline && prop === 'get') {
      const sym = _smInlineSym;
      if (!sym._getFn) {
        const idx = sym._smIdx;
        const fnName = `_staticmap_${idx}_get`;
        sym._getFn = fnName;
        const entries = sym._entries;
        const n = entries.length;
        const buckets = Math.max(1, n);

        ctx.addTop('typedef struct { bool has_value; int32_t value; } opt_i32;');
        ctx.addTop('');

        const djb2 = (s: string): number => {
          let h = 5381;
          for (let i = 0; i < s.length; i++) {
            h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0;
          }
          return h;
        };

        const bucketMap = new Map();
        for (const e of entries) {
          const b = djb2(e.key) % buckets;
          if (!bucketMap.has(b)) bucketMap.set(b, []);
          bucketMap.get(b).push(e);
        }

        const fnLines: string[] = [];
        fnLines.push(`static opt_i32 ${fnName}(String key) {`);
        fnLines.push(`    uint32_t _h = tsc_djb2(key);`);
        fnLines.push(`    switch (_h % ${buckets}) {`);
        for (const [b, bEntries] of bucketMap) {
          let line = `        case ${b}:`;
          for (const e of bEntries) {
            line += ` if (tsc_string_eq(key, STR_LIT("${escapeCString(e.key)}"))) return (opt_i32){true, ${e.valC}};`;
          }
          line += ' break;';
          fnLines.push(line);
        }
        if (ctx._strictRules?.has('switch-default')) {
          fnLines.push('        default: break;');
        }
        fnLines.push('    }');
        fnLines.push('    return (opt_i32){false, 0};');
        fnLines.push('}');
        for (const l of fnLines) ctx.topLevel.push(l);
        ctx.topLevel.push('');
        ctx._lastSuppressConst = true;
      }
      const keyC = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
      return `${sym._getFn}(${keyC})`;
    }

    // #363: inline StaticMap is an immutable compile-time constant — only
    // .get exists; mutators must fail loudly instead of emitting broken C
    if (_smInlineSym?._isStaticMapInline
        && (prop === 'set' || prop === 'has' || prop === 'delete' || prop === 'clear')) {
      throw ctx.errorCode('E418', null, { detail: `TypeError: StaticMap is a compile-time constant; '.${prop}' is not supported — use HashMap<K, V> for a mutable map` });
    }

    const _smSym = baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name) : null;
    if (_smSym?._isStaticMap) {
      const sfx = _smSym._smSuffix;
      const varName = baseObject.kind === 'Ident' ? baseObject.name : '';
      const smK = _smSym._smKeyType ?? 'int32_t';
      const smV = _smSym._smValType ?? 'int32_t';
      // #352 (W017): a static map entry outlives the ring pool
      if (prop === 'set' && args[1] && ctx._isHeapStringInit(args[1].expr)) {
        ctx._warnTransientStringStore(args[1].expr, `${varName || 'map'}.set`);
      }
      // #363: per-specialization impl is generated into the .c output
      if (prop === 'set') {
        _ensureStaticMapFn(ctx, 'set', sfx, smK, smV);
        return `tsc_staticmap_set_${sfx}(&${varName}, ${argsC})`;
      }
      if (prop === 'get') {
        _ensureStaticMapFn(ctx, 'get', sfx, smK, smV);
        ctx._lastSuppressConst = true;
        return `tsc_staticmap_get_${sfx}(&${varName}, ${argsC})`;
      }
      if (prop === 'has') {
        _ensureStaticMapFn(ctx, 'has', sfx, smK, smV);
        return `tsc_staticmap_has_${sfx}(&${varName}, ${argsC})`;
      }
      if (prop === 'delete') {
        _ensureStaticMapFn(ctx, 'delete', sfx, smK, smV);
        return `tsc_staticmap_delete_${sfx}(&${varName}, ${argsC})`;
      }
      if (prop === 'clear') {
        _ensureStaticMapFn(ctx, 'clear', sfx, smK, smV);
        return `tsc_staticmap_clear_${sfx}(&${varName})`;
      }
    }

    const objType2 = (baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name)?.ctype : null)
      ?? ctx.inferType(baseObject);
    const _mapSfx2 = ctx._mapSuffix(objType2);
    if (_mapSfx2) {
      const mapSuffix = _mapSfx2;
      const mapVarName = baseObject.kind === 'Ident' ? baseObject.name : null;
      if (prop === 'set') {
        // #352 (W017): a map entry outlives the ring pool
        if (args[1] && ctx._isHeapStringInit(args[1].expr)) {
          ctx._warnTransientStringStore(args[1].expr, `${mapVarName || 'map'}.set`);
        }
        if (mapVarName) {
          ctx._mapHasSetCalls.add(mapVarName);
        }
        return `tsc_map_set_${mapSuffix}(&${objC}, ${argsC})`;
      }
      if (prop === 'get' || prop === 'delete') {
        if (mapVarName) {
          const hasSet = ctx._mapHasSetCalls?.has(mapVarName) ?? false;
          ctx._lastOptIsNull = !hasSet;
        }
        if (prop === 'get') {
          const parts = mapSuffix.split('_');
          const vIdent = parts.slice(1).join('_');
          const vCType = ctx._arrIdentToCType(vIdent);
          ctx._ensureOptRefStruct(`opt_ref_${vIdent}`, vCType);
          return `tsc_map_get_ref_${mapSuffix}(&${objC}, ${argsC})`;
        }
        if (prop === 'delete') return `tsc_map_delete_${mapSuffix}(&${objC}, ${argsC})`;
      }
      if (prop === 'has')    return `tsc_map_has_${mapSuffix}(&${objC}, ${argsC})`;
      if (prop === 'clear')  return `tsc_map_clear_${mapSuffix}(&${objC})`;
      if (prop === 'forEach') {
        const cbArg = args[0]?.expr;
        if (!cbArg || cbArg.kind !== 'Arrow') return null;
        const parts = mapSuffix.split('_');
        const kIdent = parts[0];
        const vIdent = parts.slice(1).join('_');
        const kCType = ctx._arrIdentToCType(kIdent);
        const vCType = ctx._arrIdentToCType(vIdent);
        ctx._lambdaParamHint = [vCType, kCType];
        const cbFnName = ctx._extractCallbackFn(args[0], lines, depth);
        ctx._lambdaParamHint = null;
        if (!cbFnName) return null;
        return `tsc_map_for_each_${mapSuffix}(&${objC}, ${cbFnName})`;
      }
      if (prop === 'values') {
        const parts = mapSuffix.split('_');
        const vIdent = parts.slice(1).join('_');
        const vCType = ctx._arrIdentToCType(vIdent);
        ctx._ensureArrayStruct(`Array_${vIdent}`, vCType);
        ctx._lastSuppressConst = true;
        return `tsc_map_values_${mapSuffix}(&${objC})`;
      }
      if (prop === 'keys') {
        ctx._lastSuppressConst = true;
        return `tsc_map_keys_${mapSuffix}(&${objC})`;
      }
      if (prop === 'entries') return `tsc_map_entries_${mapSuffix}(&${objC})`;
    }

    const numMethods: Record<string, () => string> = {
      toFixed: () => {
        const objType = ctx.inferType(baseObject);
        const decBase = resolveDecimalBase(ctx, objType);
        const nArg = args[0]?.expr;
        if (!nArg || nArg.kind !== 'Literal')
          throw ctx.errorCode('E418', null, { detail: '"toFixed()" argument must be a compile-time literal' });
        const n = nArg.value;
        const buf = `_buf_${ctx.tempCount++}`;
        lines.push(`char ${buf}[64];`);
        if (decBase) {
          const scale = decimalScale(decBase)!;
          lines.push(`snprintf(${buf}, sizeof(${buf}), "%.${n}f", (double)(${objC}) / ${scale}.0);`);
        } else {
          if (objType === 'int32_t' || objType === 'int64_t' || objType === 'uint32_t')
            throw ctx.errorCode('E120', null, { detail: '"toFixed()" is only available on f32/f64/decimal' });
          lines.push(`snprintf(${buf}, sizeof(${buf}), "%.${n}f", ${objC});`);
        }
        return `STR_LIT_RUNTIME(${buf})`;
      },
      toPrecision: () => {
        const objType = ctx.inferType(baseObject);
        const decBase = resolveDecimalBase(ctx, objType);
        const nArg = args[0]?.expr;
        if (!nArg || nArg.kind !== 'Literal')
          throw ctx.errorCode('E418', null, { detail: '"toPrecision()" argument must be a compile-time literal' });
        const n = nArg.value;
        const buf = `_buf_${ctx.tempCount++}`;
        lines.push(`char ${buf}[64];`);
        if (decBase) {
          const scale = decimalScale(decBase)!;
          lines.push(`snprintf(${buf}, sizeof(${buf}), "%.*g", ${n}, (double)(${objC}) / ${scale}.0);`);
        } else {
          lines.push(`snprintf(${buf}, sizeof(${buf}), "%.*g", ${n}, ${objC});`);
        }
        return `STR_LIT_RUNTIME(${buf})`;
      },
    };

    const hasOwn = (obj: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(obj, k);
    if (hasOwn(strMethods, prop) && strMethods[prop]) return strMethods[prop]();
    if (hasOwn(numMethods, prop) && numMethods[prop]) return numMethods[prop]();

    if (prop === 'toString') {
      const objType5 = (baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name)?.ctype : null)
                       ?? ctx.inferType(baseObject);
      if (objType5 === 'String') return objC;
      // #460: enum receivers (variable, call result, chain temp) route to the
      // static name/string tables — the scalar `tsc_<X>_to_string` helper
      // does not exist for enums and produced invalid C.
      const _enumStr5 = _enumToStringExpr(ctx, objType5, objC);
      if (_enumStr5) return _enumStr5;
      if (objType5 && !objType5.startsWith('Array_') && !ctx._mapSuffix(objType5) &&
          !objType5.startsWith('opt_') && objType5 !== 'void') {
        const etId5 = ctx.cTypeToIdent(objType5);
        // Runtime ships to_string helpers for the 64-bit widths only
        // (i32/i64/u64/f64/bool/d8–d64); narrower idents and usize route to
        // the closest helper with an explicit cast (`tsc_usize_to_string`
        // does not exist — e.g. `arr.length.toString()`).
        const _tsAlias: Record<string, [string, string]> = {
          usize: ['u64', 'uint64_t'], u8: ['u64', 'uint64_t'], u16: ['u64', 'uint64_t'], u32: ['u64', 'uint64_t'],
          i8: ['i32', 'int32_t'], i16: ['i32', 'int32_t'], f32: ['f64', 'double'], char: ['i32', 'int32_t'],
        };
        const alias5 = _tsAlias[etId5];
        if (alias5) return `tsc_${alias5[0]}_to_string((${alias5[1]})(${objC}))`;
        return `tsc_${etId5}_to_string(${objC})`;
      }
    }

    if (baseObject.kind === 'Ident' && ctx.classes.has(baseObject.name)) {
      const poolDef = ctx.classes.get(baseObject.name);
      if (poolDef?._isPool && prop === 'alloc') {
        throw ctx.errorCode('E416', baseObject, { detail: `PoolClass.alloc() is removed; use "new ${baseObject.name}()" instead` });
      }
    }

    if (prop === 'upgrade' && sym?.isWeak) {
      return `tsc_weak_upgrade(${objC})`;
    }

    if (baseObject.kind === 'Ident' && ctx.classes.has(baseObject.name)) {
      const classDef = ctx.classes.get(baseObject.name);
      const methodInfo = classDef?._methodNames?.get(prop);
      if (methodInfo?.isStatic) {
        ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo.params), lines, depth);
        return `${methodInfo.nameMangled}(${argsC})`;
      }
      if (ctx._platformSkipped?.has(`${baseObject.name}.${prop}`)) {
        const allowed = ctx._platformSkipped.get(`${baseObject.name}.${prop}`)!.join('", "');
        const target = ctx._targetName ?? DEFAULT_TARGET;
        throw ctx.errorCode('E300', null, { detail: `'${baseObject.name}.${prop}' is only available on platform "${allowed}", but current target is "${target}"` });
      }
    }

    const ifaceSym = baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name) : null;
    if (ifaceSym?.ctype && ctx.interfaces.has(ifaceSym.ctype)) {
      // #367: the vtable target is a class method — its value-class params
      // get a callee-side release, so the caller must move-mark/zero them too.
      const ifaceSig = (ctx.interfaces.get(ifaceSym.ctype) ?? [])
        .find((m: { kind: string; name?: string }) => m.kind === 'MethodSig' && m.name === prop) as { params?: { name: string; typeAnn?: TypeAnn | null }[] } | undefined;
      ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, ifaceSig?.params), lines, depth);
      const ifaceArgsC = argsC ? `, ${argsC}` : '';
      return `${objC}.vtable->${prop}(${objC}.self${ifaceArgsC})`;
    }

    const objType = ctx.inferType(baseObject);
    if (objType?.startsWith('Promise_') && (prop === 'then' || prop === 'catch' || prop === 'finally')) {
      const innerType = objType.slice(8);
      const innerCType = ctx._arrIdentToCType(innerType);
      const I = ' '.repeat(ctx.indent * depth);
      const cbRetType = ctx._lastCbRetType ?? innerCType;
      const cbRetIdent = ctx.cTypeToIdent(cbRetType);
      const resultPromiseType = `Promise_${cbRetIdent}`;

      if (prop === 'then') {
        ctx._emitPromiseTypedef(resultPromiseType, cbRetType);
        const tmpName = `_then_${ctx.tempCount++}`;
        lines.push(`${I}${cbRetType} ${tmpName} = ${cbFnName}(${objC}._result);`);
        ctx.define(tmpName, { ctype: cbRetType, varKind: 'const' });
        return `(${resultPromiseType}){._done = true, ._result = ${tmpName}, ._ok = true}`;
      }
      if (prop === 'catch') {
        ctx._emitPromiseTypedef(resultPromiseType, cbRetType);
        const tmpName = `_catch_${ctx.tempCount++}`;
        lines.push(`${I}${cbRetType} ${tmpName} = ${objC}._ok ? ${objC}._result : ${cbFnName}(${objC}._error);`);
        ctx.define(tmpName, { ctype: cbRetType, varKind: 'const' });
        return `(${resultPromiseType}){._done = true, ._result = ${tmpName}, ._ok = true}`;
      }
      if (prop === 'finally') {
        ctx._emitPromiseTypedef(objType, innerCType);
        lines.push(`${I}${cbFnName}();`);
        return objC;
      }
    }

    const classSym = baseObject.kind === 'Ident' ? ctx.lookup(baseObject.name) : null;
    // #385: a move method consumes its receiver by value, so the receiver
    // must be a whole owned binding. A field or element receiver
    // (`box.item.m()`, `xs[0].m()`) would move the payload out of a place
    // its owner still releases — reject up front instead of letting the
    // blind fallback emit invalid C. Always on for move methods (unlike
    // _checkMoveOutOfOwner, which skips trivially-copyable classes).
    if (baseObject.kind === 'Member' || baseObject.kind === 'Index') {
      let recvType: string | null | undefined = null;
      if (baseObject.kind === 'Index') {
        const arrT = ctx.inferType(baseObject.object as never);
        recvType = typeof arrT === 'string' && arrT.startsWith('Array_') ? arrT.slice(6) : null;
      } else {
        recvType = ctx.inferType(baseObject as never);
      }
      const recvCls = recvType ? ctx.classes.get(recvType) : null;
      if (recvCls?._userClass && recvCls._methodNames?.get(prop)?.isMoveMethod) {
        if (baseObject.kind === 'Index') {
          throw ctx.errorCode('E009', baseObject);
        }
        const segs: string[] = [];
        let cur: Expression | null | undefined = baseObject;
        while (cur && cur.kind === 'Member') { segs.unshift(String(cur.prop)); cur = cur.object as Expression | null | undefined; }
        const root = cur?.kind === 'Ident' ? cur.name : '<expr>';
        throw ctx.errorCode('E007', baseObject, { field: `${root}.${segs.join('.')}` });
      }
    }
    if (classSym?._isHeap) {
      const poolClassName = classSym.ctype!.replace(/ \*$/, '');
      const poolCls = ctx.classes.get(poolClassName);
      if (poolCls) {
        const methodInfo = poolCls._methodNames?.get(prop);
        if (methodInfo?.isMoveMethod) {
          // #385: unreachable for source classes — decorators reject a move
          // method on a "@heap" class at declaration. Kept as a safety net:
          // a by-value self would free the fields of a struct copy and leave
          // the heap object dangling.
          throw ctx.errorCode('E412', callee, { detail: '"move" method on a "@heap" class is not supported' });
        }
        if (methodInfo?.isExplicitMut && classSym.varKind === 'const') {
          throw ctx.errorCode('E013');
        }
        // #382 Ф4: an async method compiles to a state machine, not a C
        // function — calling it without await has no valid C form.
        if (methodInfo?.isAsync) {
          throw ctx.errorCode('E415', callee, { detail: `TypeError: async method '${poolClassName}.${prop}' must be awaited — 'await obj.${prop}()'; calling an async method without await is not supported` });
        }
        if (methodInfo) {
          ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo.params), lines, depth);
          return `${poolClassName}_${prop}(${objC}${argsC ? ', ' + argsC : ''})`;
        }
      }
    }
    // #399 stage 1: pool refs are P* — receiver is the pointer itself
    if (classSym?.ctype?.endsWith(' *') && ctx.classes.get(classSym.ctype.slice(0, -2))?._isPool) {
      const poolClassName = classSym.ctype.slice(0, -2);
      const poolCls = ctx.classes.get(poolClassName);
      if (poolCls) {
        const methodInfo = poolCls._methodNames?.get(prop);
        if (methodInfo?.isMoveMethod) {
          // #385: a pool receiver is a borrowed reference into a pool
          // slot — consuming it by value would free the fields of a copy
          // and leave the slot dangling.
          throw ctx.errorCode('E016', callee, { borrow_type: 'Ref<T>', name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
        }
        if (methodInfo?.isExplicitMut && classSym.varKind === 'const') {
          throw ctx.errorCode('E013');
        }
        // #382 Ф4: async method — state machine, not a C function (see above)
        if (methodInfo?.isAsync) {
          throw ctx.errorCode('E415', callee, { detail: `TypeError: async method '${poolClassName}.${prop}' must be awaited — 'await obj.${prop}()'; calling an async method without await is not supported` });
        }
        if (methodInfo) {
          ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo.params), lines, depth);
          return `${poolClassName}_${prop}(${objC}${argsC ? ', ' + argsC : ''})`;
        }
      }
    }
    // #414: Arc<T> Ident receiver — `let a: Arc<T> = new T()` keeps the handle
    // `T *` as the binding's C type (the same shape pool refs use above), so
    // the call goes through the pointer: X_m(a), no `&`. The value branch
    // below expects the bare class name in classSym.ctype and the #410
    // !classSym branch never sees an Ident, so without this branch the call
    // fell to the blind dot fallback (a.m() — invalid C). A move method is
    // rejected with E016: the handle is a borrowed shared reference, and
    // consuming it by value would break the refcount contract (#385 — same
    // rationale as pool refs above). Weak<T> stays out: Weak-only classes
    // are not arc-marked (_isArcPtrType contract), weak access goes through
    // the upgrade protocol instead.
    const _arcIdentCls = _isArcPtrType(ctx, classSym?.ctype);
    if (_arcIdentCls) {
      const arcCls = ctx.classes.get(_arcIdentCls);
      const methodInfo = arcCls?._methodNames?.get(prop);
      if (methodInfo?.isMoveMethod) {
        throw ctx.errorCode('E016', callee, { borrow_type: 'Arc<T>', name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
      }
      if (methodInfo?.isExplicitMut && classSym?.varKind === 'const') {
        throw ctx.errorCode('E013');
      }
      // #382 Ф4: async method — state machine, not a C function (see above)
      if (methodInfo?.isAsync) {
        throw ctx.errorCode('E415', callee, { detail: `TypeError: async method '${_arcIdentCls}.${prop}' must be awaited — 'await obj.${prop}()'; calling an async method without await is not supported` });
      }
      if (methodInfo) {
        ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo.params), lines, depth);
        return `${_arcIdentCls}_${prop}(${objC}${argsC ? ', ' + argsC : ''})`;
      }
      // A user-written clone() is a regular methodInfo above (borrowing
      // self, handle passed through); the derived .clone() (no user method)
      // falls through to the #387 p2 Arc branch below via inferType.
    }
    if (classSym?.ctype && ctx.classes.has(classSym.ctype)) {
      const classDef2 = ctx.classes.get(classSym.ctype);
      const methodInfo2 = classDef2?._methodNames?.get(prop);
      if (methodInfo2?.isMoveMethod) {
        if (classSym.varKind === 'const') {
          // W008 parity with owned args: strict mode downgrades the E003 to
          // a warning and lets the zero-out below handle the slot.
          if (ctx._strictRules?.size) {
            ctx.warnCode('W008', baseObject.kind === 'Ident' ? baseObject : null, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          } else {
            throw ctx.errorCode('E003', null, { name: baseObject.kind === 'Ident' ? baseObject.name : '?' });
          }
        }
        ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo2.params), lines, depth);
        // #385: the receiver is an owned value passed by value — mark it
        // moved (E002 on reuse) and zero the caller's slot.
        _markMoveMethodReceiver(ctx, baseObject, lines, depth, classSym.ctype!);
        return `${methodInfo2.nameMangled}(${objC}${argsC ? ', ' + argsC : ''})`;
      }
      if (methodInfo2?.isExplicitMut && classSym.varKind === 'const') {
        throw ctx.errorCode('E013');
      }
      // #382 Ф4: async method — state machine, not a C function (see above)
      if (methodInfo2?.isAsync) {
        throw ctx.errorCode('E415', callee, { detail: `TypeError: async method '${classSym.ctype}.${prop}' must be awaited — 'await obj.${prop}()'; calling an async method without await is not supported` });
      }
      if (methodInfo2) {
        ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, methodInfo2.params), lines, depth);
        return `${classSym.ctype}_${prop}(&${objC}${argsC ? ', ' + argsC : ''})`;
      }
      // #384 A2: derived clone — "implements Clone" without a user clone().
      // A hand-written clone() is a regular methodInfo2 above (borrowing
      // self); without the gate this would fall into the blind fallback
      // below and emit a call to an undeclared X_clone.
      if (prop === 'clone' && args.length === 0) {
        if (!ctx._classCloneable(classSym.ctype)) {
          throw ctx.errorCode('E025', callee, { name: classSym.ctype });
        }
        ctx._ensureClassClone(classSym.ctype, callee);
        return `${classSym.ctype}_clone(&${objC})`;
      }
    }

    // #384 A2: clone on non-Ident receivers — string values (retain) and
    // user-class field/element receivers such as `this.inner.clone()`: the
    // documented E007 escape. Only .clone() is routed here; other methods on
    // member receivers remain unsupported (the blind fallback emits invalid C
    // for them). Array member receivers never reach this point — the
    // isArrayObj switch above handles them by inferred type.
    if (prop === 'clone' && args.length === 0) {
      const cloneType = ctx.inferType(baseObject);
      if (cloneType === 'String') {
        return `tsc_string_clone(${objC})`;
      }
      // #387: @heap receivers — X_clone takes the pointer itself (no &) and
      // returns a fresh tsc_malloc block; the result keeps the `X *` type.
      if (cloneType && cloneType.endsWith(' *') && ctx.classes.get(cloneType.slice(0, -2))?._isHeap) {
        const innerName = cloneType.slice(0, -2);
        if (!ctx._classCloneable(innerName)) {
          throw ctx.errorCode('E025', callee, { name: innerName });
        }
        ctx._ensureClassClone(innerName, callee);
        return `${innerName}_clone(${objC})`;
      }
      // #387 p2: Arc<T> receivers — X_clone deep-copies the payload into a
      // fresh tsc_arc_alloc block (an independent Arc, refcount = 1); the
      // call goes through the pointer, no &.
      if (cloneType && cloneType.endsWith(' *') && ctx._arcClasses?.get(cloneType.slice(0, -2))?.arc) {
        const innerName = cloneType.slice(0, -2);
        if (!ctx._classCloneable(innerName)) {
          throw ctx.errorCode('E025', callee, { name: innerName });
        }
        ctx._ensureClassClone(innerName, callee);
        return `${innerName}_clone(${objC})`;
      }
      if (cloneType && ctx.classes.has(cloneType) && ctx.classes.get(cloneType)?._userClass) {
        if (!ctx._classCloneable(cloneType)) {
          throw ctx.errorCode('E025', callee, { name: cloneType });
        }
        ctx._ensureClassClone(cloneType, callee);
        return `${cloneType}_clone(&${objC})`;
      }
    }

    // #410: Index/Member receivers — classSym resolves Ident names only, so a
    // method on an array element (`kids[0].m()`) or a nested field
    // (`h.node.m()`) fell through to the blind dot fallback and emitted
    // dot-on-pointer C ("request for member ... in something not a structure
    // or union"). Resolve the class from the receiver's C type instead: heap
    // and Arc elements/fields are `X *` (call through the pointer), value-class
    // elements are `X` (take the address, like the Ident path). explicitMut/E013
    // stays Ident-scoped — it needs the binding's varKind, which an element or
    // field does not have; that gate is a separate decision, not a regression.
    if (!classSym) {
      let recvCType: string | null = null;
      if (baseObject.kind === 'Index') {
        const arrT = ctx.inferType(baseObject.object as never);
        if (typeof arrT === 'string' && arrT.startsWith('Array_')) {
          recvCType = ctx._arrIdentToCType(arrT.slice(6));
        }
      } else {
        const t = ctx.inferType(baseObject);
        if (typeof t === 'string' && !t.startsWith('Array_')) recvCType = t;
      }
      if (recvCType) {
        const isPtr = recvCType.endsWith(' *');
        const clsName = isPtr ? recvCType.slice(0, -2) : recvCType;
        const clsDef = ctx.classes.get(clsName);
        const mi = clsDef?._userClass ? clsDef._methodNames?.get(prop) : null;
        if (mi) {
          if (mi.isMoveMethod) {
            // #385/#410: a move method consumes its receiver — a field or
            // element is not a whole owned binding. The Ident-adjacent guard
            // above misses Arc elements (its Index lookup uses the bare
            // array ident, not the Arc one), so re-check here; the message
            // mirrors that guard.
            if (baseObject.kind === 'Index') throw ctx.errorCode('E009', baseObject);
            const segs: string[] = [];
            let cur: Expression | null | undefined = baseObject;
            while (cur && cur.kind === 'Member') { segs.unshift(String(cur.prop)); cur = cur.object as Expression | null | undefined; }
            const root = cur?.kind === 'Ident' ? cur.name : '<expr>';
            throw ctx.errorCode('E007', baseObject, { field: `${root}.${segs.join('.')}` });
          }
          if (mi.isAsync) {
            throw ctx.errorCode('E415', callee, { detail: `TypeError: async method '${clsName}.${prop}' must be awaited — 'await obj.${prop}()'; calling an async method without await is not supported` });
          }
          ctx._moveMarkOwnedArgs(args, _resolveMarkableParams(ctx, mi.params), lines, depth);
          return isPtr
            ? `${clsName}_${prop}(${objC}${argsC ? ', ' + argsC : ''})`
            : `${clsName}_${prop}(&${objC}${argsC ? ', ' + argsC : ''})`;
        }
      }
    }

    if (ctx._extensions) {
      const objType = ctx.inferType(baseObject);
      if (objType) {
        const typeIdent = ctx.cTypeToIdent(objType);
        const extKey = `${typeIdent}.${prop}`;
        const ext = ctx._extensions.get(extKey);
        if (ext) {
          return `${ext.cFuncName}(${objC}${argsC ? ', ' + argsC : ''})`;
        }
      }
    }

    if (classSym?.ctype && ctx.classes.has(classSym.ctype)) {
      if (ctx._platformSkipped?.has(`${classSym.ctype}.${prop}`)) {
        const allowed = ctx._platformSkipped.get(`${classSym.ctype}.${prop}`)!.join('", "');
        const target = ctx._targetName ?? DEFAULT_TARGET;
        throw ctx.errorCode('E300', null, { detail: `'${classSym.ctype}.${prop}' is only available on platform "${allowed}", but current target is "${target}"` });
      }
      return `${classSym.ctype}_${prop}(&${objC}${argsC ? ', ' + argsC : ''})`;
    }
    return `${objC}.${prop}(${argsC})`;
}

// #366/#367: move-marking for owned value-class call arguments, mirroring the
// plain-function call site (call-dispatch.ts): E002 on re-use, E003 on a
// const source (strict: W008 + zeroing), zero the C-side source after the
// call so the caller's cleanup and the callee's param release do not both
// free the same payload. Driven by the callee's resolved C param types —
// borrows (Ref<T>/Mut<T>/Arc<T>, `X *`) and @heap pointers are skipped, and
// synthesized shape classes (_userClass === false) never take a callee-side
// release, so they are never marked here either.
export function _moveMarkOwnedArgs(ctx: CodeGenContext, args: Argument[], paramTypes: (string | null | undefined)[], lines: string[], depth: number) {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const pt = paramTypes[i];
      if (!pt || a.spread) continue;
      if (pt.endsWith(' *') || pt === 'void *') continue;
      // #394 Ф2: by-value Array_ params take ownership too (the callee's
      // param release is now unconditional) — same marks as value classes.
      if (!ctx.classes.get(pt)?._userClass && !(pt.startsWith('Array_') && !pt.endsWith(' *'))) continue;
      // #384: the callee takes ownership of this by-value param, but the
      // argument is a field/element, not a whole binding — the shallow copy
      // would be released by the callee while the owner still frees the
      // original. Reject instead of emitting a double release.
      if (a.expr.kind !== 'Ident') {
        ctx._checkMoveOutOfOwner(a.expr);
        continue;
      }
      const sym = ctx.lookup(a.expr.name);
      if (!sym) continue;
      if (sym.isRefParam) {
        throw ctx.errorCode('E016', a.expr, { borrow_type: 'Ref<T>', name: a.expr.name });
      }
      if (sym.isMutParam) {
        throw ctx.errorCode('E016', a.expr, { borrow_type: 'Mut<T>', name: a.expr.name });
      }
      if (sym.isArc) {
        throw ctx.errorCode('E016', a.expr, { borrow_type: 'Arc<T>', name: a.expr.name });
      }
      if (sym.varKind === 'const') {
        if (ctx._strictRules?.size) {
          ctx.warnCode('W008', a.expr, { name: a.expr.name });
        } else {
          throw ctx.errorCode('E003', a.expr);
        }
      }
      if (sym._moved) {
        throw ctx.errorCode('E002', a.expr, { name: a.expr.name });
      }
      sym._moved = true;
      sym._movedLine = a.expr.line;
      sym._movedSourceNode = a.expr;
      if (sym.varKind === 'let' || sym._isFnParam
        || (sym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, pt))) {
        if (!ctx._postStmtCleanups) ctx._postStmtCleanups = [];
        const I = ' '.repeat(ctx.indent * depth);
        ctx._postStmtCleanups.push(`${I}${a.expr.name} = (${pt}){0};`);
      }
    }
}

// Resolve a callee's AST params into C types for _moveMarkOwnedArgs; `this`
// params (methods) and params without an annotation yield null (never marked).
export function _resolveMarkableParams(ctx: CodeGenContext, params: { name: string; typeAnn?: TypeAnn | null }[] | null | undefined): (string | null)[] {
    return (params ?? []).map((p) => (p.name === 'this' || !p.typeAnn) ? null : ctx.resolveType(p.typeAnn));
}

// #455: an Arc<T> parameter takes an Arc handle only — a Ref/Mut borrow or a
// plain owned value passed where the handle is expected emits a value into a
// pointer parameter (invalid C: `toShared_arc_Box(u)`), so reject at the call
// site with E015. Shared by the plain-function (call-dispatch.ts) and method
// (methodCall) call paths; pointer-ish ctypes (@heap/pool handles) keep their
// pre-existing permissive path.
export function _checkArcParamArg(ctx: CodeGenContext, param: { name?: string; typeAnn?: TypeAnn | null } | null | undefined, a: Argument) {
    if (!param || param.name === 'this' || param.typeAnn?.kind !== 'TypeRef' || param.typeAnn.name !== 'Arc') return;
    if (a.spread || a.expr?.kind !== 'Ident') return;
    const s = ctx.lookup(a.expr.name);
    if (!s) return;
    if (s.isRefParam) {
      throw ctx.errorCode('E015', a.expr, { name: a.expr.name, detail: `cannot pass Ref<T> '${a.expr.name}' as Arc<T> — incompatible borrow types` });
    }
    if (s.isMutParam) {
      throw ctx.errorCode('E015', a.expr, { name: a.expr.name, detail: `cannot pass Mut<T> '${a.expr.name}' as Arc<T> — mutable borrow cannot become shared reference` });
    }
    if (!s.isArc && !s.ctype?.endsWith(' *')) {
      throw ctx.errorCode('E015', a.expr, { name: a.expr.name, detail: `cannot pass '${a.expr.name}' as Arc<T> — '${a.expr.name}' is a plain owned value, not an Arc<T>` });
    }
}

// #389: resolve the dispatched method's param C types for the arg emitter —
// literals passed to `o.fill([1,2,3])` need `fill(a: i32[])`'s Array_i32 as
// _expectedType, or they fall back to the default number type (invalid C).
// Lookup order mirrors the dispatch branches of methodCall: static/pool
// classes named by the ident itself, interface receivers, then instance
// methods on @heap/@pool `X *` and plain class symbols.
function _methodAstParams(ctx: CodeGenContext, baseObject: Expression, sym: SymbolInfo | null, prop: string): { name: string; typeAnn?: TypeAnn | null }[] | null {
    if (baseObject.kind === 'Ident' && ctx.classes.has(baseObject.name)) {
        const mi = ctx.classes.get(baseObject.name)?._methodNames?.get(prop);
        if (mi) return mi.params ?? null;
    }
    if (sym?.ctype && ctx.interfaces.has(sym.ctype)) {
        const sig = (ctx.interfaces.get(sym.ctype) ?? [])
          .find((m: { kind: string; name?: string }) => m.kind === 'MethodSig' && m.name === prop) as { params?: { name: string; typeAnn?: TypeAnn | null }[] } | undefined;
        if (sig) return sig.params ?? null;
    }
    let poolName: string | null = null;
    if (sym?._isHeap && sym.ctype) poolName = sym.ctype.replace(/ \*$/, '');
    else if (sym?.ctype?.endsWith(' *') && ctx.classes.has(sym.ctype.slice(0, -2))) poolName = sym.ctype.slice(0, -2);
    else if (sym?.ctype && ctx.classes.has(sym.ctype)) poolName = sym.ctype;
    if (poolName) {
        const mi = ctx.classes.get(poolName)?._methodNames?.get(prop);
        if (mi) return mi.params ?? null;
    }
    return null;
}

function _methodParamTypes(ctx: CodeGenContext, baseObject: Expression, sym: SymbolInfo | null, prop: string): (string | null)[] | null {
    const params = _methodAstParams(ctx, baseObject, sym, prop);
    return params ? _resolveMarkableParams(ctx, params) : null;
}

// #389: per-arg expected types (resolved callee param C types, aligned with
// `args` by index; null = no hint). Lets literals pick up the declared types
// the same way the plain-function call site does (call-dispatch.ts sets
// ctx._expectedType from each param before emitting the arg).
export function argsToC(ctx: CodeGenContext, args: Argument[], lines: string[], depth: number, paramTypes?: (string | null | undefined)[] | null, opts?: { moveResult?: boolean }) {
    const parts: string[] = [];
    const I = ' '.repeat(ctx.indent * depth);
    let _argIdx = 0;
    for (const a of args) {
      if (a.spread) {
        const spreadSym = a.expr?.kind === 'Ident' ? ctx.lookup(a.expr.name) : null;
        if (spreadSym?.isArray && spreadSym.arraySize >= 0) {
          const n = a.expr?.kind === 'Ident' ? a.expr.name : '';
          const useData = spreadSym.ctype?.startsWith('Array_');
          for (let i = 0; i < spreadSym.arraySize; i++)
            parts.push(useData ? `${n}.data[${i}]` : `${n}[${i}]`);
        } else {
          parts.push(`/* ...${ctx.exprToC(a.expr, lines, depth)} */`);
        }
      } else {
        // #389: propagate the callee param type as _expectedType so array
        // literals / number literals type against the declared param, not
        // the default number type (mirror of call-dispatch.ts).
        const _pt = paramTypes?.[_argIdx];
        const _prevET = ctx._expectedType;
        const _decPT = _pt ? resolveDecimalBase(ctx, _pt) : null;
        if (_pt?.startsWith('Array_') || _decPT) ctx._expectedType = _decPT ?? _pt!;
        let c = ctx.exprToC(a.expr, lines, depth);
        ctx._expectedType = _prevET;
        if (ctx._isHeapStringInit(a.expr)) {
          const tmp = `_arg_${ctx.tempCount++}`;
          lines.push(`${I}String ${tmp} = ${c};`);
          // #408: a moving consumer (array push) takes ownership of the
          // fresh temp — the stored element is released by the array's own
          // free macro, so a post-stmt release here would free the data out
          // from under it (the plain-call default stays: caller releases).
          if (!opts?.moveResult) ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
          c = tmp;
        }
        parts.push(c);
      }
      _argIdx++;
    }
    return parts.join(', ');
}

export function _getIfaceParamName(ctx: CodeGenContext, typeAnn: TypeAnn | null | undefined) {
    if (!typeAnn || typeAnn.kind !== 'TypeRef') return null;
    if (ctx.interfaces.has(typeAnn.name)) return typeAnn.name;
    if ((typeAnn.name === 'Mut' || typeAnn.name === 'Ref') && typeAnn.typeArgs?.[0]?.kind === 'TypeRef') {
      const inner = typeAnn.typeArgs[0].name;
      if (ctx.interfaces.has(inner)) return inner;
    }
    return null;
}

export function _extractCallbackFn(ctx: CodeGenContext, arg: Argument, lines: string[], depth: number) {
    const expr = arg.expr ?? arg;
    if (expr.kind === 'Arrow') {
      if (ctx._strictRules?.has('no-closures')) {
        throw ctx.errorCode('E200', expr);
      }
      const closure = ctx.hoistClosure(expr, `_cb_${ctx.closureCount ?? 0}`);
      if (closure) {
        const I = ' '.repeat(ctx.indent * depth);
        for (const pl of closure.preLines ?? []) lines.push(`${I}${pl}`);
        if (closure.retainLines?.length) {
          for (const rl of closure.retainLines) lines.push(`${I}${rl}`);
        }
        const envIdx = ctx.closureCount - 1;
        const envLocal = `_cb_env_${envIdx}`;
        const envGlobal = `_tsc_cb_env_${envIdx}`;
        ctx.addLambda(`static ${closure.envName} *${envGlobal};`);
        // #336: non-escaping fast path — the runtime consumer finishes the
        // callback inside this statement (#337 contract) and the body holds
        // no nested closures (their envs would retain this one past the
        // statement), so the staged env lives on the C stack: a struct
        // local instead of a malloc, and the post-stmt flush runs the
        // destroy directly (unchain outer/String captures — no refcount,
        // no dealloc). Guarded bodies keep the heap shape below.
        if (!_subtreeHasClosure(expr)) {
            lines.push(`${I}${closure.envName} ${envLocal} = (${closure.envName})${closure.envInit};`);
            lines.push(`${I}${envGlobal} = &${envLocal};`);
            ctx._pushPostStmtCleanup(`${I}${closure.destroyFnName}(&${envLocal});`);
        } else {
            lines.push(`${I}${closure.envName} *${envLocal} = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
            lines.push(`${I}*${envLocal} = (${closure.envName})${closure.envInit};`);
            lines.push(`${I}${envGlobal} = ${envLocal};`);
            // #337: every consumer of this staged callback (eager promise
            // resolve, array/map iteration, sync-stub timer fire) finishes the
            // callback WITHIN the current statement — the staged env is dead
            // once the statement completes. Queue its release on the post-stmt
            // flush; indent is baked here because the flush pushes raw lines
            // and the fn-body join adds its own base indent (same shape as
            // the spawn release in call-dispatch).
            ctx._pushPostStmtCleanup(`${I}tsc_env_release(${envGlobal});`);
        }
        const hint = ctx._lambdaParamHint ?? [];
        // #337: a hint-less zero-param callback (promise finally) must get a
        // zero-arg adapter — the old fallback blindly used the forEach
        // single-arg convention (fn(env, _elem) against a 1-arg fn →
        // uncompilable C). Derive the arity from the arrow itself when the
        // hint is not set; a set hint stays authoritative (sort/reduce/then).
        const arrowParams = expr.kind === 'Arrow' ? (expr.params?.length ?? 0) : -1;
        const adapterParams = hint.length > 0
          ? hint.map((ct: string, i: number) => `${ct} _p${i}`).join(', ')
          : (arrowParams === 0 ? 'void' : 'void *_elem');
        const adapterArgs = hint.length > 0
          ? hint.map((_ct: string, i: number) => `_p${i}`).join(', ')
          : (arrowParams === 0 ? '' : '_elem');
        const adapterName = `${closure.closureName}_adapter`;
        ctx.addLambda(`static ${closure.ret} ${adapterName}(${adapterParams}) {`);
        const callArgs = adapterArgs ? `${envGlobal}, ${adapterArgs}` : envGlobal;
        if (closure.ret === 'void') {
          ctx.addLambda(`    ${closure.fnName}(${callArgs});`);
        } else {
          ctx.addLambda(`    return ${closure.fnName}(${callArgs});`);
        }
        ctx.addLambda(`}`);
        ctx.addLambda('');
        ctx._lastCbRetType = closure.ret;
        return adapterName;
      }
      const fnName = ctx.hoistArrow(expr, 'void', '_cb');
      ctx._lastCbRetType = ctx.inferArrowReturn(expr);
      // The hoisted lambda uses the env-forwarding signature; wrap it in a
      // plain-convention adapter for inline calls and C-API callbacks.
      // Mirror hoistArrow's signature: arrow params, completed from hint
      const hint = ctx._lambdaParamHint ?? [];
      const nParams = Math.max((expr.params ?? []).length, hint.length);
      const paramsC = nParams === 0 ? 'void'
        : Array.from({ length: nParams }, (_: unknown, i: number) => {
            const ct = expr.params?.[i]?.typeAnn ? ctx.resolveType(expr.params[i].typeAnn) : (hint[i] ?? 'void *');
            return `${ct} _p${i}`;
          }).join(', ');
      const argsC = Array.from({ length: nParams }, (_: unknown, i: number) => `_p${i}`).join(', ');
      const adapterName = `${fnName}_adapter`;
      ctx.addLambda(`static ${ctx._lastCbRetType} ${adapterName}(${paramsC}) {`);
      if (ctx._lastCbRetType === 'void') {
        ctx.addLambda(`    ${fnName}(((void *)0)${argsC ? ', ' + argsC : ''});`);
      } else {
        ctx.addLambda(`    return ${fnName}(((void *)0)${argsC ? ', ' + argsC : ''});`);
      }
      ctx.addLambda('}');
      ctx.addLambda('');
      return adapterName;
    }
    if (expr.kind === 'Ident') {
      const sym = ctx.lookup(expr.name);
      if (sym?._closureFnName) {
        // Closure variable: call through its value (env-forwarding) inside a
        // plain-convention adapter; the value is staged via a static global
        ctx._lastCbRetType = sym.closureRetType ?? 'void';
        const valGlobal = `_tsc_cb_val_${ctx.tempCount++}`;
        const paramCts: string[] = sym.closureParamTypes ?? [];
        const sigC = ['void *', ...paramCts].join(', ');
        const paramsC2 = paramCts.length > 0
          ? paramCts.map((ct: string, i: number) => `${ct} _p${i}`).join(', ')
          : 'void';
        const argsC2 = paramCts.map((_ct: string, i: number) => `_p${i}`).join(', ');
        ctx.addLambda(`static tsc_closure ${valGlobal};`);
        lines.push(`${' '.repeat(ctx.indent * depth)}${valGlobal} = ${expr.name};`);
        const adapterName2 = `${valGlobal}_adapter`;
        ctx.addLambda(`static ${ctx._lastCbRetType} ${adapterName2}(${paramsC2}) {`);
        const callC = `((${ctx._lastCbRetType} (*)(${sigC}))${valGlobal}.fn)(${valGlobal}.env${argsC2 ? ', ' + argsC2 : ''})`;
        if (ctx._lastCbRetType === 'void') {
          ctx.addLambda(`    ${callC};`);
        } else {
          ctx.addLambda(`    return ${callC};`);
        }
        ctx.addLambda('}');
        ctx.addLambda('');
        return adapterName2;
      }
      if (sym?.funcName) { ctx._lastCbRetType = sym.ctype!; return sym.funcName; }
    }

    return null;
}

export function _ensureImplicitVtable(ctx: CodeGenContext, className: string, ifaceName: string) {
    const key = `${className}_${ifaceName}`;
    if (ctx._emittedImplicitVtables.has(key)) return;
    ctx._emittedImplicitVtables.add(key);

    const ifaceDef = ctx.interfaces.get(ifaceName);
    if (!ifaceDef) return;
    const ifaceMethods = ifaceDef.filter((m: { kind: string }) => m.kind === 'MethodSig');
    const classDef = ctx.classes.get(className);
    for (const im of ifaceMethods) {
      const methodExists = classDef?.methods?.some((mm) => mm.name === im.name);
      if (!methodExists) {
        throw ctx.errorCode('E118', null, { detail: `class '${className}' does not implement interface '${ifaceName}': missing method '${im.name}'` });
      }
    }
    const vtableName = `_${className}_${ifaceName}_vtable`;

    const entries = ifaceMethods.map((m) => {
      const retType = ('returnType' in m && m.returnType) ? ctx.resolveType(m.returnType) : 'void';
      return `    .${m.name} = (${retType} (*)(void *))${className}_${m.name}`;
    });
    ctx.topLevel.push(
      `static const ${ifaceName}_vtable ${vtableName} = {`,
      ...entries.map((e: string) => e + ','),
      `};`,
      ``
    );
}
