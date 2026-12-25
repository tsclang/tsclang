import type { CodeGenContext } from '../../codegen.js';
import type { Stmt, Expression, Param, Block, Ident, ArrayPatternElement, Call, TypeRef, Await, Yield, Spawn } from '@tsclang/ast';
import { _awaitItemCallNameResolved, _eagerItemInfo, _storedCanonOf } from './helpers.js';
import { _promiseCtorInfo, _promiseExecutorInfo } from '../misc/emit-helpers.js';

export interface FieldInfo { name: string; ctype: string; }
export interface SpawnInfo { userVar: string; threadVar: string; envType: string; fnName: string; envVar: string; freeVars: { name: string; ctype: string; selfField?: boolean }[]; throwsTypeName: string | null; }
export interface AwaitStateField { fieldName: string; stateType: string; isUnknown?: boolean; isGen?: boolean; awaitNode?: Await;
  // #398 Ш3: the slot runs a stored call whose start must be guarded —
  // repeat-await sites of the same canon share it (bool _aw_started_N).
  startFlag?: boolean; }

// scan.ts
  // ─── Body scan: fields to promote and inlinable consts ────────────────────
export function _scanAsyncBody(ctx: CodeGenContext, params: Param[], body: Block | null) {
    const paramFields: FieldInfo[] = [];
    const bodyFields: FieldInfo[] = [];
    const inlined = new Map();     // name → C literal string
    const inlinedTypes = new Map(); // name → raw TSclang type name (for error messages)
    const seen = new Set();
    const spawnInfos: SpawnInfo[] = [];      // { userVar, threadVar, envType, fnName, envVar, freeVars }

    // Pre-scan type map: tracks variable types as the walk progresses so that
    // _awaitInfoOf can look up types of variables not yet in the real scope.
    const preScanTypes = new Map();
    ctx._preScanTypes = preScanTypes;

    // #398 Ф3/3: every name reassigned anywhere in the body (`x = ...` in any
    // expression pose). A promise alias that moves later must not stay in the
    // registries — the struct copy could point at something else entirely, and
    // an unregistered name yields the honest registry-less E415 on await.
    const reassigned = new Set<string>();
    const collectAssigns = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if ((node as { kind?: string }).kind === 'Assign') {
        const lhs = (node as { left?: { kind?: string; name?: string } }).left;
        if (lhs?.kind === 'Ident' && lhs.name) reassigned.add(lhs.name);
      }
      for (const val of Object.values(node as Record<string, unknown>)) {
        if (Array.isArray(val)) { for (const it of val) if (it && typeof it === 'object') collectAssigns(it); }
        else if (val && typeof val === 'object') collectAssigns(val);
      }
    };
    collectAssigns(body);
    // Eager-alias candidates: alias name → source name; registered post-walk
    // (only then is `reassigned` complete). Deferred aliases register in the
    // walk itself — `_awaitInfoOf` must already see them for later awaits.
    const eagerAliasCandidates = new Map<string, string>();

    for (const p of (params || [])) {
      if (p.rest || p.destructArr) continue;
      const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t';
      if (!seen.has(p.name)) { seen.add(p.name); paramFields.push({ name: p.name, ctype: ct }); preScanTypes.set(p.name, ct); }
    }

    const walk = (stmts: Stmt[]) => {
      for (const s of stmts || []) {
        if (!s) continue;

        // Spawn VarDecl: pre-emit env struct + fn to topLevel, add thread var to body fields
        // (#403: the call form has no block — it is site-emitted, not pre-emitted)
        if (s.kind === 'VarDecl' && s.init?.kind === 'Spawn' && !s.init.call && s.init.body) {
          if (!seen.has(s.name)) seen.add(s.name);
          const spawnIdx = ctx._spawnCount ?? 0;
          // #358: inlined consts (const n = 41) are not env captures — they
          // are not in preScanTypes and have no state-frame field. The worker
          // body must resolve them the same way the poll body does: through
          // the inlined map. Install a transient selfCtx carrying it for the
          // pre-emission (the real selfCtx is built only after the scan).
          const savedSelfCtx = ctx._selfCtx;
          ctx._selfCtx = { promoted: new Set(), promotedTypes: new Map(), inlined, inlinedTypes, stringFields: [], classFreeFields: [] };
          const threadVar = ctx._emitSpawnBlock(null, s.init.body, s.init.throwsTypes ?? null, [], 0);
          ctx._selfCtx = savedSelfCtx;
          const envType = `_spawn_${spawnIdx}_env`;
          const fnName  = `_spawn_${spawnIdx}_fn`;
          const envVar  = `_env_${spawnIdx}`;
          const throwsTypeName = s.init.throwsTypes?.length
            ? ((s.init.throwsTypes[0] as { name?: string }).name ?? (s.init.throwsTypes[0] as unknown as string))
            : null;
          const synLambda = { params: [] as Param[], body: s.init.body.kind === 'Block' ? s.init.body : { kind: 'Block' as const, body: [s.init.body] } };
          const fvArr = ctx._collectFreeVars(synLambda);
          if (!seen.has(threadVar)) { seen.add(threadVar); bodyFields.push({ name: threadVar, ctype: 'tsc_thread_t' }); }
          if (throwsTypeName && !seen.has(envVar)) {
            // Throwing spawn: the worker does NOT free env (the join reads
            // env->result), so the pointer must live in the state frame (#354)
            seen.add(envVar);
            bodyFields.push({ name: envVar, ctype: `${envType} *` });
          }
          spawnInfos.push({ userVar: s.name, threadVar, envType, fnName, envVar, freeVars: fvArr, throwsTypeName });
          continue;
        }

        if (s.kind === 'VarDecl') {
          const { varKind, name, typeAnn, init } = s;
          if (varKind === 'const' && ctx._isInlinableConst(init) && !seen.has(name)) {
            inlined.set(name, ctx._constLiteralC(init!));
            inlinedTypes.set(name, (typeAnn as TypeRef | undefined)?.name ?? 'i32');
          } else if (!seen.has(name)) {
            seen.add(name);
            // Stored promise (#362 p.2): `const p = a()` defers the call until
            // the first `await p` — no frame field; the await reserves its own
            // state slot when it resolves the deferred name.
            if (init?.kind === 'Call' && init.callee?.kind === 'Ident' && ctx._asyncFuncs?.has(init.callee.name)) {
              ctx._deferredPromises.set(name, { callName: init.callee.name, args: init.args ?? [] });
              continue;
            }
            if (init?.kind === 'Ident' && ctx._deferredPromises.has(init.name)) {
              // #398 Ф3/3: deferred alias — another name for the same stored
              // call. No field, no emission (same skip as the stored call
              // itself); `aliasOf` keeps the chain so single-use bookkeeping
              // canonicalizes to the root name.
              ctx._deferredPromises.set(name, { ...ctx._deferredPromises.get(init.name)!, aliasOf: init.name });
              continue;
            }
            let ct;
            if (init?.kind === 'Await') {
              const ai = ctx._awaitInfoOf(init);
              ct = ai?.resultCType || 'int32_t';
              if (!ct) ct = 'int32_t';
              // Promise.all tuple binding (#362 p.3): homogeneous items bind
              // to an Array_T view over a fixed _data[N] frame field (both
              // promoted — the view must outlive the poll step it was made
              // in and its data lives in the frame).
              if (ai?.kind === 'promise-all' && ai.items?.length) {
                const valTypes: (string | null)[] = ai.items.map((item: { expr?: Expression }) => {
                  const callName = _awaitItemCallNameResolved(ctx, item?.expr);
                  const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
                  if (sub) {
                    return sub.resultCType?.startsWith('Result_') ? (sub.innerResultCType ?? null) : (sub.resultCType ?? null);
                  }
                  // #398 F3/4: an eager item joins the homogeneity check by
                  // its inner type — the _data frame field carries extracted
                  // values for both kinds of items alike.
                  const eager = _eagerItemInfo(ctx, item?.expr);
                  return eager && !eager.rejected ? eager.inner : null;
                });
                const first = valTypes[0];
                if (first && valTypes.every((t) => t === first)) {
                  const elemIdent = ctx.cTypeToIdent(first);
                  // Frame fields render as `${ctype} ${name}` — a fixed C array
                  // needs its count AFTER the name, so the suffix rides on the
                  // name. Harmless for promoted/class/string filters: the
                  // emitter addresses vals_data directly, never by symbol.
                  bodyFields.push({ name: `${name}_data[${ai.items.length}]`, ctype: first });
                  ct = `Array_${elemIdent}`;
                }
              }
            } else if (init?.kind === 'Call' && init.callee?.kind === 'Member' &&
                       init.callee.object?.kind === 'Ident' && init.callee.object.name === 'Promise' &&
                       (init.callee.prop === 'resolve' || init.callee.prop === 'reject')) {
              // #398 Ф3: eager promise — typed from the constructor (the
              // emitter builds the struct from the init, so it wins over a
              // typeAnn — reject shapes carry an extra error segment).
              // Registered for the await check: only Promise.resolve values
              // are awaitable in this step (reject has no error propagation,
              // new Promise(executor) snapshots are a separate model).
              // A `Promise<i32>` annotation contextually types the resolve
              // literal (TS semantics) and wins over ctor inference — a bare
              // `7` would otherwise default to f64 and split scan/emission.
              const info = _promiseCtorInfo(ctx, init);
              const annCt = typeAnn ? ctx.resolveType(typeAnn) : null;
              let promiseType = info.promiseType;
              let inner = info.innerCType;
              if (info.kind === 'resolve' && annCt?.startsWith('Promise_') && annCt !== info.promiseType) {
                promiseType = annCt;
                inner = ctx._arrIdentToCType(annCt.slice('Promise_'.length).split('_')[0]);
              }
              if (info.kind === 'resolve') ctx._eagerPromises.set(name, { promiseType, inner });
              else ctx._eagerPromises.set(name, { promiseType: info.promiseType, inner: info.innerCType, rejected: true });
              ct = info.kind === 'resolve' ? promiseType : info.promiseType;
            } else if (init?.kind === 'New' && init.name === 'Promise') {
              // #398 Ф3/2: `new Promise<T>(executor)` — the executor runs
              // synchronously at construction (JS semantics). The analysis
              // types the frame field and gates the model; only a construction
              // proven to settle exactly once via resolve is awaitable
              // (registered eager); reject-always is registered rejected
              // (await → E415); everything else constructs as a pending
              // Promise value, unregistered (await → E415).
              const annCt = typeAnn ? ctx.resolveType(typeAnn) : null;
              const info = _promiseExecutorInfo(ctx, init, annCt?.startsWith('Promise_') ? annCt : null);
              if (info.status === 'error') {
                throw ctx.errorCode('E415', init, { detail: info.detail });
              }
              ct = info.promiseType;
              if (info.settle === 'resolve-always') ctx._eagerPromises.set(name, { promiseType: info.promiseType, inner: info.innerCType });
              else if (info.settle === 'reject-always') ctx._eagerPromises.set(name, { promiseType: info.promiseType, inner: info.innerCType, rejected: true });
            } else if (typeAnn) {
              ct = ctx.resolveType(typeAnn);
            } else if (init?.kind === 'Ident' && preScanTypes.has(init.name)) {
              // #398 Ф3/3: Ident-init decls (`const a = p`). The scan runs
              // before any symbol exists, so inferType(Ident) would fall back
              // to int32_t — invalid C for a struct copy (promises, classes,
              // strings). The pre-scan map is the truth; a typeAnn still wins
              // (branch above). An eager-promise source also registers an
              // alias candidate — the copy shares the settled value.
              ct = preScanTypes.get(init.name)!;
              // The source counts if it is a registered root OR itself a
              // pending candidate (chain hop) — roots enter the registry
              // during the walk, aliases only after it.
              if (ctx._eagerPromises.has(init.name) || eagerAliasCandidates.has(init.name)) eagerAliasCandidates.set(name, init.name);
            } else if (init?.kind === 'Call' && init.callee?.kind === 'Ident') {
              // Sync throws-call init (#374c): the frame field must hold the
              // VALUE arm — inferType would type it as the whole Result
              // struct. A void value has nothing to store: no field at all.
              const cs = ctx.lookup(init.callee.name);
              if (cs?._isThrowsFunc) {
                if (!(cs._resultIsVoid ?? true)) ct = cs._resultValueType ?? 'int32_t';
              } else {
                ct = ctx.inferType(init) || 'int32_t';
              }
            } else if (init) {
              ct = ctx.inferType(init) || 'int32_t';
            } else ct = 'int32_t';
            if (ct) {
              bodyFields.push({ name, ctype: ct });
              preScanTypes.set(name, ct);
            }
          }
        }
        // VarDestructArr (const [x, y] = ...)
        if (s.kind === 'VarDestructArr') {
          // Promise group destructure (#362 p.4): element types come from the
          // group items (race/any: the single value's type; allSettled: each
          // item's full result type), not from an array type inference.
          let groupHandled = false;
          if (s.init?.kind === 'Await') {
            const gai = ctx._awaitInfoOf(s.init);
            if (gai?.kind === 'promise-race' || gai?.kind === 'promise-any') {
              groupHandled = true;
              const gElems = s.pattern as unknown as (ArrayPatternElement | null)[];
              const named = (gElems || []).filter((e): e is ArrayPatternElement => !!e);
              if (named[0]?.name && gai.resultCType && !seen.has(named[0].name)) {
                seen.add(named[0].name);
                bodyFields.push({ name: named[0].name, ctype: gai.resultCType });
              }
            } else if (gai?.kind === 'promise-allSettled') {
              groupHandled = true;
              const gElems = s.pattern as unknown as (ArrayPatternElement | null)[];
              for (let j = 0; j < (gElems || []).length; j++) {
                const elem = gElems[j];
                if (!elem?.name || seen.has(elem.name)) continue;
                const callName = _awaitItemCallNameResolved(ctx, gai.items?.[j]?.expr);
                const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
                seen.add(elem.name);
                bodyFields.push({ name: elem.name, ctype: sub?.resultCType || 'int32_t' });
              }
            } else if (gai?.kind === 'promise-all') {
              // #445: a destructured Promise.all binding owns its value arm
              // — promote each element typed from its item's VALUE type (the
              // tuple form does the same for its _data frame field, #362
              // p.3). Untyped elements used to fall into the generic
              // int32_t path below, the liveness filter demoted them, and
              // the emitter bound owning values into leaky C locals.
              groupHandled = true;
              const gElems = s.pattern as unknown as (ArrayPatternElement | null)[];
              for (let j = 0; j < (gElems || []).length; j++) {
                const elem = gElems[j];
                if (!elem?.name || seen.has(elem.name)) continue;
                const callName = _awaitItemCallNameResolved(ctx, gai.items?.[j]?.expr);
                const sub = callName && ctx._asyncFuncs?.has(callName) ? ctx._asyncFuncs.get(callName) : null;
                let vt: string | null = null;
                if (sub) {
                  vt = sub.resultCType?.startsWith('Result_') ? (sub.innerResultCType ?? null) : (sub.resultCType ?? null);
                } else {
                  // #398 F3/4: an eager item's inner type is the value type
                  const eager = _eagerItemInfo(ctx, gai.items?.[j]?.expr);
                  vt = eager && !eager.rejected ? eager.inner : null;
                }
                seen.add(elem.name);
                bodyFields.push({ name: elem.name, ctype: vt || 'int32_t' });
              }
            }
          }
          if (!groupHandled) {
            let arrElemType = 'int32_t';
            const initType = s.init ? ctx.inferType(s.init) : null;
            const initSym = s.init?.kind === 'Ident' ? ctx.lookup(s.init.name) : null;
            let arrType = initType;
            if (initSym?.isRefParam && initSym.derefType?.startsWith('Array_')) {
              arrType = initSym.derefType;
            }
            if (arrType?.startsWith('Array_')) {
              const elemIdent = arrType.slice(6);
              arrElemType = ctx._arrIdentToCType(elemIdent);
            }
            const patElems = s.pattern as unknown as (ArrayPatternElement | null)[];
            for (const elem of (patElems || [])) {
              if (!elem || seen.has(elem.name)) continue;
              seen.add(elem.name!);
              if (elem.rest && arrType?.startsWith('Array_')) {
                bodyFields.push({ name: elem.name!, ctype: arrType });
              } else {
                bodyFields.push({ name: elem.name!, ctype: arrElemType });
              }
            }
          }
        }
        if (s.kind === 'ForOf' && !s.await) {
          const idxName = `_forof_idx_${ctx._forOfCount ?? 0}`;
          ctx._forOfCount = (ctx._forOfCount ?? 0) + 1;
          if (!seen.has(idxName)) {
            seen.add(idxName);
            bodyFields.push({ name: idxName, ctype: 'size_t' });
            preScanTypes.set(idxName, 'size_t');
          }
          const bnd = s.binding as unknown as Ident | undefined;
          const iter = s.iterable as Ident | Call | undefined;
          if (bnd?.kind === 'Ident' && !seen.has(bnd.name)) {
            seen.add(bnd.name);
            const iterSym = iter?.kind === 'Ident' ? ctx.lookup(iter.name) : null;
            const arrType = iterSym?.arrElemCType
              || (iterSym?.ctype?.startsWith('Array_') ? ctx._arrIdentToCType(iterSym.ctype.slice(6)) : null)
              || 'int32_t';
            bodyFields.push({ name: bnd.name, ctype: arrType });
            preScanTypes.set(bnd.name, arrType);
          }
        }
        if (s.kind === 'Block') walk(s.body);
        if (s.kind === 'If') {
          const c = s.consequent;
          walk(c?.kind === 'Block' ? c.body : (c ? [c] : []));
          const a = s.alternate;
          if (a) walk(a?.kind === 'Block' ? a.body : [a]);
        }
        if (s.kind === 'While') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'For')   walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'ForOf') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'DoWhile') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'Switch') {
          const swCases = s.cases as unknown as { body: Stmt[] }[] | undefined;
          for (const c of swCases || []) walk(c.body);
        }
        if (s.kind === 'TryCatch') {
          walk(s.body?.body || []);
          if (s.catches) for (const c of s.catches) walk(c.body?.body || []);
          if (s.finally) walk(s.finally.body || []);
        }
      }
    };

    walk(body?.kind === 'Block' ? body.body : []);

    // #398 Ф3/3: register eager aliases now that `reassigned` is complete.
    // A struct copy shares the root's settled value, so the root's entry is
    // reused verbatim (inner type included); chains (`c = b; b = a`) resolve
    // to the root candidate. A reassigned alias stays unregistered — its
    // await then gives the honest registry-less E415. Root reassignment
    // (`let p = ...; p = ...`) keeps its pre-existing semantics: only the
    // ALIAS entries are dropped here.
    for (const [aliasName, srcName] of eagerAliasCandidates) {
      if (reassigned.has(aliasName)) continue;
      let root = srcName;
      while (eagerAliasCandidates.has(root)) root = eagerAliasCandidates.get(root)!;
      const entry = ctx._eagerPromises.get(root);
      if (entry) ctx._eagerPromises.set(aliasName, { ...entry });
    }
    for (const [name, entry] of [...ctx._deferredPromises]) {
      if (entry.aliasOf && reassigned.has(name)) ctx._deferredPromises.delete(name);
    }

    if (bodyFields.length > 0) {
      const localVarNames = new Set(bodyFields.map((f) => f.name));
      const needsPromotion = ctx._livenessScan(body, localVarNames);
      const safeLocal = new Set([
        'int32_t', 'int64_t', 'int8_t', 'int16_t',
        'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
        'float', 'double', 'size_t', 'bool', 'int', 'void',
      ]);
      const filtered = bodyFields.filter((f) =>
        needsPromotion.has(f.name) || !safeLocal.has(f.ctype) || f.name.startsWith('_forof_idx_')
        // Promise.all tuple backing arrays (`<name>_data[N]`): the Array view
        // is built in one poll step and read after reschedule, so the fixed
        // backing storage must live in the frame (#362 p.3)
        || /_data\[\d+\]$/.test(f.name)
      );
      if (filtered.length < bodyFields.length) {
        for (const f of bodyFields) {
          if (!needsPromotion.has(f.name) && safeLocal.has(f.ctype)) preScanTypes.delete(f.name);
        }
        bodyFields.length = 0;
        bodyFields.push(...filtered);
      }
    }

    // Note: _preScanTypes is intentionally kept alive so _collectAwaitStates (called next) can use it.
    // The caller must clear ctx._preScanTypes after calling _collectAwaitStates.
    return { paramFields, bodyFields, inlined, inlinedTypes, spawnInfos };
}

export function _scanExprIdents(ctx: CodeGenContext, node: Expression | Stmt | null | undefined, touch: (name: string) => void) {
    if (!node || typeof node !== 'object') return;
    if (node.kind === 'Ident') { touch(node.name); return; }
    if (node.kind === 'Literal' || node.kind === 'RawC') return;
    for (const val of Object.values(node)) {
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item === 'object') {
            if (item.kind) ctx._scanExprIdents(item, touch);
            else if (item.expr?.kind) ctx._scanExprIdents(item.expr, touch);
          }
        }
      } else if (val && typeof val === 'object' && (val as Record<string, unknown>).kind) {
        ctx._scanExprIdents(val, touch);
      }
    }
}

export function _livenessScan(ctx: CodeGenContext, body: Block | null, localVarNames: Set<string>) {
    const segs = new Map();
    let seg = 0;

    const touch = (name: string) => {
      if (!localVarNames.has(name)) return;
      const info = segs.get(name);
      if (info) {
        if (seg < info.min) info.min = seg;
        if (seg > info.max) info.max = seg;
      } else {
        segs.set(name, { min: seg, max: seg });
      }
    };

    const scanExpr = (node: Expression | Stmt | null | undefined) => ctx._scanExprIdents(node, touch);

    const walk = (stmts: Stmt[]) => {
      for (const s of stmts || []) {
        if (!s) continue;

        const isAwaitVarDecl = s.kind === 'VarDecl' && s.init?.kind === 'Await';
        const isAwaitDestruct = s.kind === 'VarDestructArr' && s.init?.kind === 'Await';
        const isAwaitExpr = s.kind === 'ExprStmt' && s.expr?.kind === 'Await';

        if (isAwaitVarDecl) {
          scanExpr((s.init as Await)?.expr);
          seg++;
          touch(s.name);
          continue;
        }
        if (isAwaitDestruct) {
          scanExpr((s.init as Await)?.expr);
          seg++;
          for (const elem of ((s.pattern as unknown as (ArrayPatternElement | null)[]) || [])) if (elem) touch(elem.name!);
          continue;
        }
        if (isAwaitExpr) {
          scanExpr((s.expr as Await).expr);
          seg++;
          continue;
        }

        if (s.kind === 'ForOf' && s.await) {
          seg++;
          if ((s.binding as unknown as Ident | undefined)?.kind === 'Ident') touch((s.binding as unknown as Ident).name);
          continue;
        }

        if (s.kind === 'VarDecl' && s.init?.kind === 'Spawn') {
          touch(s.name);
          continue;
        }

        // #403: spawn(task(args)) — a bare Spawn statement; its argument
        // expressions are live in the poll body (copied into the task slot),
        // so their idents must be touched like any other use.
        if (s.kind === 'Spawn' && (s as unknown as { call?: unknown }).call) {
          scanExpr((s as unknown as { call: Expression }).call);
          continue;
        }

        if (s.kind === 'VarDecl') {
          touch(s.name);
          if (s.init) scanExpr(s.init);
        }
        if (s.kind === 'VarDestructArr') {
          for (const elem of ((s.pattern as unknown as (ArrayPatternElement | null)[]) || [])) if (elem) touch(elem.name!);
          if (s.init) scanExpr(s.init);
        }
        if (s.kind === 'ExprStmt') scanExpr(s.expr);
        if (s.kind === 'Return' && s.value) scanExpr(s.value);
        if (s.kind === 'Throw' && s.value) scanExpr(s.value);
        if (s.kind === 'If') {
          scanExpr(s.test ?? (s as { cond?: Expression }).cond);
          const c = s.consequent;
          walk(c?.kind === 'Block' ? c.body : (c ? [c] : []));
          const a = s.alternate;
          if (a) walk(a?.kind === 'Block' ? a.body : [a]);
        }
        if (s.kind === 'While') {
          scanExpr(s.test ?? (s as { cond?: Expression }).cond);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'For') {
          if (s.init?.kind === 'VarDecl') { touch(s.init.name); if (s.init.init) scanExpr(s.init.init); }
          else if (s.init) scanExpr(s.init);
          if (s.test) scanExpr(s.test);
          if (s.update) scanExpr(s.update);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'ForOf' && !s.await) {
          scanExpr(s.iterable);
          if ((s.binding as unknown as Ident | undefined)?.kind === 'Ident') touch((s.binding as unknown as Ident).name);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'TryCatch') {
          walk(s.body?.body || []);
          if (s.catches) for (const c of s.catches) {
            if (c.param) touch(c.param);
            walk(c.body?.body || []);
          }
          if (s.finally) walk(s.finally.body || []);
        }
        if (s.kind === 'Block') walk(s.body);
      }
    };

    walk(body?.kind === 'Block' ? body.body : []);

    const needsPromotion = new Set();
    for (const [name, { min, max }] of segs) {
      if (max > min) needsPromotion.add(name);
    }
    return needsPromotion;
}

export function _genLivenessScan(ctx: CodeGenContext, body: Block | null, localVarNames: Set<string>) {
    const segs = new Map();
    let seg = 0;

    const touch = (name: string) => {
      if (!localVarNames.has(name)) return;
      const info = segs.get(name);
      if (info) {
        if (seg < info.min) info.min = seg;
        if (seg > info.max) info.max = seg;
      } else {
        segs.set(name, { min: seg, max: seg });
      }
    };

    const scanExpr = (node: Expression | Stmt | null | undefined) => ctx._scanExprIdents(node, touch);

    const walk = (stmts: Stmt[]) => {
      for (const s of stmts || []) {
        if (!s) continue;

        const isYieldExpr = s.kind === 'ExprStmt' && s.expr?.kind === 'Yield';
        const isYieldVarDecl = s.kind === 'VarDecl' && s.init?.kind === 'Yield';

        if (isYieldVarDecl) {
          if ((s.init as Yield)?.value) scanExpr((s.init as Yield).value);
          seg++;
          touch(s.name);
          continue;
        }
        if (isYieldExpr) {
          if ((s.expr as Yield)?.value) scanExpr((s.expr as Yield).value);
          seg++;
          continue;
        }
        if ((s as { kind: string }).kind === 'Yield') {
          const y = s as unknown as Yield;
          if (y.value) scanExpr(y.value);
          seg++;
          continue;
        }

        if (s.kind === 'VarDecl') {
          touch(s.name);
          if (s.init) scanExpr(s.init);
        }
        if (s.kind === 'VarDestructArr') {
          for (const elem of ((s.pattern as unknown as (ArrayPatternElement | null)[]) || [])) if (elem) touch(elem.name!);
          if (s.init) scanExpr(s.init);
        }
        if (s.kind === 'ExprStmt') scanExpr(s.expr);
        if (s.kind === 'Return' && s.value) scanExpr(s.value);
        if (s.kind === 'Throw' && s.value) scanExpr(s.value);
        if (s.kind === 'If') {
          scanExpr(s.test ?? (s as { cond?: Expression }).cond);
          const c = s.consequent;
          walk(c?.kind === 'Block' ? c.body : (c ? [c] : []));
          const a = s.alternate;
          if (a) walk(a?.kind === 'Block' ? a.body : [a]);
        }
        if (s.kind === 'While') {
          scanExpr(s.test ?? (s as { cond?: Expression }).cond);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'For') {
          if (s.init?.kind === 'VarDecl') { touch(s.init.name); if (s.init.init) scanExpr(s.init.init); }
          else if (s.init) scanExpr(s.init);
          if (s.test) scanExpr(s.test);
          if (s.update) scanExpr(s.update);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'ForOf' && !s.await) {
          scanExpr(s.iterable);
          if ((s.binding as unknown as Ident | undefined)?.kind === 'Ident') touch((s.binding as unknown as Ident).name);
          walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        }
        if (s.kind === 'TryCatch') {
          walk(s.body?.body || []);
          if (s.catches) for (const c of s.catches) {
            if (c.param) touch(c.param);
            walk(c.body?.body || []);
          }
          if (s.finally) walk(s.finally.body || []);
        }
        if (s.kind === 'Block') walk(s.body);
      }
    };

    walk(body?.kind === 'Block' ? body.body : []);

    const needsPromotion = new Set();
    for (const [name, { min, max }] of segs) {
      if (max > min) needsPromotion.add(name);
    }
    return needsPromotion;
}

  // #398 Ф1 per-invocation rule: each stored call (`const p = a()`) is one
  // registry entry consumable exactly once — a direct `await p` or a single
  // combinator item. #398 Ш3 relaxes it to TS parity for DIRECT awaits:
  // a repeated `await p` is idempotent (slot sharing — the call runs once,
  // every await reads the settled result). Combinator items still consume
  // the entry: an item use before or after any other use stays E415.
  // Runs after the body scan (the registry is populated) and before any
  // poll emission.
export function _checkDeferredPromiseSingleUse(ctx: CodeGenContext, body: Block | null) {
    const firstUse = new Map<string, { node: Await; kind: 'direct' | 'item' }>();
    const record = (name: string, node: Await, kind: 'direct' | 'item') => {
      const canon = _storedCanonOf(ctx, name);
      const prior = firstUse.get(canon);
      if (prior) {
        // direct + direct: idempotent repeat-await (#398 Ш3) — legal
        if (prior.kind === 'direct' && kind === 'direct') return;
        const entry = ctx._deferredPromises.get(canon)!;
        throw ctx.errorCode('E415', node, {
          detail: `TypeError: promise '${canon}' already awaited — each stored call runs once; store a new call ('const ${canon}2 = ${entry.callName}()') to run it again`,
        });
      }
      firstUse.set(canon, { node, kind });
    };
    const walk = (stmts: Stmt[]) => {
      for (const s of stmts || []) {
        if (!s) continue;
        const ae = s.kind === 'VarDecl' && s.init?.kind === 'Await' ? s.init
                 : s.kind === 'VarDestructArr' && s.init?.kind === 'Await' ? s.init
                 : s.kind === 'ExprStmt' && s.expr?.kind === 'Await' ? s.expr
                 : null;
        if (ae) {
          const e = ae.expr!;
          if (e.kind === 'Ident' && ctx._deferredPromises.has(e.name)) {
            record(e.name, ae, 'direct');
          } else {
            // Combinator items count as uses too: `await Promise.all([p, b()])`
            const ai = ctx._awaitInfoOf(ae);
            if (ai && ai.kind.startsWith('promise-')) {
              for (const item of ai.items ?? []) {
                const ie = item?.expr;
                if (ie?.kind === 'Ident' && ctx._deferredPromises.has(ie.name)) record(ie.name, ae, 'item');
              }
            }
          }
        }
        if (s.kind === 'While') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'DoWhile') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'For') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'ForOf') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'Switch') {
          const swCases = s.cases as unknown as { body: Stmt[] }[] | undefined;
          for (const c of swCases || []) walk(c.body);
        }
        if (s.kind === 'If') {
          const c = s.consequent;
          walk(c?.kind === 'Block' ? c.body : (c ? [c] : []));
          if (s.alternate) walk(s.alternate?.kind === 'Block' ? s.alternate.body : [s.alternate]);
        }
        if (s.kind === 'TryCatch') {
          walk(s.body?.body || []);
          if (s.catches) for (const c of s.catches) walk(c.body?.body || []);
          if (s.finally) walk(s.finally.body || []);
        }
      }
    };
    walk(body?.kind === 'Block' ? body.body : []);
}

  // Collect await sub-state field descriptors for the struct
export function _collectAwaitStates(ctx: CodeGenContext, body: Block | null) {
    const result: AwaitStateField[] = [];
    let awaitIdx = 0;
    let genIdx = 0;
    // #398 Ш3: rebuild the canon→slot map from scratch — the scan may run
    // more than once per function (count pass + field pass); the emitter
    // then sees the same map the last pass built.
    ctx._storedSlotOf.clear();
    ctx._storedRepeat.clear();
    const storedFieldOfCanon = new Map<string, AwaitStateField>();
    const canonSites = new Map<string, number>();

    const walk = (stmts: Stmt[]) => {
      for (const s of stmts || []) {
        if (!s) continue;
        const ae = s.kind === 'VarDecl' && s.init?.kind === 'Await' ? s.init
                 : s.kind === 'VarDestructArr' && s.init?.kind === 'Await' ? s.init
                 : s.kind === 'ExprStmt' && s.expr?.kind === 'Await' ? s.expr
                 : null;
        if (ae) {
          const ai = ctx._awaitInfoOf(ae);
          const _isMultiPromise = ai?.kind === 'promise-all' || ai?.kind === 'promise-race' ||
                                  ai?.kind === 'promise-any' || ai?.kind === 'promise-allSettled';
          if (_isMultiPromise) {
            for (const item of ai!.items ?? []) {
              // #398 F3/4: eager promise-all items never suspend — no state
              // field, and awaitIdx must not advance for them so the field
              // indices stay in sync with the emitters' eager-hole slot map.
              if (ai!.kind === 'promise-all' && _eagerItemInfo(ctx, item?.expr)) continue;
              const callName = _awaitItemCallNameResolved(ctx, item?.expr);
              const sub = callName && ctx._asyncFuncs?.has(callName)
                ? ctx._asyncFuncs.get(callName) : null;
              result.push({ fieldName: `_await_${awaitIdx++}`,
                            stateType: sub?.stateType ?? `${callName}_state` });
            }
          } else if (ai) {
            // #398 Ф3: eager awaits (a stored Promise.resolve value / a direct
            // resolve) never suspend — no state field, and the emitter must
            // not advance actx.awaitIdx for them (slot indices stay in sync).
            if (ai.kind === 'eager' || ai.kind === 'eager-direct') continue;
            // #398 Ш3: repeat-await idempotence — sites of one stored canon
            // (alias root) share a single slot; repeats take no field and no
            // slot index, keeping emitter indices in sync.
            if (ai.storedCanon !== undefined) {
              canonSites.set(ai.storedCanon, (canonSites.get(ai.storedCanon) ?? 0) + 1);
              if (ctx._storedSlotOf.has(ai.storedCanon)) continue;
              ctx._storedSlotOf.set(ai.storedCanon, awaitIdx);
              const field: AwaitStateField = { fieldName: `_await_${awaitIdx++}`,
                            stateType: ai.stateType ?? 'tsc_unknown',
                            isUnknown: ai.kind === 'unknown', awaitNode: ae, startFlag: true };
              storedFieldOfCanon.set(ai.storedCanon, field);
              result.push(field);
              continue;
            }
            result.push({ fieldName: `_await_${awaitIdx++}`, stateType: ai.stateType ?? 'tsc_unknown',
                          isUnknown: ai.kind === 'unknown', awaitNode: ae });
          }
        }
        if (s.kind === 'ForOf' && s.await) {
          const iter = s.iterable as Call | Ident | undefined;
          const iterCallee = (iter as Call | undefined)?.callee;
          const genName = iterCallee?.kind === 'Ident' ? iterCallee.name
                        : iter?.kind === 'Ident' ? iter.name : null;
          const gi = genName && ctx._generatorFuncs?.has(genName)
            ? ctx._generatorFuncs.get(genName) : null;
          if (gi) result.push({ fieldName: `_gen_${genIdx++}`, stateType: gi.stateType, isGen: true });
        }
        if (s.kind === 'While') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'DoWhile') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'For') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'ForOf') walk(s.body?.kind === 'Block' ? s.body.body : [s.body]);
        if (s.kind === 'Switch') {
          const swCases = s.cases as unknown as { body: Stmt[] }[] | undefined;
          for (const c of swCases || []) walk(c.body);
        }
        if (s.kind === 'If') {
          const c = s.consequent;
          walk(c?.kind === 'Block' ? c.body : (c ? [c] : []));
          if (s.alternate) walk(s.alternate?.kind === 'Block' ? s.alternate.body : [s.alternate]);
        }
        if (s.kind === 'TryCatch') {
          walk(s.body?.body || []);
          if (s.catches) for (const c of s.catches) walk(c.body?.body || []);
          // The finally can hold awaits too — without this walk their state
          // fields are never declared and the emitted C references missing
          // struct members (#355).
          if (s.finally) walk(s.finally.body || []);
        }
      }
    };

    walk(body?.kind === 'Block' ? body.body : []);
    // #398 Ш3: only canons awaited ≥2 times keep the started flag — a single
    // site initializes its slot unconditionally (no dead flags in the frame)
    for (const [canon, sites] of canonSites) {
      if (sites < 2) storedFieldOfCanon.get(canon)!.startFlag = false;
      else ctx._storedRepeat.add(canon);
    }
    return result;
}

  // ─── Top-level emitters ───────────────────────────────────────────────────

export function _topBlank(ctx: CodeGenContext, arr = ctx.topLevel) {
    if (arr.length > 0 && arr[arr.length - 1] !== '') arr.push('');
}

export function _emitStructMultiline(ctx: CodeGenContext, name: string, fields: string[]) {
    ctx._topBlank();
    ctx.topLevel.push('typedef struct {');
    // First line: state/result/done header fields (up to bool _done)
    let headerEnd = 0;
    for (let i = 0; i < fields.length; i++) {
      headerEnd = i;
      if (fields[i].startsWith('bool _done')) break;
    }
    const headerFields = fields.slice(0, headerEnd + 1);
    const bodyFields = fields.slice(headerEnd + 1);
    ctx.topLevel.push(`    ${headerFields.join('; ')};`);
    for (const f of bodyFields) ctx.topLevel.push(`    ${f};`);
    ctx.topLevel.push(`} ${name};`);
}

export function _emitStructCompact(ctx: CodeGenContext, name: string, fields: string[]) {
    ctx._topBlank();
    ctx.topLevel.push(`typedef struct { ${fields.join('; ')}; } ${name};`);
}

export function _emitTopFn(ctx: CodeGenContext, sig: string, bodyLines: string[]) {
    ctx._topBlank();
    ctx.topLevel.push(`${sig} {`);
    for (const l of bodyLines) ctx.topLevel.push(l);
    ctx.topLevel.push('}');
}
