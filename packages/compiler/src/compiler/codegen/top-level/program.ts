import type { CodeGenContext } from '../../codegen.js';
import type { TscError } from '../../error.js';
// program.ts
import { DEFAULT_TARGET } from '@tsclang/shared';
import type { Program, ClassDecl, ClassMember, TypeAnn, Decorator, Field, Stmt, Expression, TypeRef, TypeArray } from '@tsclang/ast';
import { collectFuncRefVars, collectTopLevelVarNames } from '../../func-ref-vars.js';
import { scanVarHoist } from '../misc/var-hoist.js';
export function visitProgram(ctx: CodeGenContext, ast: Program) {
    // Pre-scan: find variables exclusively consumed by Object.fromEntries(varName)
    ctx._fromEntriesConsumed = new Map();
    for (const node of ast.body) {
      const stmt = node.kind === 'Export' ? node.decl : node;
      if (stmt?.kind === 'VarDecl' &&
          stmt.init?.kind === 'Call' &&
          stmt.init.callee?.kind === 'Member' &&
          stmt.init.callee?.object?.kind === 'Ident' &&
          stmt.init.callee?.object?.name === 'Object' &&
          stmt.init.callee?.prop === 'fromEntries' &&
          stmt.init.args?.[0]?.expr?.kind === 'Ident') {
        ctx._fromEntriesConsumed.set(stmt.init.args[0].expr.name, null);
      }
    }

    // Pre-scan: find Arc<T> and Weak<T> usage to know which classes need _refcount/_weakcount
    ctx._arcClasses = new Map();
    const _scanArc = (n: unknown) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(_scanArc); return; }
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'New' && (nd.name === 'Arc' || nd.name === 'Weak')) {
        const tArg = (nd.typeArgs as Record<string, unknown>[] | undefined)?.[0];
        if (tArg?.kind === 'TypeRef') {
          const tName = tArg.name as string;
          const info = ctx._arcClasses.get(tName) ?? {};
          if (nd.name === 'Arc') { info.arc = true; if (!info.hasOwnProperty('refFirst')) info.refFirst = true; }
          if (nd.name === 'Weak') { info.weak = true; if (!info.hasOwnProperty('refFirst')) info.refFirst = true; }
          ctx._arcClasses.set(tName, info);
        }
      }
      if (nd.kind === 'VarDecl' || nd.kind === 'Field') {
        // #394: class FIELDS typed Arc<T>/Weak<T> (including the nullable
        // `Arc<T> | null` spelling — flatten the union) arc-allocate in the
        // ctor/assign interceptors, so their class needs the refcount prefix
        // just like a local Arc slot.
        const _checkTypeAnn = (ta: TypeAnn | null | undefined) => {
          if (!ta) return;
          const leaves = ta.kind === 'TypeUnion'
            ? ctx.flattenUnion(ta).filter((t: TypeAnn) =>
                !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined')) &&
                !(t.kind === 'TypeLiteral' && t.value === 'null'))
            : [ta];
          for (const leaf of leaves) {
            if (leaf.kind === 'TypeRef' && (leaf.name === 'Arc' || leaf.name === 'Weak')) {
              const tArg = leaf.typeArgs?.[0];
              if (tArg?.kind === 'TypeRef') {
                const info = ctx._arcClasses.get(tArg.name) ?? {};
                if (leaf.name === 'Arc') { info.arc = true; if (!info.hasOwnProperty('refFirst')) info.refFirst = true; }
                if (leaf.name === 'Weak') { info.weak = true; if (!info.hasOwnProperty('refFirst')) info.refFirst = true; }
                ctx._arcClasses.set(tArg.name, info);
              }
            }
          }
        };
        _checkTypeAnn(nd.typeAnn as TypeAnn | null | undefined);
      }
      // Also scan bare TypeRef positions for Arc<T>/Weak<T> — nested inside
      // other generics' typeArgs (#405: `Arc<T>[]` spells the annotation as
      // Array<Arc<T>>, the VarDecl/Field check above sees only the top-level
      // Array). A class named as Arc/Weak anywhere needs the refcount prefix.
      if (nd.kind === 'TypeRef' && (nd.name === 'Arc' || nd.name === 'Weak')) {
        const tArg = (nd.typeArgs as Record<string, unknown>[] | undefined)?.[0];
        if (tArg?.kind === 'TypeRef') {
          const tName = tArg.name as string;
          const info = ctx._arcClasses.get(tName) ?? {};
          if (nd.name === 'Arc') info.arc = true; else info.weak = true;
          if (!info.hasOwnProperty('refFirst')) info.refFirst = true;
          ctx._arcClasses.set(tName, info);
        }
      }
      for (const key of Object.keys(nd)) {
        const child = nd[key];
        if (child && typeof child === 'object') _scanArc(child);
      }
    };
    for (const node of ast.body) _scanArc(node);

    // Pre-scan: only Error inheritance is allowed
    {
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'ClassDecl' && n.superClass && n.superClass !== 'Error') {
          throw ctx.errorCode('E416', null, { detail: `TypeError: class '${n.name}' cannot extend '${n.superClass}'; inheritance is only allowed from 'Error'` });
        }
      }
    }

    // Pre-scan: detect inheritance chains > 1 level
    {
      const classDecls: Record<string, ClassDecl> = {};
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'ClassDecl' && !n.typeParams?.length) classDecls[n.name] = n;
      }
      for (const [name, n] of Object.entries(classDecls)) {
        if (!n.superClass) continue;
        const parent = classDecls[n.superClass];
        if (parent?.superClass) {
          throw ctx.errorCode('E416', null, { detail: `TypeError: Inheritance chains longer than one level are not supported; '${name}' cannot extend '${n.superClass}' which already extends '${parent.superClass}'` });
        }
      }
    }

    // Pre-scan: detect target and allocator from opts or defaults
    // Priority: opts > default
    ctx._targetName = ctx._optsTarget || DEFAULT_TARGET;
    ctx._allocatorName = ctx._optsAllocator || ctx._cap('allocator') || 'default';
    ctx._asyncName = ctx._optsAsync || null;
    ctx._ramSize = ctx._optsRamSize || null;
    ctx._stackSize = ctx._optsStackSize || null;
    ctx._funcStackInfo = new Map();

    // Default number type: opts > profile capability > DESKTOP_CAPABILITIES fallback
    ctx._defaultNumber = ctx._optsDefaultNumber || ctx._cap('defaultNumber');

    // Pre-scan: capability-based restrictions
    const noFloat = !ctx._cap('fpu');
    const noAsync = ctx._cap('async') === 'none';
    const DECIMAL_TYPES = new Set(['d8', 'd16', 'd32', 'd64']);
    if (noFloat || noAsync) {
      const _walkForRestrictions = (n: unknown, skipFloatLiterals: boolean = false) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(item => _walkForRestrictions(item, skipFloatLiterals)); return; }
        const nd = n as Record<string, unknown>;
        if (noFloat && nd.kind === 'TypeRef' && (nd.name === 'f32' || nd.name === 'f64')) {
          throw ctx.errorCode('E302', null, { detail: `float types (${nd.name as string}) are not supported (fpu: false)` });
        }
        if (noFloat && !skipFloatLiterals && nd.kind === 'Literal' && nd.litType === 'number') {
          const v = String(nd.value).replace(/_/g, '');
          const isHex = /^0[xX]/.test(v);
          if (!isHex && (v.includes('.') || /[eE]/.test(v))) {
            throw ctx.errorCode('E302', null, { detail: `float literal ${nd.value as string} is not supported (fpu: false)` });
          }
        }
        if (noAsync && nd.kind === 'FuncDecl' && nd.async) {
          throw ctx.errorCode('E303', null, { detail: 'async functions are not supported (async: "none")' });
        }
        // Propagate skipFloatLiterals to children if inside a decimal-typed VarDecl
        let childSkip = skipFloatLiterals;
        if ((nd.kind === 'VarDecl' || nd.kind === 'ConstDecl') && nd.typeAnn) {
          const ta = nd.typeAnn as { kind?: string; name?: string };
          if (ta.kind === 'TypeRef' && DECIMAL_TYPES.has(ta.name ?? '')) {
            childSkip = true;
          }
        }
        for (const k of Object.keys(nd)) {
          if (k !== 'parent') { const v = nd[k]; if (v && typeof v === 'object') _walkForRestrictions(v, childSkip); }
        }
      };
      for (const node of ast.body) _walkForRestrictions(node);
    }

    // Pre-scan: wasm bare restrictions
    if (ctx._isWasmBare()) {
      const _walkWasm = (n: unknown) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(_walkWasm); return; }
        const nd = n as Record<string, unknown>;
        if (nd.kind === 'FuncDecl' && nd.async) {
          throw ctx.errorCode('E303', null, { detail: 'async functions are not supported on wasm target' });
        }
        for (const k of Object.keys(nd)) {
          if (k !== 'parent') { const v = nd[k]; if (v && typeof v === 'object') _walkWasm(v); }
        }
      };
      for (const node of ast.body) _walkWasm(node);
    }

    // Pre-scan: async await-recursion — a cycle of `await` calls between async
    // functions cannot be lowered to by-value nested state structs. The spec'd
    // heap-allocated state machines are not implemented yet (see the issue in
    // the E307 diagnostic), so cycles are a hard error instead of invalid C.
    {
      const awaitGraph = new Map<string, Set<string>>();
      const _collectAwaits = (nd: unknown, result: Set<string>) => {
        if (!nd || typeof nd !== 'object') return;
        if (Array.isArray(nd)) { nd.forEach((x: unknown) => _collectAwaits(x, result)); return; }
        const n = nd as Record<string, unknown>;
        // Don't recurse into nested function bodies
        if (n.kind === 'FuncDecl' || n.kind === 'ArrowFunc') return;
        if (n.kind === 'Await') {
          const call = n.expr as Record<string, unknown> | undefined;
          const callee = call?.callee as Record<string, unknown> | undefined;
          if (call?.kind === 'Call' && callee?.kind === 'Ident') result.add(callee.name as string);
        }
        for (const v of Object.values(n)) {
          if (v && typeof v === 'object') _collectAwaits(v, result);
        }
      };
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'FuncDecl' && n.async && n.body) {
          const awaits = new Set<string>();
          _collectAwaits(n.body, awaits);
          awaitGraph.set(n.name, awaits);
        }
      }
      const visitedAsync = new Set<string>();
      const inStackAsync = new Map<string, number>();
      const pathAsync: string[] = [];
      const _dfsAsync = (fn: string) => {
        if (inStackAsync.has(fn)) {
          const cycle = pathAsync.slice(inStackAsync.get(fn));
          const cycleStr = cycle.length === 1
            ? `async function '${fn}()' awaits itself`
            : [...cycle, fn].join(' → ');
          throw ctx.errorCode('E307', null, { detail: `${cycleStr}: recursive async requires a heap-allocated state machine, which is not supported yet — rewrite iteratively or with an explicit stack` });
        }
        if (visitedAsync.has(fn)) return;
        inStackAsync.set(fn, pathAsync.length);
        pathAsync.push(fn);
        for (const callee of (awaitGraph.get(fn) ?? [])) {
          if (awaitGraph.has(callee)) _dfsAsync(callee);
        }
        pathAsync.pop();
        inStackAsync.delete(fn);
        visitedAsync.add(fn);
      };
      for (const fn of awaitGraph.keys()) {
        try {
          _dfsAsync(fn);
        } catch (e) {
          // Pre-scan throws outside Phase B — bag it the same way so the
          // rendered output keeps the `error[E307]:` header (runner contract)
          if ((e as Record<string, unknown>)?.isTscError) {
            const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
            bag.isTscErrorBag = true;
            bag.errors = [e];
            throw bag;
          }
          throw e;
        }
      }
    }

    // Pre-scan: stored-promise cycles (#409) — `a` stores b(), `b` stores
    // a(), and no await ever consumes the promises. A stored call only
    // starts at its first await (#362 p.2), so a stored-only cycle is a dead
    // component: TS would run both calls eagerly at the stores, and
    // compiling to "runs nothing" would be a silent divergence. Reject it
    // loudly — the stored analogue of the E307 await-cycle guard. Detecting
    // before any emission also lets the on-demand pulls of forward-defined
    // stored callees stay cycle-free by construction.
    {
      const asyncNames = new Set<string>();
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'FuncDecl' && n.async && n.name) asyncNames.add(n.name);
      }
      const storedGraph = new Map<string, Set<string>>();
      // Self-edges are excluded: a self-stored recursive call that nothing
      // awaits is warn-only (W006, pinned by async/warn-async-recursion) —
      // only MUTUAL cross-function cycles are the dead component E429
      // rejects.
      const _collectStores = (nd: unknown, owner: string, result: Set<string>) => {
        if (!nd || typeof nd !== 'object') return;
        if (Array.isArray(nd)) { nd.forEach((x: unknown) => _collectStores(x, owner, result)); return; }
        const n = nd as Record<string, unknown>;
        // Don't recurse into nested function bodies
        if (n.kind === 'FuncDecl' || n.kind === 'ArrowFunc') return;
        if (n.kind === 'VarDecl') {
          const init = n.init as Record<string, unknown> | undefined;
          const callee = init?.callee as Record<string, unknown> | undefined;
          if (init?.kind === 'Call' && callee?.kind === 'Ident'
              && callee.name !== owner && asyncNames.has(callee.name as string)) {
            result.add(callee.name as string);
          }
        }
        for (const v of Object.values(n)) {
          if (v && typeof v === 'object') _collectStores(v, owner, result);
        }
      };
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'FuncDecl' && n.async && n.body) {
          const stores = new Set<string>();
          _collectStores(n.body, n.name, stores);
          storedGraph.set(n.name, stores);
        }
      }
      const visitedStored = new Set<string>();
      const inStackStored = new Map<string, number>();
      const pathStored: string[] = [];
      const _dfsStored = (fn: string) => {
        if (inStackStored.has(fn)) {
          const cycle = pathStored.slice(inStackStored.get(fn));
          const cycleStr = [...cycle, fn].join(' → ');
          throw ctx.errorCode('E429', null, { detail: `stored-promise cycle ${cycleStr}: recursive async needs a heap-allocated state machine (not supported yet); with no await consuming them the cycle is also dead code — nothing can ever run` });
        }
        if (visitedStored.has(fn)) return;
        inStackStored.set(fn, pathStored.length);
        pathStored.push(fn);
        for (const callee of (storedGraph.get(fn) ?? [])) {
          if (storedGraph.has(callee)) _dfsStored(callee);
        }
        pathStored.pop();
        inStackStored.delete(fn);
        visitedStored.add(fn);
      };
      for (const fn of storedGraph.keys()) {
        try {
          _dfsStored(fn);
        } catch (e) {
          // Same bagging as the E307 pre-scan above (runner contract)
          if ((e as Record<string, unknown>)?.isTscError) {
            const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
            bag.isTscErrorBag = true;
            bag.errors = [e];
            throw bag;
          }
          throw e;
        }
      }
    }

    // Pre-scan: recursion detection when no-recursion strict rule is set
    if (ctx._strictRules?.has('no-recursion')) {
      // Build call graph: funcName → Set of called top-level funcNames
      const callGraph = new Map();
      const _collectCalls = (nd: unknown, result: Set<string>) => {
        if (!nd || typeof nd !== 'object') return;
        if (Array.isArray(nd)) { nd.forEach((x: unknown) => _collectCalls(x, result)); return; }
        const n = nd as Record<string, unknown>;
        const callee = n.callee as Record<string, unknown> | undefined;
        if (n.kind === 'Call' && callee?.kind === 'Ident') result.add(callee.name as string);
        // Don't recurse into nested function bodies
        if (n.kind === 'FuncDecl' || n.kind === 'ArrowFunc') return;
        for (const v of Object.values(n)) {
          if (v && typeof v === 'object') _collectCalls(v, result);
        }
      };
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'FuncDecl' && n.body) {
          const calls = new Set<string>();
          _collectCalls(n.body, calls);
          callGraph.set(n.name, calls);
        }
      }
      // Detect cycles via DFS
      const visited = new Set();
      const inStack = new Map(); // funcName → index in path
      const path: string[] = [];
      const _dfs = (fn: string) => {
        if (inStack.has(fn)) {
          const cycleStart = inStack.get(fn);
          const cycle = path.slice(cycleStart);
          if (cycle.length === 1) {
            throw ctx.errorCode('E209', null, { detail: `direct recursion detected in '${fn}()': recursion is forbidden by strict rule 'no-recursion'` });
          } else {
            const cycleStr = [...cycle, fn].join(' → ');
            throw ctx.errorCode('E209', null, { detail: `mutual recursion detected: ${cycleStr}; recursion is forbidden by strict rule 'no-recursion'` });
          }
        }
        if (visited.has(fn)) return;
        inStack.set(fn, path.length);
        path.push(fn);
        for (const callee of (callGraph.get(fn) ?? [])) {
          if (callGraph.has(callee)) _dfs(callee);
        }
        path.pop();
        inStack.delete(fn);
        visited.add(fn);
      };
      for (const fn of callGraph.keys()) _dfs(fn);
    }

    // Pre-scan: collect all classes used in throws clauses → _throwsClasses
    // Also collect union groups for _new determination
    ctx._throwsClasses = new Map(); // className → { hasMessage, hasStack, needsNew }
    const _throwsUnions: string[][] = []; // each element = array of class names from one throws clause
    // Flatten throwsTypes array (handles both TypeRef and TypeUnion elements)
    const _flattenThrowsNames = (throwsTypes: TypeAnn[]) => {
      const names: string[] = [];
      for (const t of throwsTypes ?? []) {
        if (t.kind === 'TypeRef') names.push(t.name);
        else if (t.kind === 'TypeUnion') {
          for (const inner of t.types) { if (inner.kind === 'TypeRef') names.push(inner.name); }
        }
      }
      return names;
    };
    const _collectThrows = (throwsTypes: TypeAnn[]) => {
      if (!throwsTypes?.length) return;
      const names = _flattenThrowsNames(throwsTypes);
      for (const n of names) {
        if (!ctx._throwsClasses.has(n)) ctx._throwsClasses.set(n, { hasMessage: false, hasStack: false, needsNew: false });
      }
      if (names.length > 0) _throwsUnions.push(names);
    };
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'FuncDecl') _collectThrows(n.throwsTypes ?? []);
      if (n?.kind === 'ClassDecl') {
        for (const m of (n.members ?? [])) {
          if (m.kind === 'Method') _collectThrows(m.throwsTypes ?? []);
        }
      }
    }
    // `spawn throws T { ... }` makes T a throws class too: the worker stores
    // the payload in env->result, and the join releases it through the
    // TscError _base cascade — the class needs a _free (#354)
    const _walkSpawnThrows = (n: unknown, depth: number) => {
      if (!n || typeof n !== 'object' || depth > 14) return;
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'Spawn' && Array.isArray(nd.throwsTypes)) {
        _collectThrows(nd.throwsTypes as TypeAnn[]);
      }
      for (const k of Object.keys(nd)) {
        const v = nd[k];
        if (Array.isArray(v)) {
          for (const c of v) if (c && typeof c === 'object') _walkSpawnThrows(c, depth + 1);
        } else if (v && typeof v === 'object' && typeof (v as { kind?: string }).kind === 'string') {
          _walkSpawnThrows(v, depth + 1);
        }
      }
    };
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n) _walkSpawnThrows(n, 0);
    }
    // `throw new X(...)` and `catch (e: X)` make X a throws class too — in async
    // context unconditionally (a direct throw inside an async try stores the
    // payload in a Result slot and the catch binds it, so the class needs
    // _base/_new/_free like a throws signature class, #355); synchronously only
    // for a ctor-less class thrown with arguments (#357) — classes with a
    // constructor keep their ordinary emission (full constructor body);
    // switching those to the throws model would silently drop constructor field
    // assignments. `Error` normalizes to TscError — never registered.
    const _FN_KINDS = new Set(['FuncDecl', 'FuncExpr', 'Arrow', 'Method']);
    // Top level counts as async context when the program itself awaits (the
    // whole main becomes an async state machine in that case).
    const _hasTopLevelAwait = (n: unknown, depth: number): boolean => {
      if (!n || typeof n !== 'object' || depth > 14) return false;
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'Await') return true;
      if (_FN_KINDS.has(nd.kind as string)) return false; // don't descend into functions
      for (const k of Object.keys(nd)) {
        if (k === 'parent') continue;
        const v = nd[k];
        if (Array.isArray(v)) {
          for (const c of v) if (_hasTopLevelAwait(c, depth + 1)) return true;
        } else if (v && typeof v === 'object' && typeof (v as { kind?: string }).kind === 'string') {
          if (_hasTopLevelAwait(v, depth + 1)) return true;
        }
      }
      return false;
    };
    let _topLevelAsync = false;
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n && _hasTopLevelAwait(n, 0)) { _topLevelAsync = true; break; }
    }
    // Ctor-less top-level classes: only those may be auto-registered as
    // throws classes by a synchronous throw — a class with a constructor
    // keeps its ordinary emission (its ctor body must keep running).
    const _ctorlessClasses = new Set<string>();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'ClassDecl' && !(n.members ?? []).some((m: ClassMember) => m.kind === 'Method' && m.name === 'constructor')) {
        _ctorlessClasses.add(n.name);
      }
    }
    const _walkThrowCatchClasses = (n: unknown, depth: number, inAsync: boolean) => {
      if (!n || typeof n !== 'object' || depth > 14) return;
      const nd = n as Record<string, unknown>;
      if (nd.kind === 'FuncDecl' || nd.kind === 'FuncExpr' || nd.kind === 'Arrow') {
        inAsync = nd.async === true;
      } else if (nd.kind === 'Method') {
        inAsync = Array.isArray(nd.modifiers) && (nd.modifiers as string[]).includes('async');
      }
      if (inAsync) {
        if (nd.kind === 'TryCatch' && Array.isArray(nd.catches)) {
          for (const c of nd.catches as { typeAnn?: TypeAnn | null }[]) {
            const t = c?.typeAnn;
            if (t?.kind === 'TypeRef' && t.name && t.name !== 'Error') _collectThrows([t]);
          }
        }
        if (nd.kind === 'Throw') {
          const v = nd.value as { kind?: string; name?: unknown } | undefined;
          if (v?.kind === 'New' && typeof v.name === 'string' && v.name !== 'Error') {
            _collectThrows([{ kind: 'TypeRef', name: v.name } as TypeRef]);
          }
        }
      } else if (nd.kind === 'Throw') {
        // #357: a synchronous `throw new X(args...)` with arguments also needs
        // X registered — a ctor-less class would otherwise hit the "no
        // constructor" error with nowhere for the args to go. Only ctor-less
        // classes: a class with a constructor keeps its ordinary emission.
        const v = nd.value as { kind?: string; name?: unknown; args?: unknown[] } | undefined;
        if (
          v?.kind === 'New' && typeof v.name === 'string' && v.name !== 'Error' &&
          Array.isArray(v.args) && v.args.length > 0 && _ctorlessClasses.has(v.name)
        ) {
          _collectThrows([{ kind: 'TypeRef', name: v.name } as TypeRef]);
        }
      }
      // `Promise.reject(new X(...))` makes X a throws class in any context —
      // the rejection payload flows through the Promise error slot exactly
      // like a thrown value (same _base/_new/_free machinery).
      if (nd.kind === 'Call') {
        const callee = nd.callee as { kind?: string; prop?: unknown; object?: unknown } | undefined;
        if (callee?.kind === 'Member' && callee.prop === 'reject' && (callee.object as { name?: unknown } | undefined)?.name === 'Promise') {
          const a0 = (nd.args as unknown[] | undefined)?.[0];
          const first = (a0 && typeof a0 === 'object' ? ((a0 as { expr?: unknown }).expr ?? a0) : undefined) as { kind?: string; name?: unknown } | undefined;
          if (first?.kind === 'New' && typeof first.name === 'string' && first.name !== 'Error' && _ctorlessClasses.has(first.name)) {
            _collectThrows([{ kind: 'TypeRef', name: first.name } as TypeRef]);
          }
        }
      }
      for (const k of Object.keys(nd)) {
        const v = nd[k];
        if (Array.isArray(v)) {
          for (const c of v) if (c && typeof c === 'object') _walkThrowCatchClasses(c, depth + 1, inAsync);
        } else if (v && typeof v === 'object' && typeof (v as { kind?: string }).kind === 'string') {
          _walkThrowCatchClasses(v, depth + 1, inAsync);
        }
      }
    };
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n) _walkThrowCatchClasses(n, 0, _topLevelAsync);
    }
    // Determine hasMessage/hasStack for each throws class; also check all classes for embedded stack
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'ClassDecl') {
        const fields = (n.members ?? []).filter((m: { kind: string }) => m.kind === 'Field');
        const hasStack = fields.some((f: ClassMember): f is Field => f.kind === 'Field' && f.name === 'stack');
        if (hasStack && ctx._cap('os') === false) {
          throw ctx.errorCode('E304', null, { detail: `Error stack traces are not supported on embedded targets (${ctx._targetName})` });
        }
        const info = ctx._throwsClasses.get(n.name);
        if (info) {
          info.hasMessage = fields.some((f: ClassMember): f is Field => f.kind === 'Field' && f.name === 'message');
          info.hasStack = hasStack;
        }
      }
    }
    // Determine needsNew: walk AST for throw new X() nodes
    const _thrownClasses = new Set<string>();
    // Classes constructed with at least one argument (`new X(msg)`): a
    // ctor-less `extends Error` class needs the synthesized X_new to receive
    // the message — otherwise the brace `{0}` initializer drops it silently
    const _ctorCallClasses = new Set<string>();
    const _walkThrows = (n: unknown) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) { n.forEach(_walkThrows); return; }
      const nd = n as Record<string, unknown>;
      const val = nd.value as Record<string, unknown> | undefined;
      if (nd.kind === 'Throw' && val?.kind === 'New') _thrownClasses.add(val.name as string);
      if (nd.kind === 'New' && typeof nd.name === 'string' && Array.isArray(nd.args) && (nd.args as unknown[]).length > 0) {
        _ctorCallClasses.add(nd.name);
      }
      for (const k of Object.keys(nd)) {
        if (k !== 'parent') { const v = nd[k]; if (v && typeof v === 'object') _walkThrows(v); }
      }
    };
    for (const node of ast.body) _walkThrows(node);
    ctx._ctorCallClasses = _ctorCallClasses;
    // For each union: if any member thrown → all get needsNew
    for (const union of _throwsUnions) {
      if (union.some((name: string) => _thrownClasses.has(name))) {
        for (const name of union) {
          const info = ctx._throwsClasses.get(name);
          if (info) info.needsNew = true;
        }
      }
    }

    // Pre-scan: collect names used as decorators (so we can suppress C emission for those functions)
    ctx._decoratorFns = new Map();   // name → FuncDecl AST
    ctx._decoratorNames = new Set(); // all names used with @
    ctx._platformSkipped = new Map(); // name → allowed platforms (for error reporting)
    {
      const scanDecs = (decs: Decorator[] | undefined) => { for (const d of (decs ?? [])) ctx._decoratorNames.add(d.name); };
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'ClassDecl') {
          scanDecs(n.decorators);
          for (const m of (n.members ?? [])) scanDecs(m.decorators);
        }
        if (n?.kind === 'FuncDecl') scanDecs(n.decorators);
      }
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'FuncDecl' && n.name && (n.isDecorator || ctx._decoratorNames.has(n.name))) {
          ctx._decoratorFns.set(n.name, n);
        }
      }
    }

    // Pre-scan: warn on decorators that are neither built-in nor user-defined
    // (#233). Unknown names used to be silently ignored — the declaration
    // compiled without them. W015; the strict rule no-unknown-decorator
    // escalates to E420. Dotted names ('@a.b') are always unknown: every
    // built-in is flat, and 'decorator function' names cannot contain a dot.
    {
      const BUILTIN_DECORATORS = new Set(['static', 'readonly', 'platform', 'struct', 'pool', 'heap', 'arena', 'alloc', 'packed', 'align', 'isr', 'stack']);
      const checkDecs = (decs: Decorator[] | undefined, host: unknown) => {
        for (const d of decs ?? []) {
          if (BUILTIN_DECORATORS.has(d.name) || ctx._decoratorFns.has(d.name)) continue;
          if (ctx._strictRules?.has('no-unknown-decorator')) {
            ctx.errorCode('E420', host, { name: d.name });
          } else {
            ctx.warnCode('W015', host, { name: d.name });
          }
        }
      };
      try {
        for (const node of ast.body) {
          const n = node.kind === 'Export' ? node.decl : node;
          if (n?.kind === 'ClassDecl') {
            checkDecs(n.decorators, n);
            for (const m of (n.members ?? [])) checkDecs(m.decorators, m);
          }
          if (n?.kind === 'FuncDecl') checkDecs(n.decorators, n);
        }
      } catch (e) {
        // Pre-scan throws outside Phase B — bag it the same way so the
        // rendered output keeps the `error[E420]:` header (runner contract)
        if ((e as Record<string, unknown>)?.isTscError) {
          const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
          bag.isTscErrorBag = true;
          bag.errors = [e];
          throw bag;
        }
        throw e;
      }
    }

    // Pre-scan: detect HashMap capacity violations (capacity overflow takes priority over platform error)
    ctx._hmCapViolations = new Map(); // varName → { count, cap }
    {
      const _hmDecls = new Map(); // varName → capacityNum
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'VarDecl' && n.init?.kind === 'New' && n.init.name === 'HashMap') {
          const capLit = n.init.args?.[0]?.expr;
          const capNum = capLit?.kind === 'Literal' && capLit.litType === 'number' ? parseInt(capLit.value) : 0;
          if (capNum > 0) _hmDecls.set(n.name, { count: 0, cap: capNum });
        }
        if (n?.kind === 'ExprStmt' && n.expr?.kind === 'Call') {
          const callee = n.expr.callee;
          if (callee?.kind === 'Member' && callee.prop === 'set' && callee.object?.kind === 'Ident') {
            const info = _hmDecls.get(callee.object.name);
            if (info) {
              info.count++;
              if (info.count > info.cap && !ctx._hmCapViolations.has(callee.object.name)) {
                ctx._hmCapViolations.set(callee.object.name, { count: info.count, cap: info.cap });
              }
            }
          }
        }
      }
    }

    // Pre-scan: collect variable names referenced by top-level functions
    // These must become static globals (accessible from function scope).
    // Shared with semantics.ts (W013) — see func-ref-vars.ts for the rules.
    ctx._funcRefVars = collectFuncRefVars(ast);

    // #352 (W017): top-level variable names — long-lived storage targets for
    // the transient-string diagnostic on allocator 'static' profiles.
    ctx._topLevelVarNames = collectTopLevelVarNames(ast);

    // #298 s3: top-level `var` loop bindings captured by arrows are a single
    // module-scope cell (TS var semantics) — promote them to static globals
    // the way stage 2 does for plain top-level vars. Symbols are defined NOW
    // (root scope) so closure hoisting at any statement resolves them to a
    // direct global reference; the C definitions are flushed after Phase A
    // (class typedefs they may reference are emitted by then). Type must be
    // statically derivable here (annotation, literal init, or a typed
    // iterable); otherwise the binding keeps the snapshot semantics.
    const _loopVarGlobals: { name: string; ctype: string }[] = [];
    {
      const _topDeclInfo = new Map<string, { typeAnn?: TypeAnn | null; init?: { kind?: string; elems?: { expr?: Expression; spread?: boolean }[] } | null }>();
      for (const sn of ast.body) {
        const sd = sn.kind === 'Export' ? sn.decl : sn;
        if (sd?.kind === 'VarDecl' && sd.name) _topDeclInfo.set(sd.name, { typeAnn: sd.typeAnn, init: sd.init });
      }
      const _badCtype = (ct: string | null | undefined): boolean =>
        !ct || ct === 'unknown' || ct === 'tsc_unknown' || ct === 'void';
      const _safeInfer = (e: Expression | null | undefined): string | null => {
        if (!e) return null;
        try {
          const ct = ctx.inferType(e);
          return _badCtype(ct) ? null : ct;
        } catch { return null; }
      };
      // Element ctype of a for-of iterable, derived without visiting bodies
      const _iterElemCtype = (iter: Expression | null | undefined): string | null => {
        if (iter?.kind !== 'Ident') return null;
        const info = _topDeclInfo.get(iter.name);
        if (!info) return null;
        const ta = info.typeAnn as (TypeRef & { typeArgs?: TypeAnn[] }) | (TypeArray & { element?: TypeAnn }) | null | undefined;
        if (ta?.kind === 'TypeRef' && ta.name === 'Array' && ta.typeArgs?.[0]) {
          try { return ctx.resolveType(ta.typeArgs[0]); } catch { return null; }
        }
        if (ta?.kind === 'TypeArray' && ta.element) {
          try { return ctx.resolveType(ta.element); } catch { return null; }
        }
        const elems = info.init?.elems;
        if (info.init?.kind === 'ArrayLit' && elems?.length && !elems[0].spread) {
          return _safeInfer(elems[0].expr ?? null);
        }
        return null;
      };
      const _promote = (name: string, ct: string | null) => {
        if (!ct || _badCtype(ct)) return;
        if (!ctx._funcRefVars?.has(name)) return;
        const _cname = ctx._modulePrefix ? (ctx._modulePrefix + name) : name;
        ctx.define(name, { ctype: ct, varKind: 'var', _promotedGlobal: true, _loopVarGlobal: true, _cAlias: _cname });
        _loopVarGlobals.push({ name, ctype: ct });
      };
      const _scanVarLoops = (nd: unknown) => {
        if (!nd || typeof nd !== 'object') return;
        if (Array.isArray(nd)) { nd.forEach(_scanVarLoops); return; }
        const n = nd as Record<string, unknown>;
        if (n.kind === 'FuncDecl' || n.kind === 'ExtensionFunc' || n.kind === 'ClassDecl'
            || n.kind === 'Arrow' || n.kind === 'FuncExpr') return;
        if (n.kind === 'For') {
          const _addDecl = (d: Record<string, unknown> | null | undefined) => {
            if (d?.kind !== 'VarDecl' || d.varKind !== 'var' || typeof d.name !== 'string') return;
            const ct = d.typeAnn ? (() => { try { return ctx.resolveType(d.typeAnn as TypeAnn); } catch { return null; } })()
              : _safeInfer(d.init as Expression | null | undefined);
            _promote(d.name, ct ?? null);
          };
          const init = n.init as Record<string, unknown> | null | undefined;
          if (init?.kind === 'VarDecls') for (const d of (init.decls as Record<string, unknown>[] | undefined) ?? []) _addDecl(d);
          else _addDecl(init);
        } else if (n.kind === 'ForOf') {
          const bind = n.binding as (Record<string, unknown> & { typeAnn?: TypeAnn }) | null | undefined;
          if (bind?.kind === 'Ident' && n.varKind === 'var' && typeof bind.name === 'string') {
            const ct = bind.typeAnn ? (() => { try { return ctx.resolveType(bind.typeAnn!); } catch { return null; } })()
              : _iterElemCtype(n.iterable as Expression | null | undefined);
            _promote(bind.name, ct ?? null);
          }
        }
        for (const v of Object.values(n)) {
          if (v && typeof v === 'object') _scanVarLoops(v);
        }
      };
      for (const sn of ast.body) {
        const sd = sn.kind === 'Export' ? sn.decl : sn;
        if (sd) _scanVarLoops(sd);
      }
    }

    // Hoisting (#295 v2a): index not-yet-processed top-level functions by
    // name. Built before ANY emission phase can run exprToC (Phase A.0 static
    // splits may reference later functions) so forward pulls always resolve.
    ctx._pendingFuncs = new Map();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if ((n?.kind === 'FuncDecl' || n?.kind === 'FuncOverload') && n.name) {
        const group = ctx._pendingFuncs.get(n.name) ?? [];
        group.push(node);
        ctx._pendingFuncs.set(n.name, group);
      }
    }

    // #398 Ф2: names of all async functions, collected before ANY emission
    // phase — Phase A.0 funcRef VarDecls are visited before the functions
    // themselves are emitted, so an async-call guard keyed on _asyncFuncs
    // (populated during function emission) would miss them.
    ctx._asyncFuncNames = new Set();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'FuncDecl' && n.async && n.name) ctx._asyncFuncNames.add(n.name);
    }

    // Pre-scan: register function signatures referenced by ReturnType<typeof fn> / Parameters<typeof fn>
    //   TypeAliases in Phase A need these symbols. Only register functions actually referenced
    //   by utility-type TypeAliases to avoid interfering with normal function codegen.
    {
      const _collectTypeofNames = (n: unknown, acc: Set<string>) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach((x: unknown) => _collectTypeofNames(x, acc)); return; }
        const nd = n as Record<string, unknown>;
        if (nd.kind === 'TypeTypeof' && typeof nd.name === 'string') acc.add(nd.name);
        for (const k of Object.keys(nd)) {
          if (k === 'parent') continue;
          const v = nd[k];
          if (v && typeof v === 'object') _collectTypeofNames(v, acc);
        }
      };
      const typeofNames = new Set<string>();
      for (const node of ast.body) {
        const n = node.kind === 'Export' ? node.decl : node;
        if (n?.kind === 'TypeAlias') {
          const ut = n.typeAnn;
          if (ut?.kind === 'TypeRef' && (ut.name === 'ReturnType' || ut.name === 'Parameters')) {
            _collectTypeofNames(ut, typeofNames);
          }
        }
      }
      if (typeofNames.size > 0) {
        for (const node of ast.body) {
          const n = node.kind === 'Export' ? node.decl : node;
          if (n?.kind === 'FuncDecl' && n.name && typeofNames.has(n.name)) {
            const existing = ctx.lookup(n.name);
            if (!existing) {
              ctx.define(n.name, {
                ctype: n.returnType ? ctx.resolveType(n.returnType) : 'void',
                funcName: n.name,
                params: n.params ?? [],
                returnType: n.returnType ?? null,
              });
            }
          }
        }
      }
    }

    // Pre-scan: collect all struct-emitting type names for mutual recursion support.
    //   When type A references type B via pointer and B hasn't been emitted yet,
    //   we forward-declare B so the C compiler knows the type exists.
    ctx._allStructNames = new Set();
    ctx._forwardDeclared = new Set();
    ctx._userClassPre = new Map();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (!n) continue;
      const prefix = ctx._modulePrefix ?? '';
      if (n.kind === 'ClassDecl') {
        ctx._allStructNames.add(prefix + n.name);
        // #359 item 1: name-level pre-registration of user classes — a
        // nullable field type (X | null → X*) must resolve against classes
        // declared LATER in the source (mutual recursion) before Phase A
        // registers them. Keyed by source name and cname alike.
        if (!(n.typeParams as unknown[])?.length) {
          // #405: isPool rides along so pointer-form lookups (_isArcPtrType)
          // can exclude pool classes BEFORE Phase A registers them — a pool
          // ref is `X *` too but has no refcount header to retain/release.
          // @alloc(pool) desugars the same way as in class.ts.
          const isPool = !!(n.decorators as { name: string; args?: unknown[] }[] | undefined)?.some(
            (d) => d.name === 'pool' || (d.name === 'alloc' && ctx._allocStrategy(d as never) === 'pool'));
          const info = { cname: prefix + n.name, isHeap: ctx._isPtrAlloc(n.decorators), isPool };
          ctx._userClassPre.set(n.name, info);
          ctx._userClassPre.set(prefix + n.name, info);
        }
      } else if (n.kind === 'Interface') {
        const hasMethods = (n.members ?? []).some((m: { kind: string }) => m.kind === 'MethodSig');
        if (!hasMethods) ctx._allStructNames.add(prefix + n.name);
      } else if (n.kind === 'TypeAlias' && n.typeAnn?.kind === 'TypeObject') {
        const hasMethod = n.typeAnn.fields.some((f: { isMethod?: boolean }) => f.isMethod);
        if (!hasMethod) ctx._allStructNames.add(prefix + n.name);
      }
    }

    // Phase A: Process type declarations (classes, interfaces, type aliases, enums)
    //   Ensures all type metadata is registered before any function body codegen,
    //   enabling forward references and a future monomorphization pre-pass.
    const _isTypeDecl = (node: typeof ast.body[number]): boolean => {
      const decl = node.kind === 'Export' ? node.decl : node;
      if (!decl) return false;
      return decl.kind === 'ClassDecl' || decl.kind === 'Interface' ||
             decl.kind === 'TypeAlias' || decl.kind === 'Enum';
    };

    // Phase A.0: Process funcRef VarDecls that decorator wrappers may reference.
    //   These static globals must be emitted before class methods (C: declaration before use).
    //   Only process VarDecls in _funcRefVars — others stay in source order (Phase B).
    //   Runtime split-init assignments are DEFERRED to the node's source position
    //   (hoisting #295 v2a: a use before the declaration line must observe the
    //   zero-init value, not an early assignment).
    //   EXCEPT class-instance `new` initializers (#298 s2): their folding needs
    //   the classes registry (field defaults, monomorphization), which the type
    //   phase below populates. Emit those at their source position in Phase B;
    //   the fwd-declaration section covers methods that reference them earlier.
    const _classNewNames = new Set<string>();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'ClassDecl') _classNewNames.add(n.name);
    }
    const _processedVarDecls = new Set<unknown>();
    ctx._processedVarDecls = _processedVarDecls as Set<Stmt>;
    ctx._deferredStaticInits = new Map();
    for (const node of ast.body) {
      const n = node.kind === 'Export' ? node.decl : node;
      if (n?.kind === 'VarDecl' && n.name && ctx._funcRefVars?.has(n.name)
          && !(n.init?.kind === 'New' && _classNewNames.has(n.init.name))) {
        _processedVarDecls.add(node);
        if (n !== node) _processedVarDecls.add(n); // dispatch sees the unwrapped decl
        try {
          ctx.visitTopLevel(node);
        } catch (e) {
          if ((e as Record<string, unknown>)?.isTscError) {
            ctx._errors.push(e as TscError);
            if (ctx._errors.length >= ctx._maxErrors) break;
          } else {
            throw e;
          }
        }
      }
    }

    for (const node of ast.body) {
      if (!_isTypeDecl(node)) continue;
      try {
        ctx.visitTopLevel(node);
      } catch (e) {
        if ((e as Record<string, unknown>)?.isTscError) {
          ctx._errors.push(e as TscError);
          if (ctx._errors.length >= ctx._maxErrors) break;
        } else {
          throw e;
        }
      }
    }

    // Pre-check: value cycles through class fields (#355 item 8). A by-value
    // field embeds its storage — a plain class field does; a nullable one of
    // a user class is pointer-shaped (X*, #359 item 1) and does not. A cycle
    // of embedded fields would need infinite storage; it used to compile
    // silently into an opt_ typedef over an incomplete struct — uncompilable
    // C with no diagnostic. Pointer-shaped fields (@heap X*, nullable user
    // class X*, Ref/Arc/Weak, collections) break cycles and stay legal. Graph
    // nodes are C names; edges come from field type annotations plus the
    // embedded superclass. Generic instantiations are out of scope here —
    // their mono layouts are emitted on demand.
    {
      const _valueEmbedded = (t: unknown): string[] => {
        const tt = t as TypeAnn | null | undefined;
        if (!tt || typeof tt !== 'object') return [];
        if (tt.kind === 'TypeRef') {
          if ((tt as TypeRef).typeArgs?.length) return [];
          const e = ctx.classes.get((tt as TypeRef).name);
          if (!e || e._isHeap) return [];
          return [e._cname ?? (tt as TypeRef).name];
        }
        if (tt.kind === 'TypeUnion') {
          const leaves = ctx.flattenUnion(tt).filter((x: TypeAnn) =>
            !(x.kind === 'TypeRef' && (x.name === 'null' || x.name === 'undefined')) &&
            !(x.kind === 'TypeLiteral' && (x as { value?: string }).value === 'null'));
          if (leaves.length === 1) {
            // #359 item 1: a nullable FIELD of a user (non-@heap) class is
            // pointer-shaped (X*) — the field owns its heap block, so it is
            // not an embedded value edge and recursion through it is legal.
            const leaf = leaves[0] as TypeRef;
            const leafEntry = leaf.kind === 'TypeRef' && !leaf.typeArgs?.length ? ctx.classes.get(leaf.name) : null;
            if (leafEntry?._userClass && !leafEntry._isHeap && !leafEntry.isTuple) return [];
            return _valueEmbedded(leaves[0]);
          }
          return []; // multi-leaf runtime unions are boxed, not embedded
        }
        if (tt.kind === 'TypeObject') {
          return ((tt as { fields?: { typeAnn?: unknown }[] }).fields ?? [])
            .flatMap((f) => _valueEmbedded(f.typeAnn));
        }
        if (tt.kind === 'TypeTuple') {
          return ((tt as { elements?: unknown[] }).elements ?? []).flatMap(_valueEmbedded);
        }
        return []; // TypeArray (collection struct), TypePointer, literals — not by-value
      };
      const adj = new Map<string, string[]>();
      for (const [nm, e] of ctx.classes) {
        const cn = e._cname ?? nm;
        if (adj.has(cn)) continue; // cname and source-name keys point at one entry
        const outs: string[] = [];
        const sup = e.superClass;
        if (sup && sup !== 'Error' && ctx.classes.has(sup)) {
          const se = ctx.classes.get(sup)!;
          if (!se._isHeap) outs.push(se._cname ?? sup);
        }
        for (const f of (e.fields ?? []) as { typeAnn?: unknown }[]) {
          outs.push(..._valueEmbedded(f.typeAnn));
        }
        if (outs.length > 0) adj.set(cn, outs);
      }
      const color = new Map<string, number>(); // 1 = on stack, 2 = done
      const stack: string[] = [];
      const dfs = (u: string): string[] | null => {
        color.set(u, 1);
        stack.push(u);
        for (const v of adj.get(u) ?? []) {
          if (color.get(v) === 1) return [...stack.slice(stack.indexOf(v)), v];
          if (color.get(v) !== 2) {
            const cyc = dfs(v);
            if (cyc) return cyc;
          }
        }
        stack.pop();
        color.set(u, 2);
        return null;
      };
      try {
        for (const cn of adj.keys()) {
          if (color.get(cn) === 2) continue;
          const cyc = dfs(cn);
          if (cyc) ctx.errorCode('E129', null, { cycle: cyc.join(' -> ') });
        }
      } catch (e) {
        // Pre-scan throws outside Phase B — bag it the same way so the
        // rendered output keeps the `error[E129]:` header (runner contract)
        if ((e as Record<string, unknown>)?.isTscError) {
          const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
          bag.isTscErrorBag = true;
          bag.errors = [e];
          throw bag;
        }
        throw e;
      }
      // #375: reuse the value-dependency graph for typedef ordering — class
      // struct blocks are assigned to their placeholder slots along these
      // edges at emit() time (deps before dependents).
      ctx._valueEdges = adj;
    }

    // #471: module-level `var` hoisting scan. Runs after Phase A (class/alias
    // registries populated — resolveType and _pendingFuncs are accurate) and
    // before the statics flush below — hoisted cells ride the same
    // `static T name;` zero-init emission. E430 throws are bagged like E129
    // so the rendered output keeps the `error[E430]:` header (runner contract).
    try {
      const _moduleHoisted = scanVarHoist(ctx, ast.body as Stmt[]);
      if (_moduleHoisted.size > 0) {
        ctx._varHoistPreDecls = _moduleHoisted;
        for (const [_mname, _mct] of _moduleHoisted) {
          // #298 s1 owns these names (closure-referenced promoted globals).
          if (ctx._funcRefVars.has(_mname)) continue;
          const _mexisting = ctx.lookup(_mname);
          if (_mexisting && (_mexisting._loopVarGlobal === true || _mexisting._promotedGlobal === true)) {
            // #298 s3 already promoted this name — its zero-init static is
            // flushed below; extend the entry instead of redefining it.
            _mexisting._hoistedVar = true;
            continue;
          }
          // Double-push guard: a name can't land in the statics flush twice.
          if (_loopVarGlobals.some((g) => g.name === _mname)) continue;
          const _mcname = ctx._modulePrefix ? (ctx._modulePrefix + _mname) : _mname;
          _loopVarGlobals.push({ name: _mname, ctype: _mct });
          ctx.define(_mname, { ctype: _mct, varKind: 'var', _hoistedVar: true, _cAlias: _mcname });
        }
      }
    } catch (e) {
      if ((e as Record<string, unknown>)?.isTscError) {
        const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
        bag.isTscErrorBag = true;
        bag.errors = [e];
        throw bag;
      }
      throw e;
    }

    // #298 s3: flush the promoted `var` loop-binding globals after the type
    // phase — class typedefs they reference are registered by now. Zero-init
    // statics: the runtime value is assigned by the loop init inside main
    // (TS var hoisting reads `undefined` before the loop; a zeroed cell is
    // the numeric-neutral analogue).
    if (_loopVarGlobals.length > 0) {
      for (const g of _loopVarGlobals) {
        const _cname = ctx._modulePrefix ? (ctx._modulePrefix + g.name) : g.name;
        ctx.topLevel.push(`static ${g.ctype} ${_cname};`);
        ctx.addFwd(`static ${g.ctype} ${_cname};`);
      }
      ctx.topLevel.push('');
    }

    // Monomorphization pre-pass: Walk the AST to find explicit generic class
    // demands (TypeRef + New) and emit mono classes before function codegen.
    // Skips generic class/function bodies (they're templates, not concrete code).
    // Nested demands (e.g., Wrapper<U> contains Box<U>) are handled recursively
    // by emitMonoClass → resolveType → ensureMonoClass.
    {
      const _scanMono = (n: unknown) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { n.forEach(_scanMono); return; }
        const nd = n as Record<string, unknown>;
        // Skip generic declarations — their bodies are templates, not concrete code
        if (nd.kind === 'ClassDecl' && (nd.typeParams as unknown[])?.length) return;
        if (nd.kind === 'FuncDecl' && (nd.typeParams as unknown[])?.length) return;
        // Collect demands from non-generic code
        if (nd.kind === 'TypeRef' && typeof nd.name === 'string' && ctx._genericClasses?.has(nd.name)) {
          const typeArgs = (nd.typeArgs as TypeAnn[]) ?? [];
          if (typeArgs.length > 0) ctx.ensureMonoClass(nd.name, typeArgs);
        }
        if (nd.kind === 'New' && typeof nd.name === 'string' && ctx._genericClasses?.has(nd.name)) {
          const typeArgs = (nd.typeArgs as TypeAnn[]) ?? [];
          ctx.ensureMonoClass(nd.name, typeArgs);
        }
        // Recurse (skip parent to avoid cycles)
        for (const key of Object.keys(nd)) {
          if (key === 'parent') continue;
          const child = nd[key];
          if (child && typeof child === 'object') _scanMono(child);
        }
      };
      for (const node of ast.body) _scanMono(node);
    }

    // #298 s3: top-level statements don't pass through visitBlock, so seed
    // the literal-heapify marks here: literal-backed arrays that receive
    // `push` anywhere at top level heap-copy their elements at declaration
    // (push on the static C literal would realloc non-heap storage — UB).
    {
      const _litArrays = new Set<string>();
      // #360: a top-level `let b = a` moves the literal's handle — `push` on
      // the alias must heapify the ROOT literal's declaration (same rule as
      // the block-level pre-scan in preScanNestedFns).
      const _aliasOf = new Map<string, string>();
      const _resolveAlias = (nm: string): string => {
        let root = nm;
        for (let guard = 0; guard < 32; guard++) {
          const nxt = _aliasOf.get(root);
          if (!nxt) break;
          root = nxt;
        }
        return root;
      };
      for (const node of ast.body) {
        const n = (node.kind === 'Export' ? node.decl : node) as { kind?: string; name?: string; init?: { kind?: string; name?: string; elems?: { spread?: boolean }[] } } | undefined;
        if (n?.kind === 'VarDecl' && n.name && n.init?.kind === 'ArrayLit'
            && (n.init.elems?.length ?? 0) > 0 && !(n.init.elems ?? []).some((e) => e.spread)) {
          _litArrays.add(n.name);
          _aliasOf.delete(n.name); // re-binding shadows any earlier alias
        } else if (n?.kind === 'VarDecl' && n.name && n.init?.kind === 'Ident' && n.init.name
            && (_litArrays.has(n.init.name) || _aliasOf.has(n.init.name))) {
          _aliasOf.set(n.name, _resolveAlias(n.init.name));
        }
      }
      const _rootMarks = new Set<string>();
      if (_litArrays.size > 0) {
        const walk = (nd: unknown): void => {
          if (!nd || typeof nd !== 'object') return;
          if (Array.isArray(nd)) { for (const x of nd) walk(x); return; }
          const o = nd as Record<string, unknown>;
          if (o.kind === 'Member' && o.prop === 'push' && (o.object as Record<string, unknown> | undefined)?.kind === 'Ident') {
            const nm = (o.object as { name?: string }).name;
            const root = nm ? _resolveAlias(nm) : null;
            if (nm && root && _litArrays.has(root)) _rootMarks.add(root);
          }
          for (const key of Object.keys(o)) {
            if (key === 'parent') continue;
            const child = o[key];
            if (child && typeof child === 'object') walk(child);
          }
        };
        for (const node of ast.body) walk(node);
      }
      ctx._litHeapifyStack.push(_rootMarks);
    }

    // Phase B: Process functions, imports, and everything else.
    // W014 (#320): ambient '.ok'-read set for top-level statements (they
    // don't pass through emitFuncBody). Program-wide on purpose: a hit can
    // only suppress a warning, so this stays false-positive-free; each
    // function body gets its own set in emitFuncBody.
    ctx._fnOkReads = ctx._collectOkReads(ast.body);
    ctx._resultUnwrapWarned = new Set<string>();
    // W015 (#347): ambient member-read set for top-level statements (same
    // suppression-only safety argument as _fnOkReads above).
    ctx._fnMemberReads = ctx._collectMemberReads(ast.body);
    ctx._duUnwrapWarned = new Set<string>();

    // Hoisting support (#295 v2a): forward references pull pending functions
    // on demand (ctx.tryPullPendingFunc); the main loop skips what a pull
    // already emitted. (_pendingFuncs is built before Phase A.0.)
    for (const node of ast.body) {
      if (_isTypeDecl(node)) continue;
      if (_processedVarDecls.has(node)) {
        // Hoisting (#295 v2a): flush the deferred runtime init of a static
        // global at its source position (Phase A.0 emitted only the zero-init).
        const _n2 = (node.kind === 'Export' ? node.decl : node) as Stmt | undefined;
        const _deferred = _n2 ? ctx._deferredStaticInits.get(_n2) : undefined;
        if (_deferred !== undefined) {
          ctx._deferredStaticInits.delete(_n2!);
          // #368: a deferred init is a statement list (heap-new temp
          // sequence + assignment), spread it in order.
          (ctx._libraryMode ? ctx._libInitStmts : ctx.mainStmts).push(..._deferred);
        }
        continue;
      }
      if (ctx._processedTopLevel.has(node)) continue;
      ctx._processedTopLevel.add(node);
      try {
        ctx.visitTopLevel(node);
      } catch (e) {
        if ((e as Record<string, unknown>)?.isTscError) {
          ctx._errors.push(e as TscError);
          if (ctx._errors.length >= ctx._maxErrors) break;
        } else {
          throw e;
        }
      }
    }
    if (ctx._errors.length > 0) {
      const bag = new Error('compilation failed') as Error & { isTscErrorBag: boolean; errors: unknown[] };
      bag.isTscErrorBag = true;
      bag.errors = ctx._errors;
      throw bag;
    }

    if (ctx._stackSize != null && ctx._funcStackInfo.size > 0) {
      const _worstCase = new Map();
      const _visiting = new Set();
      const _computeWorst = (astName: string, path: string[]) => {
        if (_worstCase.has(astName)) return _worstCase.get(astName);
        const info = ctx._funcStackInfo.get(astName);
        if (!info) return 0;
        if (_visiting.has(astName)) return 0;
        _visiting.add(astName);
        let calleeMax = 0;
        for (const callee of info.callees) {
          const calleeWorst = _computeWorst(callee, [...path, astName]);
          if (calleeWorst > calleeMax) calleeMax = calleeWorst;
        }
        _visiting.delete(astName);
        const total = info.ownBytes + calleeMax;
        _worstCase.set(astName, total);
        return total;
      };
      const _checked = new Set();
      for (const [cname, info] of ctx._funcStackInfo) {
        if (_checked.has(info.name)) continue;
        _checked.add(info.name);
        const worst = _computeWorst(info.name, []);
        if (worst > ctx._stackSize) {
          throw ctx.errorCode('E305', null, { detail: `worst-case stack depth (${worst} bytes) exceeds stack_size (${ctx._stackSize} bytes) in '${info.name}()'` });
        }
      }
    }
}
