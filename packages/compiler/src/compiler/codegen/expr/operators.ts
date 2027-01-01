import type { Binary, Unary, Expression, Literal, TypeRef } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';
import { resolveDecimalBase } from '../types/decimal.js';
import { _enumToStringExpr } from '../calls/conversion.js';

// C types in the "number" category for equality coercion checking (E125/W012)
const EQ_NUMERIC_CTYPES = new Set([
  'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'float', 'double', 'char', 'size_t', 'ptrdiff_t',
  'd8_t', 'd16_t', 'd32_t', 'd64_t',
]);

// operators.ts
  // Emit a binary expression with operands widened to targetCtype to avoid overflow
export function binaryWidened(ctx: CodeGenContext, node: Binary, targetCtype: string, lines: string[], depth: number) {
    const widenOperand = (operand: Expression): string => {
      if (operand.kind === 'Literal' && (operand.litType === 'number' || operand.litType === 'bigint')) {
        return ctx.literalToCTyped(operand, targetCtype);
      }
      const ot = ctx.inferType(operand);
      const needsCast = (targetCtype === 'int64_t' && (ot === 'uint32_t' || ot === 'size_t' || ot === 'int32_t'));
      const c = ctx.exprToC(operand, lines, depth);
      return needsCast ? `(${targetCtype})${c}` : c;
    };
    const lC = widenOperand(node.left);
    const rC = widenOperand(node.right);
    return `${lC} ${node.op} ${rC}`;
}

export function binaryToC(ctx: CodeGenContext, node: Binary, lines: string[], depth: number): string {
    ctx._checkNoBareThrows(node.left);
    ctx._checkNoBareThrows(node.right);
    // instanceof: obj instanceof TypeName
    if (node.op === 'instanceof') {
      const typeName = node.right.kind === 'Ident' ? node.right.name : null;
      if (!typeName) throw ctx.errorCode('E103', node, { detail: `'instanceof' right-hand side must be a type name` });
      const objSym2 = node.left.kind === 'Ident' ? ctx.lookup(node.left.name) : null;
      if (!ctx.interfaces.has(typeName)) {
        // Class on RHS: only valid when LHS is that same class (always-true compile-time check)
        if (ctx.classes.has(typeName) && objSym2?.ctype === typeName) return '1';
        // LHS is an interface fat-ptr and RHS is a concrete class: vtable compare
        if (ctx.classes.has(typeName) && objSym2?.ctype && ctx.interfaces.has(objSym2.ctype)) {
          const ifaceName = objSym2.ctype;
          const className = typeName;
          const classDef = ctx.classes.get(className);
          const hasExplicit = classDef?.implements_?.some((i: TypeRef | string) => (typeof i === 'string' ? i : i.name) === ifaceName);
          const vtableName = hasExplicit ? `${className}_${ifaceName}_vtable` : `_${className}_${ifaceName}_vtable`;
          if (!hasExplicit) ctx._ensureImplicitVtable(className, ifaceName);
          const objC2 = ctx.exprToC(node.left, lines, depth);
          return `${objC2}.vtable == &${vtableName}`;
        }
        throw ctx.errorCode('E103', node, { detail: `'instanceof' requires an interface type on the right-hand side, got '${typeName}'` });
      }
      // Interface instanceof: compare vtable pointer (obj must be concrete class)
      const objC = ctx.exprToC(node.left, lines, depth);
      if (objSym2?.ctype && ctx.classes.has(objSym2.ctype)) {
        const className = objSym2.ctype;
        const classDef = ctx.classes.get(className);
        const hasExplicit = classDef?.implements_?.some((i: TypeRef | string) => (typeof i === 'string' ? i : i.name) === typeName);
        const vtableName = hasExplicit ? `${className}_${typeName}_vtable` : `_${className}_${typeName}_vtable`;
        if (!hasExplicit) ctx._ensureImplicitVtable(className, typeName);
        return `${objC}.vtable == &${vtableName}`;
      }
      // Fallback
      return `${objC}.vtable != NULL`;
    }

    // Optional type comparisons: opt_T != null → opt.has_value, opt_T == null → !opt.has_value
    if (node.op === '!=' || node.op === '!==' || node.op === '==' || node.op === '===') {
      const isNull = (n: Expression) => n.kind === 'Literal' && n.litType === 'null';
      const optSide = isNull(node.right) ? node.left : isNull(node.left) ? node.right : null;
      if (optSide) {
        const optType = ctx.inferType(optSide);
        if (optType?.startsWith('opt_')) {
          const optC = ctx.exprToC(optSide, lines, depth);
          return (node.op === '!=' || node.op === '!==') ? `${optC}.has_value` : `!${optC}.has_value`;
        }
      }
    }

    // #399 stage 1: pool refs are P* — null checks flow through the generic
    // pointer comparison path below (p == NULL), same as @heap.

    // Nullish coalescing for optional types: opt_T ?? default → opt.has_value ? opt.value : default
    if (node.op === '??') {
      const leftType = ctx.inferType(node.left);
      if (leftType?.startsWith('opt_')) {
        let lC = ctx.exprToC(node.left, lines, depth);
        // Error: || mixed with ?? requires parens
        if (node.right?.kind === 'Binary' && (node.right.op === '||' || node.right.op === '??')) {
          throw ctx.errorCode('E414', node, { detail: '"||" and "??" require parentheses when mixed' });
        }
        if (!['Ident', 'Literal'].includes(node.left.kind)) {
          const tmp = `_tsc_opt_${ctx.tempCount++}`;
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${leftType} ${tmp} = ${lC};`);
          lC = tmp;
        }
        const rC = ctx.exprToC(node.right, lines, depth);
        return `${lC}.has_value ? ${lC}.value : ${rC}`;
      }
    }

    // Error: || and ?? mixed without parens
    if (node.op === '||') {
      if (node.right?.kind === 'Binary' && node.right.op === '??') {
        throw ctx.errorCode('E414', node, { detail: '"||" and "??" require parentheses when mixed' });
      }
    }

    // #314 (spec 03-null Rule 1): a bare null/undefined operand folds to
    // the neutral element — 0 for the numeric core (+ - * / % **), "" when
    // the other side makes '+' a concatenation. Re-enter exprToC with the
    // folded AST so every downstream path (pow, concat chain, decimal,
    // template) sees plain literals instead of NULL pointers.
    const _isNullOperand = (n: Expression | undefined): boolean =>
      (n?.kind === 'Literal' && n.litType === 'null') ||
      (n?.kind === 'Ident' && (n.name === 'null' || n.name === 'undefined'));
    if (_isNullOperand(node.left) || _isNullOperand(node.right)) {
      const _isNumericCore = ['+', '-', '*', '/', '%', '**'].includes(node.op);
      if (_isNumericCore) {
        const _neutral = (operand: Expression | undefined): Expression => {
          if (!_isNullOperand(operand)) return operand as Expression;
          const concatCtx = node.op === '+' &&
            (ctx.isStringExpr(node.left) || ctx.isStringExpr(node.right));
          return concatCtx
            ? { kind: 'Literal', litType: 'string', value: '' }
            : { kind: 'Literal', litType: 'number', value: '0' };
        };
        return ctx.exprToC({ ...node, left: _neutral(node.left), right: _neutral(node.right) }, lines, depth);
      }
    }

    // ** uses pow() from math.h
    if (node.op === '**') {
      ctx.includes.add('#include <math.h>');
      const lC = ctx.exprToC(node.left, lines, depth);
      const rC = ctx.exprToC(node.right, lines, depth);
      const lLit = node.left.kind === 'Literal' && !node.left.value.includes('.');
      const rLit = node.right.kind === 'Literal' && !node.right.value.includes('.');
      return `pow(${lLit ? lC + '.0' : lC}, ${rLit ? rC + '.0' : rC})`;
    }

    // && / || with non-bool operands: JS operand-return semantics (returns the operand, not 0/1)
    if (node.op === '&&' || node.op === '||') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      if (lt !== 'bool' && rt !== 'bool') {
        const tmp = `_tsc_lhs_${ctx.tempCount++}`;
        const lC = ctx.exprToC(node.left, lines, depth);
        const I = ' '.repeat(ctx.indent * depth);
        lines.push(`${I}${lt} ${tmp} = ${lC};`);
        const rC = ctx.exprToC(node.right, lines, depth);
        if (node.op === '&&') return `(${tmp}) ? ${rC} : ${tmp}`;
        else                  return `(${tmp}) ? ${tmp} : ${rC}`;
      }
    }

    // Wrap sub-expressions in parens when needed for precedence
    const needsParens = (child: Expression, parentOp: string, isRight: boolean) => {
      if (child.kind !== 'Binary') return child.kind === 'Assign';
      const prec: Record<string, number> = { '**':13, '*':12, '/':12, '%':12, '+':11, '-':11,
        '<<':10, '>>':10, '>>>':10, '<':9, '>':9, '<=':9, '>=':9,
        '==':8, '!=':8, '===':8, '!==':8,
        '&':7, '^':6, '|':5, '&&':4, '||':3, '??':3 };
      const pp = prec[parentOp] ?? 0;
      const cp = prec[child.op] ?? 0;
      if (cp < pp) return true;
      if (cp === pp && isRight) return true; // left-assoc needs parens on right
      return false;
    };
    // Check for illegal mixed integer types in arithmetic (when operands are let variables)
    const arithOps = ['+', '-', '*', '/', '%'];
    if (arithOps.includes(node.op)) {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      const mixedPairs = [
        ['int8_t','uint8_t'],   ['uint8_t','int8_t'],
        ['int16_t','uint16_t'], ['uint16_t','int16_t'],
        ['int32_t','uint32_t'], ['uint32_t','int32_t'],
        ['int64_t','uint64_t'], ['uint64_t','int64_t'],
      ];
      for (const [a, b] of mixedPairs) {
        if (lt === a && rt === b) {
          // Only error if either operand is a let/var variable (not const/literal)
          const leftIsLet  = node.left.kind  === 'Ident' && ctx.lookup(node.left.name)?.varKind  === 'let';
          const rightIsLet = node.right.kind === 'Ident' && ctx.lookup(node.right.name)?.varKind === 'let';
          if (leftIsLet || rightIsLet) {
            const [tsA, tsB] = [a,b].map((t: string) => ctx.ctypeToTsName(t));
            const widthA = a.match(/\d+/)?.[0];
            const widthB = b.match(/\d+/)?.[0];
            const reason = widthA === widthB
              ? `cannot mix ${tsA} and ${tsB}: signed/unsigned mismatch, use "as" to specify type`
              : `cannot add ${tsA} and ${tsB}: no implicit widening for let variables, use "as"`;
            throw ctx.errorCode('E100', node, { detail: reason });
          }
        }
      }
      // #314 (spec 03-null Rule 2): a nullable-typed operand (T | null)
      // without narrowing is a compile error — only '?? fallback' and a
      // '!= null' guard are legal. inferType already unwraps narrowed vars
      // and '??' expressions, so opt_ here is a genuinely-nullable path.
      for (const [operand, t] of [[node.left, lt], [node.right, rt]] as [Expression, string][]) {
        if (t?.startsWith('opt_')) {
          const tsT = `${ctx.ctypeToTsName(ctx._arrIdentToCType(t.slice(4)))} | null`;
          throw ctx.errorCode('E120', operand, {
            detail: `cannot perform binary operation '${node.op}' on possibly-null type '${tsT}': narrow first — '!= null' guard or '?? fallback' (spec 03-null Rule 2)`,
          });
        }
      }
    }

    // String concat chain (3+ operands): flatten and use tsc_string_concat_n
    // to avoid leaking intermediate heap-allocated String temporaries.
    // Must intercept before l/r computation to prevent duplicate exprToC calls.
    if (node.op === '+' && ctx.isStringExpr(node.left)) {
      const operands = ctx._flattenStringConcat(node);
      if (operands.length >= 3) {
        return ctx._stringConcatChain(operands, lines, depth);
      }
    }

    // Error: binary operations on unknown type (must narrow first via typeof)
    const _allBinaryOps = ['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>'];
    if (_allBinaryOps.includes(node.op)) {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      if (lt === 'tsc_unknown') throw ctx.errorCode('E120', node, { detail: `cannot perform binary operation '${node.op}' on type 'unknown'` });
      if (rt === 'tsc_unknown') throw ctx.errorCode('E120', node, { detail: `cannot perform binary operation '${node.op}' on type 'unknown'` });
    }

    // typeof x === "typename" runtime check for unknown variables
    if ((node.op === '===' || node.op === '!==') && node.left.kind === 'Typeof') {
      const inner = node.left.expr;
      if (inner.kind === 'Ident') {
        const sym = ctx.lookup(inner.name);
        if (sym?.ctype === 'tsc_unknown') {
          ctx._ensureUnknownStruct();
          if (node.right.kind === 'Literal' && node.right.litType === 'string') {
            const tid = ctx._tsNameToTypeId(node.right.value);
            const cOp = node.op === '===' ? '==' : '!=';
            return `${inner.name}.type_id ${cOp} ${tid}`;
          }
        }
      }
    }
    if ((node.op === '===' || node.op === '!==') && node.right.kind === 'Typeof') {
      const inner = node.right.expr;
      if (inner.kind === 'Ident') {
        const sym = ctx.lookup(inner.name);
        if (sym?.ctype === 'tsc_unknown') {
          ctx._ensureUnknownStruct();
          if (node.left.kind === 'Literal' && node.left.litType === 'string') {
            const tid = ctx._tsNameToTypeId(node.left.value);
            const cOp = node.op === '===' ? '==' : '!=';
            return `${inner.name}.type_id ${cOp} ${tid}`;
          }
        }
      }
    }

    // Equality semantics (#237, #284):
    // - Array == Array (same primitive/string element type): element-wise
    //   content comparison — arrays are values here, object identity does not
    //   exist (Rust Vec / C++ vector semantics; deliberate divergence from TS
    //   reference equality, same choice as tsc_string_eq for strings).
    // - Scalar vs complex (Array, class instance), incompatible arrays,
    //   nested/class-element arrays: E126.
    // - Mixed scalar categories (number/boolean/string; enum counts as number):
    //   '===' never coerces -> E125 (TS2367 analog, П2); '==' coerces per
    //   ECMAScript Abstract Equality + W012, unless strict rule 'no-mixed-eq'
    //   -> E125. Decimal fixed-point types never coerce implicitly.
    // Same-type, null-optional and typeof-narrowed comparisons return above
    // and never reach this check.
    if (node.op === '==' || node.op === '!=' || node.op === '===' || node.op === '!==') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      // Null half of #284: a null literal compared with a VALUE type is a
      // constant (always false for '==', always true for '!=') and used to
      // emit invalid C (tsc_string_eq(s, NULL), struct != NULL). Pointers
      // (Arc/Weak/nullable -> 'T *' incl. 'void *'), unknown boxes and opt_
      // types (returned earlier) keep their legal null checks.
      const _isNullLit = (n: Expression) => n.kind === 'Literal' && n.litType === 'null';
      if (_isNullLit(node.left) || _isNullLit(node.right)) {
        const other = _isNullLit(node.right) ? node.left : node.right;
        const ot = ctx.inferType(other);
        if (ot && !ot.endsWith(' *') && ot !== 'tsc_unknown' && !ot.startsWith('opt_')) {
          throw ctx.errorCode('E127', node, {
            type: ctx.ctypeToTsName(ot),
            op: node.op,
            result: (node.op === '==' || node.op === '===') ? 'false' : 'true',
          });
        }
      }
      const eqCategory = (t: string | undefined): string | null => {
        if (t === 'String' || t === 'String *') return 'string';
        if (t === 'bool') return 'boolean';
        if (t !== undefined && EQ_NUMERIC_CTYPES.has(t)) return 'number';
        if (t !== undefined && ctx.classes.get(t)?.isEnum) return 'number'; // enum members are numbers
        return null;
      };
      // Nullable literal union vs one of its values: only a live value can
      // match — `m == "yes"` is `m.has_value && m.value == Maybe_yes`. For the
      // negative operators the whole thing is negated (`m != "yes"` is true
      // when m is null too), matching TS semantics of null comparisons.
      {
        const pairs: [string | undefined, Expression][] = [[lt, node.right], [rt, node.left]];
        for (const [optT, valNode] of pairs) {
          if (valNode.kind !== 'Literal' || (valNode.litType !== 'string' && valNode.litType !== 'number') || !optT?.startsWith('opt_')) continue;
          const innerT = ctx._pendingOptTypedefs.get(optT);
          const innerDef = innerT ? ctx.classes.get(innerT) : null;
          if (valNode.litType === 'string' ? !innerDef?.isStringLiteralUnion : !innerDef?.isNumericLiteralUnion) continue;
          const members = (innerDef!.members ?? []) as string[];
          const val = String(valNode.value);
          const memberOk = valNode.litType === 'string'
            ? members.includes(val)
            : members.some((m) => Number(m) === Number(val));
          if (!memberOk) {
            throw ctx.errorCode('E114', node, { value: val, type: innerT! });
          }
          const optOperand = optT === lt ? node.left : node.right;
          const optC = ctx.exprToC(optOperand, lines, depth);
          const rhsC = valNode.litType === 'string' ? `${innerDef!.enumConstPrefix ?? innerT}_${val}` : val;
          const pos = `${optC}.has_value && ${optC}.value == ${rhsC}`;
          return (node.op === '!=' || node.op === '!==') ? `!(${pos})` : pos;
        }
      }
      // String literal union (incl. a discriminated union's tag) compared with
      // one of its literal values: map the literal onto the enum constant —
      // `s.kind == "circle"` is `s.kind == Shape_circle`, no coercion.
      {
        const pairs: [string | undefined, Expression][] = [[lt, node.right], [rt, node.left]];
        for (const [enumT, valNode] of pairs) {
          if (valNode.kind !== 'Literal' || valNode.litType !== 'string' || !enumT) continue;
          const eDef = ctx.classes.get(enumT);
          if (!eDef?.isStringLiteralUnion) continue;
          const members = (eDef.members ?? []) as string[];
          if (!members.includes(String(valNode.value))) {
            throw ctx.errorCode('E114', node, { value: String(valNode.value), type: enumT });
          }
          const enumOperand = enumT === lt ? node.left : node.right;
          const enumC = ctx.exprToC(enumOperand, lines, depth);
          const cOp = (node.op === '!=' || node.op === '!==') ? '!=' : '==';
          return `${enumC} ${cOp} ${eDef.enumConstPrefix ?? enumT}_${valNode.value}`;
        }
      }
      // Array operands: content equality for comparable element types, E126 otherwise
      const arrElemCType = (t: string | undefined): string | null => {
        if (!t?.startsWith('Array_')) return null;
        return ctx._arrIdentToCType(t.slice(6));
      };
      const le = arrElemCType(lt);
      const re = arrElemCType(rt);
      if (le !== null || re !== null) {
        const comparableElem = (et: string) =>
          EQ_NUMERIC_CTYPES.has(et) || et === 'bool' || et === 'String';
        if (le !== null && re !== null && le === re && comparableElem(le)) {
          ctx._ensureArrayEqFunction(lt!, le);
          const lC = ctx.exprToC(node.left, lines, depth);
          const rC = ctx.exprToC(node.right, lines, depth);
          const eq = `tsc_array_eq_${ctx.cTypeToIdent(le)}(${lC}, ${rC})`;
          return (node.op === '!=' || node.op === '!==') ? `!${eq}` : eq;
        }
        throw ctx.errorCode('E126', node, {
          left: ctx.ctypeToTsName(lt),
          right: ctx.ctypeToTsName(rt),
          op: node.op,
        });
      }
      // Scalar vs complex operand (class instance, interface, Map, Set) has no
      // value equality — E126. Same-type complex operands (class identity) and
      // null comparisons (`p == null`, null literal types as 'void *') stay legal.
      const isComplexOperand = (t: string | undefined): boolean => {
        if (!t) return false;
        if (t.startsWith('Array_') || t.startsWith('Map_') || t.startsWith('TscMap_')
            || t.startsWith('Set_') || t.startsWith('TscSet_')) return true;
        const base = t.endsWith(' *') ? t.slice(0, -2) : t;
        const cd = ctx.classes.get(base);
        return (cd && !cd.isEnum) ? true : ctx.interfaces.has(base);
      };
      const lComplex = isComplexOperand(lt);
      const rComplex = isComplexOperand(rt);
      if ((lComplex && !rComplex && rt !== 'void *') || (rComplex && !lComplex && lt !== 'void *')) {
        throw ctx.errorCode('E126', node, {
          left: ctx.ctypeToTsName(lt),
          right: ctx.ctypeToTsName(rt),
          op: node.op,
        });
      }
      const lc = eqCategory(lt);
      const rc = eqCategory(rt);
      if (lc && rc && lc !== rc) {
        const DECIMAL_CTYPES = new Set(['d8_t', 'd16_t', 'd32_t', 'd64_t']);
        if ((node.op === '===' || node.op === '!==')
            || ctx._strictRules?.has('no-mixed-eq')
            || DECIMAL_CTYPES.has(lt!) || DECIMAL_CTYPES.has(rt!)) {
          throw ctx.errorCode('E125', node, {
            left: ctx.ctypeToTsName(lt),
            right: ctx.ctypeToTsName(rt),
            op: node.op,
          });
        }
        // Implicit coercion per ECMAScript Abstract Equality: boolean -> 0/1,
        // string -> JS ToNumber, compare as double. Matches TS/JS runtime.
        ctx.warnCode('W012', node, {
          left: ctx.ctypeToTsName(lt),
          right: ctx.ctypeToTsName(rt),
          op: node.op,
        });
        const toNum = (operand: Expression, cat: string): string => {
          if (cat === 'boolean') {
            const c = ctx.exprToC(operand, lines, depth);
            return `(${c} ? 1.0 : 0.0)`;
          }
          if (cat === 'string') {
            const c = ctx._derefStringPtr(operand, ctx.exprToC(operand, lines, depth));
            return `tsc_string_to_number(${c})`;
          }
          return `(double)(${ctx.exprToC(operand, lines, depth)})`;
        };
        const lN = toNum(node.left, lc);
        const rN = toNum(node.right, rc);
        return (node.op === '!=') ? `(${lN} != ${rN})` : `(${lN} == ${rN})`;
      }
    }

    const lRaw = ctx.exprToC(node.left,  lines, depth);
    const rRaw = ctx.exprToC(node.right, lines, depth);
    const l = needsParens(node.left,  node.op, false) ? `(${lRaw})` : lRaw;
    const r = needsParens(node.right, node.op, true)  ? `(${rRaw})` : rRaw;
    const opMap: Record<string, string> = {
      '===': '==', '!==': '!=',
      '&&':  '&&', '||': '||',
    };
    const op = opMap[node.op] ?? node.op;

    // >>> (unsigned right shift) → cast operands to common unsigned type, shift, cast back
    if (node.op === '>>>') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      // Determine the wider type between operands
      const typeRank: Record<string, number> = {
        'uint8_t': 0, 'int8_t': 0,
        'uint16_t': 1, 'int16_t': 1,
        'uint32_t': 2, 'int32_t': 2,
        'uint64_t': 3, 'int64_t': 3,
        'size_t': 3,
      };
      const rankL = typeRank[lt] ?? 2;
      const rankR = typeRank[rt] ?? 2;
      const targetRank = Math.max(rankL, rankR);
      // Map rank to unsigned type
      const unsignedType: Record<number, string> = {
        0: 'uint32_t',  // i8/u8 promoted to int32_t width for shift
        1: 'uint32_t',  // i16/u16 promoted to int32_t width for shift
        2: 'uint32_t',
        3: 'uint64_t',
      };
      const signedType: Record<number, string> = {
        0: 'int32_t',
        1: 'int32_t',
        2: 'int32_t',
        3: 'int64_t',
      };
      const uType = unsignedType[targetRank];
      const sType = signedType[targetRank];
      return `(${sType})((${uType})${l} >> ${r})`;
    }

    const bitwiseOps = ['&', '|', '^', '<<', '>>'];
    if (bitwiseOps.includes(node.op)) {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      const NUMERIC = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','double','float','char','size_t','bool']);
      if (!NUMERIC.has(lt) || !NUMERIC.has(rt)) {
        const tsName = (t: string) => t === 'String' ? 'string' : t === 'void *' ? 'null' : t;
        throw ctx.errorCode('E105', node, { detail: `bitwise op '${node.op}' not applicable to '${tsName(lt)}' and '${tsName(rt)}'` });
      }
      const needsCast = ctx._hasFloatVar(node.left) || ctx._hasFloatVar(node.right);
      if (needsCast) {
        const lft = ctx._hasFloatVar(node.left) ? ctx.inferType(node.left) : ctx.inferType(node.right);
        return `(${lft})(((int32_t)(${l})) ${op} ((int32_t)(${r})))`;
      }
      return `${l} ${op} ${r}`;
    }

    // String equality: use tsc_string_eq
    if ((node.op === '==' || node.op === '===' || node.op === '!=' || node.op === '!==') &&
        ctx.isStringExpr(node.left)) {
      const ld = ctx._derefStringPtr(node.left, l);
      const rd = ctx._derefStringPtr(node.right, r);
      const eq = `tsc_string_eq(${ld}, ${rd})`;
      return (node.op === '!=' || node.op === '!==') ? `!${eq}` : eq;
    }
    // String concat via +
    if (node.op === '+' && (ctx.isStringExpr(node.left) || (node.right && ctx.isStringExpr(node.right)))) {
      let ld = l, rd_c = r;
      let lType = ctx.inferType(node.left);
      let rType = ctx.inferType(node.right);
      // Ensure left is String
      if (lType !== 'String' && lType !== 'String *') {
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_cat_${ctx.tempCount++}`;
        // #460: enum operands stringify via the static name/string tables
        // (`const char *` → rodata String view); an already-`const char *`
        // operand (an enum toString result) wraps directly. Both release as
        // no-ops (_refcount == NULL, capacity == 0).
        const _enumL = _enumToStringExpr(ctx, lType, l);
        if (_enumL) lines.push(`${I}String ${tmp} = STR_LIT_RUNTIME(${_enumL});`);
        else if (lType === 'const char *') lines.push(`${I}String ${tmp} = STR_LIT_RUNTIME(${l});`);
        else lines.push(`${I}String ${tmp} = tsc_${ctx.cTypeToIdent(lType)}_to_string(${l});`);
        ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
        ld = tmp;
      } else if (ctx._isHeapStringInit(node.left)) {
        // #407: a String-typed fresh operand (toString, concat call, heap-string
        // fn, ...) is an owned allocation — spill it to a temp and release it
        // after the statement, exactly like _stringConcatChain does for chains.
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_cat_${ctx.tempCount++}`;
        lines.push(`${I}String ${tmp} = ${ctx._derefStringPtr(node.left, l)};`);
        ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
        ld = tmp;
      } else {
        ld = ctx._derefStringPtr(node.left, l);
      }
      // Ensure right is String
      if (rType !== 'String' && rType !== 'String *') {
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_cat_${ctx.tempCount++}`;
        // #460: same enum / `const char *` routing as the left operand above.
        const _enumR = _enumToStringExpr(ctx, rType, r);
        if (_enumR) lines.push(`${I}String ${tmp} = STR_LIT_RUNTIME(${_enumR});`);
        else if (rType === 'const char *') lines.push(`${I}String ${tmp} = STR_LIT_RUNTIME(${r});`);
        else lines.push(`${I}String ${tmp} = tsc_${ctx.cTypeToIdent(rType)}_to_string(${r});`);
        ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
        rd_c = tmp;
      } else if (ctx._isHeapStringInit(node.right)) {
        // #407: same fresh-operand contract for the right side.
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_cat_${ctx.tempCount++}`;
        lines.push(`${I}String ${tmp} = ${ctx._derefStringPtr(node.right, r)};`);
        ctx._pushPostStmtCleanup(`${I}tsc_string_release(${tmp});`);
        rd_c = tmp;
      } else {
        rd_c = ctx._derefStringPtr(node.right, r);
      }
      return `tsc_string_concat(${ld}, ${rd_c})`;
    }
    if (node.op === '%') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      if (lt === 'double' || rt === 'double') return `fmod(${l}, ${r})`;
    }
    const intTypes = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','char','bool']);
    // Decimal fixed-point arithmetic: *, / need runtime helpers; +, -, % are plain integer ops
    if (arithOps.includes(node.op)) {
      const dlt = resolveDecimalBase(ctx, ctx.inferType(node.left));
      const drt = resolveDecimalBase(ctx, ctx.inferType(node.right));
      if (dlt || drt) {
        if (dlt !== drt) {
          const tsA = ctx.ctypeToTsName(dlt ?? ctx.inferType(node.left));
          const tsB = ctx.ctypeToTsName(drt ?? ctx.inferType(node.right));
          throw ctx.errorCode('E100', node, { detail: `cannot mix ${tsA} and ${tsB} in arithmetic without explicit cast` });
        }
        if (node.op === '*') {
          const helper = `tsc_mul_${dlt!.replace('_t', '')}`;
          return `${helper}(${l}, ${r})`;
        }
        if (node.op === '/' || node.op === '%') {
          const I = ' '.repeat(ctx.indent * depth);
          const tmp = `_tsc_div_${ctx.tempCount++}`;
          const tag = ctx.panicTag('E401');
          const panicExpr = ctx._strictRules?.has('no-abort')
            ? `_tsc_on_panic("${tag}")`
            : 'abort()';
          lines.push(`${I}${dlt!} ${tmp} = ${r};`);
          lines.push(`${I}if (${tmp} == 0) { fprintf(stderr, "panic${tag}\\n"); ${panicExpr}; }`);
          if (node.op === '/') {
            const helper = `tsc_div_${dlt!.replace('_t', '')}`;
            return `${helper}(${l}, ${tmp})`;
          }
          return `${l} % ${tmp}`;
        }
        // + and -: the same defined-wrap contract as signed integers — the op
        // runs on the underlying scaled int wrapped through its unsigned
        // counterpart (a bare `a + b` would be signed-overflow UB for d32/d64)
        const DEC_UNSIGNED: Record<string, string> = {
          'd8_t': 'uint8_t', 'd16_t': 'uint16_t', 'd32_t': 'uint32_t', 'd64_t': 'uint64_t',
        };
        const u = DEC_UNSIGNED[dlt!];
        return `(${dlt})((${u})${l} ${op} (${u})${r})`;
      }
    }
    // Decimal comparison check: reject mixed decimal types (different scales = wrong results)
    const cmpOps = new Set(['<', '>', '<=', '>=', '==', '!=', '===', '!==']);
    if (cmpOps.has(node.op)) {
      const dlt = resolveDecimalBase(ctx, ctx.inferType(node.left));
      const drt = resolveDecimalBase(ctx, ctx.inferType(node.right));
      if (dlt || drt) {
        if (dlt !== drt) {
          const tsA = ctx.ctypeToTsName(dlt ?? ctx.inferType(node.left));
          const tsB = ctx.ctypeToTsName(drt ?? ctx.inferType(node.right));
          throw ctx.errorCode('E100', node, { detail: `cannot compare ${tsA} and ${tsB} without explicit cast` });
        }
      }
    }
    const _isIntOperand = (n: Expression, t: string) => {
      if (intTypes.has(t)) return true;
      if (t === undefined) return true;
      if (t === 'double' || t === 'float') {
        if (n?.kind === 'Literal' && n?.litType === 'number') return Number.isInteger(parseFloat(n.value));
        if (n?.kind === 'Unary' && n?.op === '-' && n?.expr?.kind === 'Literal' && n?.expr?.litType === 'number') return Number.isInteger(parseFloat(n.expr.value));
      }
      return false;
    };
    if (node.op === '+' || node.op === '-' || node.op === '*') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      const isInt = _isIntOperand(node.left, lt) && _isIntOperand(node.right, rt);
      const hasSafeMath = ctx._strictRules?.has('safe-math');

      if (hasSafeMath && isInt) {
        if (ctx._inMathTry) {
          const builtin = op === '+' ? '__builtin_add_overflow'
                        : op === '-' ? '__builtin_sub_overflow'
                        : '__builtin_mul_overflow';
          const typeRank: Record<string, number> = { 'int8_t': 0, 'int16_t': 1, 'int32_t': 2, 'int64_t': 3 };
          const resultType = (typeRank[lt] ?? 2) >= (typeRank[rt] ?? 2) ? (lt ?? 'int32_t') : (rt ?? 'int32_t');
          const tmp = `_math_${ctx.tempCount++}`;
          const opName = op === '+' ? 'add' : op === '-' ? 'sub' : 'mul';
          const I = ' '.repeat(ctx.indent * depth);
          lines.push(`${I}${resultType} ${tmp};`);
          lines.push(`${I}if (${builtin}((${resultType})(${l}), (${resultType})(${r}), &${tmp})) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          return tmp;
        }
        throw ctx.errorCode('E203', node, { detail: 'unguarded integer arithmetic in safe-math mode; wrap in try/catch or declare \'throws MathError\'' });
      }
      const signedIntSet = new Set(['int8_t', 'int16_t', 'int32_t', 'int64_t']);
      const slt = ctx.inferType(node.left);
      const srt = ctx.inferType(node.right);
      if (signedIntSet.has(slt) && signedIntSet.has(srt)) {
        const typeRank: Record<string, number> = { 'int8_t': 0, 'int16_t': 1, 'int32_t': 2, 'int64_t': 3 };
        const resultType = typeRank[slt] >= typeRank[srt] ? slt : srt;
        const uType = resultType.replace('int', 'uint');
        return `(${resultType})((${uType})${l} ${op} (${uType})${r})`;
      }
      // i64 + u32: widen u32 → i64 (safe per C §6.3.1.8: i64 represents all u32 values)
      if ((slt === 'int64_t' && srt === 'uint32_t') || (slt === 'uint32_t' && srt === 'int64_t')) {
        const lCast = slt === 'uint32_t' ? `(int64_t)(${l})` : l;
        const rCast = srt === 'uint32_t' ? `(int64_t)(${r})` : r;
        return `(int64_t)((uint64_t)${lCast} ${op} (uint64_t)${rCast})`;
      }
    }
    if (node.op === '/' || node.op === '%') {
      const lt = ctx.inferType(node.left);
      const rt = ctx.inferType(node.right);
      const isIntSafeMath = _isIntOperand(node.left, lt) && _isIntOperand(node.right, rt);
      const isIntDefault = intTypes.has(lt) || intTypes.has(rt) || (lt === undefined && rt === undefined);
      const hasSafeMath = ctx._strictRules?.has('safe-math');

      if (hasSafeMath && isIntSafeMath) {
        if (ctx._inMathTry) {
          const opName = op === '/' ? 'div' : 'mod';
          const I = ' '.repeat(ctx.indent * depth);
          const divTmp = `_math_${ctx.tempCount++}`;
          lines.push(`${I}${lt || 'int32_t'} ${divTmp} = ${r};`);
          lines.push(`${I}if (${divTmp} == 0) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          const minMap: Record<string, string> = { 'int8_t': 'INT8_MIN', 'int16_t': 'INT16_MIN', 'int32_t': 'INT32_MIN', 'int64_t': 'INT64_MIN' };
          const minConst = minMap[lt];
          if (minConst) {
            lines.push(`${I}if (${divTmp} == -1 && ${l} == ${minConst}) { ${ctx._mathErrVar}.operation = "${opName}"; goto ${ctx._mathCatchLabel}; }`);
          }
          return `${l} ${op} ${divTmp}`;
        }
        throw ctx.errorCode('E203', node, { detail: 'unguarded integer division in safe-math mode; wrap in try/catch or declare \'throws MathError\'' });
      }
      if (isIntDefault && lines) {
        const I = ' '.repeat(ctx.indent * depth);
        const tmp = `_tsc_div_${ctx.tempCount++}`;
        const divTag = ctx.panicTag('E401');
        const panicExpr = ctx._strictRules?.has('no-abort')
          ? `_tsc_on_panic("${divTag}")`
          : 'abort()';
        lines.push(`${I}${lt || 'int32_t'} ${tmp} = ${r};`);
        lines.push(`${I}if (${tmp} == 0) { fprintf(stderr, "panic${divTag}\\n"); ${panicExpr}; }`);
        const minMap: Record<string, string> = { 'int8_t': 'INT8_MIN', 'int16_t': 'INT16_MIN', 'int32_t': 'INT32_MIN', 'int64_t': 'INT64_MIN' };
        const minConst = minMap[lt];
        if (minConst) {
          const ovfTag = ctx.panicTag('E402');
          const overflowPanic = ctx._strictRules?.has('no-abort')
            ? `_tsc_on_panic("${ovfTag}")`
            : 'abort()';
          lines.push(`${I}if (${tmp} == -1 && ${l} == ${minConst}) { fprintf(stderr, "panic${ovfTag}\\n"); ${overflowPanic}; }`);
        }
        return `${l} ${op} ${tmp}`;
      }
    }
    // ?? on non-optional type: left is never null, so a ?? b = a
    if (node.op === '??') {
      return l;
    }
    return `${l} ${op} ${r}`;
}

export function _hasFloatVar(ctx: CodeGenContext, node: Expression): boolean {
    if (!node) return false;
    if (node.kind === 'Literal') return false;
    if (node.kind === 'Ident') {
      const sym = ctx.lookup(node.name);
      return sym?.ctype === 'double' || sym?.ctype === 'float';
    }
    if (node.kind === 'Binary') return ctx._hasFloatVar(node.left) || ctx._hasFloatVar(node.right);
    if (node.kind === 'Unary') return ctx._hasFloatVar(node.expr);
    const t = ctx.inferType(node);
    return t === 'double' || t === 'float';
}

export function isStringExpr(ctx: CodeGenContext, node: Expression): boolean {
    if (node.kind === 'Literal' && (node.litType === 'string' || node.litType === 'char')) return true;
    if (node.kind === 'Ident') {
        const sym = ctx.lookup(node.name);
        if (sym?.ctype === 'String' || sym?.ctype === 'String *') return true;
        // #460: enum toString yields a `const char *` rodata view — still a
        // string value for TS semantics (concat, equality).
        if (sym?.ctype === 'const char *') return true;
        if (sym?.ctype === 'tsc_unknown' && ctx._narrowedUnknownVars?.has(node.name)) {
            return ctx._narrowedUnknownVars.get(node.name) === 'String';
        }
        return false;
    }
    // Binary + whose left is a string → the result is also String
    if (node.kind === 'Binary' && node.op === '+') return ctx.isStringExpr(node.left);
    // #314: a string-enum member is a string value for TS semantics —
    // `SE.A + "x"` and `"x" + SE.A` are concatenations.
    if (node.kind === 'Member' && node.object.kind === 'Ident') {
        const enumDef = ctx.classes.get(node.object.name);
        if (enumDef?.isEnum && enumDef.isStringEnum) return true;
    }
    // Template literal, Call returning string, etc.
    if (node.kind === 'Call') {
        const t = ctx.inferType(node);
        return t === 'String' || t === 'const char *';
    }
    return false;
}

export function _derefStringPtr(ctx: CodeGenContext, node: Expression, cexpr: string) {
    if (node.kind === 'Ident') {
        const sym = ctx.lookup(node.name);
        if (sym?.ctype === 'String *') return `(*${cexpr})`;
    }
    // #460: a `const char *` view (enum toString tables) wraps into a String
    // for the by-value String APIs (tsc_string_eq / tsc_string_concat).
    if (ctx.inferType(node) === 'const char *') return `STR_LIT_RUNTIME(${cexpr})`;
    return cexpr;
}

// #314 (spec 03-null Rule 1): a null/undefined operand inside a concat
// chain folds to "" — otherwise the chain would stringify the raw NULL
// (tsc_void___to_string(NULL) is broken C). Applies to every flattened
// part: the left spine and each right operand alike.
const _foldNullConcatPart = (n: Expression): Expression =>
    ((n.kind === 'Literal' && n.litType === 'null') ||
     (n.kind === 'Ident' && (n.name === 'null' || n.name === 'undefined')))
      ? { kind: 'Literal', litType: 'string', value: '' }
      : n;

export function _flattenStringConcat(ctx: CodeGenContext, node: Expression): Expression[] {
    if (node.kind === 'Binary' && node.op === '+' && ctx.isStringExpr(node.left)) {
        return [...ctx._flattenStringConcat(node.left), _foldNullConcatPart(node.right)];
    }
    return [_foldNullConcatPart(node)];
}

export function _stringConcatChain(ctx: CodeGenContext, operands: Expression[], lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const parts: string[] = [];
    const temps: string[] = [];

    for (const operand of operands) {
      const c = ctx.exprToC(operand, lines, depth);
      const t = ctx.inferType(operand);

      let part;
      let needsTemp = false;

      if (t === 'String *') {
        part = ctx._derefStringPtr(operand, c);
      } else if (t === 'String') {
        part = ctx._derefStringPtr(operand, c);
        if (ctx._isHeapStringInit(operand)) needsTemp = true;
      } else {
        // #460: enums stringify via the static name/string tables and an
        // already-`const char *` operand (an enum toString result) wraps
        // directly — both as a rodata String view, no temp, no-op release.
        const _enumP = _enumToStringExpr(ctx, t, c);
        if (_enumP) part = `STR_LIT_RUNTIME(${_enumP})`;
        else if (t === 'const char *') part = `STR_LIT_RUNTIME(${c})`;
        else { part = `tsc_${ctx.cTypeToIdent(t)}_to_string(${c})`; needsTemp = true; }
      }

      if (needsTemp) {
        const tmp = `_tsc_cat_${ctx.tempCount++}`;
        lines.push(`${I}String ${tmp} = ${part};`);
        parts.push(tmp);
        temps.push(tmp);
      } else {
        parts.push(part);
      }
    }

    for (let i = temps.length - 1; i >= 0; i--) {
      ctx._pushPostStmtCleanup(`${I}tsc_string_release(${temps[i]});`);
    }

    if (parts.length <= 1) return parts[0] || 'STR_LIT("")';
    if (parts.length === 2) return `tsc_string_concat(${parts[0]}, ${parts[1]})`;
    return `tsc_string_concat_n((String[]){ ${parts.join(', ')} }, ${parts.length})`;
}

  // ----------------------------------------------------------------
  // Unary
  // ----------------------------------------------------------------
export function unaryToC(ctx: CodeGenContext, node: Unary, lines: string[], depth: number): string {
    ctx._checkNoBareThrows(node.expr);
    if (node.op === '&' || node.op === '*') {
      if (node.op === '*') {
        const sym = node.expr.kind === 'Ident' ? ctx.lookup(node.expr.name) : null;
        const ctype = sym?.ctype ?? ctx.inferType(node.expr);
        // find()/iter opt_ref_T (borrow wrappers) deref via .value;
        // #399 stage 1: pool refs are already P* — plain deref like @heap
        if (ctype?.startsWith('opt_ref_') && !ctx.classes.get(ctype.slice(8))?._isPool) {
          const e = ctx.exprToC(node.expr, lines, depth);
          if (node.expr.kind === 'Ident' && ctx._narrowedVars?.has(node.expr.name)) {
            return `*${e}`;
          }
          return `*${e}.value`;
        }
      }
      if (!ctx._inUnsafe) {
        throw ctx.errorCode('E416', node, { detail: "TypeError: Raw pointer operation outside unsafe block; wrap in 'unsafe { ... }'" });
      }
      const e = ctx.exprToC(node.expr, lines, depth);
      return node.op === '&' ? `&${e}` : `*${e}`;
    }
    const e = ctx.exprToC(node.expr, lines, depth);
    switch (node.op) {
      case '!':     return `!${e}`;
      case '+':
      case '-':
      case '~': {
        const et = ctx.inferType(node.expr);
        const NUMERIC = new Set(['int8_t','int16_t','int32_t','int64_t','uint8_t','uint16_t','uint32_t','uint64_t','double','float','char','size_t','bool','d8_t','d16_t','d32_t','d64_t']);
        if (!NUMERIC.has(et)) {
          const tsName = (t: string) => t === 'String' ? 'string' : t === 'void *' ? 'null' : t;
          const label = node.op === '~' ? `bitwise op '~'` : `unary '${node.op}'`;
          throw ctx.errorCode('E105', node, { detail: `${label} not applicable to '${tsName(et)}'` });
        }
        if (node.op === '~') {
          if (ctx._hasFloatVar(node.expr)) return `(${et})(~((int32_t)(${e})))`;
          return `~${e}`;
        }
        return `${node.op}${e}`;
      }
      case '++pre': return `++${e}`;
      case '--pre': return `--${e}`;
      case '++post': return `${e}++`;
      case '--post': return `${e}--`;
      default: throw ctx.errorCode('E417', node, { detail: `internal: unhandled unary operator '${node.op}'` });
    }
}
