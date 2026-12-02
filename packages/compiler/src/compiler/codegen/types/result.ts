// throws-Result typedef: the single emitter for `Result_<Val>_<Err>`.
//
// Every `throws`-bearing construct (plain function, method, async state
// machine, generator, spawn env, decorator) lowers to the same tagged struct:
//     typedef struct { bool ok; union { <Val> value; <Err> error; }; } Result_<V>_<E>;
// (void functions carry an `int _dummy` slot; multi-throw unions an
// `_ErrUnion_<key>` companion with its own `_ErrTag_` enum). This module is
// the one place that formats those lines, so the layout can never drift
// between call sites — the same shape emitDiscriminatedUnion produces for
// user-declared bool-tag unions.
import type { CodeGenContext } from '../../codegen.js';

export interface ThrowsResultSpec {
  /** Deduped Result_<Val>_<Err> type name */
  resultType: string;
  /** Value payload C type; null for a void function (int _dummy slot) */
  valCType: string | null;
  /** Error payload C types: [E] for single-throw, [E1, E2, …] for multi-throw */
  errCTypes: string[];
  /** Multi-throw dedup key for the _ErrTag_/_ErrUnion_ companions */
  errKey: string;
}

export interface ThrowsResultOpts {
  /** 'addTop' routes through the typedefs section; 'topLevel' pushes raw
   *  (async/generator layouts keep their types next to the state struct) */
  sink?: 'addTop' | 'topLevel';
  /** _topBlank() before the Result typedef when it is actually emitted
   *  (topLevel sink only) */
  blankBefore?: boolean;
}

// Emit the multi-throw _ErrTag_/_ErrUnion_ companion (deduped by errKey) and
// the Result typedef itself (deduped by resultType). Multi-throw companions
// keep func.ts's multiline layout; single-throw stays a one-liner. Returns
// true when the Result typedef was emitted (first encounter of resultType).
export function emitThrowsResultTypedef(
  ctx: CodeGenContext,
  spec: ThrowsResultSpec,
  opts: ThrowsResultOpts = {}
): boolean {
  const { resultType, valCType, errCTypes, errKey } = spec;
  const { sink = 'addTop', blankBefore = false } = opts;
  const emit = sink === 'addTop'
    ? (l: string) => ctx.addTop(l)
    : (l: string) => ctx.topLevel.push(l);
  const multi = errCTypes.length > 1;

  // Emit union error types on first encounter of errKey
  if (!ctx._emittedResultErrKeys.has(errKey)) {
    ctx._emittedResultErrKeys.add(errKey);
    if (multi) {
      const tagEntries = errCTypes.map((n: string, i: number) => `_Err_${n} = ${i}`).join(', ');
      emit(`typedef enum { ${tagEntries} } _ErrTag_${errKey};`);
      emit(`typedef struct {`);
      emit(`    _ErrTag_${errKey} tag;`);
      emit(`    union { ${errCTypes.map((n: string, i: number) => `${n} _${i};`).join(' ')} };`);
      emit(`} _ErrUnion_${errKey};`);
      if (sink === 'addTop') ctx.typedefs.push('');
    }
  }

  // Emit this construct's Result type (lazy, deduped by type name)
  if (ctx._emittedResultTypes.has(resultType)) return false;
  ctx._emittedResultTypes.add(resultType);
  const valPart = valCType === null ? 'int _dummy' : `${valCType} value`;
  if (blankBefore) ctx._topBlank();
  if (multi) {
    emit(`typedef struct {`);
    emit(`    bool ok;`);
    emit(`    union { ${valPart}; _ErrUnion_${errKey} error; };`);
    emit(`} ${resultType};`);
  } else {
    emit(`typedef struct { bool ok; union { ${valPart}; ${errCTypes[0]} error; }; } ${resultType};`);
  }
  return true;
}
