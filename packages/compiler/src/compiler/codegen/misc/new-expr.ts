import type { CodeGenContext } from '../../codegen.js';
import type { New, Argument, TypeAnn, TypeFunc, Arrow, FuncExpr, Expression, Param, ClassDecl } from '@tsclang/ast';
import { _isArcPtrType } from '../types/helpers.js';
interface RtCtorMethod { name: string; }
interface RtClassField { name?: string; modifiers?: string[]; init?: Expression; decorators?: { name: string }[]; typeAnn?: TypeAnn | null; _ctype?: string; }
interface RtTypeParam { name: string; }

// Zero/field-default initializer literal for a ctor-less class:
// `{ .v = 3, .name = STR_LIT("x") }` when fields carry defaults, `{0}` otherwise.
// TS semantics: field defaults apply at instantiation even without a constructor.
// #352 (W017): field defaults are long-lived storage (every instance carries
// them) — warn once per field-init node, not per `new` site.
export const _warnedFieldInits = new WeakSet<object>();
export function classInitLiteral(ctx: CodeGenContext, cls: { fields?: RtClassField[] }, lines: string[], depth: number): string {
    const inited = (cls.fields ?? []).filter((f) => f.init);
    if (inited.length === 0) return '{0}';
    const I = ' '.repeat(ctx.indent * depth);
    const parts = inited.map((f) => {
        const ftype = ctx._fieldTypeCType(f);
        if (ftype === 'String' && ctx._isHeapStringInit(f.init!) && !_warnedFieldInits.has(f.init!)) {
            _warnedFieldInits.add(f.init!);
            ctx._warnTransientStringStore(f.init, f.name ?? 'field');
        }
        // #386: an array literal as a field default lands in long-lived
        // storage released by the owner's _free cascade — heapify it (the
        // stack-buffer literal would be free()d by the cascade, UB). The
        // xmalloc/memcpy statements go into `lines` before the enclosing
        // `{ ... }` initializer is consumed. Spread literals keep the legacy
        // path for now (same shape as the #298 s3 gate in vardecl).
        if (f.init!.kind === 'ArrayLit' && ftype.startsWith('Array_') && !ftype.endsWith(' *')
            && !(f.init as { elems?: { spread?: boolean }[] }).elems?.some((e) => e.spread)) {
            const elemIdent = ftype.slice(6);
            const et = ctx._arrIdentToCType(elemIdent);
            ctx._ensureArrayStruct(ftype, et);
            ctx._ensureArrayFreeMacro(elemIdent, ftype, et);
            const prevET = ctx._expectedType;
            ctx._expectedType = et.startsWith('Array_') ? et : null;
            const elems = ctx.arrayLitToC(f.init as never, et, lines, depth);
            ctx._expectedType = prevET;
            if (elems.length === 0) return `.${f.name} = (${ftype}){0}`;
            const bufVar = `_lit_${ctx.tempCount++}`;
            const heapVar = `_d_${ctx.tempCount++}`;
            lines.push(`${I}${et} ${bufVar}[] = {${elems.join(', ')}};`);
            lines.push(`${I}${et} *${heapVar} = (${et}*)_tsc_arr_data_alloc(${elems.length} * sizeof(${et}));`);
            lines.push(`${I}memcpy(${heapVar}, ${bufVar}, ${elems.length} * sizeof(${et}));`);
            return `.${f.name} = (${ftype}){.data = ${heapVar}, .length = ${elems.length}, .capacity = ${elems.length}}`;
        }
        const prev = ctx._expectedType;
        ctx._expectedType = ftype;
        const c = ctx.exprToC(f.init!, lines, depth);
        ctx._expectedType = prev;
        return `.${f.name} = ${c}`;
    });
    return `{ ${parts.join(', ')} }`;
}

// new-expr.ts

// Zero value for a synthesized ctor parameter the call site left out
// (#356): trailing fields are optional like TS field defaults — the missing
// ones get the type's zero. Strings use the NULL string ({0} matches the
// `{0}` struct-init pose and retain/release safely on it).
export function _zeroForCType(ct: string): string {
  if (ct === 'String') return '(String){0}';
  if (ct === 'bool') return 'false';
  if (ct === 'f32' || ct === 'f64' || ct === 'd32_t') return '0';
  if (ct.endsWith(' *')) return 'NULL';
  if (/^(u?int(8|16|32|64)_t|size_t|ptrdiff_t|intptr_t|uintptr_t)$/.test(ct)) return '0';
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(ct)) return `(${ct}){0}`;
  return '0';
}

export function newToC(ctx: CodeGenContext, node: New, lines: string[], depth: number): string {
    const { name, args } = node;
    for (const a of args ?? []) ctx._checkNoBareThrows(a.expr ?? a);
    const argsC = ctx.argsToC(args, lines, depth);

    // new Error("msg") → (TscError){ .message = STR_LIT("msg") }
    if (name === 'Error') {
      const msgArg = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
      return `(TscError){ .message = ${msgArg} }`;
    }

    // new Map<K,V>() → tsc_map_create_K_V()
    if (name === 'Map') {
      if (ctx._strictRules?.has('no-dynamic-alloc')) {
        throw ctx.errorCode('E206', node, { detail: 'Map requires heap allocation' });
      }
      if (ctx._allocatorName === 'static' && !args[0]) {
        const [kt2, vt2] = (node.typeArgs ?? []).map((t: TypeAnn) => ctx.resolveType(t));
        const k2 = kt2 ? ctx.ctypeToTsName(kt2) : 'string';
        const v2 = vt2 ? ctx.ctypeToTsName(vt2) : 'i32';
        throw ctx.errorCode('E301', null, { detail: `'new Map<${k2}, ${v2}>()' requires a capacity argument when allocator is "static"; use 'new Map<${k2}, ${v2}>(N)'` });
      }
      const [kt, vt] = (node.typeArgs ?? []).map((t: TypeAnn) => ctx.resolveType(t));
      const k = kt ? ctx.cTypeToIdent(kt) : 'string';
      const v = vt ? ctx.cTypeToIdent(vt) : 'i32';
      const suffix = `${k}_${v}`;
      // Idempotent: runtime suffixes (string_i32/string_string) no-op, everything
      // else emits the TscMap_K_V block into the generated C
      ctx._ensureMapStruct(suffix);
      return `tsc_map_create_${k}_${v}()`;
    }

    // new Array<T>(N) or new Array(N) — heap-allocated array
    if (name === 'Array') {
      if (ctx._strictRules?.has('no-dynamic-alloc') && args[0]) {
        const argLit = args[0].expr?.kind === 'Literal' && args[0].expr.litType === 'number';
        if (!argLit) {
          throw ctx.errorCode('E206', node, { detail: 'use fixed-size array or compile-time constant' });
        }
      }
      if (ctx._allocatorName === 'static' && !args[0]) {
        const et2 = node.typeArgs?.[0] ? ctx.resolveType(node.typeArgs[0]) : 'int32_t';
        const tsName = ctx.ctypeToTsName(et2);
        throw ctx.errorCode('E301', null, { detail: `'new Array<${tsName}>()' requires a capacity argument when allocator is "static"; use 'new Array<${tsName}>(N)'` });
      }
      // Determine element type from type args or annotation context
      let et = 'int32_t';
      if (node.typeArgs?.[0]) et = ctx.resolveType(node.typeArgs[0]);
      else if (ctx._newArrayElemHint) et = ctx._newArrayElemHint;
      const elemIdent = ctx._arrayElemIdent(et);
      const arrName = `Array_${elemIdent}`;
      ctx._ensureArrayStruct(arrName, et);
      ctx._ensureArrayCreateMacro(elemIdent, arrName, et);
      const capArg = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : '0';
      return `tsc_array_create_${elemIdent}(${capArg})`;
    }

    // new Arc<T>()
    if (name === 'Arc') {
      if (ctx._allocatorName === 'static') {
        const t2 = node.typeArgs?.[0] ? ctx.resolveType(node.typeArgs[0]) : 'void';
        const tsName = ctx.ctypeToTsName(t2);
        throw ctx.errorCode('E301', null, { detail: `'new Arc<${tsName}>()' requires heap allocation (ARC), which is unavailable when allocator is "${ctx._allocatorName}"` });
      }
      const t = node.typeArgs?.[0] ? ctx.resolveType(node.typeArgs[0]) : 'void';
      return `tsc_arc_alloc(sizeof(${t}))`;
    }

    // new Weak<T>(val)
    if (name === 'Weak') {
      return `tsc_weak_create(${argsC})`;
    }

    // new Date() / new Date(ms) / new Date(y, m, d, ...) → tsc_date_*
    if (name === 'Date') {
      if (args.length === 0) {
        return `(Date){ tsc_date_now() }`;
      }
      if (args.length === 1) {
        const arg0 = args[0].expr ?? args[0];
        if (arg0.kind === 'Literal' && arg0.litType === 'string') {
          // new Date("ISO string") — parse via strptime
          return `tsc_date_from_ms(tsc_date_parse_iso(${ctx.exprToC(arg0, lines, depth)}))`;
        }
        const msC = ctx.exprToC(arg0, lines, depth);
        return `tsc_date_from_ms((int64_t)(${msC}))`;
      }
      // new Date(year, month, day[, h, m, s, ms])
      const a = args.map((a: Argument) => ctx.exprToC(a.expr ?? a, lines, depth));
      return `tsc_date_from_ymd(${a[0]}, ${a[1]}, ${a[2] ?? 1}, ${a[3] ?? 0}, ${a[4] ?? 0}, ${a[5] ?? 0}, ${a[6] ?? 0})`;
    }

    // new Readonly(val) → transparent: just return the value
    if (name === 'Readonly') {
      return args[0] ? ctx.exprToC(args[0].expr ?? args[0], lines, depth) : '{0}';
    }

    // new Atomic<T>(val)
    if (name === 'Atomic') {
      const t = node.typeArgs?.[0] ? ctx.resolveType(node.typeArgs[0]) : 'int32_t';
      return `{.value = ${argsC || '0'}}`;
    }

    // new Channel<T>(cap)
    if (name === 'Channel') {
      const t = node.typeArgs?.[0] ? ctx.cTypeToIdent(ctx.resolveType(node.typeArgs[0])) : 'i32';
      return `{ ._inner = tsc_channel_create_${t}(${argsC}) }`;
    }

    // new Signal<T>(val)
    if (name === 'Signal') {
      const t = node.typeArgs?.[0] ? ctx.cTypeToIdent(ctx.resolveType(node.typeArgs[0])) : 'i32';
      return `tsc_signal_create_${t}(${argsC})`;
    }

    // new AbortController()
    if (name === 'AbortController') {
      return `tsc_abort_controller_create()`;
    }

    // new UDPSocket() → tsc_udp_create()
    if (name === 'UDPSocket') {
      return `tsc_udp_create()`;
    }

    // new WebSocketServer() → tsc_ws_server_create()
    if (name === 'WebSocketServer') {
      return `tsc_ws_server_create()`;
    }

    // new Promise<T>(executor) in expression position — #398 Ф3/2: only the
    // stored-declaration form is modeled (the executor body is emitted inline
    // where the declaration stands and settles into that variable/field); a
    // bare new Promise has no target to settle into. Stored decls never get
    // here: vardecl.ts / async-stmt.ts intercept them first.
    if (name === 'Promise') {
      throw ctx.errorCode('E415', node, { detail: `TypeError: 'new Promise<T>(executor)' is only supported as a stored declaration ('const p = new Promise<T>(executor)') — the executor model has no expression form yet` });
    }

    // new URL(...)
    if (name === 'URL') {
      if (args.length === 1) return `tsc_url_parse(${argsC})`;
      if (args.length === 2) return `tsc_url_parse_relative(${argsC.split(', ')[0]}, &${argsC.split(', ')[1]})`;
    }

    // Generic class instantiation: new Box<i32>(42) → Box_i32_new(42)
    if (ctx._genericClasses?.has(name)) {
      const typeArgs = node.typeArgs ?? [];
      const monoName = ctx.ensureMonoClass(name, typeArgs);
      // #388 bug 4: a ctor-less template used to emit an X_new() call that
      // is never defined (emitMonoClass only emits ctors that exist) — the
      // mono compiled to invalid C. Mirror the non-generic semantics below:
      // no ctor + arguments is E415, no ctor + no arguments is the
      // zero/field-default literal over the registered mono layout.
      const tmpl = ctx._genericClasses.get(name) as ClassDecl;
      const hasCtor = (tmpl.members ?? []).some((m) => m.kind === 'Method' && m.name === 'constructor');
      const isHeapTmpl = ctx._isPtrAlloc(tmpl.decorators);
      if (!hasCtor && !isHeapTmpl) {
        if ((node.args?.length ?? 0) > 0) {
          throw ctx.errorCode('E415', node, { detail: `TypeError: class '${name}' has no constructor: 'new ${name}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${node.args!.length})` });
        }
        const mcls = ctx.classes.get(monoName);
        if (mcls) {
          const allReadonly = (mcls.fields?.length ?? 0) > 0 &&
            mcls.fields!.every((f) => f.modifiers?.includes('readonly'));
          if (!allReadonly) ctx._lastSuppressConst = true;
          const lit = classInitLiteral(ctx, mcls, lines, depth);
          return ctx._inReturnContext ? `(${monoName})${lit}` : lit;
        }
      }
      return `${monoName}_new(${argsC})`;
    }

    // Known class with constructor
    const cls = ctx.classes.get(name);
    if (cls) {
      const cname = cls._cname ?? name;
      // #399 stage 3: arena class — bump-allocate from the NAMED Arena
      // binding (design §3.2/§4). The name resolves lexically at the
      // new-site: an `Arena.new(N)` local/global (by value → &) or a
      // Mut<Arena> parameter (already Arena*). A by-value Arena parameter
      // would bump a cursor COPY — E412. OOM aborts in the runtime
      // (panic[E403]), so unlike @pool this never needs try/catch.
      if (cls._isArena) {
        const arenaName = cls._arenaName!;
        const sym = ctx.lookup(arenaName);
        if (!sym) {
          throw ctx.errorCode('E412', node, { detail: `@arena("${arenaName}") names no binding in this scope — declare 'const ${arenaName} = Arena.new(N)' or pass it as a 'Mut<Arena>' parameter before "new ${name}()"` });
        }
        // #402: a module-level arena is a renamed static global (prefix +
        // name); resolve through the symbol's C alias exactly like Ident
        // emission does — a bare TS name would reference an undeclared
        // identifier in cross-module code (owner and importer alike).
        const arenaC = sym._cAlias ?? arenaName;
        let arenaPtr: string;
        if (sym.ctype === 'Arena') {
          if (sym._isFnParam) {
            throw ctx.errorCode('E412', node, { detail: `"${arenaName}" is a by-value Arena parameter — allocations must go through the caller's arena; pass it as 'Mut<Arena>'` });
          }
          arenaPtr = `&${arenaC}`;
        } else if (sym.ctype === 'Arena *') {
          arenaPtr = arenaC;
        } else if (sym.ctype === 'const Arena *') {
          throw ctx.errorCode('E412', node, { detail: `"${arenaName}" is a Ref<Arena> — allocations mutate the cursor; pass it as 'Mut<Arena>'` });
        } else {
          throw ctx.errorCode('E412', node, { detail: `@arena("${arenaName}") must name an Arena binding — "${arenaName}" is ${sym.ctype}, not Arena; use 'const ${arenaName} = Arena.new(N)'` });
        }
        ctx._lastSuppressConst = true;
        const tmpName = `_arenaobj_${ctx.tempCount++}`;
        lines.push(`${cname} *${tmpName} = (${cname} *)tsc_arena_alloc(${arenaPtr}, sizeof(${cname}));`);
        const hasCtor = cls.methods?.some((m) => m.name === 'constructor');
        if (hasCtor) {
          // argsC (argsToC) already evaluated each argument ONCE, hoisting
          // fresh heap strings into _arg_N temps released after the
          // statement — the ctor retains the borrow, so re-mapping node.args
          // here would double-evaluate the expression and leak one ref.
          lines.push(`*${tmpName} = ${cname}_new(${argsC});`);
        } else {
          lines.push(`*${tmpName} = (${cname})${classInitLiteral(ctx, cls, lines, depth)};`);
        }
        return tmpName;
      }
      // Heap class: new HeapClass() → malloc + constructor (auto-free on scope exit)
      if (cls._isHeap) {
        // #416 arc-class: a @heap class named inside a strong Arc<...>
        // (_arcClasses mark) switched to the arc model globally — every
        // allocation goes through tsc_arc_alloc, mirroring the #405 Arc
        // expectation branch below (fresh rc=1, the consumer owns the ref).
        if (ctx._arcClasses?.get(cname)?.arc) {
          if (ctx._allocatorName === 'static') {
            throw ctx.errorCode('E301', node, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
          }
          const hasArcCtor = cls.methods?.some((m) => m.name === 'constructor');
          if (!hasArcCtor && (node.args?.length ?? 0) > 0) {
            throw ctx.errorCode('E415', node, { detail: `TypeError: class '${name}' has no constructor: 'new ${name}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${node.args!.length})` });
          }
          ctx._lastSuppressConst = true;
          const tmpName = `_tsc_arc_${ctx.tempCount++}`;
          lines.push(`${cname} *${tmpName} = tsc_arc_alloc(sizeof(${cname}));`);
          if (hasArcCtor) {
            // X_new's {0}-based return wipes the block's _refcount=1 — restore
            // it (same rule as the #405 branch: a shared handle needs an
            // exact count or release at rc=0 frees a live owner's block).
            lines.push(`*${tmpName} = ${cname}_new(${argsC});`);
            lines.push(`${tmpName}->_refcount = 1;`);
          } else {
            // Partial compound literal zeroes the unnamed prefix too.
            lines.push(`*${tmpName} = (${cname})${classInitLiteral(ctx, cls, lines, depth)};`);
            lines.push(`${tmpName}->_refcount = 1;`);
          }
          return tmpName;
        }
        ctx._lastSuppressConst = true;
        const tmpName = `_heap_${ctx.tempCount++}`;
        ctx.includes.add('#include <stdlib.h>');
        lines.push(`${cname} *${tmpName} = (${cname} *)tsc_malloc(sizeof(${cname}));`);
        const hasCtor = cls.methods?.some((m) => m.name === 'constructor');
        if (hasCtor) {
          // Same single-evaluation contract as the stack ctor call above:
          // reuse argsC — re-mapping node.args double-evaluates runtime
          // string args (one ref leaks: the ctor retains the inline copy,
          // only the hoisted _arg_N temp is ever released).
          lines.push(`*${tmpName} = ${cname}_new(${argsC});`);
        } else {
          lines.push(`*${tmpName} = (${cname})${classInitLiteral(ctx, cls, lines, depth)};`);
        }
        return tmpName;
      }
      // Pool class: new PoolClass() → alloc from pool + null check
      if (cls._isPool) {
        ctx._ensurePoolAlloc(cname);
        ctx._lastSuppressConst = true;
        const allocResult = `${cname}_alloc()`;
        const tmpName = `_pool_${ctx.tempCount++}`;
        lines.push(`${cname} *${tmpName} = ${allocResult};`);
        if (!ctx._throwsCtx && !ctx._inTryBlock) {
          throw ctx.errorCode('E415', node, { detail: `pool allocation via "new ${name}()" may fail; wrap in try/catch or declare function as "throws Error"` });
        }
        lines.push(`if (${tmpName} == NULL) {`);
        // The _arg_N temps were hoisted BEFORE the alloc (argsToC); their
        // post-statement releases would land after the jump below and never
        // run on this path — release them here instead. The normal flush
        // still serves the success path; each copy runs exactly once.
        for (const _cu of ctx._postStmtCleanups ?? []) lines.push(`    ${_cu}`);
        const errC = `(TscError){ .message = STR_LIT("pool exhausted: ${name}") }`;
        if (ctx._usesGotoCleanup) {
          lines.push(`    _result = (${ctx._throwsCtx!.resultType}){.ok = false, .error = ${errC}};`);
          lines.push(`    goto cleanup;`);
        } else if (ctx._throwsCtx) {
          lines.push(`    return (${ctx._throwsCtx.resultType}){.ok = false, .error = ${errC}};`);
        } else if (ctx._inTryBlock) {
          lines.push(`    ${ctx._tryCatchInfo!.errVar} = ${errC};`);
          lines.push(`    goto ${ctx._tryCatchInfo!.catchLabel};`);
        } else {
          lines.push(`    ${errC};`);
          lines.push(`    abort();`);
        }
        lines.push(`}`);
        // #399 stage 2 §4: pool new mirrors heap new — the constructor runs on
        // every allocation (zero-arg included); a ctor-less new writes the
        // zero/field-default literal so a reused slot starts fresh (П2: TS
        // new is a fresh instance, never the previous owner's bytes).
        const hasCtor = cls.methods?.some((m) => m.name === 'constructor');
        if (hasCtor) {
          // Same single-evaluation contract as heap/stack — reuse argsC.
          lines.push(`*${tmpName} = ${cname}_new(${argsC});`);
        } else {
          lines.push(`*${tmpName} = (${cname})${classInitLiteral(ctx, cls, lines, depth)};`);
        }
        return tmpName;
      }
      // #405: `new T(...)` under an Arc<T> expectation (an `Arc<T>[]`
      // push/index-assign argument) — allocate the refcounted block and run
      // the constructor inside it, mirroring _tryArcFieldAssign. The
      // value-class stack form below has nowhere to put the refcount header
      // and would emit a by-value `T_new(...)` into a `T *` slot. Fresh
      // rc=1 from tsc_arc_alloc: the consumer owns the single ref (push
      // move-in; call-site borrows retain separately).
      if (_isArcPtrType(ctx, ctx._expectedType) === cname) {
        if (ctx._allocatorName === 'static') {
          throw ctx.errorCode('E301', node, { detail: `"Arc<T>" requires a heap allocator; "${ctx._allocatorName}" allocator does not support ARC` });
        }
        const hasArcCtor = cls.methods?.some((m) => m.name === 'constructor');
        if (!hasArcCtor && (node.args?.length ?? 0) > 0) {
          throw ctx.errorCode('E415', node, { detail: `TypeError: class '${name}' has no constructor: 'new ${name}<...>(...)' with arguments has nowhere to go — declare a constructor (Expected 0 arguments, but got ${node.args!.length})` });
        }
        ctx._lastSuppressConst = true;
        const tmpName = `_tsc_arc_${ctx.tempCount++}`;
        lines.push(`${cname} *${tmpName} = tsc_arc_alloc(sizeof(${cname}));`);
        if (hasArcCtor) {
          // Same single-evaluation contract as heap/arena/pool — reuse argsC.
          // The {0}-based struct X_new returns wipes the block's _refcount=1
          // — restore it: a shared handle needs an accurate count (release
          // at rc=0 would free a block another owner still points at).
          lines.push(`*${tmpName} = ${cname}_new(${argsC});`);
          lines.push(`${tmpName}->_refcount = 1;`);
        } else {
          // Partial compound literal zeroes the unnamed prefix too.
          lines.push(`*${tmpName} = (${cname})${classInitLiteral(ctx, cls, lines, depth)};`);
          lines.push(`${tmpName}->_refcount = 1;`);
        }
        return tmpName;
      }
      const hasCtor = cls.methods?.some((m) => m.name === 'constructor');
      // Suppress const for class instances unless ALL fields are readonly
      const allReadonly = (cls.fields?.length ?? 0) > 0 &&
        cls.fields?.every((f) => f.modifiers?.includes('readonly'));
      if (!allReadonly) ctx._lastSuppressConst = true;
      if (hasCtor) return `${cname}_new(${argsC})`;
      // Throws classes have a synthesized _new over their fields (#356):
      // message first when present, then every parameterless payload field.
      // Trailing fields are optional — a call with fewer arguments zeroes
      // the rest (TS field-default semantics); more arguments is an error.
      if (cls._isThrowsClass) {
        const synth = cls._synthCtorParams;
        if (synth) {
          const n = node.args?.length ?? 0;
          if (n > synth.length) {
            throw ctx.errorCode('E415', node, { detail: `TypeError: throws class constructor '${name}' takes at most ${synth.length} argument(s) (${synth.map((p2) => p2.name).join(', ')}), but got ${n}` });
          }
          // Zero-arg construction has no values for the fields: a zero-init
          // literal is the correct form (String slots become the NULL
          // string, which X_free releases safely). Calling X_new() would be
          // invalid C for a multi-field signature (#369).
          if (n === 0) {
            return ctx._inReturnContext ? `(${cname}){0}` : `{0}`;
          }
          if (n < synth.length) {
            const parts = (node.args ?? []).map((a: Argument) => ctx.exprToC(a.expr ?? a, lines, depth));
            for (let i = n; i < synth.length; i++) parts.push(_zeroForCType(synth[i].ctype));
            return `${cname}_new(${parts.join(', ')})`;
          }
        }
        return `${cname}_new(${argsC})`;
      }
      // Class decorator inits: flag for injection after VarDecl emit
      if (cls._decoratorInits?.length) ctx._pendingDecoratorInits = cls._decoratorInits;
      // #357: a ctor-less class outside the throws contract has no function
      // to receive arguments — they used to be silently dropped by the {0}
      // initializer (TS: "Expected 0 arguments, but got N").
      // #235: @struct gets the same error (an earlier #357 exemption hoped
      // for aggregate-literal init, which never shipped — args kept being
      // silently zero-dropped).
      if ((node.args?.length ?? 0) > 0) {
        const remedy = cls._isInline
          ? `declare a constructor or assign fields after 'new ${name}()'`
          : `declare a constructor or a 'throws' signature`;
        throw ctx.errorCode('E415', node, { detail: `TypeError: ${cls._isInline ? '@struct ' : ''}class '${name}' has no constructor: 'new ${name}(...)' with arguments has nowhere to go — ${remedy} (Expected 0 arguments, but got ${node.args!.length})` });
      }
      // Field defaults (plain, readonly modifier or @readonly decorator) →
      // designated initializer literal; `{0}` when no field has a default.
      // In return context, compound literal syntax is required; in declarations, {0} works too
      const lit = classInitLiteral(ctx, cls, lines, depth);
      return ctx._inReturnContext ? `(${cname})${lit}` : lit;
    }

    // Unknown: zero-init struct
    ctx._lastSuppressConst = true;
    return `(${name}){0}`;
}

  // ----------------------------------------------------------------
  // Arrow function hoisting
  // ----------------------------------------------------------------
export function hoistArrow(ctx: CodeGenContext, node: Arrow | FuncExpr, retType: string | null | undefined, hint?: unknown) {
    // Memoized per node (#298 s3): some call paths evaluate one argument
    // expression twice (array `push` rebuilds the element from a second
    // pass). A second hoist would emit a duplicate (unused) lambda and split
    // the numbering — reuse the first hoist name. Keyed by retType+hint so
    // distinct call conventions of one node never collide.
    const _key = `${retType ?? ''}|${String(hint ?? '')}`;
    const _memo = ctx._closureMemo.get(node) as { arrowKey: string; name: string } | undefined;
    if (_memo && _memo.arrowKey === _key) return _memo.name;
    const name = _hoistArrowImpl(ctx, node, retType, hint);
    ctx._closureMemo.set(node, { arrowKey: _key, name });
    return name;
}

function _hoistArrowImpl(ctx: CodeGenContext, node: Arrow | FuncExpr, retType: string | null | undefined, hint?: unknown) {
    const n = ctx.lambdaCount++;
    // Determine return type from body
    let ret = retType === 'void' ? ctx.inferArrowReturn(node) : retType;
    // Name uses the mangled return type (e.g. _lambda_0_i32)
    const retSuffix = ctx.cTypeToIdent(ret ?? 'void');
    const _pfx = ctx._modulePrefix ?? '';
    const name = `${_pfx}_lambda_${n}_${retSuffix}`;
    const paramStrs = (node.params ?? []).map((p: Param, i: number) => {
      // #443: same fixed-array parameter decay as plain functions and
      // closures — resolveType drops the array-ness, so the lambda body
      // would see a scalar, not an array.
      if (p.typeAnn?.kind === 'TypeFixedArray') {
        throw ctx.errorCode('E428', null, {
          detail: `parameter '${p.name}' is declared ${ctx.ctypeToTsName(ctx.resolveType(p.typeAnn.element))}[${p.typeAnn.size}] — declare it Ref<T[]>/Mut<T[]> instead`,
        });
      }
      const hinted = ctx._lambdaParamHint?.[i];
      const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : (hinted ?? 'void *');
      return ct === 'String *' ? `${ct}${p.name}` : `${ct} ${p.name}`;
    });
    if (ctx._lambdaParamHint) {
      for (let i = (node.params?.length ?? 0); i < ctx._lambdaParamHint.length; i++) {
        const ct = ctx._lambdaParamHint[i];
        paramStrs.push(ct === 'String *' ? `${ct} _unused_${i}` : `${ct} _unused_${i}`);
      }
    }
    const lines: string[] = [];
    ctx.pushScope();
    ctx._inHoistedLambda = true;
    // #366: a value-class param of the lambda is an owned local of the callee
    // — released at body end through the same routes as function params
    // (scope end, returns, suppress on `return p`). User classes only:
    // synthesized shapes (_anon_*, Pick/Omit/Partial) may alias borrowed
    // fields and must not release.
    const _paramCleanups: string[] = [];
    const _classParamNames = new Set<string>();
    for (let i = 0; i < (node.params ?? []).length; i++) {
      const p = node.params[i];
      const hinted = ctx._lambdaParamHint?.[i];
      const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : (hinted ?? 'void *');
      const symInfo: Record<string, unknown> = { ctype: ct, varKind: 'const' };
      if (ct === 'String *') {
        symInfo.isPointer = true;
        symInfo.isRefParam = true;
        symInfo.derefType = 'String';
      }
      // #464: same fn-typed param contract as plain functions (func.ts) and
      // capturing closures (closures.ts) — the annotation's param/ret C
      // types drive calls through this param in the body.
      if (p.typeAnn?.kind === 'TypeFunc') {
        symInfo.closureRetType = (p.typeAnn as TypeFunc).ret ? ctx.resolveType((p.typeAnn as TypeFunc).ret!) : 'void';
        symInfo.closureParamTypes = ((p.typeAnn as TypeFunc).params ?? []).map((pt: TypeAnn) => ctx.resolveType(pt));
      }
      ctx.define(p.name, symInfo);
      if (p.typeAnn && ctx.classes.get(ct)?._userClass) {
        ctx._ensureClassFree(ct);
        const _freeFn = ctx.classes.get(ct)?._classFreeFn;
        if (_freeFn) {
          // The lambda lands in the lambda section, above topLevel where the
          // companion definitions live — forward-declare the release call.
          ctx.addFwd(`static void ${_freeFn}(${ct} *self);`);
          _paramCleanups.push(`${_freeFn}(&${p.name})`);
          _classParamNames.add(p.name);
        }
      } else if (p.typeAnn && ct.startsWith('Array_') && !ct.endsWith(' *')) {
        // #394 Ф2: a by-value Array_ param is an owned local of the lambda —
        // same rule as a value-class param (#355), see func.ts. The free
        // macro is an #define in the fwd section (above the lambda), so no
        // forward declaration is needed.
        const _elemIdent = ct.slice(6);
        ctx._ensureArrayStruct(ct, ctx._arrIdentToCType(_elemIdent));
        ctx._ensureArrayFreeMacro(_elemIdent, ct, ctx._arrIdentToCType(_elemIdent));
        _paramCleanups.push(`tsc_array_free_${_elemIdent}(&${p.name})`);
      }
    }
    // #295 v2c: isolate the cleanup machinery — the lambda body is a separate
    // C function; its Returns must not flush the enclosing block's cleanup
    // frames (e.g. the block env release registered before statements run).
    const prevCleanupStack = ctx._blockCleanupStack;
    const prevLoopCleanups = ctx._loopBodyCleanups;
    ctx._blockCleanupStack = [{ list: [], set: new Set() }];
    ctx._loopBodyCleanups = null;
    // #298 s4: a non-capturing lambda is a plain C fn (`void *_env`) — no env
    // is lexically reachable inside it; body blocks start a fresh parentless
    // chain (any outer var reference would have turned this into a closure).
    const prevActive = ctx._activeEnv;
    const prevEnvParamType = ctx._envParamType;
    ctx._activeEnv = null;
    ctx._envParamType = null;
    // #295 v2b boundary: nested named functions inside closures — the
    // pre-scan throws E020 (shared-cell closures arrive in v2c).
    const _prevBuildingClosure = ctx._buildingClosureBody;
    ctx._buildingClosureBody = true;
    try {
      if (node.body.kind === 'Block') {
        // Parked for visitBlock: registers them into the body frame exactly
        // like a local's cleanup (scope end, returns, suppress-on-move-out).
        ctx._pendingParamCleanups = _paramCleanups.length ? _paramCleanups : null;
        // #473 item 2: the lambda body block is a C fn body — visitFnBody
        // runs the var-hoist scan on it (a plain visitBlock skipped the
        // hook, so a `var` use-before-decl emitted an undeclared read).
        ctx.visitFnBody(node.body, lines, 0);
      } else {
        const c = ctx.exprToC(node.body, lines, 0);
        const bodySym = node.body.kind === 'Ident' ? ctx.lookup(node.body.name) : null;
        if (ret === 'void') {
          lines.push(`${c};`);
          for (const cu of _paramCleanups) lines.push(`${cu};`);
        } else if (node.body.kind === 'Ident' && _classParamNames.has(node.body.name)) {
          // `return p;` — the param moves out with the return value: release
          // suppressed, mirroring the block-body Return path.
          lines.push(`return ${ctx._derefStrPtr(bodySym, c)};`);
        } else if (_paramCleanups.length > 0) {
          // Evaluate into a temp, release the owned params, then return —
          // the expression may read their fields, so free must come after.
          const _retTmp = `_lam_ret_${ctx.tempCount++}`;
          lines.push(`${ret} ${_retTmp} = ${ctx._derefStrPtr(bodySym, c)};`);
          for (const cu of _paramCleanups) lines.push(`${cu};`);
          lines.push(`return ${_retTmp};`);
        } else {
          lines.push(`return ${ctx._derefStrPtr(bodySym, c)};`);
        }
      }
    } finally {
      ctx._pendingParamCleanups = null;
      ctx._buildingClosureBody = _prevBuildingClosure;
      ctx._activeEnv = prevActive;
      ctx._envParamType = prevEnvParamType;
      ctx._blockCleanupStack = prevCleanupStack;
      ctx._loopBodyCleanups = prevLoopCleanups;
    }
    ctx.popScope();
    ctx._inHoistedLambda = false;
    // Env-forwarding call convention: every callable stored in tsc_closure.fn
    // (capturing or not) takes `void *env` as its first parameter
    ctx.addLambda(`static ${ret} ${name}(${['void *_env', ...paramStrs].join(', ')}) {`);
    for (const l of lines) ctx.addLambda('    ' + l);
    ctx.addLambda('}');
    ctx.addLambda('');
    return name;
}

export function _scanReturnExpr(ctx: CodeGenContext, node: unknown): Expression | null {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const child of node) { const r = ctx._scanReturnExpr(child); if (r) return r; }
      return null;
    }
    const n = node as Record<string, unknown>;
    if (n.kind === 'Return' && (n.expr || n.value)) return (n.expr || n.value) as Expression;
    for (const key of Object.keys(n)) {
      if (key === 'kind') continue;
      const child = n[key];
      if (child && typeof child === 'object') { const r = ctx._scanReturnExpr(child); if (r) return r; }
    }
    return null;
}

export function inferArrowReturn(ctx: CodeGenContext, node: Arrow | FuncExpr) {
    if (node.returnType) return ctx.resolveType(node.returnType);
    const hasParams = node.params?.length > 0;
    if (hasParams) {
      ctx.pushScope();
      for (let i = 0; i < node.params.length; i++) {
        const p = node.params[i];
        const rawCt = p.typeAnn ? ctx.resolveType(p.typeAnn) : (ctx._lambdaParamHint?.[i] ?? 'void *');
        const inferCt = rawCt === 'String *' ? 'String' : rawCt;
        ctx.define(p.name, { ctype: inferCt });
      }
    }
    let result = 'void';
    if (node.body.kind !== 'Block') {
      result = ctx.inferType(node.body) ?? 'void';
    } else {
      for (const stmt of (node.body.body ?? [])) {
        if (stmt.kind === 'VarDecl' && stmt.init) {
          const initCt = ctx.inferType(stmt.init);
          if (initCt) ctx.define(stmt.name, { ctype: initCt === 'String *' ? 'String' : initCt });
        }
      }
      const retExpr = ctx._scanReturnExpr(node.body);
      if (retExpr) result = ctx.inferType(retExpr) ?? 'void';
    }
    if (hasParams) ctx.popScope();
    return result;
}

  // Format a variable declaration: qualifier + ctype + name with proper pointer spacing
export function varDecl(ctx: CodeGenContext, qualifier: string, ctype: string, name: string) {
    if (qualifier === 'const ' && ctype.startsWith('const ')) qualifier = '';
    if (ctype.endsWith(' *')) return `${qualifier}${ctype}${name}`;
    return `${qualifier}${ctype} ${name}`;
}

export function arrowParamTypes(ctx: CodeGenContext, node: Arrow) {
    return (node.params ?? []).map((p: Param) => p.typeAnn ? ctx.resolveType(p.typeAnn) : 'void *').join(', ');
}

  // Expand an ArrayLit's elements into C initializer strings, handling spreads.
  // Spread `...arr` on a known C array expands to arr[0], arr[1], ...
