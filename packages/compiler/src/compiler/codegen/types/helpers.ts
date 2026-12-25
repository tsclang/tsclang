import type { CodeGenContext } from '../../codegen.js';
// helpers.ts
import { TSC_DEFINES } from '@tsclang/shared';
import type { Expression, TypeAnn } from '@tsclang/ast';

const _RUNTIME_ET = new Set(['i32', 'f64', 'string']);
const _RUNTIME_MAP = new Set(['i32_i32', 'i32_f64', 'f64_f64', 'string_string']);
const _RUNTIME_FLATMAP = new Set(['i32_i32', 'f64_f64', 'string_string']);
const _RUNTIME_REDUCE = new Set(['i32_i32', 'i32_f64', 'i32_string', 'f64_string', 'string_string']);
const _RUNTIME_REDUCE_R = new Set(['i32_i32', 'i32_f64']);
const _RUNTIME_FLAT = new Set(['i32', 'f64', 'string', 'Array_i32']);

export interface NumInfo { bits: number; signed: boolean; kind: string; mantissa?: number; scale?: number; decimals?: number }

export function _cTypeBytes(ctx: CodeGenContext, ct: string) {
    const m: Record<string, number> = { 'uint8_t':1,'int8_t':1,'uint16_t':2,'int16_t':2,'uint32_t':4,'int32_t':4,'uint64_t':8,'int64_t':8,'float':4,'double':8,'bool':1,'char':1,'d8_t':1,'d16_t':2,'d32_t':4,'d64_t':8 };
    if (ct === 'size_t') return ctx._ptrBytes();
    return m[ct] ?? 4;
}

export function _stackSizeOf(ctx: CodeGenContext, ct: string): number {
    if (!ct || ct === 'void') return 0;
    if (ct.endsWith(' *')) return ctx._ptrBytes();
    if (ct.startsWith('opt_ref_')) return ctx._ptrBytes() * 2;
    if (ct.startsWith('opt_')) {
      const inner = ct.slice(4);
      return ctx._stackSizeOf(inner) + 4;
    }
    if (ct.startsWith('tuple_')) {
      const def = ctx.classes.get(ct);
      if (def?.fields) return def.fields.reduce((s: number, f: { typeAnn?: TypeAnn | null }) => s + ctx._stackSizeOf(ctx.resolveType(f.typeAnn)), 0);
      return 4;
    }
    const cls = ctx.classes.get(ct);
    if (cls?.isStruct && cls.fields) {
        // #359 item 1: nullable user-class fields are pointer-shaped (X*) —
        // pointer size, not an opt_ value struct
        return cls.fields.reduce((s: number, f: { typeAnn?: TypeAnn | null }) => s + ctx._stackSizeOf(cls._userClass ? ctx._fieldTypeCType(f) : ctx.resolveType(f.typeAnn)), 0);
    }
    if (cls?.isTuple && cls.fields) {
      return cls.fields.reduce((s: number, f: { typeAnn?: TypeAnn | null }) => s + ctx._stackSizeOf(ctx.resolveType(f.typeAnn)), 0);
    }
    if (ct.startsWith('Array_') || ct.startsWith('TscMap_') || ct.startsWith('Map_') || ct.startsWith('Set_') || ct.startsWith('TscSet_')) {
      return ctx._ptrBytes();
    }
    return ctx._cTypeBytes(ct);
}

export function cTypeToIdent(ctx: CodeGenContext, ctype: string) {
    // Map C type to a valid identifier suffix
    const m: Record<string, string> = {
      'int8_t': 'i8', 'int16_t': 'i16', 'int32_t': 'i32', 'int64_t': 'i64',
      'uint8_t': 'u8', 'uint16_t': 'u16', 'uint32_t': 'u32', 'uint64_t': 'u64',
      'float': 'f32', 'double': 'f64',
      'd8_t': 'd8', 'd16_t': 'd16', 'd32_t': 'd32', 'd64_t': 'd64',
      'bool': 'bool', 'String': 'string', 'size_t': 'usize', 'void': 'void',
      'char': 'char',
    };
    if (ctype.startsWith('tuple_')) return 'tuple';
    return m[ctype] ?? ctype.replace(/[^a-zA-Z0-9]/g, '_');
}

/* Channel element types already instantiated in runtime.h (TSC_CHANNEL_DEF +
 * try_receive statement-expression macros). Any other element type gets its
 * TSC_CHANNEL_DEF and try_receive function emitted lazily by codegen.
 * KeyEvent is canonical there too (#330): the event channel underpins
 * EventReader on every target, so codegen must not duplicate its DEF. */
export const RUNTIME_CHANNEL_IDENTS = new Set(['i32', 'i64', 'f64', 'bool', 'KeyEvent']);

export function ctypeToTsName(ctx: CodeGenContext, ctype: string) {
    const m: Record<string, string> = {
      'int8_t': 'i8', 'int16_t': 'i16', 'int32_t': 'i32', 'int64_t': 'i64',
      'uint8_t': 'u8', 'uint16_t': 'u16', 'uint32_t': 'u32', 'uint64_t': 'u64',
      'float': 'f32', 'double': 'f64', 'bool': 'boolean',
      'd8_t': 'd8', 'd16_t': 'd16', 'd32_t': 'd32', 'd64_t': 'd64',
      'String': 'string', 'size_t': 'usize', 'ptrdiff_t': 'isize',
    };
    return m[ctype] ?? ctype;
}

// #318: a Result<T, E> box is not a usable value. Every value-use — console
// args, binary/unary operands, template parts, truthiness — must be rejected
// with the same E415 instead of emitting broken C (struct arithmetic, a
// tsc_Result_*_to_string call that does not exist, struct in printf varargs).
export function _throwResultAsValue(
    ctx: CodeGenContext,
    node: Expression,
    sym: unknown,
): never {
    const s = sym as { _resultValueType?: string; _resultErrTypes?: string[] } | null | undefined;
    const valTs = ctx.ctypeToTsName(s?._resultValueType ?? 'int32_t');
    const errL = ((s?._resultErrTypes as string[] | undefined) ?? ['Error']).join(' | ');
    throw ctx.errorCode('E415', node, { detail: `TypeError: cannot use Result<${valTs}, ${errL}> as a value: use '?', '!', try/catch, or check '.ok' first` });
}

export function _guardResultValue(ctx: CodeGenContext, node: Expression, ctype?: string | null): void {
    if (!ctype?.startsWith('Result_')) return;
    // A bare throws-call keeps its own canonical E415 (it names the call)
    ctx._checkNoBareThrows(node);
    _throwResultAsValue(ctx, node, node.kind === 'Ident' ? ctx.lookup(node.name) : null);
}

export function _numericTypeInfo(ctx: CodeGenContext, ct: string) {
    const m: Record<string, NumInfo> = {
      'int8_t':   { bits: 8,  signed: true,  kind: 'int' },
      'int16_t':  { bits: 16, signed: true,  kind: 'int' },
      'int32_t':  { bits: 32, signed: true,  kind: 'int' },
      'int64_t':  { bits: 64, signed: true,  kind: 'int' },
      'uint8_t':  { bits: 8,  signed: false, kind: 'int' },
      'uint16_t': { bits: 16, signed: false, kind: 'int' },
      'uint32_t': { bits: 32, signed: false, kind: 'int' },
      'uint64_t': { bits: 64, signed: false, kind: 'int' },
      'float':    { bits: 32, signed: true,  kind: 'float', mantissa: 24 },
      'double':   { bits: 64, signed: true,  kind: 'float', mantissa: 53 },
      'd8_t':   { bits: 8,  signed: true,  kind: 'decimal', scale: 100,       decimals: 2 },
      'd16_t':  { bits: 16, signed: true,  kind: 'decimal', scale: 100,       decimals: 2 },
      'd32_t':  { bits: 32, signed: true,  kind: 'decimal', scale: 10000,     decimals: 4 },
      'd64_t':  { bits: 64, signed: true,  kind: 'decimal', scale: 100000000, decimals: 8 },
      'size_t':   { bits: ctx._cTypeBytes('size_t') * 8, signed: false, kind: 'int' },
    };
    if (m[ct]) return m[ct];
    // Resolve scalar aliases (type Money = d32) for decimal types
    const alias = ctx.classes.get(ct);
    if (alias?.isScalarAlias && alias.innerType && m[alias.innerType]) return m[alias.innerType];
    return null;
}

export function _isSafeWidening(ctx: CodeGenContext, src: string, dst: string) {
    if (src === dst) return true;
    if (src === 'size_t' && (dst === 'int64_t' || dst === 'uint64_t')) return true;
    const si = ctx._numericTypeInfo(src);
    const di = ctx._numericTypeInfo(dst);
    if (!si || !di) return true;
    if (si.kind === 'float' && di.kind === 'int') return false;
    if (si.kind === 'float' && di.kind === 'float') return di.bits >= si.bits;
    if (si.kind === 'int' && di.kind === 'float') return si.bits <= (di.mantissa ?? 53);
    if (si.kind === 'decimal' || di.kind === 'decimal') {
      if (si.kind === 'decimal' && di.kind === 'decimal') {
        return di.bits >= si.bits && (di.scale ?? 0) >= (si.scale ?? 0);
      }
      return false;
    }
    if (si.signed === di.signed) return di.bits >= si.bits;
    if (!si.signed && di.signed) return di.bits > si.bits;
    return false;
}

  // #397: order-independent heapiness of a class name. The Phase A registry
  // fills in declaration order, so a class declared LATER is absent while an
  // earlier class's fields/methods resolve against it — the #359 pre-scan
  // (_userClassPre, keyed by source name and cname alike) already knows every
  // top-level class's @heap status. Registered entries stay authoritative.
export function _isHeapClassName(ctx: CodeGenContext, name: string): boolean {
    const reg = ctx.classes.get(name);
    if (reg) return !!reg._isHeap;
    return !!ctx._userClassPre?.get(name)?.isHeap;
}

  // Map array element identifier back to C type (reverse of cTypeToIdent)
export function _arrIdentToCType(ctx: CodeGenContext, ident: string) {
    const m: Record<string, string> = { 'i8':'int8_t','i16':'int16_t','i32':'int32_t','i64':'int64_t',
                'u8':'uint8_t','u16':'uint16_t','u32':'uint32_t','u64':'uint64_t',
                'f32':'float','f64':'double','bool':'bool','string':'String',
                'usize':'size_t','char':'char',
                'd8':'d8_t','d16':'d16_t','d32':'d32_t','d64':'d64_t' };
    const base = m[ident] ?? ident;
    // #361: @heap class elements are pointers — `Array_Node`'s element C
    // type is `Node *`, not `Node`. Without the upgrade the ident → C-type
    // round-trip loses pointerhood and push/free macros mismatch the struct.
    // #397: _isHeapClassName also answers for classes not registered yet
    // (declared later in the source), keeping the round-trip order-safe.
    if (_isHeapClassName(ctx, base)) return `${base} *`;
    // #405: Arc<T> elements keep the pointer form in their ident — cTypeToIdent
    // renders `Node *` as `Node__` and nothing collapses it (unlike #361 @heap,
    // which names arrays by the bare class). Upgrade the round-trip back to
    // `Node *` so push/free/set_checked macros, the struct emitter and the
    // #404 interceptor agree the element is a handle. _userClassPre keeps it
    // order-safe for classes declared later in the source.
    if (base.endsWith('__')) {
        const cls = base.slice(0, -2);
        if (ctx.classes.has(cls) || ctx._userClassPre?.has(cls)) return `${cls} *`;
    }
    return base;
}

  // #361: canonical element ident for Array_ naming — @heap class elements
  // are pointers (`X *`) in C, but the array/macro names use the bare class
  // name: Array_Node, tsc_array_push_Node. Keeps the C-type → ident side of
  // the round-trip lossless on both directions.
  // #416 arc-class: an arc-marked @heap class keeps the star in the ident
  // (`Node *` → Node__, the Arc-element form): its arrays own Arc handles
  // freed by the arc release cycle, not owned allocations freed by X_free —
  // the bare name would silently pick the owning-free macros.
export function _arrayElemIdent(ctx: CodeGenContext, et: string) {
    if (et.endsWith(' *')) {
        const base = et.slice(0, -2);
        if (_isHeapClassName(ctx, base)) {
            const reg = ctx.classes.get(base);
            const pre = ctx._userClassPre?.get(base);
            const arcMarked = !!ctx._arcClasses?.get(base)?.arc && !!(reg?._isHeap || pre?.isHeap);
            if (!arcMarked) return base;
        }
    }
    return ctx.cTypeToIdent(et);
}

  // Returns map suffix if ctype is Map_* or TscMap_*, otherwise null
export function _mapSuffix(ctx: CodeGenContext, ctype: string) {
    if (!ctype) return null;
    if (ctype.startsWith('TscMap_')) return ctype.slice(7);
    if (ctype.startsWith('Map_')) return ctype.slice(4);
    return null;
}

  // #370: Arc<T> resolves to a bare `T *` C type (Ref<T>/Mut<T> emit
  // const/Mut-qualified forms, so they never match). A class pointer in a
  // Result value slot is therefore an Arc reference whose single ownership
  // moves out on extraction — the binding needs pointer member routing and
  // a tsc_arc_release cleanup. Returns the pointee class name, or null.
export function _arcValueSlotInner(ctx: CodeGenContext, valType: string | null | undefined): string | null {
    if (!valType) return null;
    const m = /^(\w+) \*$/.exec(valType);
    if (!m) return null;
    // #399 stage 1: pool refs are P* too — a BSS slot has no refcount header,
    // it is not an Arc value slot (pool-drop handles its cleanup)
    if (ctx.classes.get(m[1])?._isPool) return null;
    return ctx.classes.has(m[1]) ? m[1] : null;
}

  // #405: is this C type an Arc<T> handle form? Arc<T> resolves to a bare
  // `T *` (@heap elements are owned allocations with their own #361 macro
  // branches — arena shares the heap flag; pool refs are BSS slots without a
  // refcount header; Ref/Mut emit const/Mut-qualified forms that never match).
  // A bare `T *` alone also names nullable value-class fields (#359 pointer
  // edges — plain tsc_malloc blocks, no refcount header), so the decider is
  // the _arcClasses pre-scan mark: only a strong-Arc class carries the
  // `int32_t _refcount` prefix and the retain/release contract (Weak-only
  // classes stay out — no strong ref to move). Returns the pointee class
  // name, or null. _userClassPre keeps the answer order-safe for classes
  // declared later in the source (#397 pattern; its isHeap/isPool flags
  // exclude those forms before registration).
  // #416 arc-class: an arc-marked @heap class PASSES — it switched to the
  // arc model globally (every new arc-allocates), so its `T *` is never an
  // owned allocation and the retain/release contract applies.
export function _isArcPtrType(ctx: CodeGenContext, t: string | null | undefined): string | null {
    if (!t?.endsWith(' *')) return null;
    const base = t.slice(0, -2);
    if (!base || base.includes(' ')) return null;
    if (!ctx._arcClasses?.get(base)?.arc) return null;
    const reg = ctx.classes.get(base);
    if (reg) {
      if (!reg._userClass || reg._isPool) return null;
      if (reg._isHeap) return base; // #416 arc-class
      return base;
    }
    const pre = ctx._userClassPre?.get(base);
    if (pre && !pre.isPool) return base; // #416: pre-scan isHeap passes too
    return null;
}

  // Map suffixes runtime.h instantiates itself via TSC_MAP_DECL + get macros
const _RUNTIME_TSCMAP_SUFFIXES = new Set(['string_i32', 'string_string']);

  // Ensure TscMap_K_V is defined (idempotent). runtime.h provides string_i32
  // and string_string via TSC_MAP_DECL; every other K/V combination is emitted
  // into the generated C here (struct + create/set/has/get/get_ref/delete/free).
export function _ensureMapStruct(ctx: CodeGenContext, suffix: string) {
    if (ctx._emittedMapStructs.has(suffix)) return;
    ctx._emittedMapStructs.add(suffix);
    if (_RUNTIME_TSCMAP_SUFFIXES.has(suffix)) return;
    const us = suffix.indexOf('_');
    if (us < 0) return;
    const kIdent = suffix.slice(0, us);
    const vIdent = suffix.slice(us + 1);
    // group-by maps (array-valued) emit their own struct — _ensureGroupByMapStruct
    if (vIdent.startsWith('array_')) return;
    const kC = _arrIdentToCType(ctx, kIdent);
    const vC = _arrIdentToCType(ctx, vIdent);
    const keyEq = (a: string, b: string) => kC === 'String' ? `_tsc_str_eq(${a}, ${b})` : `${a} == ${b}`;
    const T = `TscMap_${suffix}`;
    const cap = 'TSC_MAP_CAP';
    ctx.addTop(`typedef struct { ${kC} _keys[${cap}]; ${vC} _vals[${cap}]; size_t size; } ${T};`);
    ctx.addTop(`static inline ${T} tsc_map_create_${suffix}(void) { ${T} m; m.size = 0; return m; }`);
    ctx.addTop(`static inline void tsc_map_set_${suffix}(${T} *m, ${kC} key, ${vC} val) {`);
    ctx.addTop(`    for (size_t _i = 0; _i < m->size; _i++) {`);
    ctx.addTop(`        if (${keyEq('m->_keys[_i]', 'key')}) { m->_vals[_i] = val; return; } }`);
    ctx.addTop(`    if (m->size < ${cap}) { m->_keys[m->size] = key; m->_vals[m->size] = val; m->size++; } }`);
    ctx.addTop(`static inline bool tsc_map_has_${suffix}(const ${T} *m, ${kC} key) {`);
    ctx.addTop(`    for (size_t _i = 0; _i < m->size; _i++) {`);
    ctx.addTop(`        if (${keyEq('m->_keys[_i]', 'key')}) return true; }`);
    ctx.addTop(`    return false; }`);
    ctx.addTop(`static inline void tsc_map_delete_impl_${suffix}(${T} *m, ${kC} key) {`);
    ctx.addTop(`    for (size_t _i = 0; _i < m->size; _i++) {`);
    ctx.addTop(`        if (${keyEq('m->_keys[_i]', 'key')}) {`);
    ctx.addTop(`            memmove(&m->_keys[_i], &m->_keys[_i+1], (m->size-_i-1)*sizeof(${kC}));`);
    ctx.addTop(`            memmove(&m->_vals[_i], &m->_vals[_i+1], (m->size-_i-1)*sizeof(${vC}));`);
    ctx.addTop(`            m->size--; return; } } }`);
    ctx.addTop(`static inline void tsc_map_clear_${suffix}(${T} *m) { m->size = 0; }`);
    ctx.addTop(`#define tsc_map_get_${suffix}(_m_, _key_) ({ \\`);
    ctx.addTop(`    const ${T} *_mm_ = (_m_); \\`);
    ctx.addTop(`    ${kC} _kk_ = (_key_); \\`);
    ctx.addTop(`    ${vC} _vv_ = 0; bool _ff_ = false; \\`);
    ctx.addTop(`    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \\`);
    ctx.addTop(`        if (${keyEq('_mm_->_keys[_ii_]', '_kk_')}) \\`);
    ctx.addTop(`            { _vv_ = _mm_->_vals[_ii_]; _ff_ = true; break; } \\`);
    ctx.addTop(`    } \\`);
    ctx.addTop(`    (opt_${vIdent}){ _ff_, _vv_ }; \\`);
    ctx.addTop(`})`);
    ctx.addTop(`#define tsc_map_get_ref_${suffix}(_m_, _key_) ({ \\`);
    ctx.addTop(`    const ${T} *_mm_ = (_m_); \\`);
    ctx.addTop(`    ${kC} _kk_ = (_key_); \\`);
    ctx.addTop(`    ${vC} *_vp_ = NULL; \\`);
    ctx.addTop(`    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \\`);
    ctx.addTop(`        if (${keyEq('_mm_->_keys[_ii_]', '_kk_')}) \\`);
    ctx.addTop(`            { _vp_ = (${vC} *)&_mm_->_vals[_ii_]; break; } \\`);
    ctx.addTop(`    } \\`);
    ctx.addTop(`    (opt_ref_${vIdent}){ _vp_ != NULL, _vp_ }; \\`);
    ctx.addTop(`})`);
    ctx.addTop(`#define tsc_map_delete_${suffix}(_m_, _key_) ({ \\`);
    ctx.addTop(`    ${T} *_mm_ = (_m_); \\`);
    ctx.addTop(`    ${kC} _kk_ = (_key_); \\`);
    ctx.addTop(`    bool _ff_ = false; \\`);
    ctx.addTop(`    for (size_t _ii_ = 0; _ii_ < _mm_->size; _ii_++) { \\`);
    ctx.addTop(`        if (${keyEq('_mm_->_keys[_ii_]', '_kk_')}) { \\`);
    ctx.addTop(`            _ff_ = true; \\`);
    ctx.addTop(`            memmove(&_mm_->_keys[_ii_], &_mm_->_keys[_ii_+1], (_mm_->size-_ii_-1)*sizeof(${kC})); \\`);
    ctx.addTop(`            memmove(&_mm_->_vals[_ii_], &_mm_->_vals[_ii_+1], (_mm_->size-_ii_-1)*sizeof(${vC})); \\`);
    ctx.addTop(`            _mm_->size--; break; } } \\`);
    ctx.addTop(`    _ff_; \\`);
    ctx.addTop(`})`);
    ctx.addTop(`#define tsc_map_free_${suffix}(m) ((void)(m))`);
    ctx.addTop('');
  }

  // Emit MapEntry_K_V and Array_MapEntry_K_V struct typedefs (idempotent)
export function _ensureMapEntry(ctx: CodeGenContext, suffix: string, kCType: string, vCType: string) {
    if (!ctx._emittedMapEntries.has(suffix)) {
      ctx._emittedMapEntries.add(suffix);
      const entryName = `MapEntry_${suffix}`;
      const arrName = `Array_${entryName}`;
      ctx.addTop(`typedef struct { ${kCType} key; ${vCType} value; } ${entryName};`);
      ctx.addTop(`typedef struct { ${entryName} *data; size_t length; size_t capacity; } ${arrName};`);
      ctx.addTop('');
      // Register in _emittedArrayStructs to prevent _ensureArrayStruct from re-emitting

      ctx._emittedArrayStructs.add(arrName);
    }
}

export function _ensureRefArrayStruct(ctx: CodeGenContext, arrName: string, et: string) {
    if (!ctx._emittedArrayStructs.has(arrName)) {
      ctx._emittedArrayStructs.add(arrName);
      ctx.addTop(`typedef struct { ${et} **data; size_t length; size_t capacity; } ${arrName};`);
      ctx.addTop('');
    }
}

/** #388 bug 1: structural check — does this type annotation end in the
 * class's own name through array nesting (kids: Node[], grid: Node[][]),
 * directly or through a type alias? Purely syntactic on purpose: calling
 * resolveType here would itself ensure the Array_X typedef we are trying
 * to precede with the forward declaration. */
export function _arrayElemRefersTo(ctx: CodeGenContext, t: TypeAnn | null | undefined, name: string): boolean {
    let cur: TypeAnn | null | undefined = t;
    while (cur?.kind === 'TypeArray') cur = cur.element;
    if (!cur || cur.kind !== 'TypeRef') return false;
    if (cur.name === name) return true;
    // Alias leaf: `type Kids = Node[]` resolves to "Array_Node", `type N =
    // Node` to "Node" — strip the array layers and compare the core.
    const alias = ctx._typeAliases.get(cur.name);
    if (typeof alias === 'string') {
      let s = alias;
      while (s.startsWith('Array_')) s = s.slice(6);
      if (s === name) return true;
    }
    return (cur.typeArgs ?? []).some((a) => _arrayElemRefersTo(ctx, a, name));
}

  // Emit Array_T struct typedef (idempotent)
export function _ensureArrayStruct(ctx: CodeGenContext, arrName: string, et: string) {
    if (!ctx._emittedArrayStructs.has(arrName)) {
      ctx._emittedArrayStructs.add(arrName);
      ctx.addTop(`typedef struct { ${et} *data; size_t length; size_t capacity; } ${arrName};`);
      ctx.addTop('');
      if (et === 'tsc_unknown') {
        ctx._ensureArrayFreeMacro('tsc_unknown', arrName, et);
        ctx._ensureArrayPushMacro('tsc_unknown', arrName, et);
      }
      if (et === 'tsc_closure') {
        // Closure elements are ARC-managed: free releases each env before
        // freeing the backing store.
        ctx._ensureArrayFreeMacro('tsc_closure', arrName, et);
        ctx._ensureArrayPushMacro('tsc_closure', arrName, et);
      }
      if (et.endsWith(' *')) {
        const base = et.slice(0, -2);
        if (ctx.classes.get(base)?._isHeap && !_isArcPtrType(ctx, et)) {
          // #361: @heap class elements are owned pointer allocations — the
          // free macro drops each element through X_free + tsc_free (#394).
          // Ensure the class helper exists first so the macro can route.
          ctx._ensureClassFree(base);
          ctx._ensureArrayFreeMacro(base, arrName, et);
          ctx._ensureArrayPushMacro(base, arrName, et);
        } else if (_isArcPtrType(ctx, et)) {
          // #405: Arc<T> elements are shared handles — the free macro drops
          // each through X_free + tsc_arc_release (the array's own ref), push
          // stores the handle (borrow args are retained at the call site).
          // The ident keeps the pointer form (`Node__`), so cTypeToIdent is
          // the canonical spelling here. Ensure the class helper exists first
          // so the macro can route.
          ctx._ensureClassFree(base);
          ctx._ensureArrayFreeMacro(ctx.cTypeToIdent(et), arrName, et);
          ctx._ensureArrayPushMacro(ctx.cTypeToIdent(et), arrName, et);
        }
      }
      if (et !== 'tsc_unknown' && et !== 'tsc_closure' && !ctx._isOptType(et) && ctx.classes.has(et)) {
        // #354: class-typed elements are owned by the array — the free macro
        // cascades into the class _free per element, and push retains the
        // element's owned string slots. Ensure the class helper exists first
        // so the macros can reference it.
        ctx._ensureClassFree(et);
        if (ctx.classes.get(et)?._classFreeFn) {
          ctx._ensureArrayFreeMacro(ctx.cTypeToIdent(et), arrName, et);
          ctx._ensureArrayPushMacro(ctx.cTypeToIdent(et), arrName, et);
        }
      }
      if (ctx._isOptType(et)) {
        const ident = ctx.cTypeToIdent(et);
        ctx._ensureOptArrayMacros(ident, arrName, et);
      }
    }
}

// #390: a cascade free macro referencing a class _free that is still being
// written (the class sits on _classFreeStack below the current emission) needs
// the name declared above the function being emitted right now — its
// definition will land below (mutual array cycles: A { bs: B[] } +
// B { as: A[] }: B_free's body expands the A macro and calls A_free before its
// definition). The self-referential case (the element class IS the one being
// emitted) recurses into its own body and needs nothing (#388 contract).
function _fwdDeclFreeIfPending(ctx: CodeGenContext, cls: string, efree: string) {
    if (ctx.classes.get(cls)?._classFreeFn) return; // defined above already
    if (ctx._classFreeStack[ctx._classFreeStack.length - 1] === cls) return; // self-recursion
    const key = `fwdfree_${efree}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    ctx.addTop(`static void ${efree}(${cls} *);`);
}

export function _ensureArrayFreeMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `free_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    // #390: resolve the element class's _free BEFORE choosing the macro form.
    // Registration alone is not enough: _classFreeFn is computed lazily by
    // _ensureClassFree, and this macro can be the first one to ask (the
    // array-field branch of _ensureClassFree calls here directly, bypassing
    // the ensure-first _ensureArrayStruct does) — a resourceful element class
    // registered but never ensured baked a raw macro and leaked its owned
    // strings. Ensuring here puts the element _free above whatever is being
    // emitted right now (nested-first, same as the class-fields branch).
    // Mid-emission classes (on _classFreeStack) are left to the contract below.
    const elemCls = et.endsWith(' *') ? et.slice(0, -2) : et;
    if (ctx.classes.has(elemCls) && !ctx._classFreeStack.includes(elemCls)
        && !ctx.classes.get(elemCls)!._classFreeEmitted) {
        ctx._ensureClassFree(elemCls);
    }
    if (elemIdent === 'tsc_unknown') {
      ctx.addFwd(`#define tsc_array_free_tsc_unknown(arr) do { Array_tsc_unknown *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) tsc_unknown_drop(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
    } else if (elemIdent === 'tsc_closure') {
        // #298 s3: closure arrays own their element envs — release each before
        // freeing the store (matches the inline cleanup the literal path emits).
        ctx.addFwd(`#define tsc_array_free_tsc_closure(arr) do { Array_tsc_closure *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) tsc_env_release(_a_->data[_i_].env); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
    } else if (ctx.classes.has(et) && (ctx.classes.get(et)?._classFreeFn || ctx._classFreeStack.includes(et))) {
        // #354: class-typed elements are owned by the array — each element is
        // released through its class _free (tag-aware for error subclasses)
        // before the backing store.
        // #388 bug 2: the element class may be MID-emission right now (its own
        // _ensureClassFree is on the stack — the self-referential array field
        // case: Node { tag: string; kids: Node[] }). The free function is
        // guaranteed to exist (the array field is itself a resource) and its
        // name is deterministic, so reference it before the definition —
        // macros expand at the use site, which sits below both.
        const efree = ctx.classes.get(et)!._classFreeFn ?? `${et}_free`;
        _fwdDeclFreeIfPending(ctx, et, efree);
        ctx.addFwd(`#define tsc_array_free_${elemIdent}(arr) do { ${arrName} *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) ${efree}(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
    } else if (et.endsWith(' *') && ctx.classes.get(et.slice(0, -2))?._isHeap && !_isArcPtrType(ctx, et)) {
        // #361: @heap class elements are owned pointer allocations — release
        // each through the class drop (NULL slots skipped: a moved-out
        // source or an unset entry owns nothing), then the backing store
        // (owning arrays only, capacity > 0).
        // #416 arc-class: an arc-marked @heap class skips this branch (the
        // !_isArcPtrType guard) and falls into the Arc-element release
        // branch below — its elements are shared handles, never owned
        // blocks, so tsc_free here would free a live refcounted block.
        // #394: the element drop routes through X_free — the same death-site
        // shape _heapDeathDrop emits — with the #388 mid-emission contract:
        // the element class may be on _classFreeStack right now, its _free
        // name deterministic and guaranteed (the array field is itself a
        // resource).
        // #399 stage 3 §5: an @arena element's block belongs to the bump
        // arena — X_free only, never tsc_free; a POD arena element has no
        // destructor, so the element loop body vanishes entirely.
        const base = et.slice(0, -2);
        const baseCls = ctx.classes.get(base);
        const efree = baseCls?._classFreeFn ?? (ctx._classFreeStack.includes(base) ? `${base}_free` : null);
        if (efree) _fwdDeclFreeIfPending(ctx, base, efree);
        if (baseCls?._isArena) {
            const elemRel = efree ? `if (_a_->data[_i_]) { ${efree}(_a_->data[_i_]); } ` : '';
            ctx.addFwd(`#define tsc_array_free_${elemIdent}(arr) do { ${arrName} *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { ${elemRel}} if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
        } else {
            const drop = efree ? `${efree}(_a_->data[_i_]); tsc_free(_a_->data[_i_])` : `tsc_free(_a_->data[_i_])`;
            ctx.addFwd(`#define tsc_array_free_${elemIdent}(arr) do { ${arrName} *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { ${drop}; } } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
        }
    } else if (_isArcPtrType(ctx, et)) {
        // #405: Arc<T> elements are shared handles — the array's own ref dies
        // through the pointee drop (X_free releases its owned resources) and
        // then tsc_arc_release. NULL slots skip: tsc_arc_release dereferences
        // the header. Same #388 mid-emission contract as @heap above (the
        // element _free name is deterministic; the macro expands below every
        // definition).
        const base = et.slice(0, -2);
        const baseCls = ctx.classes.get(base);
        const efree = baseCls?._classFreeFn ?? (ctx._classFreeStack.includes(base) ? `${base}_free` : null);
        if (efree) _fwdDeclFreeIfPending(ctx, base, efree);
        const drop = `if (_a_->data[_i_]) { ${efree ? `${efree}(_a_->data[_i_]); ` : ''}tsc_arc_release(_a_->data[_i_]); }`;
        ctx.addFwd(`#define tsc_array_free_${elemIdent}(arr) do { ${arrName} *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { ${drop}; } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
    } else if (et.startsWith('Array_')) {
        // #394: an array-of-arrays owns every inner array — release each
        // through the inner element free helper before the outer store
        // (recursively: the inner helper cascades into ITS elements).
        // Emitted as a static inline FUNCTION, not a macro: every free
        // macro declares its own `_a_`, and C scoping starts before the
        // initializer — a macro-in-macro call `inner(&_a_->data[_i_])`
        // would rebind `_a_` to the inner macro's fresh declaration and
        // produce mistyped C. A function call cannot be captured, so any
        // nesting depth is safe. The inner helper is ensured FIRST so it
        // is defined above this function in the fwd section.
        const innerArr = et.replace(/ \*$/, '');
        const innerElemIdent = innerArr.slice(6);
        const innerEt = ctx._arrIdentToCType(innerElemIdent);
        ctx._ensureArrayStruct(innerArr, innerEt);
        ctx._ensureArrayFreeMacro(innerElemIdent, innerArr, innerEt);
        // The inner helper may be a MACRO that calls the element class _free
        // (value-class or @heap elements). A macro-in-macro expands at its
        // use site below every definition, but THIS helper is a static inline
        // FUNCTION in the fwd section — above the class _free definition —
        // and C refuses to call an undeclared function. Forward-declare it
        // (the #388 mid-emission contract: the name is deterministic and the
        // function is guaranteed — the array field is itself a resource).
        const innerClsT = innerEt.endsWith(' *') ? innerEt.slice(0, -2) : innerEt;
        const innerFree = ctx.classes.get(innerClsT)?._classFreeFn
          ?? (ctx._classFreeStack.includes(innerClsT) ? `${innerClsT}_free` : null);
        if (innerFree && !ctx._emittedHelpers.has(`fwdfree_${innerFree}`)) {
          ctx._emittedHelpers.add(`fwdfree_${innerFree}`);
          ctx.addFwd(`static void ${innerFree}(${innerClsT} *);`);
        }
        ctx.addFwd(`static inline void tsc_array_free_${elemIdent}(${arrName} *_arr_) { if (_arr_->data) { for (size_t _i_ = 0; _i_ < _arr_->length; _i_++) tsc_array_free_${innerElemIdent}(&_arr_->data[_i_]); if (_arr_->capacity > 0) _tsc_arr_data_free(_arr_->data); } _arr_->data = NULL; _arr_->length = 0; _arr_->capacity = 0; }`);
    } else {
      ctx.addFwd(`#define tsc_array_free_${elemIdent}(arr) do { ${arrName} *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)`);
    }
}

// Element-wise content equality for value arrays (#284): Rust Vec / C++ vector
// semantics — arrays are values here, object identity does not exist. Integer
// elements compare via memcmp; float elements need an element loop (IEEE:
// -0.0 == 0.0, NaN != NaN); String elements compare via tsc_string_eq.
export function _ensureArrayEqFunction(ctx: CodeGenContext, arrName: string, et: string) {
  const elemIdent = ctx.cTypeToIdent(et);
  const key = `eq_${elemIdent}`;
  if (ctx._emittedHelpers.has(key)) return;
  ctx._emittedHelpers.add(key);
  let body;
  if (et === 'String') {
    body = `for (size_t _i_ = 0; _i_ < a.length; _i_++) { if (!tsc_string_eq(a.data[_i_], b.data[_i_])) return false; } return true;`;
  } else if (et === 'float' || et === 'double') {
    body = `for (size_t _i_ = 0; _i_ < a.length; _i_++) { if (a.data[_i_] != b.data[_i_]) return false; } return true;`;
  } else {
    body = `return memcmp(a.data, b.data, a.length * sizeof(${et})) == 0;`;
  }
  ctx.addTop(`static inline bool tsc_array_eq_${elemIdent}(${arrName} a, ${arrName} b) {`);
  ctx.addTop(`    if (a.length != b.length) return false;`);
  ctx.addTop(`    if (a.length == 0) return true;`);
  ctx.addTop(`    ${body}`);
  ctx.addTop(`}`);
  ctx.addTop('');
}

export function _ensureArrayPushMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `push_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    // Variadic value parameter: struct-valued elements (compound literals
    // contain commas) would otherwise split the macro arguments.
    // #354: pushing a class-typed element copies the struct by value — retain
    // its owned string slots so the array's copy survives the source being
    // freed (e.g. the catch-arm Result slot flush).
    const retains = ctx._classRetainCalls(et, '_v_');
    const retainC = retains.length ? ` ${retains.join(' ')}` : '';
    ctx.addFwd(`#define tsc_array_push_${elemIdent}(arr, ...) do { ${arrName} *_a_ = (arr); ${et} _v_ = (__VA_ARGS__);${retainC} if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (${et}*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(${et})); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)`);
}

export function _ensureArrayCreateMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `create_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    // i32 and f64 have hardcoded macros in runtime.h
    if (elemIdent === 'i32' || elemIdent === 'f64') return;
    ctx.addFwd(`#define tsc_array_create_${elemIdent}(cap) ({ size_t _c_ = (size_t)(cap); ${et} *_d_ = (${et}*)_tsc_arr_data_alloc(_c_ * sizeof(${et})); (${arrName}){ .data = _d_, .length = 0, .capacity = _c_ }; })`);
}

// Compile-time-known OOB read (literal index vs literal length) routes to a
// checked access that panics instead of reading garbage. runtime.h ships the
// i32/string/f64 macros; every other element type (user classes incl. error
// subclasses) gets this generated twin — without it the call site would be
// an implicit declaration (invalid C).
export function _ensureArrayGetCheckedMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `get_checked_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    if (['i32', 'string', 'f64'].includes(elemIdent)) return; // in runtime.h
    ctx.addFwd(`#define tsc_array_get_checked_${elemIdent}(arr, idx) ({ \\`);
    ctx.addFwd(`    ${arrName} _a_ = (arr); int32_t _i_ = (idx); \\`);
    ctx.addFwd(`    if (_i_ < 0 || (size_t)_i_ >= _a_.length) { \\`);
    ctx.addFwd(`        fprintf(stderr, "panic[E405]: array index %d out of bounds (length %u)\\n", _i_, (unsigned)_a_.length); exit(1); } \\`);
    ctx.addFwd(`    _a_.data[_i_]; \\`);
    ctx.addFwd(`})`);
}

// #404: checked element store — fill-forward set, the write-side twin of
// tsc_array_get_checked. `i < length` replaces the element (released through
// the same per-type death the free macro uses); `i == length && i < capacity`
// writes the fresh slot and grows length (the capacity-then-fill idiom —
// the slot is NOT initialized there, so no release); a hole or an index past
// capacity panics E405 instead of a silent out-of-bounds store. The RHS is
// evaluated ONCE by the caller into a temp and passed as `val`.
export function _ensureArraySetCheckedMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    _emitArraySetMacro(ctx, elemIdent, arrName, et, false);
}

// #442: the borrowed-receiver variant (range view / Promise.all slot —
// capacity = 0, growth already rejected with E426). The capacity-bounded
// default treats capacity as the write bound (to support the a[a.length]=v
// append idiom); on a borrow every index fails `idx >= capacity`. The
// borrow's true bound is length — same release-old semantics, no append
// branch (growth never reaches here).
export function _ensureArraySetLengthCheckedMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    _emitArraySetMacro(ctx, elemIdent, arrName, et, true);
}

function _emitArraySetMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string, lengthBounded: boolean) {
    const key = `${lengthBounded ? 'setlen' : 'set'}_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    // Same ensure-first contract as the free macro: a resourceful element
    // class registered but never ensured must have its _free resolved (and
    // forward-declared when mid-emission) before the macro references it.
    const elemCls = et.endsWith(' *') ? et.slice(0, -2) : et;
    if (ctx.classes.has(elemCls) && !ctx._classFreeStack.includes(elemCls)
        && !ctx.classes.get(elemCls)!._classFreeEmitted) {
        ctx._ensureClassFree(elemCls);
    }
    let releaseOld: string;
    if (elemIdent === 'tsc_unknown') {
        releaseOld = `tsc_unknown_drop(&_a_->data[_i_]); `;
    } else if (elemIdent === 'tsc_closure') {
        releaseOld = `tsc_env_release(_a_->data[_i_].env); `;
    } else if (et === 'String') {
        // Builtin string elements: their free/push macros live in runtime.h
        // (never generated), so no branch above catches them — release the
        // replaced element exactly like tsc_array_free_string's loop does.
        releaseOld = `tsc_string_release(_a_->data[_i_]); `;
    } else if (ctx.classes.has(et) && (ctx.classes.get(et)?._classFreeFn || ctx._classFreeStack.includes(et))) {
        // #354 value-class elements: the array owns each slot's payload
        const efree = ctx.classes.get(et)!._classFreeFn ?? `${et}_free`;
        _fwdDeclFreeIfPending(ctx, et, efree);
        releaseOld = `${efree}(&_a_->data[_i_]); `;
    } else if (et.endsWith(' *') && ctx.classes.get(et.slice(0, -2))?._isHeap
               // #416 arc-class: an arc-marked @heap class must fall into the
               // Arc-element release branch below — a replaced slot drops a
               // shared refcounted handle, never an owned block.
               && !_isArcPtrType(ctx, et)) {
        // #361 @heap elements: owned pointer allocations, NULL slots skipped
        const base = et.slice(0, -2);
        const baseCls = ctx.classes.get(base);
        const efree = baseCls?._classFreeFn ?? (ctx._classFreeStack.includes(base) ? `${base}_free` : null);
        if (efree) _fwdDeclFreeIfPending(ctx, base, efree);
        const drop = efree ? `${efree}(_a_->data[_i_]); tsc_free(_a_->data[_i_])` : `tsc_free(_a_->data[_i_])`;
        releaseOld = `if (_a_->data[_i_]) { ${drop}; } `;
    } else if (_isArcPtrType(ctx, et)) {
        // #405: Arc<T> elements — the replaced handle's array-owned ref dies
        // through X_free + tsc_arc_release, exactly the free macro's drop.
        // NULL slots skip (tsc_arc_release dereferences the header).
        const base = et.slice(0, -2);
        const baseCls = ctx.classes.get(base);
        const efree = baseCls?._classFreeFn ?? (ctx._classFreeStack.includes(base) ? `${base}_free` : null);
        if (efree) _fwdDeclFreeIfPending(ctx, base, efree);
        const drop = efree ? `${efree}(_a_->data[_i_]); tsc_arc_release(_a_->data[_i_])` : `tsc_arc_release(_a_->data[_i_])`;
        releaseOld = `if (_a_->data[_i_]) { ${drop}; } `;
    } else if (et.startsWith('Array_')) {
        // #394 nested owning arrays: release the replaced inner array whole
        // (the inner helper cascades into ITS elements). The inner free may
        // be a macro declaring its own `_a_` — its do{}while scope shadows
        // cleanly, and the argument `&_a_->data[_i_]` is evaluated in this
        // macro's scope before the inner expansion begins.
        const innerElemIdent = et.slice(6);
        const innerEt = ctx._arrIdentToCType(innerElemIdent);
        ctx._ensureArrayFreeMacro(innerElemIdent, et, innerEt);
        releaseOld = `tsc_array_free_${innerElemIdent}(&_a_->data[_i_]); `;
    } else {
        // POD elements (integers, floats, bools): nothing to release
        releaseOld = '';
    }
    const macroName = lengthBounded
        ? `tsc_array_set_len_checked_${elemIdent}`
        : `tsc_array_set_checked_${elemIdent}`;
    ctx.addFwd(`#define ${macroName}(arr, idx, val) do { \\`);
    ctx.addFwd(`    ${arrName} *_a_ = (arr); int32_t _i_ = (idx); \\`);
    if (lengthBounded) {
        ctx.addFwd(`    if (_i_ < 0 || (size_t)_i_ >= _a_->length) { \\`);
        ctx.addFwd(`        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u)\\n", _i_, (unsigned)_a_->length); exit(1); } \\`);
    } else {
        ctx.addFwd(`    if (_i_ < 0 || (size_t)_i_ > _a_->length || (size_t)_i_ >= _a_->capacity) { \\`);
        ctx.addFwd(`        fprintf(stderr, "panic[E405]: array index %d out of bounds for write (length %u, capacity %u)\\n", _i_, (unsigned)_a_->length, (unsigned)_a_->capacity); exit(1); } \\`);
    }
    ctx.addFwd(`    ${et} _v_ = (val); \\`);
    ctx.addFwd(`    if ((size_t)_i_ < _a_->length) { ${releaseOld}} \\`);
    ctx.addFwd(`    _a_->data[_i_] = _v_; \\`);
    if (!lengthBounded) ctx.addFwd(`    if ((size_t)_i_ == _a_->length) _a_->length++; \\`);
    ctx.addFwd(`} while(0)`);
}

export function _isOptType(ctx: CodeGenContext, elemType: string) {
    return elemType?.startsWith('opt_');
}

export function _wrapOptValue(ctx: CodeGenContext, cExpr: string, exprNode: Expression, elemType: string) {
    if (!ctx._isOptType(elemType)) return cExpr;
    const innerCType = ctx._arrIdentToCType(elemType.slice(4));
    if (exprNode.kind === 'Literal' && exprNode.litType === 'null') {
      return `((${elemType}){false, 0})`;
    }
    return `((${elemType}){true, ${cExpr}})`;
}

export function _ensureOptArrayMacros(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
    ctx._ensureArrayPushMacro(elemIdent, arrName, et);
    ctx._ensureArrayPopMacro(elemIdent, arrName, et);
}

export function _ensureArrayPopMacro(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `pop_${elemIdent}`;
    if (!ctx._emittedHelpers.has(key)) {
      ctx._emittedHelpers.add(key);
      ctx.addTop(`#define tsc_array_pop_${elemIdent}(arr) ({ ${arrName} *_a_ = (arr); ${et} _r_ = {false, 0}; if (_a_->length > 0) { _r_ = _a_->data[--_a_->length]; } _r_; })`);
    }
}

  // Emit opt_T struct typedef (idempotent): { bool has_value; T value; }
  // Inserts before any trailing blank line so typedefs group together.
export function _ensureOptStruct(ctx: CodeGenContext, optName: string, ctype: string) {
    if (!ctx._emittedOptStructs.has(optName)) {
      ctx._emittedOptStructs.add(optName);
      ctx.addTop(`typedef struct { bool has_value; ${ctype} value; } ${optName};`);
    }
}

  // Emit Slice_T / MutSlice_T typedef (idempotent)
export function _ensureSliceStruct(ctx: CodeGenContext, slName: string, etC: string, mutable = false) {
    if (ctx._emittedSliceStructs.has(slName)) return;
    ctx._emittedSliceStructs.add(slName);
    const ptrType = mutable ? `${etC} *` : `const ${etC} *`;
    ctx.addTop(`typedef struct { ${ptrType}ptr; size_t length; } ${slName};`);
}

  // Emit Slice_u8 typedef (idempotent): { uint8_t *ptr; size_t length; }
export function _ensureSliceU8Struct(ctx: CodeGenContext) {
    if (ctx._emittedSliceU8) return;
    ctx._emittedSliceU8 = true;
    ctx._ensureSliceStruct('Slice_u8', 'uint8_t', true);
}

  // Emit opt_ref_T struct typedef (idempotent): { bool has_value; T *value; }
export function _ensureOptRefStruct(ctx: CodeGenContext, optName: string, ctype: string) {

    if (!ctx._emittedOptStructs.has(optName)) {
      ctx._emittedOptStructs.add(optName);
      ctx.addTop(`typedef struct { bool has_value; ${ctype} *value; } ${optName};`);
    }
}

export function _ensureUnknownStruct(ctx: CodeGenContext) {
    if (ctx._emittedUnknownStruct) return;
    ctx._emittedUnknownStruct = true;
    ctx.addTop('typedef struct tsc_unknown_vtable { void (*drop)(void *buf); void (*clone_into)(const void *src, void *dst); } tsc_unknown_vtable;');
    ctx.addTop('typedef struct { uint32_t type_id; const tsc_unknown_vtable *vtable; uint8_t buffer[3 * sizeof(void*)]; } tsc_unknown;');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_i32 = {NULL, NULL};');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_i64 = {NULL, NULL};');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_f32 = {NULL, NULL};');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_f64 = {NULL, NULL};');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_bool = {NULL, NULL};');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_char = {NULL, NULL};');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_i32(int32_t v) { tsc_unknown u = {.type_id = 1, .vtable = &_tsc_vt_i32}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline int32_t tsc_unknown_get_i32(const tsc_unknown *self) { int32_t v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_i64(int64_t v) { tsc_unknown u = {.type_id = 2, .vtable = &_tsc_vt_i64}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline int64_t tsc_unknown_get_i64(const tsc_unknown *self) { int64_t v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_f32(float v) { tsc_unknown u = {.type_id = 3, .vtable = &_tsc_vt_f32}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline float tsc_unknown_get_f32(const tsc_unknown *self) { float v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_f64(double v) { tsc_unknown u = {.type_id = 4, .vtable = &_tsc_vt_f64}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline double tsc_unknown_get_f64(const tsc_unknown *self) { double v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_bool(bool v) { tsc_unknown u = {.type_id = 5, .vtable = &_tsc_vt_bool}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline bool tsc_unknown_get_bool(const tsc_unknown *self) { bool v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_char(char v) { tsc_unknown u = {.type_id = 16, .vtable = &_tsc_vt_char}; memcpy(u.buffer, &v, sizeof(v)); return u; }');
    ctx.addTop('static inline char tsc_unknown_get_char(const tsc_unknown *self) { char v; memcpy(&v, self->buffer, sizeof(v)); return v; }');
    ctx.addTop(`#ifdef ${TSC_DEFINES.EMBEDDED}`);
    ctx.addTop('static void _tsc_unknown_drop_string(void *buf) { (void)buf; }');
    ctx.addTop('static void _tsc_unknown_clone_string(const void *src, void *dst) { memcpy(dst, src, sizeof(String)); }');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_string = {_tsc_unknown_drop_string, _tsc_unknown_clone_string};');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_string(String s) { tsc_unknown u = {.type_id = 6, .vtable = &_tsc_vt_string}; memcpy(u.buffer, &s, sizeof(String)); return u; }');
    ctx.addTop('static inline String tsc_unknown_get_string(const tsc_unknown *self) { String s; memcpy(&s, self->buffer, sizeof(String)); return s; }');
    ctx.addTop('#else');
    ctx.addTop('static void _tsc_unknown_drop_string(void *buf) { String *ptr; memcpy(&ptr, buf, sizeof(ptr)); if (ptr) { tsc_string_release(*ptr); free(ptr); } }');
    ctx.addTop('static void _tsc_unknown_clone_string(const void *src, void *dst) { String *sp; memcpy(&sp, src, sizeof(String*)); String *dp = (String*)malloc(sizeof(String)); *dp = *sp; tsc_string_retain(*dp); memcpy(dst, &dp, sizeof(dp)); }');
    ctx.addTop('static const tsc_unknown_vtable _tsc_vt_string = {_tsc_unknown_drop_string, _tsc_unknown_clone_string};');
    ctx.addTop('static inline tsc_unknown tsc_unknown_from_string(String s) { String *ptr = (String*)malloc(sizeof(String)); *ptr = s; tsc_string_retain(*ptr); tsc_unknown u = {.type_id = 6, .vtable = &_tsc_vt_string}; memcpy(u.buffer, &ptr, sizeof(ptr)); return u; }');
    ctx.addTop('static inline String tsc_unknown_get_string(const tsc_unknown *self) { String *ptr; memcpy(&ptr, self->buffer, sizeof(ptr)); return *ptr; }');
    ctx.addTop('#endif');
    ctx.addTop('static inline void tsc_unknown_drop(tsc_unknown *self) { if (self->vtable && self->vtable->drop) self->vtable->drop(self->buffer); }');
}

export function _tsNameToTypeId(ctx: CodeGenContext, tsName: string): number {
    if (tsName === 'number') return ctx._tsNameToTypeId(ctx._defaultNumber);
    const m: Record<string, number> = { 'i8': 10, 'i16': 11, 'i32': 1, 'i64': 2, 'u8': 12, 'u16': 13, 'u32': 14, 'u64': 15, 'f32': 3, 'f64': 4, 'd8': 20, 'd16': 21, 'd32': 22, 'd64': 23, 'boolean': 5, 'string': 6, 'array': 7, 'object': 8, 'char': 16 };
    return m[tsName] ?? 0;
}

export function _tsNameToCType(ctx: CodeGenContext, tsName: string): string {
    if (tsName === 'number') return ctx._tsNameToCType(ctx._defaultNumber);
    const m: Record<string, string> = { 'i8': 'int8_t', 'i16': 'int16_t', 'i32': 'int32_t', 'i64': 'int64_t', 'u8': 'uint8_t', 'u16': 'uint16_t', 'u32': 'uint32_t', 'u64': 'uint64_t', 'f32': 'float', 'f64': 'double', 'd8': 'd8_t', 'd16': 'd16_t', 'd32': 'd32_t', 'd64': 'd64_t', 'boolean': 'bool', 'string': 'String', 'char': 'char' };
    return m[tsName] ?? 'int32_t';
}

export function _unknownPackerFor(ctx: CodeGenContext, ctype: string) {
    const m: Record<string, string> = { 'int8_t': 'tsc_unknown_from_i32', 'int16_t': 'tsc_unknown_from_i32', 'int32_t': 'tsc_unknown_from_i32', 'int64_t': 'tsc_unknown_from_i64', 'uint8_t': 'tsc_unknown_from_i32', 'uint16_t': 'tsc_unknown_from_i32', 'uint32_t': 'tsc_unknown_from_i32', 'uint64_t': 'tsc_unknown_from_i64', 'float': 'tsc_unknown_from_f32', 'double': 'tsc_unknown_from_f64', 'bool': 'tsc_unknown_from_bool', 'String': 'tsc_unknown_from_string', 'char': 'tsc_unknown_from_char' };
    if (m[ctype]) return m[ctype];
    if (ctype.startsWith('Array_')) {
      if (ctx._cap('allocator') !== 'heap' || ctx._cap('bits') < 64) {
        throw ctx.errorCode('E304', null, { detail: `Type '${ctype}' exceeds embedded unknown inline buffer (3 words). Use Ref or pointers for indirect storage` });
      }
      const elemIdent = ctype.slice(6);
      const et = ctx._arrIdentToCType(elemIdent);
      ctx._ensureUnknownPackerArray(elemIdent, ctype, et);
      return `tsc_unknown_from_${ctype}`;
    }
    if (ctx._cap('allocator') !== 'heap' || ctx._cap('bits') < 64) {
      throw ctx.errorCode('E304', null, { detail: `Type '${ctype}' exceeds embedded unknown inline buffer (3 words). Use Ref or pointers for indirect storage` });
    }
    if (ctx.classes.has(ctype)) {
      ctx._ensureUnknownPackerClass(ctype);
      return `tsc_unknown_from_${ctype}`;
    }
    return 'tsc_unknown_from_i32';
}

export function _unknownGetterFor(ctx: CodeGenContext, ctype: string) {
    const m: Record<string, string> = { 'int8_t': 'tsc_unknown_get_i32', 'int16_t': 'tsc_unknown_get_i32', 'int32_t': 'tsc_unknown_get_i32', 'int64_t': 'tsc_unknown_get_i64', 'uint8_t': 'tsc_unknown_get_i32', 'uint16_t': 'tsc_unknown_get_i32', 'uint32_t': 'tsc_unknown_get_i32', 'uint64_t': 'tsc_unknown_get_i64', 'float': 'tsc_unknown_get_f32', 'double': 'tsc_unknown_get_f64', 'bool': 'tsc_unknown_get_bool', 'String': 'tsc_unknown_get_string', 'char': 'tsc_unknown_get_char' };
    if (m[ctype]) return m[ctype];
    if (ctype.startsWith('Array_')) {
      const elemIdent = ctype.slice(6);
      const et = ctx._arrIdentToCType(elemIdent);
      ctx._ensureUnknownPackerArray(elemIdent, ctype, et);
      return `tsc_unknown_get_${ctype}`;
    }
    if (ctx.classes.has(ctype)) {
      ctx._ensureUnknownPackerClass(ctype);
      return `tsc_unknown_get_${ctype}`;
    }
    return 'tsc_unknown_get_i32';
}

export function _ensureUnknownPackerArray(ctx: CodeGenContext, elemIdent: string, arrName: string, et: string) {
    const key = `unknown_array_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    ctx._ensureUnknownStruct();
    ctx._ensureArrayStruct(arrName, et);
    ctx._ensureArrayFreeMacro(elemIdent, arrName, et);
    ctx.addTop(`static void _tsc_unknown_drop_${arrName}(void *buf) { ${arrName} *ptr; memcpy(&ptr, buf, sizeof(ptr)); tsc_array_free_${elemIdent}(ptr); free(ptr); }`);
    ctx.addTop(`static void _tsc_unknown_clone_${arrName}(const void *src, void *dst) { ${arrName} *sp; memcpy(&sp, src, sizeof(${arrName}*)); ${arrName} *dp = (${arrName}*)malloc(sizeof(${arrName})); *dp = *sp; dp->data = (${et}*)malloc(sizeof(${et}) * dp->capacity); memcpy(dp->data, sp->data, sizeof(${et}) * sp->length); memcpy(dst, &dp, sizeof(dp)); }`);
    ctx.addTop(`static const tsc_unknown_vtable _tsc_vt_${arrName} = {_tsc_unknown_drop_${arrName}, _tsc_unknown_clone_${arrName}};`);
    ctx.addTop(`static inline tsc_unknown tsc_unknown_from_${arrName}(${arrName} arr) { ${arrName} *heap = (${arrName}*)malloc(sizeof(${arrName})); *heap = arr; if (arr.data && arr.length > 0) { size_t _cap = arr.capacity > 0 ? arr.capacity : arr.length; heap->data = (${et}*)malloc(sizeof(${et}) * _cap); memcpy(heap->data, arr.data, sizeof(${et}) * arr.length); heap->capacity = _cap; } else { heap->data = NULL; heap->length = 0; heap->capacity = 0; } tsc_unknown u = {.type_id = 7, .vtable = &_tsc_vt_${arrName}}; memcpy(u.buffer, &heap, sizeof(heap)); return u; }`);
    ctx.addTop(`static inline ${arrName}* tsc_unknown_get_${arrName}(const tsc_unknown *self) { ${arrName} *ptr; memcpy(&ptr, self->buffer, sizeof(ptr)); return ptr; }`);
}

export function _ensureUnknownPackerClass(ctx: CodeGenContext, className: string) {
    const key = `unknown_class_${className}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    ctx._ensureUnknownStruct();
    ctx.addTop(`static void _tsc_unknown_drop_${className}(void *buf) { ${className} *ptr; memcpy(&ptr, buf, sizeof(ptr)); free(ptr); }`);
    ctx.addTop(`static void _tsc_unknown_clone_${className}(const void *src, void *dst) { ${className} *sp; memcpy(&sp, src, sizeof(${className}*)); ${className} *dp = (${className}*)malloc(sizeof(${className})); *dp = *sp; memcpy(dst, &dp, sizeof(dp)); }`);
    ctx.addTop(`static const tsc_unknown_vtable _tsc_vt_${className} = {_tsc_unknown_drop_${className}, _tsc_unknown_clone_${className}};`);
    ctx.addTop(`static inline tsc_unknown tsc_unknown_from_${className}(${className} obj) { ${className} *heap = (${className}*)malloc(sizeof(${className})); *heap = obj; tsc_unknown u = {.type_id = 8, .vtable = &_tsc_vt_${className}}; memcpy(u.buffer, &heap, sizeof(heap)); return u; }`);
    ctx.addTop(`static inline ${className}* tsc_unknown_get_${className}(const tsc_unknown *self) { ${className} *ptr; memcpy(&ptr, self->buffer, sizeof(ptr)); return ptr; }`);
}

export function _ensureGroupByMapStruct(ctx: CodeGenContext, etIdent: string, etCType: string) {
    const key = `groupby_${etIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    const arrName = `Array_${etIdent}`;
    ctx._ensureArrayStruct(arrName, etCType);
    const mapName = `TscMap_string_array_${etIdent}`;
    ctx.addTop(`typedef struct { String _keys[64]; ${arrName} _vals[64]; size_t size; } ${mapName};`);
    ctx.addTop('');
}

export function _emitArrayMacro(ctx: CodeGenContext, macroName: string, lines: string[]) {
    if (ctx._emittedHelpers.has(macroName)) return;
    ctx._emittedHelpers.add(macroName);
    ctx.addTop(`#ifndef ${macroName}`);
    for (const l of lines) ctx.addTop(l);
    ctx.addTop('#endif');
    ctx.addTop('');
}

export function _arrElem(ctx: CodeGenContext, etC: string) {
    return etC === 'String' ? '&_a_.data[_i_]' : '_a_.data[_i_]';
}

export function _ensureArrayMapMacro(ctx: CodeGenContext, fromEt: string, toEt: string, fromCType: string, toCType: string) {
    ctx._ensureArrayStruct(`Array_${toEt}`, toCType);
    if (_RUNTIME_MAP.has(`${fromEt}_${toEt}`)) return;
    const name = `tsc_array_map_${fromEt}_${toEt}`;
    const elem = ctx._arrElem(fromCType);
    ctx._ensureArrayStruct(`Array_${toEt}`, toCType);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, fn) ({ \\`,
      `    Array_${fromEt} _a_ = (arr); \\`,
      `    ${toCType} *_d_ = (${toCType}*)_tsc_arr_data_alloc(_a_.length * sizeof(${toCType})); \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (fn)(${elem}); \\`,
      `    (Array_${toEt}){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

export function _ensureArrayFlatMapMacro(ctx: CodeGenContext, fromEt: string, toEt: string, fromCType: string, toCType: string) {
    ctx._ensureArrayStruct(`Array_${toEt}`, toCType);
    if (_RUNTIME_FLATMAP.has(`${fromEt}_${toEt}`)) return;
    const name = `tsc_array_flat_map_${fromEt}_${toEt}`;
    const elem = ctx._arrElem(fromCType);
    ctx._ensureArrayStruct(`Array_${toEt}`, toCType);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, fn) ({ \\`,
      `    Array_${fromEt} _a_ = (arr); \\`,
      `    Array_${toEt} _r_ = {NULL, 0, 0}; \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \\`,
      `        Array_${toEt} _chunk_ = (fn)(${elem}); \\`,
      `        for (size_t _j_ = 0; _j_ < _chunk_.length; _j_++) { \\`,
      `            if (_r_.length >= _r_.capacity) { \\`,
      `                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \\`,
      `                _r_.data = (${toCType}*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(${toCType})); _r_.capacity = _nc_; \\`,
      `            } \\`,
      `            _r_.data[_r_.length++] = _chunk_.data[_j_]; \\`,
      `        } \\`,
      `        if (_chunk_.capacity > 0) _tsc_arr_data_free(_chunk_.data); \\`,
      `    } \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayFilterMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_filter_${et}`;
    const elem = ctx._arrElem(etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, pred) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    Array_${et} _r_ = {NULL, 0, 0}; \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) { \\`,
      `        if ((pred)(${elem})) { \\`,
      `            if (_r_.length >= _r_.capacity) { \\`,
      `                size_t _nc_ = _r_.capacity == 0 ? 8 : _r_.capacity * 2; \\`,
      `                _r_.data = (${etC}*)_tsc_arr_data_realloc(_r_.data, _nc_ * sizeof(${etC})); _r_.capacity = _nc_; \\`,
      `            } \\`,
      `            _r_.data[_r_.length++] = _a_.data[_i_]; \\`,
      `        } \\`,
      `    } \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayForeachMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_foreach_${et}`;
    const elem = ctx._arrElem(etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, fn) do { \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) (fn)(${elem}); \\`,
      `} while(0)`,
    ]);
}

export function _ensureArrayReduceMacro(ctx: CodeGenContext, et: string, toEt: string, etC: string, toCType: string, isRight: boolean) {
    const combos = isRight ? _RUNTIME_REDUCE_R : _RUNTIME_REDUCE;
    if (combos.has(`${et}_${toEt}`)) return;
    const op = isRight ? 'reduce_right' : 'reduce';
    const name = `tsc_array_${op}_${et}_${toEt}`;
    const elem = ctx._arrElem(etC);
    const elemR = etC === 'String' ? '&_a_.data[_i_ - 1]' : '_a_.data[_i_ - 1]';
    const loop = isRight
      ? `for (size_t _i_ = _a_.length; _i_ > 0; _i_--) _acc_ = (fn)(_acc_, ${elemR});`
      : `for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _acc_ = (fn)(_acc_, ${elem});`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, fn, init) ({ \\`,
      `    Array_${et} _a_ = (arr); ${toCType} _acc_ = (init); \\`,
      `    ${loop} \\`,
      `    _acc_; \\`,
      `})`,
    ]);
}

export function _ensureArrayEveryMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_every_${et}`;
    const elem = ctx._arrElem(etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, pred) ({ \\`,
      `    Array_${et} _a_ = (arr); bool _r_ = true; \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length && _r_; _i_++) if (!(pred)(${elem})) _r_ = false; \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArraySomeMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_some_${et}`;
    const elem = ctx._arrElem(etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, pred) ({ \\`,
      `    Array_${et} _a_ = (arr); bool _r_ = false; \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length && !_r_; _i_++) if ((pred)(${elem})) _r_ = true; \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayFindMacro(ctx: CodeGenContext, et: string, etC: string, isLast: boolean) {
    if (_RUNTIME_ET.has(et)) {
      ctx._ensureOptRefStruct(`opt_ref_${et}`, etC);
      return;
    }
    const op = isLast ? 'find_last' : 'find';
    const name = `tsc_array_${op}_${et}`;
    const e = isLast ? (etC === 'String' ? '&_a_.data[_i_ - 1]' : '_a_.data[_i_ - 1]') : ctx._arrElem(etC);
    const ref = isLast ? '&_a_.data[_i_ - 1]' : '&_a_.data[_i_]';
    const loop = isLast
      ? `for (size_t _i_ = _a_.length; _i_ > 0; _i_--) if ((pred)(${e})) { _r_ = (opt_ref_${et}){true, ${ref}}; break; }`
      : `for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if ((pred)(${e})) { _r_ = (opt_ref_${et}){true, ${ref}}; break; }`;
    ctx._ensureOptRefStruct(`opt_ref_${et}`, etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, pred) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    opt_ref_${et} _r_ = {false, NULL}; \\`,
      `    ${loop} \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayFindIndexMacro(ctx: CodeGenContext, et: string, etC: string, isLast: boolean) {
    if (_RUNTIME_ET.has(et)) return;
    const op = isLast ? 'find_last_index' : 'find_index';
    const name = `tsc_array_${op}_${et}`;
    const e = isLast ? (etC === 'String' ? '&_a_.data[_i_ - 1]' : '_a_.data[_i_ - 1]') : ctx._arrElem(etC);
    const loop = isLast
      ? `for (size_t _i_ = _a_.length; _i_ > 0; _i_--) if ((pred)(${e})) { _r_ = (ptrdiff_t)(_i_ - 1); break; }`
      : `for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if ((pred)(${e})) { _r_ = (ptrdiff_t)_i_; break; }`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, pred) ({ \\`,
      `    Array_${et} _a_ = (arr); ptrdiff_t _r_ = -1; \\`,
      `    ${loop} \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayIncludesMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_includes_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, val) ({ \\`,
      `    Array_${et} _a_ = (arr); ${etC} _v_ = (val); bool _f_ = false; \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length && !_f_; _i_++) if (_a_.data[_i_] == _v_) _f_ = true; \\`,
      `    _f_; \\`,
      `})`,
    ]);
}

export function _ensureArrayIndexOfMacro(ctx: CodeGenContext, et: string, etC: string, isLast: boolean) {
    if (_RUNTIME_ET.has(et)) return;
    const op = isLast ? 'last_index_of' : 'index_of';
    const name = `tsc_array_${op}_${et}`;
    const loop = isLast
      ? `for (size_t _i_ = _a_.length; _i_ > 0; _i_--) if (_a_.data[_i_ - 1] == _v_) { _r_ = (ptrdiff_t)(_i_ - 1); break; }`
      : `for (size_t _i_ = 0; _i_ < _a_.length; _i_++) if (_a_.data[_i_] == _v_) { _r_ = (ptrdiff_t)_i_; break; }`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, val) ({ \\`,
      `    Array_${et} _a_ = (arr); ${etC} _v_ = (val); ptrdiff_t _r_ = -1; \\`,
      `    ${loop} \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayConcatMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_concat_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(a, b) ({ \\`,
      `    Array_${et} _a_ = (a), _b_ = (b); \\`,
      `    size_t _n_ = _a_.length + _b_.length; \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_n_ * sizeof(${etC})); \\`,
      `    memcpy(_d_, _a_.data, _a_.length * sizeof(${etC})); \\`,
      `    memcpy(_d_ + _a_.length, _b_.data, _b_.length * sizeof(${etC})); \\`,
      `    (Array_${et}){ .data = _d_, .length = _n_, .capacity = _n_ }; \\`,
      `})`,
    ]);
}

export function _ensureArraySliceMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_slice_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, start, end_idx) ({ \\`,
      `    Array_${et} _a_ = (arr); int32_t _s_ = (start), _e_ = (end_idx); \\`,
      `    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_.length) _e_ = (int32_t)_a_.length; \\`,
      `    size_t _n_ = (_s_ < _e_) ? (size_t)(_e_ - _s_) : 0; \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_n_ * sizeof(${etC})); \\`,
      `    if (_n_) memcpy(_d_, _a_.data + _s_, _n_ * sizeof(${etC})); \\`,
      `    (Array_${et}){ .data = _d_, .length = _n_, .capacity = _n_ }; \\`,
      `})`,
    ]);
}

// #387: a C type naming an owned @heap-class pointer (`X *` with X
// registered as @heap). Array elements and fields of this shape own their
// pointees and must clone element-wise through the heap X_clone — a
// shallow pointer copy would alias one allocation between two owners.
// #416 arc-class: an arc-marked @heap class is NOT an owned pointer — its
// `X *` is a shared refcounted handle, so it must not route into the #387
// clone path (fresh allocation per element); excluded here.
export function _isHeapPtrType(ctx: CodeGenContext, t: string): boolean {
    return t.endsWith(' *') && !!ctx.classes.get(t.slice(0, -2))?._isHeap
        && !_isArcPtrType(ctx, t);
}

// #384 A2: deep clone of an owning array. Element policy:
//  • String / runtime primitive elements → runtime tsc_array_slice_* (the
//    string slice retains every element; primitives are a memcpy);
//  • other primitive elements → emitted memcpy slice macro;
//  • user-class elements → E025 gate + per-element X_clone (derived or
//    hand-written — same signature) through a tsc_array_clone_<T> macro;
//  • nested Array_T elements → recursive clone (inner macro, or the inner
//    slice when the innermost elements are trivially cloneable);
//  • @heap pointer elements (#387) → E025 gate + per-element heap X_clone:
//    every element becomes a fresh allocation owned by the clone array.
// arrC must be an lvalue naming the array struct (the macro takes a pointer).
export function _arrayCloneCall(ctx: CodeGenContext, argType: string, arrC: string, node: unknown): string {
    const et = argType.slice('Array_'.length);
    if (_isHeapPtrType(ctx, et)) {
        // #387: canonical macro name (see _ensureArrayCloneMacro) — the
        // element is the @heap pointer itself, X_clone takes it directly.
        _ensureArrayCloneMacro(ctx, et, node);
        return `tsc_array_clone_${et.slice(0, -2)}(&${arrC})`;
    }
    const ident = ctx.cTypeToIdent(et);
    if (et === 'String' || _RUNTIME_ET.has(ident)) {
        return `tsc_array_slice_${ident}(${arrC}, 0, (int32_t)${arrC}.length)`;
    }
    if (!ctx.classes.has(et) && !et.startsWith('Array_')) {
        ctx._ensureArraySliceMacro(ident, et);
        return `tsc_array_slice_${ident}(${arrC}, 0, (int32_t)${arrC}.length)`;
    }
    _ensureArrayCloneMacro(ctx, et, node);
    return `tsc_array_clone_${ident}(&${arrC})`;
}

// Emit the element-wise deep-clone macro for a class / nested-array element
// type. The E025 gate and the derived X_clone are ensured here, so
// cloneability is viral through arrays as well. Macro-local names are
// _ca_/_cr_/_ci_ — the runtime slice macros reuse _a_, and this macro may
// expand one per nested-array element, so the names must not collide.
export function _ensureArrayCloneMacro(ctx: CodeGenContext, et: string, node: unknown) {
    // #387: @heap pointer elements use the CANONICAL array/element names
    // (Array_Point with `Point *` slots, macro tsc_array_clone_Point) —
    // cTypeToIdent('Point *') would mint a bogus `Point__` pair colliding
    // with the #361 canonical typedef.
    const heapElem = _isHeapPtrType(ctx, et) ? et.slice(0, -2) : null;
    const elemIdent = heapElem ?? ctx.cTypeToIdent(et);
    const key = `clone_${elemIdent}`;
    if (ctx._emittedHelpers.has(key)) return;
    ctx._emittedHelpers.add(key);
    let elemStmt: string;
    if (_isHeapPtrType(ctx, et)) {
        // #387: @heap pointer elements — the element IS the pointer, X_clone
        // takes it directly (no &) and returns a fresh block per element.
        const innerName = et.slice(0, -2);
        if (!ctx._classCloneable(innerName)) throw ctx.errorCode('E025', node, { name: innerName });
        ctx._ensureClassClone(innerName, node);
        elemStmt = `_cr_.data[_ci_] = ${innerName}_clone(_ca_->data[_ci_]);`;
    } else if (ctx.classes.has(et)) {
        if (!ctx._classCloneable(et)) throw ctx.errorCode('E025', node, { name: et });
        ctx._ensureClassClone(et, node);
        elemStmt = `_cr_.data[_ci_] = ${et}_clone(&_ca_->data[_ci_]);`;
    } else if (et.startsWith('Array_')) {
        const innerEt = et.slice('Array_'.length);
        const innerIdent = ctx.cTypeToIdent(innerEt);
        if (innerEt === 'String' || _RUNTIME_ET.has(innerIdent) || (!ctx.classes.has(innerEt) && !innerEt.startsWith('Array_') && !_isHeapPtrType(ctx, innerEt))) {
            if (innerEt !== 'String' && !_RUNTIME_ET.has(innerIdent)) ctx._ensureArraySliceMacro(innerIdent, innerEt);
            elemStmt = `_cr_.data[_ci_] = tsc_array_slice_${innerIdent}(_ca_->data[_ci_], 0, (int32_t)_ca_->data[_ci_].length);`;
        } else {
            _ensureArrayCloneMacro(ctx, innerEt, node);
            elemStmt = `_cr_.data[_ci_] = tsc_array_clone_${innerIdent}(&_ca_->data[_ci_]);`;
        }
    } else {
        // Primitive elements never get here — _arrayCloneCall routes them to
        // the memcpy slice. Kept as a safe fallback (plain value copy).
        elemStmt = `_cr_.data[_ci_] = _ca_->data[_ci_];`;
    }
    const arrName = `Array_${elemIdent}`;
    ctx._ensureArrayStruct(arrName, et);
    ctx.addFwd(`#define tsc_array_clone_${elemIdent}(arr) ({ \\`);
    ctx.addFwd(`    ${arrName} *_ca_ = (arr); \\`);
    ctx.addFwd(`    ${arrName} _cr_; \\`);
    ctx.addFwd(`    _cr_.data = (${et}*)_tsc_arr_data_alloc(_ca_->length * sizeof(${et})); \\`);
    ctx.addFwd(`    _cr_.length = _ca_->length; _cr_.capacity = _ca_->length; \\`);
    ctx.addFwd(`    for (size_t _ci_ = 0; _ci_ < _ca_->length; _ci_++) { ${elemStmt} } \\`);
    ctx.addFwd(`    _cr_; \\`);
    ctx.addFwd(`})`);
}

export function _ensureArrayFlatMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_FLAT.has(et)) return;
    const name = `tsc_array_flat_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_a_.length * sizeof(${etC})); \\`,
      `    memcpy(_d_, _a_.data, _a_.length * sizeof(${etC})); \\`,
      `    (Array_${et}){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

export function _ensureArrayAtMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_at_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, idx) ({ \\`,
      `    Array_${et} _a_ = (arr); int32_t _i_ = (idx); \\`,
      `    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \\`,
      `    _a_.data[(size_t)_i_]; \\`,
      `})`,
    ]);
}

export function _ensureArrayWithMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_with_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, idx, val) ({ \\`,
      `    Array_${et} _a_ = (arr); int32_t _i_ = (idx); ${etC} _v_ = (val); \\`,
      `    if (_i_ < 0) _i_ = (int32_t)_a_.length + _i_; \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_a_.length * sizeof(${etC})); \\`,
      `    memcpy(_d_, _a_.data, _a_.length * sizeof(${etC})); \\`,
      `    _d_[(size_t)_i_] = _v_; \\`,
      `    (Array_${et}){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

export function _ensureArrayToReversedMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_to_reversed_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_a_.length * sizeof(${etC})); \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = _a_.data[_a_.length - 1 - _i_]; \\`,
      `    (Array_${et}){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

export function _ensureArrayToSplicedMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_to_spliced_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, start, del_cnt, ...) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_.length + _s_; \\`,
      `    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_.length) _s_ = (int32_t)_a_.length; \\`,
      `    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \\`,
      `    if ((size_t)_dc_ > _a_.length - (size_t)_s_) _dc_ = (int32_t)(_a_.length - (size_t)_s_); \\`,
      `    ${etC} _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(${etC}); \\`,
      `    size_t _new_len_ = (size_t)_s_ + _ni_ + (_a_.length - (size_t)_s_ - (size_t)_dc_); \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_new_len_ * sizeof(${etC})); \\`,
      `    memcpy(_d_, _a_.data, (size_t)_s_ * sizeof(${etC})); \\`,
      `    memcpy(_d_ + _s_, _ins_, _ni_ * sizeof(${etC})); \\`,
      `    memcpy(_d_ + _s_ + _ni_, _a_.data + _s_ + _dc_, (_a_.length - (size_t)_s_ - (size_t)_dc_) * sizeof(${etC})); \\`,
      `    (Array_${et}){ .data = _d_, .length = _new_len_, .capacity = _new_len_ }; \\`,
      `})`,
    ]);
}

export function _ensureArrayKeysMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_keys_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    int32_t *_d_ = (int32_t*)_tsc_arr_data_alloc(_a_.length * sizeof(int32_t)); \\`,
      `    for (size_t _i_ = 0; _i_ < _a_.length; _i_++) _d_[_i_] = (int32_t)_i_; \\`,
      `    (Array_i32){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

export function _ensureArrayValuesMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_values_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr) ({ \\`,
      `    Array_${et} _a_ = (arr); \\`,
      `    ${etC} *_d_ = (${etC}*)_tsc_arr_data_alloc(_a_.length * sizeof(${etC})); \\`,
      `    if (_a_.length) memcpy(_d_, _a_.data, _a_.length * sizeof(${etC})); \\`,
      `    (Array_${et}){ .data = _d_, .length = _a_.length, .capacity = _a_.length }; \\`,
      `})`,
    ]);
}

// #421: fill/reverse emit as GNU statement expressions (not do/while macros)
// returning the receiver, so they are usable in expression position —
// arr.sort().length, const r = arr.reverse(). Statement call sites stay
// valid unchanged. Mirrors the runtime.h conversions.
export function _ensureArrayReverseMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_reverse_${et}`;
    ctx._emitArrayMacro(name, [
        `#define ${name}(arr) ({ \\`,
        `    Array_${et} *_a_ = (arr); \\`,
        `    for (size_t _l_ = 0, _r_ = _a_->length; _l_ < _r_; ) { \\`,
        `        _r_--; ${etC} _t_ = _a_->data[_l_]; _a_->data[_l_++] = _a_->data[_r_]; _a_->data[_r_] = _t_; \\`,
        `    } \\`,
        `    *_a_; \\`,
        `})`,
    ]);
}

export function _ensureArrayFillMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_fill_${et}`;
    ctx._emitArrayMacro(name, [
        `#define ${name}(arr, val, start, end_idx) ({ \\`,
        `    Array_${et} *_a_ = (arr); ${etC} _v_ = (val); int32_t _s_ = (start), _e_ = (end_idx); \\`,
        `    if (_s_ < 0) _s_ = 0; if (_e_ > (int32_t)_a_->length) _e_ = (int32_t)_a_->length; \\`,
        `    for (int32_t _i_ = _s_; _i_ < _e_; _i_++) _a_->data[_i_] = _v_; \\`,
        `    *_a_; \\`,
        `})`,
    ]);
}

export function _ensureArrayResizeMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_resize_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, new_len, def_val) do { \\`,
      `    Array_${et} *_a_ = (arr); size_t _nl_ = (size_t)(new_len); ${etC} _dv_ = (def_val); \\`,
      `    if (_nl_ > _a_->capacity) { \\`,
      `        ${etC} *_nd_ = (${etC}*)_tsc_arr_data_alloc(_nl_ * sizeof(${etC})); \\`,
      `        if (_a_->length > 0) memcpy(_nd_, _a_->data, _a_->length * sizeof(${etC})); \\`,
      `        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _nd_[_i_] = _dv_; \\`,
      `        if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \\`,
      `        _a_->data = _nd_; _a_->capacity = _nl_; \\`,
      `    } else if (_nl_ > _a_->length) { \\`,
      `        for (size_t _i_ = _a_->length; _i_ < _nl_; _i_++) _a_->data[_i_] = _dv_; \\`,
      `    } \\`,
      `    _a_->length = _nl_; \\`,
      `} while(0)`,
    ]);
}

export function _ensureArrayReallocateMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_reallocate_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, new_cap) do { \\`,
      `    Array_${et} *_a_ = (arr); size_t _nc_ = (size_t)(new_cap); \\`,
      `    ${etC} *_nd_ = (${etC}*)_tsc_arr_data_alloc(_nc_ * sizeof(${etC})); \\`,
      `    size_t _cp_ = _a_->length < _nc_ ? _a_->length : _nc_; \\`,
      `    if (_cp_ > 0) memcpy(_nd_, _a_->data, _cp_ * sizeof(${etC})); \\`,
      `    if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); \\`,
      `    _a_->data = _nd_; _a_->capacity = _nc_; \\`,
      `    if (_a_->length > _nc_) _a_->length = _nc_; \\`,
      `} while(0)`,
    ]);
}

export function _ensureArraySpliceMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_splice_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, start, del_cnt, ...) ({ \\`,
      `    Array_${et} *_a_ = (arr); \\`,
      `    int32_t _s_ = (start); if (_s_ < 0) _s_ = (int32_t)_a_->length + _s_; \\`,
      `    if (_s_ < 0) _s_ = 0; if ((size_t)_s_ > _a_->length) _s_ = (int32_t)_a_->length; \\`,
      `    int32_t _dc_ = (del_cnt); if (_dc_ < 0) _dc_ = 0; \\`,
      `    if ((size_t)_dc_ > _a_->length - (size_t)_s_) _dc_ = (int32_t)(_a_->length - (size_t)_s_); \\`,
      `    ${etC} _ins_[] = {__VA_ARGS__}; size_t _ni_ = sizeof(_ins_) / sizeof(${etC}); \\`,
      `    Array_${et} _r_ = {NULL, 0, 0}; \\`,
      `    if (_dc_ > 0) { \\`,
      `        _r_.data = (${etC}*)_tsc_arr_data_alloc((size_t)_dc_ * sizeof(${etC})); \\`,
      `        memcpy(_r_.data, _a_->data + _s_, (size_t)_dc_ * sizeof(${etC})); \\`,
      `        _r_.length = (size_t)_dc_; _r_.capacity = (size_t)_dc_; \\`,
      `    } \\`,
      `    size_t _tail_ = _a_->length - (size_t)_s_ - (size_t)_dc_; \\`,
      `    size_t _new_len_ = (size_t)_s_ + _ni_ + _tail_; \\`,
      `    if (_new_len_ > _a_->capacity) { \\`,
      `        size_t _nc_ = _new_len_ * 2; \\`,
      `        _a_->data = (${etC}*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(${etC})); _a_->capacity = _nc_; \\`,
      `    } \\`,
      `    if (_ni_ != (size_t)_dc_) { \\`,
      `        memmove(_a_->data + _s_ + _ni_, _a_->data + _s_ + _dc_, _tail_ * sizeof(${etC})); \\`,
      `    } \\`,
      `    memcpy(_a_->data + _s_, _ins_, _ni_ * sizeof(${etC})); \\`,
      `    _a_->length = _new_len_; \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayShiftMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) {
      ctx._ensureOptStruct(`opt_${et}`, etC);
      return;
    }
    const name = `tsc_array_shift_${et}`;
    ctx._ensureOptStruct(`opt_${et}`, etC);
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr) ({ \\`,
      `    Array_${et} *_a_ = (arr); \\`,
      `    opt_${et} _r_ = {false, 0}; \\`,
      `    if (_a_->length > 0) { \\`,
      `        _r_ = (opt_${et}){true, _a_->data[0]}; \\`,
      `        memmove(_a_->data, _a_->data + 1, (_a_->length - 1) * sizeof(${etC})); \\`,
      `        _a_->length--; \\`,
      `    } \\`,
      `    _r_; \\`,
      `})`,
    ]);
}

export function _ensureArrayUnshiftMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_unshift_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, val) do { \\`,
      `    Array_${et} *_a_ = (arr); ${etC} _v_ = (val); \\`,
      `    if (_a_->length >= _a_->capacity) { \\`,
      `        size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; \\`,
      `        _a_->data = (${etC}*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(${etC})); _a_->capacity = _nc_; \\`,
      `    } \\`,
      `    memmove(_a_->data + 1, _a_->data, _a_->length * sizeof(${etC})); \\`,
      `    _a_->data[0] = _v_; _a_->length++; \\`,
      `} while(0)`,
    ]);
}

export function _ensureArrayRemoveMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_remove_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, idx) ({ \\`,
      `    Array_${et} *_a_ = (arr); size_t _i_ = (size_t)(idx); \\`,
      `    ${etC} _v_ = _a_->data[_i_]; \\`,
      `    memmove(_a_->data + _i_, _a_->data + _i_ + 1, (_a_->length - _i_ - 1) * sizeof(${etC})); \\`,
      `    _a_->length--; _v_; \\`,
      `})`,
    ]);
}

export function _ensureArraySetMacro(ctx: CodeGenContext, et: string, etC: string) {
    if (_RUNTIME_ET.has(et)) return;
    const name = `tsc_array_set_${et}`;
    ctx._emitArrayMacro(name, [
      `#define ${name}(arr, src, offset) do { \\`,
      `    Array_${et} *_d_ = (arr); Array_${et} _s_ = (src); size_t _off_ = (size_t)(offset); \\`,
      `    for (size_t _i_ = 0; _i_ < _s_.length && _off_ + _i_ < _d_->length; _i_++) \\`,
      `        _d_->data[_off_ + _i_] = _s_.data[_i_]; \\`,
      `} while(0)`,
    ]);
}
