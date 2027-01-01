// TSClang Type System — type resolution helpers for codegen

import type { TypeAnn, Param, Literal } from '@tsclang/ast';

// Primitive type mapping: TSClang → C
export const PRIMITIVE_MAP: Record<string, string> = {
  i8:    'int8_t',
  i16:   'int16_t',
  i32:   'int32_t',
  i64:   'int64_t',
  u8:    'uint8_t',
  u16:   'uint16_t',
  u32:   'uint32_t',
  u64:   'uint64_t',
  f32:   'float',
  f64:   'double',
  d8:    'd8_t',
  d16:   'd16_t',
  d32:   'd32_t',
  d64:   'd64_t',
  boolean: 'bool',
  usize: 'size_t',
  isize: 'ptrdiff_t',
  char:  'char',
  string: 'String',
  void:  'void',
  never: 'void',
  any:     'void *',
  unknown: 'tsc_unknown',
};

export function isPrimitive(name: string): boolean { return name in PRIMITIVE_MAP; }
export function toCType(name: string): string { return PRIMITIVE_MAP[name] ?? name; }

// printf format for a C type
export function fmtSpec(ctype: string): string {
  const m: Record<string, string> = {
    'int8_t':   '%d', 'int16_t': '%d', 'int32_t': '%d',
    'int64_t':  '%lld',
    'uint8_t':  '%u', 'uint16_t': '%u', 'uint32_t': '%u',
    'uint64_t': '%llu',
    'float':    '%g', 'double': '%g',
    'd8_t': '%s', 'd16_t': '%s', 'd32_t': '%s', 'd64_t': '%s',
    'bool':     '%s',   // special: ternary
    'String':   '%s',   // special: .data
    'char':     '%c',
    'size_t':   '%zu',
    'ptrdiff_t':'%zd',
  };
  return m[ctype] ?? '%d';
}

// Mangle a type for use in C function/struct names
export function mangleType(typeNode: TypeAnn | null | undefined, defaultNumber: string = 'f64'): string {
  if (!typeNode) return '';
  if (typeNode.kind === 'TypeRef') {
    const { name, typeArgs } = typeNode;
    if (name === 'Ref')    return 'ref_' + mangleType(typeArgs[0], defaultNumber);
    if (name === 'Mut')    return 'mut_' + mangleType(typeArgs[0], defaultNumber);
    if (name === 'Arc') return 'arc_' + mangleType(typeArgs[0], defaultNumber);
    if (name === 'Weak')   return 'weak_' + mangleType(typeArgs[0], defaultNumber);
    if (typeArgs.length === 0) {
      if (name === 'number') return defaultNumber;
      if (name === 'boolean') return 'bool';
      return PRIMITIVE_MAP[name] ? name : name;
    }
    return name + '_' + typeArgs.map((t: TypeAnn) => mangleType(t, defaultNumber)).join('_');
  }
  if (typeNode.kind === 'TypeArray')  return 'Array_' + mangleType(typeNode.element, defaultNumber);
  if (typeNode.kind === 'TypeUnion') {
    const types = typeNode.types;
    const nullIdx = types.findIndex((t: TypeAnn) => t.kind === 'TypeRef' && t.name === 'null');
    if (nullIdx >= 0 && types.length === 2) {
      const inner = types[1 - nullIdx];
      return 'opt_' + mangleType(inner, defaultNumber);
    }
    return types.map((t: TypeAnn) => mangleType(t, defaultNumber)).join('_or_');
  }
  if (typeNode.kind === 'TypeFunc') {
    const parts = typeNode.params.map((t: TypeAnn) => mangleType(t, defaultNumber));
    parts.push(mangleType(typeNode.ret, defaultNumber));
    return 'fn_' + parts.join('_');
  }
  return 'unknown';
}

// Mangle param types for function name suffix: foo(a: i32, b: f64) → foo_i32_f64
export function mangleParams(params: Param[], defaultNumber: string = 'f64'): string {
  const parts: string[] = [];
  for (const p of params) {
    if (p.rest) continue;
    if (p.destructArr) continue;
    if (p.typeAnn?.kind === 'TypeRef' && p.typeAnn.name === 'any') continue;
    if (p.typeAnn) parts.push(mangleType(p.typeAnn, defaultNumber));
  }
  return parts.length ? '_' + parts.join('_') : '';
}

// Infer C type from a literal node
export function inferLiteralCType(node: Literal, defaultNumber: string = 'f64'): string {
  if (node.litType === 'string')  return 'String';
  if (node.litType === 'char')    return 'String';
  if (node.litType === 'bool')    return 'bool';
  if (node.litType === 'null')    return 'void *';
  // BigInt n-literals infer to the narrowest 64-bit type that holds them
  // (matching TS); overflow past u64 is rejected later by the E101 range check.
  if (node.litType === 'bigint') {
    const v = BigInt(node.value);
    return v > 9223372036854775807n || v < -9223372036854775808n ? 'uint64_t' : 'int64_t';
  }
  // #314: float text (not hex, contains '.' or e/E) at an integer default
  // infers as f64 — TS parity: `const a = 1.5` is a float value regardless of
  // the project's default integer type. Float/decimal defaults (f32, f64,
  // d8..d64) keep their own type as before.
  const _defaultC = PRIMITIVE_MAP[defaultNumber] || 'double';
  if (!['double', 'float', 'd8_t', 'd16_t', 'd32_t', 'd64_t'].includes(_defaultC)) {
    const v = String(node.value).replace(/_/g, '');
    if (!/^0[xX]/.test(v) && (v.includes('.') || /[eE]/.test(v))) return 'double';
  }
  return _defaultC;
}
