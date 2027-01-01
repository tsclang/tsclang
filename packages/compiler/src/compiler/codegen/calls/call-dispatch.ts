import type { CodeGenContext } from '../../codegen.js';
import { DEFAULT_TARGET } from '@tsclang/shared';
import type { Expression, Call, Argument, SymbolInfo, Param, TypeRef } from '@tsclang/ast';
import { isDecimal, resolveDecimalBase } from '../types/decimal.js';
import { escapeCString } from '../expr/literals.js';
import { _moveZeroableC } from '../stmt/vardecl.js';
import { _checkArcParamArg } from './method-dispatch.js';
import { _promiseCtorInfo, _subtreeHasClosure } from '../misc/emit-helpers.js';
import { heapArrayLitStore } from '../misc/arrays.js';

// True when the expression contains a Call anywhere — such a callee has side
// effects (e.g. a factory allocating a closure env) and must be evaluated once.
function _containsCall(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(_containsCall);
  const n = node as Record<string, unknown>;
  if (n.kind === 'Call') return true;
  for (const k of Object.keys(n)) {
    if (k === 'kind') continue;
    const c = n[k];
    if (c && typeof c === 'object' && _containsCall(c)) return true;
  }
  return false;
}

export function callToC(ctx: CodeGenContext, node: Call, lines: string[], depth: number): string {
    const { callee, args } = node;

    // #398 Ф3/2: settle-call interception — while a Promise executor body is
    // emitted inline, a direct `resolve(v)` / `reject(e)` becomes a ready-struct
    // assignment into the target (field name or `self->name`). The escape
    // analysis in _promiseExecutorInfo guarantees these Idents are only
    // reachable as whole-statement callees, so this fires exactly there.
    // _expectedType gives the argument its contextual cast ((int32_t)42).
    const et = ctx._executorTarget;
    if (et && callee.kind === 'Ident' && (callee.name === et.resolveParam || callee.name === et.rejectParam)) {
      const prevExp = ctx._expectedType;
      ctx._expectedType = callee.name === et.resolveParam ? et.inner : et.errCType;
      const argC = node.args?.[0]?.expr ? ctx.exprToC(node.args[0].expr, lines, depth) : '0';
      ctx._expectedType = prevExp;
      if (callee.name === et.resolveParam) {
        return `${et.target} = (${et.promiseType}){ ._done = true, ._result = ${argC}, ._ok = true }`;
      }
      return `${et.target} = (${et.promiseType}){ ._done = true, ._ok = false, ._error = ${argC} }`;
    }

    // #398 Ф2 guard: an async fn has no plain C symbol — its body compiles
    // to <name>_state + <name>_poll. A call may only be emitted as an await
    // target or as a stored-decl inside an async fn (deferred registry);
    // anything else used to emit an undeclared function reference (implicit
    // declaration in gcc). Reject instead. _asyncFuncNames is the pre-scan
    // twin of _asyncFuncs: Phase A.0 funcRef VarDecls run before function
    // emission, when _asyncFuncs is still empty.
    if (callee.kind === 'Ident' &&
        (ctx._asyncFuncs?.has(callee.name) || ctx._asyncFuncNames?.has(callee.name))) {
      throw ctx.errorCode('E415', node, {
        detail: `TypeError: async function '${callee.name}' returns a promise, not a value — use 'await ${callee.name}(...)' or store it inside an async function`,
      });
    }
    // #398 Ф2 guard: .then/.catch/.finally on a stored (lazy) promise — the
    // eager combinators only work on the Promise<T> struct; a deferred call
    // has no runtime value to chain on.
    if (callee.kind === 'Member' && callee.object?.kind === 'Ident' &&
        ['then', 'catch', 'finally'].includes(callee.prop) &&
        ctx._deferredPromises?.has(callee.object.name)) {
      throw ctx.errorCode('E415', node, {
        detail: `TypeError: .${callee.prop} on a stored (lazy) promise is not supported — await it first ('const v = await ${callee.object.name}') or use an eager Promise`,
      });
    }

    // #398 Ф3: eager promise constructors in expression position —
    // `Promise.resolve(v)` / `Promise.reject<T>(e)` are plain struct values.
    // The VarDecl emitter builds the initializer directly (vardecl.ts); this
    // is the expression twin, without which a promoted frame-field assignment
    // emitted the raw text `self->q = Promise.resolve(7)` — invalid C.
    // ctx._expectedType: the assignment target (frame field / annotated decl)
    // wins over re-inference — the scan typed the field before symbols
    // existed and the two must agree.
    if (callee.kind === 'Member' && callee.object?.kind === 'Ident' &&
        callee.object.name === 'Promise' &&
        (callee.prop === 'resolve' || callee.prop === 'reject')) {
      const info = _promiseCtorInfo(ctx, node);
      const target = ctx._expectedType?.startsWith('Promise_') && ctx._expectedType !== info.promiseType
        ? ctx._expectedType : info.promiseType;
      const innerType = ctx._arrIdentToCType(target.slice('Promise_'.length).split('_')[0]);
      ctx._emitPromiseTypedef(target, innerType, info.kind === 'reject' ? info.errCType : undefined);
      const argC = node.args?.[0]?.expr ? ctx.exprToC(node.args[0].expr, lines, depth) : '0';
      if (info.kind === 'resolve') {
        return `(${target}){ ._done = true, ._result = ${argC}, ._ok = true }`;
      }
      return `(${target}){ ._done = true, ._ok = false, ._error = ${argC} }`;
    }

    // Namespace import: Lib.someFunc(...) → desugar to Ident call
    if (callee.kind === 'Member' && callee.object?.kind === 'Ident') {
      const nsSym = ctx.lookup(callee.object.name);
      if (nsSym?._isNamespace) {
        const nsEntry = nsSym._namespaceExports?.[callee.prop];
        if (nsEntry) {
          ctx.define(callee.prop, nsEntry);
          // Re-dispatch as Ident call so mangling and type inference work normally
          const syntheticCall = { ...node, callee: { kind: 'Ident', name: callee.prop } } as Call;
          return ctx.callToC(syntheticCall, lines, depth);
        }
      }
    }

    // Generator .next() call: gen.next() → genFn_next(&gen, ...storedArgs)
    if (callee.kind === 'Member' && callee.prop === 'next') {
      const objName = callee.object?.kind === 'Ident' ? callee.object.name : null;
      const sym = typeof objName === 'string' ? ctx.lookup(objName) : null;
      if (sym?._isGenState) {
        const { gi, callExpr } = ctx._genNextCall(sym, ctx.exprToC(callee.object, lines, depth));
        if (lines !== undefined) {
          const I = ' '.repeat(ctx.indent * depth);
          const rVar = `_r_${(ctx._genResultCount = (ctx._genResultCount || 0) + 1) - 1}`;
          lines.push(`${I}${gi.resultType} ${rVar} = ${callExpr};`);
          ctx.define(rVar, { ctype: gi.resultType, varKind: 'let' });
          return rVar;
        }
        return callExpr;
      }
    }

    // Optional chaining: x?.method() where x is opt_T
    if (callee.kind === 'OptChain') {
      const obj = callee.object;
      const objType = ctx.inferType(obj);
      let objC = ctx.exprToC(obj, lines, depth);
      if (objType?.startsWith('opt_')) {
        const innerIdent = objType.slice(4);
        if (callee.prop === 'toString') {
          const fnName = `tsc_${innerIdent}_to_string`;
          if (!['Ident', 'Literal'].includes(obj.kind)) {
            const tmp = `_tsc_opt_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}${objType} ${tmp} = ${objC};`);
            objC = tmp;
          }
          return `${objC}.has_value ? (opt_string){true, ${fnName}(${objC}.value)} : (opt_string){false, STR_LIT("")}`;
        }
      }
      // Fallback: treat as non-optional
      const objC2 = ctx.exprToC(obj, lines, depth);
      return `${objC2}.${callee.prop}(${ctx.argsToC(args, lines, depth)})`;
    }

    // @platform check: calling a function skipped for current platform
    if (callee.kind === 'Ident' && ctx._platformSkipped?.has(callee.name)) {
      const allowed = ctx._platformSkipped.get(callee.name)!.join('", "');
      const target = ctx._targetName ?? DEFAULT_TARGET;
      throw ctx.errorCode('E300', null, { detail: `'${callee.name}' is only available on platform "${allowed}", but current target is "${target}"` });
    }

    if (callee.kind === 'Ident') {
      const sym = ctx.lookup(callee.name);
      if (sym?._isStackMacro) {
        const strArg = (i: number) => args[i]?.expr?.kind === 'Literal' ? args[i].expr.value : '??';
        if (sym._isStackMacro === 'push') {
          const sName = strArg(0);
          const val = ctx.exprToC(args[1].expr, lines, depth);
          return `(${sName}_stack[${sName}_stack_top++] = (uintptr_t)(${val}))`;
        }
        if (sym._isStackMacro === 'empty') {
          const sName = strArg(0);
          return `(${sName}_stack_top == 0)`;
        }
        if (sym._isStackMacro === 'pop') {
          const sName = strArg(0);
          const tArg = node.typeArgs?.[0];
          const ct = tArg ? ctx.resolveType(tArg) : 'int32_t';
          return `((${ct})${sName}_stack[--${sName}_stack_top])`;
        }
      }
    }

    // super(args) in constructor → initialize base struct
    if (callee.kind === 'Ident' && callee.name === 'super') {
      const selfSym = ctx.lookup('self');
      const cls = selfSym ? ctx.classes.get(selfSym.ctype!) : null;
      const superClass = cls?.superClass;
      if (superClass === 'Error') {
        // super(msg) → self._base.message = msg. #371: the message param is
        // a borrow — mirror the String `=` contract from assign.ts: a
        // borrowed source (Ident/Member/Index/Ternary) is retained into the
        // owned slot; a fresh rvalue (concat/call result) is already owned
        // and moves in without a retain.
        const msgArg = args[0];
        const msgC = msgArg ? ctx.exprToC(msgArg.expr, lines, depth) : 'STR_LIT("")';
        const rhsIsBorrow = ctx._rhsIsBorrow(msgArg?.expr);
        if (rhsIsBorrow) {
          return `(self._base.message = ${msgC}, tsc_string_retain(self._base.message))`;
        }
        return `self._base.message = ${msgC}`;
      } else if (superClass) {
        // super(args) → self._base = BaseClass_new(args)
        const argsC = ctx.argsToC(args, lines, depth);
        return `self._base = ${superClass}_new(${argsC})`;
      }
      throw ctx.errorCode('E416', node, { detail: 'super() can only be called in a class with a superclass' });
    }


    const _r = ctx._dispatchConcurrency(node, lines, depth); if (_r !== null) return _r;
    const _af = ctx._dispatchArrayStatic(node, lines, depth); if (_af !== null) return _af;
    const _os = ctx._dispatchObjectStatic(node, lines, depth); if (_os !== null) return _os;
    const _gb = ctx._dispatchGroupBy(node, lines, depth); if (_gb !== null) return _gb;
    const _r2 = ctx._dispatchBuiltin(node, lines, depth); if (_r2 !== null) return _r2;
    const _r3 = ctx._dispatchStdLib(node, lines, depth); if (_r3 !== null) return _r3;
    const _r4 = ctx._dispatchConversion(node, lines, depth); if (_r4 !== null) return _r4;

    // Check for bare throws calls as arguments (must use ! or ?)
    for (const a of args) {
      ctx._checkNoBareThrows(a.expr ?? a);
    }

    // Hoisting (#295 v2a): forward call to a not-yet-processed top-level
    // function → emit it on demand before resolving the call.
    if (callee.kind === 'Ident' && !ctx.lookup(callee.name)) {
      ctx.tryPullPendingFunc(callee.name);
    }

    // Generic function call: monomorphize
    if (callee.kind === 'Ident' && ctx._genericFuncs?.has(callee.name)) {
      return ctx.callGeneric(callee.name, node.typeArgs ?? [], args, lines, depth);
    }

    // IIFE: (x => expr)(args) — hoist and call directly
    if (callee.kind === 'Arrow') {
      if (ctx._strictRules?.has('no-closures')) {
        throw ctx.errorCode('E200', node);
      }
      const closure = ctx.hoistClosure(callee, `_iife_${ctx.closureCount ?? 0}`);
      if (closure) {
        const I = ' '.repeat(ctx.indent * depth);
        for (const pl of closure.preLines ?? []) lines.push(`${I}${pl}`);
        // #467: retainLines were never emitted at this site — the destroy's
        // outer/String release was unbalanced, so the captured block env was
        // freed INSIDE the statement (the trailing scope cleanup then read
        // freed memory). Emit them like every other staged site; they are a
        // no-op when the closure captures nothing.
        if (closure.retainLines?.length) {
          for (const rl of closure.retainLines) lines.push(`${I}${rl}`);
        }
        const argsC = ctx.argsToC(args, lines, depth);
        // #464: the cast must mirror the hoisted fn's emitted signature —
        // its param C types in order, not the inferred types of the
        // argument expressions (a bare int literal infers as the
        // defaultNumber double while the fn takes int32_t — the UB-cast
        // read garbage). Fallback kept for hoist results without metadata.
        const paramTypes = closure.paramCts ?? args.map((a: { expr: Expression }) => ctx.inferType(a.expr) ?? 'void *');
        const sigArgs = ['void *', ...paramTypes].join(', ');
        const envName = `_iife_env_${ctx.closureCount - 1}`;
        // #336: non-escaping fast path — the IIFE runs inside this
        // statement, and a body without nested closures cannot retain the
        // env past it: the env is a C-stack struct local, the call takes
        // its address, and the post-stmt flush runs the destroy directly.
        // Guarded bodies keep the heap shape below.
        if (!_subtreeHasClosure(callee)) {
          lines.push(`${I}${closure.envName} ${envName} = (${closure.envName})${closure.envInit};`);
          ctx._pushPostStmtCleanup(`${I}${closure.destroyFnName}(&${envName});`);
          return `((${closure.ret} (*)(${sigArgs}))${closure.fnName})(&${envName}${argsC ? ', ' + argsC : ''})`;
        }
        lines.push(`${I}${closure.envName} *${envName} = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
        lines.push(`${I}*${envName} = (${closure.envName})${closure.envInit};`);
        // ARC env: the IIFE consumes its closure within this statement —
        // release the env when the statement completes. #337: WITH the
        // semicolon and baked indent (the bare form produced uncompilable
        // C: the flush pushes raw lines and the fn-body join adds only its
        // base indent) — same shape as the spawn release below.
        ctx._pushPostStmtCleanup(`${I}tsc_env_release(${envName});`);
        return `((${closure.ret} (*)(${sigArgs}))${closure.fnName})(${envName}${argsC ? ', ' + argsC : ''})`;
      }
      const fnName = ctx.hoistArrow(callee, 'void', '_iife');
      const argsC = ctx.argsToC(args, lines, depth);
      return `${fnName}(((void *)0)${argsC ? ', ' + argsC : ''})`;
    }

    // Plain function call — look up mangled name in scope
    let calleeC;
    let sym: SymbolInfo | null = null;
    if (callee.kind === 'Ident') {
      sym = ctx.lookup(callee.name);
      // Overload resolution: if there are multiple overloads, pick by arg count then type
      if (sym?.overloads && sym.overloads.length > 0) {
        const argCount = args.filter((a: { spread?: boolean }) => !a.spread).length;
        // First filter by arg count
        const countMatches = sym.overloads.filter((o: { params: Param[] }) => o.params.filter((p: Param) => !p.rest).length === argCount);
        let match;
        if (countMatches.length === 1) {
          match = countMatches[0];
        } else if (countMatches.length > 1) {
          // Multiple count matches: pick by type
          match = countMatches.find((o: { params: Param[] }) =>
            args.every((a: { expr: Expression }, i: number) => {
              const p = o.params[i];
              if (!p?.typeAnn) return true;
              const expectedCtype = ctx.resolveType(p.typeAnn);
              const actualCtype = ctx.inferType(a.expr);
              return expectedCtype === actualCtype || expectedCtype.includes(actualCtype) || actualCtype.includes(expectedCtype);
            })
          ) ?? countMatches[0];
        } else {
          match = sym.overloads[sym.overloads.length - 1]; // fallback to last
        }
        calleeC = match.funcName;
        // Use matched params for rest/default filling below; retCtype keeps
        // prototype/inference paths on the chosen variant, not the first one
        sym = { ...sym, funcName: calleeC, params: match.params, ...(match.retCtype ? { ctype: match.retCtype } : {}) };
      } else {
        // funcPtr variables hold the name directly; functions use their mangled name
        calleeC = (sym?.funcName && !sym.funcPtr) ? sym.funcName : callee.name;
        // Unknown identifier check: callee not in scope and not a language builtin
        if (!sym && !ctx._languageBuiltins.has(callee.name)) {
          throw ctx.errorCode('E419', null, { detail: `unknown identifier '${callee.name}'` });
        }
        // avr/hal direct calls that return values: set _lastHalRead so stmt.js emits (void)name;
        if (sym?._suppressVoidWarning && sym.ctype !== 'void') ctx._lastHalRead = sym.ctype ?? null;
      }
    } else {
      calleeC = ctx.exprToC(callee, lines, depth);
    }

    // Cycle (#295 v2a): callee's C definition isn't in the output yet (it is
    // an ancestor in the emission stack — mutual recursion). Emit a forward
    // prototype; it lands before this caller's definition. A self-call is
    // exempt: the caller's own definition header already declares the name.
    if (callee.kind === 'Ident' && sym?.funcName && ctx._funcBuildStack.length > 0
        && ctx._inFlightFuncs.has(calleeC) && calleeC !== ctx._funcBuildStack[ctx._funcBuildStack.length - 1]) {
      ctx.ensureFuncPrototype(sym, calleeC);
    }

    // Recursive self-call: direct static call (no function pointer indirection)
    if (sym?._isRecursiveSelf && sym?._closureFnName && callee.kind === 'Ident') {
      const argsC = ctx.argsToC(args, lines, depth);
      ctx._releaseQuarantineBy(callee.name);
      if (sym.isClosure) {
        return `${sym._closureFnName}(env${argsC ? ', ' + argsC : ''})`;
      }
      // Non-capturing recursive lambda: same env-forwarding signature, the
      // lambda's own `_env` parameter is in scope here
      return `${sym._closureFnName}(_env${argsC ? ', ' + argsC : ''})`;
    }

    // tsc_closure call: closure variable or func-ptr variable (not a regular function).
    // Env-forwarding convention: every fn stored in tsc_closure.fn takes
    // `void *env` first — capturing closures get their env, adapters of plain
    // functions and non-capturing lambdas ignore it. A `tsc_closure *`
    // binding (for-of borrow of an array element) dereferences via `->`.
    const _cloSym = (sym?.ctype === 'tsc_closure' || sym?.ctype === 'tsc_closure *') ? sym : null;
    const _cloPtr = _cloSym?.ctype === 'tsc_closure *';
    if (_cloSym && (!_cloSym.funcName || _cloSym.funcPtr) && callee.kind === 'Ident') {
      const argsC = ctx.argsToC(args, lines, depth);
      const paramTypes = _cloSym.closureParamTypes ?? (node.args ?? []).map((a: Argument) => ctx.inferType(a.expr) ?? 'void *');
      // #366: the closure's value-class params get a callee-side release —
      // move-mark/zero owned Ident args at this call site, as for functions.
      ctx._moveMarkOwnedArgs(args, paramTypes, lines, depth);
      const retType = _cloSym.closureRetType ?? ctx.inferType(node) ?? 'void';
      ctx._releaseQuarantineBy(callee.name);
      const sigArgs = paramTypes.length > 0 ? ['void *', ...paramTypes].join(', ') : 'void *';
      const acc = _cloPtr ? '->' : '.';
      const callArgs = argsC ? `${callee.name}${acc}env, ${argsC}` : `${callee.name}${acc}env`;
      return `((${retType} (*)(${sigArgs}))${callee.name}${acc}fn)(${callArgs})`;
    }

    // tsc_closure call from expression (e.g. arr[0](args))
    if (callee.kind !== 'Ident' && !sym?.funcName) {
      const calleeType = ctx.inferType(callee);
      if (calleeType === 'tsc_closure') {
        const argsC = ctx.argsToC(args, lines, depth);
        let paramTypes: string[] | null = null;
        let retType = ctx.inferType(node) ?? 'void';
        if (callee.kind === 'Index' && callee.object.kind === 'Ident') {
          const arrSym = ctx.lookup(callee.object.name);
          if (arrSym?._arrElemClosureParams) paramTypes = arrSym._arrElemClosureParams;
          if (arrSym?._arrElemClosureRet) retType = arrSym._arrElemClosureRet;
        }
        if (!paramTypes) paramTypes = (node.args ?? []).map((a: Argument) => ctx.inferType(a.expr) ?? 'void *');
        // #366: expression callee holding a closure — same move-marking rules.
        ctx._moveMarkOwnedArgs(args, paramTypes, lines, depth);
        const sigArgs = ['void *', ...paramTypes].join(', ');
        // #295: a callee that itself contains a call (e.g. makeAdder(7)) must be
        // evaluated once — inlining calleeC into both `.fn` and `.env` would run
        // it twice (doubling side effects and leaking the extra env).
        let cloRef = calleeC;
        if (_containsCall(callee)) {
          const I = ' '.repeat(ctx.indent * depth);
          const tmp = `_clo_${ctx.tempCount++}`;
          lines.push(`${I}tsc_closure ${tmp} = ${calleeC};`);
          ctx._pushPostStmtCleanup(`${I}tsc_env_release(${tmp}.env);`);
          cloRef = tmp;
        }
        const callArgs = argsC ? `${cloRef}.env, ${argsC}` : `${cloRef}.env`;
        return `((${retType} (*)(${sigArgs}))${cloRef}.fn)(${callArgs})`;
      }
    }

    // Libc variadic call or user Scalar-variadic call: pass args as raw C values
    if (sym?._isLibcVariadic || sym?._isScalarVariadic) {
      const _libcVmap: Record<string, string> = { printf: 'vprintf', fprintf: 'vfprintf', sprintf: 'vsprintf', snprintf: 'vsnprintf', scanf: 'vscanf', sscanf: 'vsscanf', fscanf: 'vfscanf' };
      const _toRawArg = (a: Argument): { isVaList?: boolean; vaListName?: string; raw?: string } => {
        // Spread of a va_list → va_list variable name (for v-variant forwarding)
        if (a.spread) {
          const spreadSym = a.expr?.kind === 'Ident' ? ctx.lookup(a.expr.name) : null;
          if (spreadSym?._isVaList) return { isVaList: true, vaListName: spreadSym._vaListName };
          throw ctx.errorCode('E419', a.expr ?? a, { detail: "spread '...' requires a va_list in variadic function calls" });
        }
        if (a.expr.kind === 'Literal' && a.expr.litType === 'string') {
          // printf-family formats are C format strings: escapeCString
          // re-encodes the decoded value back into C escapes (\n stays \n).
          return { raw: `"${escapeCString(a.expr.value)}"` };
        }
        const ac = ctx.exprToC(a.expr, lines, depth);
        const at = ctx.inferType(a.expr);
        return { raw: at === 'String' ? `${ac}.data` : ac };
      };
      const processed = args.map(_toRawArg);
      const vaListArg = processed.find((p) => p.isVaList);
      if (vaListArg) {
        const vName = _libcVmap[calleeC] ?? ('v' + calleeC);
        const normalParts = processed.filter((p) => !p.isVaList).map((p) => p.raw!);
        normalParts.push(vaListArg.vaListName!);
        return `${vName}(${normalParts.join(', ')})`;
      }
      return `${calleeC}(${processed.map((p) => p.raw!).join(', ')})`;
    }

    // Check for any-typed params: cannot pass typed value as any
    if (sym?.params) {
      for (let i = 0; i < sym.params.length && i < args.length; i++) {
        const p = sym.params[i];
        if (p.typeAnn?.kind === 'TypeRef' && p.typeAnn.name === 'any') {
          const argType = ctx.inferType(args[i].expr);
          if (argType !== 'void *' && argType !== null && argType !== undefined) {
            const tsType = ctx.ctypeToTsName(argType);
            throw ctx.errorCode('E120', null, { detail: `cannot pass ${tsType} as "any": any is opaque across function boundaries` });
          }
        }
      }
    }

    // Check if callee has a rest param — if so, bundle variadic args into a temp array
    const symParams = sym?.params;
    const restIdx = symParams ? symParams.findIndex((p: { rest?: boolean }) => p.rest) : -1;
    if (restIdx >= 0) {
      const restParam = symParams![restIdx];
      let et = 'int32_t';
      if (restParam.typeAnn?.kind === 'TypeArray') et = ctx.resolveType(restParam.typeAnn.element);
      else if (restParam.typeAnn) et = ctx.resolveType(restParam.typeAnn);
      // Normal args before rest
      const normalArgs = args.slice(0, restIdx).map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth));
      // Variadic args from restIdx onward
      const varArgs = args.slice(restIdx);
      const I = ' '.repeat(ctx.indent * depth);
      const restName = `_rest_${ctx.restCount++}`;
      const varArgsC = varArgs.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth)).join(', ');
      lines.push(`${I}${et} ${restName}[] = {${varArgsC}};`);
      const allArgs = [...normalArgs, restName, String(varArgs.length)];
      return `${calleeC}(${allArgs.join(', ')})`;
    }

    // Fill in default params at call site if fewer args are provided (skip if any spread arg)
    const hasSpread = args.some((a: { spread?: boolean }) => a.spread);
    if (!hasSpread && symParams && args.length < symParams.filter((p: { rest?: boolean }) => !p.rest).length) {
      const normalParams = symParams.filter((p: { rest?: boolean }) => !p.rest);
      const filled = normalParams.map((p: { defaultVal?: Expression }, i: number) => {
        if (i < args.length) {
          return ctx.exprToC(args[i].expr, lines, depth);
        }
        if (p.defaultVal) return ctx.exprToC(p.defaultVal, lines, depth);
        return '0'; // fallback (shouldn't happen if type-checked)
      });
      return `${calleeC}(${filled.join(', ')})`;
    }

    // If we have symParams, coerce string literals to enum values for string-literal-union params
    // (only when no spread args — spread needs argsToC expansion)
    const hasSpreadArgs = args.some((a: { spread?: boolean }) => a.spread);
    if (symParams && !hasSpreadArgs) {
      const I = ' '.repeat(ctx.indent * depth);
      const _callMutBorrowedSyms: SymbolInfo[] = [];
      // Pre-pass: detect same variable passed as Mut<T> to multiple params of the same call
      {
        const mutArgNames = new Map();
        for (let i = 0; i < args.length; i++) {
          const p = symParams[i];
          if (p?.typeAnn?.kind === 'TypeRef' && p.typeAnn.name === 'Mut' &&
              args[i].expr.kind === 'Ident') {
            const nm = (args[i].expr as { name: string }).name;
            const innerName = p.typeAnn.typeArgs?.[0]?.name;
            if (!innerName || !ctx.interfaces.has(innerName)) {
              if (mutArgNames.has(nm)) {
                throw ctx.errorCode('E012', args[i].expr, { name: nm });
              }
              mutArgNames.set(nm, i);
            }
          }
        }
      }
      const coercedArgs = args.map((a: Argument, i: number) => {
        const param = symParams[i];
        if (!param) return ctx.exprToC(a.expr, lines, depth);
        if (a.expr.kind === 'Ident') {
          const _argQSym = ctx.lookup(a.expr.name);
          if (_argQSym?._mutQuarantined) {
            throw ctx.errorCode('E011', a.expr, { name: a.expr.name });
          }
        }
        const paramType = param.typeAnn ? ctx.resolveType(param.typeAnn) : null;
        const paramEnumDef = paramType ? ctx.classes.get(paramType) : null;
        if (paramEnumDef?.isStringLiteralUnion && a.expr.kind === 'Literal' && a.expr.litType === 'string') {
          const val = a.expr.value;
          if (!((paramEnumDef.members as string[] | undefined) ?? []).includes(val)) {
            throw ctx.errorCode('E114', null, { value: val as string, type: paramType! });
          }
          return `${paramEnumDef.enumConstPrefix ?? paramType}_${val}`;
        }
        // ObjLit arg to struct param: prefix with (StructType)
        if (paramEnumDef?.isStruct && a.expr.kind === 'ObjLit') {
          const initC = ctx.exprToC(a.expr, lines, depth);
          return `(${paramType})${initC}`;
        }
        // Array struct arg to destructured array param (int32_t *_arr): pass .data
        if (param.destructArr) {
          const argSym = a.expr?.kind === 'Ident' ? ctx.lookup(a.expr.name) : null;
          if (argSym?.ctype?.startsWith('Array_')) {
            return `${ctx.exprToC(a.expr, lines, depth)}.data`;
          }
        }
        // Borrow check: cannot pass const variable as Mut<T> (non-interface only;
        // interface Mut<T> is caught below with a better message)
        if (param.typeAnn?.kind === 'TypeRef' && param.typeAnn.name === 'Mut' &&
            a.expr.kind === 'Ident') {
          const innerCheck = param.typeAnn.typeArgs?.[0]?.name;
          if (!innerCheck || !ctx.interfaces.has(innerCheck)) {
            const argSym = ctx.lookup(a.expr.name);
            if (argSym?.varKind === 'const') {
              throw ctx.errorCode('E013', null, { name: a.expr.name });
            }
          }
        }
        // Interface param (or Mut<Interface>): wrap concrete class arg in fat pointer
        // Also handle `c as Shape` cast — unwrap to the inner ident
        const ifaceName = ctx._getIfaceParamName(param.typeAnn);
        const rawArgExpr = (ifaceName && a.expr.kind === 'Cast' &&
          a.expr.castType?.kind === 'TypeRef' && a.expr.castType.name === ifaceName)
          ? a.expr.expr : a.expr;
        if (ifaceName && ctx.interfaces.has(ifaceName) && rawArgExpr.kind === 'Ident') {
          const a2 = { ...a, expr: rawArgExpr };
          a = a2;
          const argName = (a.expr as { name: string }).name;
          // Check: cannot pass const variable as Mut<Interface>
          if (param.typeAnn?.kind === 'TypeRef' && param.typeAnn.name === 'Mut') {
            const argVarInfo = ctx.lookup(argName);
            if (argVarInfo?.varKind === 'const') {
              const mutIfaceName = param.typeAnn.typeArgs?.[0]?.name ?? ifaceName;
              throw ctx.errorCode('E024', null, { name: argName, iface: mutIfaceName });
            }
          }
          const argSym3 = ctx.lookup(argName);
          const argClass = argSym3?.ctype ? ctx.classes.get(argSym3.ctype) : null;
          if (argClass && argSym3?.ctype && !ctx.interfaces.has(argSym3.ctype)) {
            // Concrete class: wrap in fat pointer
            const className = argSym3.ctype;
            const hasExplicit = argClass.implements_?.some((i: TypeRef | string) => (typeof i === 'string' ? i : i.name) === ifaceName);
            const vtableName = hasExplicit
              ? `${className}_${ifaceName}_vtable`
              : `_${className}_${ifaceName}_vtable`;
            if (!hasExplicit) ctx._ensureImplicitVtable(className, ifaceName);
            const fatName = `_${param.name}_${argName}`;
            // Reuse existing fat-ptr variable if already declared in scope
            if (!ctx.lookup(fatName)) {
              lines.push(`${I}${ifaceName} ${fatName} = { .self = &${argName}, .vtable = &${vtableName} };`);
              ctx.define(fatName, { ctype: ifaceName });
            }
            return fatName;
          }
        }
        // #455: shared Arc<T>-param gate (Ref/Mut/plain owned → E015).
        _checkArcParamArg(ctx, param, a);
        // #443: a T[N] fixed array has no Array_ header — every array
        // parameter shape (by-value Array_T, Ref<T[]>, Mut<T[]>) would emit
        // invalid C (&a → int32_t(*)[3] into an Array_T*, or the decayed
        // element pointer standing in for the whole struct).
        if (a.expr?.kind === 'Ident' && paramType?.replace(/^const /, '').startsWith('Array_')) {
          const _fxSym = ctx.lookup(a.expr.name);
          if (_fxSym?.isFixedArray) {
            throw ctx.errorCode('E428', a.expr, {
              detail: `argument '${a.expr.name}' is a T[N] fixed array — it cannot be passed as ${paramType} (a fixed array has no Array_ header to borrow or copy)`,
            });
          }
        }
        // Ref<T>/Mut<T> param: pass &var (for non-interface inner types)
        if (param.typeAnn?.kind === 'TypeRef' &&
            (param.typeAnn.name === 'Ref' || param.typeAnn.name === 'Mut')) {
          const innerName2 = param.typeAnn.typeArgs?.[0]?.name;
          if (!innerName2 || !ctx.interfaces.has(innerName2)) {
            const argSym2 = a.expr?.kind === 'Ident' ? ctx.lookup(a.expr.name) : null;
            if (argSym2 && a.expr.kind === 'Ident') {
              if (param.typeAnn.name === 'Mut') {
                if (argSym2.isRefParam) {
                  throw ctx.errorCode('E015', a.expr, { name: a.expr.name, detail: `cannot re-borrow Ref<T> '${a.expr.name}' as Mut<T> — immutable borrow cannot become mutable` });
                }
                if (argSym2.isArc) {
                  throw ctx.errorCode('E015', a.expr, { name: a.expr.name, detail: `cannot create mutable borrow of Arc<T> '${a.expr.name}' — Arc does not give exclusive access` });
                }
                // Cannot mutably borrow while an immutable borrow is active
                if ((argSym2._refBorrowCount || 0) > 0) {
                  throw ctx.errorCode('E014', a.expr, { name: a.expr.name });
                }
                // Cannot pass to two *different* Mut<T> borrowers in the same scope
                if (argSym2._mutBorrowedBy && argSym2._mutBorrowedBy !== calleeC) {
                  throw ctx.errorCode('E012', a.expr, { name: a.expr.name });
                }
                argSym2._mutBorrowedBy = calleeC;
                _callMutBorrowedSyms.push(argSym2);
              } else {
                // Ref<T>: mark as immutably borrowed (for future Mut<T> checks)
                ctx._trackRefBorrow(argSym2);
              }
            }
            const argC2 = ctx.exprToC(a.expr, lines, depth);
            if (!argSym2?.isPointer && !argSym2?.ctype?.endsWith('*')) return `&${argC2}`;
            return argC2;
          }
        }
        // tsc_closure param: wrap closure/func arg into tsc_closure
        if (paramType === 'tsc_closure' && a.expr.kind === 'Ident') {
          const argSym = ctx.lookup(a.expr.name);
          if (argSym?.isClosure && argSym._closureEnvName) {
            return `(tsc_closure){.env = ${a.expr.name}_env, .fn = (void*)${argSym._closureFnName}}`;
          }
          if (argSym?.funcPtr && argSym.ctype === 'tsc_closure') {
            return a.expr.name;
          }
          if (argSym?.funcName) {
            return ctx.plainFnToClosure(argSym) ?? `(tsc_closure){.env = NULL, .fn = (void*)${argSym.funcName}}`;
          }
        }
        if (paramType === 'tsc_closure' && a.expr.kind === 'Arrow') {
          if (ctx._strictRules?.has('no-closures')) {
            throw ctx.errorCode('E200', node);
          }
          const closure = ctx.hoistClosure(a.expr, `_cb_${ctx.closureCount ?? 0}`);
          if (closure) {
            for (const pl of closure.preLines ?? []) lines.push(`${' '.repeat(ctx.indent * depth)}${pl}`);
            if (closure.retainLines?.length) {
              const I = ' '.repeat(ctx.indent * depth);
              for (const rl of closure.retainLines) lines.push(`${I}${rl}`);
            }
            lines.push(`${' '.repeat(ctx.indent * depth)}${closure.envName} *_cb_env_${ctx.closureCount - 1} = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
            lines.push(`${' '.repeat(ctx.indent * depth)}*_cb_env_${ctx.closureCount - 1} = (${closure.envName})${closure.envInit};`);
            return `(tsc_closure){.env = _cb_env_${ctx.closureCount - 1}, .fn = (void*)${closure.fnName}}`;
          }
          const lambdaName = ctx.hoistArrow(a.expr, 'void', '_cb');
          return `(tsc_closure){.env = NULL, .fn = (void*)${lambdaName}}`;
        }
        const _prevExpected = ctx._expectedType;
        const _decPT = resolveDecimalBase(ctx, paramType);
        if (paramType?.startsWith('Array_') || _decPT) ctx._expectedType = _decPT ?? paramType;
        const _argC = ctx.exprToC(a.expr, lines, depth);
        ctx._expectedType = _prevExpected;
        if (paramType === 'tsc_unknown') {
          const _argType = ctx.inferType(a.expr);
          if (_argType !== 'tsc_unknown') {
            ctx._ensureUnknownStruct();
            const _packer = ctx._unknownPackerFor(_argType);
            return `${_packer}(${_argC})`;
          }
        }
        // #384: a field/element argument is a shallow copy the callee will
        // release while the owner still frees the original — reject it
        // (same rule as _moveMarkOwnedArgs for methods/closures).
        // #394 Ф2: extended to by-value Array_ params — the callee's param
        // release is now unconditional, so the same double-free hazard applies.
        if (a.expr.kind !== 'Ident' && paramType
          && (ctx.classes.get(paramType)?._userClass
            || (paramType.startsWith('Array_') && !paramType.endsWith(' *')))) {
          ctx._checkMoveOutOfOwner(a.expr);
        }
        // Move semantics: class/array-by-value arg passed to function → mark source as moved
        if (a.expr.kind === 'Ident' && paramType) {
          const _moveClassDef = ctx.classes.get(paramType);
          const _hasFields = !!_moveClassDef?.fields;
          const _isArray = paramType.startsWith('Array_');
          const _isBorrow = param.typeAnn?.kind === 'TypeRef' &&
            (param.typeAnn.name === 'Ref' || param.typeAnn.name === 'Mut' || param.typeAnn.name === 'Arc');
          if ((_hasFields || _isArray) && !_isBorrow) {
            const _moveArgSym = ctx.lookup(a.expr.name);
            if (_moveArgSym) {
              if (_moveArgSym.isRefParam) {
                throw ctx.errorCode('E016', a.expr, { borrow_type: 'Ref<T>', name: a.expr.name });
              }
              if (_moveArgSym.isMutParam) {
                throw ctx.errorCode('E016', a.expr, { borrow_type: 'Mut<T>', name: a.expr.name });
              }
              if (_moveArgSym.isArc) {
                throw ctx.errorCode('E016', a.expr, { borrow_type: 'Arc<T>', name: a.expr.name });
              }
              if (_moveArgSym.varKind === 'const') {
                if (ctx._strictRules?.size) {
                  ctx.warnCode('W008', a.expr, { name: a.expr.name });
                } else {
                  throw ctx.errorCode('E003', a.expr);
                }
              }
              if (_moveArgSym._moved) {
                throw ctx.errorCode('E002', a.expr, { name: a.expr.name });
              }
              _moveArgSym._moved = true;
              _moveArgSym._movedLine = a.expr.line;
              _moveArgSym._movedSourceNode = a.expr;
              // #355 follow-up: the move must zero the C-side source, or the
              // source's own cleanup and the callee's param release both free
              // the same payload. Covers let locals, fn params (owned by the
              // callee once passed), and const under strict (W008 warned above).
              // #394 Ф2: arrays too — the callee's param release is now
              // unconditional, so the caller's slot must not keep the handle.
              if ((_hasFields || _isArray) && (_moveArgSym.varKind === 'let' || _moveArgSym._isFnParam
                || (_moveArgSym.varKind === 'const' && ctx._strictRules?.size && _moveZeroableC(ctx, paramType)))) {
                if (!ctx._postStmtCleanups) ctx._postStmtCleanups = [];
                ctx._postStmtCleanups.push(`${I}${a.expr.name} = (${paramType}){0};`);
              }
            }
          }
        }
        return _argC;
      });
      const result = `${calleeC}(${coercedArgs.join(', ')})`;
      for (const sym of _callMutBorrowedSyms) delete sym._mutBorrowedBy;
      return result;
    }

    const argsC = ctx.argsToC(args, lines, depth);
    return `${calleeC}(${argsC})`;
}

export function _dispatchArrayStatic(ctx: CodeGenContext, node: Call, lines: string[], depth: number) {
    const { callee, args } = node;
    if (callee?.kind !== 'Member') return null;
    if (callee.prop !== 'from' && callee.prop !== 'of') return null;
    const obj = callee.object;
    if (obj?.kind !== 'Ident' || obj.name !== 'Array') return null;

    const typeArg = node.typeArgs?.[0];
    const etCType = typeArg ? ctx.resolveType(typeArg) : (args.length > 0 ? ctx.inferType(args[0].expr) : 'int32_t');
    if (etCType?.startsWith('Array_')) {
      const inner = etCType.slice(6);
      const innerC = ctx._arrIdentToCType(inner);
      ctx._ensureArrayStruct(etCType, innerC);
    }
    const etIdent = ctx.cTypeToIdent(etCType);
    const arrName = `Array_${etIdent}`;
    ctx._ensureArrayStruct(arrName, etCType);
    const I = ' '.repeat(ctx.indent * depth);

    if (callee.prop === 'from') {
      if (args.length < 1) return null;
      const srcExpr = args[0].expr;
      const srcC = ctx.exprToC(srcExpr, lines, depth);
      const srcType = ctx.inferType(srcExpr);
      if (srcType?.startsWith('Array_')) {
        if (srcType === arrName) {
          return `tsc_array_slice_${etIdent}(${srcC}, 0, (int32_t)${srcC}.length)`;
        }
        const srcIdent = srcType.slice(6);
        return `tsc_array_cast_${srcIdent}_${etIdent}(${srcC})`;
      }
      return `tsc_array_slice_${etIdent}(${srcC}, 0, (int32_t)${srcC}.length)`;
    }

    // Array.of
    const itemsC = args.map((a: { expr: Expression }) => ctx.exprToC(a.expr, lines, depth));
    const count = itemsC.length;
    const tmpArr = `_of_${ctx.tempCount++}`;
    const itemTemps: string[] = [];
    for (let i = 0; i < count; i++) {
      const t = `${tmpArr}_${i}`;
      lines.push(`${I}${etCType} ${t} = ${itemsC[i]};`);
      itemTemps.push(t);
    }
    // #394 Ф2: heapify the store — Array.of is an owning constructor, the
    // result handle can reach any death site (tsc_array_free at scope exit,
    // callee param free), and a stack buffer with capacity > 0 broke the
    // "capacity > 0 ⇒ heap data" invariant (_tsc_arr_data_free on stack).
    const ofInit = heapArrayLitStore(ctx, itemTemps, etCType, (l: string) => lines.push(`${I}${l}`), node);
    lines.push(`${I}${arrName} ${tmpArr} = ${ofInit};`);
    return `${tmpArr}`;
}

export function _dispatchObjectStatic(ctx: CodeGenContext, node: Call, lines: string[], depth: number) {
    const { callee, args } = node;
    if (callee?.kind !== 'Member') return null;
    const obj = callee.object;
    if (obj?.kind !== 'Ident' || obj.name !== 'Object') return null;
    const prop = callee.prop;
    if (prop !== 'keys' && prop !== 'values' && prop !== 'entries') return null;
    if (args.length < 1) return null;
    const argExpr = args[0].expr;
    const objType = ctx.inferType(argExpr);
    const cls = objType ? ctx.classes.get(objType) : null;
    if (!cls || !cls.fields || cls.fields.length === 0) return null;
    const fields = cls.fields;
    const I = ' '.repeat(ctx.indent * depth);
    if (prop === 'keys') {
        const argC = ctx.exprToC(argExpr, lines, depth);
        const tmpObj = `_obj_${ctx.tempCount++}`;
        lines.push(`${I}${objType} ${tmpObj} = ${argC};`);
        ctx._ensureArrayStruct('Array_string', 'String');
        // #394 Ф2: heapify the store — Object.keys builds an owning Array_string
        // (STR_LIT keys are immortal, release is a no-op guard), so the result
        // must satisfy "capacity > 0 ⇒ heap data" for its scope free.
        const keysElems = fields.map((f: { name: string }) => `STR_LIT("${f.name}")`);
        const tmpArr = `_keys_${ctx.tempCount++}`;
        const keysInit = heapArrayLitStore(ctx, keysElems, 'String', (l: string) => lines.push(`${I}${l}`), node);
        lines.push(`${I}Array_string ${tmpArr} = ${keysInit};`);
        return `${tmpArr}`;
    }
    const fieldTypes = fields.map((f) => ctx.resolveType(f.typeAnn));
    const firstType = fieldTypes[0];
    const allSame = fieldTypes.every((t: string) => t === firstType);
    if (!allSame) {
      throw ctx.errorCode('E120', node, { detail: 'Object.values/entries requires uniform field types' });
    }
    const etIdent = ctx.cTypeToIdent(firstType);
    const refArrName = `Array_ref_${etIdent}`;
    ctx._ensureRefArrayStruct(refArrName, firstType);
    let srcExpr;
    const srcIsIdent = argExpr.kind === 'Ident';
    if (srcIsIdent) {
      srcExpr = argExpr.name;
      const srcSym = ctx.lookup(argExpr.name);
      if (srcSym) ctx._trackRefBorrow(srcSym);
    } else {
      const argC = ctx.exprToC(argExpr, lines, depth);
      const tmpObj = `_obj_${ctx.tempCount++}`;
      lines.push(`${I}${objType} ${tmpObj} = ${argC};`);
      srcExpr = tmpObj;
    }
    if (prop === 'values') {
      const valsData = fields.map((f: { name: string }) => `&${srcExpr}.${f.name}`).join(', ');
      const tmpArr = `_vals_${ctx.tempCount++}`;
      lines.push(`${I}${firstType} *${tmpArr}_data[] = {${valsData}};`);
      lines.push(`${I}${refArrName} ${tmpArr} = {.data = ${tmpArr}_data, .length = ${fields.length}, .capacity = ${fields.length}};`);
      return `${tmpArr}`;
    }
    const tupleName = `Tuple_string_ref_${etIdent}`;
    const tupleArrName = `Array_${tupleName}`;
    if (!ctx._emittedTuples?.has(tupleName)) {
      if (!ctx._emittedTuples) ctx._emittedTuples = new Set();
      ctx._emittedTuples.add(tupleName);
      ctx.addTop(`typedef struct { String _0; ${firstType} *_1; } ${tupleName};`);
      ctx.addTop('');
      ctx.classes.set(tupleName, { isTuple: true, fields: [
        { name: '_0', label: undefined, ctype: 'String', const: false },
        { name: '_1', label: undefined, ctype: `${firstType} *`, const: false }
      ], readonly: false });
    }
    ctx._ensureArrayStruct(tupleArrName, tupleName);
    const entriesData = fields.map((f: { name: string }) => `{STR_LIT("${f.name}"), &${srcExpr}.${f.name}}`).join(', ');
    const tmpArr = `_entries_${ctx.tempCount++}`;
    lines.push(`${I}${tupleName} ${tmpArr}_data[] = {${entriesData}};`);
    lines.push(`${I}${tupleArrName} ${tmpArr} = {.data = ${tmpArr}_data, .length = ${fields.length}, .capacity = ${fields.length}};`);
    return `${tmpArr}`;
}

export function _dispatchGroupBy(ctx: CodeGenContext, node: Call, lines: string[], depth: number) {
    const { callee, args } = node;
    if (callee?.kind !== 'Member') return null;
    if (callee.prop !== 'groupBy') return null;
    const obj = callee.object;
    if (obj?.kind !== 'Ident') return null;
    if (obj.name !== 'Map' && obj.name !== 'Object') return null;
    if (args.length < 2) return null;
    if (ctx._cap('allocator') !== 'heap') {
      throw ctx.errorCode('E300', node, { detail: `'${obj.name}.groupBy()' is not available on embedded targets` });
    }
    const arrExpr = args[0].expr;
    const arrType = ctx.inferType(arrExpr);
    if (!arrType?.startsWith('Array_')) return null;
    const etIdent = arrType.slice(6);
    const etCType = ctx._arrIdentToCType(etIdent);
    const arrName = `Array_${etIdent}`;
    ctx._ensureArrayStruct(arrName, etCType);
    const keyFnArg = args[1];
    ctx._lambdaParamHint = etCType === 'String' ? ['String *'] : [etCType];
    const cbFnName = ctx._extractCallbackFn(keyFnArg, lines, depth);
    ctx._lambdaParamHint = null;
    if (!cbFnName) return null;
    ctx._ensureGroupByMapStruct(etIdent, etCType);
    const arrC = ctx.exprToC(arrExpr, lines, depth);
    const macroSuffix = etIdent;
    return `tsc_map_group_by_${macroSuffix}(${arrC}, ${cbFnName})`;
}
