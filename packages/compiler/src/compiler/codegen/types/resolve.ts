import type { TypeAnn, TypeTuple, TypeRef, ObjectField } from '@tsclang/ast';
import type { CodeGenContext, ClassMetaField } from '../../codegen.js';
import { PRIMITIVE_MAP, toCType, inferLiteralCType } from '../../types.js';
import { ensureAtomicCType, ensureChannelCType, ensureSignalCType } from './infer.js';
// resolve.ts

interface TupleField {
  name: string;
  ctype: string;
  const?: boolean;
  rest?: boolean;
  elemType?: string;
  tailLen?: boolean;
  label?: string | null | undefined;
}

// NOTE: parser emits tuple elements with `typeAnn`/`label` (ast TupleElement says `type`);
// this runtime-accurate shape avoids casts at every access site.
interface RtTupleEl { name?: string; typeAnn: TypeAnn; label?: string | null; rest?: boolean; optional?: boolean; }

export function resolveType(ctx: CodeGenContext, typeNode: TypeAnn | string | null | undefined): string {
    if (!typeNode) return 'void';
    if (typeof typeNode === 'string') return toCType(typeNode);

    if (typeNode.kind === 'TypeRef') {
      const { name, typeArgs } = typeNode;
      if (name === 'null' || name === 'undefined') {
        throw ctx.errorCode('E106', typeNode, { detail: `"${name}" cannot be used as a standalone type; use T | ${name}` });
      }
      // usize resolved from capabilities
      if (name === 'usize') {
        const usizeType = ctx._cap('usize');
        if (usizeType === 'u8') return 'uint8_t';
        if (usizeType === 'u16') return 'uint16_t';
        if (usizeType === 'u32') return 'uint32_t';
        if (usizeType === 'u64') return 'size_t';
        return 'size_t';
      }
      if (name === 'number') return PRIMITIVE_MAP[ctx._defaultNumber] || 'double';
      if (!(typeNode as { _internal?: boolean })._internal) {
        if (name === 'bool') {
          throw ctx.errorCode('E106', typeNode, { detail: '"bool" is not a valid TSC type; use "boolean"' });
        }
        if (name === 'String') {
          throw ctx.errorCode('E106', typeNode, { detail: '"String" is not a valid TSC type; use "string"' });
        }
      }
      if (name in PRIMITIVE_MAP) {
        if (name === 'unknown') ctx._ensureUnknownStruct();
        if (ctx._strictRules?.has('no-any') && (name === 'any' || name === 'unknown')) {
          throw ctx.errorCode('E211', typeNode, { name });
        }
        if (name === 'any' && !ctx._inUnsafe && !ctx._inDeclare) {
          throw ctx.errorCode('E106', typeNode, { detail: `"any" is only allowed in "declare" or "unsafe" context; use "unknown" for type-safe dynamic values` });
        }
        return PRIMITIVE_MAP[name];
      }

      if (name === 'Arc' || name === 'Weak') {
        const innerName = typeArgs[0]?.kind === 'TypeRef' ? typeArgs[0].name : null;
        const COPY_ONLY = new Set(['i8','i16','i32','i64','u8','u16','u32','u64','f32','f64','boolean','usize','isize','char']);
        if (innerName && COPY_ONLY.has(innerName)) {
          throw ctx.errorCode('E106', typeNode, { detail: `TypeError: ${name}<T> requires a non-primitive type, got ${innerName}` });
        }
        // #413: a @heap/@pool class already resolves to a pointer form (`Node *`,
        // a BSS slot for pool). The unconditional `*` below would build `Node * *`
        // — a double-indirection shape no macro or method path understands
        // (Array_Node____, silent element-type mismatch, dot-calls on pointers).
        // Collapsing the star is UNSOUND for an unmarked @heap class: `Node *`
        // is its plain value type (an owned allocation), so Arc-ness cannot be
        // told apart from move semantics by C type alone (_isArcPtrType's
        // !isHeap exclusion and _arrayElemIdent's bare-name rule both exist for
        // exactly that). #416 arc-class: a @heap class named inside a strong
        // Arc<...> (_arcClasses pre-scan mark) switches to the arc model
        // GLOBALLY — every new arc-allocates, every slot retains/releases —
        // so the owned-allocation meaning no longer exists and `Node *` is
        // unambiguously an Arc handle. Such a class collapses to its own
        // one-star form. @pool stays rejected (a BSS slot has no refcount
        // header). _userClassPre keeps the answer order-safe (#397 pattern).
        if (innerName) {
          const reg = ctx.classes.get(innerName);
          const pre = ctx._userClassPre?.get(innerName);
          const isPool = reg?._isPool || pre?.isPool;
          const isHeap = reg?._isHeap || pre?.isHeap;
          if (isHeap && ctx._arcClasses?.get(innerName)?.arc) {
            return ctx.resolveType(typeArgs[0]);
          }
          if (isHeap || isPool) {
            const kind = isPool ? '@pool' : '@heap';
            throw ctx.errorCode('E106', typeNode, { detail: `TypeError: ${name}<T> cannot wrap the ${kind} class "${innerName}" — its value form is already a pointer; use a plain class` });
          }
        }
        return `${ctx.resolveType(typeArgs[0])} *`;
      }
      if (name === 'Ref') {
        const inner = ctx.resolveType(typeArgs[0]);
        if (inner === 'String') return 'String';
        return `const ${inner} *`;
      }
      if (name === 'Mut') {
        const innerName = typeArgs[0]?.kind === 'TypeRef' ? typeArgs[0].name : null;
        if (innerName && ctx.interfaces.has(innerName)) return ctx.resolveType(typeArgs[0]);
        return `${ctx.resolveType(typeArgs[0])} *`;
      }
      if (name === 'Array' || name === 'ReadonlyArray') {
        const et = typeArgs[0] ? ctx.resolveType(typeArgs[0]) : 'int32_t';
        const arrName = `Array_${ctx.cTypeToIdent(et)}`;
        ctx._ensureArrayStruct(arrName, et);
        return arrName;
      }
      if (name === 'Map') {
        const k = typeArgs[0] ? ctx.cTypeToIdent(ctx.resolveType(typeArgs[0])) : 'string';
        const v = typeArgs[1] ? ctx.cTypeToIdent(ctx.resolveType(typeArgs[1])) : 'i32';
        const suffix = `${k}_${v}`;
        ctx._ensureMapStruct(suffix);
        return `TscMap_${suffix}`;
      }
      if (name === 'Scalar') return 'Scalar';
      if (name === 'Date') return 'Date';
      if (name === 'AbortController') return 'TscAbortController';
      if (name === 'AbortSignal')     return 'TscAbortSignal *';
      if (name === 'AsyncMutex')      return 'TscAsyncMutex';
      // #338: net runtime structs are first-class annotatable types
      // (spawn per-connection handlers need `sock: TscSocket` params).
      if (name === 'TscSocket')       return 'TscSocket';
      if (name === 'TscTcpServer')    return 'TscTcpServer';
      if (name === 'Generator')  return `${typeArgs[0] ? ctx.cTypeToIdent(ctx.resolveType(typeArgs[0])) : 'void'}_state`;
      if (name === 'Readonly' && typeArgs?.[0]) return ctx.resolveType(typeArgs[0]);
      if (name === 'Atomic')     return ensureAtomicCType(ctx, typeArgs[0] ? ctx.resolveType(typeArgs[0]) : 'int32_t');
      if (name === 'Channel')    return ensureChannelCType(ctx, typeArgs[0] ? ctx.resolveType(typeArgs[0]) : 'int32_t');
      if (name === 'Signal')     return ensureSignalCType(ctx, typeArgs[0] ? ctx.resolveType(typeArgs[0]) : 'int32_t');
      if (name === 'Promise')    return `Promise_${typeArgs[0] ? ctx.cTypeToIdent(ctx.resolveType(typeArgs[0])) : 'void'}`;
      if (name === 'volatile')   return `volatile ${ctx.resolveType(typeArgs[0])}`;
      if (name === 'Volatile')   return `volatile ${ctx.resolveType(typeArgs[0])} *`;
      if (name === 'Slice' || name === 'MutSlice') {
        const et = typeArgs[0] ? ctx.resolveType(typeArgs[0]) : 'int32_t';
        const etId = ctx.cTypeToIdent(et);
        const slName = `${name}_${etId}`;
        ctx._ensureSliceStruct(slName, et, name === 'MutSlice');
        return slName;
      }

      // Inline utility types: Pick<T, K>, Omit<T, K> without a named alias
      if (name === 'Partial' && typeArgs.length >= 1) {
        const baseType = ctx.resolveType(typeArgs[0]);
        const baseDef = ctx.classes.get(baseType);
        if (baseDef?.fields) {
          const structKey = `_partial_${ctx.cTypeToIdent(baseType)}`;
          if (!ctx.classes.has(structKey)) {
            const fieldDecls = baseDef.fields.flatMap((f: ClassMetaField) => {
              const fname = f.name ?? '';
              const ftype = f.typeAnn ? ctx.resolveType(f.typeAnn) : 'int32_t';
              return [`bool has_${fname};`, `${ftype} ${fname};`];
            }).join(' ');
            ctx.classes.set(structKey, { isStruct: true, isMutable: true, isPartial: true, fields: baseDef.fields });
            ctx.addTop(`typedef struct { ${fieldDecls} } ${structKey};`);
            ctx.addTop('');
          }
          return structKey;
        }
        return baseType;
      }
      if ((name === 'Pick' || name === 'Omit') && typeArgs.length >= 2) {
        const baseType = ctx.resolveType(typeArgs[0]);
        const baseDef = ctx.classes.get(baseType);
        if (baseDef?.fields) {
          const keyNames = ctx.getStringLiteralMembers(typeArgs[1]);
          const picked = name === 'Pick'
            ? baseDef.fields.filter((f: ClassMetaField) => keyNames.length === 0 || keyNames.includes(f.name ?? ''))
            : baseDef.fields.filter((f: ClassMetaField) => !keyNames.includes(f.name ?? ''));
          const structKey = `_${name.toLowerCase()}_${keyNames.join('_')}`;
          if (!ctx.classes.has(structKey)) {
            const fieldDecls = picked.map((f: ClassMetaField) => {
              const fname = f.name ?? '';
              const ftype = f.typeAnn ? ctx.resolveType(f.typeAnn) : 'int32_t';
              return `${ftype} ${fname};`;
            }).join(' ');
            ctx.classes.set(structKey, { isStruct: true, fields: picked });
            ctx.addTop(`typedef struct { ${fieldDecls} } ${structKey};`);
            ctx.addTop('');
          }
          return structKey;
        }
        return baseType; // fallback
      }

      // Generic type alias used with type arguments → monomorphize
      // (substitute params into the body AST, resolve the instance)
      if (ctx._genericAliases?.has(name)) {
        return ctx.monoGenericAlias(typeNode, name, typeArgs ?? []);
      }

      // Transparent type alias (NonNullable, Record, etc.)
      if (ctx._typeAliases?.has(name)) {
        const aliased = ctx._typeAliases.get(name)!;
        // Lazily emit opt typedef if needed (but not when inside NonNullable processing)
        if (!ctx._noOptEmit && aliased.startsWith('opt_') && ctx._pendingOptTypedefs?.has(aliased)) {

          if (!ctx._emittedOptStructs.has(aliased)) {
            ctx._emittedOptStructs.add(aliased);
            const optInner = ctx._pendingOptTypedefs.get(aliased)!;
            ctx.addTop(`typedef struct { bool has_value; ${optInner} value; } ${aliased};`);
            ctx.addTop('');
          }
        }
        return aliased;
      }

      // Generic class with typeArgs → trigger monomorphization
      if (typeArgs?.length > 0 && ctx._genericClasses?.has(name)) {
        return ctx.ensureMonoClass(name, typeArgs);
      }

      // User-defined type — use C name if registered with a module prefix
      const _cls = ctx.classes.get(name);
      if (_cls?._isPool) {
        ctx._ensurePoolAlloc(name);
        // #399 stage 1: pool reference is a plain P* (NULL-or-owns), same
        // shape as @heap pointers; alloc/drop distinguish via the class registry
        return _cls._poolPtrType!;
      }
      if (_cls?._isHeap) {
        return `${_cls?._cname ?? name} *`;
      }
      if (!_cls) {
        // #397: class declared LATER in the source — the Phase A registry has
        // not reached it yet, but the #359 pre-scan knows its @heap status
        // and cname. Without this an array field (kids: Item[]) resolves its
        // element to the value form and the Array_Item typedef bakes `Item
        // *data` while every later macro/read assumes the #361 pointer pair.
        const _pre = ctx._userClassPre?.get(name);
        if (_pre?.isHeap) return `${_pre.cname} *`;
      }
      return _cls?._cname ?? name;
    }

    if (typeNode.kind === 'TypePointer') {
      const pointee = ctx.resolveType(typeNode.pointee);
      return `${pointee} *`;
    }

    if (typeNode.kind === 'TypeArray') {
      // #466: no special case for TypeFunc elements — a closure array
      // resolves to the managed `Array_tsc_closure` struct like every other
      // element type (the `Array<() => T>` TypeRef spelling already did).
      // The old bare `tsc_closure` return was a leftover of the removed
      // native-C-array era: the vardecl _fnElem branch emits the struct and
      // defines the symbol with ctype `Array_tsc_closure`, so local decisions
      // keyed on resolveType (the const-qualifier suppression, fn params,
      // fields, return types) saw a type-confused single-closure ctype —
      // a `const` decl promoted to `static const` landed in rodata and the
      // first push segfaulted; a `(() => i32)[]` param received the whole
      // Array struct typed as one closure.
      const et = ctx.resolveType(typeNode.element);
      // #361: @heap class elements name the bare class (Array_Node), not the
      // pointer-mangled ident (Array_Node__) — macros match the C pair
      // (`Node *` elements, `tsc_array_*_Node` names).
      const arrName = `Array_${ctx._arrayElemIdent(et)}`;
      ctx._ensureArrayStruct(arrName, et);
      return arrName;
    }

    if (typeNode.kind === 'TypeFixedArray') {
      return ctx.resolveType(typeNode.element);
    }

    if (typeNode.kind === 'TypeObject') {
      // Inline struct type — return 'struct { ... }' (anonymous)
      const fields = typeNode.fields.map((f: ObjectField) => {
        const ct = ctx.resolveType(f.typeAnn);
        return `${ct} ${f.name}`;
      }).join('; ');
      return `struct { ${fields}; }`;
    }

    if (typeNode.kind === 'TypeTuple') {
      return ctx.resolveTupleType(typeNode);
    }

    // Boolean literal in type position: only meaningful as the full union true | false
    if (typeNode.kind === 'TypeLiteral' && typeNode.litKind === 'boolean') {
      throw ctx.errorCode('E109', null, { detail: 'boolean literal union must include both true and false' });
    }

    // Numeric literal in type position: member-set tracking (E114) requires a named alias
    if (typeNode.kind === 'TypeLiteral' && typeNode.litKind === 'number') {
      throw ctx.errorCode('E109', null, { detail: 'numeric literal union must be declared as a named type alias: type Num = 1 | 2 (or type Num: u8 = 1 | 2)' });
    }

    if (typeNode.kind === 'TypeUnion') {
      // T | null → opt_T
      const allLeaves = ctx.flattenUnion(typeNode);
      const nonNull = allLeaves.filter((t: TypeAnn) => !(t.kind === 'TypeRef' && (t.name === 'null' || t.name === 'undefined'))
                                          && !(t.kind === 'TypeLiteral' && t.value === 'null'));
      const hasNull = allLeaves.length !== nonNull.length;
      if (hasNull && nonNull.length === 1) {
        const inner = ctx.resolveType(nonNull[0]);
        if (inner === 'void *') throw ctx.errorCode('E120', null, { detail: 'any is already nullable, "any | null" is redundant' });
        // Pointer types are already nullable (NULL) — no opt_ wrapper needed
        if (inner.endsWith(' *') || inner.endsWith('*')) return inner;
        // Pool ref types are already nullable (has_value) — no double-wrap
        if (inner.startsWith('opt_ref_')) return inner;
        const optName = `opt_${ctx.cTypeToIdent(inner)}`;
        // Store for deferred emission

        ctx._pendingOptTypedefs.set(optName, inner);
        // Emit struct typedef if not already done

        if (!ctx._emittedOptStructs.has(optName)) {
          ctx._emittedOptStructs.add(optName);
          ctx.addTop(`typedef struct { bool has_value; ${inner} value; } ${optName};`);
        }
        return optName;
      }
      // Boolean literal union: true | false [ | null] collapses to bool / opt_bool (as TS reduces it)
      const boolLits = nonNull.filter((t: TypeAnn) => t.kind === 'TypeLiteral' && t.litKind === 'boolean');
      if (boolLits.length > 0) {
        if (boolLits.length !== nonNull.length) {
          throw ctx.errorCode('E109', null, { detail: 'boolean literal union cannot be mixed with other types' });
        }
        const vals = new Set(boolLits.map((t) => (t as { value: string }).value));
        if (!(vals.has('true') && vals.has('false'))) {
          throw ctx.errorCode('E109', null, { detail: 'boolean literal union must include both true and false' });
        }
        if (!hasNull) return 'bool';
        const optName = 'opt_bool';
        ctx._pendingOptTypedefs.set(optName, 'bool');
        if (!ctx._emittedOptStructs.has(optName)) {
          ctx._emittedOptStructs.add(optName);
          ctx.addTop(`typedef struct { bool has_value; bool value; } ${optName};`);
        }
        return optName;
      }
      // Numeric literal union: only via a named alias — inline unions have no
      // member-set tracking, so an out-of-set value would silently pass
      const numLits = nonNull.filter((t: TypeAnn) => t.kind === 'TypeLiteral' && t.litKind === 'number');
      if (numLits.length > 0) {
        if (numLits.length !== nonNull.length) {
          throw ctx.errorCode('E109', null, { detail: 'numeric literal union cannot be mixed with other types (including null)' });
        }
        throw ctx.errorCode('E109', null, { detail: 'numeric literal union must be declared as a named type alias: type Num = 1 | 2 (or type Num: u8 = 1 | 2)' });
      }
      // String literal union: same named-alias rule as numeric — inline unions
      // have no member-set tracking, so an out-of-set value would silently pass
      const strLits = nonNull.filter((t: TypeAnn) => t.kind === 'TypeLiteral' && t.litKind === 'string');
      if (strLits.length > 0) {
        if (strLits.length !== nonNull.length) {
          throw ctx.errorCode('E109', null, { detail: 'string literal union cannot be mixed with other types' });
        }
        throw ctx.errorCode('E109', null, { detail: 'string literal union must be declared as a named type alias: type Dir = "north" | "south" (add | null for a nullable one)' });
      }
      return 'void *';
    }

    if (typeNode.kind === 'TypeFunc') {
      return 'tsc_closure';
    }

    return 'void';
}

  // Build tuple struct name and emit typedef if needed
export function resolveTupleType(ctx: CodeGenContext, typeNode: TypeTuple, namedAs: string | null = null): string {
    const elements = typeNode.elements as unknown as RtTupleEl[];
    const readonly = (typeNode as { readonly?: boolean }).readonly;

    // Build struct fields
    const fields: TupleField[] = [];
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.rest) {
        // Rest element: ...T[] → T *_tail; int32_t _tail_len
        const et = ctx.resolveType((el.typeAnn as { element?: TypeAnn }).element ?? el.typeAnn);
        fields.push({ name: `_tail`, ctype: `${et} *`, const: false, rest: true, elemType: et });
        fields.push({ name: `_tail_len`, ctype: `int32_t`, const: false, tailLen: true });
      } else {
        let ct = ctx.resolveType(el.typeAnn);
        if (el.optional) {
          // Wrap in opt_T
          const optName = `opt_${ctx.cTypeToIdent(ct)}`;

          if (!ctx._emittedOptStructs.has(optName)) {
            ctx._emittedOptStructs.add(optName);
            ctx.addTop(`typedef struct { bool has_value; ${ct} value; } ${optName};`);
          }
          ct = optName;
        }
        fields.push({ name: `_${i}`, label: el.label, ctype: ct, const: readonly });
      }
    }

    // Build struct name
    let structName;
    if (namedAs) {
      structName = namedAs;
    } else {
      const elNames = elements
        .filter((e: RtTupleEl) => !e.rest)
        .map((e: RtTupleEl) => ctx.cTypeToIdent(ctx.resolveType(e.typeAnn)));
      const prefix = readonly ? 'readonly_tuple' : 'tuple';
      structName = `${prefix}_${elNames.join('_')}`;
    }

    // Emit typedef if not already done

    if (!ctx._emittedTuples.has(structName)) {
      ctx._emittedTuples.add(structName);
      ctx.classes.set(structName, { isTuple: true, fields: fields as unknown as ClassMetaField[], readonly: !!readonly });
      const fieldDecls = fields.map((f: TupleField) => {
        const ct = f.ctype.endsWith(' *') ? f.ctype.trimEnd() : f.ctype;
        return `${f.const ? 'const ' : ''}${ct}${ct.endsWith('*') ? '' : ' '}${f.name};`;
      }).join(' ');
      ctx.addTop(`typedef struct { ${fieldDecls} } ${structName};`);
    }

    return structName;
}

  // Generate a full C declarator: handles function pointer types correctly
  // e.g. typeDecl({kind:'TypeFunc', params:[i32], ret:i32}, 'f') → 'int32_t (*f)(int32_t)'
export function typeDecl(ctx: CodeGenContext, typeNode: TypeAnn | null | undefined, name: string | null): string {
    if (!typeNode) return `void *${name ? ' ' + name : ''}`;
    if (typeNode.kind === 'TypeFunc') {
      return `tsc_closure${name ? ' ' + name : ''}`;
    }
    if (typeNode.kind === 'TypeArray' && typeNode.element?.kind === 'TypeFunc') {
      return `tsc_closure${name ? ' ' + name : ''}[]`;
    }
    return `${ctx.resolveType(typeNode)}${name ? ' ' + name : ''}`;
}

  // ----------------------------------------------------------------
  // Type inference from expression
  // ----------------------------------------------------------------
