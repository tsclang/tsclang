// Discriminated unions: type Res = { ok: true; value: T } | { ok: false; error: E }
//
// A union of object types sharing one literal tag field compiles to a tagged
// struct exactly like the built-in Result_T_E: the tag field (bool for
// true/false literals, a <name>_tag enum for string literals) followed by an
// anonymous union of the payload fields of all variants. Field access sees the
// union of all variants' fields (a C union provides exactly that).
import type { CodeGenContext } from '../../codegen.js';
import type { TypeAnn, TypeObject, TypeLiteral, ObjectField } from '@tsclang/ast';

export interface DiscriminantInfo {
  tagField: string; // shared field name
  tagKind: 'bool' | 'string'; // literal kind of the tag values
  variants: { tagValue: string; object: TypeObject }[]; // declaration order
}

// Is this union discriminated? Every leaf must be a TypeObject; the leaves
// must share a field whose type is a single-kind literal (bool or string) in
// every leaf, with pairwise distinct values. Returns the first such field.
export function detectDiscriminatedUnion(ctx: CodeGenContext, typeAnn: TypeAnn | null | undefined): DiscriminantInfo | null {
  if (!typeAnn || typeAnn.kind !== 'TypeUnion') return null;
  const leaves = ctx.flattenUnion(typeAnn);
  if (leaves.length < 2) return null;
  if (!leaves.every((t: TypeAnn) => t.kind === 'TypeObject')) return null;
  const objects = leaves as TypeObject[];
  // Field names present in every leaf, in the first leaf's order
  const shared = objects[0].fields
    .map((f: ObjectField) => f.name)
    .filter((nm: string) => objects.every((o: TypeObject) => o.fields.some((f: ObjectField) => f.name === nm)));
  for (const cand of shared) {
    const tagAnns = objects.map((o: TypeObject) => o.fields.find((f: ObjectField) => f.name === cand)!.typeAnn);
    if (!tagAnns.every((a: TypeAnn | undefined) => a?.kind === 'TypeLiteral')) continue;
    const lits = tagAnns as TypeLiteral[];
    const kinds = new Set(lits.map((l: TypeLiteral) => l.litKind));
    if (kinds.size !== 1) continue;
    const kind = lits[0].litKind;
    if (kind !== 'boolean' && kind !== 'string') continue;
    const values = lits.map((l: TypeLiteral) => String(l.value));
    if (new Set(values).size !== values.length) continue;
    return {
      tagField: cand,
      tagKind: kind === 'boolean' ? 'bool' : 'string',
      variants: objects.map((o: TypeObject, i: number) => ({ tagValue: values[i], object: o })),
    };
  }
  return null;
}

// Emit the tagged struct and register the class. `name` is the registry key
// (TSC alias name for a plain alias, the instance name for a generic one),
// `cname` the C identifier. Callers register instances before emitting fields
// when recursion is possible (generic aliases do; plain aliases cannot be
// recursive through a union body usefully).
export function emitDiscriminatedUnion(ctx: CodeGenContext, name: string, cname: string, info: DiscriminantInfo): void {
  for (const v of info.variants) {
    if (v.object.fields.some((f: ObjectField) => f.isMethod)) {
      throw ctx.errorCode('E414', null, { detail: '"type" alias cannot contain methods; use "interface" instead' });
    }
  }

  // Tag carrier: bool literal pair, or a <cname>_tag enum with one value per
  // variant (enum constants are named <cname>_<value>, like string literal
  // unions, so `s.kind == "circle"` maps onto Shape_circle).
  let tagCType: string;
  let tagFieldAnn: TypeAnn;
  if (info.tagKind === 'bool') {
    tagCType = 'bool';
    tagFieldAnn = { kind: 'TypeRef', name: 'boolean', typeArgs: [] } as TypeAnn;
  } else {
    const tagEnum = `${cname}_tag`;
    const enumVals = info.variants.map((v) => `${cname}_${v.tagValue}`).join(', ');
    ctx.addTop(`typedef enum { ${enumVals} } ${tagEnum};`);
    // String view of the tag (console.log(s.kind), s.kind.toString()): same
    // values[] side table plain string literal unions emit.
    const strVals = info.variants.map((v) => `"${v.tagValue}"`).join(', ');
    ctx.addTop(`static const char *${tagEnum}_values[] = { ${strVals} };`);
    ctx.classes.set(tagEnum, {
      isEnum: true,
      _cname: tagEnum,
      isStringLiteralUnion: true,
      enumConstPrefix: cname,
      members: info.variants.map((v) => v.tagValue),
    });
    tagCType = tagEnum;
    tagFieldAnn = { kind: 'TypeRef', name: tagEnum, typeArgs: [] } as TypeAnn;
  }

  // Payload slots: every variant field except the tag, one C union slot per
  // name. The same payload name in several variants must keep one C type.
  const payloadSlots = new Map<string, { ct: string; field: ObjectField }>();
  for (const v of info.variants) {
    for (const f of v.object.fields) {
      if (f.name === info.tagField) continue;
      const ct = ctx.resolveType(f.typeAnn);
      const prev = payloadSlots.get(f.name);
      if (prev && prev.ct !== ct) {
        throw ctx.errorCode('E109', null, {
          detail: `field "${f.name}" has different types in variants of ${cname} (${ctx.ctypeToTsName(prev.ct)} vs ${ctx.ctypeToTsName(ct)}); a payload field shared by variants must have one type`,
        });
      }
      payloadSlots.set(f.name, { ct, field: f });
    }
  }

  const unionParts = [...payloadSlots.values()].map((p) => `${p.ct} ${p.field.name};`);
  ctx.addTop(`typedef struct { ${tagCType} ${info.tagField}; union { ${unionParts.join(' ')} }; } ${cname};`);
  ctx.addTop('');

  // fields drive Member inference and ObjLit field types: tag first, then the
  // payload slots (each keeps the typeAnn of its first variant occurrence)
  const fields: ObjectField[] = [
    { name: info.tagField, typeAnn: tagFieldAnn, optional: false } as ObjectField,
    ...[...payloadSlots.values()].map((p) => p.field),
  ];
  const tagVariantFields: Record<string, string[]> = {};
  for (const v of info.variants) {
    tagVariantFields[v.tagValue] = v.object.fields
      .filter((f: ObjectField) => f.name !== info.tagField)
      .map((f: ObjectField) => f.name);
  }
  ctx.classes.set(name, {
    isStruct: true,
    _cname: cname,
    fields,
    isDiscriminatedUnion: true,
    tagField: info.tagField,
    tagKind: info.tagKind,
    tagMembers: info.variants.map((v) => v.tagValue),
    tagVariantFields,
  });
}
