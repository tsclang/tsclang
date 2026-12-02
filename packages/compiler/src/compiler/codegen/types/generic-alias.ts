// Generic type aliases: type Nullable<T> = T | null
//
// Declaration is stored unresolved; every use with type arguments substitutes
// the parameters into the body AST (AST → AST) and resolves the instantiated
// body through the normal resolveType pipeline. A body that resolves to an
// existing C type (Nullable<i32> → opt_i32, Id<T> → uint8_t) is transparent;
// a body that would mint a new named type goes through the same path as a
// hand-written alias. Instances are cached per (alias, resolved arg C types).
import type { CodeGenContext } from '../../codegen.js';
import type { TypeAnn, TypeRef, TypeTuple } from '@tsclang/ast';
import { emitGenericStructInstance } from '../top-level/types-alias.js';
import { detectDiscriminatedUnion, emitDiscriminatedUnion } from './discriminated-union.js';

export interface GenericAliasInfo {
  name: string;   // alias name as written in TSC
  cname: string;  // module-prefixed C name (instance names are built on it)
  params: string[]; // type parameter names (T, E, ...)
  body: TypeAnn;  // alias body, unresolved, with TypeRef parameters inside
}

// Unwrap transparent generic aliases down to the root TypeRef:
// ReaderOf<Node> (type ReaderOf<T> = Ref<T>) → Ref<Node>.
// Bodies that do not resolve to a TypeRef (structs, unions) are left as the
// original annotation — those are value types, not borrow wrappers, and the
// name-based wrapper checks must not fire for them.
export function unwrapGenericAlias(ctx: CodeGenContext, t: TypeAnn | null | undefined): TypeAnn | null | undefined {
  if (!t || t.kind !== 'TypeRef') return t;
  let cur: TypeAnn = t;
  let guard = 0;
  while (cur.kind === 'TypeRef' && ctx._genericAliases.has(cur.name) && (cur as TypeRef).typeArgs?.length && guard++ < 16) {
    const ref = cur as TypeRef;
    const info = ctx._genericAliases.get(ref.name)!;
    if (ref.typeArgs.length !== info.params.length) return cur; // arity error surfaces in resolveType
    const b = new Map<string, TypeAnn>();
    info.params.forEach((p, i) => b.set(p, ref.typeArgs[i]));
    const next = substituteTypeParams(info.body, b);
    if (next.kind !== 'TypeRef') return t; // struct/union body — keep the alias reference
    cur = next;
  }
  return cur;
}

// Substitute type parameters with concrete type arguments in a type AST.
// Shared sub-trees are reused as-is: TypeAnn nodes are treated as immutable
// downstream (resolveType only reads them).
export function substituteTypeParams(t: TypeAnn, bindings: Map<string, TypeAnn>): TypeAnn {
  if (!t) return t;
  switch (t.kind) {
    case 'TypeRef': {
      const ref = t as TypeRef;
      if (bindings.has(ref.name)) return bindings.get(ref.name)!;
      if (ref.typeArgs?.length) {
        return { ...ref, typeArgs: ref.typeArgs.map(a => substituteTypeParams(a, bindings)) };
      }
      return t;
    }
    case 'TypeUnion':
      return { ...t, types: t.types.map(x => substituteTypeParams(x, bindings)) };
    case 'TypeObject':
      return { ...t, fields: t.fields.map(f => ({ ...f, typeAnn: substituteTypeParams(f.typeAnn, bindings) })) };
    case 'TypeArray':
      return { ...t, element: substituteTypeParams(t.element, bindings) };
    case 'TypeFixedArray':
      return { ...t, element: substituteTypeParams(t.element, bindings) };
    case 'TypeTuple':
      // Parser emits elements with `typeAnn` (runtime shape; the ast.ts
      // declaration says `type` but parser is the source of truth here).
      return { ...t, elements: t.elements.map(e => ({ ...e, typeAnn: substituteTypeParams((e as unknown as { typeAnn: TypeAnn }).typeAnn, bindings) })) };
    case 'TypePointer':
      return { ...t, pointee: substituteTypeParams(t.pointee, bindings) };
    case 'TypeFunc':
      return {
        ...t,
        params: t.params.map(p => substituteTypeParams(p, bindings)),
        ret: substituteTypeParams(t.ret, bindings),
      };
    case 'TypeKeyOf':
      return { ...t, target: substituteTypeParams(t.target, bindings) as TypeRef };
    default:
      return t; // TypeLiteral, TypeTypeof — no nested types
  }
}

// Resolve a use of a generic type alias (Nullable<i32> → opt_i32).
// Throws on missing/extra type arguments and on unguarded recursion.
export function monoGenericAlias(
  ctx: CodeGenContext,
  node: TypeAnn,
  name: string,
  typeArgs: TypeAnn[]
): string {
  const info = ctx._genericAliases.get(name)!;
  if (typeArgs.length === 0) {
    throw ctx.errorCode('E120', node, {
      detail: `type alias "${name}" requires ${info.params.length} type argument(s): ${name}<${info.params.join(', ')}>`,
    });
  }
  if (typeArgs.length !== info.params.length) {
    throw ctx.errorCode('E120', node, {
      detail: `type alias "${name}" expects ${info.params.length} type argument(s), got ${typeArgs.length}`,
    });
  }

  // Cache key by resolved C types of the arguments (i32 vs u8 vs Foo*)
  const argCts = typeArgs.map(a => ctx.resolveType(a));
  const key = `${name}<${argCts.join(',')}>`;
  const cached = ctx._genericAliasInstances.get(key);
  if (cached) return cached;
  if (ctx._genericAliasInFlight.has(key)) {
    throw ctx.errorCode('E107', node, { name });
  }
  ctx._genericAliasInFlight.add(key);
  const bindings = new Map<string, TypeAnn>();
  info.params.forEach((p, i) => bindings.set(p, typeArgs[i]));
  const body = substituteTypeParams(info.body, bindings);

  // Struct/tuple/discriminated-union body → named instance
  // (Pair<i32, string> → Pair_i32_string, Res<i32, string> → Res_i32_string),
  // emitted like a hand-written alias. The cache is filled BEFORE field
  // resolution so a recursive reference (Tree<T> with Tree<T>[] kids) picks
  // up the instance name; _emitStructType forward-declares such self-refs.
  const disc = body.kind === 'TypeUnion' ? detectDiscriminatedUnion(ctx, body) : null;
  if (body.kind === 'TypeObject' || body.kind === 'TypeTuple' || disc) {
    const instName = `${info.cname}_${argCts.map(ct => ctx.cTypeToIdent(ct)).join('_')}`;
    ctx._genericAliasInFlight.delete(key);
    ctx._genericAliasInstances.set(key, instName);
    if (disc) {
      emitDiscriminatedUnion(ctx, instName, instName, disc);
    } else if (body.kind === 'TypeObject') {
      emitGenericStructInstance(ctx, instName, body, info.name);
    } else {
      ctx.resolveTupleType(body as TypeTuple, instName);
    }
    return instName;
  }

  try {
    const cType = ctx.resolveType(body);
    ctx._genericAliasInstances.set(key, cType);
    return cType;
  } finally {
    ctx._genericAliasInFlight.delete(key);
  }
}
