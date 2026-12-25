import type { FuncDecl, Decorator, Block, Stmt, While, DoWhile, For, ForOf, Expression, TypeRef, TypeUnion, Await } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { emitThrowsResultTypedef } from '../types/result.js';
import { liftAwaits } from './lift.js';
// async-emit.ts

export interface AsyncEmitCtx {
  awaitIdx: number;
  genIdx: number;
  nextCase: number;
  loopLabels: string[];
  terminated: boolean;
  // Trail of awaited user async fns in emission order: lets the try/catch
  // emitter resolve the LAST await's Result type (for its slot free) and
  // detect a try that emitted no awaits at all (#354 phase 2).
  awaitMeta: { idx: number; name: string | null }[];
}
interface FieldInfo { name: string; ctype: string; }

  // ─── emitAsyncFunc ────────────────────────────────────────────────────────
// opts.thisClassName (#382 Ф4): the FuncDecl is a synthesized async method
// `C_m` — the frame carries a `C *_this` receiver field and `this` inside
// the poll aliases it through _cAlias.
export function emitAsyncFunc(ctx: CodeGenContext, node: FuncDecl, opts?: { thisClassName?: string }) {
    ctx._initAsync();
    const { name, params, returnType } = node;
    // Lift nested awaits (`console.log(await f(x))` etc.) into hoisted
    // `const _aw_N = await ...` VarDecls BEFORE any body scan: the poll
    // emitter can only await whole statements, an Await buried inside a
    // larger expression used to be emitted as a direct call.
    const body = liftAwaits(node.body) ?? node.body;

    // W006: warn about async recursion (requires heap allocation for state machine)
    if (body) {
      const _hasSelfCall = (nd: unknown): boolean => {
        if (!nd || typeof nd !== 'object') return false;
        if (Array.isArray(nd)) return nd.some(_hasSelfCall);
        const n = nd as Record<string, unknown>;
        const callee = n.callee as Record<string, unknown> | undefined;
        if (n.kind === 'Call' && callee?.kind === 'Ident' && callee.name === name) return true;
        if (n.kind === 'FuncDecl' || n.kind === 'ArrowFunc') return false;
        return Object.values(n).some(_hasSelfCall);
      };
      if (_hasSelfCall(body)) ctx.warnCode('W006', node, { name });
    }

    // AVR: max 8 async state machines
    if (ctx._targetName === 'avr') {
      ctx._asyncCount = (ctx._asyncCount || 0) + 1;
      if (ctx._asyncCount > 8) {
        throw ctx.errorCode('E305', null, { detail: `Too many concurrent async state machines for AVR target: max 8, got ${ctx._asyncCount}` });
      }
    }

    // throws handling: async fn that throws → _result is Result_T_Err.
    // Flatten the throws list (a TypeUnion arm contributes each member) and
    // normalize `Error` → `TscError`, mirroring the sync func.ts flatten.
    // Union throws share the sync model (#356 p3): errKey is the joined
    // class list, the Result carries an `_ErrUnion_<key>` error payload,
    // and the try/catch slot machinery repacks per-class.
    const throwsTypes = node.throwsTypes || [];
    const throwsNames: string[] = [];
    for (const t of throwsTypes) {
      if (t.kind === 'TypeRef') {
        throwsNames.push((t as TypeRef).name === 'Error' ? 'TscError' : (t as TypeRef).name);
      } else if (t.kind === 'TypeUnion') {
        for (const inner of (t as TypeUnion).types) {
          if (inner.kind === 'TypeRef') throwsNames.push((inner as TypeRef).name === 'Error' ? 'TscError' : (inner as TypeRef).name);
        }
      }
    }
    const hasThrows = throwsNames.length > 0;
    const throwsKey = hasThrows ? throwsNames.join('_') : null;

    const innerResultCType = ctx._asyncRetType(returnType ?? null);
    // isVoidReturn: return type is void (no meaningful return value).
    // Promise<T> unwraps through _asyncRetType: only Promise<void> (null
    // inner) is void — a non-void Promise<T> keeps its value inside
    // Result_T_Err (#355 p.12; used to degrade to Result_void_Err → BAD-C).
    const isVoidReturn = !returnType
      || (returnType?.kind === 'TypeRef' && (returnType.name === 'void'
        || (returnType.name === 'Promise' && !innerResultCType)));
    let resultCType;
    if (hasThrows) {
      const innerIdent = isVoidReturn ? 'void' : ctx.cTypeToIdent(innerResultCType ?? 'int');
      resultCType = `Result_${innerIdent}_${throwsKey}`;
      // Emit Result typedef only once (deduplicate across functions sharing same Result type);
      // topLevel sink keeps it next to the state struct
      emitThrowsResultTypedef(ctx, {
        resultType: resultCType,
        valCType: isVoidReturn ? null : (innerResultCType ?? 'int'),
        errCTypes: throwsNames,
        errKey: throwsKey!,
      }, { sink: 'topLevel', blankBefore: true });
    } else {
      resultCType = innerResultCType;
    }

    const stateType = `${name}_state`;
    const pollFn = `${name}_poll`;

    // Stored-promise registry is per-function (#362 p.2): names must not
    // leak into the next async body.
    ctx._deferredPromises.clear();
    // Repeat-await slot map is per-function too (#398 Ш3).
    ctx._storedSlotOf.clear();
    ctx._storedRepeat.clear();
    // Eager-promise registry is per-function too (#398 Ф3) — same leak rule.
    ctx._eagerPromises.clear();

    // Register BEFORE scanning the body: a self-recursive `await name(...)`
    // (or a forward reference to a not-yet-emitted async fn) must resolve to
    // this poll fn, otherwise the await state is marked unknown and the poll
    // function is silently dropped, leaving an undeclared reference in C.
    // #403: resultTSName is the TS spelling of the declared return type for
    // diagnostics — the C ctype would print 'Promise<int32_t>' where the
    // user wrote 'Promise<i32>'.
    const tsNameOf = (t: unknown): string => {
      const n = t as { kind?: string; name?: string; typeArgs?: unknown[]; types?: unknown[] } | null | undefined;
      if (!n?.kind) return 'void';
      if (n.kind === 'TypeRef') {
        const args = (n.typeArgs ?? []).map(tsNameOf);
        return args.length ? `${n.name}<${args.join(', ')}>` : (n.name ?? '?');
      }
      if (n.kind === 'TypeUnion') return (n.types ?? []).map(tsNameOf).join(' | ');
      return n.name ?? '?';
    };
    ctx._asyncFuncs.set(name, { stateType, pollFn, resultCType, innerResultCType: innerResultCType ?? undefined, throwsKey: throwsKey ?? null, throwsNames, params, resultTSName: returnType ? tsNameOf(returnType) : 'void' });
    ctx.define(name, {
      ctype: resultCType ?? 'int', funcName: name,
      _isAsync: true, _stateType: stateType, _pollFn: pollFn, params,
    });

    // #382 Ф4: async method — bind `this` to the frame's _this field through
    // the existing _cAlias mechanism (precedent: extension funcs' _self).
    // Defined before the scan so `this.field` typing and `await this.m()`
    // resolve during _scanAsyncBody/_collectAwaitStates as well; popped at
    // every exit below.
    if (opts?.thisClassName) {
      ctx.pushScope();
      ctx.define('this', { ctype: `${opts.thisClassName} *`, isPointer: true, _cAlias: 'self->_this' });
    }

    // Ref<T>/Mut<T> across await: borrow types can't cross await
    const awaitStatesCount = ctx._collectAwaitStates(body).length;
    if (awaitStatesCount > 0) {
      for (const p of (params || [])) {
        if (p.typeAnn?.kind === 'TypeRef' && (p.typeAnn.name === 'Ref' || p.typeAnn.name === 'Mut')) {
          throw ctx.errorCode('E019', node, { name: `${p.typeAnn.name}<T>` });
        }
      }
    }

    // #409: pull stored-promise callees defined below this function BEFORE
    // the body scan — the scan registers `const p = b()` as deferred only
    // when b already sits in _asyncFuncs, and a b declared later used to
    // leave the registration to call-dispatch's E415 (order dependence П2
    // breaks). The pull must not live in the scan branch itself: a pulled
    // callee's emitAsyncFunc clears the per-function registries and swaps
    // ctx._preScanTypes mid-walk, wiping entries earlier statements
    // registered. Pulling here mirrors the await route — _collectAwaitStates
    // above already pulls its forward callees the same way, before the scan
    // populates anything. Stored cycles are already rejected (E429 pre-scan),
    // so these pulls terminate; self-registration at the top of this
    // function guards the mutual-pull pose regardless.
    {
      const _pullStoredCallees = (nd: unknown): void => {
        if (!nd || typeof nd !== 'object') return;
        if (Array.isArray(nd)) { nd.forEach(_pullStoredCallees); return; }
        const n = nd as Record<string, unknown>;
        // Don't recurse into nested function bodies
        if (n.kind === 'FuncDecl' || n.kind === 'ArrowFunc') return;
        // #403: a spawn(task()) callee declared below the spawner — same
        // forward-pull need (and same mid-walk hazard if left to emit time).
        // The call form is a bare Spawn statement (no ExprStmt wrapper).
        if (n.kind === 'Spawn') {
          const cn = (n.call as { callee?: { kind?: string; name?: string } } | undefined)?.callee;
          if ((n as { call?: unknown }).call && cn?.kind === 'Ident'
              && ctx._asyncFuncNames.has(cn.name as string)
              && !ctx._asyncFuncs.has(cn.name as string)) {
            ctx.tryPullPendingFunc(cn.name as string);
          }
        }
        if (n.kind === 'VarDecl') {
          const init = n.init as Record<string, unknown> | undefined;
          const callee = init?.callee as Record<string, unknown> | undefined;
          if (init?.kind === 'Call' && callee?.kind === 'Ident'
              && ctx._asyncFuncNames.has(callee.name as string)
              && !ctx._asyncFuncs.has(callee.name as string)) {
            ctx.tryPullPendingFunc(callee.name as string);
          }
        }
        for (const v of Object.values(n)) {
          if (v && typeof v === 'object') _pullStoredCallees(v);
        }
      };
      _pullStoredCallees(body);
    }

    // Scan fields and collect sub-state fields (also pre-emits any spawn env/fn)
    const { paramFields, bodyFields, inlined, inlinedTypes, spawnInfos } = ctx._scanAsyncBody(params, body);
    const awaitStates = ctx._collectAwaitStates(body);
    ctx._preScanTypes = null;
    // #398 Ф1: a stored promise is consumable exactly once — check before any
    // poll emission (the registry is populated by the scan above)
    ctx._checkDeferredPromiseSingleUse(body);

    // Propagate inner return type to body vars assigned from unknown awaits (default int32_t)
    if (innerResultCType && innerResultCType !== 'int32_t') {
      const returnedVars = new Set();
      const scanReturns = (stmts: Stmt[]): void => {
        for (const s of stmts || []) {
          if (s.kind === 'Return' && s.value?.kind === 'Ident') returnedVars.add(s.value.name);
          if (s.kind === 'Block') scanReturns(s.body);
          if (s.kind === 'If') { scanReturns([s.consequent]); if (s.alternate) scanReturns([s.alternate]); }
          if (s.kind === 'TryCatch') scanReturns(s.body?.body || []);
        }
      };
      scanReturns(body?.kind === 'Block' ? body.body : []);
      for (const f of bodyFields) {
        if (f.ctype === 'int32_t' && returnedVars.has(f.name)) f.ctype = innerResultCType;
      }
    }

    // Build struct field strings
    const sFields = ['int32_t _state'];
    if (resultCType !== null) sFields.push(`${resultCType} _result`);
    sFields.push('bool _done');
    // #382 Ф4: async method receiver — the caller writes the object pointer
    // here before the first poll (copyAwaitArgs); `this` in the poll body
    // aliases it. Not part of the cleanup set: the method borrows the
    // receiver, it never owns it.
    if (opts?.thisClassName) sFields.push(`${opts.thisClassName} *_this`);
    for (const f of paramFields) sFields.push(`${f.ctype} ${f.name}`);
    for (const f of bodyFields) {
      sFields.push(`${f.ctype} ${f.name}`);
      if (f.ctype.startsWith('Array_')) {
        const elemIdent = f.ctype.slice(6);
        const etC = ctx._arrIdentToCType(elemIdent);
        ctx._ensureArrayStruct(f.ctype, etC);
      }
      if (f.ctype.startsWith('Promise_')) {
        // #398 Ф3: the typedef must precede the state struct that uses it —
        // the poll body would otherwise push it after (invalid C: unknown
        // type in the field list). Exact parts come from the scan registry
        // (reject shapes carry an err arm); the ident-parse fallback covers
        // registry-less fields (new-Promise snapshots, annotations).
        const eager = ctx._eagerPromises.get(f.name);
        const innerIdent = f.ctype.slice('Promise_'.length).split('_')[0];
        const inner = eager?.inner ?? ctx._arrIdentToCType(innerIdent);
        const err = eager?.rejected
          ? f.ctype.slice(`Promise_${innerIdent}_`.length) : undefined;
        ctx._emitPromiseTypedef(f.ctype, inner, err);
      }
    }
    for (const af of awaitStates) {
      if (!af.isUnknown) {
        sFields.push(`${af.stateType} ${af.fieldName}`);
        // #398 Ш3: a shared stored-call slot starts under a flag — only the
        // first site to reach it initializes the sub-state and copies args
        if (af.startFlag) sFields.push(`bool _aw_started_${af.fieldName.slice('_await_'.length)}`);
        // #398 Ш2: an extern-poll slot holds the by-value Promise struct —
        // ensure its typedef precedes the state struct even when the declare
        // sits below the async fn in source order (idempotent guard inside)
        if (af.stateType.startsWith('Promise_')) {
          const innerIdent = af.stateType.slice('Promise_'.length).split('_')[0];
          ctx._emitPromiseTypedef(af.stateType, ctx._arrIdentToCType(innerIdent));
        }
      }
    }

    // Compact if no promoted body vars; multiline if any body vars exist
    const _hasStaticDec = (node.decorators ?? []).some((d: Decorator) => d.name === 'static');
    if (_hasStaticDec || bodyFields.length === 0) {
      ctx._emitStructCompact(stateType, sFields);
    } else {
      ctx._emitStructMultiline(stateType, sFields);
    }

    // Register (moved to the top of this function — see the comment there)

    if (!body) { if (opts?.thisClassName) ctx.popScope(); return; }

    // Check for unknown await targets (no poll function available). #398 Ф2:
    // this used to return silently, dropping the whole poll body and leaving
    // an empty program. Diagnose instead, resolution-driven: a stored promise
    // called like a function, a non-async function, or an unresolvable name.
    const badAwait = awaitStates.find((af) => af.isUnknown);
    if (badAwait) {
      const expr = badAwait.awaitNode?.expr;
      if (expr?.kind === 'Call' && expr.callee?.kind === 'Ident') {
        const calleeName = expr.callee.name;
        if (ctx._deferredPromises.has(calleeName)) {
          throw ctx.errorCode('E415', badAwait.awaitNode, {
            detail: `TypeError: '${calleeName}' is a stored promise, not a function — did you mean 'await ${calleeName}'?`,
          });
        }
        const sym = ctx.lookup(calleeName);
        // #398 Ш2: a declared function returning Promise<T> now routes as
        // kind 'extern' in _awaitInfoOf — it never reaches this unknown-await
        // diagnostic anymore. The legacy silent skip is gone (П6: no
        // SILENT-BAD-C); unresolved names fall through to E415 below.
        if (sym?.funcName && ctx._asyncFuncs.has(sym.funcName)) {
          throw ctx.errorCode('E415', badAwait.awaitNode, {
            detail: `TypeError: cannot await through a function reference '${calleeName}' — call the async function '${sym.funcName}' by name`,
          });
        }
        if (sym?.funcName) {
          throw ctx.errorCode('E415', badAwait.awaitNode, {
            detail: `TypeError: '${calleeName}' is not an async function — await requires Promise<T>`,
          });
        }
        throw ctx.errorCode('E415', badAwait.awaitNode, {
          detail: `TypeError: cannot resolve await target '${calleeName}()' — call the async function by name`,
        });
      }
      throw ctx.errorCode('E415', badAwait.awaitNode ?? node, {
        detail: `TypeError: unresolved await target — await an async function called by name`,
      });
    }

    // Build promoted set (+ name → field C type for inferType: params/body
    // vars have no scope symbol inside the poll body, they live in the frame)
    const promoted = new Set<string>();
    const promotedTypes = new Map<string, string>();
    for (const f of paramFields) { promoted.add(f.name); promotedTypes.set(f.name, f.ctype); }
    for (const f of bodyFields) { promoted.add(f.name); promotedTypes.set(f.name, f.ctype); }

    // Build spawn alias map: userVar → threadVar (for await t.join() detection)
    const spawnVarAlias = new Map<string, string>();
    for (const si of spawnInfos) spawnVarAlias.set(si.userVar, si.threadVar);

    const stringFields: string[] = [];
    const classFreeFields: { name: string; freeFn: string }[] = [];
    const arrayFields: { name: string; elemIdent: string }[] = [];
    // #445: a Promise.all tuple backing array (`t_data[N]`) must NOT enter
    // the scalar categories — `tsc_string_release(self->t_data[2])` reads
    // out of bounds and frees nothing. Walk it per element instead.
    const fixedArrayFields: { base: string; len: number; elemCType: string }[] = [];
    for (const f of [...paramFields, ...bodyFields]) {
      const fx = /^(.+)_data\[(\d+)\]$/.exec(f.name);
      const owning = f.ctype === 'String' || f.ctype.startsWith('Array_') || ctx.classes.has(f.ctype);
      if (fx && owning) {
        fixedArrayFields.push({ base: fx[1], len: Number(fx[2]), elemCType: f.ctype });
        if (f.ctype.startsWith('Array_')) {
          const elemIdent = f.ctype.slice(6);
          ctx._ensureArrayFreeMacro(elemIdent, f.ctype, ctx._arrIdentToCType(elemIdent));
        } else if (ctx.classes.has(f.ctype)) {
          ctx._ensureClassFree(f.ctype);
        }
        continue;
      }
      if (f.ctype === 'String') {
        stringFields.push(f.name);
      } else if (f.ctype.startsWith('Array_')) {
        const elemIdent = f.ctype.slice(6);
        const etC = ctx._arrIdentToCType(elemIdent);
        ctx._ensureArrayFreeMacro(elemIdent, f.ctype, etC);
        arrayFields.push({ name: f.name, elemIdent });
      } else {
        const cls = ctx.classes.get(f.ctype);
        if (cls) {
          // #432: classify by the emitted free function, not by own String
          // fields — a throws class owns only its _base.message, so
          // _getStringFields comes back empty and its hoisted slot never
          // reached _cleanup (leaked on every overwrite)
          ctx._ensureClassFree(f.ctype);
          const freeFn = ctx.classes.get(f.ctype)?._classFreeFn;
          if (freeFn) classFreeFields.push({ name: f.name, freeFn });
        }
      }
    }
    const hasCleanup = stringFields.length > 0 || classFreeFields.length > 0 || arrayFields.length > 0 || fixedArrayFields.length > 0;
    const paramStringFields = stringFields.filter((n: string) => paramFields.some((f: FieldInfo) => f.name === n));

    // Arc/heap allocations are discovered while the poll body emits (promoted
    // `new` VarDecls) and pushed into these arrays; each push also flips
    // hasCleanup so subsequent early exits take the _cleanup path (#374d).
    const arcFields: { name: string; freeFn: string | null }[] = [];
    const heapFields: { name: string; cname: string }[] = [];

    // currentFuncName: sync func.ts sets it around body emission; async needs
    // the same so try/catch diagnostics name the function instead of '<function>'.
    const savedFuncName = ctx.currentFuncName;
    ctx.currentFuncName = name;
    ctx._selfCtx = { promoted, promotedTypes, inlined, inlinedTypes, resultCType, hasThrows, throwsKey, throwsNames, spawnInfos, spawnVarAlias, stringFields, classFreeFields, arrayFields, fixedArrayFields, arcFields, heapFields, hasCleanup, paramStringFields };
    ctx._inAsyncFunc = true;

    const pollLines = ctx._buildAsyncPoll(body);

    ctx._inAsyncFunc = false;
    ctx._selfCtx = null;
    ctx.currentFuncName = savedFuncName;

    ctx._emitTopFn(`static void ${pollFn}(${stateType} *self)`, pollLines);

    // @static cooperative task: emit static instance, register for main scheduler
    const hasStaticDec = (node.decorators ?? []).some((d: Decorator) => d.name === 'static');
    if (hasStaticDec && ctx._asyncName === 'state_machine') {
      ctx.topLevel.push('');
      ctx.topLevel.push(`static ${stateType} _${name}_instance;`);

      ctx._staticTasks.push({ name, stateType, pollFn });
      if (opts?.thisClassName) ctx.popScope();
      return;
    }

    // Async main handling
    if (name === 'main') {
      ctx._asyncMainPollFn = pollFn;
      ctx._asyncMainStateType = stateType;
      ctx._asyncMainIsDesktop = (resultCType === null); // Promise<void>
    }
    if (opts?.thisClassName) ctx.popScope();
}

export function _buildAsyncPoll(ctx: CodeGenContext, body: Block | null) {
    const stmts = body?.kind === 'Block' ? body.body : [];
    const lines: string[] = [];
    const actx: AsyncEmitCtx = { awaitIdx: 0, genIdx: 0, nextCase: 1, loopLabels: [], terminated: false, awaitMeta: [] };
    const sc = ctx._selfCtx!;
    // Fresh per-function try/catch state (was never reset before: a flag left
    // set by a previous async fn silently changed the next one's emission)
    ctx._inAsyncTryCatch = false;
    ctx._asyncTryCatchDivert = null;
    ctx._asyncTryCatchK = null;
    ctx._asyncDivertSites = [];
    ctx._asyncThrowSites = [];
    ctx._asyncCallDivertSites = [];

    lines.push('    switch (self->_state) {');
    lines.push('        case 0:');

    for (const name of (sc.paramStringFields ?? [])) {
      lines.push(`            tsc_string_retain(self->${name});`);
    }

    ctx._emitAsyncStmtList(stmts, lines, actx, '            ');

    // Implicit done at end of function (if not already terminated by explicit return)
    if (!actx.terminated) {
      // A throws fn that reaches the bottom succeeded: its zero-filled
      // _result union otherwise reads ok=false, and every caller diverts
      // into its catch with an empty payload (#355). Explicit returns
      // already write ok=true in their own path.
      if (sc.hasThrows && sc.resultCType) {
        lines.push(`            self->_result = (${sc.resultCType}){.ok = true};`);
      }
      if (sc.hasCleanup) {
        lines.push('            goto _cleanup;');
      } else {
        lines.push('            self->_done = true;');
        lines.push('            return;');
      }
    }

    if (sc.hasCleanup) {
      lines.push('        _cleanup:');
      for (const name of sc.stringFields) {
        lines.push(`            tsc_string_release(self->${name});`);
      }
      for (const { name, freeFn } of sc.classFreeFields) {
        lines.push(`            ${freeFn}(&self->${name});`);
      }
      for (const { name, elemIdent } of (sc.arrayFields ?? [])) {
        lines.push(`            tsc_array_free_${elemIdent}(&self->${name});`);
      }
      // #445: Promise.all tuple backing arrays — release every element by
      // its owning kind (zero-filled slots release as no-ops)
      for (const fa of (sc.fixedArrayFields ?? [])) {
        const rel = fa.elemCType === 'String'
          ? `tsc_string_release(self->${fa.base}_data[_ci]);`
          : fa.elemCType.startsWith('Array_')
            ? `tsc_array_free_${fa.elemCType.slice(6)}(&self->${fa.base}_data[_ci]);`
            : `${fa.elemCType}_free(&self->${fa.base}_data[_ci]);`;
        lines.push(`            for (size_t _ci = 0; _ci < ${fa.len}; _ci++) {`);
        lines.push(`                ${rel}`);
        lines.push(`            }`);
      }
      // Arc/heap fields: the state frame starts zero-filled, so an early exit
      // BEFORE the allocation site reaches _cleanup with a NULL field — the
      // guards keep that path free (tsc_arc_release/X_free are not
      // NULL-safe). Fields moved out by `return n` are nulled at the return.
      for (const { name, freeFn } of (sc.arcFields ?? [])) {
        lines.push(`            if (self->${name} != NULL) {`);
        if (freeFn) lines.push(`                ${freeFn}(self->${name});`);
        lines.push(`                tsc_arc_release(self->${name});`);
        lines.push('            }');
      }
      for (const { name, cname } of (sc.heapFields ?? [])) {
        // #399 stage 3 §5: an @arena field drops its destructor only (null =
        // POD arena — nothing at all); the guard line vanishes with it.
        const _drop = ctx._heapDeathDrop(cname, 'self->' + name);
        if (!_drop) continue;
        lines.push(`            if (self->${name} != NULL) {`);
        lines.push(`                ${_drop};`);
        lines.push('            }');
      }
      lines.push('            self->_done = true;');
      lines.push('            return;');
    }

    if (ctx._strictRules?.has('switch-default')) {
      lines.push('        default: break;');
    }

    lines.push('    }');

    return lines;
}

export function _emitAsyncStmtList(ctx: CodeGenContext, stmts: Stmt[], lines: string[], actx: AsyncEmitCtx, I: string) {
    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      if (s?.kind === 'While') {
        ctx._emitAsyncWhile(s, stmts.slice(i + 1), lines, actx, I);
        return;
      }
      if (s?.kind === 'DoWhile') {
        ctx._emitAsyncDoWhile(s, stmts.slice(i + 1), lines, actx, I);
        return;
      }
      if (s?.kind === 'For') {
        ctx._emitAsyncFor(s, stmts.slice(i + 1), lines, actx, I);
        return;
      }
      if (s?.kind === 'ForOf' && !s.await) {
        ctx._emitAsyncForOf(s, stmts.slice(i + 1), lines, actx, I);
        return;
      }
      ctx._emitAsyncStmt(s, lines, actx, I);
    }
}

export function _emitAsyncWhile(ctx: CodeGenContext, s: While, remainingStmts: Stmt[], lines: string[], actx: AsyncEmitCtx, I: string) {
    const loopCase = actx.nextCase++;
    const condC = ctx._selfE((s as { cond?: Expression }).cond ?? s.test);
    const whileBody = s.body?.kind === 'Block' ? s.body.body : [s.body];
    const endLabel = `while_${loopCase}_end`;

    lines.push(`${I}self->_state = ${loopCase};`);
    lines.push(`${I}/* fall through */`);
    lines.push(`case_${loopCase}:`);
    lines.push(`        case ${loopCase}:`);

    lines.push(`${I}if (!(${condC})) { goto ${endLabel}; }`);

    ctx._asyncBreakStack = ctx._asyncBreakStack || [];
    ctx._asyncContinueStack = ctx._asyncContinueStack || [];
    ctx._asyncBreakStack.push(endLabel);
    ctx._asyncContinueStack.push(`case_${loopCase}`);
    const savedTerminated = actx.terminated;
    actx.terminated = false;
    ctx._emitAsyncStmtList(whileBody, lines, actx, I);
    ctx._asyncBreakStack.pop();
    ctx._asyncContinueStack.pop();
    const isNested = ctx._asyncBreakStack?.length > 0;

    if (!actx.terminated) {
      lines.push(`${I}self->_state = ${loopCase};`);
      lines.push(`${I}goto case_${loopCase};`);
    }

    lines.push(`${endLabel}:`);
    actx.terminated = false;
    for (const rs of remainingStmts) ctx._emitAsyncStmt(rs, lines, actx, I);
    if (!actx.terminated && !isNested) {
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
    }
    if (!isNested) actx.terminated = true;
}

export function _emitAsyncDoWhile(ctx: CodeGenContext, s: DoWhile, remainingStmts: Stmt[], lines: string[], actx: AsyncEmitCtx, I: string) {
    const loopCase = actx.nextCase++;
    const condC = ctx._selfE((s as { cond?: Expression }).cond ?? s.test);
    const doBody = s.body?.kind === 'Block' ? s.body.body : [s.body];
    const endLabel = `dowhile_${loopCase}_end`;
    const contLabel = `dowhile_${loopCase}_cont`;

    lines.push(`${I}self->_state = ${loopCase};`);
    lines.push(`${I}/* fall through */`);
    lines.push(`case_${loopCase}:`);
    lines.push(`        case ${loopCase}:`);

    ctx._asyncBreakStack = ctx._asyncBreakStack || [];
    ctx._asyncContinueStack = ctx._asyncContinueStack || [];
    ctx._asyncBreakStack.push(endLabel);
    ctx._asyncContinueStack.push(contLabel);
    const savedTerminated = actx.terminated;
    actx.terminated = false;
    ctx._emitAsyncStmtList(doBody, lines, actx, I);
    ctx._asyncBreakStack.pop();
    ctx._asyncContinueStack.pop();
    const isNested = ctx._asyncBreakStack?.length > 0;

    if (!actx.terminated) {
      lines.push(`${contLabel}:`);
      lines.push(`${I}if (${condC}) {`);
      lines.push(`${I}    self->_state = ${loopCase};`);
      lines.push(`${I}    goto case_${loopCase};`);
      lines.push(`${I}}`);
    }

    lines.push(`${endLabel}:`);
    actx.terminated = false;
    for (const rs of remainingStmts) ctx._emitAsyncStmt(rs, lines, actx, I);
    if (!actx.terminated && !isNested) {
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
    }
    if (!isNested) actx.terminated = true;
}

export function _emitAsyncFor(ctx: CodeGenContext, s: For, remainingStmts: Stmt[], lines: string[], actx: AsyncEmitCtx, I: string) {
    const loopCase = actx.nextCase++;
    const forBody = s.body?.kind === 'Block' ? s.body.body : [s.body];
    const endLabel = `for_${loopCase}_end`;
    const contLabel = `for_${loopCase}_cont`;

    // Emit init before state transition
    if (s.init) {
      if (s.init.kind === 'VarDecl') {
        const { varKind, name, typeAnn, init } = s.init;
        const ct = typeAnn ? ctx.resolveType(typeAnn) : (init ? ctx.inferType(init) : 'int32_t');
        const initC = init ? ctx._selfE(init) : '0';
        lines.push(`${I}${ct} ${name} = ${initC};`);
        ctx.define(name, { ctype: ct, varKind });
      } else if (s.init.kind === 'ExprStmt') {
        lines.push(`${I}${ctx._selfE(s.init.expr)};`);
      }
    }

    // Transition to loop state
    lines.push(`${I}self->_state = ${loopCase};`);
    lines.push(`${I}/* fall through */`);
    lines.push(`case_${loopCase}:`);
    lines.push(`        case ${loopCase}:`);

    // Condition check
    const testC = s.test ? ctx._selfE(s.test) : null;
    if (testC) {
      lines.push(`${I}if (!(${testC})) { goto ${endLabel}; }`);
    }

    // Push async loop context
    ctx._asyncBreakStack = ctx._asyncBreakStack || [];
    ctx._asyncContinueStack = ctx._asyncContinueStack || [];
    ctx._asyncBreakStack.push(endLabel);
    ctx._asyncContinueStack.push(contLabel);
    const savedTerminated = actx.terminated;
    actx.terminated = false;
    ctx._emitAsyncStmtList(forBody, lines, actx, I);
    ctx._asyncBreakStack.pop();
    ctx._asyncContinueStack.pop();
    const isNested = ctx._asyncBreakStack?.length > 0;

    // Continue target: update + condition + loop-back
    if (!actx.terminated) {
      lines.push(`${contLabel}:`);
      if (s.update) {
        lines.push(`${I}${ctx._selfE(s.update)};`);
      }
      if (testC) {
        lines.push(`${I}if (!(${testC})) { goto ${endLabel}; }`);
      }
      lines.push(`${I}self->_state = ${loopCase};`);
      lines.push(`${I}goto case_${loopCase};`);
    }

    // End label + remaining stmts
    lines.push(`${endLabel}:`);
    actx.terminated = false;
    for (const rs of remainingStmts) ctx._emitAsyncStmt(rs, lines, actx, I);
    if (!actx.terminated && !isNested) {
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
    }
    if (!isNested) actx.terminated = true;
}

export function _emitAsyncForOf(ctx: CodeGenContext, s: ForOf, remainingStmts: Stmt[], lines: string[], actx: AsyncEmitCtx, I: string) {
    const loopCase = actx.nextCase++;
    const forBody = s.body?.kind === 'Block' ? s.body.body : [s.body];
    const endLabel = `forof_${loopCase}_end`;
    const contLabel = `forof_${loopCase}_cont`;

    const forOfIdx = ctx._forOfEmitCount ?? 0;
    ctx._forOfEmitCount = forOfIdx + 1;
    const idxName = `_forof_idx_${forOfIdx}`;

    const iterC = ctx._selfE(s.iterable);
    const iterSym = s.iterable?.kind === 'Ident' ? ctx.lookup(s.iterable.name) : null;
    const arrType = iterSym?.ctype;
    let elemType = 'int32_t';
    if (iterSym?.arrElemCType) {
      elemType = iterSym.arrElemCType;
    } else if (arrType?.startsWith('Array_')) {
      elemType = ctx._arrIdentToCType(arrType.slice(6));
    }

    const isPromoted = ctx._selfCtx!.promoted.has(idxName);
    const idxAccess = isPromoted ? `self->${idxName}` : idxName;

    // Init index
    if (isPromoted) {
      lines.push(`${I}self->${idxName} = 0;`);
    } else {
      lines.push(`${I}size_t ${idxName} = 0;`);
    }

    // Transition to loop state
    lines.push(`${I}self->_state = ${loopCase};`);
    lines.push(`${I}/* fall through */`);
    lines.push(`case_${loopCase}:`);
    lines.push(`        case ${loopCase}:`);

    // Condition check
    lines.push(`${I}if (!(${idxAccess} < ${iterC}.length)) { goto ${endLabel}; }`);

    // Binding
    const qual = s.varKind === 'const' ? 'const ' : '';
    const bindName = (s.binding as { kind: string; name?: string }).kind === 'Ident' ? (s.binding as { name?: string }).name : null;
    if (bindName) {
      const isComplex = !ctx._isSimpleCType(elemType);
      if (isComplex) {
        const ptrQual = s.varKind === 'const' ? 'const ' : '';
        lines.push(`${I}${ptrQual}${elemType} *${bindName} = &${iterC}.data[${idxAccess}];`);
        ctx.define(bindName, { ctype: `${elemType} *`, varKind: s.varKind });
      } else {
        const bindPromoted = ctx._selfCtx!.promoted.has(bindName);
        if (bindPromoted) {
          lines.push(`${I}self->${bindName} = ${iterC}.data[${idxAccess}];`);
        } else {
          lines.push(`${I}${qual}${elemType} ${bindName} = ${iterC}.data[${idxAccess}];`);
        }
        ctx.define(bindName, { ctype: elemType, varKind: s.varKind });
      }
    }

    // Push async loop context
    ctx._asyncBreakStack = ctx._asyncBreakStack || [];
    ctx._asyncContinueStack = ctx._asyncContinueStack || [];
    ctx._asyncBreakStack.push(endLabel);
    ctx._asyncContinueStack.push(contLabel);
    const savedTerminated = actx.terminated;
    actx.terminated = false;
    ctx._emitAsyncStmtList(forBody, lines, actx, I);
    ctx._asyncBreakStack.pop();
    ctx._asyncContinueStack.pop();
    const isNested = ctx._asyncBreakStack?.length > 0;

    // Continue target: increment + condition + loop-back
    if (!actx.terminated) {
      lines.push(`${contLabel}:`);
      if (isPromoted) {
        lines.push(`${I}self->${idxName}++;`);
      } else {
        lines.push(`${I}${idxName}++;`);
      }
      lines.push(`${I}if (!(${idxAccess} < ${iterC}.length)) { goto ${endLabel}; }`);
      lines.push(`${I}self->_state = ${loopCase};`);
      lines.push(`${I}goto case_${loopCase};`);
    }

    // End label + remaining stmts
    lines.push(`${endLabel}:`);
    actx.terminated = false;
    for (const rs of remainingStmts) ctx._emitAsyncStmt(rs, lines, actx, I);
    if (!actx.terminated && !isNested) {
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
    }
    if (!isNested) actx.terminated = true;
}

  // Emit: self->_state = N; /* fall through */ case N:
export function _emitAsyncTransition(ctx: CodeGenContext, lines: string[], actx: AsyncEmitCtx, I: string) {
    lines.push(`${I}self->_state = ${actx.nextCase};`);
    lines.push(`${I}/* fall through */`);
    lines.push(`        case ${actx.nextCase}:`);
    actx.nextCase++;
}

  // Check for await on a non-async/non-callable expression and throw if found
export function _checkAwaitTarget(ctx: CodeGenContext, awaitNode: { expr?: Expression } | null | undefined) {
    const expr = awaitNode?.expr;
    if (!expr) return;
    if (expr.kind === 'Ident') {
      // Stored promise (#362 p.2): a deferred async call — a valid await
      if (ctx._deferredPromises?.has(expr.name)) return;
      // Check inlined consts (they're not async)
      const rawType = ctx._selfCtx?.inlinedTypes?.get(expr.name);
      if (rawType !== undefined) {
        throw ctx.errorCode('E112', awaitNode, { detail: `"await" can only be applied to Promise<T>, got ${rawType}` });
      }
      const sym = ctx.lookup(expr.name);
      if (sym && !sym._isAsync && sym.varKind) {
        // #398 Ф3: stored eager promise — legal iff it came from
        // Promise.resolve (the scan registry). A rejected value has no error
        // propagation yet; registry-less Promise ctypes (new-Promise
        // executor snapshots, params, aliases) stay E415 until their models
        // land.
        const eagerEntry = ctx._eagerPromises?.get(expr.name);
        if (eagerEntry) {
          if (eagerEntry.rejected) {
            throw ctx.errorCode('E415', awaitNode, {
              detail: `TypeError: await on a rejected eager promise is not supported yet — error propagation for eager promises lands with the error-model work; use 'Promise.resolve' for ready values`,
            });
          }
          return;
        }
        // #398 Ф3: an eager Promise value IS a Promise — the generic E112
        // text read as nonsense ("got Promise_f64"). Name the real gap: only
        // registry-tracked resolve values and async calls are awaitable.
        // #398 Ф3/2: a synchronously settling executor ('resolve-always')
        // joins the registry; conditional/looping executors construct a
        // pending Promise that no await model covers yet.
        if (sym.ctype?.startsWith('Promise_')) {
          throw ctx.errorCode('E415', awaitNode, {
            detail: `TypeError: await on this eager Promise value is not supported yet — only a stored 'Promise.resolve' value ('const p = Promise.resolve(v); await p'), a synchronously settling 'new Promise<T>(executor)' ('const p = new Promise<T>((resolve) => { resolve(v); }); await p'), or an async function call can be awaited`,
          });
        }
        throw ctx.errorCode('E112', awaitNode, { detail: `"await" can only be applied to Promise<T>, got ${sym.ctype ?? 'unknown'}` });
      }
    }
    // #398 Ф3: direct await on Promise.reject — no error propagation for
    // eager values yet; give the precise text before the generic one below.
    if (expr.kind === 'Call' && expr.callee?.kind === 'Member' &&
        expr.callee.object?.kind === 'Ident' && expr.callee.object.name === 'Promise' &&
        expr.callee.prop === 'reject') {
      throw ctx.errorCode('E415', awaitNode, {
        detail: `TypeError: await on a rejected eager promise is not supported yet — error propagation for eager promises lands with the error-model work; use 'Promise.resolve' for ready values`,
      });
    }
    // Method call that no known awaitable route claims (#362 p.1; #382 Ф4):
    // async methods ARE awaitable now — reaching here means the method is
    // sync (no C_m state machine), or the receiver shape is unsupported.
    if (expr.kind === 'Call' && expr.callee?.kind === 'Member' && !ctx._awaitInfoOf(awaitNode as Await)) {
      const m = expr.callee;
      const objName = m.object?.kind === 'Ident' ? `${m.object.name}.` : '';
      const objSym = m.object?.kind === 'Ident' && m.object.name !== 'this' ? ctx.lookup(m.object.name) : null;
      const objCls = objSym?.ctype ? ctx.classes.get(objSym.ctype.replace(/ \*$/, '')) : null;
      if (objCls?._userClass && objCls._methodNames?.has(m.prop as string)) {
        throw ctx.errorCode('E415', awaitNode, {
          detail: `TypeError: await on a method call '${objName}${m.prop}()' — the method is not declared 'async'; only async methods and async functions can be awaited`,
        });
      }
      throw ctx.errorCode('E415', awaitNode, {
        detail: `TypeError: await on a method call '${objName}${m.prop}()' is not supported yet — only a simple-receiver async method ('obj.m()') can be awaited`,
      });
    }
    // Note: unresolvable Ident callees (`await p()`, `await f()` on an alias)
    // are rejected in _emitAsyncFn at the canEmitPoll bail — before statement
    // emission reaches this check (#398 Ф2).
}
