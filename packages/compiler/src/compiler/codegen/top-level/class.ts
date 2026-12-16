import type { CodeGenContext, ClassMeta, ClassMetaField } from '../../codegen.js';
import type { ClassDecl, Method, Field, Decorator, TypeRef, MethodSig, TypeAnn } from '@tsclang/ast';
import type { ClassDecField, ClassDecInit, DecoratorFn } from './decorators.js';
// class.ts
import { DEFAULT_TARGET } from '@tsclang/shared';
import { _warnedFieldInits } from '../misc/new-expr.js';
import { _isOwnedArrayCType } from '../stmt/vardecl.js';
import { _arrayElemRefersTo, _isHeapPtrType } from '../types/helpers.js';
import { _arcTypeInner } from '../misc/arc-helpers.js';

function _implName(iface: TypeRef | string): string {
    return typeof iface === 'string' ? iface : iface.name;
}

export function visitClassDecl(ctx: CodeGenContext, node: ClassDecl) {
    const { name, superClass, members, decorators, typeParams } = node;
    const cname = ctx._modulePrefix ? ctx._modulePrefix + name : name;
    // Generic class: store as template
    if (typeParams && typeParams.length > 0) {

      ctx._genericClasses.set(name, node);
      return;
    }

    // Reserved prefix check (runs before PascalCase to give precise message)
    for (const pfx of ['ref_', 'mut_', 'arc_', 'weak_', 'opt_', 'Array_']) {
      if (name.startsWith(pfx)) {
        throw ctx.errorCode('E400', node, { detail: `type name "${name}" uses reserved prefix "${pfx}"` });
      }
    }
    // PascalCase invariant check (skip built-in/internal names)
    if (name.length > 0 && name[0] >= 'a' && name[0] <= 'z') {
      throw ctx.errorCode('E400', node, { detail: `class name "${name}" must start with uppercase (PascalCase)` });
    }

    // @readonly on methods is invalid
    for (const m of (node.members ?? [])) {
      if (m.kind === 'Method' && (m.decorators ?? []).some((d: Decorator) => d.name === 'readonly')) {
        throw ctx.errorCode('E412', m, { detail: '"@readonly" can only be applied to properties' });
      }
    }

    // Collect extra fields from class decorators (@sealed → target._field = val)
    const _classDecoratorFields: ClassDecField[] = [];   // extra fields to add to struct
    const _classDecoratorInits: ClassDecInit[] = [];   // statements to run after new ClassName()
    for (const d of (decorators ?? [])) {
      if (['struct', 'pool', 'heap', 'arena', 'packed', 'align'].includes(d.name)) continue;
      const decFn = ctx._decoratorFns?.get(d.name);
      if (decFn) {
        const { fields: df, inits: di } = ctx._analyzeClassDecorator(decFn as DecoratorFn);
        _classDecoratorFields.push(...df);
        _classDecoratorInits.push(...di);
      }
    }

    // #399 stage 2: @alloc(strategy, size?, name?) — universal allocation
    // decorator (design §3.2). Validated here, then desugared into the sugar
    // decorators so every downstream check (E301 static gate, mutual
    // exclusivity, inheritance, _emitPoolClass) works unchanged.
    const allocDec = decorators?.find((d: Decorator) => d.name === 'alloc');
    let desugaredHeap: Decorator | null = null;
    let desugaredPool: Decorator | null = null;
    let desugaredArena: Decorator | null = null;
    if (allocDec) {
      if (decorators!.some((d) => d.name === 'heap' || d.name === 'pool' || d.name === 'arena' || d.name === 'struct')) {
        throw ctx.errorCode('E412', node, { detail: '@alloc is the universal allocation decorator — do not combine it with @heap/@pool/@struct' });
      }
      const named = ctx._allocNamedArgs(allocDec);
      const pick = (key: string) => named.find((p) => p.key === key)?.value;
      const strategy = ctx._allocStrategy(allocDec);
      const sizeArg = pick('size');
      const nameArg = pick('name');
      if (named.length === 0) {
        throw ctx.errorCode('E412', node, { detail: '@alloc requires named arguments; use @alloc(strategy: "heap" | "pool" | "arena", size?, name?)' });
      }
      if (!strategy) {
        throw ctx.errorCode('E412', node, { detail: '@alloc requires strategy: "heap" | "pool" | "arena"' });
      }
      if (strategy === 'heap') {
        if (sizeArg) throw ctx.errorCode('E412', node, { detail: '@alloc(strategy: "heap") does not take size (only strategy "pool" does)' });
        if (nameArg) throw ctx.errorCode('E412', node, { detail: '@alloc(strategy: "heap") does not take name (only strategy "arena" does)' });
        desugaredHeap = { name: 'heap' };
      } else if (strategy === 'pool') {
        if (!sizeArg || sizeArg.kind !== 'Literal') {
          throw ctx.errorCode('E412', node, { detail: '@alloc(strategy: "pool") requires a numeric size; use @alloc(strategy: "pool", size: N)' });
        }
        if (nameArg) throw ctx.errorCode('E412', node, { detail: '@alloc(strategy: "pool") does not take name (only strategy "arena" does)' });
        desugaredPool = { name: 'pool', args: [sizeArg] };
      } else if (strategy === 'arena') {
        if (!nameArg || nameArg.kind !== 'Literal' || typeof nameArg.value !== 'string' || !nameArg.value) {
          throw ctx.errorCode('E412', node, { detail: '@alloc(strategy: "arena") requires name: "…"; use @alloc(strategy: "arena", name: "frame")' });
        }
        desugaredArena = { name: 'arena', args: [nameArg] };
      } else {
        throw ctx.errorCode('E412', node, { detail: `unknown allocation strategy "${strategy}"; expected "heap", "pool" or "arena"` });
      }
    }

    // Process @embedded.* decorators
    const inlineDec = decorators?.find((d: Decorator) => d.name === 'struct');
    const poolDec   = desugaredPool ?? decorators?.find((d: Decorator) => d.name === 'pool');
    // #399 stage 3: @arena("name") — the bump-allocator strategy (sugar for
    // @alloc(strategy: "arena", name)). The name is a BINDING resolved at
    // every new-site scope (an Arena.new local or a Mut<Arena> parameter),
    // so only its shape is validated here.
    const arenaDec  = desugaredArena ?? decorators?.find((d: Decorator) => d.name === 'arena');
    if (arenaDec) {
      const nameArg = arenaDec.args?.[0];
      if (!nameArg || nameArg.kind !== 'Literal' || typeof nameArg.value !== 'string' || !nameArg.value) {
        throw ctx.errorCode('E412', node, { detail: '@arena requires a name; use @arena("frame") — the name of an \'Arena.new(N)\' binding' });
      }
    }
    // @pool: require numeric capacity arg
    if (poolDec) {
      const poolSizeArg = poolDec.args?.[0];
      if (!poolSizeArg || poolSizeArg.kind !== 'Literal') {
        throw ctx.errorCode('E412', node, { detail: 'TypeError: @pool requires a numeric capacity argument; use @pool(N)' });
      }
    }

    // @heap: only valid on allocator: "heap"
    const heapDec = desugaredHeap ?? decorators?.find((d: Decorator) => d.name === 'heap');
    if (heapDec && ctx._allocatorName === 'static') {
      throw ctx.errorCode('E301', node, { detail: allocDec
        ? '@alloc(strategy: "heap") is not supported on allocator "static"; use @alloc(strategy: "pool", size: N) for static-backing, or switch to allocator "heap"'
        : '@heap class is not supported on allocator "static"; use @pool(N) for static-backing, or switch to allocator "heap"' });
    }
    if (heapDec && poolDec) {
      throw ctx.errorCode('E412', node, { detail: '@heap and @pool are mutually exclusive; use one allocation strategy' });
    }
    if (heapDec && inlineDec) {
      throw ctx.errorCode('E412', node, { detail: '@heap and @struct are mutually exclusive; use one allocation strategy' });
    }
    if (poolDec && inlineDec) {
      throw ctx.errorCode('E412', node, { detail: '@pool and @struct are mutually exclusive; use one allocation strategy' });
    }
    if (arenaDec && heapDec) {
      throw ctx.errorCode('E412', node, { detail: '@arena and @heap are mutually exclusive; use one allocation strategy' });
    }
    if (arenaDec && poolDec) {
      throw ctx.errorCode('E412', node, { detail: '@arena and @pool are mutually exclusive; use one allocation strategy' });
    }
    if (arenaDec && inlineDec) {
      throw ctx.errorCode('E412', node, { detail: '@arena and @struct are mutually exclusive; use one allocation strategy' });
    }
    if (heapDec && ctx._classHasInheritance(superClass)) {
      throw ctx.errorCode('E412', node, { detail: '@heap class cannot have inheritance (no @heap + extends)' });
    }
    if (arenaDec && ctx._classHasInheritance(superClass)) {
      throw ctx.errorCode('E412', node, { detail: '@arena class cannot have inheritance (no @arena + extends)' });
    }
    if (inlineDec) {
      const badMethods = members.filter((m): m is Method => m.kind === 'Method' && m.name !== 'constructor' && (m.body?.body?.length ?? 0) > 0);
      if (badMethods.length > 0) {
        throw ctx.errorCode('E412', node, { detail: `TypeError: @struct class '${name}' cannot have non-trivial methods; remove '${badMethods[0].name}()' or use a regular class` });
      }
    }

    // Process @packed and @align decorators
    const packedDec = decorators?.find((d: Decorator) => d.name === 'packed');
    const alignDec  = decorators?.find((d: Decorator) => d.name === 'align');
    if (packedDec && alignDec) {
        throw ctx.errorCode('E412', null, { detail: '@packed and @align cannot be used together' });
    }
    let structAttr = '';
    if (packedDec) {
      structAttr = ' __attribute__((packed))';
    } else if (alignDec) {
      const alignVal = alignDec.args?.[0];
      const alignN = alignVal?.kind === 'Literal' ? Number(alignVal.value) : 0;
      if (!alignN || (alignN & (alignN - 1)) !== 0) {
        throw ctx.errorCode('E412', null, { detail: '@align argument must be a power of two' });
      }
      // #401: the allocation source must be able to honor the alignment.
      // heap blocks come from tsc_malloc (max_align_t, profile field
      // max_align), arena blocks from the bump (2*sizeof(void*), both
      // shoulders base-aligned to the same granularity). The pool BSS
      // array `static X _x_pool[N]` inherits the aligned typedef (C: an
      // array object has the alignment of its element type), so pool
      // slots honor any @align and need no gate. Value classes (stack /
      // fields / arrays) are placed by the C compiler itself.
      if (heapDec && alignN > ctx._cap('max_align')) {
        const maxAlign = ctx._cap('max_align');
        throw ctx.errorCode('E412', node, { detail: `@align(${alignN}) exceeds what the heap source guarantees: tsc_malloc blocks are max_align_t-aligned (${maxAlign} on this platform); use @pool(N) (BSS slots inherit the class alignment) or reduce @align` });
      }
      if (arenaDec && alignN > ctx._arenaAlign()) {
        const arenaMax = ctx._arenaAlign();
        throw ctx.errorCode('E412', node, { detail: `@align(${alignN}) exceeds what the arena source guarantees: tsc_arena_alloc rounds blocks to 2*sizeof(void*) (${arenaMax} on this platform); use @pool(N) (BSS slots inherit the class alignment) or reduce @align` });
      }
      structAttr = ` __attribute__((aligned(${alignN})))`;
    }

    const allFields_ = members.filter((m): m is Field => m.kind === 'Field');
    const methods = members.filter((m): m is Method => m.kind === 'Method');
    const seen = new Set();
    for (const m of [...allFields_, ...methods]) {
      const n = typeof m.name === 'string' ? m.name : null;
      if (n && seen.has(n)) {
        throw ctx.errorCode('E412', m, { detail: `duplicate member "${n}" in class "${name}"` });
      }
      if (n) seen.add(n);
    }
    const throwsInfo = ctx._throwsClasses?.get(name);
    // Any `extends Error` class owns the TscError _base message slot — not
    // just the ones registered through throws clauses. A class used outside
    // throws context (plain `const e = new MyErr(...)`, `e.message`) has the
    // same C layout, so the _free/retain/message-routing machinery must apply
    // to it too; otherwise the heap message leaks and `e.message` emits
    // invalid C (`X` has no member `message` — it is `_base.message`).
    const isThrowsClass = !!throwsInfo || superClass === 'Error';
    const ctor = methods.find((m) => m.name === 'constructor');

    // #356: synthesized ctor parameters of a ctor-less throws class — every
    // declared field without an initializer becomes a parameter in declaration
    // order; the message slot leads when the class carries one (declared as a
    // `message` field or inherited through `extends Error`). Fields with
    // defaults keep their default; the `stack` field is system-managed
    // (tsc_capture_stack) and never a parameter.
    const _synthCtorParams: { name: string; ctype: string }[] = [];
    if (isThrowsClass && !ctor) {
      if (throwsInfo?.hasMessage || superClass === 'Error') {
        _synthCtorParams.push({ name: 'msg', ctype: 'String' });
      }
      for (const f of allFields_) {
        if (f.name === 'message' || f.name === 'stack' || f.init) continue;
        _synthCtorParams.push({ name: f.name as string, ctype: ctx._fieldTypeCType(f) });
      }
    }

    // For throws classes: replace 'message' field with TscError _base
    let fields = allFields_;
    let effectiveSuperClass = superClass;
    if (isThrowsClass) {
      // Always treat as if extending Error (TscError _base)
      effectiveSuperClass = 'Error';
      // Remove 'message' field — it's replaced by _base.message via TscError
      fields = allFields_.filter((f) => f.name !== 'message');
    }

    // Register as struct (isStruct:true allows const qualifier in VarDecl)
    const implements_ = node.implements_ ?? [];
    // Detect implements Iterable<T> and extract element type
    const _ifaceName = (iface: TypeRef) => iface.name;
    let _iterableElemType: string | null = null;
    for (const iface of implements_) {
      if (_ifaceName(iface) === 'Iterable' && typeof iface === 'object' && iface.typeArgs?.[0]) {
        _iterableElemType = ctx.resolveType(iface.typeArgs[0]);
        break;
      }
    }
    const _classEntry: ClassMeta = { fields: fields as unknown as ClassMetaField[], methods, superClass: effectiveSuperClass, isStruct: true, _userClass: true, implements_,
      ...(cname !== name ? { _cname: cname } : {}),
      ...(isThrowsClass ? { _isThrowsClass: true } : {}),
      ...(_classDecoratorInits.length > 0 ? { _decoratorInits: _classDecoratorInits } : {}),
      ...(_iterableElemType ? { _iterableElemType } : {}),
      // #399 stage 3: an arena class reuses the heap representation
      // (_isHeap — X* ctype, p->f access, move/E002, auto-registration)
      // plus the arena flags the new-site and death paths branch on.
      ...(heapDec || arenaDec ? { _isHeap: true } : {}),
      ...(arenaDec ? { _isArena: true, _arenaName: String((arenaDec.args?.[0] as unknown as { value: string } | undefined)?.value) } : {}) };
    ctx.classes.set(cname, _classEntry);
    // Also register under original name so local TypeRef resolution works
    if (cname !== name) ctx.classes.set(name, _classEntry);

    // Map TSClang base class names → C names
    const cBase = effectiveSuperClass === 'Error' ? 'TscError' : effectiveSuperClass;

    // Check if this class is used as Arc<T> or Weak<T>
    const arcInfo = ctx._arcClasses?.get(name);

    // All-static class with no fields → skip struct unless class name used as a type
    const _allStatic = methods.length > 0 && methods.every((m: Method) => m.modifiers.includes('static'));
    const _hasUserFields = fields.length > 0 || cBase;
    const _usedAsType = !_allStatic || _hasUserFields || (() => {
      const scanType = (node: unknown): boolean => {
        if (!node || typeof node !== 'object') return false;
        if (Array.isArray(node)) return (node as unknown[]).some(scanType);
        const n = node as Record<string, unknown>;
        if (n.kind === 'TypeRef' && n.name === name) return true;
        return Object.values(n).some((v) => v && typeof v === 'object' ? scanType(v) : false);
      };
      return methods.some((m) => scanType(m.returnType) || (m.params ?? []).some((p) => scanType(p.typeAnn)));
    })();

    // #388 bug 1: must run BEFORE the field loop below — _fieldTypeCType →
    // resolveType → _ensureArrayStruct emits the Array_X typedef right there,
    // so the forward declaration has to precede it. Covers both a
    // self-referential array field and an earlier class having referenced
    // this one as an array element (line already in the typedefs sink).
    ctx._ensureForwardDeclForArrayElem(
      cname,
      fields.some((f: Field) => _arrayElemRefersTo(ctx, f.typeAnn, name)),
    );

    if (_usedAsType) {
      // Build field list (single-line struct always)
      const userFieldParts: string[] = [];
      if (cBase) userFieldParts.push(`${cBase} _base;`);
      for (const f of fields) {
        // Ref<T>/Mut<T> cannot be stored in class fields
        if (f.typeAnn?.kind === 'TypeRef' && (f.typeAnn.name === 'Ref' || f.typeAnn.name === 'Mut')) {
          throw ctx.errorCode('E106', null, { detail: `"${f.typeAnn.name}<T>" cannot be stored in a class field` });
        }
        if (f.typeAnn?.kind === 'TypeRef' && f.typeAnn.name === 'never') {
          throw ctx.errorCode('E106', null, { detail: '"never" cannot be used as a field type' });
        }
        const isReadonly = (f.decorators ?? []).some((d: Decorator) => d.name === 'readonly');
        const ct = ctx._fieldTypeCType(f);
        const constPfx = isReadonly ? 'const ' : '';
        if (ct.endsWith(' *')) userFieldParts.push(`${constPfx}${ct.slice(0, -2)} *${f.name};`);
        else userFieldParts.push(`${constPfx}${ct} ${f.name};`);
      }
      // Fields from class decorators (e.g., @sealed adds _sealed: bool)
      for (const { fieldDecl } of _classDecoratorFields) userFieldParts.push(fieldDecl);

      // W007: warn about struct padding inefficiency
      if (inlineDec && !packedDec) {
        const ALIGN: Record<string, number> = { int8_t:1, uint8_t:1, char:1, bool:1, int16_t:2, uint16_t:2, int32_t:4, uint32_t:4, float:4, size_t:4, int64_t:8, uint64_t:8, double:8 };
        const SIZE: Record<string, number> = { int8_t:1, uint8_t:1, char:1, bool:1, int16_t:2, uint16_t:2, int32_t:4, uint32_t:4, float:4, size_t:4, int64_t:8, uint64_t:8, double:8 };
        let offset = 0, padding = 0;
        for (const f of fields) {
          const ct = ctx._fieldTypeCType(f);
          const baseType = ct.endsWith(' *') ? 'size_t' : ct.replace(/^const /, '');
          const align = ALIGN[baseType] ?? 4;
          const size = SIZE[baseType] ?? 4;
          padding += (align - (offset % align)) % align;
          offset += (align - (offset % align)) % align + size;
        }
        if (padding >= 4 && offset > 0 && padding / offset > 0.2) {
          ctx.warnCode('W007', null, { name, bytes: String(padding) });
        }
      }

      if (arcInfo) {
        const arcPre = arcInfo.refFirst ? [
          ...(arcInfo.arc || arcInfo.weak ? ['int32_t _refcount;', 'int32_t _weakcount;'] : []),
        ] : [];
        const arcPost = arcInfo.refFirst ? [] : [
          ...(arcInfo.arc || arcInfo.weak ? ['int32_t _refcount;', 'int32_t _weakcount;'] : []),
        ];
        const allArcFields = [...arcPre, ...userFieldParts, ...arcPost];
        const isSelfRef = fields.some((f: Field) => {
          const ct = ctx._fieldTypeCType(f);
          return ct.includes(name + ' *') || ct.includes(name + '*');
        });
        if (isSelfRef || ctx._forwardDeclared.has(cname)) {
          ctx._ensureForwardDecl(cname);
          // #375: register as a deferred block + placeholder instead of a
          // direct addTop, so emit() can reorder blocks along value deps.
          ctx._classDefBlocks.set(cname, [`struct ${cname} { ${allArcFields.join(' ')} };`]);
          ctx.typedefs.push(`\u0000${cname}`);
          ctx._lastAddedToTypedefs = true;
        } else {
          ctx._classDefBlocks.set(cname, [`typedef struct { ${allArcFields.join(' ')} } ${cname};`]);
          ctx.typedefs.push(`\u0000${cname}`);
          ctx._lastAddedToTypedefs = true;
          ctx._forwardDeclared.add(cname);
        }
      } else {
        const isSelfRef = fields.some((f: Field) => {
          const ct = ctx._fieldTypeCType(f);
          return ct.includes(name + ' *') || ct.includes(name + '*');
        });
        const fieldContent = userFieldParts.length > 0 ? userFieldParts.join(' ') : 'int _dummy;';
        if (isSelfRef || ctx._forwardDeclared.has(cname)) {
          ctx._ensureForwardDecl(cname);
          // #375: deferred block + placeholder (see the arc branch above).
          ctx._classDefBlocks.set(cname, [`struct${structAttr} ${cname} { ${fieldContent} };`]);
          ctx.typedefs.push(`\u0000${cname}`);
          ctx._lastAddedToTypedefs = true;
        } else {
          ctx._classDefBlocks.set(cname, [`typedef struct${structAttr} { ${fieldContent} } ${cname};`]);
          ctx.typedefs.push(`\u0000${cname}`);
          ctx._lastAddedToTypedefs = true;
          ctx._forwardDeclared.add(cname);
        }
      }

      // For throws classes: emit _new function directly to typedefs (so it appears between
      // the struct typedef and the Result typedefs emitted in visitFuncDecl).
      // A user constructor wins over the synthesis — it is emitted through the
      // normal constructor path below (real params + body, super(msg) reaches
      // the TscError _base through the standard super-call emission). #355.
      // A ctor-less non-throws `extends Error` gets the same synthesis when
      // `new X(msg)` is actually called with an argument (#369): without it
      // the message argument is silently dropped by the `{0}` initializer.
      // #371: the message param is a borrow — the owned _base.message slot
      // retains its own reference (call sites hand over a borrow: heap
      // rvalues arrive as _arg_N temps released after the statement).
      const _needsSynthNew = throwsInfo?.needsNew || !!ctx._ctorCallClasses?.has(name);
      if (isThrowsClass && _needsSynthNew && !ctor) {
        const hasStack = throwsInfo?.hasStack ?? false;
        // #356: the synthesized ctor takes every parameterless field — not
        // just the message. String params are borrows the ctor retains into
        // the owned slots (same contract as the old single-message form).
        let newBody = `${cname} s = {0};`;
        if (throwsInfo?.hasMessage || superClass === 'Error') {
          newBody += ` s._base.message = msg; tsc_string_retain(s._base.message);`;
        }
        for (const f of allFields_) {
          if (f.name === 'message' || f.name === 'stack') continue;
          const ftype = ctx._fieldTypeCType(f);
          if (f.init) {
            // Field default applies at construction (TS semantics): literal
            // inits inline; a heap string default gets the transient warning
            if (ftype === 'String' && ctx._isHeapStringInit(f.init) && !_warnedFieldInits.has(f.init)) {
              _warnedFieldInits.add(f.init);
              ctx._warnTransientStringStore(f.init, typeof f.name === 'string' ? f.name : 'field');
            }
            newBody += ` s.${f.name} = ${ctx.exprToC(f.init, [], 0)};`;
          } else {
            newBody += ` s.${f.name} = ${f.name};`;
            if (ftype === 'String') newBody += ` tsc_string_retain(s.${f.name});`;
          }
        }
        if (hasStack) newBody += ` s.stack = tsc_capture_stack();`;
        newBody += ` return s;`;
        const _paramList = _synthCtorParams.map((pp) => `${pp.ctype === 'String *' ? 'String *' : pp.ctype} ${pp.name}`).join(', ');
        // #375: keep the synthesized _new inside the struct's deferred block
        // — it references the struct type, so it must travel with it when the
        // block is reordered along value deps.
        const _blk = ctx._classDefBlocks.get(cname)!;
        _blk.push(`static ${cname} ${cname}_new(${_paramList}) { ${newBody} }`);
        _blk.push('');  // blank after _new, before Result typedef
        ctx._lastAddedToTypedefs = false;  // next addTop('') won't be swallowed
        // Publish the signature for call-site arity checks (throw emission,
        // newToC): only valid once the _new above is actually emitted
        const _entry = ctx.classes.get(cname);
        if (_entry) _entry._synthCtorParams = _synthCtorParams;
      } else {
        ctx.addTop('');  // blank after struct (no _new)
      }
    }

    // Throws classes with a user constructor take the normal path below:
    // the constructor becomes X_new (real params + body; super(msg) reaches
    // the TscError _base through the standard super-call emission) and
    // methods/vtables emit exactly like a regular class's. Ctor-less throws
    // classes keep the synthesized one-liner above. #355.

    // Constructor if present
    if (ctor) {
      if (ctor.decorators && ctor.decorators.length > 0) {
        throw ctx.errorCode('E412', ctor, { detail: 'decorators on constructors are not supported' });
      }
      // Check that all fields are unconditionally assigned in the constructor
      if (fields.length > 0 && ctor.body) {
        const unconditional = new Set();
        const stmts = ctor.body.body ?? ctor.body;
        for (const stmt of stmts) {
          if (stmt.kind === 'ExprStmt' &&
              stmt.expr?.kind === 'Assign' &&
              stmt.expr.left?.kind === 'Member' &&
              stmt.expr.left.object?.kind === 'Ident' &&
              stmt.expr.left.object.name === 'this') {
            unconditional.add(stmt.expr.left.prop);
          }
        }
        for (const f of fields) {
          if (!unconditional.has(f.name)) {
            throw ctx.errorCode('E412', null, { detail: `field "${f.name}" may not be initialized on all paths in constructor` });
          }
        }
      }
      ctx.emitMethod(cname, { ...ctor, name: 'new', returnTypeOverride: cname }, true);
    }

    // Emit Iterable<T> impl before methods (iter() will be skipped below)
    const _ifaceName2 = (iface: TypeRef | string) => _implName(iface);
    const classInfo_ = ctx.classes.get(cname);
    if (classInfo_?._iterableElemType) {
      const iterMethod_ = methods.find((m) => m.name === 'iter' || m.isIterator);
      if (iterMethod_) ctx._emitIterableImpl(cname, iterMethod_, classInfo_._iterableElemType);
    }

    // Methods: emit with explicit-implements style (void *_self) when class has non-Iterable implements
    const explicitImplements = (node.implements_ ?? []).filter((i: TypeRef | string) => _ifaceName2(i) !== 'Iterable');
    for (const m of methods) {
      if (m.name === 'constructor') continue;
      if ((m.name === 'iter' || m.isIterator) && classInfo_?._iterableElemType) continue; // handled by _emitIterableImpl
      const platformDec = (m.decorators ?? []).find((d: Decorator) => d.name === 'platform');
      if (platformDec) {
        const allowed = (platformDec.args ?? []).map((a) => (a as { value?: string }).value ?? a);
        const target = ctx._targetName ?? DEFAULT_TARGET;
        if (!allowed.includes(target)) {
          if (!ctx._platformSkipped) ctx._platformSkipped = new Map();
          ctx._platformSkipped.set(`${cname}.${m.name}`, allowed as string[]);
          continue;
        }
      }
      const isStatic = m.modifiers.includes('static');
      const mDecs = (m.decorators ?? []).filter((d: Decorator) => ctx._decoratorFns?.has(d.name));
      if (mDecs.length > 0) {
        ctx._emitDecoratedMethod(cname, m, isStatic, explicitImplements, mDecs);
      } else {
        ctx.emitMethod(cname, m, isStatic, explicitImplements);
      }
    }

    // Emit vtable constants for each explicitly implemented interface
    for (const ifaceName of explicitImplements) {
      ctx.emitVtableConstant(cname, _implName(ifaceName));
    }

    // @pool: generate pool array, mask (alloc/drop emitted lazily)
    if (poolDec) {
      ctx._emitPoolClass(cname, poolDec, node);
    }
    // @heap: mark class for heap allocation
    if (heapDec) {
      ctx._markHeapClass(cname, node);
    }
    // #399 stage 3: @arena — bump allocation from the named Arena binding.
    // No stdlib include here: tsc_arena_alloc lives in runtime.h (unlike
    // tsc_malloc, nothing at the class level calls into libc).
    if (arenaDec) {
      ctx._markArenaClass(cname);
    }
    // Mark class as inline value type
    if (inlineDec) {
      const cls = ctx.classes.get(cname);
      if (cls) cls._isInline = true;
    }
}

export function _emitPoolClass(ctx: CodeGenContext, name: string, poolDec: Decorator, node: ClassDecl) {
    const poolSize = parseInt((poolDec.args?.[0] as { value: string } | undefined)?.value ?? '0');
    const poolVar  = `_${name.toLowerCase()}_pool`;
    const maskVar  = `_${name.toLowerCase()}_pool_mask`;
    const ptrType  = `${name} *`;
    const allocFn  = `${name}_alloc`;
    const dropFn   = `${name}_drop`;
    let maskType;
    if      (poolSize <= 8)  maskType = 'uint8_t';
    else if (poolSize <= 16) maskType = 'uint16_t';
    else if (poolSize <= 32) maskType = 'uint32_t';
    else if (poolSize <= 64) maskType = 'uint64_t';
    else {
      throw ctx.errorCode('E412', node, { detail: `TypeError: @pool(N) supports a maximum of 64 instances; got N=${poolSize}` });
    }

    // Always emit pool storage
    ctx.addTop(`static ${name} ${poolVar}[${poolSize}];`);
    ctx.addTop(`static ${maskType} ${maskVar} = 0;`);
    ctx.addTop('');

    // Mark in classes map — alloc/drop emitted lazily
    const cls = ctx.classes.get(name);
    if (cls) {
      cls._isPool = true; cls._poolSize = poolSize; cls._poolPtrType = ptrType;
      cls._poolAllocFn = allocFn; cls._poolDropFn = dropFn; cls._poolMaskVar = maskVar;
      cls._poolVar = poolVar; cls._poolMaskType = maskType;
    }
}

export function _ensurePoolAlloc(ctx: CodeGenContext, className: string) {
    const cls = ctx.classes.get(className);
    if (!cls?._isPool || cls._poolAllocEmitted) return;
    cls._poolAllocEmitted = true;
    const { _poolAllocFn: allocFn, _poolVar: poolVar,
            _poolMaskVar: maskVar, _poolSize: poolSize, _poolMaskType: maskType } = cls;
    ctx.addTop(`static ${className} *${allocFn}(void) {`);
    ctx.addTop(`    for (int _i = 0; _i < ${poolSize}; _i++) {`);
    ctx.addTop(`        if (!(${maskVar} & ((${maskType})1 << _i))) {`);
    ctx.addTop(`            ${maskVar} |= ((${maskType})1 << _i);`);
    ctx.addTop(`            return &${poolVar}[_i];`);
    ctx.addTop(`        }`);
    ctx.addTop(`    }`);
    ctx.addTop(`    return NULL;`);
    ctx.addTop('}');
    ctx.addTop('');
}

export function _ensurePoolDrop(ctx: CodeGenContext, className: string) {
    const cls = ctx.classes.get(className);
    if (!cls?._isPool || cls._poolDropEmitted) return;
    ctx._ensurePoolAlloc(className); // drop requires alloc
    cls._poolDropEmitted = true;
    const { _poolDropFn: dropFn, _poolMaskVar: maskVar, _poolMaskType: maskType, _poolVar: poolVar } = cls;
    // #399 stage 2 §5: "destructor always, memory per strategy" — release the
    // owned fields through X_free before the slot goes back to the mask. The
    // empty-body → no-function rule keeps field-less pools without a call.
    ctx._ensureClassFree(className);
    const freeFn = cls._classFreeFn;
    // Slot index via pointer arithmetic — the reference is a plain P* (NULL-or-owns)
    ctx.addTop(`static void ${dropFn}(${className} *self) {`);
    if (freeFn) {
        ctx.addTop(`    if (self) { ${freeFn}(self); ${maskVar} &= ~((${maskType})1 << (self - ${poolVar})); }`);
    } else {
        ctx.addTop(`    if (self) ${maskVar} &= ~((${maskType})1 << (self - ${poolVar}));`);
    }
    ctx.addTop('}');
    ctx.addTop('');
}

export function _markHeapClass(ctx: CodeGenContext, name: string, node: ClassDecl) {
    const cls = ctx.classes.get(name);
    if (cls) {
        cls._heapClassName = name;
        // Register for runtime malloc include
        ctx.includes.add('#include <stdlib.h>');
    }
}

// #399 stage 3: arena twin of _markHeapClass — same forward-ref authority
// (_heapClassName), but no malloc include: allocation goes through
// tsc_arena_alloc (runtime.h), never libc.
export function _markArenaClass(ctx: CodeGenContext, name: string) {
    const cls = ctx.classes.get(name);
    if (cls) {
        cls._heapClassName = name;
    }
}

export function _classHasInheritance(ctx: CodeGenContext, cBase: string | null | undefined): boolean {
    return cBase != null;
}

export function emitVtableConstant(ctx: CodeGenContext, className: string, ifaceName: string, classNode: ClassDecl | null = null) {
    const ifaceDef = ctx.interfaces.get(ifaceName);
    if (!ifaceDef) return;
    const ifaceMethods = ifaceDef.filter((m) => m.kind === 'MethodSig');
    if (ifaceMethods.length === 0) return;
    // Verify all interface methods are implemented
    const classDef = ctx.classes.get(className);
    for (const im of ifaceMethods) {
      const impl = classDef?.methods?.find((mm) => mm.name === im.name);
      if (!impl) {
        throw ctx.errorCode('E118', null, { detail: `class "${className}" does not implement method "${im.name}" from interface "${ifaceName}"` });
      }
      // #385 follow-up: a move method takes self by value, but the vtable
      // slot is typed `void (*)(void *self)` and calls it with a pointer —
      // the fn-pointer assignment is incompatible and the call would
      // reinterpret the pointer as a struct. Reject at the declaration.
      if (impl.modifiers?.includes('move')) {
        throw ctx.errorCode('E412', null, { detail: `method "${im.name}" of class "${className}" is "move" and cannot implement interface method "${ifaceName}.${im.name}": interface dispatch passes self by reference` });
      }
    }
    const vtableName = `${className}_${ifaceName}_vtable`;
    const entries = ifaceMethods.map((m) => {
      return `    .${m.name} = ${className}_${m.name}`;
    }).join(',\n');
    ctx.addTop(`static const ${ifaceName}_vtable ${vtableName} = { ${ifaceMethods.map((m) => `.${m.name} = ${className}_${m.name}`).join(', ')} };`);
    ctx.addTop('');
}

export function _getStringFields(ctx: CodeGenContext, className: string): string[] {
    const cls = ctx.classes.get(className);
    if (!cls?.fields) return [];
    const result: string[] = [];
    for (const f of cls.fields) {
        const fname = typeof f === 'string' ? f : (f.name ?? f);
        const ftype = ctx._fieldTypeCType(f);
        if (ftype === 'String') result.push(fname);
    }
    return result;
}

// Retain statements for every owned string slot of a class value (throws
// _base message + declared String fields) — used wherever a class value is
// copied and both sides must hold their own ref (array push, field assign).
// Discriminated unions are excluded: dormant variant slots must never be
// retained (#354).
export function _classRetainCalls(ctx: CodeGenContext, className: string, varC: string): string[] {
    const cls = ctx.classes.get(className);
    if (!cls || cls.isDiscriminatedUnion) return [];
    ctx._ensureClassFree(className);
    const calls: string[] = [];
    if (cls._isThrowsClass) calls.push(`tsc_string_retain(${varC}._base.message);`);
    for (const sf of ctx._getStringFields(className)) calls.push(`tsc_string_retain(${varC}.${sf});`);
    // #394: a copied owner holds its own strong ref on every Arc<T> field
    // (guarded — a nullable slot may still be NULL mid-flow).
    for (const f of cls.fields ?? []) {
        const arcInner = _arcTypeInner(ctx, (f as { typeAnn?: TypeAnn | null }).typeAnn);
        if (arcInner && ctx.classes.get(arcInner)?._userClass && typeof f !== 'string') {
            calls.push(`if (${varC}.${f.name}) tsc_arc_retain(${varC}.${f.name});`);
        }
    }
    return calls;
}

// #394: the nullable-class-field shape for _ensureClassFree — a union whose
// single non-null leaf is a user class, value OR @heap (the latter rejected
// by _nullableUserClassFieldPtr, which must stay selective: it fixes the
// field's C type). Weak/Arc/Ref spellings carry typeArgs and never match.
// Returns the inner class name, or null.
function _nullableClassFieldInner(ctx: CodeGenContext, f: { typeAnn?: TypeAnn | null }): string | null {
    const ta = f.typeAnn;
    if (ta?.kind !== 'TypeUnion') return null;
    const allLeaves = ctx.flattenUnion(ta);
    const nonNull = allLeaves.filter((t: TypeAnn) => !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined'))
                                      && !(t.kind === 'TypeLiteral' && t.value === 'null'));
    if (nonNull.length !== 1 || allLeaves.length === nonNull.length) return null;
    const leaf = nonNull[0];
    if (leaf.kind !== 'TypeRef' || leaf.typeArgs?.length) return null;
    const inner = ctx.classes.get(leaf.name);
    if (!inner?._userClass || inner.isTuple || inner.isDiscriminatedUnion) return null;
    return leaf.name;
}

// #394: the single death-site drop for a @heap class slot — X_free releases
// the owned fields (when the class has any; empty classes skip the function),
// tsc_free releases the block. Mirrors the Arc death shape
// (X_free(p); tsc_arc_release(p)). Call sites keep their own NULL guards.
// #399 stage 3 §5: an @arena slot drops the destructor ONLY — the block
// belongs to the bump arena and returns solely via Arena.reset(). A POD
// arena class has no _free at all: null means "emit nothing" (zero-
// instruction scope exit), so every call site null-guards its line.
export function _heapDeathDrop(ctx: CodeGenContext, className: string, ptrExpr: string): string | null {
    ctx._ensureClassFree(className);
    const cls = ctx.classes.get(className);
    const freeFn = cls?._classFreeFn;
    if (cls?._isArena) return freeFn ? `${freeFn}(${ptrExpr})` : null;
    return freeFn ? `${freeFn}(${ptrExpr}); tsc_free(${ptrExpr})` : `tsc_free(${ptrExpr})`;
}

export function _ensureClassFree(ctx: CodeGenContext, className: string) {
    const cls = ctx.classes.get(className);
    if (!cls || cls._classFreeEmitted) return;
    const stringFields = ctx._getStringFields(className);
    // A throws class always embeds TscError _base (extends Error): its
    // message slot is owned even when the class declares no fields of its own
    const isThrowsClass = !!cls._isThrowsClass;
    // Mark before the field scan: the nested _ensureClassFree calls below can
    // recurse back into this class through cyclic field graphs, and this flag
    // is what terminates them (a back-edge cascade is dropped, not looped).
    cls._classFreeEmitted = true;
    // #388 bug 2: while this class is mid-emission (flag set, _classFreeFn
    // not yet), an array free macro ensured for IT as an element must still
    // cascade — the stack tells _ensureArrayFreeMacro the deterministic
    // `${className}_free` name is safe to reference (self-referential array
    // fields hit exactly this window).
    ctx._classFreeStack.push(className);
    // Class-typed fields cascade: freeing the owner releases each owned field
    // through the field class's own _free (#354). Emit the nested helper first
    // so its definition sits above this caller in the top-level order.
    const classFields: { name: string; freeFn: string }[] = [];
    // #359 item 1: nullable user-class fields (X*) own their malloc block —
    // free the pointee through its class's _free, then the block itself.
    const nullableFields: { name: string; freeFn: string | null; arena?: boolean }[] = [];
    // #386: owned array fields (Array_T, by value) — the payload is released
    // through the element-wise free macro (class elements cascade into their
    // _free, @heap elements into X_free+tsc_free — both ensured by
    // _ensureArrayStruct). Without this branch an array-field class got no
    // _free at all: the buffer AND the elements' owned strings leaked.
    const arrayFields: { name: string; freeMacro: string }[] = [];
    // #394: Weak<T> fields hold a weakcount of the target — the owner's
    // death releases it (tsc_weak_release is NULL-safe, so a nullable Weak
    // slot needs no guard).
    const weakFields: string[] = [];
    // #394: Arc<T> fields hold a strong refcount of the target — the owner's
    // death is the primary-slot drop (X_free of the pointee when it has one,
    // then tsc_arc_release of the block). The field slot starts NULL
    // (ctor-zeroed / nullable), so the release is guarded.
    const arcFields: { name: string; freeFn: string | null }[] = [];
    for (const f of cls.fields ?? []) {
        const fname = typeof f === 'string' ? f : (f.name ?? f);
        const ftype = ctx._fieldTypeCType(f);
        // Weak detection covers the nullable spelling too (`Weak<T> | null`):
        // flatten the union and require Weak as the single non-null leaf —
        // the same shape _nullableUserClassFieldPtr matches (which, however,
        // rejects Weak's typeArgs, so the field reaches neither branch).
        const isWeakField = (() => {
            const ta = f.typeAnn;
            if (ta?.kind === 'TypeRef') return ta.name === 'Weak';
            if (ta?.kind !== 'TypeUnion') return false;
            const leaves = ctx.flattenUnion(ta).filter((t: TypeAnn) => !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined'))
                                                       && !(t.kind === 'TypeLiteral' && t.value === 'null'));
            return leaves.length === 1 && leaves[0].kind === 'TypeRef' && (leaves[0] as TypeRef).name === 'Weak';
        })();
        // #394: Arc<T> field (nullable spelling included — _arcTypeInner
        // flattens the union; its typeArgs make _nullableClassFieldInner
        // reject it, so no double-capture risk in the cascade below).
        const arcInnerName = _arcTypeInner(ctx, f.typeAnn);
        if (isWeakField) {
            weakFields.push(fname);
        } else if (arcInnerName && ctx.classes.get(arcInnerName)?._userClass) {
            ctx._ensureClassFree(arcInnerName);
            arcFields.push({ name: fname, freeFn: ctx.classes.get(arcInnerName)?._classFreeFn ?? null });
        } else if (ftype !== 'String' && ctx.classes.has(ftype)) {
            ctx._ensureClassFree(ftype);
            const nested = ctx.classes.get(ftype)?._classFreeFn;
            if (nested) classFields.push({ name: fname, freeFn: nested });
        } else if (_isOwnedArrayCType(ftype)) {
            const elemIdent = ftype.slice(6);
            const et = ctx._arrIdentToCType(elemIdent);
            ctx._ensureArrayStruct(ftype, et);
            // Primitive-element free macros are emitted lazily (only where a
            // cleanup/push is emitted) — the cascade reference below needs the
            // macro to exist for every element type. Idempotent otherwise.
            ctx._ensureArrayFreeMacro(elemIdent, ftype, et);
            arrayFields.push({ name: fname, freeMacro: `tsc_array_free_${elemIdent}` });
        } else {
            // Strict shape check (not just `X*`): Weak<T>/Ref<T>/Arc<T> fields
            // also resolve to pointers but must NOT enter the nullable cascade.
            // #394: unlike _nullableUserClassFieldPtr (which rejects @heap
            // inners because it also fixes the field's C type), this accepts
            // @heap inner classes — their nullable slots own a malloc block
            // dropped through Inner_free + tsc_free, the cascade the old
            // X_destructor owned (#392), now living in _free.
            const innerName = _nullableClassFieldInner(ctx, f);
            if (innerName) {
                const inner = ctx.classes.get(innerName);
                // Inner still mid-emission (self/mutual nullable cycle): its
                // _free is being written right now — the name is deterministic,
                // and the function is guaranteed to exist because the nullable
                // field that closes the cycle is itself a resource.
                const inProgress = inner?._classFreeEmitted && !inner?._classFreeFn;
                if (inProgress && innerName !== className) {
                    // Mutual nullable cycle: the inner _free body lands after
                    // this one — declare it so the cascade call is not an
                    // implicit function declaration (a hard error on C99+).
                    ctx.addTop(`static void ${innerName}_free(${innerName} *);`);
                }
                ctx._ensureClassFree(innerName);
                // #399 stage 3: an @arena inner keeps its block (bump arena
                // owns it) — the cascade is the destructor alone.
                nullableFields.push({ name: fname, freeFn: inner?._classFreeFn ?? (inProgress ? `${innerName}_free` : null), arena: !!inner?._isArena });
            }
        }
    }
    if (stringFields.length === 0 && classFields.length === 0 && nullableFields.length === 0 && arrayFields.length === 0 && weakFields.length === 0 && arcFields.length === 0 && !isThrowsClass) {
      ctx._classFreeStack.pop();
      return;
    }
    cls._stringFields = stringFields;
    const freeFn = `${className}_free`;
    cls._classFreeFn = freeFn;
    // Discriminated union: only the payload of the active variant is alive in
    // the C union — release per tag (switch for a string tag, if/else for a
    // bool tag), never the slots of the dormant variants.
    if (cls.isDiscriminatedUnion && cls.tagField && cls.tagVariantFields) {
        const owned = new Set(stringFields);
        // Class-typed payload fields cascade per tag too: a nested class value
        // lives only in its variant's union slot, so its _free must run under
        // the same per-tag arm as the string releases (#355 item 7). A field
        // shared by several variants (same name, one C type) frees under each
        // of them — exactly one arm is ever taken.
        const classByTag = new Map<string, { name: string; freeFn: string }[]>();
        for (const cf of classFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(cf.name)) continue;
                const arr = classByTag.get(tag) ?? [];
                arr.push(cf);
                classByTag.set(tag, arr);
            }
        }
        // #359 item 1: nullable user-class fields cascade per tag too — the
        // malloc block is owned only while its variant is the active one.
        const nullableByTag = new Map<string, { name: string; freeFn: string | null; arena?: boolean }[]>();
        for (const nf of nullableFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(nf.name)) continue;
                const arr = nullableByTag.get(tag) ?? [];
                arr.push(nf);
                nullableByTag.set(tag, arr);
            }
        }
        // #386: owned array payload fields cascade per tag too — the buffer
        // is owned only while its variant is the active one.
        const arrayByTag = new Map<string, { name: string; freeMacro: string }[]>();
        for (const af of arrayFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(af.name)) continue;
                const arr = arrayByTag.get(tag) ?? [];
                arr.push(af);
                arrayByTag.set(tag, arr);
            }
        }
        // #394: Arc<T> payload fields release their refcount per tag too.
        const arcByTag = new Map<string, { name: string; freeFn: string | null }[]>();
        for (const af of arcFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(af.name)) continue;
                const arr = arcByTag.get(tag) ?? [];
                arr.push(af);
                arcByTag.set(tag, arr);
            }
        }
        const releases = Object.entries(cls.tagVariantFields)
            .map(([tag, fields]) => ({
                tag,
                parts: [
                    ...(fields as string[]).filter((fn: string) => owned.has(fn))
                        .map((fn: string) => `tsc_string_release(self->${fn});`),
                    ...(classByTag.get(tag) ?? []).map((c) => `${c.freeFn}(&self->${c.name});`),
                    ...(nullableByTag.get(tag) ?? []).map((n) => n.arena
                        // #399 stage 3: @arena inner — destructor only, no
                        // tsc_free; a POD arena inner emits nothing.
                        ? (n.freeFn ? `if (self->${n.name} != NULL) { ${n.freeFn}(self->${n.name}); }` : '')
                        : `if (self->${n.name} != NULL) { ${n.freeFn ? `${n.freeFn}(self->${n.name}); ` : ''}tsc_free(self->${n.name}); }`),
                    ...(arrayByTag.get(tag) ?? []).map((a) => `${a.freeMacro}(&self->${a.name});`),
                    ...(arcByTag.get(tag) ?? []).map((a) => `if (self->${a.name} != NULL) { ${a.freeFn ? `${a.freeFn}(self->${a.name}); ` : ''}tsc_arc_release(self->${a.name}); }`),
                ].filter((p) => p !== ''),
            }))
            .filter((v) => v.parts.length > 0);
        if (releases.length > 0) {
            ctx.addTop(`static void ${freeFn}(${className} *self) {`);
            ctx.addTop(`    if (!self) return;`);
            if (cls.tagKind === 'bool') {
                for (const v of releases) {
                    const cond = v.tag === 'true' ? `self->${cls.tagField}` : `!self->${cls.tagField}`;
                    const rel = v.parts.join(' ');
                    ctx.addTop(`    if (${cond}) { ${rel} }`);
                }
            } else {
                ctx.addTop(`    switch (self->${cls.tagField}) {`);
                for (const v of releases) {
                    const rel = v.parts.join(' ');
                    ctx.addTop(`        case ${cls.enumConstPrefix ?? className}_${v.tag}: ${rel} break;`);
                }
                ctx.addTop(`        default: break;`);
                ctx.addTop(`    }`);
            }
            ctx.addTop(`}`);
            ctx.addTop('');
        }
        ctx._classFreeStack.pop();
        return;
    }
    ctx.addTop(`static void ${freeFn}(${className} *self) {`);
    ctx.addTop(`    if (!self) return;`);
    if (isThrowsClass) {
        ctx.addTop(`    tsc_string_release(self->_base.message);`);
    }
    for (const fname of stringFields) {
        ctx.addTop(`    tsc_string_release(self->${fname});`);
    }
    for (const cf of classFields) {
        ctx.addTop(`    ${cf.freeFn}(&self->${cf.name});`);
    }
    for (const nf of nullableFields) {
        // #399 stage 3 §5: an @arena nullable field drops the pointee's
        // destructor only — no tsc_free (the block is the arena's). A POD
        // arena inner has no destructor: nothing to emit at all.
        if (nf.arena) {
            if (nf.freeFn) ctx.addTop(`    if (self->${nf.name} != NULL) { ${nf.freeFn}(self->${nf.name}); }`);
            continue;
        }
        const innerDrop = nf.freeFn ? `${nf.freeFn}(self->${nf.name}); ` : '';
        ctx.addTop(`    if (self->${nf.name} != NULL) { ${innerDrop}tsc_free(self->${nf.name}); }`);
    }
    for (const af of arrayFields) {
        ctx.addTop(`    ${af.freeMacro}(&self->${af.name});`);
    }
    for (const wf of weakFields) {
        ctx.addTop(`    tsc_weak_release(self->${wf});`);
    }
    for (const af of arcFields) {
        const innerDrop = af.freeFn ? `${af.freeFn}(self->${af.name}); ` : '';
        ctx.addTop(`    if (self->${af.name} != NULL) { ${innerDrop}tsc_arc_release(self->${af.name}); }`);
    }
    ctx.addTop('}');
    ctx.addTop('');
    ctx._classFreeStack.pop();
}

// #384 A2: a user class is cloneable when it opts in through "implements
// Clone" or defines its own clone() method (the hand-written one wins the
// dispatch — nothing is derived for it). Primitives, strings and arrays are
// cloneable by nature and never reach this predicate.
export function _classCloneable(ctx: CodeGenContext, className: string): boolean {
    const cls = ctx.classes.get(className);
    if (!cls?._userClass) return false;
    if (cls._methodNames?.has('clone')) return true;
    return (cls.implements_ ?? []).some((i) => _implName(i) === 'Clone');
}

// #384 A2: derive the deep-copy X_clone for an "implements Clone" class.
// Signature `static X X_clone(const X *self)` — a borrow: the source keeps
// owning everything, the clone gets fresh refs (strings retained, nested
// owned classes re-cloned, nullable blocks re-malloc'ed, owning arrays
// deep-copied). A hand-written clone() makes this a no-op (same signature,
// user code wins).
export function _ensureClassClone(ctx: CodeGenContext, className: string, node: unknown) {
    const cls = ctx.classes.get(className);
    if (!cls || cls._classCloneEmitted) return;
    // A hand-written clone() wins the dispatch (same X_clone name and the
    // same borrowing signature): never derive a colliding duplicate.
    if (cls._methodNames?.has('clone')) return;
    // Mark before the field scan: nested _ensureClassClone calls below can
    // recurse back into this class through cyclic field graphs, and this flag
    // is what terminates them (a back-edge clone is dropped, not looped).
    cls._classCloneEmitted = true;
    const stringFields = ctx._getStringFields(className);
    const isThrowsClass = !!cls._isThrowsClass;
    // Nested owned values are re-cloned through their own X_clone — the
    // cloneability gate is viral: a non-cloneable nested class fails the
    // whole clone with E025 naming the nested class.
    const classFields: { name: string; ftype: string }[] = [];
    // Nullable user-class fields (X*): fresh tsc_malloc block + cloned pointee.
    const nullableFields: { name: string; innerName: string }[] = [];
    // Owning array fields (Array_T): element-wise deep copy.
    const arrayFields: { name: string; argType: string }[] = [];
    // #387: @heap-class fields (`p: Point` / `p: Point | null` with Point
    // @heap) resolve to `Point *` and are owned by the holder — the clone
    // deep-copies the pointee through the heap X_clone (a fresh block).
    const heapFields: { name: string; innerName: string }[] = [];
    for (const f of cls.fields ?? []) {
        const fname = typeof f === 'string' ? f : (f.name ?? f);
        const ftype = ctx._fieldTypeCType(f);
        if (ftype === 'String') continue;              // handled by stringFields
        if (ftype.startsWith('Array_')) {
            arrayFields.push({ name: fname, argType: ftype });
            continue;
        }
        if (_isHeapPtrType(ctx, ftype)) {
            const innerName = ftype.slice(0, -2);
            if (!ctx._classCloneable(innerName)) {
                throw ctx.errorCode('E025', node, { name: innerName });
            }
            ctx._ensureClassClone(innerName, node);
            heapFields.push({ name: fname, innerName });
            continue;
        }
        if (ctx.classes.has(ftype)) {
            if (!ctx._classCloneable(ftype)) {
                throw ctx.errorCode('E025', node, { name: ftype });
            }
            ctx._ensureClassClone(ftype, node);
            classFields.push({ name: fname, ftype });
            continue;
        }
        // Strict shape check (not just `X*`): Weak<T>/Ref<T>/Arc<T> fields
        // also resolve to pointers but are shared/borrowed — a shallow copy
        // of the pointer is the correct clone for them.
        const nptr = ctx._nullableUserClassFieldPtr(f);
        if (nptr) {
            const innerName = nptr.slice(0, -2);
            const inner = ctx.classes.get(innerName);
            // Inner still mid-emission (self/mutual nullable cycle): its
            // X_clone is being written right now — the name is deterministic
            // and the function is guaranteed to exist (see _ensureClassFree).
            const inProgress = inner?._classCloneEmitted && !inner?._classCloneFn && !inner?._methodNames?.has('clone');
            if (inProgress && innerName !== className) {
                // Mutual nullable cycle: the inner X_clone body lands after
                // this one — declare it so the clone call is not an implicit
                // function declaration (a hard error on C99+).
                ctx.addTop(`static ${innerName} ${innerName}_clone(const ${innerName} *);`);
            }
            if (!ctx._classCloneable(innerName)) {
                throw ctx.errorCode('E025', node, { name: innerName });
            }
            ctx._ensureClassClone(innerName, node);
            nullableFields.push({ name: fname, innerName });
        }
    }
    cls._classCloneFn = `${className}_clone`;
    // #387: @heap form — X_clone returns a FRESH tsc_malloc block with the
    // same field categories as the value form, but through the pointer:
    // strings retained in place, nested value classes re-cloned into the
    // new block, @heap fields deep-copied pointee-wise (heap X_clone
    // returns the new pointer directly), owning arrays element-wise.
    if (cls._isHeap) {
        if (cls.isDiscriminatedUnion) {
            throw ctx.errorCode('E025', node, { name: className }, { help: ['derived clone for discriminated-union @heap classes is not supported yet'] });
        }
        ctx.addTop(`static ${className} *${className}_clone(const ${className} *self) {`);
        ctx.addTop(`    ${className} *_r = (${className} *)tsc_malloc(sizeof(${className}));`);
        ctx.addTop(`    *_r = *self;`);
        if (isThrowsClass) {
            ctx.addTop(`    tsc_string_retain(_r->_base.message);`);
        }
        for (const fname of stringFields) {
            ctx.addTop(`    tsc_string_retain(_r->${fname});`);
        }
        for (const cf of classFields) {
            ctx.addTop(`    _r->${cf.name} = ${cf.ftype}_clone(&self->${cf.name});`);
        }
        for (const nf of nullableFields) {
            ctx.addTop(`    if (self->${nf.name} != NULL) {`);
            ctx.addTop(`        _r->${nf.name} = (${nf.innerName} *)tsc_malloc(sizeof(${nf.innerName}));`);
            ctx.addTop(`        *_r->${nf.name} = ${nf.innerName}_clone(self->${nf.name});`);
            ctx.addTop(`    }`);
        }
        for (const hf of heapFields) {
            ctx.addTop(`    if (self->${hf.name} != NULL) { _r->${hf.name} = ${hf.innerName}_clone(self->${hf.name}); }`);
        }
        for (const af of arrayFields) {
            ctx.addTop(`    _r->${af.name} = ${ctx._arrayCloneCall(af.argType, `self->${af.name}`, node)};`);
        }
        ctx.addTop(`    return _r;`);
        ctx.addTop(`}`);
        ctx.addTop('');
        return;
    }
    // #387 p2: Arc form — X_clone returns a FRESH tsc_arc_alloc block: a
    // fully independent Arc with refcount = 1. Same field categories as the
    // heap form, but the `*_r = *self` copy drags in the source's ARC header,
    // so refcount/weakcount are reset right after (weak references keep
    // pointing at the ORIGINAL block — Arc/Weak fields are shared pointers,
    // a shallow copy of them is the correct clone, see the field scan above).
    if (ctx._arcClasses?.get(className)?.arc) {
        if (cls.isDiscriminatedUnion) {
            throw ctx.errorCode('E025', node, { name: className }, { help: ['derived clone for discriminated-union Arc classes is not supported yet'] });
        }
        ctx.addTop(`static ${className} *${className}_clone(const ${className} *self) {`);
        ctx.addTop(`    ${className} *_r = (${className} *)tsc_arc_alloc(sizeof(${className}));`);
        ctx.addTop(`    *_r = *self;`);
        ctx.addTop(`    _r->_refcount = 1;`);
        ctx.addTop(`    _r->_weakcount = 0;`);
        if (isThrowsClass) {
            ctx.addTop(`    tsc_string_retain(_r->_base.message);`);
        }
        for (const fname of stringFields) {
            ctx.addTop(`    tsc_string_retain(_r->${fname});`);
        }
        for (const cf of classFields) {
            ctx.addTop(`    _r->${cf.name} = ${cf.ftype}_clone(&self->${cf.name});`);
        }
        for (const nf of nullableFields) {
            ctx.addTop(`    if (self->${nf.name} != NULL) {`);
            ctx.addTop(`        _r->${nf.name} = (${nf.innerName} *)tsc_malloc(sizeof(${nf.innerName}));`);
            ctx.addTop(`        *_r->${nf.name} = ${nf.innerName}_clone(self->${nf.name});`);
            ctx.addTop(`    }`);
        }
        for (const hf of heapFields) {
            ctx.addTop(`    if (self->${hf.name} != NULL) { _r->${hf.name} = ${hf.innerName}_clone(self->${hf.name}); }`);
        }
        for (const af of arrayFields) {
            ctx.addTop(`    _r->${af.name} = ${ctx._arrayCloneCall(af.argType, `self->${af.name}`, node)};`);
        }
        ctx.addTop(`    return _r;`);
        ctx.addTop(`}`);
        ctx.addTop('');
        return;
    }
    // Trivial value (no owned resources): struct copy IS the deep copy.
    if (stringFields.length === 0 && classFields.length === 0 && nullableFields.length === 0 && heapFields.length === 0 && arrayFields.length === 0 && !isThrowsClass) {
        ctx.addTop(`static ${className} ${className}_clone(const ${className} *self) {`);
        ctx.addTop(`    return *self;`);
        ctx.addTop(`}`);
        ctx.addTop('');
        return;
    }
    // Discriminated union: only the payload of the active variant is alive in
    // the C union — clone per tag (switch for a string tag, if/else for a
    // bool tag), never the slots of the dormant variants (same discipline as
    // _ensureClassFree, #354).
    if (cls.isDiscriminatedUnion && cls.tagField && cls.tagVariantFields) {
        const owned = new Set(stringFields);
        const classByTag = new Map<string, { name: string; ftype: string }[]>();
        for (const cf of classFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(cf.name)) continue;
                const arr = classByTag.get(tag) ?? [];
                arr.push(cf);
                classByTag.set(tag, arr);
            }
        }
        const nullableByTag = new Map<string, { name: string; innerName: string }[]>();
        for (const nf of nullableFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(nf.name)) continue;
                const arr = nullableByTag.get(tag) ?? [];
                arr.push(nf);
                nullableByTag.set(tag, arr);
            }
        }
        // #387: @heap-class fields clone per tag too — the pointee is owned
        // only while its variant is the active one.
        const heapByTag = new Map<string, { name: string; innerName: string }[]>();
        for (const hf of heapFields) {
            for (const [tag, fields] of Object.entries(cls.tagVariantFields)) {
                if (!(fields as string[]).includes(hf.name)) continue;
                const arr = heapByTag.get(tag) ?? [];
                arr.push(hf);
                heapByTag.set(tag, arr);
            }
        }
        const arms = Object.entries(cls.tagVariantFields)
            .map(([tag, fields]) => ({
                tag,
                parts: [
                    ...(fields as string[]).filter((fn: string) => owned.has(fn))
                        .map((fn: string) => `tsc_string_retain(_r.${fn});`),
                    ...(classByTag.get(tag) ?? []).map((c) => `_r.${c.name} = ${c.ftype}_clone(&self->${c.name});`),
                    ...(nullableByTag.get(tag) ?? []).map((n) => `if (self->${n.name} != NULL) { _r.${n.name} = (${n.innerName} *)tsc_malloc(sizeof(${n.innerName})); *_r.${n.name} = ${n.innerName}_clone(self->${n.name}); }`),
                    ...(heapByTag.get(tag) ?? []).map((h) => `if (self->${h.name} != NULL) { _r.${h.name} = ${h.innerName}_clone(self->${h.name}); }`),
                ],
            }))
            .filter((v) => v.parts.length > 0);
        ctx.addTop(`static ${className} ${className}_clone(const ${className} *self) {`);
        ctx.addTop(`    ${className} _r = *self;`);
        if (arms.length > 0) {
            if (cls.tagKind === 'bool') {
                for (const v of arms) {
                    const cond = v.tag === 'true' ? `_r.${cls.tagField}` : `!_r.${cls.tagField}`;
                    ctx.addTop(`    if (${cond}) { ${v.parts.join(' ')} }`);
                }
            } else {
                ctx.addTop(`    switch (_r.${cls.tagField}) {`);
                for (const v of arms) {
                    ctx.addTop(`        case ${cls.enumConstPrefix ?? className}_${v.tag}: ${v.parts.join(' ')} break;`);
                }
                ctx.addTop(`        default: break;`);
                ctx.addTop(`    }`);
            }
        }
        ctx.addTop(`    return _r;`);
        ctx.addTop(`}`);
        ctx.addTop('');
        return;
    }
    ctx.addTop(`static ${className} ${className}_clone(const ${className} *self) {`);
    ctx.addTop(`    ${className} _r = *self;`);
    if (isThrowsClass) {
        ctx.addTop(`    tsc_string_retain(_r._base.message);`);
    }
    for (const fname of stringFields) {
        ctx.addTop(`    tsc_string_retain(_r.${fname});`);
    }
    for (const cf of classFields) {
        ctx.addTop(`    _r.${cf.name} = ${cf.ftype}_clone(&self->${cf.name});`);
    }
    for (const nf of nullableFields) {
        ctx.addTop(`    if (self->${nf.name} != NULL) {`);
        ctx.addTop(`        _r.${nf.name} = (${nf.innerName} *)tsc_malloc(sizeof(${nf.innerName}));`);
        ctx.addTop(`        *_r.${nf.name} = ${nf.innerName}_clone(self->${nf.name});`);
        ctx.addTop(`    }`);
    }
    // #387: @heap-class fields of a value class — the heap X_clone returns
    // the fresh pointer, no intermediate block is needed.
    for (const hf of heapFields) {
        ctx.addTop(`    if (self->${hf.name} != NULL) { _r.${hf.name} = ${hf.innerName}_clone(self->${hf.name}); }`);
    }
    for (const af of arrayFields) {
        ctx.addTop(`    _r.${af.name} = ${ctx._arrayCloneCall(af.argType, `self->${af.name}`, node)};`);
    }
    ctx.addTop(`    return _r;`);
    ctx.addTop(`}`);
    ctx.addTop('');
}

  // ----------------------------------------------------------------
