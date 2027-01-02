import type { CodeGenContext } from '../../codegen.js';
// dispatch.ts
import type { Expression, ObjLitProp } from '@tsclang/ast';
import { isDecimal, resolveDecimalBase } from '../types/decimal.js';
import { _guardResultValue } from '../types/helpers.js';
import { _checkClassMember, _editDistance } from '../misc/emit-helpers.js';
import { _HAL_MEMBERS } from '../calls/stdlib.js';
import { _AVR_OBJ_MEMBERS } from '../calls/builtin.js';
import { heapArrayLitStore, borrowedElemRetains } from '../misc/arrays.js';

// Base expression for a heap-class member access on an Ident: the raw name
// (sync local), or self->name when the var was promoted into an async/gen
// state frame (#374d).
function _heapBaseName(ctx: CodeGenContext, name: string): string {
    return ctx._selfCtx?.promoted.has(name) ? `self->${name}` : name;
}

export function exprToC(ctx: CodeGenContext, node: Expression, lines: string[] = [], depth: number = 0): string {
    if (!node) return '0';
    ctx._currentNode = node;
    switch (node.kind) {
      case 'RawC': return node.code;
      case 'Literal': {
        if (node.litType === 'number' && ctx._expectedType && isDecimal(ctx._expectedType)) {
          return ctx.literalToCTyped(node, ctx._expectedType);
        }
        return ctx.literalToC(node);
      }

      case 'Ident': {
        if (node.name === 'keyof') throw ctx.errorCode('E414', node, { detail: '"keyof" can only be used in type position' });
        // Stored promise read as a value (#362 p.2): the deferred call has
        // not run, there is no C symbol to read — it must be awaited.
        if (ctx._deferredPromises?.has(node.name)) {
          throw ctx.errorCode('E415', node, {
            detail: `TypeError: stored promise '${node.name}' is used as a value — await it first: 'const v = await ${node.name}' (the deferred call starts at the first await)`,
          });
        }
        const kw: Record<string, string> = {
          'true': 'true', 'false': 'false', 'null': 'NULL',
          'undefined': 'NULL',
        };
        if (kw[node.name] !== undefined) return kw[node.name];
        // 'this' keyword: check scope first (extension methods alias it to '_self')
        if (node.name === 'this') {
          const thisSym = ctx.lookup('this');
          if (thisSym?._cAlias) return thisSym._cAlias;
          return 'self';
        }
        // Narrowed optional variable: x → x.value inside if(x != null) block
        if (ctx._narrowedVars?.has(node.name)) {
          const sym2 = ctx.lookup(node.name);
          if (sym2?.ctype === 'tsc_unknown' && ctx._narrowedUnknownVars?.has(node.name)) {
            const narrowedCtype = ctx._narrowedUnknownVars.get(node.name);
            if (narrowedCtype === '__array__' || narrowedCtype === '__object__') {
              return node.name;
            }
            if (!narrowedCtype) return node.name;
            const getter = ctx._unknownGetterFor(narrowedCtype);
            return `${getter}(&${node.name})`;
          }
          if (sym2?.ctype?.startsWith('opt_')) {
            ctx._checkMoved(sym2, node, node.name);
            // Promoted async/generator frame field: the value lives at
            // self->name, the narrow unwraps one level below it
            const base = ctx._selfCtx?.promoted?.has(node.name) ? `self->${node.name}` : node.name;
            return `${base}.value`;
          }
        }
        // Function reference (not a func-ptr variable): use mangled name.
        // Hoisting (#295 v2a): function-as-value forward reference — pull the
        // declaration on demand so funcName resolves.
        let sym = ctx.lookup(node.name);
        if (!sym && ctx._pendingFuncs?.size > 0 && ctx.tryPullPendingFunc(node.name)) {
          sym = ctx.lookup(node.name);
        }
        ctx._checkMoved(sym, node, node.name);
        if (sym?._mutQuarantined) {
          throw ctx.errorCode('E011', node, { name: node.name });
        }
        if (sym?.isWeak && !ctx._inWeakUpgrade) {
          throw ctx.errorCode('E022', node, { name: node.name });
        }
        if (sym?._cAlias) return sym._cAlias;
        // Catch-arm bindings alias the payload slot (or its `_base` slice) —
        // a bare use must name the storage, not the source-level parameter.
        if (sym?._alias) return sym._alias;
        if (sym?.funcName && !sym.funcPtr) return sym.funcName;
        // Async/generator self context: inlined consts → literal, promoted vars → self->name
        if (ctx._selfCtx) {
          if (ctx._selfCtx.inlined?.has(node.name)) return ctx._selfCtx.inlined.get(node.name)!;
          if (ctx._selfCtx.promoted?.has(node.name)) return `self->${node.name}`;
        }
        // Deferred anon struct used outside destructuring: materialize now
        if (sym?.deferredAnon && ctx._deferredAnons?.has(node.name)) {
          const { fields, init: _init } = ctx._deferredAnons.get(node.name)!;
          const ctype = sym.ctype;
          const fieldDecls = fields.map((f: { name: string; _ctype: string }) => `${f._ctype} ${f.name};`).join(' ');
          ctx.addTop(`typedef struct { ${fieldDecls} } ${ctype};`);
          ctx.addTop('');
          const initParts = ((_init as unknown as { props?: { key: string; value: Expression }[] } | null)?.props ?? []).map((pr: { key: string; value: Expression }) => `.${pr.key} = ${ctx.exprToC(pr.value, lines, depth)}`);
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${ctype} ${node.name} = {${initParts.join(', ')}};`);
          sym.deferredAnon = false;
          ctx._deferredAnons.delete(node.name);
        }
        // #298 s4: cell access goes through the env pointer named on the
        // symbol — the block env local ('env' or a renamed '_blk_envN') for
        // same-level cells, or the fn env param + `_outer` hop chain for
        // cells captured from enclosing closures/blocks.
        if (sym?._closureEnvVar) return `${sym._closureEnvLocal ?? 'env'}->${node.name}`;
        if (sym?._outerCell) return `env->${sym._cellPath ?? '_outer'}->${node.name}`;
        return node.name;
      }

      case 'Binary': return ctx.binaryToC(node, lines, depth);
      case 'Unary':  return ctx.unaryToC(node, lines, depth);
      case 'Assign': return ctx.assignToC(node, lines, depth) ?? '';
      case 'Ternary': {
        ctx._checkNoBareThrows(node.cond);
        ctx._checkNoBareThrows(node.yes);
        ctx._checkNoBareThrows(node.no);
        const c = ctx._truthyToC(node.cond, lines, depth);
        const yRaw = ctx.exprToC(node.yes, lines, depth);
        const n = ctx.exprToC(node.no, lines, depth);
        // Wrap nested ternary in yes-branch to avoid ambiguity
        const y = node.yes.kind === 'Ternary' ? `(${yRaw})` : yRaw;
        return `(${c}) ? ${y} : ${n}`;
      }

      case 'Member': {
        ctx._checkNoBareThrows(node.object);
        // W014 (#320): unchecked '.value'/'.error' on a Result box — the
        // inactive union field read. Warned once per variable per function
        // when no '.ok' read was collected for it.
        if (node.object.kind === 'Ident' && (node.prop === 'value' || node.prop === 'error')) {
          if (ctx.lookup(node.object.name)?.ctype?.startsWith('Result_')) {
            ctx._warnResultUnwrap(node, node.object.name, node.prop);
          }
        }
        // W015 (#347): a payload field of a discriminated union is read —
        // warn when no read of the tag field exists in the same function.
        if (node.object.kind === 'Ident') {
          const _duSym = ctx.lookup(node.object.name);
          const _duCls = _duSym?.ctype ? ctx.classes.get(_duSym.ctype) : null;
          if (_duCls?.isDiscriminatedUnion && _duCls.tagField && node.prop !== _duCls.tagField) {
            ctx._warnDiscriminatedUnwrap(node, node.object.name, node.prop, _duCls.tagField);
          }
        }
        // Namespace import: X.Foo → resolve Foo from namespace
        if (node.object.kind === 'Ident') {
          const nsSym = ctx.lookup(node.object.name);
          if (nsSym?._isNamespace) {
            const nsEntry = nsSym._namespaceExports?.[node.prop];
            if (nsEntry) {
              ctx.define(node.prop, nsEntry);
              if (nsEntry._cAlias) return nsEntry._cAlias;
              if (nsEntry.funcName && !nsEntry.funcPtr) return nsEntry.funcName;
              return node.prop;
            }
          }
        }
        // process.argv → _argv (array built in main from argc/argv)
        if (node.object.kind === 'Ident' && node.object.name === 'process' && node.prop === 'argv') {
          ctx._useArgcArgv = true;
          return '_argv';
        }
        // process.stdin / process.stdout / process.stderr (std/io)
        // #327: streams exist wherever a console transport exists — os targets
        // get fds, console_uart targets (avr/arm) get the UART/semihosting
        // stream; platforms with no channel at all (nes, genesis, ...) stay E300.
        if (ctx._stdIoImported && node.object.kind === 'Ident' && node.object.name === 'process') {
          if (ctx._cap('os') === false && !ctx._cap('console_uart')) {
            throw ctx.errorCode('E300', null, { detail: `'process.${node.prop}' is not available on ${ctx._targetName} targets` });
          }
          if (node.prop === 'stdin')  { ctx._lastSuppressConst = true; return 'tsc_stdin()'; }
          if (node.prop === 'stdout') { ctx._lastSuppressConst = true; return 'tsc_stdout()'; }
          if (node.prop === 'stderr') { ctx._lastSuppressConst = true; return 'tsc_stderr()'; }
        }
        // Math constants: Math.PI, Math.E, Math.SQRT2, etc.
        if (node.object.kind === 'Ident' && node.object.name === 'Math') {
          const mathConsts: Record<string, string> = {
            PI: 'M_PI', E: 'M_E', LN2: 'M_LN2', LN10: 'M_LN10',
            SQRT2: 'M_SQRT2', SQRT1_2: 'M_SQRT1_2',
            LOG2E: 'M_LOG2E', LOG10E: 'M_LOG10E',
          };
          if (mathConsts[node.prop]) {
            ctx.includes.add('#include <math.h>');
            return mathConsts[node.prop];
          }
        }
        // Number.* constants: type-specific integer limits + JS standard float constants
        if (node.object.kind === 'Ident' && node.object.name === 'Number') {
          // Type-specific integer limits (always available)
          const intLimits: Record<string, string> = {
            MAX_I8:  'INT8_MAX',  MIN_I8:  'INT8_MIN',
            MAX_I16: 'INT16_MAX', MIN_I16: 'INT16_MIN',
            MAX_I32: 'INT32_MAX', MIN_I32: 'INT32_MIN',
            MAX_I64: 'INT64_MAX', MIN_I64: 'INT64_MIN',
            MAX_U8:  'UINT8_MAX', MAX_U16: 'UINT16_MAX',
            MAX_U32: 'UINT32_MAX', MAX_U64: 'UINT64_MAX',
          };
          if (intLimits[node.prop]) return intLimits[node.prop];

          // Type-specific float limits (f32/f64)
          if (node.prop === 'F32_MIN') { ctx.includes.add('#include <float.h>'); return 'FLT_MIN'; }
          if (node.prop === 'F32_MAX') { ctx.includes.add('#include <float.h>'); return 'FLT_MAX'; }
          if (node.prop === 'F64_MIN') { ctx.includes.add('#include <float.h>'); return 'DBL_MIN'; }
          if (node.prop === 'F64_MAX') { ctx.includes.add('#include <float.h>'); return 'DBL_MAX'; }

          // Decimal limits (d8/d16/d32/d64): scaled integers in C — the same
          // raw values a decimal literal emits (d8 scale 100, d16 scale 100,
          // d32 scale 10000, d64 scale 10000000000).
          const decimalConsts: Record<string, string> = {
            D8_MIN:  '(-127)',  D8_MAX:  '127',
            D16_MIN: '(-32767)', D16_MAX: '32767',
            D32_MIN: '(-2147483647)', D32_MAX: '2147483647',
            D64_MIN: '(-9223372036854775807LL - 1)', D64_MAX: '9223372036854775807LL',
          };
          if (decimalConsts[node.prop]) return decimalConsts[node.prop];

          // Platform-sized constants
          if (node.prop === 'CHAR_MIN')  { ctx.includes.add('#include <limits.h>'); return 'CHAR_MIN'; }
          if (node.prop === 'CHAR_MAX')  { ctx.includes.add('#include <limits.h>'); return 'CHAR_MAX'; }
          if (node.prop === 'ISIZE_MIN') { ctx.includes.add('#include <stddef.h>'); return 'PTRDIFF_MIN'; }
          if (node.prop === 'ISIZE_MAX') { ctx.includes.add('#include <stddef.h>'); return 'PTRDIFF_MAX'; }
          if (node.prop === 'USIZE_MAX') { ctx.includes.add('#include <stddef.h>'); return 'SIZE_MAX'; }

          // #314: MAX_VALUE/MIN_VALUE are always the JS f64 boundaries —
          // independent of defaultNumber (TS: Number.MAX_VALUE is a double).
          // MIN_VALUE is the smallest positive denormal (5e-324), NOT the
          // C DBL_MIN (smallest normalized 2.2e-308).
          if (node.prop === 'MAX_VALUE') { ctx.includes.add('#include <float.h>'); return 'DBL_MAX'; }
          if (node.prop === 'MIN_VALUE') { ctx.includes.add('#include <float.h>'); return '__DBL_DENORM_MIN__'; }

          // MAX/MIN alias the defaultNumber type's boundaries
          if (node.prop === 'MAX') {
            const defaultNum = ctx._optsDefaultNumber ?? 'f64';
            switch (defaultNum) {
              case 'i8':  return 'INT8_MAX';
              case 'i16': return 'INT16_MAX';
              case 'i32': return 'INT32_MAX';
              case 'i64': return 'INT64_MAX';
              case 'u8':  return 'UINT8_MAX';
              case 'u16': return 'UINT16_MAX';
              case 'u32': return 'UINT32_MAX';
              case 'u64': return 'UINT64_MAX';
              case 'd8':  return '127';
              case 'd16': return '32767';
              case 'd32': return '2147483647';
              case 'd64': return '9223372036854775807LL';
              case 'f32': { ctx.includes.add('#include <float.h>'); return 'FLT_MAX'; }
              case 'f64': { ctx.includes.add('#include <float.h>'); return 'DBL_MAX'; }
              default:    { ctx.includes.add('#include <float.h>'); return 'DBL_MAX'; }
            }
          }

          if (node.prop === 'MIN') {
            const defaultNum = ctx._optsDefaultNumber ?? 'f64';
            switch (defaultNum) {
              case 'i8':  return 'INT8_MIN';
              case 'i16': return 'INT16_MIN';
              case 'i32': return 'INT32_MIN';
              case 'i64': return 'INT64_MIN';
              case 'u8':  return '0';
              case 'u16': return '0';
              case 'u32': return '0';
              case 'u64': return '0';
              case 'd8':  return '(-127)';
              case 'd16': return '(-32767)';
              case 'd32': return '(-2147483647)';
              case 'd64': return '(-9223372036854775807LL - 1)';
              case 'f32': { ctx.includes.add('#include <float.h>'); return 'FLT_MIN'; }
              case 'f64': { ctx.includes.add('#include <float.h>'); return 'DBL_MIN'; }
              default:    { ctx.includes.add('#include <float.h>'); return 'DBL_MIN'; }
            }
          }

          // Integer safe limits (no float.h needed)
          if (node.prop === 'MAX_SAFE_INTEGER') return '9007199254740991LL';
          if (node.prop === 'MIN_SAFE_INTEGER') return '(-9007199254740991LL)';

          // Other float constants (always float-based, independent of defaultNumber)
          const floatConsts: Record<string, string> = {
            EPSILON:           'DBL_EPSILON',
            POSITIVE_INFINITY: 'INFINITY',
            NEGATIVE_INFINITY: '(-INFINITY)',
            NaN:               'NAN',
          };
          if (floatConsts[node.prop]) {
            ctx.includes.add('#include <float.h>');
            return floatConsts[node.prop];
          }
          throw ctx.errorCode('E419', node, { detail: `TypeError: 'Number.${node.prop}' is not a known constant` });
        }
        const sym = node.object.kind === 'Ident' ? ctx.lookup(node.object.name) : null;
        const objName = node.object.kind === 'Ident' ? node.object.name : '';
        if (sym?._mutQuarantined) {
          throw ctx.errorCode('E011', node, { name: objName });
        }
        if (sym?.ctype === 'tsc_unknown' && ctx._narrowedUnknownVars?.has(objName)) {
          const _nc = ctx._narrowedUnknownVars.get(objName);
          if (_nc === '__array__') throw ctx.errorCode('E105', node, { detail: `cannot access '.${node.prop}' on '${objName}' after typeof "array"; use '${objName} as Array<T>' first` });
          if (_nc === '__object__') throw ctx.errorCode('E105', node, { detail: `cannot access '.${node.prop}' on '${objName}' after typeof "object"; use '${objName} as ClassName' first` });
        }
        // Channel<T>.length / .capacity → tsc_channel_length/capacity_T(ch._inner)
        if (sym?._isChannel && (node.prop === 'length' || node.prop === 'capacity')) {
          const ident = sym._channelIdent;
          const objC = ctx.exprToC(node.object, lines, depth);
          const fn = node.prop === 'length' ? 'length' : 'capacity';
          return `tsc_channel_${fn}_${ident}(${objC}._inner)`;
        }
        if (sym?._isDataView || sym?.ctype === 'DataView') {
          const objC = node.object.kind === 'Ident' ? node.object.name : ctx.exprToC(node.object, lines, depth);
          if (node.prop === 'byteLength') return `(size_t)${objC}.byte_length`;
          if (node.prop === 'byteOffset') return `(size_t)${objC}.byte_offset`;
        }
        ctx._checkMoved(sym, node, objName);
        ctx._checkFieldMoved(sym, node.prop, node, objName);
        // Closure-captured class object: the sym keeps the value ctype, but
        // the C base is the env pointer slot (env->e is `Cls *`). Inherited
        // fields route through ->_base like the alias path below; own fields
        // of captured class objects stay on the generic fallback (documented
        // gap — pointer-vs-dot for own fields is not yet wired here).
        if (sym?._closureEnvVar && sym?.ctype) {
          // Captured class slots carry the pointer ctype (`Cls *`, see the
          // env define) — normalize before the class lookup
          const _capT = sym.ctype.endsWith(' *') ? sym.ctype.slice(0, -2) : sym.ctype;
          _checkClassMember(ctx, _capT, node.prop, node);
          const capCls = ctx.classes.get(_capT);
          const isOwn = capCls?.fields?.some((f: { name: string }) => f.name === node.prop);
          if (!isOwn && (capCls?.superClass || capCls?._isThrowsClass)) {
            return `${sym._closureEnvLocal ?? 'env'}->${objName}->_base.${node.prop}`;
          }
        }
        // Error subclass: e.message → _err_0._base.message (parent fields via _base)
        if (sym?._alias && sym?.ctype) {
          // `catch (e: Error)` binds the TscError itself — message is its own
          // direct field and TscError is not a user class in ctx.classes, so
          // the _base hop below must not apply (#357)
          if (sym.ctype === 'TscError') {
            _checkClassMember(ctx, 'TscError', node.prop, node);
            return `${sym._alias}.${node.prop}`;
          }
          _checkClassMember(ctx, sym.ctype, node.prop, node);
          const errClass = ctx.classes.get(sym.ctype);
          const isOwnField = errClass?.fields?.some((f: { name: string }) => f.name === node.prop);
          if (!isOwnField) {
            // Field is on parent (TscError._base): route through _alias._base.prop
            return `${sym._alias}._base.${node.prop}`;
          }
          return `${sym._alias}.${node.prop}`;
        }
        // Check private field access from outside the class
        if (sym?.ctype) {
          const classDef = ctx.classes.get(sym.ctype);
          const field = classDef?.fields?.find((f: { name: string; modifiers?: string[] }) => f.name === node.prop);
            if (field?.modifiers?.includes('private')) {
            // We are inside the class if 'this' or 'self' in scope has the same ctype
            const thisSym = ctx.lookup('this') ?? ctx.lookup('self');
            const inMethod = thisSym?.ctype === sym.ctype;
            if (!inMethod) {
              throw ctx.errorCode('E419', node, { detail: `"${node.prop}" is private and not accessible from outside the class` });
            }
          }
        }
        // Rest param: .length → args_count
        if (sym?.rest && node.prop === 'length') {
          return sym.countVar ?? `${objName}_count`;
        }
        // Fixed-size array: .length → compile-time constant
        if (sym?.isFixedArray && node.prop === 'length') {
          return `(size_t)${sym.arraySize}`;
        }
        // PinMode enum (std/hal): PinMode.OUTPUT → TSC_PINMODE_OUTPUT.
        // #472: closed member set with a user-symbol guard — an unknown
        // name is E419, not a verbatim TSC_PINMODE_<X> that gcc rejects
        // as undeclared.
        if (node.object.kind === 'Ident' && node.object.name === 'PinMode'
            && !ctx.lookup('PinMode') && !ctx.classes.has('PinMode')) {
          const pm: Record<string, string> = { INPUT: 'TSC_PINMODE_INPUT', OUTPUT: 'TSC_PINMODE_OUTPUT', INPUTPULLUP: 'TSC_PINMODE_INPUTPULLUP' };
          const _pmHit = pm[node.prop];
          if (!_pmHit) {
            const _pmKnown = Object.keys(pm);
            let _sug: string | null = null;
            let _best = 3; // max edit distance for a suggestion (E130 convention)
            for (const m of _pmKnown) {
              const d = _editDistance(node.prop, m);
              if (d < _best) { _best = d; _sug = m; }
            }
            throw ctx.errorCode('E419', node, {
              detail: `std/hal: PinMode.${node.prop} is not a PinMode member (known: ${_pmKnown.join(', ')})`
                + (_sug ? ` — did you mean '${_sug}'?` : ''),
            });
          }
          return _pmHit;
        }
        // #472: std/hal and std/avr namespaces in value position — a member
        // without its call (const b = DMA.busy, if (avr.sleep)). These names
        // are never scope symbols, so the generic fallback would emit the
        // dotted name verbatim into C. Every member is call-only (no C
        // symbol exists for it): a known name gets the call-only diagnostic,
        // an unknown one the not-a-member list. Lookup guards as in #469:
        // a user-declared symbol of the same name keeps normal handling.
        if (node.object.kind === 'Ident') {
          const _nsSym = ctx.lookup(node.object.name);
          const _halKnown = ctx._stdHalImported && !_nsSym ? _HAL_MEMBERS[node.object.name] : null;
          const _avrKnown = _nsSym?._isAvrObj ? _AVR_OBJ_MEMBERS[node.object.name] : null;
          const _nsKnown = _halKnown ?? _avrKnown;
          if (_nsKnown) {
            const _ns = _avrKnown ? 'std/avr' : 'std/hal';
            if (_nsKnown.includes(node.prop)) {
              throw ctx.errorCode('E419', node, {
                detail: `${_ns}: ${node.object.name}.${node.prop} is call-only — write '${node.object.name}.${node.prop}()'`,
              });
            }
            let _nsSug: string | null = null;
            let _nsBest = 3; // max edit distance for a suggestion (E130 convention)
            for (const m of _nsKnown) {
              const d = _editDistance(node.prop, m);
              if (d < _nsBest) { _nsBest = d; _nsSug = m; }
            }
            throw ctx.errorCode('E419', node, {
              detail: `${_ns}: ${node.object.name}.${node.prop} is not a${_avrKnown ? 'n avr' : ' HAL'} member (known: ${_nsKnown.join(', ')})`
                + (_nsSug ? ` — did you mean '${_nsSug}'?` : ''),
            });
          }
        }
        // Enum member access: Direction.North → Direction_North
        if (node.object.kind === 'Ident') {
          const enumDef = ctx.classes.get(node.object.name);
          if (enumDef?.isEnum) return `${enumDef._cname ?? node.object.name}_${node.prop}`;
          // Labeled tuple field access: p.x → p._0 (look up via symbol type)
          const symForLabel = ctx.lookup(node.object.name);
          const tupleDef3 = symForLabel ? ctx.classes.get(symForLabel.ctype!) : null;
          if (tupleDef3?.isTuple) {
            const field = tupleDef3.fields?.find((f) => f.label === node.prop);
            if (field) {
        const objC = ctx.exprToC(node.object, lines, depth);
              return `${objC}.${field.name}`;
            }
          }
        }
        // Heap pointer var: p.field → p->field (heap class is already a pointer).
        // The raw name skips exprToC's narrowing — but a promoted async field
        // lives in the state frame, so it must read self->p (#374d).
        if (sym?._isHeap) {
          _checkClassMember(ctx, sym.ctype?.replace(' *', '') ?? '', node.prop, node);
          const rawName = node.object.kind === 'Ident' ? _heapBaseName(ctx, node.object.name) : ctx.exprToC(node.object, lines, depth);
          return `${rawName}->${node.prop}`;
        }
        const symType = sym?.ctype?.replace(' *', '');
        // #399 stage 1: pool refs are P* — same member-access shape as @heap
        if ((ctx.classes.get(symType!)?._isHeap || ctx.classes.get(symType!)?._isPool) && sym?.ctype?.endsWith(' *')) {
          _checkClassMember(ctx, symType!, node.prop, node);
          const rawName = node.object.kind === 'Ident' ? _heapBaseName(ctx, node.object.name) : ctx.exprToC(node.object, lines, depth);
          return `${rawName}->${node.prop}`;
        }
        const objC = ctx.exprToC(node.object, lines, depth);
        // String.bytes → Slice_u8 {.ptr = data, .length = length}
        if (node.prop === 'bytes') {
          const objType3 = ctx.inferType(node.object);
          if (objType3 === 'String') {
            ctx._ensureSliceU8Struct();
            return `{.ptr = (uint8_t *)${objC}.data, .length = ${objC}.length}`;
          }
        }
        const isPtr = sym?.isPointer;
        // Inherited field access: if prop not in own fields, check base class
        const symCls = sym ? ctx.classes.get(sym.ctype!) : null;
        if (symCls?.superClass && symCls.fields && !symCls.fields.some((f: { name: string }) => f.name === node.prop)) {
          const baseCls = ctx.classes.get(symCls.superClass);
          if (baseCls?.fields?.some((f: { name: string }) => f.name === node.prop)) {
            return isPtr ? `${objC}->_base.${node.prop}` : `${objC}._base.${node.prop}`;
          }
        }
        // Throws class: .message → ._base.message
        if (symCls?._isThrowsClass && node.prop === 'message') {
          return isPtr ? `${objC}->_base.message` : `${objC}._base.message`;
        }
        // AbortController.signal / AbortSignal.aborted
        if (sym?.ctype === 'TscAbortController' && node.prop === 'signal') {
          return `${objC}.signal`;
        }
        if (sym?.ctype === 'TscAbortSignal *' && node.prop === 'aborted') {
          return `tsc_abort_signal_aborted(${objC})`;
        }
        // URL field access — u.search after mutation → tsc_url_search(&u)
        if (ctx._stdUrlImported && sym?._isURL) {
          const _urlMutatedFields = ['search'];
          if (_urlMutatedFields.includes(node.prop)) {
            return `tsc_url_search(&${objName})`;
          }
        }
        if (!sym) {
          const inferredType = ctx.inferType(node.object);
          // Inherited field on a non-Ident base (h.last.message, arr[0].message,
          // env->e->message in lambdas): classes embed their superclass as the
          // leading _base member — same routing as the sym-based path above
          const _ptrBase = inferredType?.endsWith(' *') ?? false;
          const _baseCls = inferredType ? ctx.classes.get(_ptrBase ? inferredType.slice(0, -2) : inferredType) : null;
          if (_baseCls?.fields && !_baseCls.fields.some((f: { name: string }) => f.name === node.prop)
              && (_baseCls.superClass || _baseCls._isThrowsClass)) {
            return _ptrBase ? `${objC}->_base.${node.prop}` : `${objC}._base.${node.prop}`;
          }
          if (inferredType?.endsWith(' *')) {
            _checkClassMember(ctx, inferredType.slice(0, -2), node.prop, node);
            return `${objC}->${node.prop}`;
          }
        }
        // #359: last line of defence for the generic dot/arrow fallback — a
        // member the statically-known class does not declare would emit
        // uncompilable C ("no member named ...") with no diagnostic.
        {
          const t = sym?.ctype ?? ctx.inferType(node.object);
          const norm = t?.endsWith(' *') ? t.slice(0, -2) : t;
          if (norm && ctx.classes.has(norm)) _checkClassMember(ctx, norm, node.prop, node);
        }
        // `new Foo()` of a ctor-less class emits a brace initializer (`{0}` or
        // `{ .v = ... }` field defaults) — not a valid member-access base.
        // Wrap it in a C99 compound literal so `new Foo().v` works.
        let base = objC;
        if (node.object.kind === 'New' && objC.startsWith('{')) {
          const t = ctx.inferType(node.object);
          const cname = ctx.classes.get(t)?._cname ?? t;
          base = `((${cname})${objC})`;
        }
        return isPtr ? `${base}->${node.prop}` : `${base}.${node.prop}`;
      }

      case 'Index': {
        ctx._checkNoBareThrows(node.object);
        ctx._checkNoBareThrows(node.index);
        if (node.object.kind === 'Ident') {
          const _idxQSym = ctx.lookup(node.object.name);
          if (_idxQSym?._mutQuarantined) {
            throw ctx.errorCode('E011', node, { name: node.object.name });
          }
          if (_idxQSym?.ctype === 'tsc_unknown' && ctx._narrowedUnknownVars?.has(node.object.name)) {
            const _nc = ctx._narrowedUnknownVars.get(node.object.name);
            if (_nc === '__array__') throw ctx.errorCode('E105', node, { detail: `cannot index '${node.object.name}' after typeof "array"; use '${node.object.name} as Array<T>' first` });
            if (_nc === '__object__') throw ctx.errorCode('E105', node, { detail: `cannot index '${node.object.name}' after typeof "object"; use '${node.object.name} as ClassName' first` });
          }
        }
        // req.params["key"] → tsc_request_param(req, STR_LIT("key"))
        if (ctx._stdNetImported && node.object.kind === 'Member' && node.object.prop === 'params') {
          const reqSym = node.object.object.kind === 'Ident' ? ctx.lookup(node.object.object.name) : null;
          if (reqSym?.ctype === 'TscRequest *') {
            const reqC = ctx.exprToC(node.object.object, lines, depth);
            const keyC = ctx.exprToC(node.index, lines, depth);
            return `tsc_request_param(${reqC}, ${keyC})`;
          }
        }
        const objType = ctx.inferType(node.object);
        const tupleDef = ctx.classes.get(objType);
        // Tuple index access: pair[0] → pair._0
        if (tupleDef?.isTuple && node.index.kind === 'Literal' && node.index.litType === 'number') {
          const objC = ctx.exprToC(node.object, lines, depth);
          return `${objC}._${node.index.value}`;
        }
        const obj = ctx.exprToC(node.object, lines, depth);
        // Detect negative literal index: -1 or -(literal)
        const negLitVal = (idx: Expression): number | null => {
          if (idx.kind === 'Literal' && idx.litType === 'number' && parseFloat(idx.value) < 0)
            return Math.abs(parseFloat(idx.value));
          if (idx.kind === 'Unary' && idx.op === '-' && idx.expr.kind === 'Literal' && idx.expr.litType === 'number')
            return parseFloat(idx.expr.value);
          return null;
        };
        const negVal = negLitVal(node.index);
        const isNegLit = negVal !== null;
        // Array subscripts must be integers in C: a `number`-typed index
        // variable (double under defaultNumber=f64) needs an explicit cast —
        // TS allows float-typed index expressions, the C compiler does not.
        // Literal indices are emitted verbatim (already integral text).
        const _idxToInt = (idxExpr: Expression, idxC: string): string => {
          if (idxExpr.kind === 'Literal' && idxExpr.litType === 'number') return idxC;
          const _t = ctx.inferType(idxExpr);
          return _t === 'double' || _t === 'float' ? `(size_t)(${idxC})` : idxC;
        };
        // Pointer to Array (Ref<T[]>): const Array_X * → obj->data[i]
        const _ptrArr = objType?.match(/^(?:const )?Array_(\w+) \*$/);
        if (_ptrArr) {
          if (isNegLit) return `${obj}->data[${obj}->length - ${negVal}]`;
          const idx = ctx.exprToC(node.index, lines, depth);
          return `${obj}->data[${_idxToInt(node.index, idx)}]`;
        }
        // Array_T indexing: arr[i] → arr.data[i], arr[-1] → arr.data[arr.length - 1]
        if (objType?.startsWith('Array_')) {
          if (isNegLit) {
            return `${obj}.data[${obj}.length - ${negVal}]`;
          }
          const idx = ctx.exprToC(node.index, lines, depth);
          // Compile-time OOB: literal index >= known array size → use checked access
          const arrSym = node.object.kind === 'Ident' ? ctx.lookup(node.object.name) : null;
          if (node.index.kind === 'Literal' && arrSym?.arraySize != null) {
            const idxVal = parseFloat(node.index.value);
            if (!isNaN(idxVal) && idxVal >= arrSym.arraySize) {
              const elemIdent = arrSym.elemType ?? objType.slice(6);
              // Element types without a runtime.h macro (user classes) get a
              // generated twin — an undeclared one is invalid C
              ctx._ensureArrayGetCheckedMacro(elemIdent, objType, ctx._arrIdentToCType(elemIdent));
              return `tsc_array_get_checked_${elemIdent}(${obj}, ${idx})`;
            }
          }
          return `${obj}.data[${_idxToInt(node.index, idx)}]`;
        }
        // Slice_T / MutSlice_T indexing: s[i] → s.ptr[i]
        if (objType?.startsWith('Slice_') || objType?.startsWith('MutSlice_')) {
          const idx = ctx.exprToC(node.index, lines, depth);
          return isNegLit ? `${obj}.ptr[${obj}.length - ${negVal}]` : `${obj}.ptr[${_idxToInt(node.index, idx)}]`;
        }
        // Buffer indexing: buf[i] → buf.data[i]
        if (objType === 'Buffer' || objType === 'DataView') {
          const idx = ctx.exprToC(node.index, lines, depth);
          return `${obj}.data[${_idxToInt(node.index, idx)}]`;
        }
        // String indexing: s[i] → (uint8_t)TSC_STRING_GET_CHAR(s, i)
        if (objType === 'String') {
          if (isNegLit) {
            const n = negVal;
            return `(uint8_t)TSC_STRING_GET_CHAR(${obj}, ${obj}.length - ${n})`;
          }
          const idx = ctx.exprToC(node.index, lines, depth);
          return `(uint8_t)TSC_STRING_GET_CHAR(${obj}, ${_idxToInt(node.index, idx)})`;
        }
        const idx = ctx.exprToC(node.index, lines, depth);
        return `${obj}[${_idxToInt(node.index, idx)}]`;
      }

      case 'RangeIndex': {
        ctx._checkNoBareThrows(node.object);
        ctx._checkNoBareThrows(node.start);
        ctx._checkNoBareThrows(node.end);
        const obj = ctx.exprToC(node.object, lines, depth);
        const objType2 = ctx.inferType(node.object);
        if (node.object.kind === 'Ident' && objType2 !== 'String') {
          const _riSym = ctx.lookup(node.object.name);
          if (_riSym) ctx._trackRefBorrow(_riSym);
        }
        const start = node.start ? ctx.exprToC(node.start, lines, depth) : null;
        const end   = node.end   ? ctx.exprToC(node.end,   lines, depth) : null;
        // Compute length as literal if both bounds are numeric literals
        const litLen = (startNode: Expression | null | undefined, endNode: Expression | null | undefined): string | null => {
          if (startNode && endNode &&
              startNode.kind === 'Literal' && startNode.litType === 'number' &&
              endNode.kind === 'Literal' && endNode.litType === 'number') {
            return String(parseFloat(endNode.value) - parseFloat(startNode.value));
          }
          return null;
        };
        if (objType2 === 'String') {
          const dataExpr   = start ? `${obj}.data + ${start}` : `${obj}.data`;
          const staticLen  = litLen(node.start, node.end);
          const lenExpr    = staticLen ? staticLen :
                             (start && end)  ? `${end} - ${start}` :
                             (start && !end) ? `${obj}.length - ${start}` :
                             (end && !start) ? end : `${obj}.length`;
          return `{.data = ${dataExpr}, .length = ${lenExpr}, .capacity = 0}`;
        }
        // Array range: arr[start..end] → same struct init
        const dataExpr = start ? `${obj}.data + ${start}` : `${obj}.data`;
        const lenExpr  = (start && end)  ? `${end} - ${start}` :
                         (start && !end) ? `${obj}.length - ${start}` :
                         (end && !start) ? end : `${obj}.length`;
        return `{.data = ${dataExpr}, .length = ${lenExpr}, .capacity = 0}`;
      }

      case 'TemplateLit': {
        return ctx._templateToC(node, lines, depth);
      }

      case 'Call': {
        return ctx.callToC(node, lines, depth);
      }

      case 'New': {
        return ctx.newToC(node, lines, depth);
      }

      case 'ArrayLit': {
        for (const el of node.elems ?? []) ctx._checkNoBareThrows(el.expr ?? el);
        const elems = node.elems.filter((e: { spread?: boolean }) => !e.spread);
        let elemType;
        if (ctx._expectedType?.startsWith('Array_')) {
          elemType = ctx._arrIdentToCType(ctx._expectedType.slice(6));
        }
        if (!elemType) elemType = elems.length ? ctx.inferType(elems[0].expr) : null;
        if (elemType === 'String *') elemType = 'String';
        if (!elemType) elemType = 'int32_t';
        if (!ctx._expectedType?.startsWith('Array_')) {
          // E120 for inferred literals — shared with the vardecl interceptor
          ctx._checkLitMixed(node, elems);
        }
        // #361: @heap class elements name the bare class (Array_Node) — see
        // _arrayElemIdent. elemType stays the C pair (`Node *`).
        const arrType = `Array_${ctx._arrayElemIdent(elemType)}`;
        ctx._ensureArrayStruct(arrType, elemType);
        // Empty literal: NULL storage. A zero-length C array (`T x[] = {}`)
        // has static storage — a later `push` would realloc a non-heap
        // pointer (UB, crashes on Windows). NULL reallocs cleanly.
        if (elems.length === 0) {
          return `(${arrType}){.data = NULL, .length = 0, .capacity = 0}`;
        }
        const dataVar = `_arr_data_${ctx.tempCount++}`;
        const prevExpected = ctx._expectedType;
        if (ctx._expectedType?.startsWith('Array_')) {
          // #394: a nested array literal item must see ITS OWN array type:
          // ArrayLit peels one `Array_` layer off _expectedType, so handing
          // out this array's own ident (arrType) left nested literals one
          // level too shallow (the innermost [1, 2] of a number[][][] typed
          // its elements Array_i32 instead of int32_t).
          ctx._expectedType = elemType.startsWith('Array_') ? elemType : arrType;
        } else if (resolveDecimalBase(ctx, elemType)) {
          ctx._expectedType = resolveDecimalBase(ctx, elemType);
        }
        const items = elems.map((e: { expr: Expression }) => {
          let c = ctx.exprToC(e.expr, lines, depth);
          if (e.expr.kind === 'Ident') {
            const sym = ctx.lookup(e.expr.name);
            if (sym?.ctype === 'String *' && elemType === 'String') return `(*${c})`;
          }
          if (elemType === 'tsc_unknown') {
            const _argType = ctx.inferType(e.expr);
            if (_argType !== 'tsc_unknown') {
              ctx._ensureUnknownStruct();
              const _packer = ctx._unknownPackerFor(_argType);
              c = `${_packer}(${c})`;
            }
          }
          if (ctx._isOptType(elemType)) {
            c = ctx._wrapOptValue(c, e.expr, elemType);
          }
          return c;
        });
        ctx._expectedType = prevExpected;
        if (ctx._inAsyncFunc) {
          // #394 Ф2b: heap-back the literal through a top-level helper — the
          // old `static` + capacity=0 store handed a pushing callee realloc()
          // of a static pointer (UB) and aliased one store across loop
          // iterations. A statement-free `_arrlit_N()` call survives every
          // async evaluation context (conditions, discarded pre-lines via
          // _selfE), while the owning handle satisfies "capacity > 0 ⇒ heap
          // data" for push growth and death-site frees. Elements must be
          // pure expressions — the same constraint the static store already
          // had. Borrowed string/class slots get the #396/#388 retains.
          // #406 (W018): the alloc lands in a top-level helper, but the call
          // (and thus the allocation) happens at this literal's position —
          // in a loop body that is ring-pool churn per iteration.
          ctx._warnHeapLiteralInLoop(node, 'array literal');
          const fn = `_arrlit_${ctx.tempCount++}`;
          const n = items.length;
          ctx.topLevel.push(`static inline ${arrType} ${fn}(void) {`);
          ctx.topLevel.push(`    ${elemType} _b_[] = {${items.join(', ')}};`);
          ctx.topLevel.push(`    ${elemType} *_d_ = (${elemType}*)_tsc_arr_data_alloc(${n} * sizeof(${elemType}));`);
          ctx.topLevel.push(`    memcpy(_d_, _b_, ${n} * sizeof(${elemType}));`);
          ctx.topLevel.push(`    ${arrType} _r_ = {.data = _d_, .length = ${n}, .capacity = ${n}};`);
          borrowedElemRetains(ctx, node, elemType, '_r_', (l: string) => ctx.topLevel.push(`    ${l}`));
          ctx.topLevel.push(`    return _r_;`);
          ctx.topLevel.push(`}`);
          return `${fn}()`;
        }
        if (ctx._inHoistedLambda) {
          // #394: allocate through the fail-fast counting wrapper — the
          // store is freed by tsc_array_free (capacity > 0 ⇒ heap data).
          // #406 (W018): the lambda is generated at its syntactic position,
          // so _loopDepth reflects the declaration site.
          ctx._warnHeapLiteralInLoop(node, 'array literal');
          lines.push(`${elemType} *${dataVar} = (${elemType}*)_tsc_arr_data_alloc(${elems.length} * sizeof(${elemType}));`);
          const assignItems = elems.map((e: { expr: Expression }, i: number) => {
            const c = ctx.exprToC(e.expr, lines, depth);
            if (e.expr.kind === 'Ident') {
              const sym = ctx.lookup(e.expr.name);
              if (sym?.ctype === 'String *' && elemType === 'String') return `${dataVar}[${i}] = (*${c})`;
            }
            return `${dataVar}[${i}] = ${c}`;
          });
          for (const ai of assignItems) lines.push(`${ai};`);
          return `(${arrType}){.data = ${dataVar}, .length = ${elems.length}, .capacity = ${elems.length}}`;
        }
        // #394 Ф2: expression-position literals are heap-backed — the handle
        // can reach any death site (callee push reallocs, callee param free,
        // return, field store), and the runtime invariant "capacity > 0 ⇒
        // heap data" lets each of them act unconditionally. A stack buffer
        // here was UB at both ends (see expr-lit-arg-push). Borrowed elements
        // get the #396/#388 per-slot retain; the consumer's free macro
        // releases them back.
        const comp = heapArrayLitStore(ctx, items, elemType, (l: string) => lines.push(l), node);
        const tmp = `_arrlit_${ctx.tempCount++}`;
        lines.push(`${arrType} ${tmp} = ${comp};`);
        borrowedElemRetains(ctx, node, elemType, tmp, (l: string) => lines.push(l));
        return tmp;
      }

      case 'ObjLit': {
        for (const p of node.props ?? []) {
          if (p.value) ctx._checkNoBareThrows(p.value);
          if (p.expr) ctx._checkNoBareThrows(p.expr);
        }
        if (node.props.length === 0) {
          throw ctx.errorCode('E414', node, { detail: 'empty object literal is forbidden; use a typed variable or Map<K, V>' });
        }
        const spreads = node.props.filter((p: { spread?: boolean }) => p.spread);
        const explicit = node.props.filter((p: { spread?: boolean; computed?: boolean }) => !p.spread && !p.computed);
        // If there are spread elements, expand struct fields inline
        if (spreads.length > 0) {
          const explicitMap = new Map(explicit.map((p: ObjLitProp) => [String(p.key), p.value]));
          const resultProps: [string, string, boolean][] = [];
          for (const sp of spreads) {
            const srcC = ctx.exprToC(sp.expr!, lines, depth);
            const srcType = ctx.inferType(sp.expr);
            const cls = ctx.classes.get(srcType);
            if (cls?.fields) {
              const stringFields: string[] = [];
              for (const f of cls.fields) {
                if (!explicitMap.has(f.name)) {
                  const ftype = f._ctype || (f.typeAnn ? ctx.resolveType(f.typeAnn) : null);
                  resultProps.push([f.name, `${srcC}.${f.name}`, true]);
                  if (ftype === 'String') {
                    stringFields.push(f.name);
                  }
                }
              }
              if (stringFields.length > 0) {
                const I = ' '.repeat(ctx.indent * depth);
                for (const fn of stringFields) {
                  lines.push(`${I}tsc_string_retain(${srcC}.${fn});`);
                }
              }
              if (sp.expr?.kind === 'Ident') {
                const srcSym = ctx.lookup(sp.expr.name);
                if (srcSym && srcSym.varKind !== 'const') {
                  srcSym._moved = true;
                  const srcName = sp.expr.name;
                  ctx._pushPostStmtCleanup(`memset(&${srcName}, 0, sizeof(${srcType}));`);
                }
              }
            }
          }
          for (const [key, val] of explicitMap) {
            resultProps.push([key, ctx.exprToC(val!, lines, depth), false]);
          }
          const props = resultProps.map(([k, v]) => `.${k} = ${v}`);
          return props.length > 0 ? `{${props.join(', ')}}` : `{}`;
        }
        // Struct-typed context: scalar field literals must honour the field's
        // C type — `key: 'a'` in a KeyEvent (char field) is the character
        // code, not STR_LIT. _expectedType carries the annotation from the
        // declaration site (vardecl sets it before exprToC(init)).
        const _litFields = new Map<string, string>();
        if (ctx._expectedType) {
          const _expDef = ctx.classes.get(ctx._expectedType);
          if (_expDef?.fields) {
            for (const f of _expDef.fields) {
              if (typeof f !== 'string') {
                const ft = f.ctype ?? f._ctype ?? (f.typeAnn ? ctx.resolveType(f.typeAnn) : null);
                if (ft) _litFields.set(f.name, ft);
              }
            }
          }
        }
        // Discriminated union tag: the tag field is initialised from its
        // literal — a bool tag stays true/false, a string tag maps onto the
        // <cname>_<value> enum constant (exactly like string literal unions).
        const _duDef = ctx._expectedType ? ctx.classes.get(ctx._expectedType) : null;
        const props = node.props.map((p: ObjLitProp) => {
          if (p.computed) throw ctx.errorCode('E414', node, { detail: "computed object key '[...]' is not supported; use StaticMap or inline the value" });
          const _ft = _litFields.get(String(p.key));
          const _v = p.value!;
          if (_duDef?.isDiscriminatedUnion && String(p.key) === _duDef.tagField) {
            if (_v.kind !== 'Literal' || (_v.litType !== 'string' && _v.litType !== 'bool')) {
              throw ctx.errorCode('E414', node, { detail: `tag field "${_duDef.tagField}" must be a literal of the union's tag kind` });
            }
            const sv = String(_v.value);
            if (!_duDef.tagMembers!.includes(sv)) {
              throw ctx.errorCode('E114', node, { value: sv, type: ctx._expectedType! });
            }
            const rhs = _duDef.tagKind === 'bool' ? sv : `${ctx._expectedType}_${sv}`;
            return `.${p.key} = ${rhs}`;
          }
          if ((_ft === 'char' || _ft === 'uint8_t') && _v.kind === 'Literal'
              && (_v.litType === 'string' || _v.litType === 'char')) {
            const code = _v.litType === 'string' ? ctx._stringLiteralToByte(_v) : ctx._charCode(_v.value);
            return `.${p.key} = ${_ft === 'uint8_t' ? code + 'U' : String(code)}`;
          }
          // Propagate the field's type as _expectedType so nested literals
          // (empty array, decimal, nested ObjLit) honour the declared shape.
          const _prevEt = ctx._expectedType;
          if (_ft) ctx._expectedType = _ft;
          let _vc: string;
          try {
            _vc = ctx.exprToC(_v, lines, depth);
          } finally {
            ctx._expectedType = _prevEt;
          }
          return `.${p.key} = ${_vc}`;
        });
        return props.length > 0 ? `{ ${props.join(', ')} }` : `{}`;
      }

      case 'FuncExpr':
      case 'Arrow': {
        const closure = ctx.hoistClosure(node, '_lambda');
        if (closure) {
          for (const pl of closure.preLines ?? []) lines.push(`${' '.repeat(ctx.indent * depth)}${pl}`);
          if (closure.retainLines?.length) {
          const I = ' '.repeat(ctx.indent * depth);
          for (const rl of closure.retainLines) lines.push(`${I}${rl}`);
        }
        const envLocal = `_lambda_env_${ctx.closureCount - 1}`;
        lines.push(`${' '.repeat(ctx.indent * depth)}${closure.envName} *${envLocal} = ${ctx._envAlloc()}(sizeof(${closure.envName}));`);
        lines.push(`${' '.repeat(ctx.indent * depth)}*${envLocal} = (${closure.envName})${closure.envInit};`);
        return `(tsc_closure){.env = ${envLocal}, .fn = (void*)${closure.fnName}}`;
        }
        const lambdaName = ctx.hoistArrow(node, 'void', '_lambda');
        return `(tsc_closure){.env = NULL, .fn = (void*)${lambdaName}}`;
      }

      case 'Match': {
        return ctx._matchExprToC(node, lines, depth);
      }

      case 'Cast': {
        ctx._checkNoBareThrows(node.expr);
        // as Volatile<T> → (volatile T *)expr; hex literals get U suffix
        if (node.castType.kind === 'TypeRef' && node.castType.name === 'Volatile') {
          const inner = ctx.resolveType(node.castType.typeArgs?.[0]);
          let exprC = ctx.exprToC(node.expr, lines, depth);
          if (/^0x[0-9a-fA-F]+$/.test(exprC)) exprC += 'U';
          return `(volatile ${inner} *)${exprC}`;
        }
        const ownershipTypes = ['Ref', 'Mut', 'Arc', 'Weak', 'Box', 'Rc'];
        if (node.castType.kind === 'TypeRef' && ownershipTypes.includes(node.castType.name)) {
          throw ctx.errorCode('E023', node);
        }
        // String literal union → string: use values array
        if (node.castType.kind === 'TypeRef' && node.castType.name === 'string') {
          const exprType = ctx.inferType(node.expr);
          const exprEnumDef = ctx.classes.get(exprType);
          if (exprEnumDef?.isStringLiteralUnion) {
            const exprC = ctx.exprToC(node.expr, lines, depth);
            return `STR_LIT_RUNTIME(${exprType}_values[(int)${exprC}])`;
          }
          // Numeric type → string: cannot use "as", must use ".toString()"
          const numericTypes = ['int32_t','int64_t','int8_t','int16_t',
                                'uint8_t','uint16_t','uint32_t','uint64_t',
                                'float','double','size_t','bool'];
          if (numericTypes.includes(exprType)) {
            throw ctx.errorCode('E104', node, { detail: `cannot cast ${ctx.ctypeToTsName(exprType)} to string using "as"; use ".toString()"` });
          }
        }
        // Pointer cast (as *T): just return the inner expr — type annotation only, no C cast needed
        if (node.castType.kind === 'TypePointer') {
          return ctx.exprToC(node.expr, lines, depth);
        }
        const ct = ctx.resolveType(node.castType);
        // Char/string literal cast to char/u8: produce numeric value
        if ((ct === 'char' || ct === 'uint8_t') && node.expr.kind === 'Literal') {
          if (node.expr.litType === 'char') {
            const code = ctx._charCode(node.expr.value);
            return ct === 'uint8_t' ? code + 'U' : String(code);
          }
          if (node.expr.litType === 'string') {
            const code = ctx._stringLiteralToByte(node.expr);
            return ct === 'uint8_t' ? code + 'U' : String(code);
          }
        }
        const _prevET_cast = ctx._expectedType;
        ctx._expectedType = null;
        const exprC = ctx.exprToC(node.expr, lines, depth);
        ctx._expectedType = _prevET_cast;
        const srcType = ctx.inferType(node.expr);
        if (ct === 'tsc_unknown' && srcType !== 'tsc_unknown') {
          ctx._ensureUnknownStruct();
          const packer = ctx._unknownPackerFor(srcType);
          return `${packer}(${exprC})`;
        }
        if ((srcType === 'tsc_unknown' || srcType === '__array__' || srcType === '__object__') && ct !== 'tsc_unknown') {
          ctx._ensureUnknownStruct();
          const getter = ctx._unknownGetterFor(ct);
          if (ct.startsWith('Array_') || ctx.classes.has(ct)) {
            return `*${getter}(&${exprC})`;
          }
          return `${getter}(&${exprC})`;
        }
        // Non-null assertion: opt_T as T → unwrap with runtime panic if null
        if (srcType?.startsWith('opt_') && !ct.startsWith('opt_')) {
          const innerIdent = srcType.slice(4);
          const innerCType = ctx._arrIdentToCType(innerIdent);
          const tag = ctx.panicTag('E404');
          const panicExpr = ctx._strictRules?.has('no-abort')
            ? `_tsc_on_panic("${tag}")`
            : 'abort()';
          if (innerCType === ct) {
            return `(${exprC}.has_value ? ${exprC}.value : (fprintf(stderr, "panic${tag}\\n"), ${panicExpr}, (${ct})0))`;
          }
          return `(${exprC}.has_value ? (${ct})${exprC}.value : (fprintf(stderr, "panic${tag}\\n"), ${panicExpr}, (${ct})0))`;
        }
        if (srcType === ct) return exprC;
        if (ctx._strictRules?.has('no-lossy-cast') && srcType && ct && srcType !== ct) {
          // #381: lossiness is computed by width/category, not a hand-listed
          // pair table — the old table missed float→narrow ints entirely
          // (300 as u8 compiled silently: a bare literal's infer type is
          // double) and several int narrowings (u32→u8/u16, u64→u8/16/32…).
          // Spec rule: "any wider → any narrower" is forbidden.
          const lossyCast = (s: string, t: string): boolean => {
            // size_t width is profile-dependent: keep the legacy point pairs
            if (s === 'size_t') return ['int32_t','int16_t','int8_t'].includes(t);
            const INT_BITS: Record<string, number> = { int8_t: 8, uint8_t: 8, int16_t: 16, uint16_t: 16, int32_t: 32, uint32_t: 32, int64_t: 64, uint64_t: 64 };
            const isInt = (c: string) => c in INT_BITS;
            const isFloat = (c: string) => c === 'double' || c === 'float';
            if (isInt(s) && isInt(t)) {
              if (INT_BITS[t] < INT_BITS[s]) return true; // narrowing
              // same-size sign flip: kept lossy for 32/64 as the old table had
              // it (negative values change meaning); 8/16 stay allowed
              if (INT_BITS[t] === INT_BITS[s] && s.startsWith('int') !== t.startsWith('int')) return INT_BITS[s] >= 32;
              return false;
            }
            if (isFloat(s) && isInt(t)) return true; // fraction loss at any width
            if (isInt(s) && isFloat(t)) return INT_BITS[s] > (t === 'float' ? 24 : 53); // mantissa bits
            if (s === 'double' && t === 'float') return true;
            return false;
          };
          const tsName = (c: string) => c === 'double' ? 'f64' : c === 'float' ? 'f32' : c === 'size_t' ? 'usize' : c.replace(/_t$/,'').replace(/^u/,'u').replace(/^int/,'i');
          if (lossyCast(srcType, ct)) {
            throw ctx.errorCode('E204', node, { from: tsName(srcType), to: tsName(ct) });
          }
          // Decimal lossy casts: narrowing, decimal→integer (fractional loss), float→decimal (precision loss)
          const DEC_SET = new Set(['d8_t','d16_t','d32_t','d64_t']);
          const INT_SET = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t']);
          const FLOAT_SET = new Set(['double','float']);
          const DEC_SCALES: Record<string,number> = { 'd8_t':100,'d16_t':100,'d32_t':10000,'d64_t':100000000 };
          const DEC_BITS: Record<string,number> = { 'd8_t':8,'d16_t':16,'d32_t':32,'d64_t':64 };
          let decLossy = false;
          if (DEC_SET.has(srcType) && DEC_SET.has(ct)) {
            if (DEC_SCALES[ct] < DEC_SCALES[srcType] || DEC_BITS[ct] < DEC_BITS[srcType]) decLossy = true;
          } else if (DEC_SET.has(srcType) && INT_SET.has(ct)) {
            decLossy = true;
          } else if (FLOAT_SET.has(srcType) && DEC_SET.has(ct)) {
            decLossy = true;
          } else if (DEC_SET.has(srcType) && ct === 'float') {
            if (DEC_BITS[srcType] >= 32) decLossy = true;
          }
          if (decLossy) {
            throw ctx.errorCode('E204', node, { from: tsName(srcType), to: tsName(ct) });
          }
        }
        // Decimal cast: scale conversion needed (not a plain C cast)
        {
          const DECIMAL_SCALES_CAST: Record<string, number> = {
            'd8_t': 100, 'd16_t': 100, 'd32_t': 10000, 'd64_t': 100000000,
          };
          const srcDec = DECIMAL_SCALES_CAST[srcType ?? ''];
          const dstDec = DECIMAL_SCALES_CAST[ct];
          if (srcDec !== undefined || dstDec !== undefined) {
            const isFloatSrc = srcType === 'double' || srcType === 'float';
            const isFloatDst = ct === 'double' || ct === 'float';
            const llSuffix = ct === 'd64_t' ? 'LL' : '';
            if (srcDec !== undefined && dstDec !== undefined) {
              // decimal → decimal
              if (srcDec === dstDec) {
                return `(${ct})${exprC}`;
              } else if (dstDec > srcDec) {
                const ratio = dstDec / srcDec;
                return `(${ct})(${exprC} * ${ratio}${llSuffix})`;
              } else {
                const ratio = srcDec / dstDec;
                return `(${ct})(${exprC} / ${ratio}${llSuffix})`;
              }
            } else if (dstDec !== undefined) {
              // int/float → decimal: multiply by scale
              const scaleStr = isFloatSrc ? `${dstDec}.0` : `${dstDec}${llSuffix}`;
              return `(${ct})(${exprC} * ${scaleStr})`;
            } else {
              // decimal → int/float: divide by scale
              const scaleStr = isFloatDst ? `${srcDec}.0` : `${srcDec}`;
              return `(${ct})(${exprC} / ${scaleStr})`;
            }
          }
        }
        const needsParens = node.expr.kind === 'Binary' || node.expr.kind === 'Ternary';
        return needsParens ? `(${ct})(${exprC})` : `(${ct})${exprC}`;
      }

      case 'Typeof': {
        ctx._checkNoBareThrows(node.expr);
        const exprC = ctx.exprToC(node.expr, lines, depth);
        const sym = node.expr.kind === 'Ident' ? ctx.lookup(node.expr.name) : null;
        const ctype = sym?.ctype ?? 'int32_t';
        if (ctype === 'tsc_unknown') {
          ctx._ensureUnknownStruct();
          return `STR_LIT("unknown")`;
        }
        const tsName = ctx.ctypeToTsName(ctype);
        return `STR_LIT("${tsName}")`;
      }

      case 'Await': {
        // await t.join() in non-async context → tsc_thread_join(t)
        if (!ctx._inAsyncFunc) {
          if (node.expr?.kind === 'Call' &&
              node.expr.callee?.kind === 'Member' && node.expr.callee.prop === 'join') {
            const tObj = node.expr.callee.object;
            const tSym2 = tObj?.kind === 'Ident' ? ctx.lookup(tObj.name) : null;
            if (tSym2?._isThread || tSym2?.ctype === 'tsc_thread_t') {
              const tC2 = ctx.exprToC(tObj, lines, depth);
              return `tsc_thread_join(${tC2})`;
            }
          }
          throw ctx.errorCode('E415', node, { detail: '"await" can only be used inside an "async" function' });
        }
        // Check for await on non-async variable (e.g. await x where x: i32)
        if (node.expr?.kind === 'Ident') {
          const awaitSym = ctx.lookup(node.expr.name);
          if (awaitSym && !awaitSym._isAsync && awaitSym.varKind) {
            const t = awaitSym.ctype ?? 'unknown';
            throw ctx.errorCode('E112', node, { detail: `"await" can only be applied to Promise<T>, got ${t}` });
          }
        }
        return ctx.exprToC(node.expr, lines, depth);
      }
      case 'Yield':    { if (node.value) ctx._checkNoBareThrows(node.value); return node.value ? ctx.exprToC(node.value, lines, depth) : '0'; }
      case 'Drop': {
        // #399 stage 2 §5.1: drop() is a statement-only builtin — the
        // statement form (death drop + nullout + move marking) lives in the
        // ExprStmt path. Reaching here means its void result is being used.
        ctx._checkNoBareThrows(node.expr);
        throw ctx.errorCode('E416', node, { detail: 'drop() returns void — use it as a statement: drop(x);' });
      }
      case 'NonNull': {
        const innerExpr: Expression = node.expr;
        const callee = innerExpr?.kind === 'Call' ? innerExpr.callee : undefined;
        const calleeSym = (callee?.kind === 'Ident') ? ctx.lookup(callee.name) : null;
        if (calleeSym?._isThrowsFunc) {
          if (ctx._inAsyncFunc) {
            throw ctx.errorCode('E415', null, { detail: "TypeError: '!' error handling is not supported in async functions; use try/catch on await" });
          }
          const I = ' '.repeat(ctx.indent * depth);
          const resName = `_res_${ctx.tempCount++}`;
          const callC = ctx.exprToC(innerExpr, lines, depth);
          lines.push(`${I}${calleeSym._resultType} ${resName} = ${callC};`);
          lines.push(`${I}if (!${resName}.ok) { tsc_panic("E409", ${ctx._panicMsgExpr(resName, calleeSym._resultErrTypes)}); }`);
          if (calleeSym._resultIsVoid) return '((void)0)';
          return `${resName}.value`;
        }
        return ctx.exprToC(innerExpr, lines, depth);
      }
      case 'Propagate': {
        if (ctx._inAsyncFunc) {
          throw ctx.errorCode('E415', null, { detail: "TypeError: '?' error propagation is not supported in async functions; use try/catch on await" });
        }
        const innerExpr: Expression = node.expr;
        const callee = innerExpr?.kind === 'Call' ? innerExpr.callee : undefined;
        const calleeSym = (callee?.kind === 'Ident') ? ctx.lookup(callee.name) : null;
        if (!calleeSym?._isThrowsFunc) {
          const calleeName = callee?.kind === 'Ident' ? callee.name : '?';
          throw ctx.errorCode('E415', null, { detail: `TypeError: Cannot use '?' on '${calleeName}()': function does not throw` });
        }
        if (!ctx._throwsCtx) {
          const fnName = ctx.currentFuncName ?? '<function>';
          throw ctx.errorCode('E415', null, { detail: `TypeError: Cannot use '?' in '${fnName}': function does not declare 'throws'` });
        }
        const throwsData = ctx._throwsCtx!;
        const I = ' '.repeat(ctx.indent * depth);
        const resName = `_res_${ctx.tempCount++}`;
        const callC = ctx.exprToC(innerExpr!, lines, depth);
        lines.push(`${I}${calleeSym._resultType} ${resName} = ${callC};`);
        // Upcast releases are captured, not pushed: the emit callback fires
        // while the wrapper expression is built, so pushing straight would
        // print a separate guard line before this block's own guard.
        const rels: string[] = [];
        const _wrappedErr = ctx._wrapErrForCaller(throwsData, `${resName}.error`, calleeSym, (s) => rels.push(s));
        if (ctx._usesGotoCleanup) {
          if (rels.length === 0) {
            lines.push(`${I}if (!${resName}.ok) { _result = (${throwsData.resultType}){.ok = false, .error = ${_wrappedErr}}; goto cleanup; }`);
          } else {
            lines.push(`${I}if (!${resName}.ok) {`);
            for (const r of rels) lines.push(`${I}    ${r}`);
            lines.push(`${I}    _result = (${throwsData.resultType}){.ok = false, .error = ${_wrappedErr}};`);
            lines.push(`${I}    goto cleanup;`);
            lines.push(`${I}}`);
          }
        } else if (ctx._hasPendingCleanups() || rels.length > 0) {
          lines.push(`${I}if (!${resName}.ok) {`);
          for (const r of rels) lines.push(`${I}    ${r}`);
          if (ctx._hasPendingCleanups()) ctx._emitFuncCleanup(lines, I + ' '.repeat(ctx.indent));
          lines.push(`${I}    return (${throwsData.resultType}){.ok = false, .error = ${_wrappedErr}};`);
          lines.push(`${I}}`);
        } else {
          lines.push(`${I}if (!${resName}.ok) { return (${throwsData.resultType}){.ok = false, .error = ${_wrappedErr}}; }`);
        }
        if (calleeSym._resultIsVoid) return '((void)0)';
        return `${resName}.value`;
      }
      case 'OptChain': {
        ctx._checkNoBareThrows(node.object);
        const objType = ctx.inferType(node.object);
        if (objType?.startsWith('opt_')) {
          const innerIdent = objType.slice(4);
          const innerCType = ctx._arrIdentToCType(innerIdent);
          const classDef = ctx.classes.get(innerCType);
          const field = classDef?.fields?.find((f) => f.name === node.prop);
          // #359 item 1: a nullable user-class field is pointer-shaped (X*)
          // and self-nullable — return it bare instead of an opt_ wrapper
          if (classDef?._userClass && field) {
            const fc = ctx._fieldTypeCType(field);
            if (fc.endsWith(' *')) {
              let objC = ctx.exprToC(node.object, lines, depth);
              if (!['Ident', 'Literal'].includes(node.object.kind)) {
                const tmp = `_tsc_oc_${ctx.tempCount++}`;
                lines.push(`${' '.repeat(ctx.indent * depth)}${objType} ${tmp} = ${objC};`);
                objC = tmp;
              }
              return `${objC}.has_value ? ${objC}.value.${node.prop} : NULL`;
            }
          }
          const fieldCType = field?.typeAnn ? ctx.resolveType(field.typeAnn) : (field?._ctype ?? 'int32_t');
          const fieldIdent = ctx.cTypeToIdent(fieldCType);
          const optFieldType = `opt_${fieldIdent}`;
          ctx._ensureOptStruct(optFieldType, fieldCType);
          let objC = ctx.exprToC(node.object, lines, depth);
          if (!['Ident', 'Literal'].includes(node.object.kind)) {
            const tmp = `_tsc_oc_${ctx.tempCount++}`;
            lines.push(`${' '.repeat(ctx.indent * depth)}${objType} ${tmp} = ${objC};`);
            objC = tmp;
          }
          return `${objC}.has_value ? (${optFieldType}){true, ${objC}.value.${node.prop}} : (${optFieldType}){false, 0}`;
        }
        const obj = ctx.exprToC(node.object, lines, depth);
        return `${obj}.${node.prop}`;
      }

      default:
        throw ctx.errorCode('E417', node, { detail: `internal: unhandled expression kind '${node.kind}'` });
    }
}

export function _truthyToC(ctx: CodeGenContext, node: Expression, lines: string[] = [], depth: number = 0): string {
    // Check for !expr where expr is always truthy (class/Array/Map/Set) — W002
    if (node.kind === 'Unary' && node.op === '!') {
      const innerType = ctx.inferType(node.expr);
      // #318: `if (!result)` — Result is a box, not a truthy value
      _guardResultValue(ctx, node.expr, innerType);
      if (ctx.classes.has(innerType) || innerType.startsWith('Array_') || innerType.startsWith('TscMap_') || innerType.startsWith('Map_') || innerType.startsWith('TscSet_') || innerType.startsWith('Set_')) {
        ctx.warnCode('W002', node);
        // `!struct` is not valid C — the operand is provably truthy, fold to 0
        return '0';
      }
    }
    const type = ctx.inferType(node);
    // #318: `if (result)` — Result is a box, not a truthy value
    _guardResultValue(ctx, node, type);
    if (!type || type === 'bool' || type === 'void *') {
      return ctx.exprToC(node, lines, depth);
    }
    const numericTypes = new Set([
      'int8_t','int16_t','int32_t','int64_t',
      'uint8_t','uint16_t','uint32_t','uint64_t',
      'float','double','size_t','char',
    ]);
    if (numericTypes.has(type)) {
      return ctx.exprToC(node, lines, depth);
    }
    if (type === 'String') {
      const c = ctx.exprToC(node, lines, depth);
      return `${c}.length > 0`;
    }
    if (type.startsWith('opt_')) {
      const innerIdent = type.slice(4);
      const innerCType = ctx._arrIdentToCType(innerIdent);
      const c = ctx.exprToC(node, lines, depth);
      if (innerCType === 'String') {
        return `${c}.has_value && ${c}.value.length > 0`;
      }
      if (numericTypes.has(innerCType)) {
        return `${c}.has_value && ${c}.value != 0`;
      }
      return `${c}.has_value`;
    }
    if (ctx.classes.has(type) || type.startsWith('Array_') || type.startsWith('TscMap_') || type.startsWith('Map_') || type.startsWith('TscSet_') || type.startsWith('Set_')) {
      ctx.warnCode('W001', node);
      return '1';
    }
    return ctx.exprToC(node, lines, depth);
}
