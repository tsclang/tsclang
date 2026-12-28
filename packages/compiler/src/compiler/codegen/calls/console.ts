import type { Argument, Expression, Literal, TypeAnn } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { _guardResultValue } from '../types/helpers.js';
import { escapeCString } from '../expr/literals.js';

// Console emission (PLAN-IO.md phase 2, issue #325): console.log/error/warn/
// debug args become a sequence of typed tsc_out_*/tsc_err_* calls instead of a
// single printf. Adjacent literal pieces merge into one tsc_out_str —
// including the space separators between args and the trailing \n; between
// two non-literal args the separator is tsc_out_ch(' '). This keeps the
// generated C printf-free (byte streams work on every target) while stdout
// stays byte-identical with the old printf emission.

// Known console methods (#328, PLAN-IO phase 5): anything else is a typo that
// used to degrade into a silent log call. info is a documented alias of log
// (same output stream, same formatting).
const _KNOWN_CONSOLE_METHODS = new Set([
  'log', 'info', 'warn', 'error', 'debug', 'trace',
  'time', 'timeEnd', 'timeLog', 'bind', 'bindErr',
]);

export function consoleCall(ctx: CodeGenContext, method: string, args: Argument[], lines: string[], depth: number) {
    if (!_KNOWN_CONSOLE_METHODS.has(method)) {
      throw ctx.errorCode('E416', null, { detail: `unknown console method 'console.${method}()'` });
    }
    // console.bind(w) / console.bindErr(w) (#327, PLAN-IO L2 retarget): point
    // the console at a Writer. process.stdout/stderr bind through the static-
    // storage accessors (tsc_console_bind keeps the pointer); a named Writer
    // variable binds by address; null restores the profile default transport.
    if (method === 'bind' || method === 'bindErr') {
      const fn = method === 'bind' ? 'tsc_console_bind' : 'tsc_console_bind_err';
      const arg = args[0]?.expr;
      if (!arg) {
        throw ctx.errorCode('E418', null, { detail: `console.${method}() requires a Writer argument` });
      }
      if (arg.kind === 'Literal' && arg.litType === 'null') {
        ctx._lastSuppressConst = true;
        return `${fn}(NULL)`;
      }
      if (arg.kind === 'Member' && arg.object.kind === 'Ident' && arg.object.name === 'process'
          && (arg.prop === 'stdout' || arg.prop === 'stderr')) {
        if (!ctx._stdIoImported) {
          throw ctx.errorCode('E416', null, { detail: `console.${method}(process.${arg.prop}) requires importing process from "std/io"` });
        }
        ctx._lastSuppressConst = true;
        return `${fn}(tsc_${arg.prop}_ptr())`;
      }
      const t = ctx.inferType(arg);
      if (t === 'Writer') {
        ctx._lastSuppressConst = true;
        return `${fn}(&(${ctx.exprToC(arg, lines, depth)}))`;
      }
      throw ctx.errorCode('E416', null, { detail: `console.${method}() expects a Writer (or process.stdout/process.stderr/null), got '${ctx.ctypeToTsName(t ?? 'unknown')}'` });
    }
    if (method === 'time') {
      const label = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("default")';
      return `tsc_console_time(${label})`;
    }
    if (method === 'timeEnd') {
      const label = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("default")';
      return `tsc_console_time_end(${label})`;
    }
    if (method === 'timeLog') {
      // tsc_console_time_log exists in runtime.h since the timers landed; the
      // codegen used to fall through to the print path and silently log the
      // label text instead of the elapsed time (#328).
      const label = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("default")';
      return `tsc_console_time_log(${label})`;
    }
    if (method === 'trace') {
      if (ctx._cap('os') === false || ctx._isWasmBare()) {
        throw ctx.errorCode('E300', null, { detail: `"console.trace()" is not available on ${ctx._targetName} targets` });
      }
      const label = args[0] ? ctx.exprToC(args[0].expr, lines, depth) : 'STR_LIT("")';
      return `tsc_console_trace(${label})`;
    }

    const isErr = method === 'error' || method === 'warn' || method === 'debug';
    const pfx = isErr ? 'tsc_err_' : 'tsc_out_';
    const I = ' '.repeat(ctx.indent * depth);

    type Piece = { lit: string } | { call: string };
    const pieces: Piece[] = [];
    let pendingSpace = false;

    const consumeSpace = () => {
      if (!pendingSpace) return;
      const last = pieces[pieces.length - 1];
      if (last && 'lit' in last) last.lit += ' ';
      else pieces.push({ call: `${pfx}ch(' ')` });
      pendingSpace = false;
    };
    const pushLit = (text: string) => {
      consumeSpace();
      const last = pieces[pieces.length - 1];
      if (last && 'lit' in last) last.lit += text;
      else pieces.push({ lit: text });
    };
    const pushCall = (code: string) => {
      consumeSpace();
      pieces.push({ call: code });
    };

    // #461: string enums print their member string everywhere in console.* —
    // direct values, opt boxes, pointer derefs. Numeric enums keep the number
    // (Node prints the number too — the C value IS the TS number, not an
    // internal id). Const string enums have no runtime table: the same E416
    // toString throws (#460).
    const _stringEnumValue = (typeName: string | null | undefined, valueC: string): string | null => {
      const ed = typeName ? ctx.classes.get(typeName) : null;
      if (!ed?.isStringEnum) return null;
      if (ed.isConst) {
        throw ctx.errorCode('E416', null, { detail: 'const enum has no runtime table' });
      }
      const ec = ed._cname ?? typeName;
      return `${ec}_strings[(int)(${valueC})]`;
    };

    // #335: JS-style composite printing (Node console.log parity) — the
    // compiler statically expands fields into a statement sequence over the
    // existing tsc_out_*/tsc_err_* calls; arrays loop at runtime (length is
    // runtime). No new runtime formatter: static allocators are safe by
    // construction, the cost is more C statements (spec 14-stdlib). Depth
    // mirrors Node: nesting levels 0..2 print, deeper composites collapse
    // to [Object]/[Array] literals — memory is never read past that point,
    // so cyclic structures terminate by construction. Strings INSIDE a
    // composite print quoted ('x', like util.inspect); a root string stays
    // bare. Node's 100-element array cutoff is intentionally not mirrored —
    // full output is more useful for debugging (documented spec difference).
    const COMPOSITE_MAX_LEVEL = 2;
    const IND = ' '.repeat(ctx.indent);
    const _printableComposite = (ct: string): 'array' | 'struct' | null => {
      if (ct.startsWith('Array_')) return 'array';
      const def = ctx.classes.get(ct);
      if (def && def.fields && !def.isEnum && !def.isScalarAlias && !def.isTuple && !def.isDiscriminatedUnion && !def.isStringLiteralUnion) return 'struct';
      const ifc = ctx.interfaces.get(ct);
      if (ifc && ifc.length > 0 && ifc.every((m: { kind: string }) => m.kind === 'PropSig')) return 'struct';
      return null;
    };
    // Composite statements emit into lines between the accumulated pieces:
    // pieces printed so far must flush first to keep argument order.
    const flushPieces = () => {
      for (const p of pieces) {
        lines.push(`${I}${'lit' in p ? `${pfx}str("${p.lit}")` : p.call};`);
      }
      pieces.length = 0;
    };
    // A pure read can be duplicated by the multi-statement expansion without
    // duplicating side effects; anything else (calls, new, i++) hoists.
    const _isPureRead = (n: Expression | null): boolean => {
      if (!n) return false;
      if (n.kind === 'Ident' || n.kind === 'Literal') return true;
      if (n.kind === 'Member') return _isPureRead(n.object);
      if (n.kind === 'Index') return _isPureRead(n.object) && n.index.kind === 'Literal';
      return false;
    };
    const _emitQuotedString = (stmt: string, ip: string) => {
      lines.push(`${ip}${pfx}ch('\\'');`);
      lines.push(`${ip}${stmt};`);
      lines.push(`${ip}${pfx}ch('\\'');`);
    };
    // Scalar-leaf formatter as a pure call string (same routing as the direct
    // path: #380 widths; i64/u64 print on every profile — manual 64-bit
    // conversion in the runtime formatters, E201 only under no-i64-print
    // (#339)), or null when ct is not a scalar.
    const _scalarLeafCall = (ct: string, cexpr: string): string | null => {
      if (ct === 'bool') return `${pfx}bool(${cexpr})`;
      if (ct === 'double' || ct === 'float') return `${pfx}f64((double)(${cexpr}))`;
      if (ct === 'd8_t' || ct === 'd16_t') return `${pfx}dec((int64_t)(${cexpr}), 100, 2)`;
      if (ct === 'd32_t') return `${pfx}dec((int64_t)(${cexpr}), 10000, 4)`;
      if (ct === 'd64_t') return `${pfx}dec((int64_t)(${cexpr}), 100000000, 8)`;
      if (ct === 'int64_t') {
        // #339: no width gate — the manual 64-bit formatters run on any
        // target; E201 stays strict-rule-only.
        if (ctx._strictRules?.has('no-i64-print')) throw ctx.errorCode('E201', null);
        return `${pfx}i64(${cexpr})`;
      }
      if (ct === 'uint64_t') {
        if (ctx._strictRules?.has('no-i64-print')) throw ctx.errorCode('E201', null);
        return `${pfx}u64(${cexpr})`;
      }
      if (ct === 'uint8_t' || ct === 'uint16_t') return ctx._cap('bits') < 32 ? `${pfx}u16(${cexpr})` : `${pfx}u32((unsigned)(${cexpr}))`;
      if (ct === 'uint32_t') return `${pfx}u32(${cexpr})`;
      if (ct === 'int8_t' || ct === 'int16_t') return ctx._cap('bits') < 32 ? `${pfx}i16(${cexpr})` : `${pfx}i32((int32_t)(${cexpr}))`;
      if (ct === 'int32_t') return `${pfx}i32(${cexpr})`;
      if (ct === 'char') return `${pfx}ch(${cexpr})`;
      if (ct === 'ptrdiff_t') return ctx._cap('bits') < 32 ? `${pfx}i32((int32_t)(${cexpr}))` : `${pfx}i64((int64_t)(${cexpr}))`;
      if (ct === 'size_t') {
        if (ctx._cap('usize') === 'u16') return `${pfx}u16(${cexpr})`;
        return ctx._cap('bits') < 32 ? `${pfx}u32((uint32_t)(${cexpr}))` : `${pfx}u64((uint64_t)(${cexpr}))`;
      }
      return null;
    };
    // Print one interior value (field/element) as statements at nesting
    // level: composites recurse through _emitComposite, scalars mirror the
    // direct-argument routing, strings/enums quote like Node inspect.
    const _emitValuePrint = (cexpr: string, ct: string | null, level: number, ip: string): void => {
      if (ct === 'String') { _emitQuotedString(`${pfx}string(${cexpr})`, ip); return; }
      if (ct === 'const char *' || ct === 'char *') { _emitQuotedString(`${pfx}str(${cexpr})`, ip); return; }
      if (ct == null) {
        throw ctx.errorCode('E416', null, { detail: `console.${method}() cannot print an untyped value inside a composite` });
      }
      const sv = _stringEnumValue(ct, cexpr);
      if (sv) { _emitQuotedString(`${pfx}str(${sv})`, ip); return; }
      const ed = ctx.classes.get(ct);
      if (ed?.isStringLiteralUnion) { _emitQuotedString(`${pfx}str(${ct}_values[(int)${cexpr}])`, ip); return; }
      if (ed?.isEnum) { lines.push(`${ip}${pfx}i32((int32_t)${cexpr});`); return; }
      const sc = _scalarLeafCall(ct, cexpr);
      if (sc) { lines.push(`${ip}${sc};`); return; }
      if (ct === 'void *') { lines.push(`${ip}${pfx}i32((int32_t)(uintptr_t)${cexpr});`); return; }
      if (ct.startsWith('opt_')) {
        const innerIdent = ct.slice(4);
        const innerCT = innerIdent.startsWith('ref_') ? `${innerIdent.slice(4)} *` : (ctx._arrIdentToCType(innerIdent) ?? innerIdent);
        lines.push(`${ip}if (${cexpr}.has_value) {`);
        _emitValuePrint(`${cexpr}.value`, innerCT, level, `${ip}${IND}`);
        lines.push(`${ip}} else {`);
        lines.push(`${ip}${IND}${pfx}str("null");`);
        lines.push(`${ip}}`);
        return;
      }
      if (ct.endsWith(' *') && !ct.startsWith('void') && !ct.startsWith('const char')) {
        const base = ct.replace(/^(const )?/, '').replace(/ \*$/, '');
        const kind = _printableComposite(base);
        if (kind) {
          lines.push(`${ip}if (${cexpr}) {`);
          _emitComposite(cexpr, base, level, true, `${ip}${IND}`);
          lines.push(`${ip}} else {`);
          lines.push(`${ip}${IND}${pfx}str("null");`);
          lines.push(`${ip}}`);
          return;
        }
        const psv = _stringEnumValue(base, `*${cexpr}`);
        if (psv) { _emitQuotedString(`${pfx}str(${psv})`, ip); return; }
        if (base === 'String') { _emitQuotedString(`${pfx}str(${cexpr}->data)`, ip); return; }
        const dsc = _scalarLeafCall(base, `*${cexpr}`);
        if (dsc) {
          lines.push(`${ip}if (${cexpr}) {`);
          lines.push(`${ip}${IND}${dsc};`);
          lines.push(`${ip}} else {`);
          lines.push(`${ip}${IND}${pfx}str("null");`);
          lines.push(`${ip}}`);
          return;
        }
        throw ctx.errorCode('E416', null, { detail: `console.${method}() cannot print a value of type '${ctx.ctypeToTsName(base)}' inside a composite (deref of a pointer): print its fields or elements individually` });
      }
      const kind = _printableComposite(ct);
      if (kind) { _emitComposite(cexpr, ct, level, false, ip); return; }
      throw ctx.errorCode('E416', null, { detail: `console.${method}() cannot print a value of type '${ctx.ctypeToTsName(ct)}' inside a composite: print its fields or elements individually` });
    };
    // Expand one composite value: arrays loop over the runtime length,
    // structs/classes/interfaces expand fields statically in declaration
    // order. `ip` is the indent prefix statements are emitted with.
    const _emitComposite = (cexpr: string, ct: string, level: number, viaPtr: boolean, ip: string): void => {
      if (level > COMPOSITE_MAX_LEVEL) {
        lines.push(`${ip}${pfx}str("${ct.startsWith('Array_') ? '[Array]' : '[Object]'}");`);
        return;
      }
      const kind = _printableComposite(ct);
      if (!kind) {
        const tsName = ct.startsWith('Array_') ? `${ctx.ctypeToTsName(ctx._arrIdentToCType(ct.slice(6)) ?? ct.slice(6))}[]` : ctx.ctypeToTsName(ct);
        throw ctx.errorCode('E416', null, { detail: `console.${method}() cannot print a composite value of type '${tsName}': print its fields or elements individually` });
      }
      const dot = viaPtr ? `${cexpr}->` : `${cexpr}.`;
      if (kind === 'array') {
        const elemIdent = ct.slice(6);
        const elemCT = ctx._arrIdentToCType(elemIdent) ?? elemIdent;
        lines.push(`${ip}${pfx}str(${dot}length > 0 ? "[ " : "[");`);
        const iv = `_p_i${ctx.tempCount++}`;
        lines.push(`${ip}for (size_t ${iv} = 0; ${iv} < ${dot}length; ${iv}++) {`);
        const ip2 = `${ip}${IND}`;
        lines.push(`${ip2}if (${iv} > 0) { ${pfx}str(", "); }`);
        _emitValuePrint(`${dot}data[${iv}]`, elemCT, level + 1, ip2);
        lines.push(`${ip}}`);
        lines.push(`${ip}${pfx}str(${dot}length > 0 ? " ]" : "]");`);
        return;
      }
      const def = ctx.classes.get(ct);
      const fields: { name: string; ct: string; optional: boolean }[] = [];
      if (def) {
        for (const f of def.fields ?? []) {
          fields.push({ name: f.name as string, ct: ctx._fieldTypeCType(f as { _fctype?: string; typeAnn?: TypeAnn | null }), optional: false });
        }
      } else {
        for (const m of ctx.interfaces.get(ct) ?? []) {
          if (m.kind !== 'PropSig') continue;
          fields.push({ name: (m as { name: string }).name, ct: m.typeAnn ? ctx.resolveType(m.typeAnn as TypeAnn) : 'int32_t', optional: !!(m as { optional?: boolean }).optional });
        }
      }
      const namePrefix = def?._userClass && !ct.startsWith('_anon_') ? `${ctx.ctypeToTsName(ct)} ` : '';
      // Node brace spacing: "Point { x: 0 }" — space inside both braces when
      // non-empty; the empty form closes inside the open literal ("{}" /
      // "Empty {}") and gets no separate closing statement
      const openLit = fields.length > 0 ? `"${namePrefix}{ "` : `"${namePrefix}{}"`;
      lines.push(`${ip}${pfx}str(${openLit});`);
      for (let fi = 0; fi < fields.length; fi++) {
        const f = fields[fi]!;
        lines.push(`${ip}${pfx}str("${fi > 0 ? ', ' : ''}${f.name}: ");`);
        if (f.optional) {
          // optional interface prop: Node prints undefined when absent
          lines.push(`${ip}if (${dot}has_${f.name}) {`);
          _emitValuePrint(`${dot}${f.name}`, f.ct, level + 1, `${ip}${IND}`);
          lines.push(`${ip}} else {`);
          lines.push(`${ip}${IND}${pfx}str("undefined");`);
          lines.push(`${ip}}`);
        } else {
          _emitValuePrint(`${dot}${f.name}`, f.ct, level + 1, ip);
        }
      }
      if (fields.length > 0) lines.push(`${ip}${pfx}str(" }");`);
      return;
    };

    const processArg = (arg: Argument) => {
      const expr  = arg.expr;
      let ctype = ctx.inferType(expr);
      // #285: a mixed-size integer expression promotes under C usual
      // arithmetic conversions (i32 + usize → size_t), so the printer must
      // follow the effective type — a tsc_out_i32(size_t-expr) call silently
      // truncates. Widening only: everything else keeps the TS-type decision
      // (number literals stay f64 under defaultNumber, #325)
      if (expr.kind === 'Binary') {
        const eff = ctx._effectiveType(expr);
        if (eff === 'size_t' || eff === 'ptrdiff_t') ctype = eff;
      }

      // Scalar alias (type UserId = i32, numeric literal union): unwrap to its
      // carrier so it prints as the underlying primitive, not a composite (E416)
      {
        const aliasDef = ctx.classes.get(ctype);
        if (aliasDef?.isScalarAlias && aliasDef.innerType) {
          ctype = aliasDef.innerType;
        }
      }

      if (expr.kind === 'Literal' && expr.litType === 'string') {
        pushLit(escapeCString(expr.value));
        return;
      }

      // Error handling rules apply uniformly in console.* args (#318): a bare
      // throws-call is E415 (same message as any other expression position),
      // and a Result variable cannot be printed — unpack it first. There is
      // no implicit unwrap: that was an undocumented console-only exception.
      ctx._checkNoBareThrows(expr);
      _guardResultValue(ctx, expr, ctype);

      if (expr.kind === 'Binary' && expr.op === '+' && ctx.isStringExpr(expr)) {
        const flattenConcat = (n: Expression): Expression[] => {
          if (n.kind === 'Binary' && n.op === '+' && ctx.isStringExpr(n)) {
            return [...flattenConcat(n.left), ...flattenConcat(n.right)];
          }
          return [n];
        };
        const segments = flattenConcat(expr);
        // Only flatten when every segment is a string literal (safe to merge into one write)
        if (segments.every((seg: Expression) => seg.kind === 'Literal' && (seg.litType === 'string' || seg.litType === 'char'))) {
          let concatText = '';
          for (const seg of segments) {
            concatText += escapeCString((seg as Literal).value);
          }
          pushLit(concatText);
          return;
        }
        // Mixed concat (e.g. "x=" + num): fall through to the general String path
        // which creates a temp variable and emits tsc_string_release
      }

      if (expr.kind === 'Typeof') {
        const _tofSym = expr.expr.kind === 'Ident' ? ctx.lookup(expr.expr.name) : null;
        const _tofCt = _tofSym?.ctype ?? ctx.inferType(expr.expr);
        pushLit(escapeCString(ctx.ctypeToTsName(_tofCt)));
        return;
      }

      if (ctx.isBareLiteralNumber(expr)) {
        // Integer literals print through an integer formatter (#379): the old
        // unconditional f64 forced software-float dtoa on fpu:false profiles
        // (avr/nes/spectrum) just to print "42". Routing is by value, not by
        // defaultNumber, so console.log(2147483647) still compiles on i16
        // profiles (a print position is not a variable declaration — no E101).
        // Profile-independent on purpose: the same C on every target keeps
        // the portable-C invariant. stdout stays byte-identical to JS: an
        // integer within i32/u32 prints the same via _tsc_fmt_* as via dtoa;
        // -0 must stay f64 (JS console prints "-0"); anything wider falls
        // back to f64 (dtoa prints integers up to 2^53 exactly, like JS).
        const v = ctx.bareNumberValue(expr);
        const nv = Number(v);
        if (Number.isInteger(nv) && !Object.is(nv, -0) && nv >= -2147483648 && nv <= 2147483647) {
          pushCall(`${pfx}i32(${nv})`);
        } else if (Number.isInteger(nv) && nv >= 2147483648 && nv <= 4294967295) {
          pushCall(`${pfx}u32(${nv}u)`);
        } else {
          pushCall(`${pfx}f64(${v})`);
        }
        return;
      }

      const cexpr = ctx.exprToC(expr, lines, depth);

      if (expr.kind === 'Binary' && ['&','|','^','<<','>>','>>>'].includes(expr.op)) {
        const hasTypedVar = (n: Expression | null): boolean => {
          if (!n) return false;
          if (n.kind === 'Ident') {
            const s = ctx.lookup(n.name);
            return s?.ctype != null && s.ctype !== 'double' && s.ctype !== 'void *';
          }
          if (n.kind === 'Binary') return hasTypedVar(n.left) || hasTypedVar(n.right);
          return false;
        };
        if (hasTypedVar(expr)) {
          if (ctx._cap('bits') < 32) { pushCall(`${pfx}i32((int32_t)(${cexpr}))`); }
          else { pushCall(`${pfx}i32(${cexpr})`); }
        } else {
          pushCall(`${pfx}f64((double)(${cexpr}))`);
        }
        return;
      }

      if (ctype?.endsWith(' *') && !ctype.startsWith('void') && !ctype.startsWith('const char')) {
        const sym = expr.kind === 'Ident' ? ctx.lookup(expr.name) : null;
        const derefType = sym?.derefType ?? ctype.replace(/^(const )?/, '').replace(/ \*$/, '');
        if (derefType === 'String') {
          pushCall(`${pfx}str(${cexpr}->data)`);
        } else if (derefType === 'double' || derefType === 'float') {
          pushCall(`${pfx}f64(*${cexpr})`);
        } else if (derefType === 'int64_t') {
          if (ctx._strictRules?.has('no-i64-print')) {
            throw ctx.errorCode('E201', expr);
          }
          pushCall(`${pfx}i64(*${cexpr})`);
        } else if (derefType === 'bool') {
          pushCall(`${pfx}bool(*${cexpr})`);
        } else {
          // The deref target is a user-defined composite (a class, interface
          // or array behind Arc/Weak/T*): tsc_out_i32(*p) on a struct is not
          // valid C. Printable shapes expand JS-style (#335); the rest keeps
          // the E416 (#378). Enums and scalar aliases stay numeric.
          const dd = ctx.classes.get(derefType);
          if ((dd && !dd.isEnum && !dd.isScalarAlias) || ctx.interfaces.has(derefType) || derefType.startsWith('Array_')) {
            const kind = _printableComposite(derefType);
            if (kind) {
              consumeSpace();
              flushPieces();
              let pbase = cexpr;
              if (!_isPureRead(expr)) {
                const tmp = `_p_${ctx.tempCount++}`;
                lines.push(`${I}${derefType} *${tmp} = ${cexpr};`);
                pbase = tmp;
              }
              lines.push(`${I}if (${pbase}) {`);
              _emitComposite(pbase, derefType, 0, true, `${I}${IND}`);
              lines.push(`${I}} else {`);
              lines.push(`${I}${IND}${pfx}str("null");`);
              lines.push(`${I}}`);
              return;
            }
            const tsName = derefType.startsWith('Array_') ? `${ctx.ctypeToTsName(ctx._arrIdentToCType(derefType.slice(6)) ?? derefType.slice(6))}[]` : ctx.ctypeToTsName(derefType);
            throw ctx.errorCode('E416', expr, { detail: `console.${method}() cannot print a composite value of type '${tsName}' (deref of a pointer): print its fields or elements individually` });
          }
          // #461: a string enum behind a pointer (Arc/Weak/T*) prints its
          // member string; numeric enums fall through to the width-routed
          // number below.
          const dsv = _stringEnumValue(derefType, `*${cexpr}`);
          if (dsv) {
            pushCall(`${pfx}str(${dsv})`);
            return;
          }
          // #380: scalar derefs route by width on bits<32, same as direct values
          if (ctx._cap('bits') < 32) {
            if (derefType === 'int8_t' || derefType === 'int16_t') { pushCall(`${pfx}i16(*${cexpr})`); }
            else if (derefType === 'uint8_t' || derefType === 'uint16_t') { pushCall(`${pfx}u16(*${cexpr})`); }
            else { pushCall(`${pfx}i32((int32_t)*${cexpr})`); }
          } else { pushCall(`${pfx}i32(*${cexpr})`); }
        }
        return;
      }

      if (ctype === 'tsc_closure') {
        // Closure: zero-value {0} → fn == NULL → "null" (TS: undefined); otherwise "[Function]"
        pushCall(`${pfx}str(${cexpr}.fn ? "[Function]" : "null")`);
        return;
      }

      if (ctype === 'String') {
        // Every allocator (heap included) goes through tsc_out_string: it is
        // PROGMEM-aware on AVR and a plain vtable write elsewhere, so the old
        // printf-flush + tsc_print_str split is gone.
        if (ctx._cap('allocator') !== 'heap') {
          pushCall(`${pfx}string(${cexpr})`);
          return;
        }
        if (ctx._isHeapStringInit(expr)) {
          const tmp = `_tmp_${ctx.tempCount++}`;
          lines.push(`${I}String ${tmp} = ${cexpr};`);
          ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
          pushCall(`${pfx}string(${tmp})`);
        } else {
          pushCall(`${pfx}string(${cexpr})`);
        }
        return;
      }

      if (ctype === 'const char *' || ctype === 'char *') {
        pushCall(`${pfx}str(${cexpr})`);
        return;
      }

      if (ctype === 'bool') {
        pushCall(`${pfx}bool(${cexpr})`);
        return;
      }

      if (ctype === 'double') {
        pushCall(`${pfx}f64((double)(${cexpr}))`);
        return;
      }
      if (ctype === 'float') {
        pushCall(`${pfx}f64((double)${cexpr})`);
        return;
      }

      if (ctype === 'd8_t' || ctype === 'd16_t' || ctype === 'd32_t' || ctype === 'd64_t') {
        const decScales: Record<string, [number, number]> = {
          'd8_t': [100, 2], 'd16_t': [100, 2], 'd32_t': [10000, 4], 'd64_t': [100000000, 8],
        };
        const [scale, dp] = decScales[ctype]!;
        pushCall(`${pfx}dec((int64_t)(${cexpr}), ${scale}, ${dp})`);
        return;
      }

      if (ctype === 'int64_t') {
        // #339: no width gate — the runtime converts 64-bit values by hand
        // (repeated divide-by-10, no printf %ll), so printing works on
        // bits<32 targets too; E201 stays strict-rule-only.
        if (ctx._strictRules?.has('no-i64-print')) {
          throw ctx.errorCode('E201', expr);
        }
        pushCall(`${pfx}i64(${cexpr})`);
        return;
      }
      if (ctype === 'uint64_t') {
        if (ctx._strictRules?.has('no-i64-print')) {
          throw ctx.errorCode('E201', expr);
        }
        pushCall(`${pfx}u64(${cexpr})`);
        return;
      }

      if (ctype === 'uint8_t' || ctype === 'uint16_t') {
        // #380: on bits<32 print at the value's own width — the 16-bit
        // formatter keeps div/mod 16-bit instead of widening to 32-bit
        // software division. u8 shares u16: formatters are per width, not
        // per type. Desktop keeps the 32-bit call.
        if (ctx._cap('bits') < 32) { pushCall(`${pfx}u16(${cexpr})`); }
        else { pushCall(`${pfx}u32((unsigned)${cexpr})`); }
        return;
      }
      if (ctype === 'uint32_t') {
        pushCall(`${pfx}u32(${cexpr})`);
        return;
      }
      if (ctype === 'int8_t' || ctype === 'int16_t') {
        // #380: same width routing as the unsigned branch above
        if (ctx._cap('bits') < 32) { pushCall(`${pfx}i16(${cexpr})`); }
        else { pushCall(`${pfx}i32((int32_t)${cexpr})`); }
        return;
      }
      if (ctype === 'char') {
        pushCall(`${pfx}ch(${cexpr})`);
        return;
      }
      if (ctype === 'ptrdiff_t') {
        // isize is pointer-sized: outside bits<32 targets it can exceed int32,
        // so print via the 64-bit path (a plain i32 truncates, e.g. 4294967295 → -1)
        if (ctx._cap('bits') < 32) { pushCall(`${pfx}i32((int32_t)${cexpr})`); }
        else { pushCall(`${pfx}i64((int64_t)${cexpr})`); }
        return;
      }
      if (ctype === 'size_t') {
        // #380: a 16-bit usize (avr/nes) prints at its own width; the check
        // is on the usize cap, not bits — a 16-bit size_t is exactly u16
        if (ctx._cap('usize') === 'u16') { pushCall(`${pfx}u16(${cexpr})`); }
        else if (ctx._cap('bits') < 32) { pushCall(`${pfx}u32((uint32_t)${cexpr})`); }
        else { pushCall(`${pfx}u64((uint64_t)${cexpr})`); }
        return;
      }
      if (ctype === 'void *') {
        // Map/Set runtimes box small values directly in the void* slot; the
        // old printf("%d", v) printed that box. Keep the semantics with an
        // explicit cast — a prototyped helper would not accept the pointer.
        pushCall(`${pfx}i32((int32_t)(uintptr_t)${cexpr})`);
        return;
      }

      if (ctype.startsWith('opt_ref_')) {
        const innerIdent = ctype.slice(8);
        const innerCType = ctx._arrIdentToCType(innerIdent);
        const sym2 = expr.kind === 'Ident' ? ctx.lookup(expr.name) : null;
        if (sym2?.optIsNull) {
          pushCall(`${pfx}str(${cexpr}.has_value ? "some" : "null")`);
        } else if (innerCType === 'String') {
          pushCall(`${pfx}str(${cexpr}.has_value ? ${cexpr}.value->data : "null")`);
        } else if (innerCType === 'double' || innerCType === 'float') {
          pushCall(`${pfx}str(${cexpr}.has_value ? tsc_dtoa((double)(*${cexpr}.value)) : "null")`);
        } else {
          pushCall(`${pfx}i32((int32_t)(${cexpr}.has_value ? *${cexpr}.value : -1))`);
        }
        return;
      }

      if (ctype.startsWith('opt_')) {
        const innerIdent = ctype.slice(4);
        const ed = ctx.classes.get(innerIdent);
        const sym2 = expr.kind === 'Ident' ? ctx.lookup(expr.name) : null;
        const isNullLiteral = expr.kind === 'Literal' && expr.litType === 'null';
        if (ed?.isEnum) {
          // #461: null prints "null" (TS console parity — the old -1 was an
          // internal sentinel leak); a string enum prints its member string.
          // Hoist a Call receiver once — the ternary reads the box twice.
          let ev = cexpr;
          if (expr.kind === 'Call') {
            const tmp = `_v_${ctx.tempCount++}`;
            lines.push(`${I}${ctype} ${tmp} = ${cexpr};`);
            ev = tmp;
          }
          const esv = _stringEnumValue(innerIdent, `${ev}.value`);
          if (esv) {
            pushCall(`${ev}.has_value ? ${pfx}str(${esv}) : ${pfx}str("null")`);
          } else {
            pushCall(`${ev}.has_value ? ${pfx}i32((int32_t)(${ev}.value)) : ${pfx}str("null")`);
          }
          return;
        }
        if (sym2?.optIsNull || isNullLiteral || (() => {
              if (expr.kind === 'Index' && expr.object.kind === 'Ident' && expr.index.kind === 'Literal') {
                const tSym = ctx.lookup(expr.object.name);
                return tSym?.nullOptFields?.has(`_${expr.index.value}`);
              }
              return false;
            })()) {
          pushCall(`${pfx}str(${cexpr}.has_value ? "some" : "null")`);
          return;
        }
        if (innerIdent === 'string' || innerIdent === 'String') {
          // opt_String (readLine result, #331): print the inner string or null
          pushCall(`${pfx}str(${cexpr}.has_value ? ${cexpr}.value.data : "null")`);
          return;
        }

        const innerCType = ctx._arrIdentToCType(innerIdent);
        let valExpr = cexpr;
        const isOptArrayIndex = expr.kind === 'Index' && (() => {
          const objType = expr.object ? ctx.inferType(expr.object) : null;
          return objType?.startsWith('Array_opt_');
        })();
        if (isOptArrayIndex) {
          // "some" value or "null", printed without evaluating the optional twice:
          // hoist into a temp, then a void conditional-expression (both branches
          // are tsc_out_* calls — valid C, no side effects beyond the write).
          consumeSpace();
          const tmp = `_v_${ctx.tempCount++}`;
          lines.push(`${I}${ctype} ${tmp} = ${cexpr};`);
          let valCall: string;
          if (innerCType === 'double' || innerCType === 'float') { valCall = `${pfx}f64((double)(${tmp}.value))`; }
          else if (innerCType === 'int64_t') { valCall = `${pfx}i64(${tmp}.value)`; }
          else if (innerCType === 'uint8_t' || innerCType === 'uint16_t') {
            valCall = ctx._cap('bits') < 32 ? `${pfx}u16(${tmp}.value)` : `${pfx}u32((unsigned)(${tmp}.value))`; // #380
          }
          else if (innerCType === 'int8_t' || innerCType === 'int16_t') {
            valCall = ctx._cap('bits') < 32 ? `${pfx}i16(${tmp}.value)` : `${pfx}i32((int32_t)(${tmp}.value))`; // #380
          }
          else { valCall = `${pfx}i32((int32_t)(${tmp}.value))`; }
          pieces.push({ call: `${tmp}.has_value ? ${valCall} : ${pfx}str("null")` });
          return;
        }
        if (expr.kind === 'Call') {
          const _calleeProp = expr.callee?.kind === 'Member' ? expr.callee.prop : null;
          const _tmpPfx = _calleeProp === 'at' ? '_at_' : '_v_';
          const tmp = `${_tmpPfx}${ctx.tempCount++}`;
          lines.push(`${I}${ctype} ${tmp} = ${cexpr};`);
          valExpr = tmp;
        }
        if (innerCType === 'double' || innerCType === 'float') {
          pushCall(`${pfx}f64((double)(${valExpr}.value))`);
        } else if (innerCType === 'int64_t') {
          if (ctx._strictRules?.has('no-i64-print')) {
            throw ctx.errorCode('E201', expr);
          }
          pushCall(`${pfx}i64(${valExpr}.value)`);
        } else if (innerCType === 'uint8_t' || innerCType === 'uint16_t') {
          if (ctx._cap('bits') < 32) { pushCall(`${pfx}u16(${valExpr}.value)`); } // #380
          else { pushCall(`${pfx}u32((unsigned)(${valExpr}.value))`); }
        } else if (innerCType === 'int8_t' || innerCType === 'int16_t') {
          if (ctx._cap('bits') < 32) { pushCall(`${pfx}i16(${valExpr}.value)`); } // #380
          else { pushCall(`${pfx}i32((int32_t)(${valExpr}.value))`); }
        } else {
          pushCall(`${pfx}i32((int32_t)(${valExpr}.value))`);
        }
        return;
      }

      const enumDef = ctx.classes.get(ctype);
      if (enumDef?.isStringLiteralUnion) {
        pushCall(`${pfx}str(${ctype}_values[(int)${cexpr}])`);
        return;
      }
      if (enumDef?.isEnum) {
        // #461: a string enum prints its member string; numeric enums keep
        // the number (Node parity — the C value is the TS number, not an
        // internal id).
        const sv = _stringEnumValue(ctype, cexpr);
        if (sv) { pushCall(`${pfx}str(${sv})`); return; }
        pushCall(`${pfx}i32((int32_t)${cexpr})`);
        return;
      }
      // Composite values (arrays, class instances, interfaces) print JS-style
      // (#335): the compiler expands the inspection into tsc_out_* statement
      // sequences (see _emitComposite). Non-printable shapes (methodful
      // interfaces, discriminated unions, tuples, Map/Set) keep the E416
      // from #328/#378.
      if (ctype && (ctype.startsWith('Array_') || ctx.classes.has(ctype) || ctx.interfaces.has(ctype))) {
        const kind = _printableComposite(ctype);
        if (!kind) {
          const tsName = ctype.startsWith('Array_') ? `${ctx.ctypeToTsName(ctx._arrIdentToCType(ctype.slice(6)) ?? ctype.slice(6))}[]` : ctx.ctypeToTsName(ctype);
          throw ctx.errorCode('E416', expr, { detail: `console.${method}() cannot print a composite value of type '${tsName}': print its fields or elements individually` });
        }
        consumeSpace();
        flushPieces();
        let base = cexpr;
        let freeIdent: string | null = null;
        if (!_isPureRead(expr)) {
          const tmp = `_p_${ctx.tempCount++}`;
          lines.push(`${I}${ctype} ${tmp} = ${cexpr};`);
          base = tmp;
          // an owning rvalue array from a call would leak its data buffer —
          // free the hoisted copy once printed (#394 move semantics)
          if (ctype.startsWith('Array_') && expr.kind === 'Call') freeIdent = ctype.slice(6);
        }
        _emitComposite(base, ctype, 0, false, I);
        if (freeIdent) lines.push(`${I}tsc_array_free_${freeIdent}(&${base});`);
        return;
      }
      if (ctx._cap('bits') < 32) { pushCall(`${pfx}i32((int32_t)(${cexpr}))`); }
      else { pushCall(`${pfx}i32(${cexpr})`); }
      return;
    };

    for (const arg of args) {
      processArg(arg);
      pendingSpace = true;
    }

    // Trailing newline merges into the last literal; otherwise it is its own call
    const last = pieces[pieces.length - 1];
    if (last && 'lit' in last) last.lit += '\\n';
    else pieces.push({ call: `${pfx}ch('\\n')` });

    // All pieces but the last become standalone lines; the last one is the
    // returned statement (the caller places it with its own indent).
    for (let i = 0; i < pieces.length - 1; i++) {
      const p = pieces[i]!;
      lines.push(`${I}${'lit' in p ? `${pfx}str("${p.lit}")` : p.call};`);
    }
    const fin = pieces[pieces.length - 1]!;
    return 'lit' in fin ? `${pfx}str("${fin.lit}")` : fin.call;
}
