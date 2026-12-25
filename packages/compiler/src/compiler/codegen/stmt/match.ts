import type { CodeGenContext } from '../../codegen.js';
import type { ClassMeta } from '../../codegen.js';
import type { Assign, Expression, MatchCase, MatchPattern, VarDecl, Stmt, CatchClause, Match, TryCatch, TypeAnn, Block } from '@tsclang/ast';
import type { SymbolInfo } from '@tsclang/ast';
import { escapeCString } from '../expr/literals.js';
import { ensureResultFree } from '../types/result.js';
import { _arcSlotReleaseC } from '../misc/arc-helpers.js';
import { _arcValueSlotInner } from '../types/helpers.js';
import { _errTypeName, _coversErrClass, _upcastReleases } from './control-flow.js';

// #372: does this statement unconditionally leave its enclosing block?
// Used to skip the block-end arc release when the happy block already ended
// with return/throw/break/continue (the release would be dead code after it)
function _stmtTerminates(s: Stmt): boolean {
    switch (s.kind) {
        case 'Return': case 'Throw': case 'Break': case 'Continue': return true;
        case 'Block': return s.body.length > 0 && _stmtTerminates(s.body[s.body.length - 1]);
        case 'If': return !!s.alternate && _stmtTerminates(s.consequent) && _stmtTerminates(s.alternate);
        default: return false;
    }
}

export function _emitMatchCore(ctx: CodeGenContext, discriminant: Expression, cases: MatchCase[], hasParens: boolean,
                               discC: string, discType: string, resultType: string, resultVar: string,
                               lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);

    p(`${resultType} ${resultVar} = {0};`);

    const enumDef = ctx.classes.get(discType);
    const isEnum = enumDef?.isEnum && !enumDef?.isConst && !enumDef?.isStringLiteralUnion;
    const isBool = discType === 'bool';

    if (isEnum) {
      const allValues = ((enumDef.members ?? []) as { name: string }[]).map((m) => m.name);
      const coveredEnumCases = new Set<string>();
      let hasWild = false;
      for (const c of cases) {
        if (c.pattern.kind === 'MatchWild') hasWild = true;
        if (c.pattern.kind === 'MatchEnum') coveredEnumCases.add(c.pattern.caseName);
      }
      if (!hasWild) {
        const missing = allValues.filter((v: string) => !coveredEnumCases.has(v));
        if (missing.length > 0) {
          throw ctx.errorCode('E110', null, { name: discType, missing: missing.map((v: string) => `'${v}'`).join(', ') });
        }
      }
    }

    // Bool exhaustiveness (#319): {true, false} is a closed domain, like an
    // enum with exactly two variants — full coverage needs no wildcard,
    // partial coverage is an E110 error. Interiors of `|` (MatchOr) groups
    // do not count toward coverage, same as for enums.
    if (isBool) {
      const coveredBoolCases = new Set<string>();
      let hasWild = false;
      for (const c of cases) {
        if (c.pattern.kind === 'MatchWild') hasWild = true;
        if (c.pattern.kind === 'MatchLit' && c.pattern.litType === 'bool') coveredBoolCases.add(c.pattern.value);
      }
      if (!hasWild) {
        const missing = ['true', 'false'].filter((v: string) => !coveredBoolCases.has(v));
        if (missing.length > 0) {
          throw ctx.errorCode('E110', null, { name: 'bool', missing: missing.map((v: string) => `'${v}'`).join(', ') });
        }
      }
    }

    if (isEnum && !hasParens) {
      let hasDefault = false;
      p(`switch (${discC}) {`);
      for (const c of cases) {
        const bodyC = ctx.exprToC(c.body, lines, depth);
        if (c.pattern.kind === 'MatchEnum') {
          const _enumDef = ctx.classes.get(c.pattern.enumName);
          const _enumCname = _enumDef?._cname ?? c.pattern.enumName;
          p(`    case ${_enumCname}_${c.pattern.caseName}: ${resultVar} = ${bodyC}; break;`);
        } else if (c.pattern.kind === 'MatchWild') {
          hasDefault = true;
          p(`    default: ${resultVar} = ${bodyC}; break;`);
        }
      }
      if (!hasDefault && ctx._strictRules?.has('switch-default')) {
        p('    default: break;');
      }
      p('}');
    } else {
      let discUse = discC;
      if (!['Ident', 'Literal'].includes(discriminant.kind)) {
        const discTmp = `_tsc_disc_${ctx.tempCount++}`;
        p(`${discType} ${discTmp} = ${discC};`);
        discUse = discTmp;
      }
      for (let i = 0; i < cases.length; i++) {
        const c = cases[i];
        const isLast = i === cases.length - 1;
        const prefix = i === 0 ? 'if' : 'else if';
        const needsBindings = c.pattern.kind === 'MatchClass' || c.pattern.kind === 'MatchObjLit';

        const lastClosesDomain = c.pattern.kind === 'MatchWild' ||
          (isEnum && c.pattern.kind === 'MatchEnum') ||
          (isBool && c.pattern.kind === 'MatchLit' && c.pattern.litType === 'bool');
        if (isLast && lastClosesDomain) {
          const bodyC = ctx.exprToC(c.body, lines, depth);
          p(`else { ${resultVar} = ${bodyC}; }`);
        } else {
          const cond = ctx._matchPatternCond(c.pattern, discUse, discType, enumDef);
          if (needsBindings) {
            const armLines: string[] = [];
            const armI = ' '.repeat(ctx.indent * (depth + 1));
            ctx.pushScope();
            const bindings = ctx._matchPatternBindings(c.pattern, discUse, discType);
            for (const b of bindings) armLines.push(armI + b);
            const bodyC = ctx.exprToC(c.body, armLines, depth + 1);
            armLines.push(`${armI}${resultVar} = ${bodyC};`);
            ctx.popScope();
            if (cond === null) {
              p(`else {`);
            } else {
              p(`${prefix} (${cond}) {`);
            }
            lines.push(...armLines);
            p('}');
          } else if (cond === null) {
            const bodyC = ctx.exprToC(c.body, lines, depth);
            p(`else { ${resultVar} = ${bodyC}; }`);
          } else {
            const bodyC = ctx.exprToC(c.body, lines, depth);
            p(`${prefix} (${cond}) { ${resultVar} = ${bodyC}; }`);
          }
        }
      }
    }
}

export function emitMatchVarDecl(ctx: CodeGenContext, node: VarDecl, lines: string[], depth: number) {
    const { name, typeAnn, init } = node;
    if (init?.kind !== 'Match') return;
    const { discriminant, cases, hasParens } = init;

    const discC = ctx.exprToC(discriminant, lines, depth);
    const discType = ctx.inferType(discriminant);

    const resultType = typeAnn
      ? ctx.resolveType(typeAnn)
      : (cases.length > 0 ? ctx.inferType(cases[0].body) : 'int32_t');

    ctx.define(name, { ctype: resultType, varKind: 'let' });

    ctx._emitMatchCore(discriminant, cases, hasParens ?? false, discC, discType, resultType, name, lines, depth);
}

export function _matchExprToC(ctx: CodeGenContext, node: Match, lines: string[], depth: number) {
    const { discriminant, cases, hasParens } = node;

    const discC = ctx.exprToC(discriminant, lines, depth);
    const discType = ctx.inferType(discriminant);

    const resultType = cases.length > 0 ? ctx._effectiveType(cases[0].body) : 'int32_t';
    const resultVar = `_match_${ctx.tempCount++}`;

    ctx._emitMatchCore(discriminant, cases, hasParens ?? false, discC, discType, resultType, resultVar, lines, depth);

    return resultVar;
}

  // -----------------------------------------------------------------------
  // Result-based TryCatch emission
  // -----------------------------------------------------------------------
export function _emitTryCatchResult(ctx: CodeGenContext, node: TryCatch, tryStmts: Stmt[], callStmt: Stmt, lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);
    const II = ' '.repeat(ctx.indent * (depth + 1));

    // Require explicit type annotation in catch clauses
    for (const c of node.catches ?? []) {
      if (c.param && !c.typeAnn) {
        throw ctx.errorCode('E111', c);
      }
    }

    // Determine the pose of the throws call: void ExprStmt, `v = call()`
    // assignment (ExprStmt wrapping an Assign), or `let x = call()` VarDecl.
    // #436: `g()?` auto-propagation is the same pose as a bare call inside
    // a try — unwrap the Propagate wrapper at statement and RHS level so the
    // Result form handles it (the '?' is redundant where the catch wins).
    const unwrapProp = <T extends Expression | undefined | null>(e: T): T => (
      (e && typeof e === 'object' && (e as Expression).kind === 'Propagate')
        ? ((e as unknown as { expr: T }).expr ?? null) as T
        : e
    );
    const stmtExpr = callStmt.kind === 'ExprStmt' ? unwrapProp((callStmt as { expr?: Expression }).expr) : null;
    const assignExpr = stmtExpr?.kind === 'Assign' ? stmtExpr : null;
    if (assignExpr && assignExpr.left.kind !== 'Ident') {
      throw ctx.errorCode('E415', assignExpr, { detail: `TypeError: assigning the result of a throws call to a property or element is not supported yet: use a temporary variable, '?', or '!'` });
    }
    const isVoidCall = callStmt.kind === 'ExprStmt' && !assignExpr;
    const callExpr = assignExpr ? unwrapProp(assignExpr.right)
      : isVoidCall ? stmtExpr
      : unwrapProp((callStmt as VarDecl).init);
    const varName = assignExpr ? (assignExpr.left as { name: string }).name
      : isVoidCall ? null
      : (callStmt as VarDecl).name;
    const varKind = assignExpr || isVoidCall ? undefined : (callStmt as VarDecl).varKind;

    // Get callee symbol for result type info
    const callee = callExpr?.kind === 'Call' ? callExpr.callee : undefined;
    const calleeSym = callee?.kind === 'Ident' ? ctx.lookup(callee.name) : null;
    const resultType = calleeSym?._resultType ?? 'int';
    const isResultVoid = calleeSym?._resultIsVoid ?? true;

    // #444: statements before the throws call run unconditionally — emit
    // them before the Result declaration (they used to be silently dropped,
    // so any multi-statement try body miscompiled). Their owned bindings
    // register into the enclosing block frame: like the goto-based try path,
    // they release at the enclosing scope exit.
    const callIdx = tryStmts.indexOf(callStmt);
    for (const s of tryStmts.slice(0, callIdx)) ctx.visitStmt(s, lines, depth);

    // Emit: ResultType _res_N = call();
    const resName = `_res_${ctx.tempCount++}`;
    const callC = ctx.exprToC(callExpr!, lines, depth);
    p(`${resultType} ${resName} = ${callC};`);

    const catches = node.catches ?? [];
    const isUnionError = (calleeSym?._resultErrTypes?.length ?? 0) > 1;

    // The slot destructor, computed up front so the scope-exit machinery can
    // reference it while the arms are being emitted (#354): early exits out
    // of a catch arm flush live slots before leaving. Tag-checked free: the
    // happy path pays only the discriminant test (spec 09-cleanup: Result +
    // ARC — free always checks the tag)
    const errTypes = (calleeSym?._resultErrTypes ?? []) as string[];
    const freeFn = errTypes.length > 0
      ? ensureResultFree(ctx, {
          resultType,
          valCType: isResultVoid ? null : (calleeSym?._resultValueType ?? 'int'),
          errCTypes: errTypes,
          errKey: calleeSym?._resultErrKey ?? errTypes.join('_'),
        })
      : null;

    if (catches.length === 0) {
      // try without catch: nothing may swallow the error (TS: it propagates).
      // finally runs first, then the wrapped error leaves through the
      // function's normal propagation path (#354 — was: empty `if (!ok) {}`
      // silently destroying the payload and reporting success)
      if (node.finally) {
        ctx._inFinallyBlock = true;
        ctx.visitBlock(node.finally, lines, depth);
        ctx._inFinallyBlock = false;
      }
      const tc0 = ctx._throwsCtx;
      // #448: nested inside another try of the same function, a catchless try
      // diverts its error into the enclosing catch arms — the error never
      // leaves the function, so no throws declaration is required (TS: the
      // local handler wins, same rule as a direct throw #436). The payload
      // already sits in the Result slot, and the divert goto skips the
      // Result_free below, so the bitwise copy into the arm slot is the
      // payload's single owner — the arm end frees it. Classes no outer arm
      // covers keep the old contract: propagation in a throws function,
      // E415 otherwise.
      type _SyncArm = NonNullable<CodeGenContext['_syncTryInfo']>['arms'][number];
      const divertArms: { arm: _SyncArm; cls: string; errExpr: string }[] = [];
      const uncovered0: { cls: string; idx: number }[] = [];
      if (ctx._syncTryInfo) {
        const norm0 = errTypes.map((t: string) => _errTypeName(t)).filter(Boolean) as string[];
        for (let i = 0; i < norm0.length; i++) {
          const cls = norm0[i];
          const errExpr = norm0.length > 1 ? `${resName}.error._${i}` : `${resName}.error`;
          const armIdx = ctx._syncTryInfo.arms.findIndex((a) => !a.typeAnn || _coversErrClass(ctx, a.ctype, cls));
          if (armIdx < 0) { uncovered0.push({ cls, idx: i }); continue; }
          const arm = ctx._syncTryInfo.arms[armIdx];
          // A base-arm upcast of a class with owned composite fields cannot
          // divert (the dropped fields would leak) — treat the class as
          // uncovered so the throws contract / E415 answers for it.
          if (arm.param && arm.ctype === 'TscError' && cls !== 'TscError' && _upcastReleases(ctx, cls, errExpr) === null) {
            uncovered0.push({ cls, idx: i }); continue;
          }
          divertArms.push({ arm, cls, errExpr });
        }
      }
      if (uncovered0.length > 0 && !tc0) {
        throw ctx.errorCode('E415', node, { detail: `TypeError: try without catch propagates ${uncovered0.map((u) => u.cls).join(' | ')}: no enclosing catch clause matches and '${ctx.currentFuncName ?? '<function>'}' does not declare 'throws'` });
      } else if (divertArms.length === 0 && !tc0) {
        throw ctx.errorCode('E415', node, { detail: `TypeError: try without catch propagates its error: '${ctx.currentFuncName ?? '<function>'}' must declare 'throws'` });
      }
      const restStmts = tryStmts.slice(callIdx + 1);
      if (restStmts.length > 0 || assignExpr) {
        p(`if (${resName}.ok) {`);
        // #432: the pose binding owns the moved value arm — Result_free only
        // frees the error arm by design, so the binding must register a
        // scope-exit release like any owned local (arm frame below). Computed
        // up front because an owned binding also drops the C const qualifier:
        // its release mutates the slot (same rule as a plain VarDecl).
        const valType0 = calleeSym?._resultValueType ?? 'int32_t';
        const poseRel0 = (!assignExpr && !_arcValueSlotInner(ctx, valType0))
          ? (droppedValueRelease(ctx, valType0, varName!)?.replace(/;$/, '') ?? null)
          : null;
        if (assignExpr) {
          if (ctx.inferType(assignExpr.left) === 'String') {
            lines.push(`${II}tsc_string_release(${varName});`);
          }
          lines.push(`${II}${varName} = ${resName}.value;`);
        } else if (_arcValueSlotInner(ctx, valType0)) {
          // Arc value slot (#370): mutable pointer + -> routing + release at
          // block end — same as the main extraction path below
          lines.push(`${II}${valType0} ${varName} = ${resName}.value;`);
        } else {
          const qualifier = (varKind === 'const' && !poseRel0) ? 'const ' : '';
          lines.push(`${II}${qualifier}${valType0} ${varName} = ${resName}.value;`);
        }
        ctx.pushScope();
        if (!assignExpr) {
          const arcInner0 = _arcValueSlotInner(ctx, valType0);
          if (arcInner0) ctx.define(varName!, { ctype: valType0, varKind, isPointer: true, isArc: true, derefType: arcInner0 });
          else ctx.define(varName!, { ctype: valType0, varKind });
        }
        // #432: arm cleanup frame for the pose binding — it sits under the
        // rest block's own frame (visitBlock below pushes on top), so rest
        // bindings release first and the pose binding last (reverse C
        // declaration order), and early exits flush it via _emitFuncCleanup
        // exactly like a local's registered cleanup. Arc slots keep their
        // own _arcLocalStack path.
        if (poseRel0) ctx._blockCleanupStack.push({ list: [poseRel0], set: new Set(), scopeIdx: ctx.scopes.length - 1 });
        // #372: track the binding as live while the rest statements are
        // emitted — early exits (return/throw/break/continue) flush it via
        // _emitArcLocalReleases; popped once the block-end release below
        // makes it dead
        const _arcLive0 = !assignExpr && _arcValueSlotInner(ctx, calleeSym?._resultValueType);
        if (_arcLive0) ctx._arcLocalStack.push(varName!);
        // #444: the rest region is a proper block — its owned bindings
        // release at the arm's scope end (full visitBlock frame discipline),
        // not at the enclosing block end where they would be out of C scope.
        if (restStmts.length > 0) ctx.visitBlock({ kind: 'Block', body: restStmts } as Block, lines, depth + 1);
        if (_arcLive0) {
          // #372: block-end release — only when the block can still fall
          // through (a trailing unconditional exit already flushed the arc).
          // #394: the primary-slot death convention — X_free cascades the
          // pointee's owned resources before the release (rendered before
          // popScope so the symbol still resolves).
          if (restStmts.length === 0 || !_stmtTerminates(restStmts[restStmts.length - 1])) {
            lines.push(`${II}${_arcSlotReleaseC(ctx, varName!)};`);
          }
          ctx._arcLocalStack.pop();
        }
        if (poseRel0) {
          // #432: arm-end flush — an early exit that ran _emitFuncCleanup
          // cleared the frame's list (its entries were already emitted
          // before the exit, so no double release); a trailing terminator
          // made this position unreachable (same guard as the Arc release)
          const armEnd0 = ctx._blockCleanupStack.pop()!;
          if (restStmts.length === 0 || !_stmtTerminates(restStmts[restStmts.length - 1])) {
            for (let i = armEnd0.list.length - 1; i >= 0; i--) lines.push(`${II}${armEnd0.list[i]};`);
          }
        }
        ctx.popScope();
        p('}');
      }
      // #448: the divert — every class an outer arm covers jumps there (the
      // goto skips the Result_free below, so the slot copy is the single
      // owner). Union callees dispatch per tag inside one !ok block; classes
      // left uncovered fall through to the propagation block below.
      if (divertArms.length > 0) {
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
            // composites were screened out as uncovered above)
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
      // Upcast releases are captured first — pushing them from inside the
      // wrapper would print a stray guard line before this block's own guard.
      // #448: propagation runs when errors can still escape — no divert
      // happened (plain catchless) or uncovered classes remain after it. A
      // single leftover re-wraps from its union slot member; a strict union
      // subset would need a renumbered sub-union (not supported, fail loud
      // instead of emitting a mistyped copy); the full set keeps the old path.
      const propAll0 = divertArms.length === 0 && uncovered0.length === 0;
      if ((propAll0 || uncovered0.length > 0) && tc0) {
      if (uncovered0.length > 1 && uncovered0.length < errTypes.length) {
        throw ctx.errorCode('E415', node, { detail: `TypeError: propagating a union subset (${uncovered0.map((u) => u.cls).join(' | ')}) after a partial divert is not supported yet: repack the error or catch every class` });
      }
      const full0 = uncovered0.length === errTypes.length;
      const errExpr0 = propAll0 || full0 || errTypes.length === 1 ? `${resName}.error` : `${resName}.error._${uncovered0[0].idx}`;
      const subSym0 = propAll0 || full0 ? calleeSym : ({ ...calleeSym, _resultErrTypes: [uncovered0[0].cls] } as typeof calleeSym);
      const rels0: string[] = [];
      const wrapped0 = ctx._wrapErrForCaller(tc0, errExpr0, subSym0, (s) => rels0.push(s));
      p(`if (!${resName}.ok) {`);
      for (const r of rels0) p(`    ${r}`);
      ctx._emitFuncCleanup(lines, I + '    ');
      if (ctx._usesGotoCleanup) {
        p(`    _result = (${tc0.resultType}){.ok = false, .error = ${wrapped0}};`);
        p(`    goto cleanup;`);
      } else {
        p(`    return (${tc0.resultType}){.ok = false, .error = ${wrapped0}};`);
      }
      p(`}`);
      }
      if (freeFn) p(`${freeFn}(&${resName});`);
      const rel0 = !isResultVoid && isVoidCall && calleeSym?._resultValueType
        ? droppedValueRelease(ctx, calleeSym._resultValueType, `${resName}.value`)
        : null;
      if (rel0) p(`if (${resName}.ok) { ${rel0} }`);
      return;
    }

    // Live-slot registration: while the arms below are emitted, this Result
    // owns an error nobody has transferred yet. Early exits out of a catch
    // arm (break/continue/return/throw-new) release it via
    // _emitLiveSlotFrees; a rethrow (`throw e`) deliberately skips the free —
    // ownership moves into the propagated error (#354)
    if (freeFn) ctx._resultSlotStack.push({
      res: resName,
      freeFn,
      catchParams: catches.map((c) => c.param).filter((pn): pn is string => !!pn),
    });

    if (isVoidCall || isResultVoid) {
      // Void pose: rest stmts after the call run on the happy path only —
      // full if/else form (#444: they used to be silently dropped, leaving
      // "if (!ok) catch" as the whole emission)
      const restStmts = tryStmts.slice(callIdx + 1);
      if (restStmts.length === 0) {
        // Simple: if (!ok) { catch }
        p(`if (!${resName}.ok) {`);
        ctx._emitCatchBodies(catches, resName, calleeSym, lines, depth + 1);
        p('}');
      } else {
        p(`if (${resName}.ok) {`);
        // #444: proper block — owned rest bindings release inside the arm
        ctx.visitBlock({ kind: 'Block', body: restStmts } as Block, lines, depth + 1);
        p(`} else {`);
        ctx._emitCatchBodies(catches, resName, calleeSym, lines, depth + 1);
        p('}');
      }
    } else {
      // Non-void: value is used; check if there are subsequent statements
      const restStmts = tryStmts.slice(callIdx + 1);
      if (restStmts.length === 0 && !assignExpr) {
        // No rest stmts: if (!ok) { catch }
        p(`if (!${resName}.ok) {`);
        ctx._emitCatchBodies(catches, resName, calleeSym, lines, depth + 1);
        p('}');
      } else {
        // Rest stmts: if (ok) { var = value; rest... } else { catch }
        // For assignments the full form is mandatory even without rest
        // stmts: the slot may be read after the try, so the move must
        // happen on the happy path
        p(`if (${resName}.ok) {`);
        const valType = calleeSym?._resultValueType ?? 'int32_t';
        // Arc value slot (#370): a bare `T *` class pointer carries the single
        // reference — bind it mutable (no const; release mutates the count),
        // route members through ->, and release before the block closes
        const arcInner = assignExpr ? null : _arcValueSlotInner(ctx, valType);
        // #432: the pose binding owns the moved value arm — Result_free only
        // frees the error arm by design, so the binding registers a
        // scope-exit release like any owned local (arm frame below); an
        // owned binding also drops the C const qualifier (its release
        // mutates the slot, same rule as a plain VarDecl)
        const poseRel = (!assignExpr && !arcInner)
          ? (droppedValueRelease(ctx, valType, varName!)?.replace(/;$/, '') ?? null)
          : null;
        if (assignExpr) {
          // Move into the existing slot: release the old owned string, then
          // transfer ownership of the Result's value arm (Result_free never
          // frees it, so the slot becomes the single owner)
          if (ctx.inferType(assignExpr.left) === 'String') {
            lines.push(`${II}tsc_string_release(${varName});`);
          }
          lines.push(`${II}${varName} = ${resName}.value;`);
        } else if (arcInner) {
          lines.push(`${II}${valType} ${varName} = ${resName}.value;`);
        } else {
          const qualifier = (varKind === 'const' && !poseRel) ? 'const ' : '';
          lines.push(`${II}${qualifier}${valType} ${varName} = ${resName}.value;`);
        }
        ctx.pushScope();
        if (!assignExpr) {
          if (arcInner) ctx.define(varName!, { ctype: valType, varKind, isPointer: true, isArc: true, derefType: arcInner });
          else ctx.define(varName!, { ctype: valType, varKind });
        }
        // #432: arm cleanup frame for the pose binding — under the rest
        // block's own frame (rest bindings release first, the pose binding
        // last); early exits flush it via _emitFuncCleanup like a local's.
        // Arc slots keep their own _arcLocalStack path.
        if (poseRel) ctx._blockCleanupStack.push({ list: [poseRel], set: new Set(), scopeIdx: ctx.scopes.length - 1 });
        // #372: same live-tracking as the no-catch pose above — early exits
        // inside the happy block must release before leaving
        if (arcInner) ctx._arcLocalStack.push(varName!);
        // #444: the rest region is a proper block (arm-scoped releases —
        // same rationale as the no-catch pose above)
        if (restStmts.length > 0) ctx.visitBlock({ kind: 'Block', body: restStmts } as Block, lines, depth + 1);
        if (arcInner) {
          // #372: block-end release — only when the block can still fall
          // through (a trailing unconditional exit already flushed the arc).
          // #394: same primary-slot death convention as the no-catch pose
          // above (rendered before popScope so the symbol still resolves).
          if (restStmts.length === 0 || !_stmtTerminates(restStmts[restStmts.length - 1])) {
            lines.push(`${II}${_arcSlotReleaseC(ctx, varName!)};`);
          }
          ctx._arcLocalStack.pop();
        }
        if (poseRel) {
          // #432: arm-end flush — an early exit that ran _emitFuncCleanup
          // cleared the frame's list (entries already emitted before the
          // exit, no double release); a trailing terminator made this
          // position unreachable (same guard as the Arc release)
          const armEnd = ctx._blockCleanupStack.pop()!;
          if (restStmts.length === 0 || !_stmtTerminates(restStmts[restStmts.length - 1])) {
            for (let i = armEnd.list.length - 1; i >= 0; i--) lines.push(`${II}${armEnd.list[i]};`);
          }
        }
        ctx.popScope();
        p('} else {');
        ctx._emitCatchBodies(catches, resName, calleeSym, lines, depth + 1);
        p('}');
      }
    }

    // Release the caught/ignored error payload once the arms are done (and
    // take the slot out of the live set: any exit past this point has either
    // consumed the error or moved its ownership)
    if (freeFn) {
      p(`${freeFn}(&${resName});`);
      ctx._resultSlotStack.pop();
    }

    // Happy-path value dropped by the statement pose: nobody moved the value
    // arm, so the slot was its only owner — release it (#354)
    const rel = !isResultVoid && isVoidCall && calleeSym?._resultValueType
      ? droppedValueRelease(ctx, calleeSym._resultValueType, `${resName}.value`)
      : null;
    if (rel) p(`if (${resName}.ok) { ${rel} }`);

    // Finally block (always emitted, never inside if)
    if (node.finally) {
      ctx._inFinallyBlock = true;
      ctx.visitBlock(node.finally, lines, depth);
      ctx._inFinallyBlock = false;
    }
}

// Owned-value release expression for a dropped Result value arm (scope-exit
// #354): String/Array/class values own heap, primitives own nothing. Used
// when the statement pose discards the value — Result_free only handles the
// error arm by design.
export function droppedValueRelease(ctx: CodeGenContext, ctype: string, cExpr: string): string | null {
  if (ctype === 'String') return `tsc_string_release(${cExpr});`;
  // Arc value slot (#370): a bare class pointer in a value slot is a single
  // Arc reference nobody moved — release it. #394: X_free cascades the
  // pointee's owned resources first (primary-slot death convention).
  const dvArcInner = _arcValueSlotInner(ctx, ctype);
  if (dvArcInner) {
    ctx._ensureClassFree(dvArcInner);
    const dvFree = ctx.classes.get(dvArcInner)?._classFreeFn;
    return dvFree ? `${dvFree}(${cExpr}); tsc_arc_release(${cExpr});` : `tsc_arc_release(${cExpr});`;
  }
  const m = /^Array_(\w+)$/.exec(ctype);
  if (m) return `tsc_array_free_${m[1]}(&${cExpr});`;
  if (ctx.classes.has(ctype)) {
    ctx._ensureClassFree(ctype);
    if (ctx.classes.get(ctype)?._classFreeFn) return `${ctype}_free(&${cExpr});`;
  }
  return null;
}

export function _emitCatchBodies(ctx: CodeGenContext, catches: CatchClause[], resName: string, calleeSym: SymbolInfo | null, lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const II = ' '.repeat(ctx.indent * (depth + 1));
    const isUnion = (calleeSym?._resultErrTypes?.length ?? 0) > 1;
    // Normalized callee error classes (Error → TscError, {name} unwrapped) —
    // the union's _N field order follows this list, so arm indices must come
    // from indexOf on it, never from catch-clause position (#355).
    const calleeErrs = (calleeSym?._resultErrTypes ?? []).map(_errTypeName).filter(Boolean);

    // Throws-contract check (#355): every catch clause must name a class the
    // try actually throws — an unknown class used to emit a bind into an
    // undeclared (or mistyped) C variable silently. #356 p2: `catch (e:
    // Error)` is inheritance-aware — it matches any throws class the callee
    // throws (every one embeds TscError as `_base`); the payload binds as a
    // borrow of the `_base` slice.
    const validateCatchClass = (c: CatchClause, errClassRaw: string): string => {
        const errClass = errClassRaw === 'Error' ? 'TscError' : errClassRaw;
        if (errClass !== 'void' && errClass !== 'TscError' && calleeErrs.length > 0 && !calleeErrs.includes(errClass)) {
            throw ctx.errorCode('E415', c, { detail: `TypeError: catch clause type '${errClassRaw}' does not match the error thrown here (throws ${calleeErrs.join(' | ')})` });
        }
        return errClass;
    };
    // #356 p2: a `catch (e: Error)` arm binds the TscError `_base` slice of
    // whichever class the callee actually threw — the ternary picks the arm
    // payload by tag for union callees (single-class callees have no tag).
    const baseBindExpr = (): string => {
        if (!isUnion) return `${resName}.error._base`;
        const errs = calleeErrs;
        const arm = (i: number) => `${resName}.error._${i}${errs[i] === 'TscError' ? '' : '._base'}`;
        return errs.slice(0, -1)
            .map((e: string, i: number) => `${resName}.error.tag == _Err_${e} ? ${arm(i)} : `)
            .join('') + arm(errs.length - 1);
    };

    if (catches.length === 0) return;

    if (catches.length === 1) {
      const c = catches[0];
      // Union catch clause: catch (e: ErrA | ErrB) — bind `e` to the shared
      // TscError base. Every error class embeds it as the leading `_base`
      // member (a bare `throws Error` arm IS the base), so common fields
      // (message, code) read uniformly — TS union semantics: only members
      // common to every arm are reachable; class-specific fields need
      // separate catch clauses (tag dispatch below). The bound `e` is a
      // borrow: the Result keeps ownership, Result_free releases it.
      const isUnionCatch = c.typeAnn?.kind === 'TypeUnion';
      if (isUnionCatch) {
        const errTypes = calleeSym?._resultErrTypes ?? [];
        const paramUsed = c.param ? JSON.stringify(c.body).includes(`"name":"${c.param}"`) : false;
        if (paramUsed && errTypes.length > 0) {
          const arm = (i: number) =>
            `${resName}.error${errTypes.length > 1 ? `._${i}` : ''}${errTypes[i] === 'TscError' ? '' : '._base'}`;
          let bindExpr: string;
          if (errTypes.length === 1) {
            bindExpr = arm(0);
          } else {
            // Ternary chain over the tag; the last arm is the default
            bindExpr = errTypes.slice(0, -1)
              .map((err: string, i: number) => `${resName}.error.tag == _Err_${err} ? ${arm(i)} : `)
              .join('') + arm(errTypes.length - 1);
          }
          lines.push(`${I}TscError ${c.param} = ${bindExpr};`);
        }
        ctx.pushScope();
        if (paramUsed && errTypes.length > 0) ctx.define(c.param!, { ctype: 'TscError', _catchBorrow: true });
        ctx.visitBlock(c.body, lines, depth);
        ctx.popScope();
      } else {
        const errClassRaw = (c.typeAnn?.kind === 'TypeRef' ? c.typeAnn.name : null) ?? 'void';
        const errClass = validateCatchClass(c, errClassRaw);
        // #356 p2: `catch (e: Error)` binds the `_base` slice of whatever the
        // callee threw (no-op when Error itself is in the throws list).
        const isBaseArm = errClass === 'TscError' && calleeErrs.length > 0 && !calleeErrs.includes('TscError');
        const errExpr = isBaseArm ? baseBindExpr()
          : isUnion
            ? `${resName}.error._${calleeErrs.indexOf(errClass)}`
            : `${resName}.error`;
        const bodyStr = JSON.stringify(c.body);
        const paramUsed = bodyStr.includes(`"name":"${c.param}"`);
        if (paramUsed) {
          lines.push(`${I}${errClass} ${c.param} = ${errExpr};`);
        } else {
          lines.push(`${I}(void)${errExpr};`);
        }
        ctx.pushScope();
        ctx.define(c.param!, { ctype: errClass, _catchBorrow: true });
        ctx.visitBlock(c.body, lines, depth);
        ctx.popScope();
      }
    } else {
      // Multiple catch clauses → union tag dispatch (if/else if chain).
      // #356 p2: a `catch (e: Error)` arm is the base-class fallback — it
      // binds the `_base` slice and closes the chain as a plain `else`; any
      // clause after it is dead per TS catch ordering and is skipped.
      let deadAfterBase = false;
      for (let i = 0; i < catches.length; i++) {
        const c = catches[i];
        const errClassRaw = (c.typeAnn?.kind === 'TypeRef' ? c.typeAnn.name : null) ?? 'void';
        const errClass = validateCatchClass(c, errClassRaw);
        const isBaseArm = errClass === 'TscError' && calleeErrs.length > 0 && !calleeErrs.includes('TscError');
        if (deadAfterBase) continue; // unreachable after the base-class arm
        if (isBaseArm) deadAfterBase = true;
        // Arm payload index = position of the class in the throws union, NOT
        // the catch-clause position: a reversed catch order used to bind
        // `error._0` as ErrB — invalid C ("invalid initializer") (#355).
        const armIdx = calleeErrs.length > 0 ? calleeErrs.indexOf(errClass) : i;
        if (i === 0) {
          lines.push(`${I}if (${isBaseArm ? '1' : `${resName}.error.tag == _Err_${errClass}`}) {`);
        } else if (isBaseArm) {
          lines.push(`${I}} else {`);
        } else {
          lines.push(`${I}} else if (${resName}.error.tag == _Err_${errClass}) {`);
        }
        const errExpr = isBaseArm ? baseBindExpr() : (isUnion ? `${resName}.error._${armIdx}` : `${resName}.error`);
        const bodyStr = JSON.stringify(c.body);
        const paramUsed = bodyStr.includes(`"name":"${c.param}"`);
        if (paramUsed) {
          lines.push(`${II}${errClass} ${c.param} = ${errExpr};`);
        } else {
          lines.push(`${II}(void)${errExpr};`);
        }
        ctx.pushScope();
        ctx.define(c.param!, { ctype: errClass, _catchBorrow: true });
        ctx.visitBlock(c.body, lines, depth + 1);
        ctx.popScope();
      }
      lines.push(`${I}}`);
    }
}

  // -----------------------------------------------------------------------
  // Propagate/NonNull VarDecl: const x = throwsFunc()?  or  !
  // -----------------------------------------------------------------------
export function emitPropagateVarDecl(ctx: CodeGenContext, node: VarDecl, lines: string[], depth: number) {
    const { varKind, name, typeAnn, init } = node;
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);

    const isProp = init?.kind === 'Propagate';
    const innerExpr = (init?.kind === 'Propagate' || init?.kind === 'NonNull') ? init.expr : undefined;

    // Get callee symbol
    const callee = innerExpr?.kind === 'Call' ? innerExpr.callee : undefined;
    const calleeSym = (callee?.kind === 'Ident') ? ctx.lookup(callee.name) : null;

    if (!calleeSym?._isThrowsFunc) {
      if (isProp) {
        const calleeName = callee?.kind === 'Ident' ? callee.name : '?';
        throw ctx.errorCode('E415', null, { detail: `TypeError: Cannot use '?' on '${calleeName}()': function does not throw` });
      }
      // NonNull on non-throws: just emit normally
      const c = ctx.exprToC(innerExpr!, lines, depth);
      const ctype = typeAnn ? ctx.resolveType(typeAnn) : ctx.inferType(innerExpr!);
      const qualifier = (varKind === 'const' && ctype !== 'String') ? 'const ' : '';
      p(`${qualifier}${ctype} ${name} = ${c};`);
      ctx.define(name, { ctype, varKind });
      return;
    }

    // Throws function: emit Result-based propagation
    const resultType = calleeSym._resultType;
    const resName = `_res_${ctx.tempCount++}`;
    const callC = ctx.exprToC(innerExpr!, lines, depth);
    p(`${resultType} ${resName} = ${callC};`);

    if (ctx._throwsCtx) {
        // Capture the upcast releases first — the emit callback fires while
        // the wrapper expression is built, so pushing straight would land
        // them before the guard line below (happy-path UB).
        const rels: string[] = [];
        const _wrappedErr = ctx._wrapErrForCaller(ctx._throwsCtx, `${resName}.error`, calleeSym, (s) => rels.push(s));
        if (ctx._usesGotoCleanup) {
        // #372: a live extraction Arc from an enclosing happy block must be
        // released on the propagate path — force the block form for it too
        const _hasBlock = ctx._hasPendingCleanups() || ctx._arcLocalStack.length > 0 || rels.length > 0;
        if (_hasBlock) {
            p(`if (!${resName}.ok) {`);
            for (const r of rels) p(`    ${r}`);
            ctx._emitArcLocalReleases(lines, I + ' '.repeat(ctx.indent));
            ctx._emitFuncCleanup(lines, I + ' '.repeat(ctx.indent));
            p(`    _result = (${ctx._throwsCtx.resultType}){.ok = false, .error = ${_wrappedErr}};`);
            p(`    goto cleanup;`);
            p(`}`);
        } else {
            p(`if (!${resName}.ok) { _result = (${ctx._throwsCtx.resultType}){.ok = false, .error = ${_wrappedErr}}; goto cleanup; }`);
        }
      } else if (ctx._hasPendingCleanups() || ctx._arcLocalStack.length > 0 || rels.length > 0) {
        p(`if (!${resName}.ok) {`);
        for (const r of rels) p(`    ${r}`);
        ctx._emitArcLocalReleases(lines, I + ' '.repeat(ctx.indent));
        ctx._emitFuncCleanup(lines, I + ' '.repeat(ctx.indent));
        p(`    return (${ctx._throwsCtx.resultType}){.ok = false, .error = ${_wrappedErr}};`);
        p(`}`);
      } else {
        p(`if (!${resName}.ok) { return (${ctx._throwsCtx.resultType}){.ok = false, .error = ${_wrappedErr}}; }`);
      }
    } else {
      if (isProp) {
        const fnName = ctx.currentFuncName ?? '<function>';
        throw ctx.errorCode('E415', null, { detail: `TypeError: Cannot use '?' in '${fnName}': function does not declare 'throws'` });
      }
      p(`if (!${resName}.ok) { tsc_panic("E409", ${ctx._panicMsgExpr(resName, calleeSym._resultErrTypes)}); }`);
    }

    // Bind the value
    const valueType = calleeSym._resultValueType ?? 'int32_t';
    // Arc value slot (#370): the single reference moves into the binding —
    // mutable pointer (member access routes through ->) released by the
    // enclosing block's cleanup
    const arcInner = _arcValueSlotInner(ctx, valueType);
    if (arcInner) {
        p(`${valueType} ${name} = ${resName}.value;`);
        ctx.define(name, { ctype: valueType, varKind, isPointer: true, isArc: true, derefType: arcInner });
        ctx._registerCleanup(`tsc_arc_release(${name})`);
    } else {
        const qualifier = (varKind === 'const' && valueType !== 'String') ? 'const ' : '';
        p(`${qualifier}${valueType} ${name} = ${resName}.value;`);
        ctx.define(name, { ctype: valueType, varKind });
    }
}

  // Generate field binding declarations for patterns that destructure (MatchClass, MatchObjLit)
  // Returns array of C declaration strings, or empty array if no bindings needed
export function _matchPatternBindings(ctx: CodeGenContext, pattern: MatchPattern, discC: string, discType: string) {
    if (pattern.kind === 'MatchClass') {
      const fields = pattern.fields ?? [];
      if (fields.length === 0) return [];
      const className = pattern.className;
      const ifaceDef = ctx.interfaces?.get(discType) ?? null;
      const classDef = ctx.classes.get(className);
      return fields.map((f: string) => {
        const fieldDef = classDef?.fields?.find((fd: { name: string }) => fd.name === f);
        const ctype = fieldDef?.ctype ?? (fieldDef?.typeAnn ? ctx.resolveType(fieldDef.typeAnn) : 'int32_t');
        const access = ifaceDef
          ? `((${className}*)${discC}.self)->${f}`
          : `${discC}.${f}`;
        ctx.define(f, { ctype, varKind: 'const' });
        return `${ctype} ${f} = ${access};`;
      });
    }
    if (pattern.kind === 'MatchObjLit') {
      const fields = pattern.fields ?? [];
      if (fields.length === 0) return [];
      const structDef = ctx.classes.get(discType);
      return fields.map((f: string) => {
        const fieldDef = structDef?.fields?.find((fd: { name: string }) => fd.name === f);
        const ctype = fieldDef?.ctype ?? (fieldDef?.typeAnn ? ctx.resolveType(fieldDef.typeAnn) : 'int32_t');
        const access = `${discC}.${f}`;
        ctx.define(f, { ctype, varKind: 'const' });
        return `${ctype} ${f} = ${access};`;
      });
    }
    return [];
}

  // Generate a C condition expression for a match pattern
export function _matchPatternCond(ctx: CodeGenContext, pattern: MatchPattern, discC: string, discType: string | null, enumDef: ClassMeta | undefined): string | null {
    switch (pattern.kind) {
      case 'MatchWild': return null; // becomes else
      case 'MatchNull': return `!${discC}.has_value`;
      case 'MatchLit': {
        if (pattern.litType === 'string') return `tsc_string_eq(${discC}, STR_LIT("${escapeCString(pattern.value)}"))`;
        if (pattern.litType === 'bool') return pattern.value === 'true' ? discC : `!${discC}`;
        return `${discC} == ${pattern.value}`;
      }
      case 'MatchRange': return `${discC} >= ${pattern.lo} && ${discC} < ${pattern.hi}`;
      case 'MatchEnum': {
        const _enumDef = ctx.classes.get(pattern.enumName);
        const _enumCname = _enumDef?._cname ?? pattern.enumName;
        return `${discC} == ${_enumCname}_${pattern.caseName}`;
      }
      case 'MatchIdent': {
        // Bare identifier: check if it's a known enum value or treat as wildcard
        if (enumDef) {
          const allValues = enumDef.values?.map((v: string | { name: string }) => typeof v === 'string' ? v : v.name) ?? [];
          if (allValues.includes(pattern.name)) return `${discC} == ${discType}_${pattern.name}`;
        }
        return null; // treat as wildcard
      }
      case 'MatchOr': {
        const parts = pattern.patterns.map((p: MatchPattern) => _matchPatternCond(ctx, p, discC, discType, enumDef)).filter(Boolean);
        return parts.join(' || ');
      }
      case 'MatchClass': {
        // Class pattern: check vtable for interface fat pointers
        const ifaceDef = discType ? (ctx.interfaces?.get(discType) ?? null) : null;
        if (ifaceDef) {
          // Interface fat pointer: discC.vtable == &ClassName_InterfaceName_vtable
          return `${discC}.vtable == &${pattern.className}_${discType}_vtable`;
        }
        // Concrete type: compile-time check only — always true (just bind fields)
        return null; // treat as wildcard (fields still extracted by _matchPatternBindings)
      }
      case 'MatchObjLit': {
        // Object literal pattern: check discriminator fields
        if (pattern.discriminators.length === 0) return null;
        const conds = pattern.discriminators.map((d: { key: string; value: string; litType: string }) => {
          if (d.litType === 'string') return `tsc_string_eq(${discC}.${d.key}, STR_LIT("${escapeCString(d.value)}"))`;
          return `${discC}.${d.key} == ${d.value}`;
        });
        return conds.join(' && ');
      }
      case 'MatchTuple': {
        // Check each non-wildcard element against the corresponding tuple field
        const conds: string[] = [];
        for (let i = 0; i < pattern.elements.length; i++) {
          const el = pattern.elements[i];
          if (el.kind === 'MatchWild') continue;
          const fieldC = `${discC}._${i}`;
          const cond = ctx._matchPatternCond(el, fieldC, null, undefined);
          if (cond) conds.push(cond);
        }
        return conds.length > 0 ? conds.join(' && ') : '1';
      }
      default: throw ctx.errorCode('E417', pattern as MatchPattern, { detail: `internal: unhandled match pattern kind '${(pattern as MatchPattern).kind}'` });
    }
}

  // ── select({key: ch.receive(), ...}) → _SelectResult_N struct + tryReceive chain ──
export function emitSelectVarDecl(ctx: CodeGenContext, node: VarDecl, lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const { name, varKind, init } = node;
    const objArg = init?.kind === 'Call' ? init.args?.[0]?.expr : undefined;
    const props = objArg?.kind === 'ObjLit' ? objArg.props ?? [] : [];

    const selIdx = ctx._selectCount ?? 0;
    ctx._selectCount = selIdx + 1;
    const structName = `_SelectResult_${selIdx}`;
    const doneLabel = `_sel${selIdx}_done`;

    // Determine field types from channel receive() calls
    const fields: { key: string; ident: string; ctype: string; valExpr: Expression }[] = [];
    for (const prop of props) {
      const key = prop.key;
      // prop.value is ch.receive() call; infer channel element type from ch variable
      const val = prop.value;
      let ident = 'i32';
      if (val?.kind === 'Call' && val.callee?.kind === 'Member' && val.callee.prop === 'receive') {
        const chObj = val.callee.object;
        const chSym = chObj?.kind === 'Ident' ? ctx.lookup(chObj.name) : null;
        const m = chSym?.ctype?.match(/^Channel_(\w+)$/);
        if (m) ident = m[1];
      }
      const ctype = ctx.resolveType({ kind: 'TypeRef', name: ident } as unknown as TypeAnn) ?? 'int32_t';
      fields.push({ key: typeof key === 'string' ? key : '', ident, ctype, valExpr: val as Expression });
    }

    // Emit typedef
    const fieldDecls = [`int32_t _arm`, ...fields.map((f: { ctype: string; key: string }) => `${f.ctype} ${f.key}`)].join('; ');
    ctx.addTop(`typedef struct { ${fieldDecls}; } ${structName};`);

    // Register struct type so inferType works for field access
    ctx.classes.set(structName, {
      fields: [
        { name: '_arm', ctype: 'int32_t' },
        ...fields.map((f: { key: string; ctype: string }) => ({ name: f.key, ctype: f.ctype })),
      ],
    });

    // Emit declaration + initialization
    const zeroInits = ['-1', ...fields.map(() => '0')].join(', ');
    lines.push(`${I}${structName} ${name} = {${zeroInits}};`);

    // Emit tryReceive chain (if-else, first ready wins)
    for (let i = 0; i < fields.length; i++) {
      const { key, ident, valExpr } = fields[i];
      const chObj = valExpr?.kind === 'Call' && valExpr.callee?.kind === 'Member' ? valExpr.callee.object : undefined;
      const chC = ctx.exprToC(chObj!, lines, depth);
      const optType = `opt_${ident}`;
      // Ensure opt_T typedef
      ctx._ensureOptStruct?.(optType, fields[i].ctype);
      const selVar = `_sel_${key}`;
      if (i === 0) {
        lines.push(`${I}{ ${optType} ${selVar} = tsc_channel_try_receive_${ident}(${chC}._inner); if (${selVar}.has_value) { ${name}.${key} = ${selVar}.value; ${name}._arm = ${i}; } }`);
      } else {
        lines.push(`${I}if (${name}._arm < 0) { ${optType} ${selVar} = tsc_channel_try_receive_${ident}(${chC}._inner); if (${selVar}.has_value) { ${name}.${key} = ${selVar}.value; ${name}._arm = ${i}; } }`);
      }
    }

    // Register the result variable in scope
    ctx.define(name, { ctype: structName, varKind });
}

