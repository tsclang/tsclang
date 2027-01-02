import type { CodeGenContext } from '../../codegen.js';
import type { Stmt, Expression, Param, Block, FuncDecl, TypeAnn, Arrow, Throw, Member, Call, New, If, While, For, ForOf, TryCatch, Switch, Ident, FuncExpr } from '@tsclang/ast';
import { emitThrowsResultTypedef } from '../types/result.js';

export interface IterMethod { body?: { body?: Stmt[]; stmts?: Stmt[] } | null; }
interface LocalVar { name: string; ctype: string; initC: string; isConst: boolean; }
export interface FreeVar { name: string; ctype: string; selfField?: boolean; }
interface EnvField { ctype: string; name: string; }

// TS `const` is a constant *binding*, not constant contents. Collection types
// are mutated through methods (push/pop/set/add write into the object), so a
// C `const` qualifier on them is wrong twice over: method calls would discard
// the qualifier, and a promoted `static const` lands in read-only memory —
// any mutation segfaults.
export function _isInteriorMutableCollection(ctype: string): boolean {
    return ctype.startsWith('Array_') || ctype.startsWith('Map_') ||
        ctype.startsWith('TscMap_') || ctype.startsWith('TscSet_') || ctype.startsWith('Set_');
}

// #336: eligibility guard for the staged-env stack fast path. Any nested
// function-like node (Arrow/FuncExpr/FuncDecl) inside a staged callback's
// own subtree hoists an env whose _outer chains through the staged env —
// a nested env retains the staged env past the statement, so a stack
// local would dangle. Conservative by design: a capture-less nested
// arrow would hoist plain (no env) and be harmless, but the walk can't
// see the hoisting decision yet — a false positive only costs the heap
// path, a false negative costs memory safety. The ROOT node itself is
// the staged closure and is never reported (children are).
export function _subtreeHasClosure(root: object): boolean {
    const stack: object[] = [root];
    while (stack.length) {
        const nd = stack.pop() as Record<string, unknown>;
        for (const key of Object.keys(nd)) {
            if (key === 'kind') continue;
            const child = nd[key];
            if (!child || typeof child !== 'object') continue;
            if (Array.isArray(child)) {
                for (const x of child) if (x && typeof x === 'object') stack.push(x as object);
                continue;
            }
            const k = (child as { kind?: string }).kind;
            if (k === 'Arrow' || k === 'FuncExpr' || k === 'FuncDecl') return true;
            stack.push(child);
        }
    }
    return false;
}

// emit-helpers.ts
export function _emitIterableImpl(ctx: CodeGenContext, className: string, iterMethod: IterMethod, elemCType: string) {
    const stmts: Stmt[] = iterMethod.body?.body ?? iterMethod.body?.stmts ?? [];

    // Find pre-return VarDecl stmts and the returned arrow
    const preStmts: Stmt[] = [];
    let returnedArrow: Arrow | null = null;
    for (const s of stmts) {
      if (s.kind === 'Return' && s.value?.kind === 'Arrow') { returnedArrow = s.value; break; }
      preStmts.push(s);
    }
    if (!returnedArrow) return false;

    const elemIdent = ctx.cTypeToIdent(elemCType);
    const iterStructName = `${className}_iter_t`;
    const _isComplex = !ctx._isSimpleCType(elemCType);
    const optType = _isComplex ? `iter_opt_${elemIdent}` : `opt_${elemIdent}`;

    // Ensure opt_T struct is defined
    // Primitive: { bool has_value; T value; } — shared with _ensureOptStruct
    // Complex:   { bool has_value; T *value; } — iterator-specific, separate name
    if (!ctx._emittedOptStructs.has(optType)) {
      ctx._emittedOptStructs.add(optType);
      const valField = _isComplex ? `${elemCType} *value` : `${elemCType} value`;
      ctx.addTop(`typedef struct { bool has_value; ${valField}; } ${optType};`);
      ctx.addTop('');
    }

    // === Process pre-stmts to collect local vars ===
    ctx.pushScope();
    ctx.define('this', { ctype: `${className} *`, _cAlias: '_self', isPointer: true });

    const localVars: LocalVar[] = [];
    const factoryLines: string[] = [];
    for (const s of preStmts) {
      if (s.kind !== 'VarDecl') continue;
      const tmpLines: string[] = [];
      const initC = s.init ? ctx.exprToC(s.init, tmpLines, 1) : '0';
      const ct = s.typeAnn ? ctx.resolveType(s.typeAnn)
                           : (s.init ? ctx.inferType(s.init) : null) ?? 'int32_t';
      const isConst = s.varKind === 'const';
      localVars.push({ name: s.name, ctype: ct, initC, isConst });
      ctx.define(s.name, { ctype: ct, varKind: s.varKind });
      for (const l of tmpLines) factoryLines.push(l);
      factoryLines.push(`    ${isConst ? 'const ' : ''}${ct} ${s.name} = ${initC};`);
    }
    ctx.popScope();

    // === Emit iterator struct ===
    const structFields = localVars.map(v => `${v.ctype} ${v.name};`).join(' ');
    ctx.addTop(`typedef struct { ${structFields} } ${iterStructName};`);
    ctx.addTop('');

    // === Emit next function ===
    ctx.pushScope();
    for (const v of localVars) {
      ctx.define(v.name, { ctype: v.ctype, _cAlias: `_self->${v.name}`, varKind: v.isConst ? 'const' : 'let' });
    }
    ctx._inIterNextBody = true;
    ctx._iterNextElemType = elemCType;
    ctx._iterNextOptType = optType;
    ctx._iterNextIsComplex = _isComplex;

    const nextBodyLines: string[] = [];
    if (returnedArrow.body?.kind === 'Block') {
      ctx.visitBlock(returnedArrow.body, nextBodyLines, 0);
    } else {
      ctx._inReturnContext = true;
      const c = ctx.exprToC(returnedArrow.body, nextBodyLines, 0);
      ctx._inReturnContext = false;
      const retVal = _isComplex ? `&(${c})` : c;
      nextBodyLines.push(`return (${optType}){true, ${retVal}};`);
    }

    ctx._inIterNextBody = false;
    ctx.popScope();

    ctx.addTop(`static ${optType} ${className}_iter_next(${iterStructName} *_self) {`);
    for (const l of nextBodyLines) ctx.addTop('    ' + l);
    ctx.addTop('}');
    ctx.addTop('');

    // === Emit factory function ===
    const returnFields = localVars.map(v => `.${v.name} = ${v.name}`).join(', ');
    ctx.addTop(`static ${iterStructName} ${className}_iter(const ${className} *_self) {`);
    for (const l of factoryLines) ctx.addTop(l);
    ctx.addTop(`    return (${iterStructName}){${returnFields}};`);
    ctx.addTop('}');
    ctx.addTop('');

    // Record that iterable impl was generated (used by ForOf)
    const classInfo = ctx.classes.get(className);
    if (classInfo) classInfo._iterStructName = iterStructName;
    return true;
}

  // Emit `typedef struct {...} Promise_T;` once per type
export function _emitPromiseTypedef(ctx: CodeGenContext, promiseType: string, innerType: string, errType?: string) {

    if (ctx._emittedPromiseTypes.has(promiseType)) return;
    ctx._emittedPromiseTypes.add(promiseType);
    ctx._topBlank();
    // #398 Ш2: Promise<void> has no stored value — only the _done flag. The
    // void-armed shape (`void _result;`) is a GNU extension, not C; and a
    // void promise carries no error channel either (fulfilled-only FFI).
    if (innerType === 'void') {
      ctx.topLevel.push(`typedef struct { bool _done; } ${promiseType};`);
      return;
    }
    // #398 Ф3: errType — reject variants carry a dedicated error arm
    // (`Promise_i32_AppError`); resolve keeps the inner-typed `_error`.
    ctx.topLevel.push(`typedef struct { bool _done; ${innerType} _result; bool _ok; ${errType ?? innerType} _error; } ${promiseType};`);
}

  // #398 Ф3: shared type computation for the eager promise constructors —
  // one source of truth for the scan (frame field typing + registry), the
  // expression emitter (compound literal) and the sync VarDecl path.
  // resolve infers the value type from the argument; reject takes an explicit
  // <T> and infers the error arm from its argument. Ident arguments consult
  // _preScanTypes first: the scan runs before the symbols exist.
export interface PromiseCtorInfo { kind: 'resolve' | 'reject'; promiseType: string; innerCType: string; errCType: string; }
export function _promiseCtorInfo(ctx: CodeGenContext, call: Call): PromiseCtorInfo {
    const callee = call.callee as Member;
    const arg = call.args?.[0]?.expr ?? null;
    const argType = arg?.kind === 'Ident'
      ? (ctx._preScanTypes?.get(arg.name) ?? ctx.lookup(arg.name)?.ctype ?? ctx.inferType(arg))
      : (arg ? ctx.inferType(arg) : null);
    if (callee.prop === 'resolve') {
      const innerType = argType || 'int32_t';
      return { kind: 'resolve', promiseType: `Promise_${ctx.cTypeToIdent(innerType)}`, innerCType: innerType, errCType: innerType };
    }
    // reject: <T> from the call's typeArgs, the error arm from the argument
    const tArg = call.typeArgs?.[0];
    const innerType = tArg ? ctx.resolveType(tArg) : 'int32_t';
    const errType = argType || 'TscError';
    return { kind: 'reject', promiseType: `Promise_${ctx.cTypeToIdent(innerType)}_${errType}`, innerCType: innerType, errCType: errType };
}

  // Emit a spawn block: generate env struct, fn, and call site code
  // Returns the C variable name of the thread handle
export function _emitSpawnBlock(ctx: CodeGenContext, varName: string | null, body: Stmt | Expression, throwsTypes: TypeAnn[] | null, lines: string[], depth: number) {
    if (ctx._strictRules?.has('no-threads')) {
      throw ctx.errorCode('E205', body);
    }
    // Collect free (captured) vars from body
    const syntheticLambda = { params: [] as Param[], body: (body.kind === 'Block' ? body : { kind: 'Block', body: [body] }) as Block };
    const freeVars = ctx._collectFreeVars(syntheticLambda);

    // Collect variables that are WRITTEN in the spawn body (to detect mutable capture)
    const writtenVars = new Set();
    const findWrites = (stmts: unknown) => {
      for (const s of (Array.isArray(stmts) ? stmts : [])) {
        const nd = s as Record<string, unknown>;
        if (nd.kind === 'ExprStmt' && (nd.expr as Record<string, unknown>)?.kind === 'Assign') {
          const lhs = ((nd.expr as Record<string, unknown>).left as Record<string, unknown>) ?? {};
          if (lhs.kind === 'Ident') writtenVars.add(lhs.name);
          if (lhs.kind === 'Member') {
            const obj = lhs.object as Record<string, unknown>;
            if (obj?.kind === 'Ident') writtenVars.add(obj.name);
          }
        }
        findWrites((nd.body as Record<string, unknown>)?.body ?? []);
        if (nd.kind === 'If') { findWrites([nd.consequent]); if (nd.alternate) findWrites([nd.alternate]); }
      }
    };
    const bodyStmts = body.kind === 'Block' ? body.body : [body];
    findWrites(bodyStmts);

    // #298 s2: promoted static globals are shared storage — a spawn body now
    // references them directly (no env copy). Writing one from a thread is a
    // data race (UB); reads stay direct and race-free when nobody writes.
    for (const nm of writtenVars as Set<string>) {
      const wsym = ctx.lookup(nm);
      if (wsym?._promotedGlobal) {
        throw ctx.errorCode('E021', null, { detail: `cannot write module-scope variable '${nm}' from a spawn block; use Atomic<T> for thread-safe shared state` });
      }
    }

    // Validate captures
    const _sendSafeTypes = new Set(['int8_t','int16_t','int32_t','int64_t',
      'uint8_t','uint16_t','uint32_t','uint64_t','float','double','bool','size_t','String']);
    const _checkSend = (ctype: string, seen: Set<string> = new Set()): boolean => {
      if (_sendSafeTypes.has(ctype) || ctype.startsWith('Atomic') || ctype.startsWith('Readonly')) return true;
      if (ctype.startsWith('Array_') || ctype.startsWith('TscSet_') || ctype.startsWith('Map_') ||
          ctype.startsWith('TscMap_') || ctype.startsWith('opt_')) return false;
      const cls = ctx.classes.get(ctype);
      if (!cls?.fields) return true;
      if (seen.has(ctype)) return false;
      seen.add(ctype);
      for (const f of cls.fields) {
        const ft = f._ctype || (f.typeAnn ? ctx.resolveType(f.typeAnn) : null);
        if (ft && !_checkSend(ft, seen)) return false;
      }
      return true;
    };
    for (const fv of freeVars) {
      const sym = ctx.lookup(fv.name);
      if (fv.ctype.endsWith(' *') && fv.ctype.includes('const ')) {
        throw ctx.errorCode('E021', null, { detail: 'thread closure cannot capture "Ref<T>": not Send' });
      }
      if (sym?.isArc) {
        throw ctx.errorCode('E418', null, { detail: 'thread closure cannot capture "Arc<T>": use Atomic<T> for thread-safe shared state' });
      }
      if (sym?._isStaticArray || sym?._isStaticMap) {
        throw ctx.errorCode('E418', null, { detail: `TypeError: Cannot capture @static variable '${fv.name}' in spawn block; use Atomic<T> for thread-safe access` });
      }
      if (writtenVars.has(fv.name) && sym?.varKind === 'let') {
        const classDef = ctx.classes.get(fv.ctype);
        if (classDef?.fields) {
          throw ctx.errorCode('E021', null, { detail: `cannot capture '${fv.ctype}' by move into spawn block; use Arc<${fv.ctype}> for shared ownership across threads` });
        } else {
          throw ctx.errorCode('E021', null, { detail: `cannot capture mutable variable '${fv.name}' by reference in a spawn block; use Arc<T> or Atomic<T>` });
        }
      }
      if (!_checkSend(fv.ctype)) {
        throw ctx.errorCode('E306', null, { name: fv.ctype });
      }
      // #358: non-const pointer captures (Arc<T>, @heap `new`, Mut<T>) are
      // shallow pointer copies — the parent releases the allocation at scope
      // end and the worker dangles. The sym-based Arc check above cannot
      // fire in the async scan phase (lookup fails there), so close by ctype.
      if (fv.ctype.endsWith(' *') && !fv.ctype.includes('const ')) {
        const base = fv.ctype.slice(0, -2).trim();
        if (ctx.classes.has(base)) {
          throw ctx.errorCode('E418', null, { detail: `thread closure cannot capture '${fv.name}: ${base} *' (Arc/@heap/Mut pointer): use Atomic<T> or a Channel for thread-safe shared state` });
        }
      }
    }

    const idx = ctx._spawnCount ?? 0;
    ctx._spawnCount = idx + 1;
    const envType = `_spawn_${idx}_env`;
    const fnName = `_spawn_${idx}_fn`;
    const envVar = `_env_${idx}`;
    const threadVar = varName ?? `_t_${idx}`;

    const hasThrows = !!throwsTypes && throwsTypes.length > 0;
    let resultType: string | null = null;
    let throwsTypeName: string | null = null;
    if (hasThrows && throwsTypes) {
      throwsTypeName = (throwsTypes[0] as { name?: string } | undefined)?.name ?? (throwsTypes[0] as unknown as string);
      resultType = `Result_void_${throwsTypeName}`;

      if (throwsTypeName) {
        // Deduped by type name: a shared error type across Result_<T>_<E>
        // shapes must not suppress this typedef (the old errKey guard could).
        // Sink MUST be topLevel, matching the enclosing throws fn's own
        // Result typedef and the env typedef below: addTop routes into the
        // typedefs section, which is merged BEFORE topLevel — inside a
        // throws async fn the Result lands in topLevel, so an addTop env
        // used to precede its own Result field's type (invalid C) (#355
        // p.13).
        emitThrowsResultTypedef(ctx, {
          resultType: `Result_void_${throwsTypeName}`,
          valCType: null,
          errCTypes: [throwsTypeName],
          errKey: throwsTypeName,
        }, { sink: 'topLevel', blankBefore: true });
      }
    }

    // Build env struct fields: [result if throws] + [captured vars]
    const envFields: EnvField[] = [];
    if (hasThrows && resultType) envFields.push({ ctype: resultType, name: 'result' });
    for (const fv of freeVars) envFields.push(fv);

    const fieldDecls = envFields.map(f => `${f.ctype} ${f.name};`).join(' ');
    if (hasThrows) {
      // Same sink as the Result typedef above — the env struct references
      // it, so the two must stay ordered within topLevel (#355 p.13).
      ctx.topLevel.push(`typedef struct { ${fieldDecls} } ${envType};`);
      ctx.topLevel.push('');
    } else {
      // Ensure blank line before spawn env typedef only when not following throws-related typedefs
      if (ctx.typedefs.length > 0 && ctx.typedefs[ctx.typedefs.length - 1] !== '') {
        ctx.typedefs.push('');
      }
      ctx._lastAddedToTypedefs = false; // allow the typedef to go through (not absorbed as companion)
      ctx.addTop(`typedef struct { ${fieldDecls} } ${envType};`);
      ctx.addTop('');
    }

    // Build spawn function
    const fnLines: string[] = [];
    fnLines.push(`static void *${fnName}(void *_arg) {`);
    fnLines.push(`    ${envType} *env = (${envType} *)_arg;`);

    ctx.pushScope();
    for (const fv of freeVars) {
      ctx.define(fv.name, { ctype: fv.ctype, varKind: 'const', _cAlias: `env->${fv.name}` });
    }

    if (hasThrows && throwsTypeName) {
      let sawThrow = false;
      // The worker IS a throws function whose result channel is env->result
      // (#355 item 6). Installing _throwsCtx routes NESTED throws (inside
      // if/while — used to fall into tsc_throw, an abort that does not even
      // compile for class payloads) and `?`-propagation from called helpers
      // (used to be E415 "does not declare throws") through the standard
      // throws paths. _usesGotoCleanup stays off — the worker has no cleanup
      // label — so every exit is a plain `return (Result_…)`, rewritten
      // below into `env->result = …; return NULL;`.
      const savedThrowsCtx = ctx._throwsCtx;
      const savedGotoCleanup = ctx._usesGotoCleanup;
      ctx._throwsCtx = { resultType: resultType!, throwsNames: [throwsTypeName], errKey: throwsTypeName, isVoid: true, origRetType: 'void' };
      ctx._usesGotoCleanup = false;
      for (const s of bodyStmts) {
        if (sawThrow) break; // dead tail after the first top-level throw
        // The throw ends the worker body: the tail below is not emitted —
        // statements after the throw never run (#354). env is NOT freed
        // here — the join reads env->result and releases the payload + env
        // on its side.
        if (s.kind === 'Throw') sawThrow = true;
        const sl: string[] = [];
        ctx.visitStmt(s as Stmt, sl, 1);
        for (const l of sl) fnLines.push(l);
      }
      ctx._throwsCtx = savedThrowsCtx;
      ctx._usesGotoCleanup = savedGotoCleanup;
      // Rewrite the throws-exits into the worker's env->result channel:
      // `return (Result_…){…};` → `env->result = (Result_…){…}; return NULL;`
      // Two shapes occur: a return on its own line, and the one-line
      // `if (!res.ok) { return (Result_…){…}; }` of `?`-propagation.
      const exitNeedle = `return (${resultType})`;
      for (let i = 0; i < fnLines.length; i++) {
        const raw = fnLines[i];
        if (!raw.includes(exitNeedle)) continue;
        const t = raw.trim();
        if (t.startsWith('return (')) {
          const indent = raw.slice(0, raw.length - raw.trimStart().length);
          // t ends with `};` already — keep it verbatim, no extra semicolon
          fnLines.splice(i, 1,
            `${indent}env->result = ${t.slice('return '.length)}`,
            `${indent}return NULL;`);
          i++;
        } else {
          fnLines[i] = raw
            .replace(exitNeedle, `env->result = (${resultType})`)
            .replace(/;\s*}\s*$/, '; return NULL; }');
        }
      }
      if (!sawThrow) {
        // Happy completion marker: env is malloc'd (not zeroed), so without
        // this the join would read garbage in env->result (#354)
        fnLines.push(`    env->result = (${resultType}){.ok = true};`);
      }
    } else {
      const bodyLines2: string[] = [];
      ctx.visitBlock((body.kind === 'Block' ? body : { kind: 'Block', body: bodyStmts }) as Block, bodyLines2, 1);
      for (const l of bodyLines2) fnLines.push(l);
      // #358: owned captures (String — its own or class fields, retained at
      // the copy site) are released here — the worker is the last env reader
      for (const l of _captureOwnershipLines(ctx, 'env', freeVars, 'release')) fnLines.push(`    ${l}`);
      fnLines.push(`    free(env);`);
    }

    ctx.popScope();
    // The common tail return: needed for non-throws workers and for a happy
    // completion; a rewritten throws-exit already ends the body in its own
    // `return NULL;` — don't emit a dead duplicate (#355 item 6).
    if (fnLines[fnLines.length - 1].trim() !== 'return NULL;') {
      fnLines.push(`    return NULL;`);
    }
    fnLines.push(`}`);
    fnLines.push('');
    for (const l of fnLines) ctx.addTop(l);

    // Emit call site: alloc env, init captured fields, spawn thread
    const I2 = ' '.repeat(ctx.indent * depth);
    lines.push(`${I2}${envType} *${envVar} = malloc(sizeof(${envType}));`);
    for (const fv of freeVars) {
      lines.push(`${I2}${envVar}->${fv.name} = ${fv.name};`);
    }
    // #358: the env now shares String buffers with the owner — retain so a
    // detached worker (spawn outliving the parent scope) can't read freed
    // memory; the release happens where env dies (worker end / join)
    for (const l of _captureOwnershipLines(ctx, envVar, freeVars, 'retain')) lines.push(`${I2}${l}`);
    lines.push(`${I2}tsc_thread_t ${threadVar} = tsc_thread_spawn(${fnName}, ${envVar});`);

    return threadVar;
}

  // #358: String ownership of spawn captures. A capture that IS a String, or
  // a value class with String fields ('', 'f', 'a.b' access paths), shares
  // heap buffers with the owner: retain at the env copy site, release
  // wherever env dies (worker end for non-throws, the join for throws).
  // Indent-free lines — callers prefix their own.
  export function _captureOwnershipLines(ctx: CodeGenContext, envExpr: string, freeVars: { name: string; ctype: string }[], op: 'retain' | 'release'): string[] {
    const pathsOf = (ct: string): string[] => ct === 'String' ? [''] : _captureStringPathsOf(ctx, ct);
    const out: string[] = [];
    for (const fv of freeVars) {
      for (const p of pathsOf(fv.ctype)) {
        const field = p ? `${fv.name}.${p}` : fv.name;
        out.push(`tsc_string_${op}(${envExpr}->${field});`);
      }
    }
    return out;
  }

  function _captureStringPathsOf(ctx: CodeGenContext, ct: string): string[] {
    const walk = (t: string, d: Set<string>): string[] => {
      const cls = ctx.classes.get(t);
      if (!cls?.fields || d.has(t)) return [];
      d.add(t);
      const out: string[] = [];
      for (const f of cls.fields) {
        const ft = f._ctype || (f.typeAnn ? ctx.resolveType(f.typeAnn) : null);
        if (!ft) continue;
        if (ft === 'String') out.push(f.name);
        else for (const p of walk(ft, d)) out.push(`${f.name}.${p}`);
      }
      return out;
    };
    return walk(ct, new Set());
  }

  // #359: is `prop` a declared member of class `clsName`? Own fields, methods,
  // the discriminated-union tag and enum members count; the superclass chain is
  // walked with a cycle guard. Builtin bases the compiler does not register in
  // ctx.classes (TscError/Error for throws classes) contribute their runtime
  // fields ('message'). Returns true for classes unknown to the registry —
  // E130 must only fire where the class IS known, never as a false positive.
  export function _classMemberKnown(ctx: CodeGenContext, clsName: string, prop: string): boolean {
    let name = clsName;
    const guard = new Set<string>();
    while (name && !guard.has(name)) {
      guard.add(name);
      if (name === 'TscError' || name === 'Error') return prop === 'message';
      const cls = ctx.classes.get(name);
      if (!cls) return true;
      if (cls.fields?.some((f) => f.name === prop)) return true;
      if (cls.methods?.some((m) => m.name === prop)) return true;
      if (cls.tagField === prop) return true;
      if (cls.members?.some((m) => (typeof m === 'string' ? m === prop : m.name === prop))) return true;
      name = cls._isThrowsClass ? 'TscError' : (cls.superClass ?? '');
    }
    return false;
  }

  // #359: throws E130 when a member access/assignment names something the
  // statically-known class does not declare. `node` gets the position; the
  // help line carries a did-you-mean when a field name is close (TS-style UX).
  export function _checkClassMember(ctx: CodeGenContext, clsName: string, prop: string, node: unknown): void {
    if (_classMemberKnown(ctx, clsName, prop)) return;
    const cls = ctx.classes.get(clsName);
    const candidates = [
      ...(cls?.fields?.map((f) => f.name) ?? []),
      ...(cls?.tagField ? [cls.tagField] : []),
    ];
    let suggestion: string | null = null;
    let best = 3; // max edit distance for a suggestion
    for (const c of candidates) {
      const d = _editDistance(prop, c);
      if (d < best) { best = d; suggestion = c; }
    }
    ctx.errorCode('E130', node, { type: clsName, name: prop }, suggestion
      ? { help: [`did you mean '${suggestion}'?`] }
      : {});
  }

  export function _editDistance(a: string, b: string): number {
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 2) return 3;
    const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
    }
    return dp[m][n];
  }

  // Collect free (outer-scope) variables referenced in a lambda body
export function _collectFreeVars(ctx: CodeGenContext, lambda: { params: Param[]; body: Block | Expression | null }) {
    const paramNames = new Set((lambda.params || []).map((p: Param) => p.name));
    const free: FreeVar[] = [];
    const seen = new Set(paramNames);
    const walkE = (e: unknown) => {
      if (!e || typeof e !== 'object') return;
      const nd = e as Record<string, unknown>;
      if (nd.kind === 'Ident' && !seen.has(nd.name as string)) {
        // #358: during the async scan phase the fn's own params/locals are
        // not in the scope table yet — _preScanTypes is the authoritative
        // map for them (checked FIRST so a same-named outer symbol can't
        // shadow the async fn's own field). Such captures are state-frame
        // fields: selfField marks the call site to init from `self->name`.
        const pre = ctx._preScanTypes?.get(nd.name as string);
        if (pre !== undefined) {
          seen.add(nd.name as string);
          free.push({ name: nd.name as string, ctype: pre, selfField: true });
        } else {
          const sym = ctx.lookup(nd.name as string);
          // #298 s2: promoted static globals are NOT captured — callback/thread
          // bodies reference the file-scope global directly (one shared cell;
          // an env snapshot would split the storage).
          if (sym?.ctype && !sym._promotedGlobal) { seen.add(nd.name as string); free.push({ name: nd.name as string, ctype: sym.ctype }); }
        }
      }
      if (nd.callee) walkE(nd.callee);
      if (nd.object) walkE(nd.object);
      if (nd.left) walkE(nd.left);
      if (nd.right) walkE(nd.right);
      if (nd.test) walkE(nd.test);
      if (nd.args) for (const a of (nd.args as unknown[]) || []) walkE((a as Record<string, unknown>)?.expr);
      if (nd.elems) for (const a of (nd.elems as unknown[]) || []) walkE((a as Record<string, unknown>)?.expr);
      if (nd.props) for (const p of (nd.props as unknown[]) || []) walkE((p as Record<string, unknown>)?.value);
    };
    const walkS = (s: unknown) => {
      if (!s || typeof s !== 'object') return;
      const nd = s as Record<string, unknown>;
      if (nd.kind === 'ExprStmt') walkE(nd.expr);
      if (nd.kind === 'VarDecl') walkE(nd.init);
      if (nd.kind === 'Return') walkE(nd.value);
      if (nd.kind === 'Block') for (const st of ((nd.body as unknown[]) || [])) walkS(st);
      if (nd.kind === 'If') { walkS(nd.consequent); if (nd.alternate) walkS(nd.alternate); }
    };
    if (lambda.body?.kind === 'Block') for (const s of lambda.body.body || []) walkS(s);
    else if (lambda.body) walkE(lambda.body);
    return free;
}

  // #398 Ф3/2: synchronous executor analysis for `new Promise<T>(executor)`.
  // Pure query multiplexed by the scan (frame typing + eager registry) and the
  // emitters (inline statements + settle-call interception) — same pattern as
  // _promiseCtorInfo. The executor runs synchronously at construction (JS
  // semantics): resolve/reject compile to direct ready-struct assignments into
  // the target. await is legal only on constructions proven to settle exactly
  // once, unconditionally ('resolve-always' → eager registry entry); anything
  // else constructs as a pending Promise value and stays unregistered.
export type PromiseExecutorInfo =
    | { status: 'ok'; settle: 'resolve-always' | 'reject-always' | 'maybe'; lambda: Arrow | FuncExpr; bodyStmts: Stmt[]; resolveParam: string | null; rejectParam: string | null; promiseType: string; innerCType: string; errCType: string; hasReject: boolean }
    | { status: 'error'; detail: string };
export function _promiseExecutorInfo(ctx: CodeGenContext, node: New, annPromiseType: string | null): PromiseExecutorInfo {
    const err = (detail: string): PromiseExecutorInfo => ({ status: 'error', detail });
    const execArg = node.args?.[0]?.expr ?? null;
    if (!execArg || (execArg.kind !== 'Arrow' && execArg.kind !== 'FuncExpr')) {
      return err(`TypeError: 'new Promise<T>(executor)' requires an executor function argument like '(resolve) => { resolve(value); }'`);
    }
    const lambda = execArg as Arrow | FuncExpr;
    const params = (lambda.params ?? []) as Param[];
    const resolveParam = params[0]?.name ?? null;
    const rejectParam = params[1]?.name ?? null;

    // Concise arrow body `(resolve) => resolve(42)` is a single settle-call
    // statement — normalize so analysis and emission see one statement list.
    const rawBody = lambda.body;
    const bodyStmts: Stmt[] = rawBody?.kind === 'Block'
      ? [...rawBody.body]
      : [{ kind: 'ExprStmt', expr: rawBody as Expression } as Stmt];

    // Pre-order statement flatten (source order) that stops at nested function
    // boundaries — arrows/func exprs are not Stmt kinds and carry their bodies
    // in expression position, so they are never reached from here.
    const flattenStmts = (stmts: Stmt[]): Stmt[] => {
      const out: Stmt[] = [];
      const rec = (s: Stmt | null | undefined) => {
        if (!s) return;
        out.push(s);
        switch (s.kind) {
          case 'Block': (s as Block).body.forEach(rec); break;
          case 'If': rec((s as If).consequent); rec((s as If).alternate); break;
          case 'While': case 'DoWhile': rec((s as While).body); break;
          case 'For': rec((s as For).init); rec((s as For).body); break;
          case 'ForOf': case 'ForIn': rec((s as ForOf).body); break;
          case 'TryCatch': rec((s as TryCatch).body); (s as TryCatch).catches.forEach(c => rec(c.body)); rec((s as TryCatch).finally ?? null); break;
          case 'Switch': (s as Switch).cases.forEach(c => c.body.forEach(rec)); break;
        }
      };
      stmts.forEach(rec);
      return out;
    };

    // === Escape scan: settle params are only legal as the callee of a call
    // that IS a whole statement. Any other mention (argument, capture inside a
    // nested function, condition operand) means deferred resolution.
    const allowedCallees = new Set<unknown>();
    for (const s of flattenStmts(bodyStmts)) {
      const e = s.kind === 'ExprStmt' ? (s as { expr: Expression }).expr : null;
      if (e?.kind === 'Call' && e.callee && typeof e.callee === 'object') allowedCallees.add(e.callee);
    }
    let violation: string | null = null;
    const walkAll = (nd: unknown): void => {
      if (violation || !nd || typeof nd !== 'object') return;
      if (Array.isArray(nd)) { for (const x of nd) walkAll(x); return; }
      const n = nd as Record<string, unknown>;
      if (n.kind === 'Await') { violation = `TypeError: await inside a Promise executor is not supported — the executor runs synchronously at construction`; return; }
      if (n.kind === 'Throw') { violation = `TypeError: throw inside a Promise executor is not supported — error propagation for eager promises lands with the error-model work`; return; }
      if (n.kind === 'Ident' && typeof n.name === 'string'
          && (n.name === resolveParam || n.name === rejectParam) && !allowedCallees.has(nd)) {
        violation = `TypeError: the Promise executor parameter '${n.name}' must only be called directly — capturing or passing it is not supported (deferred resolution is not modeled yet)`;
        return;
      }
      for (const v of Object.values(n)) { if (v && typeof v === 'object') walkAll(v); if (violation) return; }
    };
    walkAll(bodyStmts);
    if (violation) return err(violation);

    // === Settle lattice: which settle calls fire, and unconditionally?
    // 'always' = fires on every path; a second settle potential after a
    // definite one downgrades to 'maybe' — JS keeps the first value, the C
    // assignments keep the last, so the divergence is simply not awaitable.
    type Lvl = 'always' | 'maybe' | 'never';
    interface SettleInfo { res: Lvl; rej: Lvl; exits: boolean; }
    const NEV: SettleInfo = { res: 'never', rej: 'never', exits: false };
    const joinArm = (a: Lvl, b: Lvl): Lvl => (a === b ? a : 'maybe');
    const combSeq = (cur: Lvl, inc: Lvl, conditional: boolean): Lvl => {
      if (inc === 'never') return cur;
      if (conditional) return 'maybe';   // an earlier unconditional exit may skip it
      if (cur === 'never') return inc;
      return 'maybe';                    // second settle potential → maybe
    };
    const stmtSettle = (s: Stmt | null | undefined): SettleInfo => {
      if (!s) return NEV;
      switch (s.kind) {
        case 'ExprStmt': {
          const e = (s as { expr: Expression }).expr;
          if (e?.kind === 'Call' && e.callee?.kind === 'Ident') {
            const nm = (e.callee as Ident).name;
            if (nm === resolveParam) return { res: 'always', rej: 'never', exits: false };
            if (nm === rejectParam) return { res: 'never', rej: 'always', exits: false };
          }
          return NEV;
        }
        case 'Block': return seqSettle((s as Block).body);
        case 'If': {
          const c = stmtSettle((s as If).consequent);
          const a = (s as If).alternate ? stmtSettle((s as If).alternate) : NEV;
          return { res: joinArm(c.res, a.res), rej: joinArm(c.rej, a.rej), exits: c.exits && a.exits };
        }
        case 'While': case 'For': case 'ForOf': case 'ForIn': case 'DoWhile': {
          // A loop body can run repeatedly (first-settle-wins JS vs
          // last-assignment C) or not at all (except do-while) — neither can
          // be proven to settle exactly once.
          const b = stmtSettle((s as While).body);
          if (b.res === 'never' && b.rej === 'never') return NEV;
          return { res: b.res === 'never' ? 'never' : 'maybe', rej: b.rej === 'never' ? 'never' : 'maybe', exits: false };
        }
        case 'Return': case 'Break': case 'Continue':
          return { res: 'never', rej: 'never', exits: true };
        default:
          // Switch/TryCatch arms and plain declarations: a settle inside them
          // is emission-legal but never provably unconditional.
          return NEV;
      }
    };
    const seqSettle = (stmts: Stmt[]): SettleInfo => {
      let acc: SettleInfo = { res: 'never', rej: 'never', exits: false };
      for (const s of stmts) {
        const si = stmtSettle(s);
        acc = {
          res: combSeq(acc.res, si.res, acc.exits),
          rej: combSeq(acc.rej, si.rej, acc.exits),
          exits: acc.exits || si.exits,
        };
      }
      return acc;
    };
    const info = seqSettle(bodyStmts);

    // === Typing: explicit typeArg wins; otherwise the declaration annotation
    // (annotation-wins, same as the rest of #398 Ф3); without either the frame
    // type is unnameable.
    let innerCType: string;
    if (node.typeArgs?.[0]) {
      innerCType = ctx.resolveType(node.typeArgs[0]);
    } else if (annPromiseType?.startsWith('Promise_')) {
      innerCType = ctx._arrIdentToCType(annPromiseType.slice('Promise_'.length).split('_')[0]);
    } else {
      return err(`TypeError: cannot infer the value type of 'new Promise(executor)' — pass a type argument ('new Promise<i32>(...)') or annotate the declaration ('const p: Promise<i32> = ...')`);
    }
    if (innerCType === 'void') {
      return err(`TypeError: 'new Promise<void>(executor)' is not supported — Promise<void> has no stored value for the executor to settle; return it from an async function instead`);
    }

    // Error arm: type of the first direct reject call's argument (raw C type
    // appended to the promise type, mirroring the Ф3/1 reject ctor), so the
    // sFields typedef slice keeps working. No direct reject → inner-typed
    // _error, exactly like Promise.resolve.
    let promiseType = `Promise_${ctx.cTypeToIdent(innerCType)}`;
    let errCType = innerCType;
    let hasReject = false;
    for (const s of flattenStmts(bodyStmts)) {
      const e = s.kind === 'ExprStmt' ? (s as { expr: Expression }).expr : null;
      if (e?.kind === 'Call' && e.callee?.kind === 'Ident' && rejectParam && (e.callee as Ident).name === rejectParam) {
        hasReject = true;
        const arg = e.args?.[0]?.expr ?? null;
        errCType = arg?.kind === 'Ident'
          ? (ctx._preScanTypes?.get((arg as Ident).name) ?? ctx.lookup((arg as Ident).name)?.ctype ?? ctx.inferType(arg))
          : ((arg ? ctx.inferType(arg) : null) ?? 'TscError');
        if (!errCType) errCType = 'TscError';
        promiseType = `Promise_${ctx.cTypeToIdent(innerCType)}_${errCType}`;
        break;
      }
    }

    const settle = info.res === 'always' && info.rej === 'never'
      ? 'resolve-always'
      : info.rej === 'always' && info.res === 'never'
        ? 'reject-always'
        : 'maybe';
    return { status: 'ok', settle, lambda, bodyStmts, resolveParam, rejectParam, promiseType, innerCType, errCType, hasReject };
}

export function _avrSleepModeToC(ctx: CodeGenContext, node: Expression) {
    // SleepMode.Idle → SLEEP_MODE_IDLE, etc.
    if (node.kind === 'Member' && node.object.kind === 'Ident' && node.object.name === 'SleepMode') {
      const map = {
        Idle: 'SLEEP_MODE_IDLE', ADC: 'SLEEP_MODE_ADC',
        PowerDown: 'SLEEP_MODE_PWR_DOWN', PowerSave: 'SLEEP_MODE_PWR_SAVE',
        Standby: 'SLEEP_MODE_STANDBY', ExtStandby: 'SLEEP_MODE_EXT_STANDBY',
      };
      // #472: closed member set — the SLEEP_MODE_<X> fallback used to emit
      // an undeclared C identifier verbatim.
      const _hit = (map as Record<string, string>)[node.prop];
      if (!_hit) {
        const _known = Object.keys(map);
        let _sug: string | null = null;
        let _best = 3; // max edit distance for a suggestion (E130 convention)
        for (const m of _known) {
          const d = _editDistance(node.prop, m);
          if (d < _best) { _best = d; _sug = m; }
        }
        throw ctx.errorCode('E419', node, {
          detail: `std/avr: SleepMode.${node.prop} is not a sleep mode (known: ${_known.join(', ')})`
            + (_sug ? ` — did you mean '${_sug}'?` : ''),
        });
      }
      return _hit;
    }
    return ctx.exprToC(node, [], 0);
}
