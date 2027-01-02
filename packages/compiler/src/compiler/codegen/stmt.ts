// stmt.ts
import type { Stmt, Block, VarDeclItem } from '@tsclang/ast';
import type { CodeGenContext, PoolVar } from '../codegen.js';
import { scanVarHoist } from './misc/var-hoist.js';

export function visitBlock(ctx: CodeGenContext, block: Block, lines: string[], depth: number) {
    // The loop's own body block keeps feeding the loop's break/continue
    // cleanup frame; any nested block (if/catch/match arm) suspends that
    // interception — its owned locals are released at its scope end, which
    // always executes, so they must stay block-scoped (releasing them at
    // the end of the loop iteration would reference out-of-scope names).
    const _isLoopBody = ctx._inLoopBodyVisit;
    ctx._inLoopBodyVisit = false;
    const _savedLoopCleanups = ctx._loopBodyCleanups;
    if (!_isLoopBody) ctx._loopBodyCleanups = null;
    ctx.pushScope();
    ctx._blockCleanupStack.push({ list: [], set: new Set(), scopeIdx: ctx.scopes.length - 1 });
    // #355 follow-up: emitFuncBody parks class-param releases here — after the
    // body frame exists but before any statement — so `_registerCleanup` routes
    // them exactly like a local's (scope end, returns, goto cleanup label,
    // suppress-on-return-move). The buffer is fn-scoped: nested blocks see null.
    if (ctx._pendingParamCleanups) {
      for (const c of ctx._pendingParamCleanups) ctx._registerCleanup(c);
      ctx._pendingParamCleanups = null;
    }
    const blockPoolVars: PoolVar[] = [];
    const blockHeapVars: PoolVar[] = [];
    const prevPoolVars = ctx._currentBlockPoolVars;
    const prevHeapVars = ctx._currentBlockHeapVars;
    ctx._currentBlockPoolVars = blockPoolVars;
    ctx._currentBlockHeapVars = blockHeapVars;
    if (!ctx._poolVarStack) ctx._poolVarStack = [];
    if (!ctx._heapVarStack) ctx._heapVarStack = [];
    ctx._poolVarStack.push(blockPoolVars);
    ctx._heapVarStack.push(blockHeapVars);
    const _heapMovedSnapshot = ctx._snapshotHeapMoved();
    // #295 v2b: nested named functions — hoisted closure bindings + shared-cell
    // env emitted at scope entry; fn bodies build deferred (cleanup isolation).
    // #298 s3: the block's pre-scan also marks literal-backed arrays that
    // receive `push` in this subtree — their declarations heap-copy elements.
    ctx._litHeapifyStack.push(new Set());
    // #471: fn body hoist hook — visitFnBody marked this exact block as the
    // scan target (identity check: nested if/loop blocks never match). Scan
    // the body for `var` declarations that need TS hoisting, emit their
    // zero-init pre-declarations before any statement, and define the
    // symbols so every use resolves to the hoisted cell. The stmt-level
    // var-decl interception then demotes the source declarations to plain
    // assignments in source order.
    if (ctx._fnBodyScanTarget === block) {
        ctx._fnBodyScanTarget = null;
        const _hoisted = scanVarHoist(ctx, block.body ?? []);
        ctx._varHoistPreDecls = _hoisted;
        // Same indentation the block's own statements get (fn bodies are
        // visited at depth 0 and post-indented by the fn assembly consumer;
        // ISR bodies run at depth 1 and carry the indent here).
        const _hI = ' '.repeat(ctx.indent * depth);
        for (const [_hname, _hct] of _hoisted) {
            lines.push(`${_hI}${_hct} ${_hname} = 0;`);
            ctx.define(_hname, { ctype: _hct, varKind: 'var', _hoistedVar: true });
        }
    }
    const _nestedFnBodies = ctx._preScanNestedFns(block, lines, depth);
    for (const s of block.body) visitStmt(ctx, s, lines, depth);
    ctx._litHeapifyStack.pop();
    ctx._restoreHeapMoved(_heapMovedSnapshot);
    const I = ' '.repeat(ctx.indent * depth);
    for (let i = blockPoolVars.length - 1; i >= 0; i--) {
      const { name, className } = blockPoolVars[i];
      const sym = ctx.scopes.length > 0 ? ctx.lookup(name) : null;
      if (sym?._moved) continue;
      const cls = ctx.classes.get(className);
      if (cls?._isPool) {
        ctx._ensurePoolDrop(className);
        lines.push(`${I}${cls._poolDropFn}(${name});`);
      }
    }
    for (let i = blockHeapVars.length - 1; i >= 0; i--) {
      const entry = blockHeapVars[i];
      const { name, className } = entry;
      // #359 p2: field entry ("a->next") — freed BEFORE the owner entry
      // (reverse registration order = drop glue), guarded per hop, and
      // suppressed when the owner moved out (return/move escape).
      // #392: when the owner is a @heap class its X_free now cascades
      // nullable-class fields — a separate field free would double-free the
      // block, so the owner entry below releases the whole chain. Field
      // entries exist only for @heap owner chains (see _heapMemberPath).
      if (entry.ownerSym) {
        if (entry.ownerSym._moved || entry.entryMoved) continue;
        const ownerBase = entry.ownerSym.ctype?.endsWith(' *')
          ? entry.ownerSym.ctype.slice(0, -2) : entry.ownerSym.ctype;
        if (ctx.classes.get(ownerBase ?? '')?._isHeap) continue;
        const cls = ctx.classes.get(className);
        if (cls?._isHeap) {
          const _drop = ctx._heapDeathDrop(className, name);
          if (_drop) lines.push(`${I}if (${ctx._heapFieldGuard(name)}) { ${_drop}; }`);
          entry.entryMoved = true;
        }
        continue;
      }
      const sym = ctx.scopes.length > 0 ? ctx.lookup(name) : null;
      if (sym?._moved) continue;
      const cls = ctx.classes.get(className);
      if (cls?._isHeap) {
        const _drop = ctx._heapDeathDrop(className, name);
        if (_drop) lines.push(`${I}if (${name} != NULL) { ${_drop}; }`);
        if (sym) sym._moved = true;
      }
    }
    const blockCleanup = ctx._blockCleanupStack.pop();
    for (let i = blockCleanup!.list.length - 1; i >= 0; i--) {
      lines.push(`${I}${blockCleanup!.list[i]};`);
    }
    ctx._currentBlockPoolVars = prevPoolVars;
    ctx._currentBlockHeapVars = prevHeapVars;
    ctx._poolVarStack.pop();
    ctx._heapVarStack.pop();
    ctx.popScope();
    if (!_isLoopBody) ctx._loopBodyCleanups = _savedLoopCleanups;
    // #295 v2b: nested-fn bodies build after this block's frames are gone so
    // their Returns can't flush (and consume) the enclosing block's cleanups.
    if (_nestedFnBodies) _nestedFnBodies();
}

export function visitStmtInMain(ctx: CodeGenContext, node: Stmt) {
    const lines: string[] = [];
    if (ctx._debugLines && node?.line) {
      ctx.mainStmts.push(`#line ${node.line} "${ctx.filename}"`);
    }
    visitStmt(ctx, node, lines, 0);
    for (const l of lines) ctx.mainStmts.push(l);
}

export function visitStmt(ctx: CodeGenContext, node: Stmt, lines: string[], depth: number) {
    ctx._currentNode = node;
    if (!node) return;
    // A non-block loop body (`for (...) if (c) foo();`) never reaches
    // visitBlock: clear the loop-body mark so nested blocks of that single
    // statement are not mistaken for the loop's own body
    ctx._inLoopBodyVisit = false;
    // #298 s3: closure hoists memoize per statement — the double evaluation
    // they guard against (push call line vs element) happens inside a single
    // statement visit, while generic re-emission of the SAME nodes must start
    // from a clean slate.
    ctx._closureMemo = new WeakMap();

    switch (node.kind) {
      case 'VarDecl': ctx._visitVarDecl(node, lines, depth); break;
      case 'VarDecls': node.decls.forEach((d: VarDeclItem) => {
        if (d.kind === 'VarDestructObj' || d.kind === 'VarDestructArr') ctx._visitVarDestruct(d, lines, depth);
        else ctx._visitVarDecl(d, lines, depth);
      }); break;
      case 'VarDestructObj':
      case 'VarDestructArr': ctx._visitVarDestruct(node, lines, depth); break;
      case 'ExprStmt':
      case 'Return':
      case 'If':
      case 'Block':
      case 'For':
      case 'ForOf':
      case 'ForIn':
      case 'While':
      case 'DoWhile':
      case 'Break':
      case 'Continue':
      case 'Labeled':
      case 'Throw':
      case 'TryCatch':
      case 'Switch':
      case 'Native':
      case 'Unsafe':
      case 'Spawn':
      case 'Noop':
        ctx._visitControlFlow(node, lines, depth); break;
      case 'FuncDecl':
        // Nested named function — fully emitted by the block pre-scan (#295 v2b).
        break;
      default:
        throw ctx.errorCode('E417', node, { detail: `internal: unhandled statement kind '${node.kind}'` });
    }
}

export function visitStmtOrBlock(ctx: CodeGenContext, node: Stmt, lines: string[], depth: number) {
    if (node.kind === 'Block') visitBlock(ctx, node, lines, depth);
    else visitStmt(ctx, node, lines, depth);
}
