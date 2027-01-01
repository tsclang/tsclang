import type { TypeAnn, TypeRef, Await, Argument, Expression } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { _promiseCtorInfo } from '../misc/emit-helpers.js';

export interface AwaitInfo {
  kind: string;
  stateType?: string;
  pollFn?: string;
  initFn?: string;
  resultCType?: string | null;
  // When the raw _result field is not the final value (readLine: _result is
  // the String, the user-facing type is opt_String with the _eof flag folded
  // in) — this runtime fn converts &awaitable → resultCType.
  takeFn?: string;
  args?: Argument[];
  rawArgs?: string[];
  isResult?: boolean;
  name?: string;
  items?: { expr: Expression; spread?: boolean }[];
  // #382 Ф4: an async method call's receiver — the C expression for the
  // object pointer written into the callee frame's _this field before the
  // args (a method may have no args, the receiver is always copied).
  thisC?: string;
  // #398 Ш3: for an await of a stored promise (`await p` / `await q` where
  // q aliases p) — the canonical root name. Sites sharing a canon share one
  // state slot: the call settles once, repeat awaits read the same result.
  storedCanon?: string;
}

export function _awaitItemCallName(expr: Expression | undefined): string | null {
  if (!expr || expr.kind !== 'Call') return null;
  const callee = expr.callee;
  return callee.kind === 'Ident' ? callee.name : null;
}

// _awaitItemCallName that also resolves stored-promise idents (#362 p.2):
// `const p = a(); Promise.all([p, b()])` — the item names the deferred call.
// #382 Ф4: `obj.m()` items resolve to the mangled C_m method state machine.
export function _awaitItemCallNameResolved(ctx: CodeGenContext, expr: Expression | undefined): string | null {
  return _awaitItemCallName(expr) ?? _deferredCallName(ctx, expr) ?? _asyncMethodCallName(ctx, expr);
}

// #382 Ф4: resolve an async-method receiver — the object expression of a
// `obj.m()` call — into the class name plus the C pointer expression that
// copyAwaitArgs writes into the callee frame's _this field. Only simple
// Ident receivers (a local, a param, or `this` inside another async method)
// are supported; field/element receivers (`box.item.m()`, `xs[0].m()`)
// return null and stay E415 in _checkAwaitTarget. Returns null unless the
// class actually declares `async m` (registered in _asyncFuncs as C_m).
export function _asyncMethodReceiver(ctx: CodeGenContext, callee: Expression): { className: string; thisC: string } | null {
  if (callee?.kind !== 'Member' || callee.object?.kind !== 'Ident') return null;
  const obj = callee.object;
  const prop = callee.prop as string;
  // `this.m()` inside another async method: the scope symbol aliases the
  // frame's _this field (emitAsyncFunc defines it with _cAlias).
  if (obj.name === 'this') {
    const t = ctx.lookup('this');
    const ct = t?.ctype ?? '';
    if (!ct.endsWith(' *')) return null;
    const className = ct.slice(0, -2);
    if (!ctx._asyncFuncs?.has(`${className}_${prop}`)) return null;
    return { className, thisC: t!._cAlias ?? 'self' };
  }
  const sym = ctx.lookup(obj.name);
  const ct = sym?.ctype ?? ctx._preScanTypes?.get(obj.name) ?? '';
  if (!ct || ct === 'void') return null;
  const isPtr = ct.endsWith(' *') || !!sym?.isPointer;
  const className = isPtr ? ct.slice(0, -2) : ct;
  if (!ctx.classes.get(className)?._userClass) return null;
  if (!ctx._asyncFuncs?.has(`${className}_${prop}`)) return null;
  // Promoted into the caller's async frame → self->name, else a plain local
  const base = ctx._selfCtx?.promoted.has(obj.name) ? `self->${obj.name}` : obj.name;
  return { className, thisC: isPtr ? base : `&${base}` };
}

// The mangled C_m name of an async method call expression, or null when the
// expression is not an async method call (receiver unsupported / method not
// async / not a user class).
function _asyncMethodCallName(ctx: CodeGenContext, expr: Expression | undefined): string | null {
  if (expr?.kind !== 'Call' || expr.callee?.kind !== 'Member') return null;
  const r = _asyncMethodReceiver(ctx, expr.callee);
  return r ? `${r.className}_${expr.callee.prop}` : null;
}

// #398 F3/4: an eager Promise.all item — a stored eager promise (a resolve
// value, a settling executor, an alias — the scan registry) or a direct
// Promise.resolve/reject call. Returns its inner value type and whether it
// is a rejected value, or null when the expression is not an eager promise.
export function _eagerItemInfo(ctx: CodeGenContext, expr: Expression | undefined): { rejected: boolean; inner: string } | null {
  if (expr?.kind === 'Ident') {
    const entry = ctx._eagerPromises?.get(expr.name);
    if (!entry) return null;
    return { rejected: !!entry.rejected, inner: entry.inner };
  }
  if (expr?.kind === 'Call' && expr.callee?.kind === 'Member' &&
      expr.callee.object?.kind === 'Ident' && expr.callee.object.name === 'Promise' &&
      (expr.callee.prop === 'resolve' || expr.callee.prop === 'reject')) {
    const info = _promiseCtorInfo(ctx, expr);
    return { rejected: info.kind === 'reject', inner: info.innerCType };
  }
  return null;
}

// The in-place value extraction for a non-rejected eager item (#398 F3/4):
// the stored promise's ._result field, or the resolve argument inline —
// the same shapes the eager await branch uses.
export function _eagerItemValueC(ctx: CodeGenContext, expr: Expression | undefined): string | null {
  if (expr?.kind === 'Ident') {
    const ref = ctx._selfCtx!.promoted.has(expr.name) ? `self->${expr.name}` : expr.name;
    return `${ref}._result`;
  }
  if (expr?.kind === 'Call') {
    return (expr.args?.[0]?.expr as Expression | undefined) ? ctx._selfE(expr.args[0].expr) : '0';
  }
  return null;
}

// Promise group items must be direct async function calls by name (#355 p.12).
// The group emitters silently skip anything _awaitItemCallName can't name —
// a method call, a promise stored in a variable, any other expression never
// gets a state slot, is never polled (hang) and never fail-checks. Reject
// them up front until real support (method-state typing / stored-promise
// awaitables) lands.
// Stored promises (`const p = a()`, #362 p.2) resolve through the deferred
// call registry and are accepted as items.
// #398 F3/4: Promise.all also accepts eager items — resolved values extract
// in place with no state slot; rejected ones stay E415 (no error propagation
// for eager values yet). The other combinators keep the direct-call rule.
export function _validatePromiseGroupItems(ctx: CodeGenContext, ai: AwaitInfo, node: unknown) {
  if (!ai.kind.startsWith('promise-') || !ai.items) return;
  for (let i = 0; i < ai.items.length; i++) {
    const callName = _awaitItemCallNameResolved(ctx, ai.items[i]?.expr);
    if (callName && ctx._asyncFuncs?.has(callName)) continue;
    if (ai.kind === 'promise-all') {
      const eager = _eagerItemInfo(ctx, ai.items[i]?.expr);
      if (eager) {
        if (eager.rejected) {
          throw ctx.errorCode('E415', node, {
            detail: `TypeError: Promise.all() items cannot be rejected eager promises — error propagation for eager promises lands with the error-model work; use 'Promise.resolve' for ready values (item ${i})`,
          });
        }
        continue;
      }
    }
    const comb = ai.kind.slice('promise-'.length);
    throw ctx.errorCode('E415', node, {
      detail: `TypeError: Promise.${comb}() items must be direct async function calls by name or async method calls on a receiver — promise values and other expressions are not supported yet (item ${i})`,
    });
  }
}

// Name of the deferred async call a stored-promise expression refers to, or
// null when the expression is not a stored promise variable.
export function _deferredCallName(ctx: CodeGenContext, expr: Expression | undefined): string | null {
  if (!expr || expr.kind !== 'Ident') return null;
  return ctx._deferredPromises?.get(expr.name)?.callName ?? null;
}

// #398 Ш3: canonical root of a stored-promise name — `const q = p` aliases
// the entry, so `await q; await p` is a double await of the SAME stored
// call. The canonical name keys slot sharing and the single-use guard.
export function _storedCanonOf(ctx: CodeGenContext, name: string): string {
  let n = name;
  for (;;) {
    const e = ctx._deferredPromises.get(n);
    if (e?.aliasOf && ctx._deferredPromises.has(e.aliasOf)) n = e.aliasOf;
    else return n;
  }
}

export function _initAsync(ctx: CodeGenContext) {


}

  // ─── Return type helpers ──────────────────────────────────────────────────

  // C result type for async _result field.
  // Returns null for Promise<void> (no _result field).
  // Returns 'int' for void (placeholder).
export function _asyncRetType(ctx: CodeGenContext, rt: TypeAnn | null) {
    if (!rt) return 'int';
    if (rt.kind === 'TypeRef') {
      if (rt.name === 'Promise') {
        const inner = rt.typeArgs?.[0];
        if (!inner || (inner as TypeRef).name === 'void') return null;
        return ctx.resolveType(inner);
      }
      if (rt.name === 'void') return 'int';
    }
    return ctx.resolveType(rt);
}

  // ─── Inlinable const detection ────────────────────────────────────────────

export function _isInlinableConst(ctx: CodeGenContext, init: Expression | null | undefined) {
    if (!init) return false;
    if (init.kind === 'Literal') return init.litType === 'number' || init.litType === 'bool';
    return false;
}

export function _constLiteralC(ctx: CodeGenContext, init: Expression) {
    if (init.kind === 'Literal') {
        if (init.litType === 'number') return String(init.value);
        if (init.litType === 'bool') return init.value === 'true' ? 'true' : 'false';
    }
    return null;
}

  // ─── Await info ───────────────────────────────────────────────────────────

export function _awaitInfoOf(ctx: CodeGenContext, awaitNode: Await): AwaitInfo | null {
  const expr = awaitNode.expr;
  if (!expr) return null;

  // Stored promise (#362 p.2): `await p` where `const p = a()` deferred the
  // call — resolve to the same AwaitInfo a direct `await a(...)` would give;
  // the deferred call starts here, at the first await.
  if (expr.kind === 'Ident') {
    const deferred = ctx._deferredPromises?.get(expr.name);
    if (deferred && ctx._asyncFuncs?.has(deferred.callName)) {
      const info = ctx._asyncFuncs.get(deferred.callName)!;
      const isResult = info.resultCType?.startsWith('Result_');
      const valueCType = isResult ? info.innerResultCType : info.resultCType;
      // #398 Ш3: repeat-await idempotence — the canon (alias root) keys the
      // shared slot; sites of one canon never re-run the deferred call
      return { kind: 'async', name: deferred.callName, stateType: info.stateType,
               pollFn: info.pollFn, resultCType: valueCType, isResult, args: deferred.args,
               storedCanon: _storedCanonOf(ctx, expr.name) };
    }
    // #398 Ф3: eager stored promise — `const p = Promise.resolve(v)` is a
    // resolved struct in the state frame. Await extracts the value in place:
    // no state slot, no suspension (a ready promise never yields). Rejected
    // entries never get here — _checkAwaitTarget E415s them first.
    const eager = ctx._eagerPromises?.get(expr.name);
    if (eager && !eager.rejected) {
      return { kind: 'eager', name: expr.name, resultCType: eager.inner };
    }
  }

  if (expr.kind === 'Call') {
      // #398 Ф3: direct eager await — `await Promise.resolve(v)`: the value
      // materializes at the await point, nothing to poll. Reject stays E415
      // in _checkAwaitTarget (no error propagation for eager values yet).
      if (expr.callee?.kind === 'Member' && expr.callee.object?.kind === 'Ident' &&
          expr.callee.object.name === 'Promise' && expr.callee.prop === 'resolve') {
        const info = _promiseCtorInfo(ctx, expr);
        return { kind: 'eager-direct', resultCType: info.innerCType, args: expr.args };
      }
      const callee = expr.callee?.kind === 'Ident' ? expr.callee.name : null;

      if (callee === 'sleep') {
        return { kind: 'sleep', stateType: 'TscSleepAwaitable', pollFn: 'tsc_sleep_poll',
                 resultCType: null, args: expr.args };
      }
      // std/net: fetch(url, opts?) — only if NOT a user-defined async function
      if (callee === 'fetch' && !ctx._asyncFuncs?.has('fetch')) {
        return { kind: 'net-fetch', stateType: 'TscFetchAwaitable', pollFn: 'tsc_fetch_poll',
                 initFn: 'tsc_fetch_async', resultCType: 'TscResponse', isResult: true, args: expr.args };
      }
      // std/io async functions
      if (callee === 'readAll') {
        return { kind: 'io-readAll', stateType: 'TscReadAllAwaitable', pollFn: 'tsc_read_all_poll',
                 initFn: 'tsc_read_all_async', resultCType: 'Array_u8', args: expr.args };
      }
      if (callee === 'writeAll') {
        return { kind: 'io-writeAll', stateType: 'TscWriteAllAwaitable', pollFn: 'tsc_write_all_poll',
                 initFn: 'tsc_write_all_async', resultCType: null, args: expr.args };
      }
      if (callee === 'pipe') {
        return { kind: 'io-pipe', stateType: 'TscPipeAwaitable', pollFn: 'tsc_pipe_poll',
                 initFn: 'tsc_pipe_async', resultCType: null, args: expr.args };
      }
      // process.stdin.readLine() / process.stdout.write(s) / process.stderr.write(s)
      if (expr?.callee?.kind === 'Member' && expr.callee.object?.kind === 'Member' &&
          expr.callee.object?.object?.kind === 'Ident' && expr.callee.object?.object?.name === 'process') {
        const _streamProp = expr.callee.object.prop;
        const _streamFn = _streamProp === 'stdin' ? 'tsc_stdin()' :
                          _streamProp === 'stderr' ? 'tsc_stderr()' : 'tsc_stdout()';
        if (expr.callee.prop === 'readLine') {
          // string | null: takeFn folds _eof into opt_String (null = EOF
          // before any byte, #331 step B)
          return { kind: 'io-readline', stateType: 'TscReadLineAwaitable', pollFn: 'tsc_read_line_poll',
                   initFn: 'tsc_read_line_async', resultCType: 'opt_String', takeFn: 'tsc_read_line_take',
                   rawArgs: [_streamFn], args: [] };
        }
        if (expr.callee.prop === 'write') {
          return { kind: 'io-writestr', stateType: 'TscWriteStrAwaitable', pollFn: 'tsc_write_str_poll',
                   initFn: 'tsc_write_str_async', resultCType: null, rawArgs: [_streamFn], args: expr.args };
        }
      }
      // WebSocket.connect(url) → tsc_ws_connect_async
      if (expr.callee?.kind === 'Member' &&
          expr.callee.object?.kind === 'Ident' && expr.callee.object.name === 'WebSocket' &&
          expr.callee.prop === 'connect') {
        return { kind: 'ws-connect', stateType: 'TscWsConnectAwaitable', pollFn: 'tsc_ws_connect_poll',
                 initFn: 'tsc_ws_connect_async', resultCType: 'TscWebSocket', args: expr.args };
      }
      // TscSocket methods: sock.readLine(), sock.write(s)
      if (expr.callee?.kind === 'Member' && expr.callee.object?.kind === 'Ident') {
        const _sockSym = ctx.lookup(expr.callee.object.name);
        // #338: inside an async fn's poll body params live in the frame, not
        // in the scope — and _preScanTypes is already null at emit time (see
        // async-emit.ts). Resolve the receiver ctype through promotedTypes,
        // same as inferType does for plain Idents.
        const _sockCtype = _sockSym?.ctype ?? ctx._preScanTypes?.get(expr.callee.object.name)
          ?? ctx._selfCtx?.promotedTypes?.get(expr.callee.object.name);
        const _sockName = expr.callee.object.name;
        // #338: srv.accept() on a TscTcpServer (net.listen(port) 1-arg form)
        if (_sockCtype === 'TscTcpServer' && expr.callee.prop === 'accept') {
          return { kind: 'net-server-accept', stateType: 'TscServerAcceptAwaitable',
                   pollFn: 'tsc_server_accept_poll', initFn: 'tsc_server_accept_async',
                   resultCType: 'TscSocket', rawArgs: [`&self->${_sockName}`], args: [] };
        }
        if (_sockCtype === 'TscSocket') {
          const _sp = expr.callee.prop;
          if (_sp === 'readLine') {
            // string | null — same contract as std/io readLine (#331 step B)
            return { kind: 'net-socket-readline', stateType: 'TscSocketReadLineAwaitable',
                     pollFn: 'tsc_socket_readline_poll', initFn: 'tsc_socket_readline_async',
                     resultCType: 'opt_String', takeFn: 'tsc_socket_readline_take',
                     rawArgs: [`&self->${_sockName}`], args: [] };
          }
          if (_sp === 'write') {
            return { kind: 'net-socket-write', stateType: 'TscSocketWriteAwaitable',
                     pollFn: 'tsc_socket_write_poll', initFn: 'tsc_socket_write_async',
                     resultCType: null, rawArgs: [`&self->${_sockName}`], args: expr.args };
          }
        }
        // TscUdpSocket methods: udp.bind(port)
        if (_sockCtype === 'TscUdpSocket') {
          const _up = expr.callee.prop;
          if (_up === 'bind') {
            return { kind: 'net-udp-bind', stateType: 'TscUdpBindAwaitable',
                     pollFn: 'tsc_udp_bind_poll', initFn: 'tsc_udp_bind_async',
                     resultCType: null, rawArgs: [`&self->${_sockName}`], args: expr.args };
          }
        }
      }
      // fs namespace async methods: fs.readFile(), fs.writeFile(), etc.
      if (expr.callee?.kind === 'Member' && expr.callee.object?.kind === 'Ident') {
        const _fsSym3 = ctx.lookup(expr.callee.object.name) ??
          (ctx._preScanTypes?.get(expr.callee.object.name) === '__fs_namespace__' ? { _isFsNamespace: true } : null);
        if (_fsSym3?._isFsNamespace) {
          const _fp = expr.callee.prop;
          const _fsAsync = (initFn: string, pollFn: string, stateType: string, resultCType: string | null) =>
            ({ kind: `fs-${_fp}`, stateType, pollFn, initFn, resultCType, args: expr.args });
          if (_fp === 'readFile')     return _fsAsync('tsc_fs_read_async',    'tsc_fs_read_poll',    'TscFsReadAwaitable',    'String');
          if (_fp === 'readFileBytes') return _fsAsync('tsc_fs_read_bytes_async', 'tsc_fs_read_bytes_poll', 'TscFsReadBytesAwaitable', 'Array_u8');
          if (_fp === 'writeFile')    return _fsAsync('tsc_fs_write_async',   'tsc_fs_write_poll',   'TscFsVoidAwaitable',    null);
          if (_fp === 'appendFile')   return _fsAsync('tsc_fs_append_async',  'tsc_fs_append_poll',  'TscFsVoidAwaitable',    null);
          if (_fp === 'exists')       return _fsAsync('tsc_fs_exists_async',  'tsc_fs_exists_poll',  'TscFsBoolAwaitable',    'bool');
          if (_fp === 'mkdir')        return _fsAsync('tsc_fs_mkdir_async',   'tsc_fs_mkdir_poll',   'TscFsVoidAwaitable',    null);
          if (_fp === 'readDir')      return _fsAsync('tsc_fs_readdir_async', 'tsc_fs_readdir_poll', 'TscFsReaddirAwaitable', 'TscDirEntryArray');
          if (_fp === 'remove')       return _fsAsync('tsc_fs_remove_async',  'tsc_fs_remove_poll',  'TscFsVoidAwaitable',    null);
          if (_fp === 'rename')       return _fsAsync('tsc_fs_rename_async',  'tsc_fs_rename_poll',  'TscFsVoidAwaitable',    null);
          if (_fp === 'stat')         return _fsAsync('tsc_fs_stat_async',    'tsc_fs_stat_poll',    'TscFsStatAwaitable',    'TscFileStat');
        }
      }
      // std/net: net.connect(host, port)
      if (expr?.callee?.kind === 'Member' &&
          expr.callee.object?.kind === 'Ident' && expr.callee.object?.name === 'net' &&
          expr.callee.prop === 'connect') {
        return { kind: 'net-connect', stateType: 'TscConnectAwaitable', pollFn: 'tsc_net_connect_poll',
                 initFn: 'tsc_net_connect_async', resultCType: 'TscSocket', args: expr.args };
      }
      if (expr?.callee?.kind === 'Member' &&
          expr.callee.object?.kind === 'Ident' && expr.callee.object?.name === 'Promise' &&
          expr.callee.prop === 'all') {
        const items = (expr.args?.[0]?.expr?.kind === 'ArrayLit' ? expr.args[0].expr.elems : null) || [];
        return { kind: 'promise-all', items };
      }
      if (expr?.callee?.kind === 'Member' &&
          expr.callee.object?.kind === 'Ident' && expr.callee.object?.name === 'Promise' &&
          (expr.callee.prop === 'race' || expr.callee.prop === 'any' || expr.callee.prop === 'allSettled')) {
        const prop = expr.callee.prop;
        const items = (expr.args?.[0]?.expr?.kind === 'ArrayLit' ? expr.args[0].expr.elems : null) || [];
        let resultCType: string | null = null;
        if (prop !== 'allSettled') {
          const firstExpr = items[0]?.expr;
          const firstName = firstExpr?.kind === 'Call' && firstExpr.callee?.kind === 'Ident' ? firstExpr.callee.name : null;
          if (firstName && ctx._asyncFuncs?.has(firstName)) {
            resultCType = ctx._asyncFuncs.get(firstName)!.resultCType;
          }
        }
        return { kind: `promise-${prop}`, items, resultCType };
      }
      // #382 Ф4: an async method (Phase A) may await a free async fn that
      // has not been emitted yet (Phase B source order) — pull it on demand,
      // the same hoisting exprToC's Ident route uses (#295 v2a).
      if (callee && !ctx._asyncFuncs?.has(callee) && ctx._pendingFuncs?.size > 0) {
        ctx.tryPullPendingFunc(callee);
      }
      if (callee && ctx._asyncFuncs?.has(callee)) {
        const info = ctx._asyncFuncs.get(callee)!;
        const isResult = info.resultCType?.startsWith('Result_');
        const valueCType = isResult ? info.innerResultCType : info.resultCType;
        return { kind: 'async', name: callee, stateType: info.stateType,
                 pollFn: info.pollFn, resultCType: valueCType, isResult, args: expr.args };
      }
      // #382 Ф4: async method call — `obj.m()` where the receiver's class
      // declares `async m` (Phase A registered it in _asyncFuncs as C_m).
      // Same sub-state model as a free async fn; the receiver pointer rides
      // the callee frame's _this field (copyAwaitArgs writes it).
      if (expr.callee?.kind === 'Member') {
        const r = _asyncMethodReceiver(ctx, expr.callee);
        if (r) {
          const name = `${r.className}_${expr.callee.prop}`;
          const info = ctx._asyncFuncs.get(name)!;
          const isResult = info.resultCType?.startsWith('Result_');
          const valueCType = isResult ? info.innerResultCType : info.resultCType;
          return { kind: 'async', name, stateType: info.stateType,
                   pollFn: info.pollFn, resultCType: valueCType, isResult, args: expr.args,
                   thisC: r.thisC };
        }
      }
      // #398 Ш2: FFI promises — a declared (ambient) function returning
      // Promise<T> is a legal await target. The Promise struct comes back by
      // value, so pending state lives in the extern's own storage: a poll is
      // a RE-INVOKE of the same call until it reports _done. The extern must
      // be a non-blocking readiness check (contract: spec 10-async).
      if (callee) {
        const sym = ctx.lookup(callee);
        if (sym?.funcName && sym.ctype?.startsWith('Promise_')) {
          const innerIdent = sym.ctype.slice('Promise_'.length).split('_')[0];
          const innerC = ctx._arrIdentToCType(innerIdent);
          // Promise<void>: same convention as the async-fn route — no value
          // to unwrap, so no VarDecl capture (resultCType undefined)
          return { kind: 'extern', name: sym.funcName, stateType: sym.ctype,
                   resultCType: innerC === 'void' ? undefined : innerC,
                   isResult: false, args: expr.args };
        }
        return { kind: 'unknown', name: callee,
                 stateType: `${callee}_state`, pollFn: `${callee}_poll`, resultCType: null };
      }
    }
    return null;
}
