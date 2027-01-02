import type { Expression, TypeAnn, ObjLitProp, VarDestructObj, VarDestructArr } from '@tsclang/ast';
import type { CodeGenContext } from '../../codegen.js';

export interface ObjDestructField {
  name: string;
  alias: string;
  defaultVal?: Expression | null;
}
export interface ArrDestructElem {
  name: string;
  rest?: boolean;
}

export function _visitVarDestruct(ctx: CodeGenContext, node: VarDestructObj | VarDestructArr, lines: string[], depth: number) {
    const I = ' '.repeat(ctx.indent * depth);
    const p = (s: string) => lines.push(I + s);
    if (node.kind === 'VarDestructObj') {
        const { varKind, typeAnn, init } = node;
        const pattern = node.pattern as unknown as ObjDestructField[];
        const qual = varKind === 'const' ? 'const ' : '';
        const objType = ctx.inferType(init);
        const structDef = ctx.classes.get(objType);

        // Deferred anon struct (from ObjLit Ident): expand props directly
        if (init.kind === 'Ident') {
          const _dSym = ctx.lookup(init.name);
          if (_dSym?.deferredAnon && ctx._deferredAnons?.has(init.name)) {
            const _dAnon = ctx._deferredAnons.get(init.name)!;
            const propMap2 = new Map(((_dAnon.init as unknown as { props?: ObjLitProp[] } | null)?.props ?? []).map((pr: ObjLitProp) => [pr.key, pr.value]));
            for (const { name: fname } of _dAnon.fields) {
              const propVal2 = propMap2.get(fname);
              const propC2 = propVal2 ? ctx.exprToC(propVal2, lines, depth) : '0';
              const propType2 = propVal2 ? ctx.inferType(propVal2) : 'int32_t';
              p(`${qual}${propType2} _obj_${fname} = ${propC2};`);
              ctx.define(`_obj_${fname}`, { ctype: propType2, varKind });
            }
            for (const { name: fname, alias, defaultVal } of pattern) {
              const propType2 = ctx.lookup(`_obj_${fname}`)?.ctype ?? 'int32_t';
              const rhs2 = defaultVal
                ? `(_obj_${fname} != 0) ? _obj_${fname} : ${ctx.exprToC(defaultVal, lines, depth)}`
                : `_obj_${fname}`;
              // #473: a hoisted fn-local `var` demotes to an assignment into
              // the pre-declared cell (no redeclare, no ctx.define).
              if (ctx.lookup(alias)?._hoistedVar === true) {
                p(`${alias} = ${rhs2};`);
              } else {
                p(`${qual}${propType2} ${alias} = ${rhs2};`);
                ctx.define(alias, { ctype: propType2, varKind });
              }
            }
            return;
          }
        }

        // ObjLit init: expand props directly as _obj_field variables (no anonymous struct)
        if (init.kind === 'ObjLit') {
          const propMap = new Map((init.props ?? []).map((pr: ObjLitProp) => [pr.key, pr.value]));
          // First pass: emit temp vars for each prop
          for (const { name } of pattern) {
            const propVal = propMap.get(name);
            const propC = propVal ? ctx.exprToC(propVal, lines, depth) : '0';
            const propType = propVal ? ctx.inferType(propVal) : 'int32_t';
            p(`${qual}${propType} _obj_${name} = ${propC};`);
            ctx.define(`_obj_${name}`, { ctype: propType, varKind });
          }
          // Second pass: bind destructured names
          for (const { name, alias, defaultVal } of pattern) {
            const propType = ctx.lookup(`_obj_${name}`)?.ctype ?? 'int32_t';
            const rhs = defaultVal
              ? `(_obj_${name} != 0) ? _obj_${name} : ${ctx.exprToC(defaultVal, lines, depth)}`
              : `_obj_${name}`;
            // #473: a hoisted fn-local `var` demotes to an assignment into
            // the pre-declared cell (no redeclare, no ctx.define).
            if (ctx.lookup(alias)?._hoistedVar === true) {
              p(`${alias} = ${rhs};`);
            } else {
              p(`${qual}${propType} ${alias} = ${rhs};`);
              ctx.define(alias, { ctype: propType, varKind });
            }
          }
          return;
        }

        // Ident init with type annotation: move semantics (copy fields + zero-out source)
        if (typeAnn && init.kind === 'Ident' && structDef?.fields) {
          const srcName = init.name;
          const stringFields: { src: string; alias: string }[] = [];
          for (const { name, alias } of pattern) {
            const field = structDef.fields.find((f: string | { name?: string }) => (typeof f === 'string' ? f : (f.name ?? f)) === name);
            const fieldCType = field?.typeAnn ? ctx.resolveType(field.typeAnn) : 'int32_t';
            if (fieldCType === 'String') {
              p(`tsc_string_retain(${srcName}.${name});`);
              stringFields.push({ src: `${srcName}.${name}`, alias });
            }
            // #473: a hoisted fn-local `var` destructured here demotes to a
            // plain assignment — the scan pre-declared the cell (zero-init)
            // at the fn top, so a per-name declaration would redeclare it.
            if (ctx.lookup(alias)?._hoistedVar === true) {
              p(`${alias} = ${srcName}.${name};`);
            } else {
              p(`${fieldCType} ${alias} = ${srcName}.${name};`);
              ctx.define(alias, { ctype: fieldCType, varKind });
            }
            if (fieldCType === 'String') {
              ctx._registerCleanup(`tsc_string_release(${alias})`);
            }
          }
          // Release string fields in source before zeroing
          for (const { src } of stringFields) {
            p(`tsc_string_release(${src});`);
          }
          p(`${srcName} = (${objType}){0};`);
          return;
        }

        // Ident init with known struct fields: emit pointer borrows
        // (#473: un-annotated destructuring borrows — pointer cells never
        // hoist; the var-hoist scan reports E430 on a use-before instead,
        // so no hoisted demote can reach this branch)
        if (init.kind === 'Ident' && structDef?.fields) {
          const srcName = init.name;
          for (const { name, alias } of pattern) {
            const field = structDef.fields.find((f: string | { name?: string }) => (typeof f === 'string' ? f : (f.name ?? f)) === name);
            const fieldCType = field?.typeAnn ? ctx.resolveType(field.typeAnn) : 'int32_t';
            p(`${qual}${fieldCType} *${alias} = &${srcName}.${name};`);
            ctx.define(alias, { ctype: `${fieldCType} *`, varKind, isPointer: true, derefType: fieldCType });
          }
          return;
        }

        // Fallback: copy to temp and access
        const initC = ctx.exprToC(init, lines, depth);
        const tmpName = `_obj_${ctx.tempCount++}`;
        p(`${objType} ${tmpName} = ${initC};`);
        for (const { name, alias, defaultVal } of pattern) {
          const rhs = defaultVal
            ? `(${tmpName}.${name} != 0) ? ${tmpName}.${name} : ${ctx.exprToC(defaultVal, lines, depth)}`
            : `${tmpName}.${name}`;
          // #473: a hoisted fn-local `var` demotes to an assignment into
          // the pre-declared cell (no redeclare, no ctx.define).
          if (ctx.lookup(alias)?._hoistedVar === true) {
            p(`${alias} = ${rhs};`);
          } else {
            p(`${qual}int32_t ${alias} = ${rhs};`);
            ctx.define(alias, { ctype: 'int32_t', varKind });
          }
        }

    } else if (node.kind === 'VarDestructArr') {
        const { varKind, typeAnn, init } = node;
        const pattern = node.pattern as unknown as (ArrDestructElem | null)[];
        let initType = ctx.inferType(init);
        const initSym = init.kind === 'Ident' ? ctx.lookup(init.name) : null;
        let isRefArray = false;
        if (initSym?.isRefParam && initSym?.derefType?.startsWith('Array_')) {
          isRefArray = true;
          initType = initSym.derefType;
        }
        let tupleDef0 = ctx.classes.get(initType);
        // Defensive fallback: when inferType cannot resolve a tuple/array type from the
        // init expression (e.g. future AST nodes or complex generic inference), use the
        // explicit type annotation to create/register the struct. Currently inference
        // covers 100% of cases (Ident, Call, Cast, Ternary all resolve tuple types), so
        // this path is not exercised by existing tests.
        if (!tupleDef0?.isTuple && !initType?.startsWith('Array_') && typeAnn) {
          const resolved = ctx.resolveType(typeAnn);
          const resolvedDef = ctx.classes.get(resolved);
          if (resolvedDef?.isTuple || resolved?.startsWith('Array_')) {
            initType = resolved;
            tupleDef0 = resolvedDef;
          }
        }
        const qual = varKind === 'const' ? 'const ' : '';
        if (tupleDef0?.isTuple) {
          const initC = ctx.exprToC(init, lines, depth);
          const srcIsLet = init?.kind === 'Ident' && ctx.lookup(init.name)?.varKind === 'let';
          for (let i = 0; i < pattern.length; i++) {
            const elem = pattern[i];
            if (!elem) continue;
            const field = tupleDef0.fields?.[i];
            const ctype = field ? (field.ctype ?? 'int32_t').replace(' *', '') : 'int32_t';
            // #473: a hoisted fn-local `var` demotes to an assignment into
            // the pre-declared cell (no redeclare, no ctx.define).
            if (ctx.lookup(elem.name)?._hoistedVar === true) {
              p(`${elem.name} = ${initC}._${i};`);
            } else {
              p(`${qual}${ctype} ${elem.name} = ${initC}._${i};`);
              ctx.define(elem.name, { ctype, varKind });
            }
            if (ctype === 'String') {
              p(`tsc_string_retain(${elem.name});`);
              if (srcIsLet && init.kind === 'Ident') {
                p(`memset(&${init.name}._${i}, 0, sizeof(String));`);
              }
            }
          }
          if (srcIsLet && init.kind === 'Ident') {
            const srcSym = ctx.lookup(init.name);
            if (srcSym) srcSym._moved = true;
          }
        } else if (initType?.startsWith('Array_')) {
          // Array_T destructuring: const [first, ...rest] = arr
          const elemIdent = initType.slice(6);
          const elemCType = ctx._arrIdentToCType(elemIdent);
          const srcIsLet = init?.kind === 'Ident' && ctx.lookup(init.name)?.varKind === 'let';
          ctx._ensureArrayStruct(initType, elemCType);
          const srcC = ctx.exprToC(init, lines, depth);
          const srcUse = isRefArray ? `(*${srcC})` : srcC;
          let idx = 0;
          for (const elem of pattern) {
            if (!elem) { idx++; continue; }
            if (elem.rest) {
              // Rest: deep copy via tsc_array_slice_*
              p(`${initType} ${elem.name} = tsc_array_slice_${elemIdent}(${srcUse}, ${idx}, (int32_t)${srcUse}.length);`);
              ctx.define(elem.name, { ctype: initType, elemType: elemIdent, arrElemCType: elemCType, isArray: true, varKind });
              ctx._registerCleanup(`tsc_array_free_${elemIdent}(&${elem.name})`);
            } else {
              // Regular element: direct index
              // #473: a hoisted fn-local `var` demotes to an assignment
              // into the pre-declared cell (the scan mirrors this branch,
              // so the cell type agrees).
              if (ctx.lookup(elem.name)?._hoistedVar === true) {
                p(`${elem.name} = ${srcUse}.data[${idx}];`);
              } else {
                p(`${qual}${elemCType} ${elem.name} = ${srcUse}.data[${idx}];`);
                ctx.define(elem.name, { ctype: elemCType, varKind });
              }
              if (elemCType === 'String') {
                p(`tsc_string_retain(${elem.name});`);
                ctx._registerCleanup(`tsc_string_release(${elem.name})`);
              }
              idx++;
            }
          }
          if (srcIsLet && init.kind === 'Ident' && elemCType === 'String') {
            const srcSym = ctx.lookup(init.name);
            if (srcSym) srcSym._moved = true;
          }
        } else {
          const initC = ctx.exprToC(init, lines, depth);
          const tmpName = `_arr_${ctx.tempCount++}`;
          p(`__auto_type ${tmpName} = ${initC};`);
          for (let i = 0; i < pattern.length; i++) {
            const elem = pattern[i];
            if (!elem) continue;
            if (elem.rest) {
              p(`/* rest: ${elem.name} */`);
            } else if (ctx.lookup(elem.name)?._hoistedVar === true) {
              // #473: a hoisted fn-local `var` demotes to an assignment
              // into the pre-declared cell (no redeclare, no ctx.define).
              p(`${elem.name} = ${tmpName}._${i};`);
            } else {
              p(`${qual}int32_t ${elem.name} = ${tmpName}._${i};`);
              ctx.define(elem.name, { ctype: 'int32_t', varKind });
            }
          }
        }

      }

}

