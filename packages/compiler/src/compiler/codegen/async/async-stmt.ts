import type { Stmt, Expression, Switch, ObjLitProp, ArrayPatternElement, Argument, Call, Ident, Block, Throw, TypeAnn, TypeRef, CatchClause, Await } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import type { AsyncEmitCtx } from './async-emit.js';
import type { SpawnInfo } from './scan.js';
import { _awaitItemCallNameResolved, _eagerItemInfo, _eagerItemValueC, _validatePromiseGroupItems } from './helpers.js';
import { ensureResultFree, emitThrowsResultTypedef } from '../types/result.js';
import { droppedValueRelease } from '../stmt/match.js';
import { _captureOwnershipLines, _promiseExecutorInfo, _emitPromiseTypedef } from '../misc/emit-helpers.js';
// async-stmt.ts

// Mirrors the sub-async entry stored in ctx._asyncFuncs (async-emit.ts sets
// innerResultCType for Result-returning subs; scan.ts reads it too).
interface AsyncSub { stateType: string; pollFn: string; resultCType?: string | null; innerResultCType?: string | null; throwsKey?: string | null; throwsNames?: string[]; resultTSName?: string | null; }

// Direct child statements of a container statement (block bodies, loop and
// if branches, try arms, switch cases) — for the await-host scan below.
function _childStmtsOf(s: Stmt): Stmt[] {
  const k = (s as unknown as { kind: string }).kind;
  const body = (b: Stmt | null | undefined): Stmt[] =>
    !b ? [] : b.kind === 'Block' ? (b as Block).body : [b];
  switch (k) {
    case 'Block': return (s as Block).body;
    case 'If': {
      const n = s as unknown as { consequent: Stmt; alternate?: Stmt | null };
      return [...body(n.consequent), ...body(n.alternate ?? null)];
    }
    case 'While': case 'DoWhile': case 'For': case 'ForOf':
      return body((s as unknown as { body: Stmt }).body);
    case 'Switch':
      return ((s as unknown as { cases?: { body: Stmt[] }[] }).cases ?? []).flatMap((c) => c.body);
    case 'TryCatch': {
      const n = s as unknown as { body?: Block | null; catches?: { body?: Block | null }[]; finally?: Block | null };
      return [...(n.body?.body ?? []),
              ...(n.catches ?? []).flatMap((c) => c.body?.body ?? []),
              ...(n.finally?.body ?? [])];
    }
    case 'Labeled': return body((s as unknown as { body: Stmt }).body);
    default: return [];
  }
}

// True when any await host (await VarDecl/VarDestructArr/ExprStmt, ForOf
// await, at any nesting depth) lives inside the subtree — after lift only
// direct hosts remain in place, nested ones are hoisted above the if (#374).
function _containsAwaitHost(stmts: (Stmt | null | undefined)[]): boolean {
  for (const s of stmts) {
    if (!s) continue;
    const k = (s as unknown as { kind: string }).kind;
    if (k === 'VarDecl' || k === 'VarDestructArr') {
      const init = (s as unknown as { init?: Expression | null }).init;
      if (init && (init as unknown as { kind: string }).kind === 'Await') return true;
    }
    if (k === 'ExprStmt' && (s as unknown as { expr?: Expression | null }).expr?.kind === 'Await') return true;
    if (k === 'ForOf' && (s as unknown as { await?: boolean }).await) return true;
    if (_containsAwaitHost(_childStmtsOf(s))) return true;
  }
  return false;
}

// ── union throws helpers (#356 p3) ─────────────────────────────────────────
// Async coverage is exact-membership: `cls` must appear verbatim in the
// destination's throws list. Inheritance-aware upcasting (the `_base` slice
// of #356 p2) is a sync-only contract for now — the async payload moves are
// whole-struct slot assignments, and slicing through them is not modeled.
function _errNamesOf(sub: { throwsNames?: string[]; throwsKey?: string | null }): string[] {
  return sub.throwsNames ?? (sub.throwsKey ? [sub.throwsKey] : []);
}

function _coversAll(dstNames: string[], srcNames: string[]): boolean {
  return srcNames.every((c) => dstNames.includes(c));
}

// C expression for a `.error = …` initializer that moves a source error
// payload (srcNames classes, the payload expression) into a destination
// Result whose error arm is typed by dstNames. Returns null when the move
// cannot be expressed: union→union of a different composition needs a
// per-tag remap that has no inline form (E415 at the call site instead).
//   single→single  : plain payload
//   single→union   : (_ErrUnion_K){.tag = _Err_Cls, ._i = payload}
//   union→union    : plain payload when the keys match
function _repackErrFor(srcNames: string[], payload: string, dstNames: string[]): string | null {
  if (dstNames.length <= 1) return payload;
  const dstKey = dstNames.join('_');
  if (srcNames.length > 1) return srcNames.join('_') === dstKey ? payload : null;
  const cls = srcNames[0];
  const idx = dstNames.indexOf(cls);
  if (idx < 0) return null;
  return `(_ErrUnion_${dstKey}){.tag = _Err_${cls}, ._${idx} = ${payload}}`;
}

// Thrown class of a `throw` expression in async context: a New names its
// class directly; anything else goes through inferType (normalized
// `Error` → `TscError`). Null when the class cannot be determined.
function _thrownClassOf(ctx: CodeGenContext, value: Expression | null): string | null {
  if (value?.kind === 'New' && typeof value.name === 'string') {
    return value.name === 'Error' ? 'TscError' : value.name;
  }
  const inferred = value ? ctx.inferType(value) : null;
  if (!inferred) return null;
  return inferred === 'Error' ? 'TscError' : inferred;
}

// Auto-propagation for an awaited Result outside any try/catch (#351): copy
// the error payload into our own Result BEFORE leaving — the old emission
// jumped to _cleanup with a zero-filled _result, so the caller's catch saw an
// empty error. The copy is a struct move: ownership travels to _result, the
// await slot is dead after this (its state is reset on re-entry).
// Throws-contract check (#355): a throws callee awaited outside a try must be
// covered by this function's own throws declaration — the same rule as sync
// `?` propagation. Without it the raw payload copy could stuff a foreign
// error struct into a mismatched Result type, and a non-throws caller used
// to swallow the error entirely (bare exit, fn reporting success).
function _emitAsyncAutoprop(ctx: CodeGenContext, awaitIdx: number, lines: string[], I: string, calleeName: string | null, stmt: Stmt, pre?: string[]) {
  const sctx = ctx._selfCtx;
  const sub = calleeName ? ctx._asyncFuncs.get(calleeName) : null;
  if (sub?.throwsKey) {
    if (!sctx?.hasThrows || !sctx.resultCType) {
      throw ctx.errorCode('E415', stmt, { detail: `TypeError: awaited function '${calleeName}' throws ${_errNamesOf(sub).join(' | ')} but '${ctx.currentFuncName ?? '<function>'}' does not declare 'throws': handle it with try/catch or declare a compatible throws` });
    }
    if (!_coversAll(sctx.throwsNames ?? [sctx.throwsKey!], _errNamesOf(sub))) {
      throw ctx.errorCode('E415', stmt, { detail: `TypeError: awaited function '${calleeName}' throws ${_errNamesOf(sub).join(' | ')} which is not covered by '${ctx.currentFuncName ?? '<function>'}'s 'throws ${(sctx.throwsNames ?? [sctx.throwsKey!]).join(' | ')}': catch it with try/catch or declare a compatible throws` });
    }
  }
  if (!sctx?.hasThrows || !sctx.resultCType) {
    // Non-throws caller: nothing to copy into — keep the legacy bare exit.
    // (Unreachable for a throws callee: the contract check above fired.)
    if (sctx?.hasCleanup) {
      lines.push(`${I}if (!self->_await_${awaitIdx}._result.ok) { goto _cleanup; }`);
    } else {
      lines.push(`${I}if (!self->_await_${awaitIdx}._result.ok) { self->_done = true; return; }`);
    }
    return;
  }
  const dstNames = sctx.throwsNames ?? [sctx.throwsKey!];
  const payload = _repackErrFor(
    sub ? _errNamesOf(sub) : dstNames,
    `self->_await_${awaitIdx}._result.error`,
    dstNames,
  );
  if (payload === null) {
    throw ctx.errorCode('E415', stmt, { detail: `TypeError: the error union of '${calleeName}' cannot be repacked into '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNames.join(' | ')}' (differently-composed unions): declare matching error classes` });
  }
  lines.push(`${I}if (!self->_await_${awaitIdx}._result.ok) {`);
  // #445: group sibling value arms this propagation abandons
  for (const r of pre ?? []) lines.push(`${I}    ${r}`);
  lines.push(`${I}    self->_result = (${sctx.resultCType}){.ok = false, .error = ${payload}};`);
  if (sctx.hasCleanup) {
    lines.push(`${I}    goto _cleanup;`);
  } else {
    lines.push(`${I}    self->_done = true;`);
    lines.push(`${I}    return;`);
  }
  lines.push(`${I}}`);
}

// Record one `if (!ok) divert` line (the LAST line just pushed) so the
// enclosing try can rewrite it once its bind slot is known: an earlier
// failing throws-await must move its Result into the bound slot first —
// the catch reads and frees ONLY that slot, and a never-started later
// slot is zero-filled (reads as ok=false with an empty payload, which
// used to bind garbage and leak the real error) (#355).
function _recordDivertSite(ctx: CodeGenContext, lines: string[], I: string, idx: number, name: string | null, stmt: Stmt, siblingReleases?: string[]) {
  if (!ctx._inAsyncTryCatch || ctx._asyncTryCatchDivert === null || ctx._asyncTryCatchK === null) return;
  ctx._asyncDivertSites.push({ k: ctx._asyncTryCatchK, lineIdx: lines.length - 1, idx, name, indent: I, stmt, siblingReleases });
}

// #445: when group item j diverts, the OTHER items may already hold settled
// ok value arms that no extraction will ever claim — release them or they
// leak in their _await slots (the slot is zero-reset on the next round).
// A Result_ sibling's union carries the error arm when it failed, so its
// release is guarded by .ok; a non-Result sibling's _result IS the value
// and is always present once done.
function _groupSiblingReleases(
  ctx: CodeGenContext,
  itemCount: number,
  slotOf: number[],
  subOf: (j: number) => AsyncSub | null,
  j: number,
): string[] {
  const rels: string[] = [];
  for (let k = 0; k < itemCount; k++) {
    if (k === j || slotOf[k] < 0) continue;
    const subK = subOf(k);
    if (!subK) continue;
    const isRes = !!subK.resultCType?.startsWith('Result_');
    const vt = isRes ? subK.innerResultCType : subK.resultCType;
    if (!vt) continue;
    const rel = droppedValueRelease(ctx, vt, isRes ? `self->_await_${slotOf[k]}._result.value` : `self->_await_${slotOf[k]}._result`);
    if (!rel) continue;
    rels.push(isRes ? `if (self->_await_${slotOf[k]}._result.ok) { ${rel} }` : rel);
  }
  return rels;
}

// #432: release-on-overwrite expression for a promoted self-> slot, by its
// _cleanup classification (String / class-with-free / array); null when the
// slot owns nothing. Safe on the zero-filled first round: every release
// function is a no-op on a zeroed slot.
function _selfSlotReleaseOld(ctx: CodeGenContext, name: string): string | null {
  const self = ctx._selfCtx;
  if (!self) return null;
  if (self.stringFields.includes(name)) return `tsc_string_release(self->${name});`;
  const cf = self.classFreeFields.find((f) => f.name === name);
  if (cf) return `${cf.freeFn}(&self->${name});`;
  const af = self.arrayFields?.find((f) => f.name === name);
  if (af) return `tsc_array_free_${af.elemIdent}(&self->${name});`;
  return null;
}

// Emit a `throw` statement in async context (#355). Three routes:
//  1. Inside a try: divert to the try's error label through a marker line —
//     the destination slot (bind await or synthesized local Result) is only
//     known after the try body is emitted, same chicken-and-egg as await
//     diverts. The try emitter rewrites the marker into a slot assignment.
//     The old paths wrote self->_result (throws fn — unobservable until the
//     fn ends) or tsc_throw (non-throws fn — a global abort); either way the
//     catch was unreachable.
//  2. Outside a try in a throws fn: propagate via self->_result (incl. the
//     live-slot flush for exits out of a catch arm).
//  3. Outside a try in a non-throws fn: E415 — the same contract as sync.
// Returns true when the fn cannot continue past this point (propagate);
// false for the divert route — the catch arm resumes the flow, so the
// statements after the enclosing try still emit.
export function _emitAsyncThrowStmt(ctx: CodeGenContext, s: Throw, lines: string[], I: string): boolean {
  if (ctx._inAsyncTryCatch && ctx._asyncTryCatchDivert !== null && ctx._asyncTryCatchK !== null) {
    const pre: string[] = [];
    const post: string[] = [];
    const errC = ctx._selfE(s.value, { pre, post });
    // #437: same move point as the sync paths — the payload flies into the
    // try slot / self->_result, the source ident is dead for the frame.
    ctx._markThrowMoved(s.value);
    for (const l of pre) lines.push(I + l);
    const K = ctx._asyncTryCatchK;
    const marker = `__TSC_ASYNC_THROW_${K}_${ctx.tempCount++}__`;
    ctx._asyncThrowSites.push({ k: K, marker, errC, stmt: s, value: s.value, errCls: _thrownClassOf(ctx, s.value) });
    lines.push(`${I}${marker}`);
    // #371: the ctor retained the message — drop the _arg_N temp's floating
    // ref between the marker and the divert (the slot rewrite consumes the
    // marker line only).
    for (const l of post) lines.push(I + l);
    lines.push(`${I}${ctx._asyncTryCatchDivert};`);
    return false;
  }
  const sctx = ctx._selfCtx;
  if (sctx?.hasThrows && sctx.resultCType) {
    const dstNames = sctx.throwsNames ?? [sctx.throwsKey!];
    const cls = _thrownClassOf(ctx, s.value);
    if (!cls || !dstNames.includes(cls)) {
      // Closes a silent hole: the thrown class used to be written into
      // self->_result verbatim — a foreign struct for single-class throws,
      // invalid C for unions (assigning e.g. `ErrA` to `_ErrUnion_K`).
      throw ctx.errorCode('E415', s, { detail: `TypeError: thrown class '${cls ?? '<unknown>'}' is not covered by '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNames.join(' | ')}'` });
    }
    const pre: string[] = [];
    const post: string[] = [];
    const errC = ctx._selfE(s.value, { pre, post });
    // #437: propagation moves the payload into self->_result — mark the
    // thrown ident moved so later reads in the same state are E002.
    ctx._markThrowMoved(s.value);
    for (const l of pre) lines.push(I + l);
    const payload = _repackErrFor([cls], errC, dstNames)!;
    lines.push(`${I}self->_result = (${sctx.resultCType}){.ok = false, .error = ${payload}};`);
    // #371: same release as above — after the result write, before the
    // cleanup goto/return takes the flow away.
    for (const l of post) lines.push(I + l);
    // The new error is already materialized in self->_result, so live try
    // slots can be flushed now (throw e skips — ownership moves up, #354)
    ctx._emitLiveSlotFrees(lines, I, s.value);
    if (sctx.hasCleanup) {
      lines.push(`${I}goto _cleanup;`);
    } else {
      lines.push(`${I}self->_done = true;`);
      lines.push(`${I}return;`);
    }
    return true;
  }
  throw ctx.errorCode('E415', s, { detail: `function "${ctx.currentFuncName ?? '<function>'}" throws but does not declare "throws"` });
}

// A sync (non-awaited) call to a throws function inside an async body
// (#374c). Neither machinery owns it: the await path never sees the call,
// and the sync fallthrough either refuses the pose (E415 from the
// bare-call/assignment checks) or silently assigns the whole Result struct
// where the value belongs — `.ok` unchecked, catch arms dead, invalid C.
// Route it explicitly: the call lands in a local `Result_* _res_N` slot,
// the error diverts exactly the way a `throw` diverts (a marker line inside
// a try, rewritten into a conditional slot move once the try's bind slot is
// known; `self->_result` propagation outside), and the happy path extracts
// `.value` into the target. Poses: `const/let v = call()`, `v = call()`
// (Ident LHS), bare `call();` — Ident callees only; throws methods keep
// their sync E415. Returns true when the statement was handled here.
export function _emitAsyncSyncThrowsCall(ctx: CodeGenContext, stmt: Stmt, lines: string[], I: string): boolean {
  let callExpr: Expression | null = null;
  let pose: 'vardecl' | 'assign' | 'bare' = 'bare';
  let varName: string | null = null;
  let varKind: 'let' | 'const' | 'var' | undefined;
  let assignLeft: Expression | null = null;
  if (stmt.kind === 'VarDecl') {
    if (stmt.init?.kind !== 'Call') return false;
    callExpr = stmt.init;
    pose = 'vardecl';
    varName = stmt.name;
    varKind = stmt.varKind;
  } else if ((stmt as unknown as { kind?: string }).kind === 'ExprStmt') {
    const e = (stmt as unknown as { expr?: Expression }).expr;
    const ea = e as unknown as { kind?: string; op?: string; left?: Expression; right?: Expression } | undefined;
    if (ea?.kind === 'Assign' && ea.op === '=' && ea.right?.kind === 'Call' && ea.left?.kind === 'Ident') {
      callExpr = ea.right;
      pose = 'assign';
      varName = (ea.left as unknown as { name: string }).name;
      assignLeft = ea.left;
    } else if (e?.kind === 'Call') {
      callExpr = e;
      pose = 'bare';
    } else {
      return false;
    }
  } else {
    return false;
  }
  const callee = (callExpr as Call).callee;
  if (callee?.kind !== 'Ident') return false;
  const sym = ctx.lookup(callee.name);
  if (!sym?._isThrowsFunc) return false;

  const sctx = ctx._selfCtx;
  const resultType = sym._resultType ?? 'int';
  const isVoid = sym._resultIsVoid ?? true;
  const valType = sym._resultValueType ?? null;
  const errTypes = (sym._resultErrTypes ?? []) as string[];
  const errCls = errTypes[0] ?? '';

  // The call itself into a local Result slot
  const resName = `_res_${ctx.tempCount++}`;
  const pre: string[] = [];
  const callC = ctx._selfE(callExpr, { pre });
  for (const l of pre) lines.push(I + l);
  lines.push(`${I}${resultType} ${resName} = ${callC};`);

  // Error route: marker line inside a try (rewritten by the try emitter),
  // self->_result propagation outside — same shape as _emitAsyncThrowStmt
  if (ctx._inAsyncTryCatch && ctx._asyncTryCatchDivert !== null && ctx._asyncTryCatchK !== null) {
    const K = ctx._asyncTryCatchK;
    const marker = `__TSC_ASYNC_CALLDIVERT_${K}_${ctx.tempCount++}__`;
    ctx._asyncCallDivertSites.push({ k: K, marker, resName, resultType, errCls, fnName: callee.name, stmt, errNames: errTypes });
    lines.push(`${I}${marker}`);
  } else if (sctx?.hasThrows && sctx.resultCType) {
    const dstNames = sctx.throwsNames ?? [sctx.throwsKey!];
    if (!_coversAll(dstNames, errTypes)) {
      throw ctx.errorCode('E415', stmt, { detail: `TypeError: '${callee.name}()' throws ${errTypes.join(' | ')} which is not covered by '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNames.join(' | ')}': catch it with try/catch or declare a compatible throws` });
    }
    const payload = _repackErrFor(errTypes, `${resName}.error`, dstNames);
    if (payload === null) {
      throw ctx.errorCode('E415', stmt, { detail: `TypeError: the error union of '${callee.name}()' cannot be repacked into '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNames.join(' | ')}' (differently-composed unions): declare matching error classes` });
    }
    lines.push(`${I}if (!${resName}.ok) {`);
    lines.push(`${I}    self->_result = (${sctx.resultCType}){.ok = false, .error = ${payload}};`);
    // The error is materialized in self->_result — flush live try slots
    ctx._emitLiveSlotFrees(lines, I + '    ');
    if (sctx.hasCleanup) {
      lines.push(`${I}    goto _cleanup;`);
    } else {
      lines.push(`${I}    self->_done = true;`);
      lines.push(`${I}    return;`);
    }
    lines.push(`${I}}`);
  } else {
    throw ctx.errorCode('E415', stmt, { detail: `TypeError: throws call '${callee.name}()' inside async function '${ctx.currentFuncName ?? '<function>'}' requires error handling: use try/catch or declare 'throws' on the function` });
  }

  // Happy path: the value arm moves out of the Result (Result_free never
  // frees it — the target becomes the single owner, sync parity)
  if (pose === 'vardecl' && !isVoid && varName) {
    const isPtr = !!valType && valType.endsWith(' *');
    if (sctx?.promoted.has(varName)) {
      // #433: release-on-overwrite — the same owner contract as the await
      // extraction site; a loop re-runs this call every round
      const relOld = _selfSlotReleaseOld(ctx, varName);
      if (relOld) lines.push(`${I}${relOld}`);
      lines.push(`${I}self->${varName} = ${resName}.value;`);
      ctx.define(varName, { ctype: valType!, varKind: varKind ?? 'const', isPointer: isPtr });
    } else {
      const qualifier = (varKind === 'const' && valType !== 'String') ? 'const ' : '';
      lines.push(`${I}${qualifier}${valType} ${varName} = ${resName}.value;`);
      ctx.define(varName, { ctype: valType!, varKind: varKind ?? 'const', isPointer: isPtr });
    }
  } else if (pose === 'assign' && varName && !isVoid) {
    const lhsC = ctx._selfE(assignLeft!);
    // Re-assigning an owned String: release the old value first (sync parity)
    if (ctx.inferType(assignLeft!) === 'String') {
      lines.push(`${I}tsc_string_release(${lhsC});`);
    }
    lines.push(`${I}${lhsC} = ${resName}.value;`);
  } else {
    // Bare/void pose: nobody moved the value arm — release owned payloads
    if (!isVoid && valType) {
      const rel = droppedValueRelease(ctx, valType, `${resName}.value`);
      if (rel) lines.push(`${I}if (${resName}.ok) { ${rel} }`);
    }
  }
  return true;
}

// Copy call arguments into the callee's state frame — user async fns take no
// C parameters in their poll fn; params live as struct fields. Without this
// the callee polls a zero-filled frame and never sees the caller's values.
// #382 Ф4: an async method's receiver rides the same frame as a `_this`
// field — written first (a method may have no args, the receiver always
// copies).
function copyAwaitArgs(ctx: CodeGenContext, ai: { kind: string; name?: string | null; args?: Argument[]; thisC?: string }, lines: string[], I: string, awaitIdx: number, slotExpr?: string) {
    if (ai.kind !== 'async' || !ai.name) return;
    // #403: slotExpr retargets the copies from the frame's _await_N slot to
    // any state-struct lvalue (a static background task slot)
    const slot = slotExpr ?? `self->_await_${awaitIdx}`;
    if (ai.thisC) lines.push(`${I}${slot}._this = ${ai.thisC};`);
    if (!ai.args?.length) return;
    const sub = ctx._asyncFuncs.get(ai.name);
    const params = (sub as { params?: { name?: string }[] } | undefined)?.params;
    if (!params?.length) return;
    for (let k = 0; k < params.length && k < ai.args.length; k++) {
        const p = params[k];
        const a = ai.args[k];
        if (!a?.expr || !p?.name) continue;
        // pre-only: the assignment moves ownership into the state field.
        // Post-cleanups (temp release) would leave a dangling pointer in the
        // frame — the field copy does not retain. Leaks stay for scope-exit
        // refactor (#354), matching the sync throw emission which inlines
        // the temp into the initializer without releasing either.
        const pre: string[] = [];
        const argC = ctx._selfE(a.expr, { pre });
        for (const l of pre) lines.push(I + l);
        lines.push(`${I}${slot}.${p.name} = ${argC};`);
    }
}

// Same, for a Promise.all/allSettled/race/any item expression
function copyAwaitItemArgs(ctx: CodeGenContext, itemExpr: Expression | null | undefined, lines: string[], I: string, awaitIdx: number) {
    if (itemExpr?.kind !== 'Call') return;
    if (itemExpr.callee?.kind === 'Ident') {
        copyAwaitArgs(ctx, { kind: 'async', name: itemExpr.callee.name, args: itemExpr.args }, lines, I, awaitIdx);
        return;
    }
    // #382 Ф4: async method item — re-resolve through _awaitInfoOf so the
    // receiver expression (thisC) is computed the same way as a direct await.
    if (itemExpr.callee?.kind === 'Member') {
        const ai = ctx._awaitInfoOf({ kind: 'Await', expr: itemExpr } as Await);
        if (ai?.kind === 'async') copyAwaitArgs(ctx, ai, lines, I, awaitIdx);
    }
}

// #403: emission of a `spawn(task(args));` site — one static slot per site
// (embassy-style single-slot task). A respawn of a still-running site
// suspends the caller until the previous run finishes (serialization, no
// panic); a free site is initialized eagerly in place and the caller
// continues in the same poll step.
function _emitSpawnCallSite(ctx: CodeGenContext, call: Call, s: Stmt, lines: string[], actx: AsyncEmitCtx, I: string) {
    const callee = call.callee as Ident;
    // The forward-pull ran in _emitAsyncFuncEntry's _pullStoredCallees walk
    // (#409 pattern), so by poll-body time the callee is registered — pulling
    // here instead would wipe the spawner's per-function registries mid-walk.
    const sub: AsyncSub | undefined = ctx._asyncFuncs.get(callee.name);
    if (!sub) {
      throw ctx.errorCode('E415', s, { detail: `TypeError: spawn(task()) expects a call of an 'async' function — '${callee.name}' is not async` });
    }
    if (sub.throwsKey || sub.throwsNames?.length) {
      throw ctx.errorCode('E415', s, { detail: `TypeError: cannot spawn a 'throws' function fire-and-forget — the background error channel has no observer; use spawn { } (thread form) with await t.join(), or drop 'throws' from the task signature` });
    }
    if (sub.resultCType != null) {
      throw ctx.errorCode('E415', s, { detail: `TypeError: cannot spawn a task returning '${sub.resultTSName ?? `Promise<${sub.resultCType}>`}' fire-and-forget — the result is never observed and owning values would leak; declare the task as 'Promise<void>' or await it instead` });
    }
    // The task outlives the spawning frame — a borrowed parameter would be
    // dangling by the first poll after the frame is gone.
    for (const p of ((sub as unknown as { params?: { name?: string; typeAnn?: TypeRef | null }[] }).params ?? [])) {
      if (p.typeAnn?.kind === 'TypeRef' && (p.typeAnn.name === 'Ref' || p.typeAnn.name === 'Mut')) {
        throw ctx.errorCode('E415', s, { detail: `TypeError: parameter '${p.name}' of '${callee.name}' is a borrow (${p.typeAnn.name}<T>) — a background task outlives the frame that spawned it, the borrow would dangle` });
      }
    }

    const idx = ctx._bgTaskCount++;
    const slot = `_bg_task_${idx}`;
    // Static slot in BSS: zero-init state + a started flag so the driver
    // never polls (and thereby starts) a task that was never spawned.
    ctx.topLevel.push(`static ${sub.stateType} ${slot};`);
    ctx.topLevel.push(`static bool ${slot}_started;`);
    ctx._bgTasks.push({ slot, stateType: sub.stateType, pollFn: sub.pollFn });

    // Resume point BEFORE the busy check (the join-await re-entry pattern):
    // a suspended respawn re-evaluates the check on every poll.
    lines.push(`${I}self->_state = ${actx.nextCase};`);
    lines.push(`        case ${actx.nextCase}:`);
    actx.nextCase++;
    lines.push(`${I}if (${slot}_started && !${slot}._done) return;`);
    lines.push(`${I}${slot} = (${sub.stateType}){0};`);
    copyAwaitArgs(ctx, { kind: 'async', name: callee.name, args: call.args }, lines, I, -1, slot);
    lines.push(`${I}${slot}_started = true;`);
}

export function _emitAsyncStmt(ctx: CodeGenContext, s: Stmt, lines: string[], actx: AsyncEmitCtx, I: string) {
    if (!s) return;

    // ── spawn VarDecl: emit call site using pre-emitted env/fn ──
    if (s.kind === 'VarDecl' && s.init?.kind === 'Spawn') {
      const si = ctx._selfCtx?.spawnInfos?.find((info: SpawnInfo) => info.userVar === s.name);
      if (!si) return;
      // Patch previous line (e.g. "        case 0:") to open a block
      if (lines.length > 0) lines[lines.length - 1] += ' {';
      // Throwing spawn: the env pointer lives in the state frame — the join
      // reads env->result and frees env after tsc_thread_join (#354)
      const envRef = si.throwsTypeName ? `self->${si.envVar}` : si.envVar;
      if (si.throwsTypeName) {
        lines.push(`${I}self->${si.envVar} = malloc(sizeof(${si.envType}));`);
      } else {
        lines.push(`${I}${si.envType} *${si.envVar} = malloc(sizeof(${si.envType}));`);
      }
      // #358: captures of the fn's own params/locals are state-frame fields
      // (collected during the scan phase) — init from self->, not a bare
      // local (there is none in the poll body). String buffers (the capture
      // itself or class fields) are shared with the frame field: retain here,
      // release where env dies (worker end for non-throws, join for throws).
      for (const fv of si.freeVars) {
        const src = fv.selfField ? `self->${fv.name}` : fv.name;
        lines.push(`${I}${envRef}->${fv.name} = ${src};`);
      }
      for (const l of _captureOwnershipLines(ctx, envRef, si.freeVars, 'retain')) lines.push(`${I}${l}`);
      lines.push(`${I}self->${si.threadVar} = tsc_thread_spawn(${si.fnName}, ${envRef});`);
      lines.push(`${I}self->_state = ${actx.nextCase};`);
      lines.push('        }');
      lines.push(`        case ${actx.nextCase}:`);
      actx.nextCase++;
      ctx.define(s.name, { ctype: 'tsc_thread_t', varKind: s.varKind, _isThread: true });
      return;
    }

    // ── #403 spawn-call site: spawn(task(args)) registers a background
    // cooperative task — a static slot the main driver polls alongside the
    // async main state machine; the caller continues immediately. The parser
    // yields the call form as a bare Spawn statement (no ExprStmt wrapper —
    // that is the expression grammar's `spawn { }` path).
    if (s.kind === 'Spawn' && (s as unknown as { call?: Call | null }).call) {
      _emitSpawnCallSite(ctx, (s as unknown as { call: Call }).call, s, lines, actx, I);
      return;
    }

    // ── stored promise VarDecl (#362 p.2): `const p = a()` defers the call —
    // nothing to emit here; `await p` resolves the deferred name, reserves a
    // state slot and starts the call. #398 Ф3/3: a deferred alias
    // (`const q = p`) is the same stored call under another name — same skip.
    // ──
    if (s.kind === 'VarDecl' &&
        ((s.init?.kind === 'Call' && s.init.callee?.kind === 'Ident') || s.init?.kind === 'Ident') &&
        ctx._deferredPromises.has(s.name)) {
      return;
    }

    // ── await in VarDecl ──
    if (s.kind === 'VarDecl' && s.init?.kind === 'Await') {
      ctx._checkAwaitTarget(s.init);
      ctx._checkBorrowsAcrossAwait(s.init);
      const ai = ctx._awaitInfoOf(s.init);
      if (!ai) return;

      // #398 Ф3: eager await — the promise is already resolved; extract the
      // value in place. No state slot (the scan skips it), no case
      // transition: this await cannot yield, so nothing here resumes twice.
      if (ai.kind === 'eager' || ai.kind === 'eager-direct') {
        const rhs = ai.kind === 'eager'
          ? `${ctx._selfCtx!.promoted.has(ai.name!) ? `self->${ai.name}` : ai.name}._result`
          : (ai.args?.[0]?.expr ? ctx._selfE(ai.args[0].expr) : '0');
        if (ai.resultCType) {
          if (ctx._selfCtx!.promoted.has(s.name)) {
            lines.push(`${I}self->${s.name} = ${rhs};`);
          } else {
            lines.push(`${I}${ai.resultCType} ${s.name} = ${rhs};`);
          }
          ctx.define(s.name, { ctype: ai.resultCType, varKind: s.varKind, isPointer: ai.resultCType.endsWith(' *') });
        }
        return;
      }

      // Promise.all bound to a single variable (#362 p.3): homogeneous items
      // bind to an Array_T view over the <name>_data[N] frame field scanned
      // above — a non-owning view (capacity = 0, tsc_array_free skips it).
      // Heterogeneous value types still require the destructured form.
      if (ai.kind === 'promise-all') {
        _validatePromiseGroupItems(ctx, ai, s);
        const valTypes: (string | null)[] = (ai.items ?? []).map((item: { expr?: Expression }) => {
          const callName = _awaitItemCallNameResolved(ctx, item?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            return sub.resultCType?.startsWith('Result_') ? (sub.innerResultCType ?? null) : (sub.resultCType ?? null);
          }
          // #398 F3/4: an eager item's inner type joins the homogeneity
          // check — its extracted value lands in the same _data frame field.
          const eager = _eagerItemInfo(ctx, item?.expr);
          return eager && !eager.rejected ? eager.inner : null;
        });
        const first = valTypes[0] ?? null;
        if (!ai.items?.length || !first || valTypes.some((t) => t !== first)) {
          const seen = valTypes.length ? valTypes.map((t) => t ?? 'void').join(', ') : 'void';
          throw ctx.errorCode('E415', s, { detail: `TypeError: Promise.all() items have heterogeneous value types (${seen}) — destructure the group: 'const [x, y] = await Promise.all([...])'` });
        }
        const subOf = (j: number): AsyncSub | null => {
          const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
          return callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) ?? null : null;
        };
        // #398 F3/4: eager items take no state slot (the slot-sync invariant)
        // — decouple the slot index from the positional j with a map.
        const slotOf: number[] = [];
        for (let j = 0; j < ai.items.length; j++) {
          const sub = subOf(j);
          if (sub) {
            const idx = actx.awaitIdx++;
            slotOf.push(idx);
            lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
            copyAwaitItemArgs(ctx, ai.items[j]?.expr, lines, I, idx);
          } else {
            slotOf.push(-1);
          }
        }
        // An all-eager group cannot yield — no transition, no poll step.
        if (slotOf.some((v) => v >= 0)) ctx._emitAsyncTransition(lines, actx, I);
        const notDone: string[] = [];
        for (let j = 0; j < ai.items.length; j++) {
          const callName = _awaitItemCallNameResolved(ctx, ai.items[j]?.expr);
          const sub = subOf(j);
          if (sub) {
            lines.push(`${I}${sub.pollFn}(&self->_await_${slotOf[j]});`);
            notDone.push(`!self->_await_${slotOf[j]}._done`);
            actx.awaitMeta.push({ idx: slotOf[j], name: callName });
          }
        }
        if (notDone.length) lines.push(`${I}if (${notDone.join(' || ')}) return;`);
        // Fail-fast before any .value read — same as the destructured form (#354)
        for (let j = 0; j < ai.items.length; j++) {
          const callName = _awaitItemCallNameResolved(ctx, ai.items[j]?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) ?? null : null;
          if (!sub?.throwsKey) continue;
          const sib = _groupSiblingReleases(ctx, ai.items.length, slotOf, subOf, j);
          if (!ctx._inAsyncTryCatch) {
            _emitAsyncAutoprop(ctx, slotOf[j], lines, I, callName, s, sib);
          } else if (ctx._asyncTryCatchDivert) {
            lines.push(`${I}if (!self->_await_${slotOf[j]}._result.ok) ${ctx._asyncTryCatchDivert};`);
            _recordDivertSite(ctx, lines, I, slotOf[j], callName, s, sib);
          }
        }
        for (let j = 0; j < ai.items.length; j++) {
          const sub = subOf(j);
          // #445: release-on-overwrite for the fixed backing array — each
          // loop round repopulates every element; the old value would leak.
          const relOld = sub
            ? droppedValueRelease(ctx, sub.resultCType?.startsWith('Result_') ? (sub.innerResultCType ?? '') : (sub.resultCType ?? ''), `self->${s.name}_data[${j}]`)
            : null;
          if (relOld) lines.push(`${I}${relOld}`);
          if (sub) {
            const needsUnwrap = sub.resultCType?.startsWith('Result_');
            const rhs = needsUnwrap
              ? `self->_await_${slotOf[j]}._result.value`
              : `self->_await_${slotOf[j]}._result`;
            lines.push(`${I}self->${s.name}_data[${j}] = ${rhs};`);
          } else {
            // #398 F3/4: eager item — extract the resolved value in place.
            lines.push(`${I}self->${s.name}_data[${j}] = ${_eagerItemValueC(ctx, ai.items[j]?.expr)};`);
          }
        }
        const elemIdent = ctx.cTypeToIdent(first);
        lines.push(`${I}self->${s.name} = (Array_${elemIdent}){.data = self->${s.name}_data, .length = ${ai.items.length}, .capacity = 0};`);
        // #422: the slot array's data lives in the state machine (capacity 0)
        // — flag it so growth mutators reject (E426) instead of realloc'ing
        // the machine's storage.
        ctx.define(s.name, { ctype: `Array_${elemIdent}`, varKind: s.varKind, isPointer: false, arrElemCType: first,
                             isArray: true, _borrowedData: true });
        return;
      }

      // Promise.allSettled bound to a single variable: only the destructured
      // form is supported — a settled tuple type is not a single value
      // (#355 p.12, still true after #362 p.3)
      if (ai.kind === 'promise-allSettled') {
        throw ctx.errorCode('E415', s, { detail: `TypeError: Promise.allSettled() result must be destructured — 'const [x, y] = await Promise.allSettled([...])'; binding the whole group to a variable is not supported yet` });
      }
      _validatePromiseGroupItems(ctx, ai, s);

      // Promise.race / Promise.any: poll all, take first done's result
      if (ai.kind === 'promise-race' || ai.kind === 'promise-any') {
        const baseIdx = actx.awaitIdx;
        const doneConds: { idx: number; sub: AsyncSub }[] = [];
        for (const item of ai!.items!) {
          const callName = _awaitItemCallNameResolved(ctx, item?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            const idx = actx.awaitIdx++;
            lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
            copyAwaitItemArgs(ctx, item?.expr, lines, I, idx);
            doneConds.push({ idx: baseIdx + doneConds.length, sub });
          }
        }
        ctx._emitAsyncTransition(lines, actx, I);
        for (const { idx, sub } of doneConds) lines.push(`${I}${sub.pollFn}(&self->_await_${idx});`);
        if (doneConds.length) {
          lines.push(`${I}if (${doneConds.map(({ idx }) => `!self->_await_${idx}._done`).join(' && ')}) return;`);
        }
        if (ai.resultCType) {
          let rhs = `self->_await_${doneConds[doneConds.length - 1].idx}._result`;
          for (let j = doneConds.length - 2; j >= 0; j--) {
            rhs = `self->_await_${doneConds[j].idx}._done ? self->_await_${doneConds[j].idx}._result : ${rhs}`;
          }
          if (ctx._selfCtx!.promoted.has(s.name)) {
            lines.push(`${I}self->${s.name} = ${rhs};`);
          } else {
            lines.push(`${I}${ai.resultCType} ${s.name} = ${rhs};`);
          }
        }
        if (ai.resultCType) ctx.define(s.name, { ctype: ai.resultCType, varKind: s.varKind, isPointer: ai.resultCType.endsWith(' *') });
        return;
      }

      // #398 Ш3: slot allocation — repeat-await sites of one stored canon
      // share the slot that runs the deferred call (idempotent re-await)
      let awaitIdx: number;
      let isStoredSite = false;
      if (ai.storedCanon !== undefined) {
        isStoredSite = true;
        const existing = ctx._storedSlotOf.get(ai.storedCanon);
        if (existing !== undefined) awaitIdx = existing;
        else { awaitIdx = actx.awaitIdx++; ctx._storedSlotOf.set(ai.storedCanon, awaitIdx); }
      } else {
        awaitIdx = actx.awaitIdx++;
      }
      // Only canons with ≥2 sites need the guard; a single site inits plainly
      const isRepeatSite = isStoredSite && ctx._storedRepeat.has(ai.storedCanon!);

      if (ai.kind === 'sleep') {
        const argC = ctx._selfE(ai.args?.[0]?.expr);
        lines.push(`${I}self->_await_${awaitIdx} = tsc_sleep_awaitable(${argC});`);
      } else if (ai.kind === 'net-fetch') {
        // fetch(url, opts?) — special handling for options object
        const urlArg = ai.args?.[0]?.expr;
        const urlC = urlArg ? ctx._selfE(urlArg) : 'STR_LIT("")';
        const optsArg = ai.args?.[1]?.expr;
        if (optsArg && optsArg.kind === 'ObjLit') {
          // Wrap case in {} for local opts var
          if (lines.length > 0) lines[lines.length - 1] += ' {';
          const optsIdx = ctx._fetchOptsCount ?? 0;
          ctx._fetchOptsCount = optsIdx + 1;
          const optsVar = `_opts_${optsIdx}`;
          const optsFields = (optsArg.props ?? []).map((p: ObjLitProp) => `.${p.key} = ${ctx._selfE(p.value)}`);
          lines.push(`${I}TscFetchOptions ${optsVar} = { ${optsFields.join(', ')} };`);
          lines.push(`${I}self->_await_${awaitIdx} = tsc_fetch_async(${urlC}, &${optsVar});`);
          lines.push(`${I}self->_state = ${actx.nextCase};`);
          lines.push(`${I}/* fall through */`);
          lines.push('        }');
          lines.push(`        case ${actx.nextCase}:`);
          actx.nextCase++;
        } else {
          lines.push(`${I}self->_await_${awaitIdx} = tsc_fetch_async(${urlC}, NULL);`);
          ctx._emitAsyncTransition(lines, actx, I);
        }
      } else if (ai.initFn) {
        const callArgs = [...(ai.rawArgs ?? [])];
        for (const arg of (ai.args ?? [])) {
          const argExpr = arg?.expr;
          if (!argExpr) continue;
          const argC = ctx._selfE(argExpr);
          const argType = ctx.inferType(argExpr);
          if (argType === 'Array_u8' || argType?.startsWith('Array_')) {
            callArgs.push(`${argC}.data`, `${argC}.length`);
          } else {
            callArgs.push(argC);
          }
        }
        lines.push(`${I}self->_await_${awaitIdx} = ${ai.initFn}(${callArgs.join(', ')});`);
        ctx._emitAsyncTransition(lines, actx, I);
      } else if (ai.kind === 'extern') {
        // #398 Ш2: no slot init — the extern call in the poll case assigns
        // the by-value Promise struct itself (poll = re-invoke until _done)
        ctx._emitAsyncTransition(lines, actx, I);
      } else if (isRepeatSite) {
        // #398 Ш3: the first site to reach the shared slot starts the call;
        // a repeat await finds it settled and just re-reads the result
        lines.push(`${I}if (!self->_aw_started_${awaitIdx}) {`);
        lines.push(`${I}    self->_await_${awaitIdx} = (${ai.stateType}){0};`);
        copyAwaitArgs(ctx, ai, lines, `${I}    `, awaitIdx);
        lines.push(`${I}    self->_aw_started_${awaitIdx} = true;`);
        lines.push(`${I}}`);
        ctx._emitAsyncTransition(lines, actx, I);
      } else {
        lines.push(`${I}self->_await_${awaitIdx} = (${ai.stateType}){0};`);
        copyAwaitArgs(ctx, ai, lines, I, awaitIdx);
        ctx._emitAsyncTransition(lines, actx, I);
      }
      if (ai.kind === 'extern') {
        const callArgs = (ai.args ?? []).map(a => (a?.expr ? ctx._selfE(a.expr) : null)).filter(a => a !== null).join(', ');
        lines.push(`${I}self->_await_${awaitIdx} = ${ai.name}(${callArgs});`);
      } else {
        lines.push(`${I}${ai.pollFn}(&self->_await_${awaitIdx});`);
      }
      lines.push(`${I}if (!self->_await_${awaitIdx}._done) return;`);
      actx.awaitMeta.push({ idx: awaitIdx, name: ai.kind === 'async' ? (ai.name ?? null) : null });
      if (ai.isResult) {
        if (!ctx._inAsyncTryCatch) {
          _emitAsyncAutoprop(ctx, awaitIdx, lines, I, ai.kind === 'async' ? (ai.name ?? null) : null, s);
        } else if (ctx._asyncTryCatchDivert) {
          // Inside a try: never run the try tail on the zero-filled union —
          // divert straight to the catch / propagate path
          lines.push(`${I}if (!self->_await_${awaitIdx}._result.ok) ${ctx._asyncTryCatchDivert};`);
          _recordDivertSite(ctx, lines, I, awaitIdx, ai.kind === 'async' ? (ai.name ?? null) : null, s);
        }
        if (ctx._selfCtx!.promoted.has(s.name) && ai.resultCType) {
          // #432: release-on-overwrite — a promoted slot is an owner, and the
          // extraction overwrites whatever it held (a loop repopulates it
          // every round). No-op on the zero-filled first round.
          const relOld = _selfSlotReleaseOld(ctx, s.name);
          if (relOld) lines.push(`${I}${relOld}`);
          lines.push(`${I}self->${s.name} = self->_await_${awaitIdx}._result.value;`);
        } else if (ai.resultCType) {
          lines.push(`${I}${ai.resultCType} ${s.name} = self->_await_${awaitIdx}._result.value;`);
        }
      } else if (ai.resultCType) {
        // takeFn: the awaitable's _result is not the final value (readLine
        // folds its _eof flag into opt_String, #331 step B)
        const rhs = ai.takeFn
          ? `${ai.takeFn}(&self->_await_${awaitIdx})`
          : `self->_await_${awaitIdx}._result`;
        if (ctx._selfCtx!.promoted.has(s.name)) {
          lines.push(`${I}self->${s.name} = ${rhs};`);
        } else {
          lines.push(`${I}${ai.resultCType} ${s.name} = ${rhs};`);
        }
      }
      // Define var in scope so subsequent expressions can infer its type
      if (ai.resultCType) ctx.define(s.name, { ctype: ai.resultCType, varKind: s.varKind, isPointer: ai.resultCType.endsWith(' *') });
      return;
    }

    // ── await in VarDestructArr (const [x,y] = await Promise.all([...])) ──
    if (s.kind === 'VarDestructArr' && s.init?.kind === 'Await') {
      ctx._checkAwaitTarget(s.init);
      ctx._checkBorrowsAcrossAwait(s.init);
      const ai = ctx._awaitInfoOf(s.init);
      // #398 Ф3: an eager promise settles with a single value — there is no
      // tuple to destructure. Without this the promise-* filter below fell
      // through silently and the pattern elements never got declared.
      if (ai && (ai.kind === 'eager' || ai.kind === 'eager-direct')) {
        throw ctx.errorCode('E415', s, { detail: `TypeError: cannot destructure an eager promise — await it into a variable ('const v = await p')` });
      }
      if (!ai || !ai.kind.startsWith('promise-')) return;
      _validatePromiseGroupItems(ctx, ai, s);
      const patElems = s.pattern as unknown as (ArrayPatternElement | null)[];

      // Promise.race / Promise.any in destructured form (#362 p.4): the group
      // settles with a single value — the same poll-all + first-done
      // emission as the VarDecl form, bound to the single pattern element.
      if (ai.kind === 'promise-race' || ai.kind === 'promise-any') {
        const comb = ai.kind.slice('promise-'.length);
        const namedElems = (patElems || []).filter((e): e is ArrayPatternElement => !!e);
        if (namedElems.length > 1) {
          throw ctx.errorCode('E415', s, { detail: `TypeError: Promise.${comb}() settles with a single value — destructure with one pattern element: 'const [x] = await Promise.${comb}([...])'` });
        }
        const target = namedElems[0] ?? null;
        const baseIdx = actx.awaitIdx;
        const doneConds: { idx: number; sub: AsyncSub }[] = [];
        for (const item of ai!.items!) {
          const callName = _awaitItemCallNameResolved(ctx, item?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            const idx = actx.awaitIdx++;
            lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
            copyAwaitItemArgs(ctx, item?.expr, lines, I, idx);
            doneConds.push({ idx: baseIdx + doneConds.length, sub });
          }
        }
        ctx._emitAsyncTransition(lines, actx, I);
        for (const { idx, sub } of doneConds) lines.push(`${I}${sub.pollFn}(&self->_await_${idx});`);
        if (doneConds.length) {
          lines.push(`${I}if (${doneConds.map(({ idx }) => `!self->_await_${idx}._done`).join(' && ')}) return;`);
        }
        if (ai.resultCType && target) {
          let rhs = `self->_await_${doneConds[doneConds.length - 1].idx}._result`;
          for (let j = doneConds.length - 2; j >= 0; j--) {
            rhs = `self->_await_${doneConds[j].idx}._done ? self->_await_${doneConds[j].idx}._result : ${rhs}`;
          }
          if (ctx._selfCtx!.promoted.has(target.name!)) {
            lines.push(`${I}self->${target.name} = ${rhs};`);
          } else {
            lines.push(`${I}${ai.resultCType} ${target.name} = ${rhs};`);
          }
          ctx.define(target.name!, { ctype: ai.resultCType, varKind: s.varKind, isPointer: ai.resultCType.endsWith(' *') });
        }
        return;
      }

      // Promise.allSettled in destructured form (#362 p.4): every item
      // settles — the group never throws. Poll all, wait for ALL done and
      // bind each element its item's FULL _result (the Result_T_E union for
      // a throws item, the plain value otherwise) with no unwrap and no
      // ok-checks.
      if (ai.kind === 'promise-allSettled') {
        const baseIdx = actx.awaitIdx;
        for (let j = 0; j < ai!.items!.length; j++) {
          const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName)
            ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            const idx = actx.awaitIdx++;
            lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
            copyAwaitItemArgs(ctx, ai!.items![j]?.expr, lines, I, idx);
          }
        }
        ctx._emitAsyncTransition(lines, actx, I);
        const notDone: string[] = [];
        for (let j = 0; j < ai!.items!.length; j++) {
          const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName)
            ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            lines.push(`${I}${sub.pollFn}(&self->_await_${baseIdx + j});`);
            notDone.push(`!self->_await_${baseIdx + j}._done`);
          }
        }
        if (notDone.length) lines.push(`${I}if (${notDone.join(' || ')}) return;`);
        for (let j = 0; j < (patElems || []).length && j < ai!.items!.length; j++) {
          const elem = patElems[j];
          if (!elem) continue;
          const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName)
            ? ctx._asyncFuncs.get(callName) : null;
          if (!sub) continue;
          const rhs = `self->_await_${baseIdx + j}._result`;
          if (ctx._selfCtx!.promoted.has(elem.name!)) {
            lines.push(`${I}self->${elem.name} = ${rhs};`);
          } else {
            lines.push(`${I}${sub.resultCType || 'int32_t'} ${elem.name} = ${rhs};`);
          }
          ctx.define(elem.name!, { ctype: sub.resultCType || 'int32_t', varKind: s.varKind, isPointer: (sub.resultCType || '').endsWith(' *') });
        }
        return;
      }

      // #398 F3/4: eager promise-all items take no state slot — decouple the
      // slot index from the positional j with a map (-1 = eager hole).
      const slotOf: number[] = [];
      // Init all sub-states
      for (let j = 0; j < ai!.items!.length; j++) {
        const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
        const sub = callName && ctx._asyncFuncs?.has(callName)
          ? ctx._asyncFuncs.get(callName) : null;
        if (sub) {
          const idx = actx.awaitIdx++;
          slotOf.push(idx);
          lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
          copyAwaitItemArgs(ctx, ai!.items![j]?.expr, lines, I, idx);
        } else {
          slotOf.push(-1);
        }
      }
      // An all-eager group cannot yield — no transition, no poll step.
      if (slotOf.some((v) => v >= 0)) ctx._emitAsyncTransition(lines, actx, I);

      // Poll all + combined done check
      const notDone: string[] = [];
      for (let j = 0; j < ai!.items!.length; j++) {
        const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
        const sub = callName && ctx._asyncFuncs?.has(callName)
          ? ctx._asyncFuncs.get(callName) : null;
        if (sub) {
          lines.push(`${I}${sub.pollFn}(&self->_await_${slotOf[j]});`);
          notDone.push(`!self->_await_${slotOf[j]}._done`);
          // Record the item like any other await: the try's catch computes
          // its bind slot / free fn and its tryCanFail from awaitMeta (#354)
          actx.awaitMeta.push({ idx: slotOf[j], name: callName });
        }
      }
      if (notDone.length) lines.push(`${I}if (${notDone.join(' || ')}) return;`);

      // Failure handling BEFORE any .value read (#354): a failed item's
      // union must never be unwrapped. Inside a try every throws item emits
      // a plain divert and records a site — the try rewrites the non-bind
      // ones into a struct move into ITS bind slot once known (which may be
      // a later throws await outside this group, #355). Outside a try,
      // auto-propagate like any awaited Result.
      for (let j = 0; j < ai!.items!.length; j++) {
        const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
        const sub = callName && ctx._asyncFuncs?.has(callName)
          ? ctx._asyncFuncs.get(callName) : null;
        if (!sub?.throwsKey) continue;
        // #445: the other items' settled ok value arms die with this divert
        const sib = _groupSiblingReleases(ctx, ai!.items!.length, slotOf, (k: number) => {
          const cn = _awaitItemCallNameResolved(ctx, ai!.items![k]?.expr);
          return cn && ctx._asyncFuncs?.has(cn) ? ctx._asyncFuncs.get(cn) ?? null : null;
        }, j);
        if (!ctx._inAsyncTryCatch) {
          _emitAsyncAutoprop(ctx, slotOf[j], lines, I, callName, s, sib);
        } else if (ctx._asyncTryCatchDivert) {
          lines.push(`${I}if (!self->_await_${slotOf[j]}._result.ok) ${ctx._asyncTryCatchDivert};`);
          _recordDivertSite(ctx, lines, I, slotOf[j], callName, s, sib);
        }
      }

      // Assign results to destructured vars (unwrap .value for Result_T_Err types)
      // NOTE: VarDestructArr.pattern is an array at runtime (parser emits elems directly)
      for (let j = 0; j < (patElems || []).length; j++) {
        const elem = patElems[j];
        if (!elem) continue;
        const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
        const sub = callName && ctx._asyncFuncs?.has(callName)
          ? ctx._asyncFuncs.get(callName) : null;
        if (sub) {
          const needsUnwrap = sub.resultCType?.startsWith('Result_');
          const rhs = needsUnwrap
            ? `self->_await_${slotOf[j]}._result.value`
            : `self->_await_${slotOf[j]}._result`;
          if (ctx._selfCtx!.promoted.has(elem.name!)) {
            // #445: release-on-overwrite — the promoted slot owns its value
            // arm, a loop repopulates it every round.
            const relOld = _selfSlotReleaseOld(ctx, elem.name!);
            if (relOld) lines.push(`${I}${relOld}`);
            lines.push(`${I}self->${elem.name} = ${rhs};`);
          } else {
            let et;
            if (needsUnwrap) {
              // The value type identifier — from innerResultCType, not by
              // slicing the Result name: union keys (Result_v_ErrA_ErrB)
              // contain extra underscores and slice wrong (#356 p3).
              const valIdent = sub.innerResultCType
                ? ctx.cTypeToIdent(sub.innerResultCType)
                : sub.resultCType!.slice(7, sub.resultCType!.lastIndexOf('_'));
              et = ctx._arrIdentToCType(valIdent);
            } else {
              et = sub.resultCType || 'int32_t';
            }
            lines.push(`${I}${et} ${elem.name} = ${rhs};`);
          }
        } else {
          // #398 F3/4: eager item — bind the extracted value in place.
          const eager = _eagerItemInfo(ctx, ai!.items![j]?.expr);
          if (eager) {
            const rhs = _eagerItemValueC(ctx, ai!.items![j]?.expr)!;
            if (ctx._selfCtx!.promoted.has(elem.name!)) {
              // #445: same release-on-overwrite as sub items
              const relOld = _selfSlotReleaseOld(ctx, elem.name!);
              if (relOld) lines.push(`${I}${relOld}`);
              lines.push(`${I}self->${elem.name} = ${rhs};`);
            } else {
              lines.push(`${I}${eager.inner} ${elem.name} = ${rhs};`);
            }
            ctx.define(elem.name!, { ctype: eager.inner, varKind: s.varKind, isPointer: eager.inner.endsWith(' *') });
          }
        }
      }
      return;
    }

    // ── await in ExprStmt (no result) ──
    if (s.kind === 'ExprStmt' && s.expr?.kind === 'Await') {
      // Special case: await t.join() on a spawned thread handle
      const awaitInner = s.expr.expr;
      if (awaitInner?.kind === 'Call' && awaitInner.callee?.kind === 'Member' && awaitInner.callee.prop === 'join') {
        const tObj = awaitInner.callee.object;
        const joinVar = (tObj as Ident | undefined)?.name ?? '';
        const alias = ctx._selfCtx?.spawnVarAlias?.get(joinVar);
        const si = alias ? ctx._selfCtx?.spawnInfos?.find((info: SpawnInfo) => info.threadVar === alias) ?? null : null;
        if (alias) {
          lines.push(`${I}if (!tsc_thread_done(self->${alias})) return;`);
          lines.push(`${I}tsc_thread_join(self->${alias});`);
          // Throwing spawn: the worker stored the outcome in env->result and
          // left env alive for this join to observe (#355 p.13). The error
          // must NOT be dropped anymore: it moves out of env->result (a
          // payload move, not a Result move — the caller's value type may
          // differ) into the try slot, the caller's Result, or the compile
          // fails with E415. Non-throws spawns free env inside the worker —
          // only the throwing ones hand it to the join.
          if (si?.throwsTypeName) {
            const errCls = si.throwsTypeName;
            const envPtr = `self->${si.envVar}`;
            // #358: owned captures (String — its own or class fields,
            // retained at the spawn call site) are released wherever env
            // dies — both join exit paths here
            const capReleases = (ind: string) => _captureOwnershipLines(ctx, envPtr, si.freeVars, 'release').map((l) => ind + l);
            if (ctx._inAsyncTryCatch && ctx._asyncTryCatchDivert !== null && ctx._asyncTryCatchK !== null) {
              // In try: same marker mechanism as a throw — the destination
              // slot is only known after the try body is emitted. The marker
              // rewrites into `slot = {.ok = false, .error = env->result.error}`
              // (payload moves to the slot; free(env) releases only the
              // struct — the arm-end free owns the payload now).
              const K = ctx._asyncTryCatchK;
              const marker = `__TSC_ASYNC_THROW_${K}_${ctx.tempCount++}__`;
              ctx._asyncThrowSites.push({ k: K, marker, errC: `${envPtr}->result.error`, stmt: s, value: null, errCls });
              lines.push(`${I}if (!${envPtr}->result.ok) {`);
              lines.push(`${I}    ${marker}`);
              for (const r of capReleases(`${I}    `)) lines.push(r);
              lines.push(`${I}    free(${envPtr});`);
              lines.push(`${I}    ${ctx._asyncTryCatchDivert};`);
              lines.push(`${I}}`);
              for (const r of capReleases(I)) lines.push(r);
              lines.push(`${I}free(${envPtr});`);
              return;
            }
            const sctx = ctx._selfCtx;
            if (sctx?.hasThrows && sctx.resultCType) {
              const dstNames = sctx.throwsNames ?? [sctx.throwsKey!];
              if (!dstNames.includes(errCls)) {
                throw ctx.errorCode('E415', s, { detail: `TypeError: cannot observe the '${errCls}' thrown by this spawn in a function declared 'throws ${dstNames.join(' | ')}': the payload cannot move into a differently-typed Result — declare matching error classes` });
              }
              const payload = _repackErrFor([errCls], `${envPtr}->result.error`, dstNames)!;
              lines.push(`${I}if (!${envPtr}->result.ok) {`);
              lines.push(`${I}    self->_result = (${sctx.resultCType}){.ok = false, .error = ${payload}};`);
              for (const r of capReleases(`${I}    `)) lines.push(r);
              lines.push(`${I}    free(${envPtr});`);
              if (sctx.hasCleanup) {
                lines.push(`${I}    goto _cleanup;`);
              } else {
                lines.push(`${I}    self->_done = true;`);
                lines.push(`${I}    return;`);
              }
              lines.push(`${I}}`);
              for (const r of capReleases(I)) lines.push(r);
              lines.push(`${I}free(${envPtr});`);
              return;
            }
            throw ctx.errorCode('E415', s, { detail: `TypeError: spawn threw '${errCls}' but join() would drop the error here: the function does not declare 'throws' and there is no try/catch — catch the join with try/catch or declare the function 'throws ${errCls}'` });
          }
          return;
        }
      }
      ctx._checkAwaitTarget(s.expr);
      ctx._checkBorrowsAcrossAwait(s.expr);
      const ai = ctx._awaitInfoOf(s.expr);
      if (!ai) return;
      // #398 Ф3: eager await as a statement — nothing to wait for and the
      // value is discarded; the legality check already ran above.
      if (ai.kind === 'eager' || ai.kind === 'eager-direct') return;
      _validatePromiseGroupItems(ctx, ai, s);

      // Promise.all / allSettled / race / any as statement (no result capture)
      if (ai.kind === 'promise-all' || ai.kind === 'promise-allSettled' || ai.kind === 'promise-race' || ai.kind === 'promise-any') {
        // #398 F3/4: eager promise-all items take no state slot — the slot
        // index decouples from the positional j (slot map, -1 = eager hole).
        const slotOf: number[] = [];
        const subItems: { idx: number; sub: AsyncSub }[] = [];
        for (const item of ai!.items!) {
          const callName = _awaitItemCallNameResolved(ctx, item?.expr);
          const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
          if (sub) {
            const idx = actx.awaitIdx++;
            slotOf.push(idx);
            lines.push(`${I}self->_await_${idx} = (${sub.stateType}){0};`);
            copyAwaitItemArgs(ctx, item?.expr, lines, I, idx);
            subItems.push({ idx, sub });
          } else {
            slotOf.push(-1);
          }
        }
        // An all-eager group cannot yield — no transition, no poll step.
        if (subItems.length) ctx._emitAsyncTransition(lines, actx, I);
        const notDone: string[] = [];
        for (const { idx, sub } of subItems) {
          lines.push(`${I}${sub.pollFn}(&self->_await_${idx});`);
          notDone.push(`!self->_await_${idx}._done`);
        }
        if (notDone.length) {
          const op = ai.kind === 'promise-allSettled' ? ' || ' : ' && ';
          lines.push(`${I}if (${notDone.join(op)}) return;`);
        }
        // promise-all: a failed throws item fails the whole group (#355 p.12) —
        // the same contract as the destructured form: divert inside a try,
        // auto-propagate outside it. allSettled / race / any don't check .ok
        // (errors are values / first-wins), so only promise-all lands here.
        if (ai.kind === 'promise-all') {
          for (let j = 0; j < ai!.items!.length; j++) {
            const callName = _awaitItemCallNameResolved(ctx, ai!.items![j]?.expr);
            const sub = callName && ctx._asyncFuncs?.has(callName)
              ? ctx._asyncFuncs.get(callName) : null;
            if (!sub?.throwsKey) continue;
            const idx = slotOf[j];
            // Record the item like any other await: the try's catch computes
            // its bind slot / free fn and its tryCanFail from awaitMeta (#354)
            actx.awaitMeta.push({ idx, name: callName });
            if (!ctx._inAsyncTryCatch) {
              _emitAsyncAutoprop(ctx, idx, lines, I, callName, s);
            } else if (ctx._asyncTryCatchDivert) {
              lines.push(`${I}if (!self->_await_${idx}._result.ok) ${ctx._asyncTryCatchDivert};`);
              _recordDivertSite(ctx, lines, I, idx, callName, s);
            }
          }
        }
        return;
      }

      // #398 Ш3: slot allocation — repeat-await sites of one stored canon
      // share the slot that runs the deferred call (idempotent re-await)
      let awaitIdx: number;
      let isStoredSite = false;
      if (ai.storedCanon !== undefined) {
        isStoredSite = true;
        const existing = ctx._storedSlotOf.get(ai.storedCanon);
        if (existing !== undefined) awaitIdx = existing;
        else { awaitIdx = actx.awaitIdx++; ctx._storedSlotOf.set(ai.storedCanon, awaitIdx); }
      } else {
        awaitIdx = actx.awaitIdx++;
      }
      // Only canons with ≥2 sites need the guard; a single site inits plainly
      const isRepeatSite = isStoredSite && ctx._storedRepeat.has(ai.storedCanon!);

      if (ai.kind === 'sleep') {
        const argC = ctx._selfE(ai.args?.[0]?.expr);
        lines.push(`${I}self->_await_${awaitIdx} = tsc_sleep_awaitable(${argC});`);
      } else if (ai.initFn) {
        const callArgs = [...(ai.rawArgs ?? [])];
        for (const arg of (ai.args ?? [])) {
          const argExpr = arg?.expr;
          if (!argExpr) continue;
          const argC = ctx._selfE(argExpr);
          const argType = ctx.inferType(argExpr);
          if (argType === 'Array_u8' || argType?.startsWith('Array_')) {
            callArgs.push(`${argC}.data`, `${argC}.length`);
          } else {
            callArgs.push(argC);
          }
        }
        lines.push(`${I}self->_await_${awaitIdx} = ${ai.initFn}(${callArgs.join(', ')});`);
      } else if (ai.kind === 'extern') {
        // #398 Ш2: no slot init — the extern call in the poll case assigns
        // the by-value Promise struct itself (poll = re-invoke until _done)
      } else if (isRepeatSite) {
        // #398 Ш3: the first site to reach the shared slot starts the call;
        // a repeat await finds it settled and just re-reads the result
        lines.push(`${I}if (!self->_aw_started_${awaitIdx}) {`);
        lines.push(`${I}    self->_await_${awaitIdx} = (${ai.stateType}){0};`);
        copyAwaitArgs(ctx, ai, lines, `${I}    `, awaitIdx);
        lines.push(`${I}    self->_aw_started_${awaitIdx} = true;`);
        lines.push(`${I}}`);
      } else {
        lines.push(`${I}self->_await_${awaitIdx} = (${ai.stateType}){0};`);
        copyAwaitArgs(ctx, ai, lines, I, awaitIdx);
      }
      ctx._emitAsyncTransition(lines, actx, I);
      if (ai.kind === 'extern') {
        const callArgs = (ai.args ?? []).map(a => (a?.expr ? ctx._selfE(a.expr) : null)).filter(a => a !== null).join(', ');
        lines.push(`${I}self->_await_${awaitIdx} = ${ai.name}(${callArgs});`);
      } else {
        lines.push(`${I}${ai.pollFn}(&self->_await_${awaitIdx});`);
      }
      lines.push(`${I}if (!self->_await_${awaitIdx}._done) return;`);
      actx.awaitMeta.push({ idx: awaitIdx, name: ai.kind === 'async' ? (ai.name ?? null) : null });
      if (ai.isResult) {
        if (!ctx._inAsyncTryCatch) {
          // Statement-position await had NO ok check at all: the error was
          // dropped and the fn completed "successfully" (#351)
          _emitAsyncAutoprop(ctx, awaitIdx, lines, I, ai.kind === 'async' ? (ai.name ?? null) : null, s);
        } else if (ctx._asyncTryCatchDivert) {
          lines.push(`${I}if (!self->_await_${awaitIdx}._result.ok) ${ctx._asyncTryCatchDivert};`);
          _recordDivertSite(ctx, lines, I, awaitIdx, ai.kind === 'async' ? (ai.name ?? null) : null, s);
        }
        // #432: statement-position await drops the value arm — nobody moved
        // it, so the happy path releases it (the error path already left via
        // autoprop or divert). Mirrors the sync discard release.
        if (ai.resultCType) {
          const drel = droppedValueRelease(ctx, ai.resultCType, `self->_await_${awaitIdx}._result.value`);
          if (drel) lines.push(`${I}if (self->_await_${awaitIdx}._result.ok) { ${drel} }`);
        }
      }
      return;
    }

    // ── try/catch/finally with await ──
    if (s.kind === 'TryCatch') {
      const catchClause = s.catches?.[0];
      const hasCatch = !!catchClause;
      const savedInTryCatch = ctx._inAsyncTryCatch;
      const savedDivert = ctx._asyncTryCatchDivert;
      const savedK = ctx._asyncTryCatchK;
      const awaitBefore = actx.awaitIdx;
      const metaBefore = actx.awaitMeta.length;
      const K = ctx.tempCount++;
      const errLabel = hasCatch ? `_catch_${K}` : `_err_${K}`;
      const afterLabel = `_after_${K}`;
      ctx._inAsyncTryCatch = true;
      ctx._asyncTryCatchDivert = `goto ${errLabel}`;
      ctx._asyncTryCatchK = K;
      const bodyStart = lines.length;
      for (const ts of s.body?.body || []) ctx._emitAsyncStmt(ts, lines, actx, I);
      ctx._inAsyncTryCatch = savedInTryCatch;
      ctx._asyncTryCatchDivert = savedDivert;
      ctx._asyncTryCatchK = savedK;
      const lastAwaitIdx = actx.awaitIdx - 1;

      // Consume this try's sync-throw sites (#355): throws emitted inside the
      // body pushed marker lines — rewrite them below once the slot is known.
      const throwSites: { marker: string; errC: string; stmt: Stmt; value: Expression | null; errCls: string | null }[] = [];
      for (let i = ctx._asyncThrowSites.length - 1; i >= 0; i--) {
        if (ctx._asyncThrowSites[i].k !== K) continue;
        throwSites.unshift(ctx._asyncThrowSites[i]);
        ctx._asyncThrowSites.splice(i, 1);
      }

      // Same for this try's sync throws-call sites (#374c)
      const callSites: { marker: string; resName: string; resultType: string; errCls: string; fnName: string; stmt: Stmt; errNames?: string[] }[] = [];
      for (let i = ctx._asyncCallDivertSites.length - 1; i >= 0; i--) {
        if (ctx._asyncCallDivertSites[i].k !== K) continue;
        callSites.unshift(ctx._asyncCallDivertSites[i]);
        ctx._asyncCallDivertSites.splice(i, 1);
      }

      // A try whose awaits cannot fail (no throws callee awaited) and that
      // holds no sync throw has no error path at all: the catch is dead —
      // finally-only semantics, no label plumbing and no E415 — the function
      // needs no `throws` because nothing can propagate (#354, #355). Was,
      // for the no-await case: a legacy `if (!self->_await_<last>._result.ok)`
      // check on a slot this try never ran (`_await_-1` when no await
      // preceded it — invalid C), and for non-Result awaits a catch that read
      // `.error` off a non-union slot.
      const tryCanFail = throwSites.length > 0
        || callSites.length > 0
        || actx.awaitMeta.slice(metaBefore).some((m: { name: string | null }) => !!(m.name && ctx._asyncFuncs.get(m.name)?.throwsKey));
      if (!tryCanFail) {
        if (s.finally) {
          // Route the finally through the async emitter (#355): an `await`
          // here is a real state transition, not a plain call — the regular
          // path used to drop it to a bare `*_awaitable(...)` ctor call with
          // no slot, no poll and no ok-check. No-await finallys fall through
          // to the regular statement path unchanged.
          for (const fs of s.finally.body || []) ctx._emitAsyncStmt(fs, lines, actx, I);
        }
        return;
      }

      // ── The try's error classes (#356 p3) ──
      // Collected from every source the try can fail through: awaited throws
      // subs (their full throws lists), sync throw sites (the class recorded
      // at emission), sync throws-calls (callee error classes — spawn joins
      // record theirs on the throw-site list). One class keeps the legacy
      // slot shapes (bind await / single-class local slot); more than one
      // synthesizes a union slot with per-class catch dispatch.
      const collected: string[] = [];
      const collectCls = (names: string[]): void => {
        for (const n of names) if (n && !collected.includes(n)) collected.push(n);
      };
      for (const m of actx.awaitMeta.slice(metaBefore)) {
        const ms = m.name ? ctx._asyncFuncs.get(m.name) : null;
        if (ms?.resultCType?.startsWith('Result_') && ms.throwsKey) collectCls(_errNamesOf(ms));
      }
      for (const t of throwSites) if (t.errCls) collectCls([t.errCls]);
      for (const c of callSites) collectCls(c.errNames ?? (c.errCls ? [c.errCls] : []));
      if (collected.length === 0) {
        // Every inference failed (untyped throw of an unknown local): the
        // typed catch param, else the fn's own throws classes.
        if (hasCatch && catchClause!.param && catchClause!.typeAnn) {
          const annRaw = ctx.resolveType(catchClause!.typeAnn);
          collectCls([annRaw === 'Error' ? 'TscError' : annRaw]);
        } else if (ctx._selfCtx?.throwsNames?.length) {
          collectCls(ctx._selfCtx.throwsNames);
        }
      }

      // Slot free for the caught error: while the arm runs, the slot Result
      // owns the payload (#354 phase 2). Exits out of the arm flush it
      // through the live-slot stack; a fall-through arm releases it here.
      // The bound slot is the try's LAST THROWS await, not merely its last
      // await: a trailing non-Result await (timer, non-throws Promise.all
      // item) has no union to bind from and no payload to free (#354).
      let bindIdx = lastAwaitIdx;
      let bindSub: { resultCType?: string | null; throwsKey?: string | null; innerResultCType?: string | null } | null = null;
      for (const m of actx.awaitMeta.slice(metaBefore)) {
        const ms = m.name ? ctx._asyncFuncs.get(m.name) : null;
        if (ms?.resultCType?.startsWith('Result_') && ms.throwsKey) {
          bindIdx = m.idx;
          bindSub = ms;
        }
      }
      // slotErrCls: the single-class slot's class (null for union slots);
      // slotErrNames: the union slot's class composition (empty for single).
      let slotErrCls: string | null = null;
      let slotErrNames: string[] = [];
      let localSlot = false;
      let freeFn: string | null = null;
      let slotRes: string;
      let slotType: string;
      if (collected.length > 1) {
        // ── Union slot (#356 p3): heterogeneous failure sources ──
        // A synthesized local Result_void_<key> — no await slot has the
        // right composition. Class order follows the fn's throws declaration
        // when every collected class is declared there: an awaited sub with
        // the same composition then moves its whole error union as one plain
        // struct assignment, and the no-catch propagation into self->_result
        // is a plain move too. Otherwise discovery order.
        const sctxNames = ctx._selfCtx?.throwsNames ?? [];
        slotErrNames = sctxNames.length > 1 && collected.every((c) => sctxNames.includes(c))
          ? sctxNames.filter((c) => collected.includes(c))
          : collected;
        localSlot = true;
        const errKey = slotErrNames.join('_');
        slotType = `Result_void_${errKey}`;
        emitThrowsResultTypedef(ctx, { resultType: slotType, valCType: null, errCTypes: slotErrNames, errKey }, { sink: 'topLevel', blankBefore: true });
        freeFn = ensureResultFree(ctx, { resultType: slotType, valCType: null, errCTypes: slotErrNames, errKey });
        slotRes = `_try_err_${K}`;
      } else if (bindSub?.resultCType?.startsWith('Result_') && bindSub.throwsKey) {
        freeFn = ensureResultFree(ctx, {
          resultType: bindSub.resultCType,
          valCType: bindSub.innerResultCType ?? null,
          errCTypes: [bindSub.throwsKey],
          errKey: bindSub.throwsKey,
        });
        slotErrCls = bindSub.throwsKey;
        slotRes = `self->_await_${bindIdx}._result`;
        slotType = bindSub.resultCType;
      } else {
        // No throws await bound: a throw-only try carries its error in a
        // synthesized local Result slot — the throw site and the catch label
        // live in the same switch case, so no state field is needed (#355).
        // Slot class: the collected class (throw / call site, catch param,
        // fn throws — the collection fallbacks above already tried each).
        const cls = collected[0] ?? null;
        if (!cls) {
          throw ctx.errorCode('E415', s, { detail: `TypeError: cannot determine the error type thrown inside this try: add a typed catch clause or a 'throws' declaration` });
        }
        slotErrCls = cls;
        localSlot = true;
        slotType = `Result_void_${cls}`;
        emitThrowsResultTypedef(ctx, { resultType: slotType, valCType: null, errCTypes: [cls], errKey: cls }, { sink: 'topLevel', blankBefore: true });
        freeFn = ensureResultFree(ctx, { resultType: slotType, valCType: null, errCTypes: [cls], errKey: cls });
        slotRes = `_try_err_${K}`;
      }

      // Rewrite this try's non-bind divert sites into struct moves into the
      // bind slot (#355): the catch binds and frees ONLY slotRes, but an
      // earlier throws await can fail while the bound (later) slot was never
      // even started — a zero-filled slot reads as ok=false with an empty
      // payload, binding garbage and leaking the real error. The move is the
      // same ownership convention as elsewhere: bytes travel to the one
      // canonical slot, the source slot is dead after the divert. Result
      // types must match for the slot to be shareable — otherwise E415
      // instead of a silent wrong-type bind.
      for (let i = ctx._asyncDivertSites.length - 1; i >= 0; i--) {
        const site = ctx._asyncDivertSites[i];
        if (site.k !== K) continue;
        // Consume every site of this try — non-throws ones need no patch
        ctx._asyncDivertSites.splice(i, 1);
        const sub = site.name ? ctx._asyncFuncs.get(site.name) : null;
        if (!(sub?.resultCType?.startsWith('Result_') && sub.throwsKey)) continue;
        // #445: ok-value arms of sibling group items this divert abandons
        const sib = (site.siblingReleases ?? []).join(' ');
        if (slotErrNames.length > 1) {
          // Union slot: every throws await (the would-be bind one included)
          // moves its error into the synthesized slot — a plain whole-union
          // move for a same-composition sub, a tagged compound literal for a
          // single-class sub (#356 p3).
          const payload = _repackErrFor(_errNamesOf(sub), `self->_await_${site.idx}._result.error`, slotErrNames);
          if (payload === null) {
            throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: the error union of '${site.name}' (${_errNamesOf(sub).join(' | ')}) cannot be repacked into this try's slot (${slotErrNames.join(' | ')}): differently-composed unions need matching declarations` });
          }
          lines[site.lineIdx] = `${site.indent}if (!self->_await_${site.idx}._result.ok) { ${sib}${slotRes} = (${slotType}){.ok = false, .error = ${payload}}; goto ${errLabel}; }`;
          continue;
        }
        // #445: even the bind slot itself (error already in the right union)
        // must not leak the ok-value arms of the siblings this divert
        // abandons — wrap the plain goto around their releases.
        if (site.idx === bindIdx) {
          if (sib) {
            lines[site.lineIdx] = `${site.indent}if (!self->_await_${site.idx}._result.ok) { ${sib}goto ${errLabel}; }`;
          }
          continue;
        }
        if (!bindSub || sub.resultCType !== bindSub.resultCType) {
          throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: throws awaits with differently-typed Result values cannot share one catch slot yet: homogeneous throws awaits are required inside try/catch` });
        }
        lines[site.lineIdx] = `${site.indent}if (!self->_await_${site.idx}._result.ok) { ${sib}self->_await_${bindIdx}._result = self->_await_${site.idx}._result; goto ${errLabel}; }`;
      }

      // Rewrite this try's sync throws-call markers into conditional slot
      // moves (#374c): unlike a `throw`, the call has a happy path — the
      // move runs only when the call's own Result failed, then diverts to
      // the catch; the `.value` extraction sitting right after the marker
      // line stays on the happy path. Throws-contract as everywhere: every
      // callee error class must fit the slot (union slots repack per arm,
      // #356 p3).
      for (const site of callSites) {
        const mi = lines.findIndex((l) => l.includes(site.marker));
        if (mi < 0) continue;
        const siteNames = site.errNames ?? (site.errCls ? [site.errCls] : []);
        const dstNames = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
        if (siteNames.length === 0 || !_coversAll(dstNames, siteNames)) {
          throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: '${site.fnName}()' throws ${siteNames.join(' | ') || '<unknown>'} but this try's error slot is (${dstNames.join(' | ')}): catch it with matching clauses or declare a compatible throws` });
        }
        const payload = _repackErrFor(siteNames, `${site.resName}.error`, dstNames);
        if (payload === null) {
          throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: the error union of '${site.fnName}()' cannot be repacked into this try's slot (${dstNames.join(' | ')}): differently-composed unions need matching declarations` });
        }
        const indent = lines[mi].slice(0, lines[mi].indexOf(site.marker));
        lines[mi] = `${indent}if (!${site.resName}.ok) { ${slotRes} = (${slotType}){.ok = false, .error = ${payload}}; goto ${errLabel}; }`;
      }

      // Rewrite this try's throw-site markers into slot assignments (#355).
      // Throws-contract: the class a site carries (its thrown expression, or
      // the spawn's throws class for a join site, #355 p.13) must fit the
      // slot — a foreign class would be written raw into a mismatched Result
      // union (single slots) or an invalid one (union slots).
      for (const site of throwSites) {
        const mi = lines.findIndex((l) => l.includes(site.marker));
        if (mi < 0) continue;
        const dstNames = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
        let payload: string;
        if (site.errCls) {
          if (!dstNames.includes(site.errCls)) {
            throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: 'throw new ${site.errCls}()' inside this try does not match its error slot (${dstNames.join(' | ')}): catch it with a matching clause or declare a compatible throws` });
          }
          payload = _repackErrFor([site.errCls], site.errC, dstNames)!;
        } else {
          // Class unknown (untyped local): only a single-class slot can hold
          // the raw struct; a union slot would get an untagged union write —
          // invalid C — so refuse instead of emitting it.
          if (dstNames.length > 1) {
            throw ctx.errorCode('E415', site.stmt, { detail: `TypeError: cannot determine the class of the value thrown inside this try (slot ${dstNames.join(' | ')}): throw a class instance directly` });
          }
          payload = site.errC;
        }
        const indent = lines[mi].slice(0, lines[mi].indexOf(site.marker));
        lines[mi] = `${indent}${slotRes} = (${slotType}){.ok = false, .error = ${payload}};`;
      }

      // Declare the synthesized local slot before the try body (#355). The
      // splice happens after the divert patch above — splicing earlier would
      // shift the recorded line indexes. Re-entering the case skips the
      // initializer (legal C: every path that reads the slot rewrites it
      // whole first).
      if (localSlot) {
        // C11 portability: a case label cannot directly precede a declaration
        // (gcc accepts it as an extension, strict compilers do not) — a bare
        // `;` statement keeps the slot legal as the block's first line.
        const prevIsCase = /^ *case \d+: ?\{?$/.test(lines[bodyStart - 1] ?? '');
        const decl = `${I}${slotType} _try_err_${K} = {0};`;
        lines.splice(bodyStart, 0, ...(prevIsCase ? [`${I};`, decl] : [decl]));
      }

      // Happy tail skips the catch: the label below is only reachable from
      // the per-await !ok diverts and throw-site jumps emitted above. A body
      // ending in a throw jump makes this goto dead — skip it.
      if (lines[lines.length - 1]?.trim() !== `goto ${errLabel};`) {
        lines.push(`${I}goto ${afterLabel};`);
      }
      if (hasCatch) {
        // Normalize every clause up front (#356 p3): E111 for untyped
        // params, Error → TscError, and E415 for a class this try cannot
        // throw — later clauses used to be silently dropped (only
        // catches[0] was ever emitted).
        const clauses = (s.catches ?? []).map((cc: CatchClause) => {
          if (cc.param && !cc.typeAnn) throw ctx.errorCode('E111', cc);
          let cpct: string | null = null;
          // #434: a union annotation (catch (e: A | B)) resolves as 'void *'
          // and used to fall through to the wildcard arm — the body then
          // referenced an undeclared `e` (invalid C). Normalize it like the
          // sync path (#356): the arm is guarded by the member tags and
          // binds the shared TscError base. cpct stays null — the arm is
          // driven by unionMembers instead of a single slot class.
          let unionMembers: string[] | null = null;
          if (cc.param && cc.typeAnn?.kind === 'TypeUnion') {
            const dstNames = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
            unionMembers = [...new Set(cc.typeAnn.types.map((t) => {
              const m = ctx.resolveType(t);
              return m === 'Error' ? 'TscError' : m;
            }))];
            for (const m of unionMembers) {
              if (m === 'void *' || !dstNames.includes(m)) {
                throw ctx.errorCode('E415', cc, { detail: `TypeError: catch clause type '${m}' does not match the errors (${dstNames.join(' | ')}) thrown in this try` });
              }
            }
          } else if (cc.param) {
            const annRaw = ctx.resolveType(cc.typeAnn!);
            cpct = annRaw === 'Error' ? 'TscError' : annRaw;
            const dstNames = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
            if (cpct !== 'void *' && !dstNames.includes(cpct)) {
              throw ctx.errorCode('E415', cc, { detail: `TypeError: catch clause type '${annRaw}' does not match the errors (${dstNames.join(' | ')}) thrown in this try` });
            }
          }
          return { cc, cpct, unionMembers };
        });
        const allCatchParams = (s.catches ?? []).map((c2: CatchClause) => c2.param).filter((pn): pn is string => !!pn);
        // One arm's emission: bind (borrow), body with live-slot
        // registration, and the fall-through free.
        const emitArm = (cc: CatchClause, cpct: string | null, errExpr: string, unionMembers: string[] | null = null): void => {
          const paramUsed = cc.param ? JSON.stringify(cc.body).includes(`"name":"${cc.param}"`) : false;
          if (cc.param && unionMembers) {
            // #434: TS union semantics — only members common to every arm
            // are reachable, so `e` binds the shared TscError `_base` slice
            // (a borrow: the Result slot keeps ownership), mirroring the
            // sync union-catch (#356). The arm guard has already pinned the
            // tag to one of the members; the ternary picks the slice.
            const sliceOf = (m: string) => `${errExpr}${slotErrNames.length > 1 ? `._${slotErrNames.indexOf(m)}` : ''}${m === 'TscError' ? '' : '._base'}`;
            const bindExpr = unionMembers.length === 1
              ? sliceOf(unionMembers[0])
              : unionMembers.slice(0, -1).map((m) => `${errExpr}.tag == _Err_${m} ? ${sliceOf(m)} : `).join('') + sliceOf(unionMembers[unionMembers.length - 1]);
            if (paramUsed) lines.push(`${I}    TscError ${cc.param} = ${bindExpr};`);
          } else if (cc.param && cpct && cpct !== 'void *') {
            lines.push(`${I}    ${paramUsed ? `${cpct} ${cc.param} = ${errExpr};` : `(void)${errExpr};`}`);
          }
          // Define the catch param in scope so member access on it (e.message)
          // resolves through the Ident route (inherited `._base` fix), not as
          // a bare unknown symbol.
          ctx.pushScope();
          if (cc.param && unionMembers) ctx.define(cc.param, { ctype: 'TscError', _catchBorrow: true });
          else if (cc.param && cpct && cpct !== 'void *') ctx.define(cc.param, { ctype: cpct, _catchBorrow: true });
          if (freeFn) ctx._resultSlotStack.push({ res: slotRes, freeFn, catchParams: allCatchParams });
          for (const cs of cc.body?.body || []) ctx._emitAsyncRegStmt(cs, lines, actx, I + '    ');
          ctx._resultSlotStack.pop();
          ctx.popScope();
          const armEndsControl = (cc.body?.body || []).some((cs: Stmt) => cs.kind === 'Return' || cs.kind === 'Break' || cs.kind === 'Continue' || cs.kind === 'Throw');
          if (!armEndsControl && freeFn) {
            // Arm fell through: the error is consumed here — release it and
            // RESUME after the try (was: goto _cleanup ending the whole state
            // machine after one iteration, #354)
            lines.push(`${I}    ${freeFn}(&${slotRes});`);
          }
        };
        lines.push(`${I}${errLabel}: {`);
        if (slotErrNames.length > 1) {
          // ── Union slot: tag dispatch over the clauses (#356 p3). TS catch
          // order — first matching arm wins; a class no clause names is NOT
          // caught: it propagates out of the try exactly like a catch-less
          // try. (Async deliberately diverges from the sync chain, which
          // silently swallows unmatched classes.)
          const matchedCls = new Set<string>();
          let chainOpened = false;
          let sawWildcard = false;
          for (const { cc, cpct, unionMembers } of clauses) {
            if (sawWildcard) continue; // dead after the catch-all arm (TS order)
            const isWildcard = !cc.param || (!unionMembers && cpct === 'void *');
            // #434: a union clause matches any of its member tags
            const tagTest = unionMembers
              ? unionMembers.map((m) => `${slotRes}.error.tag == _Err_${m}`).join(' || ')
              : `${slotRes}.error.tag == _Err_${cpct}`;
            const guard = isWildcard
              ? `${chainOpened ? '} else' : 'if (1)'} {`
              : `${chainOpened ? '} else if' : 'if'} (${tagTest}) {`;
            lines.push(`${I}    ${guard}`);
            chainOpened = true;
            if (isWildcard) {
              sawWildcard = true;
            } else if (unionMembers) {
              for (const m of unionMembers) matchedCls.add(m);
            } else {
              matchedCls.add(cpct!);
            }
            const errExpr = isWildcard ? `${slotRes}.error._0` : unionMembers ? `${slotRes}.error` : `${slotRes}.error._${slotErrNames.indexOf(cpct!)}`;
            emitArm(cc, cpct, errExpr, unionMembers);
          }
          const unmatched = slotErrNames.filter((c) => !matchedCls.has(c));
          if (!sawWildcard && unmatched.length > 0) {
            // No clause catches these classes — propagate (finally runs
            // first, same as the catch-less path below).
            lines.push(`${I}    } else {`);
            const sctxU = ctx._selfCtx!;
            if (!sctxU.hasThrows || !sctxU.resultCType) {
              throw ctx.errorCode('E415', s, { detail: `TypeError: catch clauses cover only (${slotErrNames.filter((c) => matchedCls.has(c)).join(' | ') || 'none'}) of the errors (${slotErrNames.join(' | ')}) this try can throw, and '${ctx.currentFuncName ?? '<function>'}' does not declare 'throws' to propagate the rest: add a catch clause for ${unmatched.join(' | ')} or declare 'throws'` });
            }
            const dstNamesU = sctxU.throwsNames ?? [sctxU.throwsKey!];
            if (!_coversAll(dstNamesU, unmatched)) {
              throw ctx.errorCode('E415', s, { detail: `TypeError: catch clauses cover only (${slotErrNames.filter((c) => matchedCls.has(c)).join(' | ') || 'none'}) of the errors (${slotErrNames.join(' | ')}) this try can throw, and '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNamesU.join(' | ')}' does not cover ${unmatched.join(' | ')}: add a catch clause or declare a compatible throws` });
            }
            // The unmatched error lives in the slot's union — a single
            // unmatched class selects its arm directly; several unmatched
            // classes move as a whole union (plain when the keys match, E415
            // otherwise — no inline per-tag remap exists).
            const payloadU = unmatched.length === 1
              ? _repackErrFor([unmatched[0]], `${slotRes}.error._${slotErrNames.indexOf(unmatched[0])}`, dstNamesU)
              : _repackErrFor(unmatched, `${slotRes}.error`, dstNamesU);
            if (payloadU === null) {
              throw ctx.errorCode('E415', s, { detail: `TypeError: the unmatched errors (${unmatched.join(' | ')}) cannot be repacked into '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNamesU.join(' | ')}': differently-composed unions need matching declarations` });
            }
            lines.push(`${I}        self->_result = (${sctxU.resultCType}){.ok = false, .error = ${payloadU}};`);
            const savedAwaitIdxU = actx.awaitIdx;
            const savedMetaLenU = actx.awaitMeta.length;
            if (s.finally) {
              for (const fs of s.finally.body || []) ctx._emitAsyncStmt(fs, lines, actx, I + '        ');
            }
            if (sctxU.hasCleanup) {
              lines.push(`${I}        goto _cleanup;`);
            } else {
              lines.push(`${I}        self->_done = true;`);
              lines.push(`${I}        return;`);
            }
            actx.awaitIdx = savedAwaitIdxU;
            actx.awaitMeta.length = savedMetaLenU;
          }
          lines.push(`${I}    }`);
        } else {
          // Single-class slot: the first clause catches everything the try
          // throws; later clauses of the same class are unreachable per TS
          // catch order (all clauses were validated above).
          const { cc, cpct, unionMembers } = clauses[0];
          emitArm(cc, cpct, `${slotRes}.error`, unionMembers);
        }
        lines.push(`${I}}`);
      } else {
        // try without catch: the payload moves into self->_result BEFORE the
        // finally runs (#355): a finally holding an `await` switches state
        // mid-way and remounts the poll fn, and the error carrier — a
        // synthesized LOCAL Result slot — would not survive that jump. A
        // state field does. JS keeps the same observable order either way:
        // an error raised by the finally itself overwrites self->_result
        // afterwards (last write wins).
        // (was: the error was silently destroyed and the fn reported success)
        lines.push(`${I}${errLabel}:`);
        // #448: nested inside another try of the same function, the enclosing
        // catch wins (TS: local handler first) — divert the slot payload
        // there instead of demanding a throws declaration. The outer try's
        // emitter rewrites the marker into a guarded slot move + goto; these
        // classes join its slot composition through the collected set. The
        // finally runs before the divert (JS order) — but an await inside it
        // would case-split and leave this local slot's scope before the
        // rewrite lands, so that pose stays on the old self->_result route
        // (and its throws contract).
        const outerTryLive = ctx._inAsyncTryCatch && ctx._asyncTryCatchDivert !== null && ctx._asyncTryCatchK !== null;
        const divert0 = outerTryLive && !_containsAwaitHost(s.finally?.body ?? []);
        const sctx0 = ctx._selfCtx!;
        if (divert0) {
          if (s.finally) {
            for (const fs of s.finally.body || []) ctx._emitAsyncStmt(fs, lines, actx, I + '    ');
          }
          const K = ctx._asyncTryCatchK!;
          const marker = `__TSC_ASYNC_CALLDIVERT_${K}_${ctx.tempCount++}__`;
          const divertNames0 = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
          ctx._asyncCallDivertSites.push({ k: K, marker, resName: slotRes, resultType: slotType, errCls: divertNames0[0], fnName: ctx.currentFuncName ?? '<nested try>', stmt: s, errNames: divertNames0 });
          // errLabel is only reached from failing diverts, so the guarded
          // rewrite always takes the goto — the fall-through stays for the
          // shared call-site shape only.
          lines.push(`${I}    ${marker}`);
        } else {
        if (!sctx0.hasThrows || !sctx0.resultCType) {
          throw ctx.errorCode('E415', s, { detail: `TypeError: try without catch propagates its error: '${ctx.currentFuncName ?? '<function>'}' must declare 'throws'` });
        }
        // Throws-contract check (#355, #356 p3): every class the slot can
        // carry must be covered by the fn's throws declaration — the payload
        // moves (plain for a matching composition, repacked per class
        // otherwise), but an uncovered class has nowhere to go.
        const slotNames0 = slotErrNames.length > 1 ? slotErrNames : [slotErrCls!];
        const dstNames0 = sctx0.throwsNames ?? [sctx0.throwsKey!];
        if (!_coversAll(dstNames0, slotNames0)) {
          throw ctx.errorCode('E415', s, { detail: `TypeError: try without catch propagates ${slotNames0.join(' | ')} but '${ctx.currentFuncName ?? '<function>'}' declares 'throws ${dstNames0.join(' | ')}': catch it with matching catch clauses or declare a compatible throws` });
        }
        const payload0 = _repackErrFor(slotNames0, `${slotRes}.error`, dstNames0);
        if (payload0 === null) {
          throw ctx.errorCode('E415', s, { detail: `TypeError: the errors (${slotNames0.join(' | ')}) cannot be repacked into '${ctx.currentFuncName ?? '<function>'}'s 'throws ${dstNames0.join(' | ')}': differently-composed unions need matching declarations` });
        }
        lines.push(`${I}    self->_result = (${sctx0.resultCType}){.ok = false, .error = ${payload0}};`);
        const savedAwaitIdx = actx.awaitIdx;
        const savedMetaLen = actx.awaitMeta.length;
        if (s.finally) {
          for (const fs of s.finally.body || []) ctx._emitAsyncStmt(fs, lines, actx, I + '    ');
        }
        if (sctx0.hasCleanup) {
          lines.push(`${I}    goto _cleanup;`);
        } else {
          lines.push(`${I}    self->_done = true;`);
          lines.push(`${I}    return;`);
        }
        // The catch-less finally is emitted twice (error path here, happy
        // path below `_after`). The copies are mutually exclusive at
        // runtime, so they SHARE the await slots: roll the counters back
        // instead of declaring a second set of fields the scan never
        // reserved (#355). Case numbers keep counting — the copies must not
        // share labels.
        actx.awaitIdx = savedAwaitIdx;
        actx.awaitMeta.length = savedMetaLen;
        }
      }
      lines.push(`${I}${afterLabel}: ;`);
      if (s.finally) {
        // Same async routing as above (#355); a catch-less try rolled the
        // counters back, so this copy reuses the error-path copy's slots.
        for (const fs of s.finally.body || []) ctx._emitAsyncStmt(fs, lines, actx, I);
      }
      return;
    }

    // ── for await ──
    if (s.kind === 'ForOf' && s.await) {
      // NOTE: ForOf.binding is an Ident-like node at runtime (parser emits {kind:'Ident',name})
      const iter = s.iterable as Call | Ident | undefined;
      const iterCallee = (iter as Call | undefined)?.callee;
      const genName = iterCallee?.kind === 'Ident' ? iterCallee.name
                    : iter?.kind === 'Ident' ? iter.name : null;
      const gi = genName && ctx._generatorFuncs?.has(genName)
        ? ctx._generatorFuncs.get(genName) : null;
      if (!gi) return;

      const genIdx = actx.genIdx++;
      const genArgs = iter?.kind === 'Call' ? (iter.args || []) : [];
      const loopCase = actx.nextCase;

      lines.push(`${I}self->_gen_${genIdx} = (${gi.stateType}){0};`);
      lines.push(`${I}self->_state = ${loopCase};`);
      lines.push(`${I}/* fall through */`);
      lines.push(`case_${loopCase}:`);
      lines.push(`        case ${loopCase}: {`);
      actx.nextCase++;

      const genArgsC = genArgs.map((a: Argument) => ctx._selfE(a.expr)).join(', ');
      const nextArgs = genArgsC ? `&self->_gen_${genIdx}, ${genArgsC}` : `&self->_gen_${genIdx}`;
      const nrVar = `_nr_${genIdx}`;
      lines.push(`${I}    ${gi.resultType} ${nrVar} = ${gi.nextFn}(${nextArgs});`);
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}    if (${nrVar}.done) { goto _cleanup; }`);
      } else {
        lines.push(`${I}    if (${nrVar}.done) { self->_done = true; return; }`);
      }

      const bnd = s.binding as unknown as Ident | undefined;
      if (bnd?.kind === 'Ident') {
        lines.push(`${I}    const ${gi.valueType} ${bnd.name} = ${nrVar}.value;`);
      }

      for (const bs of (s.body as Block).body || []) {
        const tmp: string[] = [];
        ctx.visitStmt(bs, tmp, 0);
        for (const l of tmp) lines.push(`${I}    ${l.trim()}`);
      }

      lines.push(`${I}    goto case_${loopCase};`);
      lines.push(`        }`);
      actx.terminated = true; // loop handles done internally via _nr.done check
      return;
    }

    // ── throw (async): divert inside try / propagate via _result / E415 ──
    if (s.kind === 'Throw') {
      // A divert throw does not end the fn: the catch arm resumes the flow
      // and the statements after the try still emit
      if (_emitAsyncThrowStmt(ctx, s, lines, I)) actx.terminated = true;
      return;
    }

    // ── return ──
    if (s.kind === 'Return') {
      const retCtx = ctx._selfCtx;
      if (s.value) {
        const pre: string[] = [];
        const valC = ctx._selfE(s.value, { pre });
        for (const l of pre) lines.push(I + l);
        if (retCtx?.hasThrows) {
          lines.push(`${I}self->_result = (${retCtx.resultCType}){.ok = true, .value = ${valC}};`);
        } else {
          lines.push(`${I}self->_result = ${valC};`);
        }
      } else if (retCtx?.hasThrows) {
        lines.push(`${I}self->_result = (${retCtx.resultCType}){.ok = true};`);
      }
      _nullOutMovedAsyncField(ctx, retCtx, s.value, lines, I);
      // Return out of a catch arm: the awaited slot dies here unless the
      // returned expression carries the error's ownership away (#354)
      ctx._emitLiveSlotFrees(lines, I, s.value);
      if (ctx._selfCtx!.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
      actx.terminated = true;
      return;
    }

    // ── if → async-aware emission (#374) ──
    // Branch bodies go through the async statement dispatcher so nested
    // return/throw/break/continue use the state-machine exit protocol
    // (self->_result/_done or goto _cleanup) instead of the sync emitter's
    // bare `return v;` in the void poll.
    if (s.kind === 'If') {
      const n = s as unknown as { test: Expression; consequent: Stmt; alternate?: Stmt | null };
      const thenStmts = n.consequent.kind === 'Block' ? (n.consequent as Block).body : [n.consequent];
      const elseStmts = n.alternate
        ? (n.alternate.kind === 'Block' ? (n.alternate as Block).body : [n.alternate as Stmt])
        : null;
      // Await hosts inside a branch would need a case split inside braces
      // (state-machine slicing) — reject instead of silently degrading the
      // await into a plain sync call of a non-existent symbol (#374).
      if (_containsAwaitHost(thenStmts) || (elseStmts && _containsAwaitHost(elseStmts))) {
        throw ctx.errorCode('E415', s, { detail: `"await" inside an "if" branch is not supported yet: hoist it above the branch (async state-machine slicing is not implemented)` });
      }
      const condC = ctx._selfE(n.test);
      lines.push(`${I}if (${condC}) {`);
      actx.terminated = false;
      ctx._emitAsyncStmtList(thenStmts, lines, actx, I + '    ');
      const thenTerminated = actx.terminated;
      if (elseStmts) {
        lines.push(`${I}} else {`);
        actx.terminated = false;
        ctx._emitAsyncStmtList(elseStmts, lines, actx, I + '    ');
        // Both branches end control flow → nothing after the if is reachable
        actx.terminated = thenTerminated && actx.terminated;
      } else {
        actx.terminated = false;
      }
      lines.push(`${I}}`);
      return;
    }

    // ── switch → if/else if in async context ──
    if (s.kind === 'Switch') {
      ctx._emitAsyncSwitch(s, lines, actx, I);
      return;
    }

    // ── break/continue in async while/do-while → goto ──
    if (s.kind === 'Break' && !s.label && ctx._asyncBreakStack?.length) {
      // Early exit out of a catch arm: the live Result slot must be flushed
      // before the jump (#355 — outside an arm the stack is empty, no-op)
      ctx._emitLiveSlotFrees(lines, I);
      lines.push(`${I}goto ${ctx._asyncBreakStack[ctx._asyncBreakStack.length - 1]};`);
      return;
    }
    if (s.kind === 'Continue' && !s.label && ctx._asyncContinueStack?.length) {
      ctx._emitLiveSlotFrees(lines, I);
      lines.push(`${I}goto ${ctx._asyncContinueStack[ctx._asyncContinueStack.length - 1]};`);
      return;
    }

    // ── regular statement ──
    ctx._emitAsyncRegStmt(s, lines, actx, I);
}

  // ── Promoted `new`-VarDecl ownership (#374d) ──────────────────────────────
// The generic promoted path evaluates the initializer via _selfE: for a
// ctor-less class New that yields `{0}` (cast to `(Node *){0}` — no
// allocation, ownership silently dropped), and @heap pre-lines are lost
// entirely (the `_heap_N` temp is never declared). These helpers mirror the
// sync VarDecl emission (vardecl.ts) into the state frame.

// Field defaults right after a raw tsc_arc_alloc: tsc_arc_alloc calloc()s,
// so only fields WITH an initializer need an explicit assignment.
function _emitAsyncArcFieldInits(ctx: CodeGenContext, ptrExpr: string, innerType: string, lines: string[], I: string) {
    const fields = ctx.classes.get(innerType)?.fields;
    if (!fields) return;
    for (const f of fields as unknown as Array<{ name?: string; init?: Expression | null; typeAnn?: TypeAnn | null; _ctype?: string }>) {
        if (typeof f === 'string' || !f.init) continue;
        const pre: string[] = [];
        const prev = ctx._expectedType;
        ctx._expectedType = ctx._fieldTypeCType(f);
        const c = ctx.exprToC(f.init, pre, 0);
        ctx._expectedType = prev;
        for (const l of pre) lines.push(I + l);
        lines.push(`${I}${ptrExpr}->${f.name} = ${c};`);
    }
}

// Register a promoted Arc allocation for the _cleanup release: a class with
// string fields gets X_free before tsc_arc_release (the struct owns them).
function _registerAsyncArc(ctx: CodeGenContext, sctx: NonNullable<CodeGenContext['_selfCtx']>, name: string, innerType: string) {
    let freeFn: string | null = null;
    if (ctx._getStringFields(innerType).length > 0) {
        ctx._ensureClassFree(innerType);
        freeFn = ctx.classes.get(innerType)?._classFreeFn ?? null;
    }
    (sctx.arcFields ??= []).push({ name, freeFn });
    sctx.hasCleanup = true;
}

// `return n` / `return h` of a promoted Arc/heap allocation: the Result owns
// the reference now — null the frame field so _cleanup does not release/free
// it a second time (move-out, #374d). Non-Ident values (return n.value etc.)
// leave the field owned by the frame and _cleanup releases it normally.
function _nullOutMovedAsyncField(ctx: CodeGenContext, sctx: { arcFields?: { name: string }[]; heapFields?: { name: string }[] } | null | undefined, value: Expression | null | undefined, lines: string[], I: string) {
    if (!sctx || value?.kind !== 'Ident') return;
    const rn = (value as Ident).name;
    if ((sctx.arcFields ?? []).some((f) => f.name === rn) ||
        (sctx.heapFields ?? []).some((f) => f.name === rn)) {
        lines.push(`${I}self->${rn} = NULL;`);
    }
}

// Emit a regular statement (non-VarDecl, non-Return, non-Await) in async context.
  // actx is needed for Switch: the async if/else switch form is the only one
  // with correct break semantics here — a sync C-switch reached through
  // visitStmt would let `break` fall into the async loop-goto substitution and
  // break the LOOP instead of ending the case (#355).
export function _emitAsyncRegStmt(ctx: CodeGenContext, stmt: Stmt, lines: string[], actx: AsyncEmitCtx, I: string) {
    if (!stmt) return;
    // Sync throws-calls own their routing (#374c) — before the VarDecl and
    // generic fallthroughs, which either E415 the pose or assign the whole
    // Result struct where the value belongs
    if (_emitAsyncSyncThrowsCall(ctx, stmt, lines, I)) return;
    if (stmt.kind === 'VarDecl') {
      const { name, init } = stmt;
      const sctx = ctx._selfCtx;
      if (sctx?.inlined.has(name)) {
        // Inlined const emits no C, but the symbol must still be defined:
        // later inference (ctx.lookup, e.g. printf format selection) needs it.
        const ct = stmt.typeAnn ? ctx.resolveType(stmt.typeAnn)
                 : (init ? ctx.inferType(init) : null);
        if (ct) ctx.define(name, { ctype: ct, varKind: stmt.varKind ?? 'const' });
        return;
      }
      if (sctx?.promoted.has(name)) {
        if (init) {
          // `let n: Arc<T> = new T()` / `let n = new Arc<T>()` — arc alloc
          // into the frame field + field defaults + pointer identity (->)
          // + a _cleanup release (#374d). The generic path below would emit
          // `(Node *){0}` — no allocation, ownership silently dropped.
          let arcInner: string | null = null;
          if (init.kind === 'New' && init.name === 'Arc' && init.typeArgs?.[0]?.kind === 'TypeRef') {
            arcInner = (init.typeArgs[0] as TypeRef).name;
          } else if (init.kind === 'New' && init.name !== 'Arc' &&
                     stmt.typeAnn?.kind === 'TypeRef' && stmt.typeAnn.name === 'Arc' &&
                     stmt.typeAnn.typeArgs?.[0]?.kind === 'TypeRef') {
            arcInner = (stmt.typeAnn.typeArgs[0] as TypeRef).name;
          }
          if (arcInner) {
            // #433: release-on-overwrite — a re-executed declaration (loop
            // round) replaces the previous reference; drop it first, same
            // form as _cleanup. Null-guarded: the first round sees the
            // zero-filled slot (tsc_arc_release is not NULL-safe).
            lines.push(`${I}if (self->${name} != NULL) {`);
            if (ctx._getStringFields(arcInner).length > 0) {
              ctx._ensureClassFree(arcInner);
              const innerFree = ctx.classes.get(arcInner)?._classFreeFn;
              if (innerFree) lines.push(`${I}    ${innerFree}(self->${name});`);
            }
            lines.push(`${I}    tsc_arc_release(self->${name});`);
            lines.push(`${I}}`);
            lines.push(`${I}self->${name} = tsc_arc_alloc(sizeof(${arcInner}));`);
            _emitAsyncArcFieldInits(ctx, `self->${name}`, arcInner, lines, I);
            ctx.define(name, { ctype: `${arcInner} *`, varKind: stmt.varKind ?? 'const', isPointer: true, isArc: true, derefType: arcInner });
            _registerAsyncArc(ctx, sctx!, name, arcInner);
            return;
          }
          // #398 Ф3/2: `new Promise<T>(executor)` — the executor body runs
          // synchronously at construction: its statements are emitted inline
          // at the declaration site and `resolve(v)`/`reject(e)` are
          // intercepted (callToC, via _executorTarget) as ready-struct
          // assignments into the frame field. Explicit zero-init first: a
          // re-executed construction (loop iteration / re-polled step) must
          // not see the previous settle.
          if (init.kind === 'New' && init.name === 'Promise') {
            const annCt = stmt.typeAnn ? ctx.resolveType(stmt.typeAnn) : null;
            const info = _promiseExecutorInfo(ctx, init, annCt?.startsWith('Promise_') ? annCt : null);
            if (info.status === 'error') throw ctx.errorCode('E415', init, { detail: info.detail });
            _emitPromiseTypedef(ctx, info.promiseType, info.innerCType, info.hasReject ? info.errCType : undefined);
            lines.push(`${I}self->${name} = (${info.promiseType}){0};`);
            const prevEt = ctx._executorTarget;
            ctx._executorTarget = { target: `self->${name}`, promiseType: info.promiseType, inner: info.innerCType, errCType: info.errCType, resolveParam: info.resolveParam, rejectParam: info.rejectParam };
            const tmp: string[] = [];
            for (const es of info.bodyStmts) ctx._emitAsyncRegStmt(es, tmp, actx, '');
            ctx._executorTarget = prevEt;
            for (const l of tmp) lines.push(I + l.trim());
            ctx.define(name, { ctype: info.promiseType, varKind: stmt.varKind ?? 'const' });
            return;
          }
          // @heap class New — the generic path drops the pre-lines (the
          // `_heap_N` temp is never declared). Capture them, store the temp
          // in the frame field, register X_free+tsc_free at _cleanup (#374d).
          if (init.kind === 'New') {
            const cls = ctx.classes.get(init.name);
            if (cls?._isHeap) {
              const pre: string[] = [];
              const tmp = ctx._selfE(init, { pre });
              for (const l of pre) lines.push(I + l);
              // #433: drop-on-overwrite — a re-executed declaration (loop
              // round) replaces the old object; run its death policy first
              // (null-guarded, arena-POD drops vanish with the guard)
              const dropOld = ctx._heapDeathDrop(init.name, `self->${name}`);
              if (dropOld) {
                lines.push(`${I}if (self->${name} != NULL) { ${dropOld}; }`);
              }
              lines.push(`${I}self->${name} = ${tmp};`);
              ctx.define(name, { ctype: `${init.name} *`, varKind: stmt.varKind ?? 'const', isPointer: true, derefType: init.name, _isHeap: true });
              ctx._ensureClassFree(init.name);
              (sctx!.heapFields ??= []).push({ name, cname: init.name });
              sctx!.hasCleanup = true;
              return;
            }
          }
          let ct = stmt.typeAnn ? ctx.resolveType(stmt.typeAnn)
                   : (init ? (ctx.inferType(init) || null) : null);
          // #398 Ф3: eager promise decls are typed by the scan registry
          // (inferType does not model the constructors — it falls back to
          // the ARG type for Promise.resolve/reject) — keeps ctx.define
          // honest for later lookups, e.g. _checkAwaitTarget's sym.ctype.
          // A typeAnn still wins: TS contextual typing (same rule as the
          // scan). #398 Ф3/3: this also types promise ALIASES (`const a = p`)
          // — inferType(Ident) then resolves through the root's honest ctype.
          const eagerEntry = ctx._eagerPromises?.get(name);
          if (eagerEntry && !stmt.typeAnn) ct = eagerEntry.promiseType;
          const prevExpected = ctx._expectedType;
          // Promise_: like Array_, the assignment target (frame field /
          // annotation) wins over re-inference in the constructor branch of
          // callToC — the scan typed the field before symbols existed.
          if (ct?.startsWith('Array_') || ct?.startsWith('Promise_')) ctx._expectedType = ct;
          let initC = ctx._selfE(init);
          ctx._expectedType = prevExpected;
          if (initC === '{0}' && ct) initC = `(${ct}){0}`;
          // #433: a promoted slot is an owner — a re-executed declaration
          // (loop iteration, re-polled finally) overwrites the previous
          // round's value. Release it first; no-op on the zero-filled
          // first round.
          const relOld = _selfSlotReleaseOld(ctx, name);
          if (relOld) lines.push(`${I}${relOld}`);
          lines.push(`${I}self->${name} = ${initC};`);
          if (sctx!.stringFields.includes(name) &&
              (init.kind === 'Ident' || init.kind === 'Member' || init.kind === 'Index')) {
            lines.push(`${I}tsc_string_retain(self->${name});`);
          }
          if (ct) ctx.define(name, { ctype: ct, varKind: stmt.varKind ?? 'const', isPointer: ct.endsWith(' *') });
        }
      } else {
        const tmp: string[] = [];
        ctx.visitStmt(stmt, tmp, 0);
        for (const l of tmp) lines.push(I + l.trim());
      }
    } else if (stmt.kind === 'Return') {
      const sctx = ctx._selfCtx;
      if (stmt.value) {
        const pre: string[] = [];
        const valC = ctx._selfE(stmt.value, { pre });
        for (const l of pre) lines.push(I + l);
        if (sctx?.hasThrows) {
          lines.push(`${I}self->_result = (${sctx.resultCType}){.ok = true, .value = ${valC}};`);
        } else {
          lines.push(`${I}self->_result = ${valC};`);
        }
      } else if (sctx?.hasThrows) {
        lines.push(`${I}self->_result = (${sctx.resultCType}){.ok = true};`);
      }
      // return n / return h of a promoted Arc/heap allocation: the Result
      // owns the reference now — null the field so _cleanup does not
      // release/free it a second time (move-out, #374d).
      _nullOutMovedAsyncField(ctx, sctx, stmt.value, lines, I);
      // Catch-arm return: flush live awaited slots (return e skips, #354)
      ctx._emitLiveSlotFrees(lines, I, stmt.value);
      if (sctx?.hasCleanup) {
        lines.push(`${I}goto _cleanup;`);
      } else {
        lines.push(`${I}self->_done = true;`);
        lines.push(`${I}return;`);
      }
    } else if (stmt.kind === 'Throw') {
      // Catch-arm / finally throws: propagate via _result, divert if a try
      // surrounds the arm, E415 in a non-throws fn (#355 — was: tsc_throw,
      // a global abort)
      _emitAsyncThrowStmt(ctx, stmt, lines, I);
    } else if (stmt.kind === 'Switch') {
      // Async if/else switch form — correct break/continue semantics (#355);
      // the sync C-switch below visitStmt would misroute them (see header
      // comment on this function)
      ctx._emitAsyncSwitch(stmt as Switch, lines, actx, I);
    } else {
      // #449: a statement the async emitter does not dispatch explicitly
      // falls back to the sync emitter, where an await host inside it would
      // degrade into a misleading promise-not-value / throws-contract error
      // (the if-branch guard above is the precedent). Loop bodies are the
      // live case; reject loudly with the slicing text instead (#374/#449).
      if (_containsAwaitHost([stmt])) {
        const k = stmt.kind;
        const what = k === 'For' || k === 'While' || k === 'DoWhile' ? 'a loop body'
          : k === 'Labeled' ? 'a labeled block'
          : 'this construct';
        const hoist = k === 'For' || k === 'While' || k === 'DoWhile' ? 'hoist it above the loop' : 'hoist it above the construct';
        throw ctx.errorCode('E415', stmt, { detail: `"await" inside ${what} is not supported yet: ${hoist} (async state-machine slicing is not implemented)` });
      }
      const tmp: string[] = [];
      ctx.visitStmt(stmt, tmp, 0);
      for (const l of tmp) lines.push(I + l.trim());
    }
}

export function _emitAsyncSwitch(ctx: CodeGenContext, node: Switch, lines: string[], actx: AsyncEmitCtx, I: string) {
    ctx._validateSwitchFallthrough(node);
    const discC = ctx._selfE(node.discriminant);
    const discType = ctx.inferType(node.discriminant);
    const discEnumDef = ctx.classes.get(discType);

    // Build grouped cases: consecutive empty cases + final non-empty case
    const groups: { tests: Expression[]; hasBody: boolean; body?: Stmt[] }[] = [];
    // NOTE: SwitchCase.consequent in AST, but parser emits { test, body } at runtime
    const cases = node.cases as unknown as { test: Expression | null; body: Stmt[] }[];
    for (const c of cases) {
      if (c.body.length === 0) {
        // Empty case — starts a new group or extends current one
        if (groups.length === 0 || groups[groups.length - 1].hasBody) {
          groups.push({ tests: [], hasBody: false });
        }
        if (c.test) groups[groups.length - 1].tests.push(c.test);
      } else {
        // Non-empty case
        if (groups.length === 0 || groups[groups.length - 1].hasBody) {
          groups.push({ tests: [], hasBody: true, body: c.body });
        } else {
          groups[groups.length - 1].hasBody = true;
          groups[groups.length - 1].body = c.body;
        }
        if (c.test) groups[groups.length - 1].tests.push(c.test);
      }
    }

    // Emit if/else if/else chain
    let first = true;
    for (const g of groups) {
      const isDefault = g.tests.length === 0;
      const condParts: string[] = [];
      for (const t of g.tests) {
        if (discEnumDef?.isStringLiteralUnion && t.kind === 'Literal' && t.litType === 'string') {
          condParts.push(`${discC} == ${discEnumDef.enumConstPrefix ?? discType}_${t.value}`);
        } else {
          condParts.push(`${discC} == ${ctx._selfE(t)}`);
        }
      }
      const cond = condParts.length > 1 ? `(${condParts.join(' || ')})` : condParts[0];

      if (isDefault) {
        lines.push(`${I}} else {`);
      } else if (first) {
        lines.push(`${I}if (${cond}) {`);
        first = false;
      } else {
        lines.push(`${I}} else if (${cond}) {`);
      }

      // Emit body statements through async path
      if (g.body) {
        for (const bs of g.body) {
          if (bs.kind === 'Break' && !bs.label) {
            // break inside switch = end of case branch, skip
            continue;
          }
          if (bs.kind === 'Continue' && !bs.label) {
            // continue to the enclosing async loop — same stack the plain
            // Continue branch of _emitAsyncStmt uses (actx.loopLabels is a
            // generator-only field, always empty here — the old lookup made
            // every async switch-continue silently vanish). Flush the live
            // awaited slot first: a switch in a catch arm leaves it live (#355).
            if (ctx._asyncContinueStack?.length) {
              ctx._emitLiveSlotFrees(lines, I + '    ');
              lines.push(`${I}    goto ${ctx._asyncContinueStack[ctx._asyncContinueStack.length - 1]};`);
            } else {
              // No outer async loop — bare continue is an error in switch
              lines.push(`${I}    /* continue without outer loop */`);
            }
            continue;
          }
          if (bs.kind === 'Break' && bs.label) {
            // Labeled break leaves any enclosing catch arm — flush (#355)
            ctx._emitLiveSlotFrees(lines, I + '    ');
            lines.push(`${I}    goto ${bs.label}_break;`);
            continue;
          }
          if (bs.kind === 'Continue' && bs.label) {
            // Labeled continue leaves any enclosing catch arm — flush (#355)
            ctx._emitLiveSlotFrees(lines, I + '    ');
            lines.push(`${I}    goto ${bs.label}_continue;`);
            continue;
          }
          ctx._emitAsyncStmt(bs, lines, actx, I + '    ');
        }
      }
    }
    if (!first) {
      lines.push(`${I}}`);
    }
}

  // Evaluate an expression with the current _selfCtx substitution.
  // exprToC may register temporaries: pre-lines (String _arg_N declarations
  // from argsToC) and post-stmt releases. Without isolation the declarations
  // are lost entirely (`_arg_0` undeclared) and the releases leak into the
  // next visitStmt flush of an unrelated statement. Collect both via `out`.
export function _selfE(ctx: CodeGenContext, expr: Expression | null | undefined, out?: { pre?: string[]; post?: string[] }) {
    if (!expr) return '0';
    const savedCleanups = ctx._postStmtCleanups;
    ctx._postStmtCleanups = [];
    const r = ctx.exprToC(expr, out?.pre ?? [], 0);
    if (out?.post && ctx._postStmtCleanups.length) out.post.push(...ctx._postStmtCleanups);
    ctx._postStmtCleanups = savedCleanups;
    return r;
}

