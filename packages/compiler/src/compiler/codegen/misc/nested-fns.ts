// nested-fns.ts — #295 v2b: nested named `function` declarations.
//
// A FuncDecl that is a direct child of a block desugars to a hoisted closure
// binding plus a shared-cell env allocated at scope entry:
//   - captured primitives live IN the env struct; both the enclosing block
//     and the nested function read/write them through `env->name`
//     (`_closureEnvVar` marker) — mutation is shared, TS-true;
//   - classes/arrays/pointers keep their natural pointer representation in
//     the env (shared by construction);
//   - the closure value is a plain `tsc_closure{env, fn}` riding the ARC env
//     machinery from #290 (retain on copy/return, release at scope exit).
//
// Boundaries (v2b, errors below): no nested functions inside closures; a
// nested function may capture only same-block variables and the enclosing
// function's parameters; captured vars need a type annotation or a literal
// initializer. Wider capture graphs arrive with v2c shared-cell arrows.

import type { CodeGenContext } from '../../codegen.js';
import type { Block, FuncDecl, Param, Stmt, VarDecl } from '@tsclang/ast';

// Env created by an enclosing block with nested functions: nested blocks and
// nested function bodies capture through this env instead of allocating
// their own (`ctx._activeEnv`). #298 s4: entries form a chain — `parent` is
// the env this one's `_outer` field points to (null = the root, i.e. the
// current C fn's `env` param); `localName` is the C identifier of the env
// pointer in the current fn ('env' param or a '_blk_envN' block local).
export interface ActiveEnv {
  typeName: string;    // C typedef name of the env struct
  localName: string;   // C identifier of the env pointer in the current fn
  parent: ActiveEnv | null; // env chained via `_outer` (null = fn env param root)
  fields: Set<string>; // cell names living in this env
}

const _BUILTIN_IDENTS = new Set(['true','false','null','undefined','this','self',
  'console','Math','Object','Array','String','Number','Boolean','NaN','Infinity']);

// #473: field names bound by a match arm pattern — exactly what
// _matchPatternBindings ctx.defines. MatchIdent is a wildcard (binds
// nothing); MatchOr/Tuple never reach the binding extractor.
const _armPatternFields = (pat: unknown): string[] => {
  const p = pat as { kind?: unknown; fields?: unknown[] } | null | undefined;
  if (!p || (p.kind !== 'MatchClass' && p.kind !== 'MatchObjLit')) return [];
  return (p.fields ?? []).filter((f): f is string => typeof f === 'string');
};

// Binding-aware free-name scan: Idents not bound by params or any nested
// declaration. Unlike `_findFreeVars`, no symbol lookup — same-block locals
// that are declared later (after the nested function) are still reported,
// which is exactly the hoisting semantics we implement.
function _collectFreeNames(body: unknown, paramNames: string[], out: Set<string>): void {
  const walk = (n: unknown, localDefs: Set<string>) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) walk(x, localDefs); return; }
    const nd = n as Record<string, unknown>;
    if (nd.kind === 'Ident') {
      const nm = nd.name as string;
      if (!paramNames.includes(nm) && !localDefs.has(nm) && !_BUILTIN_IDENTS.has(nm)) out.add(nm);
      return;
    }
    if (nd.kind === 'TemplateLit') return; // raw-source exprs — out of scope for this scan
    // #473: match arm patterns bind their fields (ctx.define in
    // _matchPatternBindings) — a same-named Ident in the arm resolves to the
    // arm binding, not to the enclosing name. Thread the per-case fields
    // into the case subtree scan.
    if (nd.kind === 'Match') {
      for (const c of ((nd.cases as unknown[] | null) ?? [])) {
        const caseDefs = new Set(localDefs);
        for (const f of _armPatternFields((c as Record<string, unknown>)?.pattern)) caseDefs.add(f);
        walk(c, caseDefs);
      }
      return;
    }
    const inner = new Set(localDefs);
    if ((nd.kind === 'VarDecl' || nd.kind === 'FuncDecl') && typeof nd.name === 'string') inner.add(nd.name);
    if (nd.kind === 'Arrow' || nd.kind === 'FuncExpr') {
      for (const pp of ((nd.params as { name?: string }[] | null) ?? [])) {
        if (pp.name) inner.add(pp.name);
      }
    }
    for (const key of Object.keys(nd)) {
      if (key === 'kind') continue;
      const child = nd[key];
      if (child && typeof child === 'object') walk(child, inner);
    }
  };
  walk(body, new Set());
}

interface CellInfo { ctype: string; varKind: 'let' | 'const' | 'var'; fromParam: boolean; fromLoop?: boolean; }

// Ctypes eligible for a shared cell driven by an ARROW capture: primitives and
// String. Classes/arrays keep pointer capture in the arrow env (already
// TS-true mutation visibility) — no cell needed for them.
export const _CELLABLE = new Set(['int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'float', 'double', 'bool', 'char', 'size_t', 'ptrdiff_t', 'String']);

// #295 v2c: collect free names captured by arrows/FuncExprs anywhere in the
// block subtree (except nested FuncDecl bodies — their own block pre-scan
// runs when the deferred body is built). Binding-aware: names shadowed inside
// an arrow body or bound as its params are not reported.
export function _collectArrowCaptures(block: Block, fnNames: Set<string>, out: Set<string>): void {
  // #473: the arm-pattern node sits OUTSIDE the arrow body, so the arm
  // shadow must be threaded through this visit — an arrow inside the arm
  // captures the arm binding (ctx.lookup at emission time), not the
  // function-level name, and must not be promoted into the fn env.
  const EMPTY = new Set<string>();
  const visit = (n: unknown, inArrow: boolean, shadow: ReadonlySet<string>): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x, inArrow, shadow); return; }
    const nd = n as Record<string, unknown>;
    if (nd.kind === 'FuncDecl') return; // own pre-scan handles this subtree
    if (nd.kind === 'Match') {
      for (const c of ((nd.cases as unknown[] | null) ?? [])) {
        const f = _armPatternFields((c as Record<string, unknown>)?.pattern);
        visit(c, inArrow, f.length ? new Set([...shadow, ...f]) : shadow);
      }
      return;
    }
    if ((nd.kind === 'Arrow' || nd.kind === 'FuncExpr') && !((nd.captures as unknown[] | undefined)?.length)) {
      const free = new Set<string>();
      _collectFreeNames(nd.body, ((nd.params as { name?: string }[] | null) ?? []).map((p) => p.name!), free);
      for (const nm of free) if (!fnNames.has(nm) && !shadow.has(nm)) out.add(nm);
    }
    for (const key of Object.keys(nd)) {
      if (key === 'kind') continue;
      const child = nd[key];
      if (child && typeof child === 'object') visit(child, inArrow, shadow);
    }
  };
  visit(block.body, false, EMPTY);
}

export function preScanNestedFns(ctx: CodeGenContext, block: Block, lines: string[], depth: number): (() => void) | null {
  // #295 v2c-2: loop vars flagged by the For visitor become per-iteration
  // cells. Consume unconditionally so a stray map never leaks past this block.
  const loopCells = ctx._pendingLoopCells;
  ctx._pendingLoopCells = null;
  // #298 s3: literal-backed arrays that receive `push` anywhere in this
  // block subtree must be heap-backed from the declaration — push would
  // realloc the static C literal (UB). Fill the block's mark set before any
  // early return below.
  {
    const _litArrays = new Set<string>();
    // #360: `let b = a` moves the literal's handle — a `push` on `b` (or any
    // link of an alias chain) reallocs the same static literal buffer, so the
    // alias must heapify the ROOT literal's declaration, not its own.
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
    for (const s of block.body) {
      if (s.kind === 'VarDecl' && s.name && s.init?.kind === 'ArrayLit'
          && (s.init.elems?.length ?? 0) > 0 && !s.init.elems.some((e: { spread?: boolean }) => e.spread)) {
        _litArrays.add(s.name);
        _aliasOf.delete(s.name); // re-binding shadows any earlier alias
      } else if (s.kind === 'VarDecl' && s.name && s.init?.kind === 'Ident'
          && (_litArrays.has(s.init.name) || _aliasOf.has(s.init.name))) {
        _aliasOf.set(s.name, _resolveAlias(s.init.name));
      }
    }
    const _marks = ctx._litHeapifyStack[ctx._litHeapifyStack.length - 1];
    if (_litArrays.size > 0 && _marks) {
      const walk = (n: unknown): void => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) { for (const x of n) walk(x); return; }
        const nd = n as Record<string, unknown>;
        if (nd.kind === 'Member' && nd.prop === 'push' && (nd.object as Record<string, unknown> | undefined)?.kind === 'Ident') {
          const nm = (nd.object as { name?: string }).name;
          const root = nm ? _resolveAlias(nm) : null;
          if (nm && root && _litArrays.has(root)) _marks.add(root);
        }
        for (const key of Object.keys(nd)) {
          if (key === 'kind') continue;
          const child = nd[key];
          if (child && typeof child === 'object') walk(child);
        }
      };
      walk(block.body);
    }
  }
  const fns = block.body.filter((s: Stmt) => s.kind === 'FuncDecl') as FuncDecl[];
  if (fns.length > 0 && ctx._buildingClosureBody) {
    throw ctx.errorCode('E020', fns[0], { detail: 'nested function declarations inside closures are not supported yet (planned for shared-cell closures)' });
  }
  // #295 v2c / #298 s4: arrows with implicit captures flip to shared cells —
  // including inside closure bodies: the body block allocates its own env
  // (renamed local, chained via `_outer`), so the block env stays lexically
  // reachable there.
  const arrowCaptured = new Set<string>();
  _collectArrowCaptures(block, new Set(fns.map((f: FuncDecl) => f.name)), arrowCaptured);
  if (fns.length === 0 && arrowCaptured.size === 0) return null;
  const I = ' '.repeat(ctx.indent * depth);

  // Duplicate names: two `function f` in one block is not a legal overload set here.
  const seen = new Set<string>();
  for (const fn of fns) {
    if (seen.has(fn.name)) {
      throw ctx.errorCode('E123', fn, { detail: `'${fn.name}' is already declared in this scope` });
    }
    seen.add(fn.name);
  }

  // Block-local VarDecls (direct children) and enclosing-function params are
  // eligible cells. Params are visible only when this block IS the function
  // body block (emitFuncBody marks it before calling visitBlock).
  const blockLocals = new Map<string, VarDecl>();
  for (const s of block.body) {
    if (s.kind === 'VarDecl' && s.name) blockLocals.set(s.name, s);
  }
  const fnParams = ctx._fnBodyParamsForCells;
  const isFnBodyBlock = !!fnParams;
  const paramNames = new Set((fnParams ?? []).map((p: Param) => p.name));

  const activeSaved = ctx._activeEnv;
  const newCells = new Map<string, CellInfo>();
  const allFnNames = new Set(fns.map((f: FuncDecl) => f.name));
  const _scopeIndexOf = (name: string): number => {
    for (let i = ctx.scopes.length - 1; i >= 0; i--) {
      if (ctx.scopes[i].has(name)) return i;
    }
    return -1;
  };
  const _resolveCellType = (vd: VarDecl): string => {
    if (vd.typeAnn) return ctx.resolveType(vd.typeAnn);
    if (vd.init?.kind === 'Literal') return ctx.inferType(vd.init);
    throw ctx.errorCode('E020', vd, { detail: `captured variable '${vd.name}' needs a type annotation to be captured by a nested function` });
  };

  for (const fn of fns) {
    const free = new Set<string>();
    _collectFreeNames(fn.body, (fn.params ?? []).map((p: Param) => p.name), free);
    for (const nm of free) {
      if (allFnNames.has(nm)) continue; // sibling/own binding — reconstructed in the body
      if (activeSaved?.fields.has(nm)) continue; // outer cell — the same env covers it
      if (newCells.has(nm)) continue;
      if (blockLocals.has(nm)) {
        const vd = blockLocals.get(nm)!;
        newCells.set(nm, { ctype: _resolveCellType(vd), varKind: vd.varKind ?? 'let', fromParam: false });
        continue;
      }
      if (isFnBodyBlock && paramNames.has(nm)) {
        const p = fnParams!.find((q: Param) => q.name === nm)!;
        if (!p.typeAnn) {
          throw ctx.errorCode('E020', fn, { detail: `captured parameter '${nm}' needs a type annotation to be captured by a nested function` });
        }
        newCells.set(nm, { ctype: ctx.resolveType(p.typeAnn), varKind: 'let', fromParam: true });
        continue;
      }
      const si = _scopeIndexOf(nm);
      if (si === 0) continue; // global — plain reference, no cell
      if (si < 0) continue;   // unresolved (builtin object props etc.) — semantics already reported real errors
      throw ctx.errorCode('E020', fn, { detail: `nested function '${fn.name}' captures '${nm}' declared in an outer block — only same-block variables and function parameters can be captured` });
    }
  }

  // #295 v2c: arrow-driven cells — captured same-block locals and fn params
  // flip to shared cells (TS-true). Everything else (outer blocks, untyped
  // non-literal inits, complex types, globals) keeps the pre-v2c arrow
  // behavior — arrows worked before, so no new errors here.
  for (const nm of arrowCaptured) {
    if (allFnNames.has(nm) || activeSaved?.fields.has(nm) || newCells.has(nm)) continue;
    if (ctx.lookup(nm)?._cellVar) continue; // already a cell from an outer block
    // #295 v2c-2: loop binding — per-iteration cell (copy-in from the C loop
    // local at block entry; copy-out on the cleanup path for C-style `for`).
    if (loopCells?.has(nm)) {
      const lc = loopCells.get(nm)!;
      if (_CELLABLE.has(lc.ctype)) newCells.set(nm, { ctype: lc.ctype, varKind: 'let', fromParam: true, fromLoop: lc.copyOut });
      continue;
    }
    if (blockLocals.has(nm)) {
      const vd = blockLocals.get(nm)!;
      let ct: string | null = null;
      if (vd.typeAnn) ct = ctx.resolveType(vd.typeAnn);
      else if (vd.init?.kind === 'Literal') ct = ctx.inferType(vd.init);
      if (!ct || !_CELLABLE.has(ct)) continue;
      newCells.set(nm, { ctype: ct, varKind: vd.varKind ?? 'let', fromParam: false });
      continue;
    }
    if (isFnBodyBlock && paramNames.has(nm)) {
      const p = fnParams!.find((q: Param) => q.name === nm)!;
      if (!p.typeAnn) continue;
      const ct = ctx.resolveType(p.typeAnn);
      if (!_CELLABLE.has(ct)) continue;
      newCells.set(nm, { ctype: ct, varKind: 'let', fromParam: true });
    }
  }

  // Env: allocated iff any nested fn needs new cells. All fns of the block
  // share one env (uniform binding/reconstruction shape below).
  let _lastEnvLocal: string | null = null;
  let _lastParentEnv: ActiveEnv | null = null;
  const n = ctx.closureCount++;
  const _pfx = ctx._modulePrefix ?? '';
  const envName = `${_pfx}_nested_${n}_env`;
  if (newCells.size > 0) {
    // #298 s4: the env this block env chains to (`_outer`) — the innermost
    // env in C scope here: an enclosing block env, or the current fn's `env`
    // param (closure / nested-fn body). Null in plain fns and lambdas.
    const parentEnv = activeSaved
      ?? (ctx._envParamType ? { typeName: ctx._envParamType, localName: 'env', parent: null, fields: new Set<string>() } : null);
    // The C local is renamed when it would shadow the fn's `env` param or an
    // enclosing block env local named `env`.
    const envLocal = parentEnv ? `_blk_env${n}` : 'env';
    const envFields: string[] = ['tsc_env_hdr _hdr;'];
    if (parentEnv) envFields.push(`${parentEnv.typeName} *_outer;`);
    const stringCells: string[] = [];
    for (const [nm, cell] of newCells) {
      const ct = cell.ctype;
      if (ct === 'String') { envFields.push(`String ${nm};`); stringCells.push(nm); }
      else if (ct.endsWith(' *')) envFields.push(`${ct}${nm};`);
      else envFields.push(`${ct} ${nm};`);
    }
    ctx.addLambda(`typedef struct { ${envFields.join(' ')} } ${envName};`);
    ctx.addLambda('');
    const destroyFn = `${envName}_destroy`;
    ctx.addLambda(`static void ${destroyFn}(void *_env) {`);
    ctx.addLambda(`    ${envName} *env = (${envName} *)_env;`);
    for (const nm of stringCells) ctx.addLambda(`    tsc_string_release(env->${nm});`);
    // The parent env was retained at allocation — release it when this env
    // dies (ARC, #290 rules). Escaping closures retain this env, which keeps
    // the parent alive through the chain.
    if (parentEnv) ctx.addLambda(`    tsc_env_release(env->_outer);`);
    ctx.addLambda('}');
    ctx.addLambda('');
    // Feed the static env pool estimate (allocator:"static" targets, П1).
    let est = ctx._ptrBytes() * 2;
    if (parentEnv) est += ctx._ptrBytes();
    for (const [, cell] of newCells) est += ctx._stackSizeOf(cell.ctype);
    ctx._envPoolBytes = (ctx._envPoolBytes ?? 0) + est + 8;

    // Scope-entry allocation. The compound literal zero-fills cells — a
    // hoisted call before the declaration line reads zero (documented TDZ
    // divergence, same policy as promoted globals).
    lines.push(`${I}${envName} *${envLocal} = ${ctx._envAlloc()}(sizeof(${envName}));`);
    lines.push(`${I}*${envLocal} = (${envName}){._hdr = {._refcount = 1, ._destroy = ${destroyFn}}${parentEnv ? `, ._outer = ${parentEnv.localName}` : ''}};`);
    if (parentEnv) lines.push(`${I}tsc_env_retain(${parentEnv.localName});`);
    for (const [nm, cell] of newCells) {
      if (cell.fromParam) {
        lines.push(`${I}${envLocal}->${nm} = ${nm};`);
        // The cell's destroy releases its String — the copied-in source (fn
        // param / for-of binding) is only a borrow, so the env must take its
        // own reference (#298 s5: urlParams keys exposed this as heap
        // corruption; rodata literals stay no-op).
        if (cell.ctype === 'String') lines.push(`${I}tsc_string_retain(${envLocal}->${nm});`);
      }
    }
    ctx._registerCleanup(`tsc_env_release(${envLocal})`);
    // Loop cells copy out AFTER the body (LIFO cleanup emission puts these
    // lines before the release above): body mutations reach the C loop local
    // before the header update/test — TS per-iteration semantics.
    for (const [nm, cell] of newCells) {
      if (cell.fromLoop) ctx._registerCleanup(`${nm} = ${envLocal}->${nm}`);
    }
    _lastEnvLocal = envLocal;
    _lastParentEnv = parentEnv;
  }

  // The env this block's nested fns (and their bodies) capture through.
  const envTypeName = newCells.size > 0 ? envName : activeSaved?.typeName ?? null;
  if (newCells.size > 0) {
    ctx._activeEnv = {
      typeName: envName,
      localName: _lastEnvLocal!,
      parent: _lastParentEnv as ActiveEnv | null,
      fields: new Set(newCells.keys()),
    };
  }

  // Cell symbols go in BEFORE statements run: reads, writes, and later
  // closures capturing the same var all resolve through the env cell.
  for (const [nm, cell] of newCells) {
    const extra = cell.fromParam ? {} : { varKind: cell.varKind };
    ctx.define(nm, { ctype: cell.ctype, _closureEnvVar: nm, _closureEnvLocal: _lastEnvLocal!, _cellVar: true, ...extra });
  }

  // Bindings (C locals at scope entry — declarations are hoisted) and symbols.
  const fnCNames = new Map<string, string>();
  for (const fn of fns) fnCNames.set(fn.name, `${_pfx}_nested_${ctx.closureCount++}_${fn.name}`);
  const envExpr = envTypeName ? _lastEnvLocal! : 'NULL';
  const retOf = (fn: FuncDecl): string => (fn.returnType ? ctx.resolveType(fn.returnType) : ctx.inferArrowReturn(fn as never));
  for (const fn of fns) {
    lines.push(`${I}tsc_closure ${fn.name} = {.env = ${envExpr}, .fn = (void*)${fnCNames.get(fn.name)}};`);
  }
  for (const fn of fns) {
    const ret = retOf(fn);
    ctx.define(fn.name, {
      ctype: 'tsc_closure', funcPtr: true,
      closureRetType: ret,
      closureParamTypes: (fn.params ?? []).map((p: Param) => (p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t')),
    });
  }

  // Function bodies are built DEFERRED — after the block's statements and
  // cleanup frames are done. Reason: Return lowering flushes the whole
  // _blockCleanupStack; building a nested body while the enclosing block's
  // frame is open would steal its cleanups into the nested C function.
  const _emitBodies = () => {
    // Precompute signatures; mutual/sibling recursion needs forward prototypes
    // (a body referencing a sibling defined later in this block).
    const sigs = new Map<string, { cName: string; proto: string }>();
    let needProtos = false;
    for (const fn of fns) {
      const cName = fnCNames.get(fn.name)!;
      const paramStrs: string[] = [];
      if (envTypeName) paramStrs.push(`${envTypeName} *env`);
      else paramStrs.push('void *_env');
      for (const p of fn.params ?? []) {
        const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t';
        paramStrs.push(ct === 'String *' ? `${ct}${p.name}` : `${ct} ${p.name}`);
      }
      const ret = retOf(fn);
      sigs.set(fn.name, { cName, proto: `static ${ret === 'void' ? 'void' : ret} ${cName}(${paramStrs.join(', ')})` });
      const free = new Set<string>();
      _collectFreeNames(fn.body, (fn.params ?? []).map((p: Param) => p.name), free);
      for (const sib of allFnNames) if (free.has(sib)) needProtos = true;
    }
    if (needProtos) {
      for (const fn of fns) ctx.addLambda(`${sigs.get(fn.name)!.proto};`);
      ctx.addLambda('');
    }
    for (const fn of fns) {
      const sig = sigs.get(fn.name)!;

      // Isolate the cleanup machinery: this body is a separate C function —
      // its Returns must not flush frames of whatever function is being
      // built around the deferred call site.
      const prevCleanupStack = ctx._blockCleanupStack;
      const prevLoopCleanups = ctx._loopBodyCleanups;
      ctx._blockCleanupStack = [{ list: [], set: new Set() }];
      ctx._loopBodyCleanups = null;

      ctx.pushScope();
      // The fn body sees the same env as its `env` param — re-base the chain
      // entry (localName 'env', parent = the env's own parent); deeper nested
      // fns and blocks capture through it.
      const prevActive = ctx._activeEnv;
      const prevFnParams = ctx._fnBodyParamsForCells;
      const prevEnvParamType = ctx._envParamType;
      if (envTypeName) {
        ctx._activeEnv = {
          typeName: envTypeName,
          localName: 'env',
          parent: prevActive ? prevActive.parent : null,
          fields: newCells.size > 0 ? new Set(newCells.keys()) : prevActive!.fields,
        };
        ctx._envParamType = envTypeName;
      } else {
        ctx._activeEnv = null;
        ctx._envParamType = null;
      }
      ctx._fnBodyParamsForCells = fn.params ?? [];

      for (const [nm, cell] of newCells) {
        ctx.define(nm, { ctype: cell.ctype, _closureEnvVar: nm, _closureEnvLocal: 'env', _cellVar: true });
      }
      // Binding-aware sibling/self detection (names not shadowed in this body).
      const free = new Set<string>();
      _collectFreeNames(fn.body, (fn.params ?? []).map((p: Param) => p.name), free);
      const bodyLines: string[] = [];
      // Sibling bindings inside the fn body reach the env through the `env`
      // param (the block-level `envExpr` local belongs to the enclosing fn).
      const fnEnvExpr = envTypeName ? 'env' : 'NULL';
      for (const sib of allFnNames) {
        if (!free.has(sib)) continue;
        const sibDecl = fns.find((f: FuncDecl) => f.name === sib)!;
        bodyLines.push(`tsc_closure ${sib} = {.env = ${fnEnvExpr}, .fn = (void*)${fnCNames.get(sib)}};`);
        ctx.define(sib, {
          ctype: 'tsc_closure', funcPtr: true,
          closureRetType: retOf(sibDecl),
          closureParamTypes: (sibDecl.params ?? []).map((p: Param) => (p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t')),
        });
      }
      for (const p of fn.params ?? []) {
        const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t';
        const symInfo: Record<string, unknown> = { ctype: ct };
        if (ct === 'String *') { symInfo.isPointer = true; symInfo.isRefParam = true; symInfo.derefType = 'String'; }
        ctx.define(p.name, symInfo as object);
      }
      // #473 item 2: the nested fn body is a C fn body — visitFnBody runs
      // the var-hoist scan on it (a plain visitBlock skipped the hook, so a
      // `var` use-before-decl emitted an undeclared read).
      if (fn.body) ctx.visitFnBody(fn.body, bodyLines, 0);
      ctx._fnBodyParamsForCells = prevFnParams;
      ctx._activeEnv = prevActive;
      ctx._envParamType = prevEnvParamType;
      ctx.popScope();

      ctx._blockCleanupStack = prevCleanupStack;
      ctx._loopBodyCleanups = prevLoopCleanups;

      ctx.addLambda(`${sig.proto} {`);
      for (const l of bodyLines) ctx.addLambda('    ' + l);
      ctx.addLambda('}');
      ctx.addLambda('');
    }
  };
  return _emitBodies;
}
