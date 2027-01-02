import type { Stmt, Param, Decorator, TypeAnn, TypeRef, FuncOverload, FuncDecl, DeclareModule, DeclareConst, DeclareFunction, VarDeclItem, New, Expression, ArrayLit } from '@tsclang/ast';
import type { CodeGenContext, DeclareModuleEntry } from '../../codegen.js';
// dispatch.ts
import { handleStdlibImport, LANGUAGE_BUILTINS } from '../../stdlib-registry.js';
import { _isInteriorMutableCollection } from '../misc/emit-helpers.js';
import { _isStaticMapKeyComparable } from '../calls/embedded-collections.js';
import { heapArrayLitStore, closureArrayLitElems, borrowedElemRetains } from '../misc/arrays.js';
export function visitTopLevel(ctx: CodeGenContext, node: Stmt) {
    if (!node) return;
    switch (node.kind) {
      case 'Import':
        // Check if source is a declared ambient module (declare module "name" { ... })
        if (ctx._declaredModules?.has(node.source)) {
          const decls = ctx._declaredModules.get(node.source)!;
          const requestedNames = new Set((node.names ?? []).map((n: string | { name: string }) => typeof n === 'object' ? n.name : n));
          for (const decl of decls) {
            if (!requestedNames.size || requestedNames.has(decl.name)) {
              if (decl.kind === 'DeclareFunction') ctx.visitDeclareFunction(decl as DeclareFunction);
              else if (decl.kind === 'DeclareConst') {
                const ct = ctx.resolveType(decl.typeAnn);
                ctx.topLevel.push(`extern ${ct} ${decl.name};`);
                ctx.topLevel.push('');
                ctx.define(decl.name, { ctype: ct, varKind: 'const' });
              }
            }
          }
          break;
        }
        // Handle stdlib imports via registry
        if (handleStdlibImport(ctx, node)) {
          break;
        }
      case 'ExportFrom': {
        // export { X, Y } from "./module"  OR  export { X, Y }  OR  export { X as Y }
        const { names, source } = node;
        if (source) {
          const resolvedPath = ctx._sourceToPath?.[source];
          const moduleExports = resolvedPath ? ctx._importedModules?.[resolvedPath] : null;
          for (const n of (names ?? [])) {
            const origName = typeof n === 'object' ? n.name : n;
            const localName = typeof n === 'object' && n.alias ? n.alias : origName;
            const entry = moduleExports?.[origName] ?? ctx.lookup(origName);
            if (entry) {
              ctx.define(localName, entry);
              ctx._exports.set(localName, entry);
            }
          }
        } else {
          for (const n of (names ?? [])) {
            const origName = typeof n === 'object' ? n.name : n;
            const exportName = typeof n === 'object' && n.alias ? n.alias : origName;
            let entry = ctx.lookup(origName);
            if (!entry) {
              entry = ctx.classes.get(origName) ?? null;
              if (!entry && ctx._typeAliases?.has(origName)) {
                entry = { _isTypeAlias: true, cType: ctx._typeAliases.get(origName) };
              }
            }
            if (entry) ctx._exports.set(exportName, entry);
          }
        }
        break;
      }
      case 'Export': {
        if (node.default) throw ctx.errorCode('E414', null, { detail: '"export default" is not allowed; use named exports only' });
        if (node.decl?.kind === 'FuncDecl') {
          ctx.visitFuncDecl(node.decl, true, true); // isExported=true → no static
        } else if (node.decl?.kind === 'ExtensionFunc') {
          ctx.visitExtensionFunc(node.decl);
        } else {
          ctx.visitTopLevel(node.decl);
        }
        // Track exported symbol for bundle system
        const _exportedName = (node.decl as { name?: string }).name;
        if (_exportedName) {
          let _entry = ctx.lookup(_exportedName);
          if (!_entry) {
            // Types live in type tables, not scope
            _entry = ctx.classes.get(_exportedName) ?? null;
            if (!_entry && ctx._typeAliases?.has(_exportedName)) {
              _entry = { _isTypeAlias: true, cType: ctx._typeAliases.get(_exportedName) };
            }
          }
          if (_entry) ctx._exports.set(_exportedName, _entry);
        }
        break;
      }
      case 'ClassDecl':   ctx.visitClassDecl(node); break;
      case 'Interface':   ctx.visitInterface(node); break;
      case 'Enum':        ctx.visitEnum(node); break;
      case 'TypeAlias':   ctx.visitTypeAlias(node); break;
      case 'FuncDecl':    ctx.visitFuncDecl(node, true, false); break; // not exported → static
      case 'FuncOverload':
        // Collect signatures; implementation FuncDecl will emit them

        { const _sigs = ctx._pendingOverloads.get(node.name) ?? [];
          // Check for duplicate/ambiguous signature
          const newSig = (node.params ?? []).map((p: Param) => p.typeAnn ? ctx.resolveType(p.typeAnn) : 'void *').join(', ');
          const dupSig = _sigs.find((s: FuncOverload) => {
            const sig = (s.params ?? []).map((p: Param) => p.typeAnn ? ctx.resolveType(p.typeAnn) : 'void *').join(', ');
            return sig === newSig;
          });
          if (dupSig) {
            const paramDesc = (node.params ?? []).map((p: Param) => `${p.name}: ${(p.typeAnn as TypeRef | undefined)?.name ?? '?'}`).join(', ');
            throw ctx.errorCode('E119', null, { detail: `ambiguous overload for '${node.name}': duplicate signature '(${paramDesc})'` });
          }
          _sigs.push(node);
          ctx._pendingOverloads.set(node.name, _sigs); }
        break;
      case 'VarDecl': {
        // #471: hoisted module-level `var` — the zero-init static was flushed
        // at program top (scanVarHoist + _loopVarGlobals in visitProgram);
        // the source declaration demotes to an assignment inside main, in
        // source order. 'VarDecls' items route here through visitTopLevel
        // too, so both statement forms are covered.
        if (node.varKind === 'var' && ctx.lookup(node.name)?._hoistedVar === true) {
          ctx.visitStmtInMain(node);
          break;
        }
        // #352 (W017): a top-level binding lives for the whole program —
        // a ring-pool String init is corrupted on the next pool wrap on
        // allocator 'static' profiles. Applies to every storage flavor below
        // (promoted static, volatile, static array/map — String inits can't
        // reach the array/map branches, the plain paths can).
        if (node.init && ctx._isHeapStringInit(node.init)) {
          ctx._warnTransientStringStore(node.init, node.name);
        }
        // process.argv assignment → alias _argv in scope, emit in main
        if (node.init?.kind === 'Member' &&
            node.init.object?.kind === 'Ident' && node.init.object.name === 'process' &&
            node.init.prop === 'argv') {
          ctx._useArgcArgv = true;
          // Array_string is predefined in runtime.h (no need to emit typedef)

          ctx._emittedArrayStructs.add('Array_string');
          ctx.define(node.name, { ctype: 'Array_string', varKind: node.varKind, _cAlias: '_argv' });
          break;
        }
        // volatile<T> global variable → emit as plain global C var (before main)
        if (node.typeAnn?.kind === 'TypeRef' && node.typeAnn.name === 'volatile') {
          const vCtype = ctx.resolveType(node.typeAnn);
          const vInit = node.init ? ctx.exprToC(node.init) : '0';
          ctx.addTop(`${vCtype} ${node.name} = ${vInit};`);
          ctx.addTop('');
          ctx.define(node.name, { ctype: vCtype, varKind: node.varKind });
          break;
        }

        // @static decorator: emit as compile-time static backing (BSS-friendly)
        const staticDec = (node.decorators ?? []).find((d: Decorator) => d.name === 'static');
        if (staticDec && node.init?.kind === 'New' && node.init.name === 'Array') {
          const capArg = node.init.args?.[0];
          if (capArg) {
            const capC = ctx.exprToC(capArg.expr, [], 0);
            const et = node.init.typeArgs?.[0] ? ctx.resolveType(node.init.typeArgs[0]) : 'int32_t';
            const etId = ctx.cTypeToIdent(et);
            const dataVar = `${node.name}_data`;
            const arrName = `Array_${etId}`;
            // #440: emit through the real Array_T typedef, not an anonymous
            // layout-identical struct — the checked write macro's first
            // statement is `Array_T *_a_ = (arr);` and an anonymous type is
            // a different pointer type (invalid C). _ensureArrayStruct
            // routes the typedef into the typedefs section, which the
            // assembly always places before this topLevel declaration.
            ctx._ensureArrayStruct(arrName, et);
            ctx.topLevel.push(`static ${et} ${dataVar}[${capC}];`);
            ctx.topLevel.push(`static ${arrName} ${node.name} = {`);
            ctx.topLevel.push(`    .data = ${dataVar}, .length = 0, .capacity = ${capC}`);
            ctx.topLevel.push(`};`);
            ctx.topLevel.push('');
            ctx.define(node.name, { ctype: arrName, varKind: node.varKind, elemType: etId, arrElemCType: et, isArray: true, _isStaticArray: true });
            break;
          }
        }
        if (staticDec && node.typeAnn?.kind === 'TypeFixedArray') {
          const et = ctx.resolveType(node.typeAnn.element);
            const size = node.typeAnn.size;
            if (ctx._ramSize != null) {
              const bytes = size * ctx._cTypeBytes(et);
              ctx._bssUsage = (ctx._bssUsage ?? 0) + bytes;
              if (ctx._bssUsage > ctx._ramSize) {
                throw ctx.errorCode('E305', null, { detail: `Static BSS usage (${ctx._bssUsage} bytes) exceeds ram_size (${ctx._ramSize} bytes)` });
              }
            }
            const initLines: string[] = [];
            ctx.visitStmt(node, initLines, 0);
            // Rewrite the emitted line to be static; remember the declaration
            // line so the forward declaration mirrors its exact qualifiers
            // (struct-typed const bindings suppress `const` — vardecl rule).
            let _arrDefLine: string | null = null;
            for (const line of initLines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              const full = 'static ' + trimmed;
              ctx.topLevel.push(full);
              _arrDefLine = full;
            }
            ctx.topLevel.push('');
            // #298 s1: promoted static global — closures reference it directly
            ctx.define(node.name, { ctype: et, varKind: node.varKind, isFixedArray: true, arraySize: size, _promotedGlobal: true });
            ctx.addFwd(_arrDefLine ? _arrDefLine.replace(/\s*=[^;]*;/, ';') : `static ${et} ${node.name}[${size}];`);
            break;
        }
        if (staticDec && node.init?.kind === 'New' && node.init.name === 'Map') {
          const capArg = node.init.args?.[0];
          if (capArg) {
            const capC = ctx.exprToC(capArg.expr, [], 0);
            const [kt, vt] = (node.init.typeArgs ?? []).map((t: TypeAnn) => ctx.resolveType(t));
            const k = kt ?? 'int32_t';
            const v = vt ?? 'int32_t';
            // #363: generated lookup loops compare keys — String by content,
            // scalars/enums/pointers with '=='; anything else cannot be found
            if (!_isStaticMapKeyComparable(ctx, k)) {
              throw ctx.errorCode('E418', null, { detail: `TypeError: StaticMap key type must be a scalar or string; '${k}' is not comparable` });
            }
            const kId = ctx.cTypeToIdent(k);
            const vId = ctx.cTypeToIdent(v);
            const smType = `StaticMap_${kId}_${vId}`;

            if (!ctx._emittedStaticMaps.has(smType)) {
              ctx._emittedStaticMaps.add(smType);
              ctx.addTop(`typedef struct {`);
              ctx.addTop(`    ${k} keys[${capC}];`);
              ctx.addTop(`    ${v} values[${capC}];`);
              ctx.addTop(`    bool used[${capC}];`);
              ctx.addTop(`    size_t capacity;`);
              ctx.addTop(`    size_t count;`);
              ctx.addTop(`} ${smType};`);
              ctx.addTop('');
            }
            ctx.topLevel.push(`static ${smType} ${node.name} = {.capacity = ${capC}};`);
            ctx.topLevel.push('');
            // #298 s1: promoted static global — closures reference it directly
            ctx.define(node.name, { ctype: smType, varKind: node.varKind, _isStaticMap: true, _smSuffix: `${kId}_${vId}`, _smKeyType: k, _smValType: v, _promotedGlobal: true });
            ctx.addFwd(`static ${smType} ${node.name};`);
            break;
          }
        }

        // Make it a static global if: referenced by a top-level function body,
        // OR in library mode (no main()), OR @static decorator forces BSS lifetime
        const needsStatic = ctx._libraryMode || ctx._funcRefVars?.has(node.name) || !!staticDec;
        if (needsStatic) {
          // Module-level variable → static global (not inside main)
          const _origName = node.name;
          if (ctx._modulePrefix) node.name = ctx._modulePrefix + _origName;

          let _defLine: string | null = null;
          // #298 s2: a promoted object-literal var must materialize its
          // deferred anon struct as a static global. The defer-then-expand-
          // at-first-use path (vardecl) would otherwise emit a LOCAL decl
          // inside whichever function references the name first — splitting
          // the storage between the global and that local.
          if (!node.typeAnn && node.init?.kind === 'ObjLit' && (node.init.props?.length ?? 0) > 0
              && node.init.props.every((p) => !p.spread && !p.computed)) {
            for (const p of node.init.props) {
              if (p.value) ctx._checkNoBareThrows(p.value);
            }
            const anonName = `_anon_${ctx._anonStructCount++}`;
            const fields = node.init.props.map((p) => {
              const ft = ctx.inferType(p.value);
              return { name: typeof p.key === 'string' ? p.key : '', typeAnn: { kind: 'TypeRef' as const, name: ft, typeArgs: [] as TypeAnn[] }, _ctype: ft };
            });
            const fieldDecls = fields.map((f) => `${f._ctype} ${f.name};`).join(' ');
            ctx.addTop(`typedef struct { ${fieldDecls} } ${anonName};`);
            ctx.addTop('');
            const initParts = node.init.props
              .map((p) => (p.value ? `.${typeof p.key === 'string' ? p.key : ''} = ${ctx.exprToC(p.value, [], 0)}` : null))
              .filter((s): s is string => s !== null);
            _defLine = `static ${anonName} ${node.name} = {${initParts.join(', ')}};`;
            ctx.topLevel.push(_defLine);
            ctx.topLevel.push('');
            ctx.classes.set(anonName, { isStruct: true, fields });
            ctx.define(node.name, { ctype: anonName, varKind: node.varKind, initNode: node.init, _promotedGlobal: true });
          } else {
            // Constant initializer — emit the definition directly. Split-init
            // (runtime initializer) path is above: C statics need constant
            // initializers, so a Call-bearing init becomes zero-init decl +
            // runtime assignment at the declaration's source position.
            const _hasCallNode = (nd: unknown): boolean => {
              if (!nd || typeof nd !== 'object') return false;
              if (Array.isArray(nd)) return nd.some(_hasCallNode);
              const n = nd as Record<string, unknown>;
              if (n.kind === 'Call') return true;
              if (n.kind === 'Arrow' || n.kind === 'FuncDecl') return false;
              return _hasCallNode(n.callee) || _hasCallNode(n.object) || _hasCallNode(n.expr) ||
                     _hasCallNode(n.left) || _hasCallNode(n.right) || _hasCallNode(n.init) ||
                     _hasCallNode(n.value) || _hasCallNode(n.args) || _hasCallNode(n.elems);
            };
            // C statics need constant initializers: a Call, a string
            // concat/format (runtime tsc_string_* call even with all-literal
            // parts) or a `new` whose emitted expression is runtime (create
            // call / ctor call / runtime field default) must become zero-init
            // decl + runtime assignment at the declaration's source position
            // (#352). #365: the split applies to New nodes without a type
            // annotation too — the zero-init decl is emitted with init
            // nulled, so the declared type is carried by a synthetic
            // `_internal` annotation inferred from the init expression
            // (vardecl's annotation-less fallback is 'double').
            const _isNewRuntimeInit = (nd: unknown): boolean => {
              const n = nd as New | undefined;
              if (!n || n.kind !== 'New') return false;
              if (n.name === 'Readonly') return _isNewRuntimeInit(n.args?.[0]?.expr);
              // Constant compound literals keep the direct path
              if (n.name === 'Error' || n.name === 'Atomic') {
                const a = n.args?.[0]?.expr;
                return a ? a.kind !== 'Literal' : false;
              }
              // #330: on allocator 'static' the vardecl Channel special case
              // emits a BSS ring with a constant initializer — valid as a
              // static C initializer, so no split is needed (capacity is a
              // literal; E301 fires otherwise in the special case).
              if (n.name === 'Channel' && ctx._allocatorName === 'static') return false;
              if (!ctx.classes.has(n.name)) return true; // runtime API: create/parse calls
              const cls = ctx.classes.get(n.name)!;
              if (cls._isPool) return false; // pool allocation at top level already rejects with E415 (new-expr)
              // #368: @heap `new` is a malloc + temp sequence — runtime by
              // definition, always split (the deferred init re-runs the
              // sequence at the declaration's source position).
              if (cls._isHeap) return true;
              if (cls._isThrowsClass || cls.methods?.some((m) => m.name === 'constructor')) return true; // X_new() call
              // ctor-less: constant only while every field default is a C constant
              const _fields = (cls.fields ?? []) as { init?: Expression }[];
              return _fields.some((f) => f.init && (_hasCallNode(f.init) || ctx._isHeapStringInit(f.init)));
            };
            // #394: a non-empty dynamic-array literal declaration heap-copies
            // its elements (alloc + memcpy + retains) — multi-line, none of
            // it can carry the `static` prefix, so it takes the split path:
            // zero-init static + runtime heap init. Fixed C arrays and
            // tuples keep their constant initializers (array assignment is
            // not valid C, so they must NOT be routed here); spread literals
            // stay on the legacy path until Ф1.4.
            const _litNeedsHeapStore = !!node.init && node.init.kind === 'ArrayLit'
              && node.init.elems.length > 0
              && !node.init.elems.some((e) => e.spread)
              && (() => {
                const t = node.typeAnn ? ctx.resolveType(node.typeAnn) : ctx.inferType(node.init);
                return !!t && t.startsWith('Array_') && !t.endsWith(' *') && !t.includes('[');
              })();
            const _needsSplitInit = !!node.init && (
              _hasCallNode(node.init)
              || ctx._isHeapStringInit(node.init)
              || _isNewRuntimeInit(node.init)
              || _litNeedsHeapStore);
            if (_needsSplitInit) {
              const _savedInit = node.init;
              const _savedAnn = node.typeAnn;
              let _declCt: string | null = null;
              if (!node.typeAnn) {
                // Infer the declared type from the init expression WITHOUT
                // tryPullPendingFunc side effects: this gate runs in Phase A.0,
                // before Phase A registers classes — pulling a callee body
                // now would emit it against an empty type registry (and
                // reorders its C output ahead of the zero-init decl). A call
                // to a not-yet-emitted function takes the return type from
                // its pending AST declaration instead.
                const _inferNoPull = (e: Expression): string | null => {
                  if (e.kind === 'Call' && e.callee.kind === 'Ident') {
                    const sym0 = ctx.lookup(e.callee.name);
                    if (sym0?.ctype && sym0.ctype !== 'void') return sym0.ctype;
                    const pend = ctx._pendingFuncs?.get(e.callee.name);
                    const fd = (pend ?? []).find((d: Stmt) => {
                      const k = d.kind === 'Export' ? (d.decl as Stmt | undefined)?.kind : d.kind;
                      return k === 'FuncDecl' || k === 'FuncOverload';
                    }) as (FuncDecl & { returnType?: TypeAnn | null }) | undefined;
                    const rt = fd?.returnType;
                    return rt ? ctx.resolveType(rt) : null;
                  }
                  return ctx.inferType(e);
                };
                const it = _inferNoPull(_savedInit!);
                if (it) {
                  _declCt = it;
                  node.typeAnn = { kind: 'TypeRef' as const, name: it, typeArgs: [] as TypeAnn[], _internal: true } as TypeRef;
                }
              } else {
                _declCt = ctx.resolveType(node.typeAnn);
              }
              node.init = null;
              const varLines: string[] = [];
              ctx.visitStmt(node, varLines, 0);
              node.init = _savedInit;
              node.typeAnn = _savedAnn;
              for (const line of varLines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                const full = 'static ' + trimmed;
                ctx.topLevel.push(full);
                _defLine = full;
              }
              ctx.topLevel.push('');
              // Generate the init expression, collecting its helper statements.
              // #368: a @heap `new` pushes a temp sequence into the lines
              // buffer (malloc + construct) and returns the temp pointer name,
              // so the split init is an array of statements: the temp sequence
              // first, the assignment last. The temp stays a local of the
              // init scope, not a static.
              const _qualName = ctx._modulePrefix ? (ctx._modulePrefix + _origName) : _origName;
              const _initStmts: string[] = [];
              // Statements that must run AFTER the assignment: closure env
              // retains read the populated store through the global name.
              const _postStmts: string[] = [];
              let _initC: string;
              const _lit = _litNeedsHeapStore && _savedInit!.kind === 'ArrayLit' ? _savedInit as ArrayLit : null;
              if (_lit) {
                // #394: heap-store literal init for a promoted static. The
                // program-lifetime store is never freed (same exclusion as
                // the rodata literals), so no cleanup registration here.
                if (_declCt === 'Array_tsc_closure') {
                  const { elemsC, elemBorrowed } = closureArrayLitElems(ctx, _lit, _initStmts, 0);
                  ctx._ensureArrayStruct('Array_tsc_closure', 'tsc_closure');
                  _initC = `(${_declCt})${heapArrayLitStore(ctx, elemsC, 'tsc_closure', (s) => _initStmts.push(s))}`;
                  for (let ei = 0; ei < elemBorrowed.length; ei++) {
                    if (elemBorrowed[ei]) _postStmts.push(`tsc_env_retain(${_qualName}.data[${ei}].env);`);
                  }
                } else {
                  if (!node.typeAnn) ctx._checkLitMixed(node, _lit.elems);
                  // Same E415 bare-throws guard as the vardecl interceptor.
                  ctx._checkNoBareThrows(_lit);
                  const elemIdent = _declCt!.slice(6);
                  const et = ctx._arrIdentToCType(elemIdent);
                  // Struct + push macro only: the program-lifetime global is
                  // never freed, so its free macro has no death site.
                  ctx._ensureArrayStruct(_declCt!, et);
                  ctx._expectedType = et.startsWith('Array_') ? et : null;
                  const elems = ctx.arrayLitToC(_lit, et, _initStmts, 0);
                  ctx._expectedType = null;
                  _initC = `(${_declCt})${heapArrayLitStore(ctx, elems, et, (s) => _initStmts.push(s))}`;
                  borrowedElemRetains(ctx, _lit, et, _qualName, (s) => _postStmts.push(s));
                }
              } else {
                _initC = ctx.exprToC(_savedInit!, _initStmts, 0);
              }
              // A bare braced list is not assignable in C — wrap it into a
              // compound literal. That includes ctor-less `new` literals and
              // the tsc_signal_create_* macros (std/reactive.h defines them
              // as braced initializers, not functions).
              if (_declCt && (_initC.startsWith('{') || /^tsc_signal_create_/.test(_initC))) {
                _initC = `(${_declCt})${_initC}`;
              }
              const _splitInit: string[] = [..._initStmts, `${_qualName} = ${_initC};`, ..._postStmts];
              if (ctx._processedVarDecls?.has(node)) {
                // Phase A.0 pre-emission (#295 v2a): the assignment runs at the
                // node's source position, not at promotion time — a hoisted use
                // before the declaration line observes the zero-init value.
                ctx._deferredStaticInits.set(node, _splitInit);
              } else if (ctx._libraryMode) {
                ctx._libInitStmts.push(..._splitInit);
              } else {
                ctx.mainStmts.push(..._splitInit);
              }
            } else {
              const varLines: string[] = [];
              ctx.visitStmt(node, varLines, 0);
              for (const line of varLines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                const full = 'static ' + trimmed;
                ctx.topLevel.push(full);
                _defLine = full;
              }
              ctx.topLevel.push('');
            }
          }

          node.name = _origName;
          if (ctx._modulePrefix) {
            const _cName = ctx._modulePrefix + _origName;
            const _sym = ctx.lookup(_cName);
            if (_sym) {
              ctx.scopes[ctx.scopes.length - 1].delete(_cName);
              _sym._cAlias = _cName;
              ctx.define(_origName, _sym);
            }
          }
          // #298 s1: mark the promoted symbol so arrow closure envs reference
          // the static global directly instead of snapshotting a copy. Emit a
          // tentative forward declaration (before the lambda section) — closure
          // fn bodies are compiled before the topLevel globals section. The
          // declaration is derived from the emitted definition line so the
          // qualifiers match exactly (struct-typed const bindings suppress
          // `const` — a mirrored `static const` would conflict in C).
          const _psym = ctx.lookup(_origName);
          if (_psym) {
            _psym._promotedGlobal = true;
            const _cname = ctx._modulePrefix ? (ctx._modulePrefix + _origName) : _origName;
            if (_defLine && new RegExp(`\\b${_cname}\\b`).test(_defLine)) {
              ctx.addFwd(_defLine.replace(/\s*=[^;]*;/, ';'));
            } else {
              // Same collection exception as the vardecl qualifier rule: a
              // `static const` collection would live in read-only memory.
              const _qual = (_psym.varKind === 'const' && !_isInteriorMutableCollection(_psym.ctype ?? '')) ? 'const ' : '';
              const _ct = _psym.ctype ?? 'int32_t';
              ctx.addFwd(`static ${_qual}${_ct} ${_cname}${_psym.isFixedArray ? `[${_psym.arraySize}]` : ''};`);
            }
          }
        } else {
          // Runtime-init variable → stays inside main()
          ctx.visitStmtInMain(node);
        }
        break;
      }
      case 'ExtensionFunc': ctx.visitExtensionFunc(node); break;
      case 'VarDecls': node.decls.forEach((d: VarDeclItem) => ctx.visitTopLevel(d)); break;
      case 'DeclareConst':    ctx.visitDeclareConst(node); break;
      case 'DeclareFunction': ctx.visitDeclareFunction(node); break;
      case 'DeclareModule':   ctx.visitDeclareModule(node); break;
      case 'DeclarePlatform': break;
      case 'Noop':        break;
      default:
        // Top-level expression (e.g. console.log at top level)
        ctx.visitStmtInMain(node);
    }
}

export function visitDeclareModule(ctx: CodeGenContext, node: DeclareModule) {

    ctx._declaredModules.set(node.moduleName, node.body as unknown as DeclareModuleEntry[]);
}

export function visitDeclareConst(ctx: CodeGenContext, node: DeclareConst) {
    const prevDeclare = ctx._inDeclare;
    ctx._inDeclare = true;
    const { name, typeAnn, init } = node;
    const ct = ctx.resolveType(typeAnn);
    const initC = init ? ctx.exprToC(init, [], 0) : '0';
    ctx.topLevel.push(`static const ${ct} ${name} = ${initC};`);
    ctx.topLevel.push('');
    // Register in scope so later references work
    ctx.define(name, { ctype: ct, varKind: 'const' });
    // Declaration modules (.d.tsc) implicitly export every top-level binding
    if (ctx._declarationModule) ctx._exports.set(name, { ctype: ct, varKind: 'const' });
    ctx._inDeclare = prevDeclare;
}

export function visitDeclareFunction(ctx: CodeGenContext, node: DeclareFunction) {
    const prevDeclare = ctx._inDeclare;
    ctx._inDeclare = true;
    const { name, params, returnType } = node;
    const retC = returnType ? ctx.resolveType(returnType) : 'void';
    const paramParts = (params ?? []).map((p: Param) => {
      const ct = p.typeAnn ? ctx.resolveType(p.typeAnn) : 'int32_t';
      return ct.endsWith(' *') ? `${ct}${p.name}` : `${ct} ${p.name}`;
    });
    const paramStr = paramParts.length > 0 ? paramParts.join(', ') : 'void';
    // Try to include a known library for well-known math functions
    const mathFuncs = new Set(['sin','cos','tan','asin','acos','atan','atan2','sqrt','pow','exp','log','log2','log10','floor','ceil','fabs','fmod','hypot']);
    if (mathFuncs.has(name)) ctx.includes.add('#include <math.h>');
    // A Promise<T> return type must carry its typedef: nothing else emits it
    // for a bodyless declaration, and the extern below would not compile.
    const rt = returnType as TypeRef | null | undefined;
    if (retC.startsWith('Promise_') && rt?.kind === 'TypeRef' && rt.name === 'Promise' && rt.typeArgs?.[0]) {
      ctx._emitPromiseTypedef(retC, ctx.resolveType(rt.typeArgs[0]));
    }
    ctx.topLevel.push(`extern ${retC} ${name}(${paramStr});`);
    ctx.topLevel.push('');
    // Register in scope
    const declEntry = { ctype: retC, varKind: 'const' as const, funcName: name, params: node.params ?? [] };
    ctx.define(name, declEntry);
    // Declaration modules (.d.tsc) implicitly export every top-level binding
    if (ctx._declarationModule) ctx._exports.set(name, declEntry);
    ctx._inDeclare = prevDeclare;
}
