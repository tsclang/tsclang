// Generic type aliases: type Nullable<T> = T | null
//
// Declaration is stored unresolved; every use with type arguments substitutes
// the parameters into the body AST (AST → AST) and resolves the instantiated
// body through the normal resolveType pipeline. A body that resolves to an
// existing C type (Nullable<i32> → opt_i32, Id<T> → uint8_t) is transparent;
// a body that would mint a new named type goes through the same path as a
// hand-written alias. Instances are cached per (alias, resolved arg C types).
import type { CodeGenContext } from '../../codegen.js';
import type { TypeAnn, TypeRef } from '@tsclang/ast';

export interface GenericAliasInfo {
  name: string;   // alias name as written in TSC
  params: string[]; // type parameter names (T, E, ...)
  body: TypeAnn;  // alias body, unresolved, with TypeRef parameters inside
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
      return { ...t, elements: t.elements.map(e => ({ ...e, type: substituteTypeParams(e.type, bindings) })) };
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
  try {
    const bindings = new Map<string, TypeAnn>();
    info.params.forEach((p, i) => bindings.set(p, typeArgs[i]));
    const cType = ctx.resolveType(substituteTypeParams(info.body, bindings));
    ctx._genericAliasInstances.set(key, cType);
    return cType;
  } finally {
    ctx._genericAliasInFlight.delete(key);
  }
}
