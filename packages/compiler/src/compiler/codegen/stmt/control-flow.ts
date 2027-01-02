import type { CodeGenContext } from '../../codegen.js';
import type { Assign, Drop, Expression, Ident, SymbolInfo, Stmt, Switch, Block, New, Throw, TypeAnn } from '@tsclang/ast';
import type { ThrowsCtx } from '../top-level/decorators.js';
import { isDecimal, resolveDecimalBase } from '../types/decimal.js';
import { _CELLABLE, _collectArrowCaptures } from '../misc/nested-fns.js';
import { _zeroForCType } from '../misc/new-expr.js';
import { _arcSlotReleaseC } from '../misc/arc-helpers.js';
import { _emitAsyncThrowStmt } from '../async/async-stmt.js';
// #450: circular on purpose — both modules only exchange function
// declarations (hoisted), so the ESM cycle resolves at call time.
import { droppedValueRelease } from './match.js';
export function _emitRetainIfNeeded(ctx: CodeGenContext, valC: string, valNode: Expression, p: (s: string) => void) {
    if (valNode.kind === 'Ident') {
      const sym = ctx.lookup(valNode.name);
      if (sym?.isArc) {
        p(`tsc_arc_retain(${valC});`);
        return;
      }
    }
    if (ctx.inferType(valNode) === 'String' && ['Ident', 'Member', 'Index'].includes(valNode.kind)) {
      p(`tsc_string_retain(${valC});`);
    }
    if (ctx.inferType(valNode) === 'tsc_closure' && ['Ident', 'Member', 'Index'].includes(valNode.kind)) {
      // ARC env: returning a borrowed closure (param, field, array element) —
      // the caller needs its own env ref. Owned locals never reach here:
      // their scope cleanup is suppressed and the ref moves to the caller.
      p(`tsc_env_retain((${valC}).env);`);
    }
}

// #385: `return this;` from a borrowing method — self is a pointer but the
// declared return type is the class by value, so the whole return value is
// the pointee: emit `(*self)`. Applied ONLY when `this` IS the return value;
// a member base (`this.x`) keeps the raw pointer so the generic dot/arrow
// choice stays intact. A class with owned fields must not be shallow-copied
// out of a borrow — that aliases the payload between two owners — so it is
// rejected with E412 (mark the method `move` instead).
function _thisDerefIfWhole(ctx: CodeGenContext, value: Expression | null | undefined, retC: string): string {
    if (value?.kind === 'Ident' && value.name === 'this') {
      const thisSym = ctx.lookup('this');
      if (thisSym?.isPointer && !thisSym._cAlias && ctx._expectedType === thisSym.ctype) {
        if (ctx.classes.get(thisSym.ctype)?._classFreeFn) {
          throw ctx.errorCode('E412', value, { detail: 'cannot return "this" by value from a non-"move" method of a class with owned fields — mark the method "move" or return a clone' });
        }
        return '(*self)';
      }
    }
    return retC;
}

// Normalize a user-written error class name to its C type: the built-in
// `Error` is emitted as `TscError`. Function signatures already normalize
// when building throwsNames; catch params and coverage checks must apply
// the same mapping to compare like with like.
export function _normErrName(name: string): string {
    return name === 'Error' ? 'TscError' : name;
}

// _resultErrTypes entries are either plain names or {name} refs — normalize
// both spellings to a plain C type name.
export function _errTypeName(t: string | { name?: string } | undefined): string {
    return _normErrName(typeof t === 'string' ? t : (t?.name ?? ''));
}

// #356 p2: inheritance-aware coverage. Every throws class embeds TscError as
// its leading `_base` member (top-level/class.ts forces `extends Error` on
// the whole family), so a `throws Error` / `catch (e: Error)` site covers any
// throws class via a `_base` slice. The reverse (a subclass site covering the
// base) stays an error: the C payload has no fields to fill.
export function _coversErrClass(ctx: CodeGenContext, site: string, errClass: string): boolean {
    if (site === errClass) return true;
    if (site !== 'TscError') return false;
    return errClass !== 'TscError' && ctx.classes.get(errClass)?._isThrowsClass === true;
}

// Owned fields a `_base` upcast slice would drop on the floor. String fields
// are released by hand; POD fields are plain values and just vanish; anything
// else owning memory (Array_, Map_, value classes, `T *` Arc slots) makes the
// upcast unsafe → null (the caller raises E415).
export function _upcastReleases(ctx: CodeGenContext, errClass: string, varC: string): string[] | null {
    const cls = ctx.classes.get(errClass);
    const out: string[] = [];
    for (const f of cls?.fields ?? []) {
        const fname = typeof f === 'string' ? f : (f.name ?? f);
        const ftype = (f as { typeAnn?: TypeAnn }).typeAnn ? ctx.resolveType((f as { typeAnn: TypeAnn }).typeAnn) : 'int32_t';
        if (ftype === 'String') { out.push(`tsc_string_release(${varC}.${fname});`); continue; }
        if (ftype === 'bool' || ftype === 'f32' || ftype === 'f64' || ftype === 'd32_t') continue;
        if (/^(u?int(8|16|32|64)_t|size_t|ptrdiff_t|intptr_t|uintptr_t)$/.test(ftype)) continue;
        return null; // owned composite — the slice would leak it
    }
    return out;
}

// #356 p2: the `x._base` upcast expression for a propagated callee error,
// with the subclass's owned String fields released on the error path only
// (the happy path zero-fills the error arm, and tsc_string_release on a NULL
// string would still be a pointless read). `emit` receives each guard line.
export function _wrapErrForCaller(ctx: CodeGenContext, throwsCtx: ThrowsCtx, errExpr: string, calleeSym: SymbolInfo | null, emit?: (s: string) => void) {
    // Throws-contract check (#355): a propagated error must be covered by the
    // caller's own throws list. Without this a foreign class used to fall
    // through as a raw struct copy — invalid C at best, a silently mistyped
    // payload at worst. #356 p2: coverage is inheritance-aware — `throws
    // Error` covers subclass callees through a `_base` slice.
    const callerErrs = throwsCtx.throwsNames.map(_normErrName);
    const calleeErrs = (calleeSym?._resultErrTypes ?? []).map(_errTypeName).filter(Boolean);
    if (calleeErrs.length > 1) {
        // Identical throws lists propagate as-is: the callee's error payload
        // is already the caller's exact union C type. Any other combination
        // (different classes, or same classes in a different order — the
        // tag/_N numbering differs) used to fall through as a raw struct copy
        // into a mismatched type.
        const identical = calleeErrs.length === callerErrs.length && calleeErrs.every((e: string, i: number) => e === callerErrs[i]);
        if (!identical) {
            throw ctx.errorCode('E415', null, { detail: `TypeError: propagating a union-throws call (throws ${calleeErrs.join(' | ')}) into 'throws ${callerErrs.join(' | ')}' is not supported yet: catch it with try/catch or repack the error` });
        }
        return errExpr;
    }
    const errType = calleeErrs[0];
    if (!errType) return errExpr;
    const exact = callerErrs.includes(errType);
    if (!exact && !callerErrs.some((site) => _coversErrClass(ctx, site, errType))) {
        throw ctx.errorCode('E415', null, { detail: `TypeError: call throws ${errType} which is not covered by the enclosing 'throws ${callerErrs.join(' | ')}': catch it with try/catch or declare a compatible throws` });
    }
    if (exact) {
        if (throwsCtx.throwsNames.length <= 1) return errExpr;
        const idx = throwsCtx.throwsNames.indexOf(errType);
        if (idx === -1) return errExpr;
        return `(_ErrUnion_${throwsCtx.errKey}){.tag = _Err_${errType}, ._${idx} = ${errExpr}}`;
    }
    // Inheritance coverage: slice the leading `_base` off the subclass
    // payload. The Result slot dies without a free on this path (the error
    // moves into the caller's Result), so the dropped String fields must be
    // released here; owned composite fields cannot be dropped at all.
    if (errType !== 'TscError' && !ctx.classes.get(errType)?._isThrowsClass) {
        throw ctx.errorCode('E415', null, { detail: `TypeError: call throws ${errType} which is not covered by the enclosing 'throws ${callerErrs.join(' | ')}': catch it with try/catch or declare a compatible throws` });
    }
    const rels = _upcastReleases(ctx, errType, errExpr);
    if (rels === null) {
        throw ctx.errorCode('E415', null, { detail: `TypeError: propagating '${errType}' into 'throws ${callerErrs.join(' | ')}' would drop its owned fields in the upcast to Error: repack the error or release them before propagating` });
    }
    if (rels.length > 0 && emit) {
        for (const r of rels) emit(r);
    }
    const base = `${errExpr}._base`;
    if (throwsCtx.throwsNames.length <= 1) return base;
    const idx = throwsCtx.throwsNames.indexOf('TscError');
    if (idx === -1) return base;
    return `(_ErrUnion_${throwsCtx.errKey}){.tag = _Err_TscError, ._${idx} = ${base}}`;
}

// Emit `if (!_res.ok) { ... }` routing the stored error out of the current
// function: math try jumps to its catch label, goto-cleanup functions wrap,
// store into _result and jump to cleanup, plain throws functions return the
// wrapped error directly. Shared by the bare-call and bare-assign
// auto-propagation paths in _visitControlFlow.
export function _emitPropagateOnFail(ctx: CodeGenContext, sym: SymbolInfo, resName: string, callee: Expression, lines: string[], p: (s: string) => void, I: string): void {
    const tc = ctx._throwsCtx;
    p(`if (!${resName}.ok) {`);
    if (ctx._inMathTry && sym._resultErrTypes?.length === 1 && sym._resultErrTypes[0] === 'MathError') {
        p(`    ${ctx._mathErrVar} = ${resName}.error;`);
        p(`    goto ${ctx._mathCatchLabel};`);
    } else if (ctx._usesGotoCleanup) {
        // #372: the error path leaves the function — live extraction Arcs
        // from an enclosing happy block die here (the call args were fully
        // evaluated into resName above)
        ctx._emitArcLocalReleases(lines, I + '    ');
        ctx._emitFuncCleanup(lines, I + '    ');
        p(`    _result = (${tc!.resultType}){.ok = false, .error = ${ctx._wrapErrForCaller(tc!, `${resName}.error`, sym, (s) => lines.push(I + '    ' + s))}};`);
        p(`    goto cleanup;`);
    } else if (tc) {
        ctx._emitArcLocalReleases(lines, I + '    ');
        ctx._emitFuncCleanup(lines, I + '    ');
        p(`    return (${tc.resultType}){.ok = false, .error = ${ctx._wrapErrForCaller(tc, `${resName}.error`, sym, (s) => lines.push(I + '    ' + s))}};`);
    } else {
        const calleeName = callee.kind === 'Ident' ? callee.name : 'unknown';
        const errTypes = sym._resultErrTypes?.map((t: string | { name: string }) => typeof t === 'string' ? t : t?.name).join(' | ') ?? 'unknown';
        throw ctx.errorCode('E415', callee, { detail: `TypeError: '${calleeName}()' throws ${errTypes} which cannot be caught by 'math try/catch' (only MathError is catchable); use regular try/catch or declare 'throws' on the enclosing function` });
    }
    p(`}`);
}

// #356/#371: shared ctor-argument assembly for `throw new X(...)`. Runs the
// arity checks (TscError takes a single message; a synthesized throws ctor
// takes at most its field params), materializes fresh heap-string rvalues
// into _arg_N temps (X_new takes its String params by borrow and retains
// them — a floating ref inlined into the call would leak) and zero-fills
// missing trailing params like TS field defaults. Returns the ready argument
// list plus the temps the caller must release once the ctor has consumed
// them. Plain TscError literals keep the steal form: no ctor, no release.
export function _throwNewArgsToC(
    ctx: CodeGenContext, val: New, errClass: string, lines: string[], depth: number,
    p: (s: string) => void,
): { argCs: string[]; argTmps: string[] } {
    if (errClass === 'TscError' && (val.args?.length ?? 0) > 1) {
        throw ctx.errorCode('E415', val, { detail: `TypeError: 'new Error(...)' takes a single message argument: extra constructor arguments are not supported` });
    }
    const synthParams = ctx.classes.get(errClass)?._synthCtorParams;
    const nArgs = val.args?.length ?? 0;
    if (synthParams && nArgs > synthParams.length) {
        throw ctx.errorCode('E415', val, { detail: `TypeError: throws class constructor '${val.name}' takes at most ${synthParams.length} argument(s) (${synthParams.map((pp) => pp.name).join(', ')}), but got ${nArgs}` });
    }
    const argCs: string[] = [];
    const argTmps: string[] = [];
    for (const a of val.args ?? []) {
        const argExpr = a.expr ?? a;
        if (errClass !== 'TscError' && ctx._isHeapStringInit(argExpr)) {
            const t = `_arg_${ctx.tempCount++}`;
            p(`String ${t} = ${ctx.exprToC(argExpr, lines, depth)};`);
            argCs.push(t);
            argTmps.push(t);
        } else {
            argCs.push(ctx.exprToC(argExpr, lines, depth));
        }
    }
    if (errClass === 'TscError') {
        argCs.length = Math.min(argCs.length, 1);
        if (argCs.length === 0) argCs.push('STR_LIT("")');
    } else if (synthParams && argCs.length < synthParams.length) {
        // Trailing fields left out of the throw zero-init like TS field
        // defaults; an empty message keeps the historical "" form for
        // message-only classes (#356)
        for (let i = argCs.length; i < synthParams.length; i++) {
            argCs.push(i === 0 && synthParams[0].name === 'msg' && argCs.length === 0 ? 'STR_LIT("")' : _zeroForCType(synthParams[i].ctype));
        }
    } else if (argCs.length === 0) {
        argCs.push('STR_LIT("")');
    }
    return { argCs, argTmps };
}

// #357: sync `throw new X(...)` inside a try — the try registered its catch
// arms in ctx._syncTryInfo; materialize the payload into the matching arm's
// slot and jump to its label (static dispatch: the class is known at the
// throw site). A bare arm takes no payload slot, so the value is
// materialized into a temp, freed right away and the jump follows.
// #436: returns false when no arm matches and the enclosing function
// declares `throws` — the throw falls through to the function's own
// propagation path. Without a throws contract an uncovered throw stays a
// compile error: it would escape a function that declares nothing.
export function _emitSyncTryThrow(
    ctx: CodeGenContext, val: New, lines: string[], depth: number,
    p: (s: string) => void,
): boolean {
    const errClass = val.name === 'Error' ? 'TscError' : val.name;
    const arms = ctx._syncTryInfo!.arms;
    // #356 p2: a `catch (e: Error)` arm covers any throws class (its `_base`
    // slice); a subclass arm never covers the base or a sibling.
    const armIdx = arms.findIndex((a) => {
        if (!a.typeAnn) return true;
        return _coversErrClass(ctx, a.typeAnn.name === 'Error' ? 'TscError' : a.typeAnn.name, errClass);
    });
    if (armIdx < 0) {
        if (ctx._throwsCtx) return false;
        throw ctx.errorCode('E415', val, { detail: `TypeError: thrown class '${val.name}' is not caught by any catch clause — add a matching arm or declare "throws" on the enclosing function` });
    }
    const arm = arms[armIdx];
    const { argCs, argTmps } = _throwNewArgsToC(ctx, val, errClass, lines, depth, p);
    const errCtor = errClass === 'TscError' ? `(TscError){ .message = ${argCs[0]} }` : `${errClass}_new(${argCs.join(', ')})`;
    // Base-arm binding: the slot is TscError, the ctor builds a subclass —
    // slice off `_base` and hand the slot the single ownership of the message
    // (released at the arm end via msgOwned; String literals release as no-ops).
    // A bare arm takes no payload — the whole struct is freed right below, so
    // owned composite fields are fine there and only the binding path guards.
    const armSite = arm.typeAnn ? (arm.typeAnn.name === 'Error' ? 'TscError' : arm.typeAnn.name) : null;
    if (armSite === 'TscError' && errClass !== 'TscError' && arm.param) {
        const upVar = `_up_${ctx.tempCount++}`;
        const rels = _upcastReleases(ctx, errClass, upVar);
        if (rels === null) {
            throw ctx.errorCode('E415', val, { detail: `TypeError: '${errClass}' has owned composite fields — upcasting it to 'Error' in catch would leak them; catch '${errClass}' itself or drop the owned fields` });
        }
        p(`${errClass} ${upVar} = ${errCtor};`);
        for (const t of argTmps) p(`tsc_string_release(${t});`);
        for (const r of rels) p(r);
        p(`${arm.varName} = ${upVar}._base;`);
        arm.msgOwned = true;
        p(`goto ${arm.label};`);
        return true;
    }
    if (arm.param) {
        // The slot was declared ({0}) before the try body — assigning the
        // ctor value hands it exactly one owner: the arm frees it at the end
        p(`${arm.varName} = ${errCtor};`);
        for (const t of argTmps) p(`tsc_string_release(${t});`);
    } else {
        const tmp = `_thrown_${ctx.tempCount++}`;
        p(`${errClass} ${tmp} = ${errCtor};`);
        for (const t of argTmps) p(`tsc_string_release(${t});`);
        if (errClass !== 'TscError') {
            ctx._ensureClassFree(errClass);
            const freeFn = ctx.classes.get(errClass)?._classFreeFn;
            if (freeFn) p(`${freeFn}(&${tmp});`);
        }
    }
    p(`goto ${arm.label};`);
    return true;
}

// #436: String-field retain list for a borrow (or an alias of a live slot)
// landing in a same-class arm slot. The bitwise struct copy shares every
// String with the owner while the arm end frees the whole class — each
// shared ref needs an independent retain. Owned composite fields make the
// borrow uncatchable without a double-free → null (the caller raises E415).
export function _retainErrFields(ctx: CodeGenContext, errClass: string, varC: string): string[] | null {
    if (errClass === 'TscError') return [`tsc_string_retain(${varC}.message);`];
    const cls = ctx.classes.get(errClass);
    const out: string[] = [`tsc_string_retain(${varC}._base.message);`];
    for (const f of cls?.fields ?? []) {
        const fname = typeof f === 'string' ? f : (f.name ?? f);
        const ftype = (f as { typeAnn?: TypeAnn }).typeAnn ? ctx.resolveType((f as { typeAnn: TypeAnn }).typeAnn) : 'int32_t';
        if (ftype === 'String') { out.push(`tsc_string_retain(${varC}.${fname});`); continue; }
        if (ftype === 'bool' || ftype === 'f32' || ftype === 'f64' || ftype === 'd32_t') continue;
        if (/^(u?int(8|16|32|64)_t|size_t|ptrdiff_t|intptr_t|uintptr_t)$/.test(ftype)) continue;
        return null; // owned composite — the arm-end free would double-free it
    }
    return out;
}

// #448/#450: one arm entry of a planned sync divert. Shared by the
// catchless-try divert (match.ts, #448) and the control-flow throws-call
// divert (#450) — both fly a Result error into the live sync-try arms.
export type _SyncDivertArm = {
    arm: NonNullable<CodeGenContext['_syncTryInfo']>['arms'][number];
    cls: string;
    errExpr: string;
};

// #448/#450: screen the error classes of a Result slot against the live
// sync-try arms. Covered classes divert into the arm slot; a base-arm
// upcast of a class with owned composite fields cannot divert (the dropped
// fields would leak) — that class stays uncovered and the throws contract
// (propagation / E415) answers for it.
export function _screenSyncDivertArms(
    ctx: CodeGenContext, resName: string, errTypes: string[],
): { divertArms: _SyncDivertArm[]; uncovered: { cls: string; idx: number }[] } {
    const divertArms: _SyncDivertArm[] = [];
    const uncovered: { cls: string; idx: number }[] = [];
    const norm = errTypes.map((t) => _errTypeName(t)).filter(Boolean) as string[];
    for (let i = 0; i < norm.length; i++) {
        const cls = norm[i];
        const errExpr = norm.length > 1 ? `${resName}.error._${i}` : `${resName}.error`;
        const armIdx = ctx._syncTryInfo!.arms.findIndex((a) => !a.typeAnn || _coversErrClass(ctx, a.ctype, cls));
        if (armIdx < 0) { uncovered.push({ cls, idx: i }); continue; }
        const arm = ctx._syncTryInfo!.arms[armIdx];
        if (arm.param && arm.ctype === 'TscError' && cls !== 'TscError' && _upcastReleases(ctx, cls, errExpr) === null) {
            uncovered.push({ cls, idx: i }); continue;
        }
        divertArms.push({ arm, cls, errExpr });
    }
    return { divertArms, uncovered };
}

// #448/#450: emit the divert — every class a live arm covers jumps there
// (the goto skips the Result free, so the bitwise copy into the arm slot is
// the payload's single owner — the arm end frees it). Union callees
// dispatch per tag inside one !ok block. `multi` follows the RAW errTypes
// length (the union layout is laid out by the callee, not by the screen).
export function _emitSyncDivertArms(
    ctx: CodeGenContext, p: (s: string) => void,
    resName: string, errTypes: string[], divertArms: _SyncDivertArm[],
): void {
    if (divertArms.length === 0) return;
    const multi = errTypes.length > 1;
    p(`if (!${resName}.ok) {`);
    for (const d of divertArms) {
        if (multi) p(`    if (${resName}.error.tag == _Err_${d.cls}) {`);
        const bI = multi ? '        ' : '    ';
        const { arm, cls, errExpr } = d;
        if (!arm.param) {
            // Bare arm: no slot to bind — the payload dies here (the Result
            // slot's single owner is consumed by the temp + free)
            const tmp = `_thrown_${ctx.tempCount++}`;
            p(`${bI}${cls} ${tmp} = ${errExpr};`);
            if (cls !== 'TscError') {
                ctx._ensureClassFree(cls);
                const freeFn2 = ctx.classes.get(cls)?._classFreeFn;
                if (freeFn2) p(`${bI}${freeFn2}(&${tmp});`);
            } else {
                p(`${bI}tsc_string_release(${tmp}.message);`);
            }
        } else if (arm.ctype === 'TscError' && cls !== 'TscError') {
            // Base-arm upcast: the message moves into the slot, the
            // subclass's dropped String extras are released here (owned
            // composites were screened out as uncovered)
            p(`${bI}${arm.varName} = ${errExpr}._base;`);
            for (const r of _upcastReleases(ctx, cls, errExpr) ?? []) p(`${bI}${r}`);
            arm.msgOwned = true;
        } else {
            // Direct arm: the whole struct moves into the slot
            p(`${bI}${arm.varName} = ${errExpr};`);
            if (cls === 'TscError') arm.msgOwned = true;
        }
        p(`${bI}goto ${arm.label};`);
        if (multi) p(`    }`);
    }
    p(`}`);
}

// #436: sync `throw <expr>` (anything but `new`) inside a try — the same
// static dispatch as _emitSyncTryThrow, but the payload already exists, so
// what flies into the arm slot depends on the throw-site expression:
// - an owned local moves (scope cleanup suppressed, the arm frees it);
// - a borrow (field/element read) or an alias of a live slot retain-copies
//   (the arm-end free is unconditional — a slot-leak would double-free);
// - a fresh expression moves, exactly like the ctor form;
// - a subclass landing in a base `catch (e: Error)` arm enters as its
//   `_base` slice: a move hand-releases the dropped String extras, a borrow
//   retains the message only and leaves the extras with the owner.
// A bare arm binds nothing: moves/fresh values die at the throw site,
// borrows/aliases simply stay with their owner. Returns false when no arm
// matches and the enclosing function declares `throws` — the caller lets
// the normal propagation path take over.
export function _emitSyncTryThrowValue(
    ctx: CodeGenContext, stmt: Throw, val: Expression, lines: string[], depth: number,
    p: (s: string) => void,
): boolean {
    const arms = ctx._syncTryInfo!.arms;
    // inferType speaks source names — normalize Error → TscError to compare
    // with the (already normalized) arm ctypes.
    const actualC = (() => { const r = ctx.inferType(val) || 'TscError'; return r === 'Error' ? 'TscError' : r; })();
    const armIdx = arms.findIndex((a) => !a.typeAnn || _coversErrClass(ctx, a.ctype, actualC));
    if (armIdx < 0) {
        if (ctx._throwsCtx) return false;
        throw ctx.errorCode('E415', stmt, { detail: `TypeError: thrown class '${actualC === 'TscError' ? 'Error' : actualC}' is not caught by any catch clause — add a matching arm or declare "throws" on the enclosing function` });
    }
    const arm = arms[armIdx];
    const isBorrow = val.kind === 'Member' || val.kind === 'Index';
    // At the top level, owned vars register their cleanup into the main()
    // scope (block-cleanup level 0) — invisible to the function-body scan,
    // so the divert opts in to it there (#436).
    const atTopLevel = !ctx.inFunction;
    const wasOwnedLocal = val.kind === 'Ident' && ctx._hasCleanupFor((val as Ident).name, atTopLevel);
    // The move bookkeeping mirrors the escape path (#354): suppress the
    // scope cleanup before the value is read, or the free after the move
    // would release the transferred ownership.
    if (wasOwnedLocal) {
        ctx._suppressCleanupFor((val as Ident).name, atTopLevel);
        ctx._markPoolVarMoved(val);
    }
    const errC = ctx.exprToC(val, lines, depth);
    // #437: the payload moved into the arm slot (or died at the throw site)
    // — the source ident is dead for the rest of the frame, later reads are
    // E002. After exprToC: an earlier mark would trip the checker here.
    ctx._markThrowMoved(val);
    // A borrow or an alias of a live slot keeps the payload with its owner —
    // everything else (a moved local, a fresh expression) is the sole owner
    // of what lands in the slot / dies at the throw site.
    const aliasLike = isBorrow || (!wasOwnedLocal && val.kind === 'Ident');
    // Bare arm: no slot to bind — an owned payload dies here, a borrow or
    // alias stays with its owner untouched.
    if (!arm.param) {
        if (!aliasLike) {
            const tmp = `_thrown_${ctx.tempCount++}`;
            p(`${actualC} ${tmp} = ${errC};`);
            if (actualC !== 'TscError') {
                ctx._ensureClassFree(actualC);
                const freeFn = ctx.classes.get(actualC)?._classFreeFn;
                if (freeFn) p(`${freeFn}(&${tmp});`);
            } else {
                p(`tsc_string_release(${tmp}.message);`);
            }
        }
        p(`goto ${arm.label};`);
        return true;
    }
    // Upcast: a subclass payload lands in a TscError slot as its `_base` slice.
    if (arm.ctype === 'TscError' && actualC !== 'TscError') {
        if (aliasLike) {
            p(`${arm.varName} = ${errC}._base;`);
            p(`tsc_string_retain(${arm.varName}.message);`);
        } else {
            const upVar = `_up_${ctx.tempCount++}`;
            const rels = _upcastReleases(ctx, actualC, upVar);
            if (rels === null) {
                throw ctx.errorCode('E415', stmt, { detail: `TypeError: '${actualC}' has owned composite fields — upcasting it to 'Error' in catch would leak them; catch '${actualC}' itself or drop the owned fields` });
            }
            p(`${actualC} ${upVar} = ${errC};`);
            for (const r of rels) p(r);
            p(`${arm.varName} = ${upVar}._base;`);
        }
        // Both paths put exactly one message reference in the slot (moved or
        // retained) — the arm end releases it (literals release as no-ops).
        arm.msgOwned = true;
        p(`goto ${arm.label};`);
        return true;
    }
    // Direct arm: the slot takes the whole struct. Subclass slots free via
    // the class free fn (message + extras); a TscError slot owns the message.
    p(`${arm.varName} = ${errC};`);
    if (aliasLike) {
        const rets = _retainErrFields(ctx, actualC, arm.varName);
        if (rets === null) {
            throw ctx.errorCode('E415', stmt, { detail: `TypeError: '${actualC}' has owned composite fields — catching a borrowed one would double-free them; catch it by value first` });
        }
        for (const r of rets) p(r);
    }
    if (actualC === 'TscError') arm.msgOwned = true;
    p(`goto ${arm.label};`);
    return true;
}

// #399 stage 2 §5: the drop(x) statement — every death point runs the
// destructor, frees per the class strategy, then nulls the slot so the
// scope-exit auto-drop no-ops on it. The variable is consumed (moved):
// any later read is E002, exactly like a move-assign.
function _emitDropStatement(ctx: CodeGenContext, dropExpr: Drop, stmt: Stmt, lines: string[], p: (s: string) => void, I: string): void {
    ctx._checkNoBareThrows(dropExpr.expr);
    const arg = dropExpr.expr;
    if (arg?.kind !== 'Ident') {
        throw ctx.errorCode('E416', stmt, { detail: 'drop() expects a local variable name' });
    }
    const sym = ctx.lookup(arg.name);
    const t = sym?.ctype ?? '';
    const inner = t.endsWith(' *') ? t.slice(0, -2) : null;
    const cls = inner ? ctx.classes.get(inner) : null;
    if (cls?._isPool) {
        ctx._ensurePoolDrop(inner!);
        p(`${cls._poolDropFn}(${arg.name});`);
    } else if (cls?._isHeap) {
        // #399 stage 3 §5: an @arena slot drops its destructor only (a POD
        // arena class drops nothing — null — the slot still nulls/consumes).
        const _drop = ctx._heapDeathDrop(inner!, arg.name);
        if (_drop) p(`if (${arg.name} != NULL) { ${_drop}; }`);
    } else {
        throw ctx.errorCode('E416', stmt, { detail: `drop() can only be used on @heap/@pool/@arena pointers — "${arg.name}" is ${t || 'unknown'}` });
    }
    // Consume: null the slot right after the drop line and mark moved —
    // the auto-drop at scope exit skips it, a re-read hits E002.
    ctx._pushPostStmtCleanup(`${I}${arg.name} = NULL;`);
    ctx._flushPostStmtCleanups(lines);
    if (sym) {
        sym._moved = true;
        sym._movedLine = stmt.line;
        sym._movedSourceNode = arg;
    }
}

// #450: does this expression, used as a statement, call a throws function
// or method bare (no '?'/'!' handling)? Such a call must never compile to a
// discarded Result — route it through the ExprStmt checker/divert paths.
export function _bareThrowsCallExpr(ctx: CodeGenContext, e: Expression | undefined | null): boolean {
    if (!e || e.kind !== 'Call') return false;
    if (e.callee?.kind === 'Ident') return !!ctx.lookup(e.callee.name)?._isThrowsFunc;
    if (e.callee?.kind === 'Member') {
        const objType = ctx.inferType(e.callee.object);
        return !!ctx.classes.get(objType)?._methodNames?.get(e.callee.prop)?._isThrowsFunc;
    }
    return false;
}

export function _visitControlFlow(ctx: CodeGenContext, node: Stmt, lines: string[], depth: number) {
    ctx._currentNode = node;
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);
    switch (node.kind) {
      case 'ExprStmt': {
        const expr = node.expr;
        // #399 stage 2 §5: drop(x) — the universal ownership statement.
        // Emits the death drop + nullout and consumes the variable (moved →
        // E002 on re-read; the scope-exit auto-drop sees moved — no double free).
        if (expr?.kind === 'Drop') {
          _emitDropStatement(ctx, expr, node, lines, p, I);
          break;
        }
        // Bare async call discards the promise and swallows errors (#362
        // p.2): the async fn has no C symbol, so the call would not link.
        if (expr?.kind === 'Call' && expr.callee?.kind === 'Ident' && ctx._asyncFuncs?.has(expr.callee.name)) {
          throw ctx.errorCode('E415', node, {
            detail: `TypeError: async call '${expr.callee.name}()' discards its promise — store it and await it: 'const p = ${expr.callee.name}(); const v = await p'`,
          });
        }
        // #450: a throws call inside control flow of a try body (if branch,
        // loop body) diverts into the live sync-try arms — the same rule as
        // a direct throw (#436): the local handler wins over the throws
        // contract. The divert goto skips any Result free, so the bitwise
        // copy into the arm slot is the single owner. Functions and throws
        // methods share the route (MethodInfo mirrors the Result fields).
        if (ctx._syncTryInfo && expr.kind === 'Call' && (expr.callee?.kind === 'Ident' || expr.callee?.kind === 'Member')) {
          const callee = expr.callee;
          const symLike: Partial<SymbolInfo> | null = callee.kind === 'Ident'
            ? ctx.lookup(callee.name)
            : (ctx.classes.get(ctx.inferType(callee.object) ?? '')?._methodNames?.get(callee.prop) ?? null);
          if (symLike?._isThrowsFunc) {
            const what = callee.kind === 'Ident' ? `function '${callee.name}()'` : `method '${callee.prop}()'`;
            const errTypes = (symLike._resultErrTypes ?? []) as string[];
            const resName = `_res_${ctx.tempCount++}`;
            const callC = ctx.exprToC(expr, lines, depth);
            p(`${symLike._resultType} ${resName} = ${callC};`);
            const { divertArms, uncovered } = _screenSyncDivertArms(ctx, resName, errTypes);
            if (uncovered.length > 0 && !ctx._throwsCtx) {
              throw ctx.errorCode('E415', node, { detail: `TypeError: throws ${what} inside try propagates ${uncovered.map((u) => u.cls).join(' | ')}: no enclosing catch clause matches and '${ctx.currentFuncName ?? '<function>'}' does not declare 'throws'` });
            }
            if (divertArms.length === 0 && uncovered.length === 0) {
              // Defensive: a throws callee with no error classes would leak
              // the Result slot on every route — refuse loudly.
              throw ctx.errorCode('E415', node, { detail: `TypeError: call to throws ${what} requires error handling: use '?', '!', try/catch, or declare 'throws' on the enclosing function` });
            }
            _emitSyncDivertArms(ctx, p, resName, errTypes, divertArms);
            // Partial divert in a throws function: the leftover classes
            // still propagate out (a single one re-wraps from its union
            // slot member; a strict subset would need a renumbered
            // sub-union — fail loud instead, same rule as #448)
            if (uncovered.length > 0) {
              if (uncovered.length > 1 && uncovered.length < errTypes.length) {
                throw ctx.errorCode('E415', node, { detail: `TypeError: propagating a union subset (${uncovered.map((u) => u.cls).join(' | ')}) after a partial divert is not supported yet: repack the error or catch every class` });
              }
              const tc = ctx._throwsCtx!;
              const full = uncovered.length === errTypes.length;
              const errExpr = full || errTypes.length === 1 ? `${resName}.error` : `${resName}.error._${uncovered[0].idx}`;
              const subSym = (full ? symLike : { ...symLike, _resultErrTypes: [uncovered[0].cls] }) as SymbolInfo;
              const rels: string[] = [];
              const wrapped = ctx._wrapErrForCaller(tc, errExpr, subSym, (s) => rels.push(s));
              p(`if (!${resName}.ok) {`);
              for (const r of rels) p(`    ${r}`);
              if (ctx._hasPendingCleanups()) ctx._emitFuncCleanup(lines, I + '    ');
              if (ctx._usesGotoCleanup) {
                p(`    _result = (${tc.resultType}){.ok = false, .error = ${wrapped}};`);
                p(`    goto cleanup;`);
              } else {
                p(`    return (${tc.resultType}){.ok = false, .error = ${wrapped}};`);
              }
              p(`}`);
            }
            // #450: an owned value arm discarded in statement position leaks
            // — Result_free never touches the value by design (#354);
            // release it on the happy path exactly like the top-level pose
            if (!symLike._resultIsVoid && symLike._resultValueType) {
              const rel = droppedValueRelease(ctx, symLike._resultValueType, `${resName}.value`);
              if (rel) p(`if (${resName}.ok) { ${rel} }`);
            }
            ctx._flushPostStmtCleanups(lines);
            break;
          }
        }
        // Auto-propagate calls to throws functions inside a throws function or math try/catch
        if ((ctx._throwsCtx || ctx._inMathTry) && expr.kind === 'Call') {
          const callee = expr.callee;
          const sym = callee.kind === 'Ident' ? ctx.lookup(callee.name) : null;
          if (sym?._isThrowsFunc) {
            const resName = `_res_${ctx.tempCount++}`;
            const callC = ctx.exprToC(expr, lines, depth);
            p(`${sym._resultType} ${resName} = ${callC};`);
            _emitPropagateOnFail(ctx, sym, resName, callee, lines, p, I);
            ctx._flushPostStmtCleanups(lines);
            break;
          }
        }
        // `v = throwsCall()` inside a throws function: auto-propagate the
        // error, then move the value into the slot on the happy path
        if ((ctx._throwsCtx || ctx._inMathTry) && expr.kind === 'Assign' && expr.op === '=' && expr.right?.kind === 'Call' && expr.right.callee?.kind === 'Ident') {
          const callee = expr.right.callee;
          const sym = ctx.lookup(callee.name);
          if (sym?._isThrowsFunc) {
            if (expr.left.kind !== 'Ident') {
              throw ctx.errorCode('E415', expr, { detail: `TypeError: assigning the result of throws function '${callee.name}()' to a property or element is not supported yet: use a temporary variable, '?', '!', or try/catch` });
            }
            const resName = `_res_${ctx.tempCount++}`;
            const callC = ctx.exprToC(expr.right, lines, depth);
            p(`${sym._resultType} ${resName} = ${callC};`);
            _emitPropagateOnFail(ctx, sym, resName, callee, lines, p, I);
            // Happy path: release the old owned value, move the new one in.
            // Result_free never frees the value arm, so the slot ends up the
            // single owner of the moved string.
            if (ctx.inferType(expr.left) === 'String') {
              p(`tsc_string_release(${expr.left.name});`);
            }
            p(`${expr.left.name} = ${resName}.value;`);
            ctx._flushPostStmtCleanups(lines);
            break;
          }
        }
        // `v = throwsCall()` with no error handling in scope: the raw Result
        // would land in the slot's position — reject with E415 instead of
        // emitting invalid C (bare assign outside try/throws)
        if (expr.kind === 'Assign' && expr.op === '=' && expr.right?.kind === 'Call') {
          const callee = expr.right.callee;
          if (callee?.kind === 'Ident') {
            const sym = ctx.lookup(callee.name);
            if (sym?._isThrowsFunc) {
              throw ctx.errorCode('E415', node, { detail: `TypeError: Assigning the result of throws function '${callee.name}()' requires error handling: use '?', '!', try/catch, or declare 'throws' on the enclosing function` });
            }
          } else if (callee?.kind === 'Member') {
            const objType = ctx.inferType(callee.object);
            const cls = ctx.classes.get(objType);
            const methodInfo = cls?._methodNames?.get(callee.prop);
            if (methodInfo?._isThrowsFunc) {
              throw ctx.errorCode('E415', node, { detail: `TypeError: assigning the result of throws method '${callee.prop}()' is not supported yet: use a temporary variable, '?', '!', or try/catch` });
            }
          }
        }
        if (!ctx._throwsCtx && !ctx._inMathTry && expr.kind === 'Call' && expr.callee?.kind === 'Ident') {
          const sym = ctx.lookup(expr.callee.name);
          if (sym?._isThrowsFunc) {
            throw ctx.errorCode('E415', node, { detail: `TypeError: Call to throws function '${expr.callee.name}()' requires error handling: use '?', '!', try/catch, or declare 'throws' on the enclosing function` });
          }
        }
        // Check method calls: obj.method() where method is throws
        if (!ctx._throwsCtx && !ctx._inMathTry && expr.kind === 'Call' && expr.callee?.kind === 'Member') {
          const objType = ctx.inferType(expr.callee.object);
          const cls = ctx.classes.get(objType);
          if (cls?._methodNames) {
            const methodInfo = cls._methodNames.get(expr.callee.prop);
            if (methodInfo?._isThrowsFunc) {
              throw ctx.errorCode('E415', node, { detail: `TypeError: Call to throws method '${expr.callee.prop}()' requires error handling: use '?', '!', try/catch, or declare 'throws' on the enclosing function` });
            }
          }
        }
        // #385: a move method called for its side effect in statement
        // position — `a.dispose()` — still hands back an owned value by
        // value; dropping it on the floor would leak it. Park the result in
        // a temp and release it right away. Void move methods and returns
        // without a class `_free` need no temp.
        if (expr.kind === 'Call' && expr.callee?.kind === 'Member' && expr.callee.object?.kind === 'Ident') {
          const recvT = ctx.inferType(expr.callee.object);
          const recvCls = recvT ? ctx.classes.get(recvT) : null;
          const methodInfo = recvCls?._methodNames?.get(expr.callee.prop);
          if (methodInfo?.isMoveMethod) {
            const retT = methodInfo.retType ?? '';
            const c0 = ctx.exprToC(node.expr, lines, depth);
            if (retT && retT !== 'void' && ctx.classes.get(retT)?._userClass) {
              ctx._ensureClassFree(retT);
              const retFreeFn = ctx.classes.get(retT)?._classFreeFn;
              if (retFreeFn) {
                const tmp = `_move_call_${ctx.tempCount++}`;
                p(`${retT} ${tmp} = ${c0};`);
                p(`${retFreeFn}(&${tmp});`);
              } else {
                p(`${c0};`);
              }
            } else {
              p(`${c0};`);
            }
            ctx._flushPostStmtCleanups(lines);
            break;
          }
        }
        const c = ctx.exprToC(node.expr, lines, depth);
        if (c && c !== '') {
          // Block-form assignments (&&=, ||=, ??=) already include semicolons
          if ((c.startsWith('{') && c.endsWith('}')) || c.startsWith('if (')) p(c);
          else p(`${c};`);
        }
        ctx._flushPostStmtCleanups(lines);
        break;
      }

      case 'Return': {
        const _prevET_ret = ctx._expectedType;
        ctx._expectedType = resolveDecimalBase(ctx, ctx.currentFuncReturnType) ?? ctx.currentFuncReturnType ?? null;
        // Inside Iterable iter_next body: translate return null/val to opt_T
        if (ctx._inIterNextBody) {
          const optType = ctx._iterNextOptType;
          const isNull = !node.value || (node.value.kind === 'Literal' && node.value.litType === 'null');
          if (isNull) {
            lines.push(`${I}return (${optType}){false, 0};`);
          } else {
            ctx._inReturnContext = true;
            const valC = ctx.exprToC(node.value!, lines, depth);
            ctx._inReturnContext = false;
            ctx._emitRetainIfNeeded(valC, node.value!, p);
            const retVal = ctx._iterNextIsComplex ? `&(${valC})` : valC;
            lines.push(`${I}return (${optType}){true, ${retVal}};`);
          }
          ctx._expectedType = _prevET_ret;
          break;
        }
        // Check bare throws in return value, unless auto-propagate will handle it
        const _retAutoProp = ctx._throwsCtx && node.value?.kind === 'Call' &&
          node.value.callee?.kind === 'Ident' && ctx.lookup(node.value.callee.name)?._isThrowsFunc;
        if (!_retAutoProp) ctx._checkNoBareThrows(node.value);
        // Error: return inside finally block
        if (ctx._inFinallyBlock) {
          throw ctx.errorCode('E415', null, { detail: 'TypeError: Cannot return inside a finally block' });
        }
        const funcSym = ctx.currentFuncName ? ctx.lookup(ctx.currentFuncName) : null;
        const retTypeAnn = funcSym?.returnType;
        const isRefReturn = retTypeAnn?.kind === 'TypeRef' && retTypeAnn.name === 'Ref';
        const isMutReturn = retTypeAnn?.kind === 'TypeRef' && retTypeAnn.name === 'Mut';
        if ((isRefReturn || isMutReturn) && node.value?.kind === 'Index') {
          throw ctx.errorCode('E017', null, { detail: 'borrow to array element' });
        }
        if (ctx.currentFuncReturnType?.startsWith('const ') &&
            ctx.currentFuncReturnType?.includes(' *') &&
            node.value?.kind === 'Ident') {
          // Check if return type is Ref<T> (i.e., const T * from resolveType)
          // and the returned value is a local (non-param) variable
          const retSym = ctx.lookup(node.value.name);
          if (retSym && !retSym.isPointer && !retSym.isRefParam && !retSym.funcName) {
            throw ctx.errorCode('E017', null, { detail: `reference to local variable '${node.value.name}'` });
          }
        }
        if (isMutReturn && node.value?.kind === 'Ident') {
          const retSym = ctx.lookup(node.value.name);
          if (retSym && !retSym.isPointer && !retSym.isRefParam && !retSym.funcName) {
            throw ctx.errorCode('E017', null, { detail: `mutable borrow to local variable '${node.value.name}'` });
          }
        }
        // #384: returning a field/element of an owned type shallow-copies it
        // while the owner (this/param/caller local) still frees the payload.
        // Ref/Mut returns above already left the borrow positions open.
        if (!isRefReturn && !isMutReturn) {
          // #451: a borrow ident returned by value emits the pointer itself —
          // invalid C. Same E016 contract as the call-argument position.
          // #458: in a throws function the C return type is the Result
          // struct by value — the slot the value actually lands in is the
          // Result's .value arm, typed origRetType. Gate on that, or every
          // `return arcLocal` from a throws fn false-positives with E016.
          ctx._checkBorrowIntoOwnedSlot(
            node.value,
            ctx._throwsCtx ? ctx._throwsCtx.origRetType : ctx.currentFuncReturnType,
          );
          ctx._checkMoveOutOfOwner(node.value);
        }
        // ARC env: returning a closure var marks the fn for call sites —
        // `const f = thisFn()` then owns the result (env release at scope exit)
        if (node.value?.kind === 'Ident' && ctx._curFuncName) {
          const rvSym = ctx.lookup(node.value.name);
          if (rvSym?.isClosure) {
            const fs = ctx.lookup(ctx._curFuncName);
            if (fs) fs._returnsCapturingClosure = true;
          }
        }
        // Unknown return: auto-wrap primitive in tsc_unknown_from_XXX
        const _isUnknownReturn = ctx.currentFuncReturnType === 'tsc_unknown';
        const _wrapUnknownReturn = (valC: string, valNode: Expression) => {
          if (!_isUnknownReturn) return valC;
          const valType = ctx.inferType(valNode);
          const packer = ctx._unknownPackerFor(valType);
          ctx._ensureUnknownStruct();
          return `${packer}(${valC})`;
        };
        // Auto-propagate: return throwsFunc() inside a throws function
        if (ctx._throwsCtx && node.value?.kind === 'Call') {
          const callee = node.value.callee;
          const sym = callee?.kind === 'Ident' ? ctx.lookup(callee.name) : null;
          if (sym?._isThrowsFunc) {
            const tc = ctx._throwsCtx;
            const resName = `_res_${ctx.tempCount++}`;
            const callC = ctx.exprToC(node.value, lines, depth);
            p(`${sym._resultType} ${resName} = ${callC};`);
            if (ctx._inMathTry && sym._resultErrTypes?.length === 1 && sym._resultErrTypes[0] === 'MathError') {
              p(`if (!${resName}.ok) { ${ctx._mathErrVar} = ${resName}.error; goto ${ctx._mathCatchLabel}; }`);
            } else if (ctx._usesGotoCleanup) {
              // #372: both paths below leave the function — live extraction
              // Arcs from an enclosing happy block die here (resName already
              // holds the fully evaluated call result). The upcast releases
              // are captured first: the emit callback fires while the wrapper
              // expression is being built, so pushing them straight would
              // land the lines before this if-guard (happy-path UB).
              const rels: string[] = [];
              const wrapped = ctx._wrapErrForCaller(tc!, `${resName}.error`, sym, (s) => rels.push(s));
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              p(`if (!${resName}.ok) {`);
              for (const r of rels) p(`    ${r}`);
              p(`    _result = (${tc!.resultType}){.ok = false, .error = ${wrapped}};`);
              p(`    goto cleanup;`);
              p(`}`);
            } else {
              const rels: string[] = [];
              const wrapped = ctx._wrapErrForCaller(tc, `${resName}.error`, sym, (s) => rels.push(s));
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              p(`if (!${resName}.ok) {`);
              for (const r of rels) p(`    ${r}`);
              p(`    return (${tc.resultType}){.ok = false, .error = ${wrapped}};`);
              p(`}`);
            }
            if (sym._resultIsVoid) {
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc!.resultType}){.ok = true};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc!.resultType}){.ok = true};`);
              }
            } else {
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc!.resultType}){.ok = true, .value = ${resName}.value};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc!.resultType}){.ok = true, .value = ${resName}.value};`);
              }
            }
            ctx._expectedType = _prevET_ret;
            break;
          }
        }
        // goto cleanup pattern for throws functions with owned vars
        if (ctx._usesGotoCleanup) {
          const tc = ctx._throwsCtx!;
          if (node.value) {
            ctx._inReturnContext = true;
            const retC = _thisDerefIfWhole(ctx, node.value, _wrapUnknownReturn(ctx.exprToC(node.value, lines, depth), node.value));
            ctx._inReturnContext = false;
            // #359 p2: a live @heap local is an owned return too — mark it
            // moved so the func cleanup (and the owner's field entries) is
            // suppressed instead of freeing the returned pointer (UAF).
            const _retHeapSym = node.value.kind === 'Ident' ? ctx.lookup(node.value.name) : null;
            const _retIsHeapLocal = !!(_retHeapSym?._isHeap && !_retHeapSym?._moved
              && node.value.kind === 'Ident' && ctx._heapLocalFrameIdx(node.value.name) != null);
            // #385: `return this;` in a move method returns the by-value
            // self — check/cleanup under its C name so the callee's
            // `X_free(&self)` is suppressed instead of firing before the
            // return (UAF).
            const _retOwnedName = node.value.kind === 'Ident' ? (node.value.name === 'this' ? 'self' : node.value.name) : '';
            const retIsOwnedIdent = (node.value.kind === 'Ident' && ctx._hasCleanupFor(_retOwnedName)) || _retIsHeapLocal;
            if (!_isUnknownReturn && !retIsOwnedIdent) ctx._emitRetainIfNeeded(retC, node.value!, p);
            if (retIsOwnedIdent && node.value.kind === 'Ident') ctx._suppressCleanupFor(_retOwnedName);
            if (_retIsHeapLocal && _retHeapSym) {
              _retHeapSym._moved = true;
              _retHeapSym._movedLine = node.line;
              _retHeapSym._movedSourceNode = node.value;
            }
            ctx._markPoolVarMoved(node.value);
            p(`_result = (${tc.resultType}){.ok = true, .value = ${retC}};`);
          } else {
            p(`_result = (${tc.resultType}){.ok = true};`);
          }
          // #372: retC was already copied into _result above — live
          // extraction Arcs can die now (their data is no longer read)
          ctx._emitArcLocalReleases(lines, I);
          ctx._emitLiveSlotFrees(lines, I, node.value);
          ctx._flushPostStmtCleanups(lines);
          ctx._emitFuncCleanup(lines, I);
          p(`goto cleanup;`);
          ctx._expectedType = _prevET_ret;
          break;
        }
        // #372: a live extraction Arc also forces this path — its release
        // must come after the return value is read out of the Arc
        if ((ctx._hasPendingCleanups() || ctx._resultSlotStack.length > 0 || ctx._arcLocalStack.length > 0) && node.value) {
          // Evaluate return value before cleanup to avoid use-after-free of owned vars
          ctx._inReturnContext = true;
          const retC = _thisDerefIfWhole(ctx, node.value, _wrapUnknownReturn(ctx.exprToC(node.value, lines, depth), node.value));
          ctx._inReturnContext = false;
          const retType = _isUnknownReturn ? 'tsc_unknown' : (ctx.inferType(node.value) ?? 'int32_t');
          // #359 p2: live @heap local — owned return; mark moved so the
          // cleanup below skips it (and its field entries) instead of
          // freeing the pointer that is being returned (UAF via _ret_N).
          const _retHeapSym = node.value.kind === 'Ident' ? ctx.lookup(node.value.name) : null;
          const _retIsHeapLocal = !!(_retHeapSym?._isHeap && !_retHeapSym?._moved
            && node.value.kind === 'Ident' && ctx._heapLocalFrameIdx(node.value.name) != null);
          // #385: `return this;` in a move method returns the by-value self —
          // check/cleanup under its C name (see the goto path above).
          const _retOwnedName = node.value.kind === 'Ident' ? (node.value.name === 'this' ? 'self' : node.value.name) : '';
          const retIsOwnedIdent = (node.value.kind === 'Ident' && ctx._hasCleanupFor(_retOwnedName)) || _retIsHeapLocal;
          if (retIsOwnedIdent && node.value.kind === 'Ident') {
            ctx._suppressCleanupFor(_retOwnedName);
            if (_retIsHeapLocal && _retHeapSym) {
              _retHeapSym._moved = true;
              _retHeapSym._movedLine = node.line;
              _retHeapSym._movedSourceNode = node.value;
            }
            ctx._markPoolVarMoved(node.value);
            // Remaining scope cleanups must run BEFORE the return — after it
            // they would be dead code and the owned values would leak
            ctx._emitLiveSlotFrees(lines, I, node.value);
            ctx._emitFuncCleanup(lines, I);
            if (ctx._throwsCtx) {
              p(`return (${ctx._throwsCtx.resultType}){.ok = true, .value = ${retC}};`);
            } else {
              p(`return ${retC};`);
            }
          } else {
            ctx._emitRetainIfNeeded(retC, node.value, p);
            ctx._markPoolVarMoved(node.value);
            if (ctx._hasPendingCleanups() || ctx._arcLocalStack.length > 0) {
              // Owned vars die in the cleanups below: the return expression must
              // be materialized into a temp first or it would read freed memory.
              // #372: live extraction Arcs force the same — their release (the
              // flush below) must not precede the last read out of the Arc
              const tmpName = `_ret_${ctx.tempCount++}`;
              p(`${retType} ${tmpName} = ${retC};`);
              ctx._emitLiveSlotFrees(lines, I, node.value);
              ctx._emitArcLocalReleases(lines, I);
              ctx._flushPostStmtCleanups(lines);
              ctx._emitFuncCleanup(lines, I);
              if (ctx._throwsCtx) {
                p(`return (${ctx._throwsCtx.resultType}){.ok = true, .value = ${tmpName}};`);
              } else {
                p(`return ${tmpName};`);
              }
            } else {
              // Only live Result slots forced the pending path: their frees are
              // safe after the expression (borrowed catch params are skipped),
              // so emit `free; return expr;` without a temp
              ctx._emitLiveSlotFrees(lines, I, node.value);
              ctx._emitFuncCleanup(lines, I);
              if (ctx._throwsCtx) {
                p(`return (${ctx._throwsCtx.resultType}){.ok = true, .value = ${retC}};`);
              } else {
                p(`return ${retC};`);
              }
            }
          }
        } else {
          // No return value can be pending here (#372 forced the pending path
          // above whenever an extraction Arc is live), so the flush is safe
          ctx._emitLiveSlotFrees(lines, I, node.value);
          ctx._emitArcLocalReleases(lines, I);
          ctx._emitFuncCleanup(lines, I);
          if (ctx._throwsCtx) {
            const tc = ctx._throwsCtx;
            if (node.value) {
              ctx._inReturnContext = true;
              const c = _thisDerefIfWhole(ctx, node.value, _wrapUnknownReturn(ctx.exprToC(node.value!, lines, depth), node.value!));
              ctx._inReturnContext = false;
              if (!_isUnknownReturn) ctx._emitRetainIfNeeded(c, node.value!, p);
              ctx._markPoolVarMoved(node.value);
              if (ctx._postStmtCleanups?.length) {
                const retType2 = ctx.inferType(node.value!) ?? 'int32_t';
                const tmpName2 = `_ret_${ctx.tempCount++}`;
                p(`${retType2} ${tmpName2} = ${c};`);
                ctx._flushPostStmtCleanups(lines);
                p(`return (${tc.resultType}){.ok = true, .value = ${tmpName2}};`);
              } else {
                p(`return (${tc.resultType}){.ok = true, .value = ${c}};`);
              }
            } else {
              p(`return (${tc.resultType}){.ok = true};`);
            }
          } else {
            if (node.value) {
              ctx._inReturnContext = true;
              let c = _thisDerefIfWhole(ctx, node.value, _wrapUnknownReturn(ctx.exprToC(node.value, lines, depth), node.value));
              ctx._inReturnContext = false;
              if (ctx.currentFuncReturnType === 'tsc_closure' && node.value.kind === 'Ident') {
                const retSym = ctx.lookup(node.value.name);
                if (retSym?.funcName && !retSym.funcPtr) {
                  c = ctx.plainFnToClosure(retSym) ?? `(tsc_closure){.env = NULL, .fn = (void*)${c}}`;
                }
              }
              if (!_isUnknownReturn) ctx._emitRetainIfNeeded(c, node.value, p);
              const retSym = node.value.kind === 'Ident' ? ctx.lookup(node.value.name) : null;
              ctx._markPoolVarMoved(node.value);
              if (ctx._postStmtCleanups?.length) {
                const retType = ctx.inferType(node.value) ?? 'int32_t';
                const tmpName = `_ret_${ctx.tempCount++}`;
                p(`${retType} ${tmpName} = ${ctx._derefStrPtr(retSym, c)};`);
                ctx._flushPostStmtCleanups(lines);
                p(`return ${tmpName};`);
              } else {
                p(`return ${ctx._derefStrPtr(retSym, c)};`);
              }
            } else {
              p('return;');
            }
          }
        }
        ctx._expectedType = _prevET_ret;
        break;
      }

      case 'If': {
        ctx._checkNoBareThrows(node.test);
        const isNullLit = (n: Expression) => (n.kind === 'Literal' && n.litType === 'null') || (n.kind === 'Ident' && n.name === 'null');
        let narrowVar: string | null = null;
        let narrowElseVar: string | null = null;
        let upgradeReleaseVar: string | null = null;
        if (node.test.kind === 'Binary' && (node.test.op === '!=' || node.test.op === '!==' || node.test.op === '==' || node.test.op === '===')) {
          const nullSide = isNullLit(node.test.right) ? 'right' : isNullLit(node.test.left) ? 'left' : null;
          if (nullSide) {
            const optSide = nullSide === 'right' ? node.test.left : node.test.right;
            if (optSide.kind === 'Ident') {
              const sym = ctx.lookup(optSide.name);
              // #399 stage 1: pool refs are P* (not opt_-prefixed), so they
              // never match here — pointers stay unnarrowed like @heap
              if (sym?.ctype?.startsWith('opt_')) {
                // x != null → x is non-null in the then-block; x == null → x is
                // non-null in the else-block (mirrors unknown-narrowing, #331)
                if (node.test.op === '!=' || node.test.op === '!==') narrowVar = optSide.name;
                else narrowElseVar = optSide.name;
              } else if (sym?.isArcUpgrade && (node.test.op === '!=' || node.test.op === '!==')) {
                upgradeReleaseVar = optSide.name;
              }
            }
          }
        }
        // Detect truthiness narrowing: if (x) where x is opt_T → narrow x inside block
        if (!narrowVar && node.test.kind === 'Ident') {
          const sym = ctx.lookup(node.test.name);
          if (sym?.ctype?.startsWith('opt_')) {
            narrowVar = node.test.name;
          }
        }
        // Detect unknown narrowing: typeof x === "typename" → narrow x inside if-block
        let unknownNarrowVar: string | null = null;
        let unknownNarrowCtype: string | null = null;
        let unknownNarrowInElse = false;
        if (node.test.kind === 'Binary' && (node.test.op === '===' || node.test.op === '!==')) {
          const _testOp = node.test.op;
          const _checkUnknownNarrow = (typeofSide: Expression, nameSide: Expression) => {
            if (typeofSide.kind === 'Typeof' && typeofSide.expr.kind === 'Ident' &&
                nameSide.kind === 'Literal' && nameSide.litType === 'string') {
              const sym = ctx.lookup(typeofSide.expr.name);
              if (sym?.ctype === 'tsc_unknown') {
                unknownNarrowVar = typeofSide.expr.name;
                if (nameSide.value === 'array') {
                  unknownNarrowCtype = '__array__';
                } else if (nameSide.value === 'object') {
                  unknownNarrowCtype = '__object__';
                } else {
                  unknownNarrowCtype = ctx._tsNameToCType(nameSide.value);
                }
                unknownNarrowInElse = (_testOp === '!==');
              }
            }
          };
          _checkUnknownNarrow(node.test.left, node.test.right);
          _checkUnknownNarrow(node.test.right, node.test.left);
        }
        const testC = ctx._truthyToC(node.test, lines, depth);
        const alt = node.alternate;
        // Single statement consequent (no braces)?
        let hasBraces = node.consequent.kind === 'Block';
        if (narrowVar) {

          ctx._narrowedVars.add(narrowVar);
        }
        // Unknown narrowing: add to narrowedVars + narrowedUnknownVars for if-block
        if (unknownNarrowVar && !unknownNarrowInElse) {
          ctx._narrowedVars.add(unknownNarrowVar);
          ctx._narrowedUnknownVars.set(unknownNarrowVar, unknownNarrowCtype!);
          const _uSym = ctx.lookup(unknownNarrowVar);
          if (_uSym) ctx._trackRefBorrow(_uSym);
        }
        // Unknown narrowing in else: add AFTER if-block, BEFORE else-block
        let _unknownNarrowInElseActive = false;
        if (hasBraces) {
          p(`if (${testC}) {`);
          const _snap = ctx._snapshotCleanups();
          ctx.visitBlock(node.consequent as Block, lines, depth + 1);
          ctx._restoreCleanups(_snap);
          if (upgradeReleaseVar) {
            const innerI = ' '.repeat(ctx.indent * (depth + 1));
            // #394: primary-slot death convention — X_free cascades the
            // pointee's owned resources before the release
            lines.push(`${innerI}${_arcSlotReleaseC(ctx, upgradeReleaseVar)};`);
          }
        } else if (!alt && node.consequent.kind === 'ExprStmt' && !_bareThrowsCallExpr(ctx, node.consequent.expr)) {
          // Inline (no else): if (cond) expr;
          // #450: a bare throws call must NOT go inline — the Result would
          // be discarded and the error silently swallowed; it needs the
          // block form + the ExprStmt divert/propagate routes below.
          const exprC = ctx.exprToC(node.consequent.expr, lines, depth);
          p(`if (${testC}) ${exprC};`);
        } else if (!alt && node.consequent.kind === 'Continue') {
          const _cLabel = node.consequent.label;
          const _asyncContTarget = ctx._asyncContinueStack?.length ? ctx._asyncContinueStack[ctx._asyncContinueStack.length - 1] : null;
          // #372: a live extraction Arc forces the block form — the inline
          // `if (c) continue;` has nowhere to put the release flush
          if (_cLabel || ctx._loopBodyCleanups?.length || ctx._arcLocalStack.length > 0) {
            const innerI = ' '.repeat(ctx.indent * (depth + 1));
            p(`if (${testC}) {`);
            ctx._emitArcLocalReleases(lines, innerI);
            if (_cLabel) ctx._emitAllLoopCleanups(lines, innerI);
            else ctx._emitLoopBodyCleanups(lines, innerI);
            lines.push(`${innerI}${_cLabel ? `goto ${_cLabel}_continue;` : _asyncContTarget ? `goto ${_asyncContTarget};` : 'continue;'}`);
            p(`}`);
          } else if (_asyncContTarget) {
            p(`if (${testC}) goto ${_asyncContTarget};`);
          } else {
            p(`if (${testC}) continue;`);
          }
        } else if (!alt && node.consequent.kind === 'Break') {
          const _bLabel = node.consequent.label;
          const _asyncBreakTarget = ctx._asyncBreakStack?.length ? ctx._asyncBreakStack[ctx._asyncBreakStack.length - 1] : null;
          // #372: same block-form forcing as Continue; a switch-local break
          // (no loop opened since the switch began) skips the flush
          const _switchTopI = ctx._switchLoopDepths.length > 0 ? ctx._switchLoopDepths[ctx._switchLoopDepths.length - 1] : -1;
          const _arcFlushI = _bLabel ? true : !(ctx._loopDepth <= _switchTopI);
          if (_bLabel || ctx._loopBodyCleanups?.length || (_arcFlushI && ctx._arcLocalStack.length > 0)) {
            const innerI = ' '.repeat(ctx.indent * (depth + 1));
            p(`if (${testC}) {`);
            if (_arcFlushI) ctx._emitArcLocalReleases(lines, innerI);
            if (_bLabel) ctx._emitAllLoopCleanups(lines, innerI);
            else ctx._emitLoopBodyCleanups(lines, innerI);
            lines.push(`${innerI}${_bLabel ? `goto ${_bLabel}_break;` : _asyncBreakTarget ? `goto ${_asyncBreakTarget};` : 'break;'}`);
            p(`}`);
          } else if (_asyncBreakTarget) {
            p(`if (${testC}) goto ${_asyncBreakTarget};`);
          } else {
            p(`if (${testC}) ${_bLabel ? `goto ${_bLabel}_break` : 'break'};`);
          }
        } else if (!alt && node.consequent.kind === 'Return' && !node.consequent.value) {
          if (ctx._hasPendingCleanups() || ctx._arcLocalStack.length > 0) {
            const innerI = ' '.repeat(ctx.indent * (depth + 1));
            p(`if (${testC}) {`);
            ctx._emitFuncCleanup(lines, innerI);
            ctx._emitArcLocalReleases(lines, innerI);
            lines.push(`${innerI}return;`);
            p(`}`);
          } else {
            p(`if (${testC}) return;`);
          }
        } else {
          p(`if (${testC}) {`);
          const _snap = ctx._snapshotCleanups();
          ctx.visitStmt(node.consequent, lines, depth + 1);
          ctx._restoreCleanups(_snap);
          // Do NOT emit '}' here тАФ it's emitted by the alt section or the no-alt close below
          hasBraces = true;  // treat as if braces were used, so alt/no-alt handling closes correctly
        }
        // Remove unknown narrowing from if-block
        if (unknownNarrowVar && !unknownNarrowInElse) {
          ctx._narrowedVars.delete(unknownNarrowVar);
          ctx._narrowedUnknownVars.delete(unknownNarrowVar);
        }
        if (alt) {
          // The then-narrow does not hold past the else boundary: in the else
          // of `x != null` the optional may be empty (and vice versa for
          // `x == null`, where the else is exactly the non-null side)
          if (narrowVar) ctx._narrowedVars.delete(narrowVar);
          if (narrowElseVar) ctx._narrowedVars.add(narrowElseVar);
          // Set up unknown narrowing for else-block
          if (unknownNarrowVar && unknownNarrowInElse) {
            ctx._narrowedVars.add(unknownNarrowVar);
            ctx._narrowedUnknownVars.set(unknownNarrowVar, unknownNarrowCtype!);
            const _uSym2 = ctx.lookup(unknownNarrowVar);
            if (_uSym2) ctx._trackRefBorrow(_uSym2);
            _unknownNarrowInElseActive = true;
          }
          // else if: collapse into single line
          if (alt.kind === 'If') {
            p('} else if (' + ctx._truthyToC(alt.test, lines, depth) + ') {');
            { const _snap = ctx._snapshotCleanups(); ctx.visitStmtOrBlock(alt.consequent, lines, depth + 1); ctx._restoreCleanups(_snap); }
            // recurse for chained else-if
            let cur = alt.alternate;
            while (cur) {
              if (cur.kind === 'If') {
                p('} else if (' + ctx._truthyToC(cur.test, lines, depth) + ') {');
                { const _snap = ctx._snapshotCleanups(); ctx.visitStmtOrBlock(cur.consequent, lines, depth + 1); ctx._restoreCleanups(_snap); }
                cur = cur.alternate;
              } else {
                p('} else {');
                { const _snap = ctx._snapshotCleanups(); ctx.visitStmtOrBlock(cur, lines, depth + 1); ctx._restoreCleanups(_snap); }
                cur = null;
              }
            }
            p('}');
          } else {
            p('} else {');
            { const _snap = ctx._snapshotCleanups(); ctx.visitStmtOrBlock(alt, lines, depth + 1); ctx._restoreCleanups(_snap); }
            p('}');
          }
          // Remove unknown narrowing from else-block
          if (_unknownNarrowInElseActive && unknownNarrowVar) {
            ctx._narrowedVars.delete(unknownNarrowVar);
            ctx._narrowedUnknownVars.delete(unknownNarrowVar);
          }
          if (narrowElseVar) ctx._narrowedVars.delete(narrowElseVar);
        } else if (hasBraces) {
          p('}');
        }
        if (narrowVar) ctx._narrowedVars.delete(narrowVar);
        break;
      }

      case 'Block': {
        p('{');
        ctx.visitBlock(node, lines, depth + 1);
        p('}');
        break;
      }

      case 'For': {
        if (node.init) ctx._checkNoBareThrows(node.init.kind === 'ExprStmt' ? node.init.expr : node.init as unknown as Expression);
        if (node.test) ctx._checkNoBareThrows(node.test);
        if (node.update) ctx._checkNoBareThrows(node.update);
        const _savedAsyncBreak3 = ctx._asyncBreakStack;
        const _savedAsyncCont3 = ctx._asyncContinueStack;
        ctx._asyncBreakStack = null;
        ctx._asyncContinueStack = null;
        let initC = '';
        if (node.init) {
          if (node.init.kind === 'VarDecls') {
            const simpleDecls = node.init.decls.filter((d) => d.kind === 'VarDecl');
            const destructDecls = node.init.decls.filter((d) => d.kind !== 'VarDecl');
            for (const dd of destructDecls) {
              ctx._visitVarDestruct(dd, lines, depth);
            }
            const parts = simpleDecls.map((d) => {
              const ctype = d.typeAnn ? ctx.resolveType(d.typeAnn) : (d.init ? ctx.inferType(d.init) : 'int32_t');
              const initExpr = d.init ? ctx.exprToC(d.init, lines, depth) : '0';
              // #298 s3: a promoted `var` loop binding is a module-scope
              // static global — the init assigns it, no local declaration.
              // #471: fn/module-scoped hoisted `var`s demote the same way.
              const _gsym = d.varKind === 'var' ? ctx.lookup(d.name) : null;
              const _glob = _gsym?._loopVarGlobal === true || _gsym?._hoistedVar === true;
              if (!_glob) ctx.define(d.name, { ctype, varKind: d.varKind });
              return { ctype, name: d.name, cname: _gsym?._cAlias ?? d.name, initExpr, glob: _glob };
            });
            const locals = parts.filter((pt) => !pt.glob);
            const globals = parts.filter((pt) => pt.glob);
            if (locals.length === 0) {
              initC = globals.map((pt) => `${pt.cname} = ${pt.initExpr}`).join(', ');
            } else if (globals.length === 0) {
              const allSameType = parts.every((pt: { ctype: string }) => pt.ctype === parts[0].ctype);
              if (allSameType) {
                initC = `${parts[0].ctype} ` + parts.map((pt: { name: string; initExpr: string }) => `${pt.name} = ${pt.initExpr}`).join(', ');
              } else {
                const I = ' '.repeat(ctx.indent * depth);
                for (const pt of parts) {
                  lines.push(`${I}${pt.ctype} ${pt.name} = ${pt.initExpr};`);
                }
                initC = '';
              }
            } else {
              // Mixed promoted/local: locals are declared on their own lines
              // before the loop (C for-init cannot mix decls and assignments)
              const I = ' '.repeat(ctx.indent * depth);
              const allSameType = locals.every((pt: { ctype: string }) => pt.ctype === locals[0].ctype);
              if (allSameType) {
                lines.push(`${I}${locals[0].ctype} ` + locals.map((pt: { name: string; initExpr: string }) => `${pt.name} = ${pt.initExpr}`).join(', ') + ';');
              } else {
                for (const pt of locals) {
                  lines.push(`${I}${pt.ctype} ${pt.name} = ${pt.initExpr};`);
                }
              }
              initC = globals.map((pt) => `${pt.cname} = ${pt.initExpr}`).join(', ');
            }
          } else if (node.init.kind === 'VarDecl') {
            const { varKind, name, typeAnn, init } = node.init;
            const initExpr = init ? ctx.exprToC(init, lines, depth) : '0';
            // #298 s3: promoted `var` binding — assign the module-scope
            // global instead of declaring a loop-local.
            // #471: fn/module-scoped hoisted `var`s demote the same way.
            const _gsym = varKind === 'var' ? ctx.lookup(name) : null;
            if (_gsym?._loopVarGlobal === true || _gsym?._hoistedVar === true) {
              initC = `${_gsym._cAlias ?? name} = ${initExpr}`;
            } else {
              const ctype = typeAnn ? ctx.resolveType(typeAnn) : (init ? ctx.inferType(init) : 'int32_t');
              initC = `${ctype} ${name} = ${initExpr}`;
              ctx.define(name, { ctype, varKind });
            }
          } else if (node.init.kind === 'ExprStmt') {
            initC = ctx.exprToC(node.init.expr, lines, depth);
          }
        }
        // #295 v2c-2: `for (let i ...)` whose body arrows capture `i` gets
        // per-iteration cells — the body block's pre-scan consumes this map
        // and builds one env per iteration (copy-in at entry, copy-out on the
        // cleanup path, release unless escaping closures retain it). `var`
        // stays single-binding (TS) — no cells.
        const _loopVarNames = new Set<string>();
        if (node.init?.kind === 'VarDecl' && node.init.name && node.init.varKind !== 'var') _loopVarNames.add(node.init.name);
        else if (node.init?.kind === 'VarDecls') {
          for (const d of node.init.decls) if (d.kind === 'VarDecl' && d.name && d.varKind !== 'var') _loopVarNames.add(d.name);
        }
        if (_loopVarNames.size > 0 && node.body?.kind === 'Block') {
          const _captured = new Set<string>();
          _collectArrowCaptures(node.body, new Set(), _captured);
          const _cells = new Map<string, { ctype: string; copyOut: boolean }>();
          for (const nm of _captured) {
            if (!_loopVarNames.has(nm)) continue;
            const sym = ctx.lookup(nm);
            if (sym && !sym._cellVar && sym.ctype && _CELLABLE.has(sym.ctype)) _cells.set(nm, { ctype: sym.ctype, copyOut: true });
          }
          if (_cells.size > 0) ctx._pendingLoopCells = _cells;
        }
        if (ctx._inMathTry) {
          p(`for (${initC};;) {`);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          const IS = ' '.repeat(ctx.indent * (depth + 1));
          if (node.test) {
            const testLines: string[] = [];
            const testC = ctx._truthyToC(node.test, testLines, depth + 1);
            for (const tl of testLines) lines.push(tl);
            lines.push(`${IS}if (!(${testC})) break;`);
          }
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._pendingLoopCells = null;
          if (node.update) {
            const updLines: string[] = [];
            const updC = ctx.exprToC(node.update, updLines, depth + 1);
            if (updLines.length > 0) {
              for (const ul of updLines) lines.push(ul);
            } else if (updC) {
              lines.push(`${IS}${updC};`);
            }
          }
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, IS);
          ctx._popLoopCleanups();
          p('}');
        } else {
          const testC = node.test ? ctx._truthyToC(node.test, lines, depth) : '';
          const updC  = node.update ? ctx.exprToC(node.update, lines, depth) : '';
          p(`for (${initC}; ${testC}; ${updC}) {`);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._pendingLoopCells = null;
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, ' '.repeat(ctx.indent * (depth + 1)));
          ctx._popLoopCleanups();
          p('}');
        }
        ctx._asyncBreakStack = _savedAsyncBreak3;
        ctx._asyncContinueStack = _savedAsyncCont3;
        break;
      }

      case 'ForOf': {
        const _savedAsyncBreak4 = ctx._asyncBreakStack;
        const _savedAsyncCont4 = ctx._asyncContinueStack;
        ctx._asyncBreakStack = null;
        ctx._asyncContinueStack = null;
        const qual = node.varKind === 'const' ? 'const ' : '';
        const II = ' '.repeat(ctx.indent * (depth + 1));
        // #298 s5: special-iterable for-of paths get the same per-iteration
        // cell treatment as the generic array path — flip captured simple
        // bindings into loop cells (copy-in at body entry, no copy-out: the
        // iteration binding dies with the iteration, as in TS). Iterator
        // state variables (_iter_N etc.) are not bindings and stay untouched.
        const _markIterCells = (names: Array<[string | null | undefined, string]>): void => {
          if (node.varKind === 'var' || node.body?.kind !== 'Block') return;
          const _cap = new Set<string>();
          _collectArrowCaptures(node.body, new Set(), _cap);
          const m = new Map<string, { ctype: string; copyOut: boolean }>();
          for (const [nm, ct] of names) {
            if (!nm || !_cap.has(nm) || !_CELLABLE.has(ct) || ctx.lookup(nm)?._cellVar) continue;
            m.set(nm, { ctype: ct, copyOut: false });
          }
          if (m.size > 0) ctx._pendingLoopCells = m;
        };

        // Special case: for (const [k, v] of m.entries()) тЖТ unpack MapEntry fields
        if (node.iterable.kind === 'Call' &&
            node.iterable.callee?.kind === 'Member' &&
            node.iterable.callee?.prop === 'entries' &&
            node.binding.kind === 'ArrayPattern') {
          const mapObj = node.iterable.callee.object;
          const mapSym = mapObj.kind === 'Ident' ? ctx.lookup(mapObj.name) : null;
          const mapType = mapSym?.ctype ?? ctx.inferType(mapObj);
          if (mapType?.startsWith('TscMap_') || mapType?.startsWith('Map_')) {
            const mapSuffix = mapType.startsWith('TscMap_') ? mapType.slice(7) : mapType.slice(4);
            const parts = mapSuffix.split('_');
            const kIdent = parts[0];
            const vIdent = parts.slice(1).join('_');
            const kCType = ctx._arrIdentToCType(kIdent);
            const vCType = ctx._arrIdentToCType(vIdent);
            ctx._ensureMapEntry(mapSuffix, kCType, vCType);
            const entryName = `MapEntry_${mapSuffix}`;
            const arrType = `Array_${entryName}`;
            const mapObjC = ctx.exprToC(mapObj, lines, depth);
            const entTmpName = `_entries_${ctx.tempCount++}`;
            const ivar = `_i_${ctx.loopCount++}`;
            p(`${arrType} ${entTmpName} = tsc_map_entries_${mapSuffix}(&${mapObjC});`);
            if (mapSym) { ctx.pushScope(); ctx._trackRefBorrow(mapSym); }
            p(`for (size_t ${ivar} = 0; ${ivar} < ${entTmpName}.length; ${ivar}++) {`);
            const [kElem, vElem] = node.binding.elems;
            if (kElem) {
              lines.push(`${II}${qual}${kCType} ${kElem.name} = ${entTmpName}.data[${ivar}].key;`);
              ctx.define(kElem.name!, { ctype: kCType, varKind: node.varKind });
            }
            if (vElem) {
              lines.push(`${II}${qual}${vCType} ${vElem.name} = ${entTmpName}.data[${ivar}].value;`);
              ctx.define(vElem.name!, { ctype: vCType, varKind: node.varKind });
            }
            _markIterCells([[kElem?.name, kCType], [vElem?.name, vCType]]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (mapSym) ctx.popScope();
            break;
          }
        }

        // for (const cp of s.codePoints()) тЖТ TscCodePointIter while loop
        if (node.iterable.kind === 'Call' &&
            node.iterable.callee?.kind === 'Member' &&
            node.iterable.callee?.prop === 'codePoints') {
          const strObj = node.iterable.callee.object;
          const strC = ctx.exprToC(strObj, lines, depth);
          const n = ctx.loopCount++;
          const iterVar = `_cp_iter_${n}`;
          const tmpVar = `_cp_${n}`;
          const bindName2 = node.binding.kind === 'Ident' ? node.binding.name : null;
          p(`TscCodePointIter ${iterVar} = tsc_codepoints(${strC});`);
          p(`uint32_t ${tmpVar} = 0;`);
          p(`while (tsc_codepoints_next(&${iterVar}, &${tmpVar})) {`);
          if (bindName2) {
            lines.push(`${II}${qual}uint32_t ${bindName2} = ${tmpVar};`);
            ctx.define(bindName2, { ctype: 'uint32_t', varKind: node.varKind });
          }
          _markIterCells([[bindName2, 'uint32_t']]);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, II);
          ctx._popLoopCleanups();
          p('}');
          break;
        }

        // for (const g of s.graphemes()) тЖТ TscGraphemeIter while loop
        if (node.iterable.kind === 'Call' &&
            node.iterable.callee?.kind === 'Member' &&
            node.iterable.callee?.prop === 'graphemes') {
          const strObj = node.iterable.callee.object;
          const strC = ctx.exprToC(strObj, lines, depth);
          const n = ctx.loopCount++;
          const iterVar = `_g_iter_${n}`;
          const tmpVar = `_g_${n}`;
          const bindName2 = node.binding.kind === 'Ident' ? node.binding.name : null;
          p(`TscGraphemeIter ${iterVar} = tsc_graphemes(${strC});`);
          p(`String ${tmpVar} = {0};`);
          p(`while (tsc_graphemes_next(&${iterVar}, &${tmpVar})) {`);
          if (bindName2) {
            lines.push(`${II}${qual}String ${bindName2} = ${tmpVar};`);
            ctx.define(bindName2, { ctype: 'String', varKind: node.varKind });
          }
          _markIterCells([[bindName2, 'String']]);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, II);
          ctx._popLoopCleanups();
          p('}');
          break;
        }

        // for (const [k, v] of u.searchParams) тЖТ TscURLParamIter while loop
        if (ctx._stdUrlImported &&
            node.iterable.kind === 'Member' && node.iterable.prop === 'searchParams' &&
            node.binding.kind === 'ArrayPattern') {
          const urlObj = node.iterable.object;
          const urlSym = urlObj.kind === 'Ident' ? ctx.lookup(urlObj.name) : null;
          if (urlSym?._isURL) {
            const urlName = urlObj.kind === 'Ident' ? urlObj.name : '';
            const n = ctx.loopCount++;
            const iterVar = `_iter_${n}`;
            const paramVar = `_p_${n}`;
            p(`TscURLParamIter ${iterVar} = tsc_url_params_iter(&${urlName});`);
            p(`TscURLParam ${paramVar} = {0};`);
            p(`while (tsc_url_params_next(&${iterVar}, &${paramVar})) {`);
            const [kElem, vElem] = node.binding.elems;
            if (kElem) {
              lines.push(`${II}${qual}String ${kElem.name} = ${paramVar}.key;`);
              ctx.define(kElem.name!, { ctype: 'String', varKind: node.varKind });
            }
            if (vElem) {
              lines.push(`${II}${qual}String ${vElem.name} = ${paramVar}.value;`);
              ctx.define(vElem.name!, { ctype: 'String', varKind: node.varKind });
            }
            _markIterCells([[kElem?.name, 'String'], [vElem?.name, 'String']]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            break;
          }
        }

        // for (const [k, v] of up) on a standalone URLSearchParams тЖТ the same
        // TscURLParamIter while loop as u.searchParams (#308: without this the
        // generic array path emitted invalid C — up.length, ._0/._1 cells on
        // TscURLSearchParams). The iterable is borrowed for the loop body, like
        // the map/set standalone iterations.
        {
          const _spObj = node.iterable;
          const _spSym = _spObj.kind === 'Ident' ? ctx.lookup(_spObj.name) : null;
          if (_spSym && (_spSym._isURLSearchParams || _spSym.ctype === 'TscURLSearchParams') &&
              node.binding.kind === 'ArrayPattern') {
            const spC = ctx.exprToC(_spObj, lines, depth);
            const n = ctx.loopCount++;
            const iterVar = `_iter_${n}`;
            const paramVar = `_p_${n}`;
            ctx.pushScope();
            ctx._trackRefBorrow(_spSym);
            p(`TscURLParamIter ${iterVar} = tsc_search_params_iter(&${spC});`);
            p(`TscURLParam ${paramVar} = {0};`);
            p(`while (tsc_url_params_next(&${iterVar}, &${paramVar})) {`);
            const [kElem, vElem] = node.binding.elems;
            if (kElem) {
              lines.push(`${II}${qual}String ${kElem.name} = ${paramVar}.key;`);
              ctx.define(kElem.name!, { ctype: 'String', varKind: node.varKind });
            }
            if (vElem) {
              lines.push(`${II}${qual}String ${vElem.name} = ${paramVar}.value;`);
              ctx.define(vElem.name!, { ctype: 'String', varKind: node.varKind });
            }
            _markIterCells([[kElem?.name, 'String'], [vElem?.name, 'String']]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            ctx.popScope();
            break;
          }
        }

        // for (const v of set) тЖТ index loop over TscSet_SUFFIX._vals
        {
          const _setSym = node.iterable.kind === 'Ident' ? ctx.lookup(node.iterable.name) : null;
          if (_setSym?._isSet) {
            const _sfx = _setSym._setSuffix;
            const _eC  = _setSym._setElemCType;
            const _setC = ctx.exprToC(node.iterable, lines, depth);
            const _ivar = `_i_${ctx.loopCount++}`;
            const _bindName = node.binding.kind === 'Ident' ? node.binding.name : null;
            if (_setSym) { ctx.pushScope(); ctx._trackRefBorrow(_setSym); }
            p(`for (size_t ${_ivar} = 0; ${_ivar} < ${_setC}.size; ${_ivar}++) {`);
            if (_bindName) {
              // #473: hoisted fn-local `var` — assign into the pre-declared
              // cell instead of declaring a per-iteration local (the
              // _loopVarGlobal demote idiom from the generic array site).
              const _gsym = node.varKind === 'var' ? ctx.lookup(_bindName) : null;
              if (_gsym?._loopVarGlobal === true || _gsym?._hoistedVar === true) {
                lines.push(`${II}${_gsym._cAlias ?? _bindName} = ${_setC}._vals[${_ivar}];`);
              } else {
                lines.push(`${II}${qual}${_eC} ${_bindName} = ${_setC}._vals[${_ivar}];`);
                ctx.define(_bindName, { ctype: _eC, varKind: node.varKind });
              }
            }
            _markIterCells([[_bindName, _eC]]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (_setSym) ctx.popScope();
            break;
          }
        }

        // for (const [i, v] of arr.entries()) -> cached entries loop
        if (node.iterable.kind === 'Call' &&
            node.iterable.callee?.kind === 'Member' &&
            node.iterable.callee?.prop === 'entries' &&
            node.binding.kind === 'ArrayPattern') {
          const arrObj = node.iterable.callee.object;
          const arrSym = arrObj.kind === 'Ident' ? ctx.lookup(arrObj.name) : null;
          const arrType = arrSym?.ctype ?? ctx.inferType(arrObj);
          if (arrType?.startsWith('Array_')) {
            const etIdent = arrType.slice(6);
            const etCType = ctx._arrIdentToCType(etIdent);
            const tupleName = `Tuple_i32_${etIdent}`;
            const tupleArrName = `Array_${tupleName}`;
            ctx.addTop(`typedef struct { int32_t _0; ${etCType} _1; } ${tupleName};`);
            ctx._ensureArrayStruct(tupleArrName, tupleName);
            const arrObjC = ctx.exprToC(arrObj, lines, depth);
            const entTmp = `_ent_${ctx.tempCount++}`;
            const ivar = `_i_${ctx.loopCount++}`;
            p(`${tupleArrName} ${entTmp} = tsc_array_entries_${etIdent}(${arrObjC});`);
            if (arrSym) { ctx.pushScope(); ctx._trackRefBorrow(arrSym); }
            p(`for (size_t ${ivar} = 0; ${ivar} < ${entTmp}.length; ${ivar}++) {`);
            const [iElem, vElem] = node.binding.elems;
            if (iElem) {
              lines.push(`${II}${qual}int32_t ${iElem.name} = (int32_t)${ivar};`);
              ctx.define(iElem.name!, { ctype: 'int32_t', varKind: node.varKind });
            }
            if (vElem) {
              lines.push(`${II}${qual}${etCType} ${vElem.name} = ${entTmp}.data[${ivar}]._1;`);
              ctx.define(vElem.name!, { ctype: etCType, varKind: node.varKind });
            }
            _markIterCells([[iElem?.name, 'int32_t'], [vElem?.name, etCType]]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (arrSym) ctx.popScope();
            break;
          }
          const setSym = arrSym?._isSet ? arrSym : null;
          if (setSym) {
            const _sElemCType = setSym._setElemCType ?? 'int32_t';
            const _sSfx = setSym._setSuffix;
            const _sElemIdent = ctx.cTypeToIdent(_sElemCType);
            const tupleName = `Tuple_${_sElemIdent}_${_sElemIdent}`;
            const tupleArrName = `Array_${tupleName}`;
            ctx.addTop(`typedef struct { ${_sElemCType} _0; ${_sElemCType} _1; } ${tupleName};`);
            ctx._ensureArrayStruct(tupleArrName, tupleName);
            const setC = ctx.exprToC(arrObj, lines, depth);
            const entTmp = `_ent_${ctx.tempCount++}`;
            const ivar = `_i_${ctx.loopCount++}`;
            p(`${tupleArrName} ${entTmp} = tsc_set_entries_${_sSfx}(${setC});`);
            if (setSym) { ctx.pushScope(); ctx._trackRefBorrow(setSym); }
            p(`for (size_t ${ivar} = 0; ${ivar} < ${entTmp}.length; ${ivar}++) {`);
            const [aElem, bElem] = node.binding.elems;
            if (aElem) {
              lines.push(`${II}${qual}${_sElemCType} ${aElem.name} = ${entTmp}.data[${ivar}]._0;`);
              ctx.define(aElem.name!, { ctype: _sElemCType, varKind: node.varKind });
            }
            if (bElem) {
              lines.push(`${II}${qual}${_sElemCType} ${bElem.name} = ${entTmp}.data[${ivar}]._1;`);
              ctx.define(bElem.name!, { ctype: _sElemCType, varKind: node.varKind });
            }
            _markIterCells([[aElem?.name, _sElemCType], [bElem?.name, _sElemCType]]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (setSym) ctx.popScope();
            break;
          }
        }

        // for (const [k, v] of map) -> index loop over map._keys[i]/_vals[i]
        {
          const _mapSym = node.iterable.kind === 'Ident' ? ctx.lookup(node.iterable.name) : null;
          const _mapType = _mapSym?.ctype ?? (node.iterable.kind === 'Ident' ? null : ctx.inferType(node.iterable));
          if (_mapType?.startsWith('TscMap_') && node.binding.kind === 'ArrayPattern') {
            const _mapSuffix = _mapType.slice(7);
            const _parts = _mapSuffix.split('_');
            const _kIdent = _parts[0];
            const _vIdent = _parts.slice(1).join('_');
            const _kCType = ctx._arrIdentToCType(_kIdent);
            const _vCType = ctx._arrIdentToCType(_vIdent);
            const _mapC = ctx.exprToC(node.iterable, lines, depth);
            const _ivar = `_i_${ctx.loopCount++}`;
            const [kElem, vElem] = node.binding.elems;
            if (_mapSym) { ctx.pushScope(); ctx._trackRefBorrow(_mapSym); }
            p(`for (size_t ${_ivar} = 0; ${_ivar} < ${_mapC}.size; ${_ivar}++) {`);
            if (kElem) {
              lines.push(`${II}${qual}${_kCType} ${kElem.name} = ${_mapC}._keys[${_ivar}];`);
              ctx.define(kElem.name!, { ctype: _kCType, varKind: node.varKind });
            }
            if (vElem) {
              lines.push(`${II}${qual}${_vCType} ${vElem.name} = ${_mapC}._vals[${_ivar}];`);
              ctx.define(vElem.name!, { ctype: _vCType, varKind: node.varKind });
            }
            _markIterCells([[kElem?.name, _kCType], [vElem?.name, _vCType]]);
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (_mapSym) ctx.popScope();
            break;
          }
        }

        // Iterable<T> protocol: class implements Iterable<T>
        {
          const _forOfSym = node.iterable.kind === 'Ident' ? ctx.lookup(node.iterable.name) : null;
          const _forOfClass = _forOfSym?.ctype ? ctx.classes.get(_forOfSym.ctype) : null;
          if (_forOfClass?._iterStructName && _forOfClass._iterableElemType) {
            const _clsName = _forOfSym!.ctype;
            const _elemC = _forOfClass._iterableElemType;
            const _elemIdent = ctx.cTypeToIdent(_elemC);
            const _isComplex = !ctx._isSimpleCType(_elemC);
            const _optType = _isComplex ? `iter_opt_${_elemIdent}` : `opt_${_elemIdent}`;
            const _n = ctx.loopCount++;
            const _iterVar = `_iter_${_n}`;
            const _elemVar = `_elem_${_n}`;
            const _objC = ctx.exprToC(node.iterable, lines, depth);
            if (_forOfSym) { ctx.pushScope(); ctx._trackRefBorrow(_forOfSym); }
            p(`${_forOfClass._iterStructName} ${_iterVar} = ${_clsName}_iter(&${_objC});`);
            p(`${_optType} ${_elemVar} = {0};`);
            p(`while ((${_elemVar} = ${_clsName}_iter_next(&${_iterVar})).has_value) {`);
            const _bindName = node.binding.kind === 'Ident' ? node.binding.name : null;
            if (_bindName) {
              const _isComplex = !ctx._isSimpleCType(_elemC);
              if (_isComplex) {
                const ptrQual = node.varKind === 'const' ? 'const ' : '';
                lines.push(`${II}${ptrQual}${_elemC} *${_bindName} = ${_elemVar}.value;`);
                ctx.define(_bindName, { ctype: `${_elemC} *`, varKind: node.varKind,
                  closureParamTypes: _forOfSym?._arrElemClosureParams, closureRetType: _forOfSym?._arrElemClosureRet });
              } else {
                // #298 s3: promoted `var` binding — assign the module-scope
                // global instead of declaring a per-iteration local
                const _gsym = node.varKind === 'var' ? ctx.lookup(_bindName) : null;
                if (_gsym?._loopVarGlobal === true || _gsym?._hoistedVar === true) {
                  lines.push(`${II}${_gsym._cAlias ?? _bindName} = ${_elemVar}.value;`);
                } else {
                  lines.push(`${II}${qual}${_elemC} ${_bindName} = ${_elemVar}.value;`);
                  ctx.define(_bindName, { ctype: _elemC, varKind: node.varKind });
                }
              }
            }
            // #295 v2c-2: captured simple binding — per-iteration cell (no copy-out).
            if (_bindName && !_isComplex && node.varKind !== 'var'
                && node.body?.kind === 'Block'
                && _CELLABLE.has(_elemC) && !ctx.lookup(_bindName)?._cellVar) {
              const _cap = new Set<string>();
              _collectArrowCaptures(node.body, new Set(), _cap);
              if (_cap.has(_bindName)) {
                ctx._pendingLoopCells = new Map([[_bindName, { ctype: _elemC, copyOut: false }]]);
              }
            }
            ctx._pushLoopCleanups();
            ctx._loopDepth++;
            ctx.visitStmtOrBlock(node.body, lines, depth + 1);
            ctx._pendingLoopCells = null;
            ctx._loopDepth--;
            ctx._emitLoopBodyCleanups(lines, II);
            ctx._popLoopCleanups();
            p('}');
            if (_forOfSym) ctx.popScope();
            break;
          }
        }

        const iterC = ctx.exprToC(node.iterable, lines, depth);
        const ivar = `_i_${ctx.loopCount++}`;
        let elemType = 'int32_t';
        const iterSym = node.iterable.kind === 'Ident' ? ctx.lookup(node.iterable.name) : null;
        if (node.binding.kind === 'Ident' && node.binding.typeAnn) {
          elemType = ctx.resolveType(node.binding.typeAnn);
        } else if (iterSym?.arrElemCType) {
          elemType = iterSym.arrElemCType;
        } else if (iterSym?.ctype?.startsWith('Array_')) {
          // TypeRef-spelled `Array<T>` annotations may leave arrElemCType
          // unset — derive it from the emitted Array_<ident> ctype
          elemType = ctx._arrIdentToCType(iterSym.ctype.slice(6));
        } else if (iterSym?.ctype === 'String') {
          elemType = 'char';
        }
        const bindName = node.binding.kind === 'Ident' ? node.binding.name : null;

        const _isComplexType = !ctx._isSimpleCType(elemType);

        if (iterSym) { ctx.pushScope(); ctx._trackRefBorrow(iterSym); }
        p(`for (size_t ${ivar} = 0; ${ivar} < ${iterC}.length; ${ivar}++) {`);
        if (bindName) {
          if (_isComplexType) {
            const ptrQual = node.varKind === 'const' ? 'const ' : '';
            lines.push(`${II}${ptrQual}${elemType} *${bindName} = &${iterC}.data[${ivar}];`);
            ctx.define(bindName, { ctype: `${elemType} *`, varKind: node.varKind,
              closureParamTypes: iterSym?._arrElemClosureParams, closureRetType: iterSym?._arrElemClosureRet });
          } else {
            // #298 s3: promoted `var` binding — assign the module-scope
            // global instead of declaring a per-iteration local.
            // #473: a hoisted fn-local `var` takes the same demote path —
            // the scanner pre-declared the cell, so a per-iteration local
            // declaration would shadow (or redeclare) it.
            const _gsym = node.varKind === 'var' ? ctx.lookup(bindName) : null;
            if (_gsym?._loopVarGlobal === true || _gsym?._hoistedVar === true) {
              lines.push(`${II}${_gsym._cAlias ?? bindName} = ${iterC}.data[${ivar}];`);
            } else {
              lines.push(`${II}${qual}${elemType} ${bindName} = ${iterC}.data[${ivar}];`);
              ctx.define(bindName, { ctype: elemType, varKind: node.varKind });
            }
          }
        } else if (node.binding.kind === 'ArrayPattern') {
          for (let i = 0; i < node.binding.elems.length; i++) {
            const elem = node.binding.elems[i];
            if (!elem) continue;
            lines.push(`${II}${qual}int32_t ${elem.name} = ${iterC}.data[${ivar}]._${i};`);
            ctx.define(elem.name!, { ctype: 'int32_t', varKind: node.varKind });
          }
        }
        // #295 v2c-2: captured simple binding — per-iteration shared cell, no
        // copy-out (the per-iteration C local dies at iteration end; TS
        // discards the binding too). Complex elems are pointer bindings —
        // already TS-true. `var` stays single-binding — no cells.
        if (bindName && !_isComplexType && node.varKind !== 'var'
            && node.body?.kind === 'Block'
            && _CELLABLE.has(elemType) && !ctx.lookup(bindName)?._cellVar) {
          const _cap = new Set<string>();
          _collectArrowCaptures(node.body, new Set(), _cap);
          if (_cap.has(bindName)) {
            ctx._pendingLoopCells = new Map([[bindName, { ctype: elemType, copyOut: false }]]);
          }
        }
        ctx._pushLoopCleanups();
        ctx._loopDepth++;
        ctx.visitStmtOrBlock(node.body, lines, depth + 1);
        ctx._pendingLoopCells = null;
        ctx._loopDepth--;
        ctx._emitLoopBodyCleanups(lines, II);
        ctx._popLoopCleanups();
        p('}');
        if (iterSym) ctx.popScope();
        ctx._asyncBreakStack = _savedAsyncBreak4;
        ctx._asyncContinueStack = _savedAsyncCont4;
        break;
      }

      case 'ForIn': {
        throw ctx.errorCode('E414', node, { detail: `'for-in' loops are not supported; use 'for-of' instead` });
        break;
      }

      case 'While': {
        ctx._checkNoBareThrows(node.test);
        const _savedAsyncBreak = ctx._asyncBreakStack;
        const _savedAsyncCont = ctx._asyncContinueStack;
        ctx._asyncBreakStack = null;
        ctx._asyncContinueStack = null;
        if (ctx._inMathTry) {
          p('while (1) {');
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          const condLines: string[] = [];
          const testC = ctx._truthyToC(node.test, condLines, depth + 1);
          for (const cl of condLines) lines.push(cl);
          const IS = ' '.repeat(ctx.indent * (depth + 1));
          lines.push(`${IS}if (!(${testC})) break;`);
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, IS);
          ctx._popLoopCleanups();
          p('}');
        } else {
          const testC = ctx._truthyToC(node.test, lines, depth);
          p(`while (${testC}) {`);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, ' '.repeat(ctx.indent * (depth + 1)));
          ctx._popLoopCleanups();
          p('}');
        }
        ctx._asyncBreakStack = _savedAsyncBreak;
        ctx._asyncContinueStack = _savedAsyncCont;
        break;
      }

      case 'DoWhile': {
        ctx._checkNoBareThrows(node.test);
        const _savedAsyncBreak2 = ctx._asyncBreakStack;
        const _savedAsyncCont2 = ctx._asyncContinueStack;
        ctx._asyncBreakStack = null;
        ctx._asyncContinueStack = null;
        if (ctx._inMathTry) {
          p('do {');
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          const IS = ' '.repeat(ctx.indent * (depth + 1));
          const condLines: string[] = [];
          const testC = ctx._truthyToC(node.test, condLines, depth + 1);
          for (const cl of condLines) lines.push(cl);
          lines.push(`${IS}if (!(${testC})) break;`);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, IS);
          ctx._popLoopCleanups();
          p('} while (1);');
        } else {
          const testC = ctx._truthyToC(node.test, lines, depth);
          p('do {');
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          ctx.visitStmtOrBlock(node.body, lines, depth + 1);
          ctx._loopDepth--;
          ctx._emitLoopBodyCleanups(lines, ' '.repeat(ctx.indent * (depth + 1)));
          ctx._popLoopCleanups();
          p(`} while (${testC});`);
        }
        ctx._asyncBreakStack = _savedAsyncBreak2;
        ctx._asyncContinueStack = _savedAsyncCont2;
        break;
      }

      case 'Break':
        // #372: a bare break inside a switch (no loop opened since the switch
        // began) stays within the enclosing extraction happy-block's extent —
        // the Arc keeps living past the switch, so no release here. Every
        // other break leaves the loop → flush live extraction Arcs first.
        {
          const _switchTop = ctx._switchLoopDepths.length > 0 ? ctx._switchLoopDepths[ctx._switchLoopDepths.length - 1] : -1;
          const _arcFlushBreak = node.label ? true : !(ctx._loopDepth <= _switchTop);
          if (node.label) {
            ctx._emitLiveSlotFrees(lines, I);
            if (_arcFlushBreak) ctx._emitArcLocalReleases(lines, I);
            ctx._emitAllLoopCleanups(lines, I);
            p(`goto ${node.label}_break;`);
          } else if (ctx._asyncBreakStack?.length) {
            // Async loop exit out of a catch arm: the awaited slot dies here
            // (#355 — same flush the labeled and plain-sync paths already do)
            ctx._emitLiveSlotFrees(lines, I);
            if (_arcFlushBreak) ctx._emitArcLocalReleases(lines, I);
            p(`goto ${ctx._asyncBreakStack[ctx._asyncBreakStack.length - 1]};`);
          } else {
            ctx._emitLiveSlotFrees(lines, I);
            if (_arcFlushBreak) ctx._emitArcLocalReleases(lines, I);
            ctx._emitLoopBodyCleanups(lines, I);
            p('break;');
          }
        }
        break;
      case 'Continue':
        if (node.label) {
          ctx._emitLiveSlotFrees(lines, I);
          ctx._emitArcLocalReleases(lines, I);
          ctx._emitAllLoopCleanups(lines, I);
          p(`goto ${node.label}_continue;`);
        } else if (ctx._asyncContinueStack?.length) {
          // Async loop continue out of a catch arm: flush the live awaited
          // slot before the jump — the arm-end free is skipped for Continue
          // (#355) and would be dead code after the goto anyway
          ctx._emitLiveSlotFrees(lines, I);
          ctx._emitArcLocalReleases(lines, I);
          p(`goto ${ctx._asyncContinueStack[ctx._asyncContinueStack.length - 1]};`);
        } else {
          ctx._emitLiveSlotFrees(lines, I);
          ctx._emitArcLocalReleases(lines, I);
          ctx._emitLoopBodyCleanups(lines, I);
          p('continue;');
        }
        break;

      case 'Labeled': {
        const label = node.label;
        const inner = node.body;
        const usesBreak    = ctx.labelUsed(inner, label, 'break');
        const usesContinue = ctx.labelUsed(inner, label, 'continue');
        if (inner.kind === 'While' || inner.kind === 'For') {
          let headerLine;
          if (inner.kind === 'While') {
            const testC = ctx.exprToC(inner.test, lines, depth);
            headerLine = `while (${testC}) {`;
          } else {
            let initC = '';
            if (inner.init?.kind === 'VarDecl') {
              const { varKind, name, typeAnn, init } = inner.init;
              const ctype = typeAnn ? ctx.resolveType(typeAnn) : (init ? ctx.inferType(init) : 'int32_t');
              const initExpr = init ? ctx.exprToC(init, lines, depth) : '0';
              initC = `${ctype} ${name} = ${initExpr}`;
              ctx.define(name, { ctype, varKind });
            }
            const testC = inner.test ? ctx.exprToC(inner.test, lines, depth) : '';
            const updC  = inner.update ? ctx.exprToC(inner.update, lines, depth) : '';
            headerLine = `for (${initC}; ${testC}; ${updC}) {`;
          }
          p(headerLine);
          ctx._pushLoopCleanups();
          ctx._loopDepth++;
          const bodyLines: string[] = [];
          ctx.visitStmtOrBlock(inner.body, bodyLines, depth + 1);
          for (const bl of bodyLines) lines.push(bl);
          ctx._emitLoopBodyCleanups(lines, ' '.repeat(ctx.indent * (depth + 1)));
          ctx._loopDepth--;
          ctx._popLoopCleanups();
          if (usesContinue) {
            const II = ' '.repeat(ctx.indent * (depth + 1));
            lines.push(`${II}${label}_continue:;`);
          }
          p('}');
          if (usesBreak) p(`${label}_break:;`);
        } else if (inner.kind === 'ForOf' || inner.kind === 'ForIn') {
          ctx.visitStmt(inner, lines, depth);
          if (usesBreak) p(`${label}_break:;`);
        } else {
          ctx.visitStmt(inner, lines, depth);
        }
        break;
      }

      case 'Throw': {
        ctx._checkNoBareThrows(node.value);
        const val = node.value;
        // Error: throw inside finally block
        if (ctx._inFinallyBlock) {
          throw ctx.errorCode('E415', null, { detail: 'TypeError: Cannot throw inside a finally block' });
        }
        // Error: throw string literal
        if (val?.kind === 'Literal' && val.litType === 'string') {
          throw ctx.errorCode('E120', null, { detail: 'can only throw Error instances, not string' });
        }
        // Async throw routes (#355): divert into the enclosing try's catch /
        // propagate via self->_result / E415. The sync paths below emit
        // tsc_throw or a bare _result write the async state machine never
        // observes — nested throws (inside if/while in an async fn) arrive
        // here through visitStmt.
        if (ctx._inAsyncFunc) {
          _emitAsyncThrowStmt(ctx, node, lines, I);
          break;
        }
        // #436: a direct sync throw inside a try diverts into the nearest
        // catch arm (static dispatch over the arm labels) — throws functions
        // included: TS semantics put the local handler first, and the
        // function's throws contract only covers what escapes every try.
        // New payloads keep the #357 ctor helper; every other expression
        // (locals, borrows, aliases, plain exprs) goes through the value
        // divert. A false return means no arm matched in a throws function —
        // fall through to the propagation paths below.
        if (ctx._syncTryInfo) {
          if (val?.kind === 'New' && typeof val.name === 'string') {
            if (_emitSyncTryThrow(ctx, val, lines, depth, p)) break;
          } else if (val) {
            if (_emitSyncTryThrowValue(ctx, node, val, lines, depth, p)) break;
          }
        }
        // Error: throw in function without throws declaration
        // (never-return functions are exempt тАФ they are expected to throw/abort)
        if (!ctx._throwsCtx && ctx.inFunction && !ctx._currentFuncIsNever) {
          throw ctx.errorCode('E415', null, { detail: `function "${ctx.currentFuncName}" throws but does not declare "throws"` });
        }

        if (ctx._throwsCtx) {
          ctx._emitPoolDrops(lines, I);
          const tc = ctx._throwsCtx;
          if (val?.kind === 'New') {
            const errClass = val.name === 'Error' ? 'TscError' : val.name;
            // Contract check: the thrown class must be covered by the
            // function's `throws` declaration. A foreign class used to fall
            // through into the Result union unchecked — invalid C at best,
            // a silent type confusion at worst (#355 item 6; mirrors the
            // async throw-slot contract). #356 p2: coverage is
            // inheritance-aware — `throws Error` covers subclass throws
            // classes through a `_base` slice.
            if (!tc.throwsNames.some((site) => _coversErrClass(ctx, site, errClass))) {
              throw ctx.errorCode('E415', val, { detail: `TypeError: thrown class '${val.name}' is not covered by 'throws ${tc.throwsNames.join(' | ')}'` });
            }
            // #356/#371: arity checks, _arg_N materialization of fresh heap
            // strings and zero-fill of missing trailing params live in the
            // shared helper (also used by the sync try/catch goto form, #357).
            const { argCs, argTmps } = _throwNewArgsToC(ctx, val, errClass, lines, depth, p);
            const hasMsgTmp = argTmps.length > 0;
            const errCtor = errClass === 'TscError' ? `(TscError){ .message = ${argCs[0]} }` : `${errClass}_new(${argCs.join(', ')})`;
            // #356 p2: inheritance coverage — the payload enters the Result
            // as its TscError `_base` slice. The ctor hands the temp a fresh
            // owner, so the subclass's dropped String fields are released by
            // hand; owned composite fields cannot be dropped at all.
            const upcast = errClass !== 'TscError' && !tc.throwsNames.includes(errClass) && tc.throwsNames.includes('TscError');
            if (upcast) {
              const upVar = `_up_${ctx.tempCount++}`;
              const rels = _upcastReleases(ctx, errClass, upVar);
              if (rels === null) {
                throw ctx.errorCode('E415', val, { detail: `TypeError: throwing '${val.name}' into 'throws ${tc.throwsNames.join(' | ')}' would drop its owned fields in the upcast to Error: repack the error or release them before throwing` });
              }
              p(`${errClass} ${upVar} = ${errCtor};`);
              for (const t of argTmps) p(`tsc_string_release(${t});`);
              for (const r of rels) p(r);
              ctx._emitLiveSlotFrees(lines, I);
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              const payload = `${upVar}._base`;
              if (tc.throwsNames.length === 1) {
                if (ctx._usesGotoCleanup) {
                  p(`_result = (${tc.resultType}){.ok = false, .error = ${payload}};`);
                  p(`goto cleanup;`);
                } else {
                  p(`return (${tc.resultType}){.ok = false, .error = ${payload}};`);
                }
              } else {
                const idx = tc.throwsNames.indexOf('TscError');
                const errUnionName = `_ErrUnion_${tc.errKey}`;
                p(`${errUnionName} _err = {.tag = _Err_TscError, ._${idx} = ${payload}};`);
                if (ctx._usesGotoCleanup) {
                  ctx._emitFuncCleanup(lines, I);
                  p(`_result = (${tc.resultType}){.ok = false, .error = _err};`);
                  p(`goto cleanup;`);
                } else {
                  ctx._emitFuncCleanup(lines, I);
                  p(`return (${tc.resultType}){.ok = false, .error = _err};`);
                }
              }
              break;
            }
            // Materialize the new error into a temp when live Result slots
            // are around: the ctor args may borrow from the caught error
            // being displaced, so the slot release must come after the ctor
            // call (#354). Without slots the emission stays byte-identical.
            // A materialized message temp needs the same: its release must
            // land after the ctor and before the Result write (#371).
            // #372: live extraction Arcs force it too — their release flush
            // must not precede the ctor's last read out of the Arc.
            const liveSlots = ctx._resultSlotStack.length > 0;
            const needErrVar = liveSlots || hasMsgTmp || ctx._arcLocalStack.length > 0;
            const errVar = needErrVar ? `_thrown_${ctx.tempCount++}` : null;
            if (needErrVar && tc.throwsNames.length === 1) {
              p(`${errClass} ${errVar} = ${errCtor};`);
              for (const t of argTmps) p(`tsc_string_release(${t});`);
              ctx._emitLiveSlotFrees(lines, I);
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc.resultType}){.ok = false, .error = ${errVar}};`);
              }
            } else if (needErrVar) {
              const idx = tc.throwsNames.indexOf(errClass);
              const errUnionName = `_ErrUnion_${tc.errKey}`;
              p(`${errUnionName} ${errVar} = {.tag = _Err_${errClass}, ._${idx} = ${errCtor}};`);
              for (const t of argTmps) p(`tsc_string_release(${t});`);
              ctx._emitLiveSlotFrees(lines, I);
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc.resultType}){.ok = false, .error = ${errVar}};`);
              }
            } else if (tc.throwsNames.length === 1) {
              if (ctx._usesGotoCleanup) {
                ctx._emitFuncCleanup(lines, I);
                p(`_result = (${tc.resultType}){.ok = false, .error = ${errCtor}};`);
                p(`goto cleanup;`);
              } else {
                ctx._emitFuncCleanup(lines, I);
                p(`return (${tc.resultType}){.ok = false, .error = ${errCtor}};`);
              }
            } else {
              const idx = tc.throwsNames.indexOf(errClass);
              const errUnionName = `_ErrUnion_${tc.errKey}`;
              p(`${errUnionName} _err = {.tag = _Err_${errClass}, ._${idx} = ${errCtor}};`);
              if (ctx._usesGotoCleanup) {
                ctx._emitFuncCleanup(lines, I);
                p(`_result = (${tc.resultType}){.ok = false, .error = _err};`);
                p(`goto cleanup;`);
              } else {
                ctx._emitFuncCleanup(lines, I);
                p(`return (${tc.resultType}){.ok = false, .error = _err};`);
              }
            }
          } else {
            // Throwing an owned local moves its payload into the Result —
            // suppress the scope cleanup of that variable, or the free after
            // the move would release the transferred ownership (#354).
            // #356 p2: remember ownership before suppressing it — an upcast
            // slice must release the dropped extras only when this site
            // actually owned them (aliases keep the slot-leak semantics).
            const wasOwnedLocal = val?.kind === 'Ident' && ctx._hasCleanupFor(val.name);
            if (wasOwnedLocal) {
              ctx._suppressCleanupFor(val.name);
              ctx._markPoolVarMoved(val);
            }
            const errC = ctx.exprToC(val!, lines, depth);
            // #437: the payload is on its way out through the Result — mark
            // the thrown ident moved (owned local or re-throw alias); any
            // later read in this frame is E002. After exprToC, as everywhere.
            ctx._markThrowMoved(val);
            // #375: two holes of the throw-not-new pose.
            // (1) A borrow (Member/Index) reads the error out of a live
            //     owner — an Arc field or a plain object field. The bitwise
            //     copy shares the message with the owner; both the owner
            //     cleanup and the Result free would release it. Retain-copy
            //     into a temp so the Result owns an independent reference,
            //     and flush the live extraction slots / Arcs before the
            //     Result write — the early-exit contract the throw-new path
            //     above already honors (#372).
            // (2) Multi-error functions: `.error` is an _ErrUnion — an
            //     inlined struct value is invalid C (`enum <- struct`).
            //     Materialize the tagged union temp (same shape as the
            //     throw-new path); a class not covered by `throws` raises
            //     the same E415.
            // Ident locals keep the historical inline move: an alias of a
            // caught payload (`const t = e; throw t`) shares the slot's
            // message, so any extra release here would double-release
            // (#354 alias tracking is a later phase; the conservative
            // slot-leak semantics for re-throws stay unchanged).
            const isBorrow = val?.kind === 'Member' || val?.kind === 'Index';
            // #356 p2: what actually flies out vs what the contract site
            // declares — an exact match keeps the historical emission, a
            // covered subclass enters as its `_base` slice. inferType speaks
            // source names, so normalize Error → TscError before comparing
            // with the (already normalized) throwsNames.
            const actualC = (() => { const r = ctx.inferType(val!) || 'TscError'; return r === 'Error' ? 'TscError' : r; })();
            const upcastSite = tc.throwsNames.length === 1 ? tc.throwsNames[0] : null;
            const isUpcast = actualC !== 'TscError' && !tc.throwsNames.includes(actualC) && (
              (upcastSite !== null && _coversErrClass(ctx, upcastSite, actualC))
              || (upcastSite === null && tc.throwsNames.includes('TscError') && _coversErrClass(ctx, 'TscError', actualC))
            );
            if (!isUpcast && !tc.throwsNames.some((site) => actualC === 'TscError' ? site === 'TscError' : _coversErrClass(ctx, site, actualC))) {
              throw ctx.errorCode('E415', val, { detail: `TypeError: thrown class '${actualC === 'TscError' ? 'Error' : actualC}' is not covered by 'throws ${tc.throwsNames.join(' | ')}'` });
            }
            if (isUpcast) {
              // Upcast payload: a borrow retains an independent message and
              // leaves the extras with the owner; a moved value (owned local
              // with suppressed cleanup, or a fresh expr) releases the dropped
              // String extras by hand — owned composite fields are E415.
              let payload: string;
              if (isBorrow) {
                const upVar = `_up_${ctx.tempCount++}`;
                p(`TscError ${upVar} = ${errC}._base;`);
                p(`tsc_string_retain(${upVar}.message);`);
                ctx._emitLiveSlotFrees(lines, I);
                ctx._emitArcLocalReleases(lines, I);
                payload = upVar;
              } else if (wasOwnedLocal || val?.kind !== 'Ident') {
                const upVar = `_up_${ctx.tempCount++}`;
                const rels = _upcastReleases(ctx, actualC, upVar);
                if (rels === null) {
                  throw ctx.errorCode('E415', val, { detail: `TypeError: throwing '${actualC}' into 'throws ${tc.throwsNames.join(' | ')}' would drop its owned fields in the upcast to Error: repack the error or release them before throwing` });
                }
                p(`${actualC} ${upVar} = ${errC};`);
                for (const r of rels) p(r);
                payload = `${upVar}._base`;
              } else {
                // Alias of a live slot: the message moves with the slice, the
                // extras stay with the slot (conservative slot-leak re-throw).
                payload = `${errC}._base`;
              }
              if (tc.throwsNames.length === 1) {
                ctx._emitFuncCleanup(lines, I);
                if (ctx._usesGotoCleanup) {
                  p(`_result = (${tc.resultType}){.ok = false, .error = ${payload}};`);
                  p(`goto cleanup;`);
                } else {
                  p(`return (${tc.resultType}){.ok = false, .error = ${payload}};`);
                }
              } else {
                const errVar = `_thrown_${ctx.tempCount++}`;
                const errUnionName = `_ErrUnion_${tc.errKey}`;
                p(`${errUnionName} ${errVar} = {.tag = _Err_TscError, ._${tc.throwsNames.indexOf('TscError')} = ${payload}};`);
                ctx._emitFuncCleanup(lines, I);
                if (ctx._usesGotoCleanup) {
                  p(`_result = (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                  p(`goto cleanup;`);
                } else {
                  p(`return (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                }
              }
            } else if (tc.throwsNames.length > 1) {
              const errVar = `_thrown_${ctx.tempCount++}`;
              // Both sides normalized: throwsNames at construction, actualC above.
              const idx = tc.throwsNames.indexOf(actualC);
              if (idx < 0) {
                throw ctx.errorCode('E415', val, { detail: `TypeError: thrown class '${actualC === 'TscError' ? 'Error' : actualC}' is not covered by 'throws ${tc.throwsNames.join(' | ')}'` });
              }
              const errUnionName = `_ErrUnion_${tc.errKey}`;
              p(`${errUnionName} ${errVar} = {.tag = _Err_${actualC}, ._${idx} = ${errC}};`);
              if (isBorrow) {
                // The payload's own class decides the message path — a plain
                // TscError has no `_base` (the old throwsNames[idx] probe
                // always missed the normalized 'TscError' entry).
                p(`tsc_string_retain(${errVar}._${idx}${actualC === 'TscError' ? '.message' : '._base.message'});`);
                ctx._emitLiveSlotFrees(lines, I);
                ctx._emitArcLocalReleases(lines, I);
              }
              ctx._emitFuncCleanup(lines, I);
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc.resultType}){.ok = false, .error = ${errVar}};`);
              }
            } else if (isBorrow) {
              const errVar = `_thrown_${ctx.tempCount++}`;
              p(`${upcastSite} ${errVar} = ${errC};`);
              p(`tsc_string_retain(${errVar}${upcastSite === 'TscError' ? '.message' : '._base.message'});`);
              ctx._emitLiveSlotFrees(lines, I);
              ctx._emitArcLocalReleases(lines, I);
              ctx._emitFuncCleanup(lines, I);
              if (ctx._usesGotoCleanup) {
                p(`_result = (${tc.resultType}){.ok = false, .error = ${errVar}};`);
                p(`goto cleanup;`);
              } else {
                p(`return (${tc.resultType}){.ok = false, .error = ${errVar}};`);
              }
            } else if (ctx._usesGotoCleanup) {
              ctx._emitFuncCleanup(lines, I);
              p(`_result = (${tc.resultType}){.ok = false, .error = ${errC}};`);
              p(`goto cleanup;`);
            } else {
              ctx._emitFuncCleanup(lines, I);
              p(`return (${tc.resultType}){.ok = false, .error = ${errC}};`);
            }
          }
        } else {
          ctx._emitPoolDrops(lines, I);
          // Not in throws function — fall back to tsc_throw
          if (val?.kind === 'New' && val.name === 'Error' && val.args?.length === 1) {
            const msgC = ctx.exprToC(val.args[0].expr ?? val.args[0], lines, depth);
            p(`tsc_throw("E411", ${msgC});`);
          } else {
            const errC = ctx.exprToC(val, lines, depth);
            // #437: tsc_throw never returns — whatever it took is gone.
            ctx._markThrowMoved(val);
            p(`tsc_throw("E411", ${errC});`);
          }
        }
        break;
      }

      case 'TryCatch': {
        const tryStmts = node.body?.body ?? node.body ?? [];

        // Require explicit type annotation in catch clauses
        for (const c of node.catches ?? []) {
          if (c.param && !c.typeAnn) {
            throw ctx.errorCode('E111', c);
          }
        }

        // Check if any catch clause catches MathError
        const hasMathCatch = (node.catches ?? []).some((c) => c.typeAnn?.kind === 'TypeRef' && c.typeAnn.name === 'MathError');

        if (hasMathCatch) {
          const catchIdx = ctx.tempCount++;
          const catchLabel = `_catch_${catchIdx}`;
          const catchEndLabel = `_catch_end_${catchIdx}`;
          const errVar = `_math_err_${catchIdx}`;

          p(`MathError ${errVar} = {0};`);

          const prevInMathTry = ctx._inMathTry;
          const prevMathCatchLabel = ctx._mathCatchLabel;
          const prevMathErrVar = ctx._mathErrVar;
          ctx._inMathTry = true;
          ctx._mathCatchLabel = catchLabel;
          ctx._mathErrVar = errVar;

          for (const s of tryStmts) {
            ctx.visitStmt(s, lines, depth);
          }

          ctx._inMathTry = prevInMathTry;
          ctx._mathCatchLabel = prevMathCatchLabel;
          ctx._mathErrVar = prevMathErrVar;

          p(`goto ${catchEndLabel};`);
          p(`${catchLabel}:`);
          for (const c of node.catches ?? []) {
            if (c.typeAnn?.kind === 'TypeRef' && c.typeAnn.name === 'MathError') {
              ctx.pushScope();
              if (c.param) {
                ctx.define(c.param, { ctype: 'MathError', _alias: errVar });
              }
              ctx.visitBlock(c.body, lines, depth);
              ctx.popScope();
              break;
            }
          }
          p(`${catchEndLabel}:;`);

          if (node.finally) {
            ctx._inFinallyBlock = true;
            ctx.visitBlock(node.finally, lines, depth);
            ctx._inFinallyBlock = false;
          }
          break;
        }

        // Check if try body contains a call to a throws function
        const _isThrowsCallStmt = (s: Stmt): boolean => {
          // #436: `g()?` auto-propagation is the same try pose as a bare
          // throws call — unwrap the Propagate wrapper (statement level and
          // assignment RHS) so the Result form handles it: the nearest catch
          // wins, not the caller.
          const unwrapProp = (e: Expression | undefined | null): Expression | undefined | null =>
            e?.kind === 'Propagate' ? (e.expr ?? null) : e;
          if (s.kind === 'ExprStmt') {
            const inner = unwrapProp(s.expr);
            if (inner?.kind === 'Call') {
              const callee = inner.callee;
              const sym = callee.kind === 'Ident' ? ctx.lookup(callee.name) : null;
              if (sym?._isThrowsFunc) return true;
            }
            // `v = throwsCall()` assignment pose — _emitTryCatchResult moves
            // the value into the existing slot on the happy path
            if (inner?.kind === 'Assign') {
              const right = unwrapProp((inner as Assign).right);
              if ((inner as Assign).op === '=' && right?.kind === 'Call') {
                const callee = right.callee;
                const sym = callee?.kind === 'Ident' ? ctx.lookup(callee.name) : null;
                if (sym?._isThrowsFunc) return true;
              }
            }
          }
          if (s.kind === 'VarDecl') {
            const init = unwrapProp(s.init);
            if (init?.kind === 'Call') {
              const callee = init.callee;
              const sym = callee.kind === 'Ident' ? ctx.lookup(callee.name) : null;
              if (sym?._isThrowsFunc) return true;
            }
          }
          return false;
        };
        const throwsCallStmts = tryStmts.filter(_isThrowsCallStmt);
        const throwsFuncCallStmt = throwsCallStmts[0] ?? null;

        if (throwsFuncCallStmt) {
          // #444: multi-statement try bodies are emitted in full now
          // (statements around the call used to be silently dropped), but
          // two forms would still miscompile — guard them loudly:
          // - a second top-level throws call: its failure would bypass this
          //   try's catch (auto-propagation in throws functions, silent
          //   drop elsewhere) until sequential Result chaining lands;
          // - a top-level throw: the catch binds its payload from a Result
          //   that is not declared at that point / the throw escapes the
          //   try's catch in throws functions.
          if (throwsCallStmts.length > 1) {
            throw ctx.errorCode('E415', node, { detail: `TypeError: a try body supports a single throws call for now (found ${throwsCallStmts.length}): split the try or nest a try/catch per call` });
          }
          const throwStmt = tryStmts.find((s) => s.kind === 'Throw');
          if (throwStmt) {
            throw ctx.errorCode('E415', throwStmt, { detail: `TypeError: 'throw' in a try body that also contains a throws call is not supported yet: move it into a nested try/catch` });
          }
          // New Result-based pattern
          ctx._emitTryCatchResult(node, tryStmts, throwsFuncCallStmt, lines, depth);
        } else {
          const _hasPoolNew = (stmts: Stmt[]): boolean => {
            for (const s of stmts) {
              if (s.kind === 'VarDecl' && s.init?.kind === 'New') {
                const cls = ctx.classes.get(s.init.name);
                if (cls?._isPool) return true;
              }
              if (s.kind === 'ExprStmt' && s.expr?.kind === 'New') {
                const cls = ctx.classes.get(s.expr.name);
                if (cls?._isPool) return true;
              }
            }
            return false;
          };

          if (_hasPoolNew(tryStmts)) {
            const catchIdx = ctx.tempCount++;
            const catchLabel = `_catch_${catchIdx}`;
            const catchEndLabel = `_catch_end_${catchIdx}`;
            const errVar = `_catch_err_${catchIdx}`;
            const catches = node.catches ?? [];

            p(`TscError ${errVar} = {0};`);

            const prevInTryBlock = ctx._inTryBlock;
            const prevTryCatchInfo = ctx._tryCatchInfo;
            ctx._inTryBlock = true;
            ctx._tryCatchInfo = { catchLabel, errVar, catches };

            for (const s of tryStmts) {
              const isThrowNew = s.kind === 'Throw' && s.value?.kind === 'New';
              if (isThrowNew) {
                const val = s.value;
                const valName = val?.kind === 'New' ? val.name : '';
                const errClass = valName === 'Error' ? 'TscError' : valName;
                const errVarName = `_err_${ctx.tempCount++}`;
                const errC = ctx.exprToC(val!, lines, depth);
                p(`${errClass} ${errVarName} = ${errC};`);
                // #371: the ctor retained the message — fire the pending
                // _arg_N release right here, before the catch arm reads the
                // error (the old flow dropped it into an unrelated stmt).
                ctx._flushPostStmtCleanups(lines);
                for (const c of catches) {
                  const cSite = c.typeAnn?.kind === 'TypeRef' ? (c.typeAnn.name === 'Error' ? 'TscError' : c.typeAnn.name) : null;
                  // #356 p2: `catch (e: Error)` covers any throws class; the
                  // temp _err_N owns the whole struct and frees it after the
                  // arms, so the `_base` slice the arm sees is a plain borrow.
                  const matches = !c.typeAnn || _coversErrClass(ctx, cSite!, errClass);
                  if (matches) {
                    const upcast = cSite === 'TscError' && errClass !== 'TscError';
                    ctx.pushScope();
                    ctx.define(c.param!, { ctype: upcast ? 'TscError' : errClass, _alias: upcast ? `${errVarName}._base` : errVarName });
                    ctx.visitBlock(c.body, lines, depth);
                    ctx.popScope();
                  }
                }
                // #371: the ctor retained the message into _err_N — the
                // temp owns it now and must be freed once every catch arm
                // (aliased to it) is done reading. TscError literals keep
                // the steal form and no one releases them (existing contract).
                if (errClass !== 'TscError') {
                  ctx._ensureClassFree(errClass);
                  const _errFreeFn = ctx.classes.get(errClass)?._classFreeFn;
                  if (_errFreeFn) p(`${_errFreeFn}(&${errVarName});`);
                }
              } else {
                ctx.visitStmt(s, lines, depth);
              }
            }

            ctx._inTryBlock = prevInTryBlock;
            ctx._tryCatchInfo = prevTryCatchInfo;

            p(`goto ${catchEndLabel};`);
            p(`${catchLabel}:`);
            for (const c of catches) {
              ctx.pushScope();
              if (c.param) {
                const catchType = (c.typeAnn?.kind === 'TypeRef' && c.typeAnn.name === 'Error') ? 'TscError' : (c.typeAnn?.kind === 'TypeRef' ? c.typeAnn.name : 'TscError');
                ctx.define(c.param, { ctype: catchType, _alias: errVar });
              }
              ctx.visitBlock(c.body, lines, depth);
              ctx.popScope();
              break;
            }
            p(`${catchEndLabel}:;`);

            if (node.finally) {
              ctx._inFinallyBlock = true;
              ctx.visitBlock(node.finally, lines, depth);
              ctx._inFinallyBlock = false;
            }
          } else {
            // #357: honest control flow for a sync try/catch in a function
            // without a throws contract (no throws calls in the body — those
            // took the Result path above). Each catch arm owns a label and a
            // payload slot declared before the body; a `throw new X(...)`
            // routes into the matching slot and jumps to the arm (_emitSyncTryThrow,
            // static dispatch — the class is known at the throw site). Statements
            // after a top-level unconditional throw are unreachable and skipped.
            const catches = node.catches ?? [];
            const tryIdx = ctx.tempCount++;
            const endLabel = `_catch_end_${tryIdx}`;
            const arms = catches.map((c, i) => {
              const armType = !c.typeAnn
                ? 'TscError'
                : c.typeAnn.kind === 'TypeRef'
                  ? (c.typeAnn.name === 'Error' ? 'TscError' : c.typeAnn.name)
                  : null;
              if (armType === null) {
                throw ctx.errorCode('E415', c, { detail: 'TypeError: a union catch type requires a throws function — declare "throws" on the enclosing function or catch a single class' });
              }
              return {
                label: `_catch_${tryIdx}_${i}`,
                varName: `_caught_${tryIdx}_${i}`,
                ctype: armType,
                typeAnn: c.typeAnn?.kind === 'TypeRef' ? c.typeAnn : null,
                param: c.param ?? null,
                msgOwned: false,
              };
            });
            for (const a of arms) p(`${a.ctype} ${a.varName} = {0};`);
            const prevSyncTry = ctx._syncTryInfo;
            ctx._syncTryInfo = { arms, endLabel };
            let unreachable = false;
            for (const s of tryStmts) {
              if (unreachable) break; // dead code after a top-level throw
              ctx.visitStmt(s, lines, depth);
              if (s.kind === 'Throw') unreachable = true;
            }
            ctx._syncTryInfo = prevSyncTry;
            if (!unreachable) p(`goto ${endLabel};`);
            for (let i = 0; i < catches.length; i++) {
              const c = catches[i];
              const a = arms[i];
              p(`${a.label}:;`);
              ctx.pushScope();
              if (c.param) ctx.define(c.param, { ctype: a.ctype, _alias: a.varName });
              ctx.visitBlock(c.body, lines, depth);
              ctx.popScope();
              // #371: the throw site stored the ctor payload in the slot —
              // free it once the arm is done reading. TscError literals keep
              // the steal form and no one releases them (existing contract).
              if (a.param && a.ctype !== 'TscError') {
                ctx._ensureClassFree(a.ctype);
                const freeFn = ctx.classes.get(a.ctype)?._classFreeFn;
                if (freeFn) p(`${freeFn}(&${a.varName});`);
              } else if (a.param && a.msgOwned) {
                // #356 p2: an upcast slice moved the ctor-retained message
                // into this TscError slot — release it (literals no-op).
                p(`tsc_string_release(${a.varName}.message);`);
              }
              p(`goto ${endLabel};`);
            }
            p(`${endLabel}:;`);
            if (node.finally) {
              ctx._inFinallyBlock = true;
              ctx.visitBlock(node.finally, lines, depth);
              ctx._inFinallyBlock = false;
            }
          }
        }
        break;
      }

      case 'Switch': {
        ctx._checkNoBareThrows(node.discriminant);
        ctx._validateSwitchFallthrough(node);
        const discType = ctx.inferType(node.discriminant);
        const discC = ctx.exprToC(node.discriminant, lines, depth);
        const IS = ' '.repeat(ctx.indent * (depth + 1));
        p(`switch (${discC}) {`);
        const discEnumDef = ctx.classes.get(discType);
        let hasDefault = false;
        // #372: remember the loop depth at switch entry — case bodies' bare
        // `break` belongs to this switch while _loopDepth stays at this value
        ctx._switchLoopDepths.push(ctx._loopDepth);
        for (const c of node.cases) {
          if (c.test) {
            let caseC;
            if (discEnumDef?.isStringLiteralUnion && c.test.kind === 'Literal' && c.test.litType === 'string') {
              caseC = `${discEnumDef.enumConstPrefix ?? discType}_${c.test.value}`;
            } else {
              const _prevET_case = ctx._expectedType;
              const _decDisc = resolveDecimalBase(ctx, discType);
              if (_decDisc) ctx._expectedType = _decDisc;
              caseC = ctx.exprToC(c.test, lines, depth);
              ctx._expectedType = _prevET_case;
            }
            lines.push(`${IS}case ${caseC}:`);
          } else {
            hasDefault = true;
            lines.push(`${IS}default:`);
          }
          for (const s of c.body) ctx.visitStmt(s, lines, depth + 2);
        }
        if (!hasDefault && ctx._strictRules?.has('switch-default')) {
          lines.push(`${IS}default: break;`);
        }
        // W003: warn on non-exhaustive switch over enum (no default, missing cases)
        if (!hasDefault && discEnumDef?.isEnum && !discEnumDef?.isConst && !discEnumDef?.isStringLiteralUnion) {
          const allMembers = ((discEnumDef.members ?? []) as { name: string }[]).map(m => m.name);
          const covered = new Set<string>();
          for (const c of node.cases) {
            if (c.test?.kind === 'Member' && c.test.object?.kind === 'Ident' && c.test.prop) {
              covered.add(c.test.prop);
            }
          }
          const missing = allMembers.filter(v => !covered.has(v));
          if (missing.length > 0) {
            ctx.warnCode('W003', node, { name: discType });
          }
        }
        ctx._switchLoopDepths.pop();
        p('}');
        break;
      }

      case 'Native': {
        if (ctx._strictRules?.has('no-native')) {
          throw ctx.errorCode('E207', node);
        }
        ctx.warnCode('W004', node);
        let nativeOut = '';
        if (node.templateParts) {
          // native(`... ${expr} ...`) — interpolate expressions
          for (const part of node.templateParts) {
            if (part.kind === 'str') {
              // Raw source text: escape sequences in embedded C code belong
              // to the C compiler (e.g. printf "\n"), not to TSClang.
              nativeOut += part.raw ?? part.value ?? '';
            } else if (part.kind === 'expr') {
              // Re-parse the expression source (same as _templateToC in misc/closures.ts)
              const toks = ctx._lex(part.src!, ctx.filename);
              const { ast } = ctx._parse(toks);
              const exprNode = ((ast.body[0] as unknown as { expr?: Expression })?.expr ?? ast.body[0]) as Expression;
              nativeOut += ctx.exprToC(exprNode, lines, depth);
            }
          }
        } else {
          // native "..." тАФ verbatim string, unescape escaped quotes
          // Unescape \" and \\ only — the lexer now keeps string literals
          // raw for native blocks; other escapes (\n, \t, \u…) belong to the
          // C compiler and pass through untouched.
          nativeOut = (node.content ?? '').replace(/\\(["\\])/g, '$1');
        }
        // Check for undeclared types used as pointer bases: word * varname
        const knownCTypes = new Set([
          'int', 'char', 'void', 'float', 'double', 'bool', 'long', 'short', 'unsigned',
          'int8_t', 'int16_t', 'int32_t', 'int64_t',
          'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
          'size_t', 'ssize_t', 'ptrdiff_t', 'uintptr_t', 'intptr_t',
          'String', 'TscError',
        ]);
        const ptrPattern = /\b([a-zA-Z_]\w*)\s*\*/g;
        let m;
        while ((m = ptrPattern.exec(nativeOut)) !== null) {
          const typeName = m[1];
          if (!knownCTypes.has(typeName) && !ctx.classes.has(typeName) && !ctx.interfaces.has(typeName)) {
            throw ctx.errorCode('E418', null, { detail: `TypeError: Native block references undeclared type '${typeName}'; declare it or use @[native_type]` });
          }
        }
        p(nativeOut);
        break;
      }

      case 'Unsafe': {
        if (ctx._strictRules?.has('no-unsafe')) {
          throw ctx.errorCode('E208', node);
        }
        ctx.warnCode('W005', node);
        p('{');
        const prevUnsafe = ctx._inUnsafe;
        ctx._inUnsafe = true;
        ctx.visitBlock(node.body, lines, depth + 1);
        ctx._inUnsafe = prevUnsafe;
        p('}');
        break;
      }

      case 'Spawn': {
        // #403: the call form has no OS thread to carry it — the background
        // slot is polled by the cooperative driver of an async main, which a
        // sync context simply does not have.
        if (node.call) {
          throw ctx.errorCode('E415', node, { detail: `TypeError: spawn(task()) is only allowed inside an async function — the background task needs the cooperative driver of an async main` });
        }
        const threadVar = ctx._emitSpawnBlock(null, node.body ?? { kind: 'Block', body: [] }, node.throwsTypes ?? null, lines, depth);
        p(`(void)${threadVar};`);
        break;
      }

      case 'Noop': break;
      default:
        throw ctx.errorCode('E417', node, { detail: `internal: unhandled statement kind '${node.kind}'` });
    }
}

const _SIMPLE_C_TYPES = new Set([
    'int8_t', 'int16_t', 'int32_t', 'int64_t',
    'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
    'float', 'double', 'bool', 'size_t', 'ptrdiff_t',
    'char', 'String', 'tsc_unknown',
  ]);

export function _validateSwitchFallthrough(ctx: CodeGenContext, node: Switch) {
    if (ctx.inferType(node.discriminant) === 'double' || ctx.inferType(node.discriminant) === 'float') {
      throw ctx.errorCode('E120', node, { detail: `cannot switch on type 'f64'` });
    }
    for (let ci = 0; ci < node.cases.length; ci++) {
      const c = node.cases[ci];
      if (c.body.length === 0) continue;
      const last = c.body[c.body.length - 1];
      const isTerminator = last.kind === 'Break' || last.kind === 'Return' ||
                           last.kind === 'Throw' || last.kind === 'Continue';
      if (!isTerminator && ci < node.cases.length - 1) {
        throw ctx.errorCode('E005', last, undefined, {
          label: 'add `break;` or `return` to end this case',
        });
      }
    }
}

export function _isSimpleCType(ctx: CodeGenContext, ct: string) {
    return _SIMPLE_C_TYPES.has(ct);
}
